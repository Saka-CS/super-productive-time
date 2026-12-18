'use strict';

// The hours snapshot: the single derived document every render reads.
//
// Fixed vault path, no setting. Desktop builds it from the newest readable
// backup before a render; mobile never builds it and uses whatever sync
// delivered. A failed build never deletes or rewrites an existing snapshot.

const { aggregate, aggregateActivity, readNewestReadable } = require('./backups.js');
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
 * The backups capability for the effective backups directory. This is the one
 * place that resolves manual setting versus detection, so settings, the status
 * panel, planning, execution and rendering all share a single rule.
 *
 * Mobile has no desktop filesystem, so the shared rendering path must not even
 * ask for the capability there. Older environments (and unit tests) that only
 * provide `env.backups()` keep working through the fallback below; the adapter
 * supplies `isDesktop` and `discovery` only.
 */
async function resolveCapability(env) {
  if (typeof env.isDesktop === 'function' && !env.isDesktop()) {
    return { capability: null, reason: 'no-filesystem' };
  }

  const discovery = discoveryOf(env);
  if (discovery) {
    let source;
    try {
      source = await backupsStatus(env);
    } catch {
      return { capability: null, reason: 'discovery-failed' };
    }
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
        stat:
          typeof discovery.stat === 'function'
            ? (name) => discovery.stat(source.directory, name)
            : undefined,
      },
      reason: null,
    };
  }

  const legacy = typeof env.backups === 'function' ? env.backups() : null;
  if (!legacy) return { capability: null, reason: 'no-filesystem' };
  return { capability: legacy, reason: null };
}

/**
 * Builds the snapshot from the newest readable backup. With `write:false` the
 * snapshot is built in memory only, so a plan can count accurately without
 * changing a single byte of the vault. Never throws.
 */
async function buildWith(env, capability, { write }) {
  let readable;
  try {
    readable = await readNewestReadable(capability);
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
    activity: aggregateActivity(readable.backup, env.moment),
  };

  if (write === false) {
    return { ok: true, reason: null, snapshot, path: SNAPSHOT_PATH, ageMs: 0 };
  }

  try {
    await env.vault.createFolder(SNAPSHOT_FOLDER);
    await env.vault.write(SNAPSHOT_PATH, serialize(snapshot));
  } catch {
    return { ok: false, reason: 'snapshot-write-failed', snapshot: null, path: SNAPSHOT_PATH, ageMs: null };
  }

  return { ok: true, reason: null, snapshot, path: SNAPSHOT_PATH, ageMs: 0 };
}

/**
 * Resolves the capability, builds (persisting unless `write:false`) and reads
 * the snapshot once. Bulk operations reuse one prepared result so a directory
 * of notes renders from a single backup instead of one read per note.
 *
 * @param {object} env
 * @param {{write?: boolean}} [options] `write:false` builds in memory only
 * @returns {Promise<{capability: object|null, build: object|null, read: object}>}
 */
async function prepareSnapshot(env, options = {}) {
  const write = options.write !== false;

  let capability = null;
  let build = null;
  try {
    const resolved = await resolveCapability(env);
    capability = resolved.capability;
    build = capability
      ? await buildWith(env, capability, { write })
      : {
          ok: false,
          reason: resolved.reason || 'no-filesystem',
          snapshot: null,
          path: SNAPSHOT_PATH,
          ageMs: null,
        };
  } catch {
    capability = null;
    build = {
      ok: false,
      reason: 'snapshot-build-failed',
      snapshot: null,
      path: SNAPSHOT_PATH,
      ageMs: null,
    };
  }

  let read;
  try {
    read = await readSnapshot(env);
  } catch {
    read = { snapshot: null, reason: 'snapshot-unreadable', ageMs: null };
  }

  // A non-persisting build is the freshest data available and lives only in
  // memory, so planning counts from it without changing the vault.
  if (!write && build.ok && build.snapshot) {
    read = { snapshot: build.snapshot, reason: null, ageMs: build.ageMs };
  }

  return { capability, build, read };
}

/** Rebuilds the snapshot, persisting it unless `write:false`. Never throws. */
async function rebuildSnapshot(env, options = {}) {
  return (await prepareSnapshot(env, options)).build;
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
 * Positive hours of one snapshot day, in milliseconds. Snapshot days are
 * expected to hold only positive values; summing the positive ones keeps a
 * hand-edited or partially synced file honest.
 */
function dayTotalMs(projects) {
  if (!projects || typeof projects !== 'object' || Array.isArray(projects)) return 0;
  let total = 0;
  for (const value of Object.values(projects)) {
    const ms = Number(value);
    if (Number.isFinite(ms) && ms > 0) total += ms;
  }
  return total;
}

/** The compact snapshot facts every outcome and Notice carries. */
function snapshotInfo(read) {
  if (!read || !read.snapshot) return null;
  return {
    generatedAt: read.snapshot.generatedAt,
    sourceBackup: read.snapshot.sourceBackup,
    ageMs: read.ageMs,
  };
}

/**
 * How many days in the snapshot carry tracked hours.
 */
function trackedDayCount(snapshot) {
  const days = snapshot && snapshot.days;
  if (!days || typeof days !== 'object' || Array.isArray(days)) return 0;

  let count = 0;
  for (const projects of Object.values(days)) {
    if (dayTotalMs(projects) > 0) count += 1;
  }
  return count;
}

/**
 * How many distinct days carry tracked hours, focus sessions or tasks done.
 * A snapshot without an `activity` object predates activity data, so the
 * count falls back to tracked days; no snapshot counts zero.
 */
function activityDayCount(snapshot) {
  const activity = snapshot && snapshot.activity;
  if (!activity || typeof activity !== 'object' || Array.isArray(activity)) {
    return trackedDayCount(snapshot);
  }

  const days = new Set();
  const tracked = snapshot.days;
  if (tracked && typeof tracked === 'object' && !Array.isArray(tracked)) {
    for (const [day, projects] of Object.entries(tracked)) {
      if (dayTotalMs(projects) > 0) days.add(day);
    }
  }
  for (const [day, counts] of Object.entries(activity)) {
    if (!counts || typeof counts !== 'object') continue;
    const focus = Number(counts.focusSessions);
    const done = Number(counts.tasksDone);
    if ((Number.isInteger(focus) && focus > 0) || (Number.isInteger(done) && done > 0)) {
      days.add(day);
    }
  }
  return days.size;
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
  resolveCapability,
  prepareSnapshot,
  rebuildSnapshot,
  readSnapshot,
  dayTotalMs,
  snapshotInfo,
  trackedDayCount,
  activityDayCount,
  formatAge,
};
