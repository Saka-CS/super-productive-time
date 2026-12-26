// Finding Super Productivity's automatic backups.
//
// Super Productivity writes backups into its Electron `userData` directory,
// whose location depends on how the app was installed. This module knows the
// known locations and picks the one holding the newest readable backup.
//
// It is Obsidian-free and also Node-global-free: the platform, home directory
// and process environment arrive through the injected environment. Tests use
// an in-memory profile with the same shape.
//
// Windows and macOS candidate locations are implemented from Super
// Productivity's source. Only the Linux locations have been exercised on a
// real machine, so the other two are deliberately reported as candidates but
// not claimed as verified.

import { backupFiles, readNewestReadable } from './backups.ts';
import {
  discoveryReasonText,
  candidateReasonText,
  backupsStatusReasonText,
  logFailure,
} from './diagnosis.ts';
import type { BackupsCapability, DiscoveryCapability, EngineEnv } from './env.ts';

/** A directory that may hold backups, and what put it on the list. */
interface CandidateDirectory {
  path: string;
  source:
    | 'windows-roaming'
    | 'windows-msix'
    | 'macos-application-support'
    | 'flatpak'
    | 'xdg-config'
    | 'dot-config'
    | 'snap'
    | 'manual';
}

/** Why a candidate cannot be used. */
type CandidateReason = 'not-found' | 'unreadable' | 'no-backups' | 'no-readable-backup';

/** A candidate that holds a readable backup. */
interface ReadableCandidate extends CandidateDirectory {
  valid: true;
  /** how many backup files it holds, readable or not */
  count: number;
  /** the newest readable backup's filename and time */
  newest: string;
  mtimeMs: number | null;
  reason: null;
  reasonText: null;
}

/** A candidate that cannot be used. */
interface FailedCandidate extends CandidateDirectory {
  valid: false;
  count: number;
  newest: null;
  mtimeMs: null;
  reason: CandidateReason;
  reasonText: string;
}

type ScannedCandidate = ReadableCandidate | FailedCandidate;

/** Why there is no usable backups directory. */
export type BackupsReason =
  | 'no-filesystem'
  | 'discovery-failed'
  | 'no-candidates'
  | 'no-backups-found'
  | 'no-readable-backup'
  | 'backups-unreadable';

/** The backups directory to read, or why there is none. */
export type BackupsStatus = {
  candidates: ScannedCandidate[];
  /** detection, or the person's own setting */
  source: 'auto' | 'setting';
} & (
  | { ok: true; directory: string; reason: null; reasonText: null }
  | {
      ok: false;
      /** a manual directory that cannot be used; null when detection found none */
      directory: string | null;
      reason: BackupsReason;
      reasonText: string;
    }
);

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

/** Joins path segments with the separator of the simulated platform. */
export function joinPath(platform: string, ...segments: string[]): string {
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

function homePath(profile: DiscoveryCapability, ...segments: string[]): string {
  return joinPath(profile.platform, profile.home, ...segments);
}

function windowsAppData(
  profile: DiscoveryCapability,
  variable: string,
  fallbackSegments: string[],
): string {
  const env = profile.env || {};
  const raw = env[variable];
  const value = typeof raw === 'string' ? raw.trim() : '';
  return value || homePath(profile, ...fallbackSegments);
}

/**
 * Candidate backup directories for the injected platform, in probe order.
 * Duplicates are removed while preserving the first (most specific) position.
 */
export function candidateDirectories(profile: DiscoveryCapability): CandidateDirectory[] {
  const platform = profile.platform;
  const candidates: CandidateDirectory[] = [];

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

  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    if (seen.has(candidate.path)) return false;
    seen.add(candidate.path);
    return true;
  });
}

function candidateFailure(
  path: string,
  source: CandidateDirectory['source'],
  reason: CandidateReason,
  count = 0,
): FailedCandidate {
  return {
    path,
    source,
    valid: false,
    count,
    newest: null,
    mtimeMs: null,
    reason,
    reasonText: candidateReasonText(reason),
  };
}

/** One directory of the local profile as a backups capability: list, read and stat. */
export function directoryCapability(profile: DiscoveryCapability, directory: string): BackupsCapability {
  return {
    list: async () => profile.listDir(directory),
    read: async (name) => profile.readFile(directory, name),
    stat:
      typeof profile.stat === 'function' ? async (name) => profile.stat!(directory, name) : undefined,
  };
}

/**
 * Validates one candidate by it holding a readable backup, the same check a
 * rebuild makes, not by the directory or its JSON files existing. `newest` and
 * `mtimeMs` are the newest readable backup's. An unreadable candidate is a
 * recorded failure, not a thrown error.
 */
