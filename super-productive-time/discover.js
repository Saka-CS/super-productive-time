'use strict';

// Finding Super Productivity's automatic backups.
//
// Super Productivity writes backups into its Electron `userData` directory,
// whose location depends on how the app was installed. This module knows the
// known locations and picks the one holding the newest automatic backup.
//
// It is Obsidian-free and also Node-global-free: the platform, home directory
// and process environment arrive through the injected environment. Tests use
// an in-memory profile with the same shape.
//
// Windows and macOS candidate locations are implemented from Super
// Productivity's source. Only the Linux locations have been exercised on a
// real machine, so the other two are deliberately reported as candidates but
// not claimed as verified.

const { backupFiles } = require('./backups.js');

// Any JSON file in the backups directory is a candidate; a file named like
// Super Productivity's automatic backups is the common case, not a rule.
const FLATPAK_SEGMENTS = [
  '.var',
  'app',
  'com.super_productivity.SuperProductivity',
  'config',
  'superProductivity',
  'backups',
];
const SNAP_SEGMENTS = [
  'snap',
  'super-productivity',
  'common',
  '.config',
  'superProductivity',
  'backups',
];
const CONFIG_SEGMENTS = ['superProductivity', 'backups'];
const MACOS_SEGMENTS = ['Library', 'Application Support', 'superProductivity', 'backups'];
const WINDOWS_MSIX_SEGMENTS = [
  'Packages',
  '53707johannesjo.SuperProductivity_ch45amy23cdv6',
  'LocalCache',
  'Roaming',
  'superProductivity',
  'backups',
];

const REASON_TEXT = {
  'no-filesystem': 'filesystem access is unavailable on this device',
  'no-candidates': 'no Super Productivity backup location applies to this system',
  'no-backups-found': 'no Super Productivity backups were found in the known locations',
  'discovery-failed': 'backup detection could not run',
};

const CANDIDATE_REASON_TEXT = {
  'not-found': 'the directory does not exist',
  unreadable: 'the directory could not be read',
  'no-backups': 'the directory holds no JSON backup files',
};

/** Joins path segments with the separator of the simulated platform. */
function joinPath(platform, ...segments) {
  const separator = platform === 'win32' ? '\\' : '/';
  const parts = segments
    .filter((segment) => typeof segment === 'string' && segment.length > 0)
    .map((segment, index) =>
      index === 0
        ? segment.replace(/[\\/]+$/, '')
        : segment.replace(/^[\\/]+/, '').replace(/[\\/]+$/, ''),
    )
    .filter((segment) => segment.length > 0);
  return parts.join(separator);
}

function homePath(profile, ...segments) {
  return joinPath(profile.platform, profile.home, ...segments);
}

function windowsAppData(profile, variable, fallbackSegments) {
  const env = profile.env || {};
  const value = typeof env[variable] === 'string' ? env[variable].trim() : '';
  return value || homePath(profile, ...fallbackSegments);
}

/**
 * Candidate backup directories for the injected platform, in probe order.
 * Duplicates are removed while preserving the first (most specific) position.
 */
function candidateDirectories(profile) {
  const platform = profile.platform;
  const candidates = [];

  if (platform === 'win32') {
    const roaming = windowsAppData(profile, 'APPDATA', ['AppData', 'Roaming']);
    const local = windowsAppData(profile, 'LOCALAPPDATA', ['AppData', 'Local']);
    candidates.push({ path: joinPath(platform, roaming, ...CONFIG_SEGMENTS), source: 'windows-roaming' });
    candidates.push({
      path: joinPath(platform, local, ...WINDOWS_MSIX_SEGMENTS),
      source: 'windows-msix',
    });
    return candidates;
  }

  if (platform === 'darwin') {
    candidates.push({ path: homePath(profile, ...MACOS_SEGMENTS), source: 'macos-application-support' });
    return candidates;
  }

  // Linux (Flatpak, distro package, AppImage, snap). Unknown platforms fall
  // back to this list: it is the only one exercised on a real machine.
  candidates.push({ path: homePath(profile, ...FLATPAK_SEGMENTS), source: 'flatpak' });

  const env = profile.env || {};
  const xdg = typeof env.XDG_CONFIG_HOME === 'string' ? env.XDG_CONFIG_HOME.trim() : '';
  const configHome = xdg || homePath(profile, '.config');
  candidates.push({ path: joinPath(platform, configHome, ...CONFIG_SEGMENTS), source: xdg ? 'xdg-config' : 'dot-config' });
  if (xdg) {
    candidates.push({ path: homePath(profile, '.config', ...CONFIG_SEGMENTS), source: 'dot-config' });
  }

  candidates.push({ path: homePath(profile, ...SNAP_SEGMENTS), source: 'snap' });

  const seen = new Set();
  return candidates.filter((candidate) => {
    if (seen.has(candidate.path)) return false;
    seen.add(candidate.path);
    return true;
  });
}

function candidateFailure(path, source, reason) {
  return {
    path,
    source,
    valid: false,
    count: 0,
    newest: null,
    mtimeMs: null,
    reason,
    reasonText: CANDIDATE_REASON_TEXT[reason] || reason,
  };
}

/**
 * Validates one candidate by the JSON files it holds, not by the directory
 * existing. An unreadable candidate is a recorded failure, not a thrown error.
 */
