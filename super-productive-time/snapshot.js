'use strict';

// The hours snapshot: the single derived document every render reads.
//
// Fixed vault path, no setting. Desktop builds it from the newest readable
// backup before a render; mobile never builds it and uses whatever sync
// delivered. A failed build never deletes or rewrites an existing snapshot.

const { aggregate, readNewestReadable } = require('./backups.js');
const { discoveryOf, backupsStatus } = require('./discover.js');

const SNAPSHOT_FOLDER = 'super-productive-time';
const SNAPSHOT_PATH = `${SNAPSHOT_FOLDER}/snapshot.json`;

function serialize(snapshot) {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

function validSnapshot(value) {
  return (
    value &&
    typeof value === 'object' &&
    typeof value.generatedAt === 'string' &&
    value.days &&
    typeof value.days === 'object' &&
    !Array.isArray(value.days)
  );
}

/**
/**
 * The backups capability for the directory a build should read. When the
 * environment exposes discovery, the engine resolves the effective directory
 * itself (manual setting first, then detection) so settings, tests and the
 * adapter share one rule. The legacy pre-bound capability remains the fallback
 * for environments that only provide `env.backups()`.
 */
async function backupsReader(env, capability) {
  if (typeof env.isDesktop === 'function' && !env.isDesktop()) {
    return { capability: null, reason: 'no-filesystem' };
  }

  const discovery = discoveryOf(env);

  if (discovery) {
    const source = await backupsStatus(env);
    if (!source.ok) {
      return { capability: null, reason: source.reason || 'no-backups-found' };
    }
    return {
      capability: {
        async list() {
          return discovery.listDir(source.directory);
        },
        async read(name) {
          return discovery.readFile(source.directory, name);
        },
      },
      reason: null,
    };
  }

  if (!capability) return { capability: null, reason: 'no-filesystem' };
  return { capability, reason: null };
}

/**
 * The backups capability, or null when this platform cannot reach one.
 *
 * Mobile has no desktop filesystem, so the shared rendering path must not even
 * ask for the capability there. `isDesktop` is supplied by the adapter from
 * Obsidian's desktop check; when an older environment omits it the existing
 * `backups()` contract still applies.
 */
function backupsCapability(env) {
  if (typeof env.isDesktop === 'function' && !env.isDesktop()) return null;
  return typeof env.backups === 'function' ? env.backups() : null;
}

/**
 * Builds and writes the snapshot. Resolves to
 * `{ok, reason, snapshot, path, ageMs}` and never throws.
 *
 * A capability resolved by the caller is reused, so the filesystem is never
 * asked twice for the same operation.
 */
async function buildSnapshot(env, capability = backupsCapability(env)) {
  let reader;
  try {
    reader = await backupsReader(env, capability);
  } catch {
    return { ok: false, reason: 'discovery-failed', snapshot: null, path: SNAPSHOT_PATH, ageMs: null };
  }

  if (!reader.capability) {
    return {
      ok: false,
      reason: reader.reason || 'no-filesystem',
      snapshot: null,
      path: SNAPSHOT_PATH,
      ageMs: null,
    };
  }

  let readable;
  try {
    readable = await readNewestReadable(reader.capability);
  } catch {
    return { ok: false, reason: 'backups-unreadable', snapshot: null, path: SNAPSHOT_PATH, ageMs: null };
  }

  if (!readable) {
    return { ok: false, reason: 'no-readable-backup', snapshot: null, path: SNAPSHOT_PATH, ageMs: null };
  }

  const snapshot = {
    generatedAt: env.now().format('YYYY-MM-DDTHH:mm:ssZ'),
    sourceBackup: readable.name,
    days: aggregate(readable.backup),
  };

  try {
    await env.vault.createFolder(SNAPSHOT_FOLDER);
    await env.vault.write(SNAPSHOT_PATH, serialize(snapshot));
  } catch {
    return { ok: false, reason: 'snapshot-write-failed', snapshot: null, path: SNAPSHOT_PATH, ageMs: null };
  }

  return { ok: true, reason: null, snapshot, path: SNAPSHOT_PATH, ageMs: 0 };
}

/**
 * Reads the snapshot currently in the vault.
 * @returns {Promise<{snapshot: object|null, reason: string|null, ageMs: number|null}>}
 */
async function readSnapshot(env) {
  let raw;
  try {
    raw = await env.vault.read(SNAPSHOT_PATH);
  } catch {
    return { snapshot: null, reason: 'snapshot-unreadable', ageMs: null };
  }
  if (raw === null || raw === undefined) {
    return { snapshot: null, reason: 'no-snapshot', ageMs: null };
  }

  let snapshot;
  try {
    snapshot = JSON.parse(String(raw).replace(/^\uFEFF/, ''));
  } catch {
    return { snapshot: null, reason: 'invalid-snapshot', ageMs: null };
  }
  if (!validSnapshot(snapshot)) {
    return { snapshot: null, reason: 'invalid-snapshot', ageMs: null };
  }

  const generated = env.moment(snapshot.generatedAt);
  const ageMs = generated.isValid()
    ? Math.max(0, env.now().diff(generated))
    : null;

  return { snapshot, reason: null, ageMs };
}

/**
 * How many days in the snapshot carry tracked hours. Snapshot days are
 * expected to hold only positive values; counting the positive ones keeps a
 * hand-edited or partially synced file honest.
 */
function trackedDayCount(snapshot) {
  const days = snapshot && snapshot.days;
  if (!days || typeof days !== 'object' || Array.isArray(days)) return 0;

  let count = 0;
  for (const projects of Object.values(days)) {
    if (!projects || typeof projects !== 'object') continue;
    let dayMs = 0;
    for (const value of Object.values(projects)) {
      const ms = Number(value);
      if (Number.isFinite(ms) && ms > 0) dayMs += ms;
    }
    if (dayMs > 0) count += 1;
  }
  return count;
}

/** `just now`, `3 minutes old`, `2 hours old`, `4 days old`. */function formatAge(ageMs) {
  if (ageMs === null || ageMs === undefined || !Number.isFinite(ageMs)) return 'age unknown';
  if (ageMs < 60 * 1000) return 'just now';

  const minutes = Math.floor(ageMs / (60 * 1000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} old`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} old`;

  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} old`;
}

module.exports = {
  SNAPSHOT_FOLDER,
  SNAPSHOT_PATH,
  serialize,
  backupsCapability,
  buildSnapshot,
  readSnapshot,
  trackedDayCount,
  formatAge,
};