async function scanCandidate(
  profile: DiscoveryCapability,
  candidate: CandidateDirectory,
): Promise<ScannedCandidate> {
  let names: string[];
  try {
    names = await profile.listDir(candidate.path);
  } catch (error) {
    const reason = error && (error as { code?: unknown }).code === 'ENOENT' ? 'not-found' : 'unreadable';
    return candidateFailure(candidate.path, candidate.source, reason);
  }

  const count = backupFiles(names).length;
  if (count === 0) {
    return candidateFailure(candidate.path, candidate.source, 'no-backups');
  }

  const newest = await readNewestReadable({
    ...directoryCapability(profile, candidate.path),
    list: async () => names,
  });
  if (!newest) {
    return candidateFailure(candidate.path, candidate.source, 'no-readable-backup', count);
  }

  return {
    path: candidate.path,
    source: candidate.source,
    valid: true,
    count,
    newest: newest.name,
    mtimeMs: newest.mtimeMs,
    reason: null,
    reasonText: null,
  };
}

/** Newest by file time when both have one, then by filename. */
function newer(a: ReadableCandidate, b: ReadableCandidate): number {
  if (a.mtimeMs !== null && b.mtimeMs !== null && a.mtimeMs !== b.mtimeMs) {
    return b.mtimeMs - a.mtimeMs;
  }
  if (a.newest !== b.newest) return a.newest < b.newest ? 1 : -1;
  return (b.mtimeMs || 0) - (a.mtimeMs || 0);
}

/** The local profile, or why it cannot be looked through. */
type LocalProfile =
  | { profile: DiscoveryCapability; reason: null }
  | { profile: null; reason: 'no-filesystem' | 'discovery-failed' };

function localProfile(env: EngineEnv): LocalProfile {
  try {
    const profile = env.discovery();
    return profile ? { profile, reason: null } : { profile: null, reason: 'no-filesystem' };
  } catch (error) {
    logFailure('opening the filesystem', error);
    return { profile: null, reason: 'discovery-failed' };
  }
}

/** Whether this device has a filesystem to find backups on; a phone has none. */
export function hasFilesystem(env: EngineEnv): boolean {
  return localProfile(env).reason !== 'no-filesystem';
}

function failure(
  reason: BackupsReason,
  candidates: ScannedCandidate[] = [],
): BackupsStatus & { ok: false } {
  return {
    ok: false,
    directory: null,
    candidates,
    source: 'auto',
    reason,
    reasonText: discoveryReasonText(reason),
  };
}

/**
 * Scans every known location and picks the candidate whose newest readable
 * backup is newest, by file time where the platform reports it.
 */
export async function discoverBackups(env: EngineEnv): Promise<BackupsStatus> {
  const { profile, reason } = localProfile(env);
  if (!profile) return failure(reason);

  let candidates: CandidateDirectory[];
  try {
    candidates = candidateDirectories(profile);
  } catch {
    return failure('discovery-failed');
  }
  if (candidates.length === 0) return failure('no-candidates');

  const scanned: ScannedCandidate[] = [];
  for (const candidate of candidates) {
    try {
      scanned.push(await scanCandidate(profile, candidate));
    } catch {
      scanned.push(candidateFailure(candidate.path, candidate.source, 'unreadable'));
    }
  }

  const [best] = scanned.filter((candidate) => candidate.valid).sort(newer);
  if (!best) {
    // Backup files that cannot be read are something to act on, unlike having
    // none, so they win over a folder that could not be opened.
    if (scanned.some((candidate) => candidate.reason === 'no-readable-backup')) {
      return failure('no-readable-backup', scanned);
    }
    const unreadable = scanned.some((candidate) => candidate.reason === 'unreadable');
    return {
      ...failure('no-backups-found', scanned),
      reasonText: discoveryReasonText('no-backups-found', { unreadable }),
    };
  }

  return {
    ok: true,
    directory: best.path,
    candidates: scanned,
    source: 'auto',
    reason: null,
    reasonText: null,
  };
}

function manualBackupsDir(env: EngineEnv): string {
  return env.settings().backupsDir.trim();
}

/**
 * The directory a build/render should read, honouring a manual setting before
 * detection. A manual directory is used even when detection would find
 * something else, but it is still validated here so setup health can
 * explain a choice that is unreadable, empty or without a readable backup
 * instead of silently replacing it.
 */
export async function backupsStatus(env: EngineEnv): Promise<BackupsStatus> {
  const manual = manualBackupsDir(env);
  if (!manual) return discoverBackups(env);

  const { profile, reason: profileReason } = localProfile(env);
  if (profileReason === 'discovery-failed') {
    return { ...failure(profileReason), directory: manual, source: 'setting' };
  }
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

  let scanned: ScannedCandidate;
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
  const reasonText = backupsStatusReasonText(scanned.reason);

  return {
    ok: false,
    directory: manual,
    candidates: [scanned],
    source: 'setting',
    reason,
    reasonText,
  };
}

/** The backups to build from, or why there are none. */
type FoundBackups =
  | { capability: BackupsCapability; reason: null }
  | { capability: null; reason: BackupsReason };

/**
 * The backups a build reads, from the same directory `backupsStatus` reports,
 * so settings, setup health, planning and rendering share one rule.
 */
export async function findBackups(env: EngineEnv): Promise<FoundBackups> {
  const { profile, reason } = localProfile(env);
  if (!profile) return { capability: null, reason };

  const status = await backupsStatus(env);
  if (!status.ok) return { capability: null, reason: status.reason };
  return { capability: directoryCapability(profile, status.directory), reason: null };
}