async function scanCandidate(profile, candidate) {
  let names;
  try {
    names = await profile.listDir(candidate.path);
  } catch (error) {
    const reason = error && error.code === 'ENOENT' ? 'not-found' : 'unreadable';
    return candidateFailure(candidate.path, candidate.source, reason);
  }

  const backups = backupFiles(names).sort();

  if (backups.length === 0) {
    return candidateFailure(candidate.path, candidate.source, 'no-backups');
  }

  // Filename order is a last resort: an exported or copied file may be named
  // anything, so a readable file time decides which backup is newest.
  let newest = backups[backups.length - 1];
  let mtimeMs = null;
  if (typeof profile.stat === 'function') {
    let best = null;
    for (const name of backups) {
      let time = null;
      try {
        const stats = await profile.stat(candidate.path, name);
        if (stats && Number.isFinite(stats.mtimeMs) && stats.mtimeMs > 0) time = stats.mtimeMs;
      } catch {
        // A missing timestamp just leaves the filename order in charge.
      }
      if (best === null) best = { name, mtimeMs: time };
      else if (time !== null && (best.mtimeMs === null || time >= best.mtimeMs)) {
        best = { name, mtimeMs: time };
      }
    }
    if (best && best.mtimeMs !== null) {
      newest = best.name;
      mtimeMs = best.mtimeMs;
    }
  }

  return {
    path: candidate.path,
    source: candidate.source,
    valid: true,
    count: backups.length,
    newest,
    mtimeMs,
    reason: null,
    reasonText: null,
  };
}

/** Newest by file time when both have one, then by filename. */
function newer(a, b) {
  if (a.mtimeMs !== null && b.mtimeMs !== null && a.mtimeMs !== b.mtimeMs) {
    return b.mtimeMs - a.mtimeMs;
  }
  if (a.newest !== b.newest) return a.newest < b.newest ? 1 : -1;
  return (b.mtimeMs || 0) - (a.mtimeMs || 0);
}

function discoveryOf(env) {
  try {
    const discovery = typeof env.discovery === 'function' ? env.discovery() : null;
    if (!discovery || typeof discovery.listDir !== 'function') return null;
    return discovery;
  } catch {
    return null;
  }
}

function failure(reason, candidates = []) {
  return {
    ok: false,
    directory: null,
    candidates,
    source: 'auto',
    reason,
    reasonText: REASON_TEXT[reason] || reason,
  };
}

/**
 * Scans every known location and picks the candidate whose newest backup is
 * newest, by file time where the platform reports it.
 *
 * @returns {Promise<{ok: boolean, directory: string|null, candidates: object[],
 *   source: string, reason: string|null, reasonText: string|null}>}
 */
async function discoverBackups(env) {
  const profile = discoveryOf(env);
  if (!profile) return failure('no-filesystem');

  let candidates;
  try {
    candidates = candidateDirectories(profile);
  } catch {
    return failure('discovery-failed');
  }
  if (candidates.length === 0) return failure('no-candidates');

  const scanned = [];
  for (const candidate of candidates) {
    try {
      scanned.push(await scanCandidate(profile, candidate));
    } catch {
      scanned.push(candidateFailure(candidate.path, candidate.source, 'unreadable'));
    }
  }

  const valid = scanned.filter((candidate) => candidate.valid).sort(newer);
  if (valid.length === 0) {
    const unreadable = scanned.some((candidate) => candidate.reason === 'unreadable');
    const reasonText = unreadable
      ? 'no Super Productivity backups were found; some known folders could not be read'
      : REASON_TEXT['no-backups-found'];
    return {
      ...failure('no-backups-found', scanned),
      reasonText,
    };
  }

  return {
    ok: true,
    directory: valid[0].path,
    candidates: scanned,
    source: 'auto',
    reason: null,
    reasonText: null,
  };
}

function manualBackupsDir(env) {
  try {
    const settings = typeof env.settings === 'function' ? env.settings() : null;
    return String((settings && settings.backupsDir) || '').trim();
  } catch {
    return '';
  }
}

/**
 * The directory a build/render should read, honouring a manual setting before
 * detection. A manual directory is used even when detection would find
 * something else, but it is still validated here so the status panel can
 * explain an unreadable or empty choice instead of silently replacing it.
 */
async function backupsStatus(env) {
  const manual = manualBackupsDir(env);
  if (!manual) return discoverBackups(env);

  const profile = discoveryOf(env);
  if (!profile) {
    // Without filesystem access the choice is reported but cannot be checked.
    return {
      ok: true,
      directory: manual,
      candidates: [],
      source: 'setting',
      reason: null,
      reasonText: null,
    };
  }

  let scanned;
  try {
    scanned = await scanCandidate(profile, { path: manual, source: 'manual' });
  } catch {
    scanned = candidateFailure(manual, 'manual', 'unreadable');
  }

  if (scanned.valid) {
    return {
      ok: true,
      directory: manual,
      candidates: [scanned],
      source: 'setting',
      reason: null,
      reasonText: null,
    };
  }

  const reason = scanned.reason === 'unreadable' ? 'backups-unreadable' : 'no-readable-backup';
  const reasonText =
    scanned.reason === 'unreadable'
      ? 'the configured backups directory could not be read'
      : scanned.reason === 'no-backups'
        ? 'the configured backups directory holds no JSON backup files'
        : 'the configured backups directory does not exist';

  return {
    ok: false,
    directory: manual,
    candidates: [scanned],
    source: 'setting',
    reason,
    reasonText,
  };
}

module.exports = {
  candidateDirectories,
  discoverBackups,
  backupsStatus,
  discoveryOf,
  joinPath,
  REASON_TEXT,
  CANDIDATE_REASON_TEXT,
};
