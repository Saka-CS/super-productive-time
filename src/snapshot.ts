// The hours snapshot: the single derived document every render reads.
//
// Read and written only through the environment's `snapshotFile`; where that
// file lives is the adapter's business. Desktop builds it from the newest
// readable backup before a render; mobile never builds it and uses whatever
// sync delivered. A failed build never deletes or rewrites an existing snapshot.

import {
  DAY_KEY,
  isPlainObject,
  positiveCount,
  aggregate,
  aggregateActivity,
  formatSnapshotTimestamp,
  readNewestReadable,
} from './backups.ts';
import type { ActivityByDay, HoursByDay, ReadableBackup } from './backups.ts';
import { findBackups } from './discover.ts';
import type { BackupsReason } from './discover.ts';
import { logFailure, missingSnapshotText } from './diagnosis.ts';
import type { EngineEnv } from './env.ts';

/** The hours snapshot, as a build writes it. */
export interface HoursSnapshot {
  /** when it was built, by `formatSnapshotTimestamp` */
  generatedAt: string;
  /** the backup's filename; null only for the Example, which has none */
  sourceBackup: string | null;
  /** tracked milliseconds */
  days: HoursByDay;
  activity: ActivityByDay;
}

/**
 * A snapshot as it is read. Only the timestamp and `days` being an object are
 * checked: the file may be hand-edited, partially synced or older than activity
 * data, so each reader checks the days, activity and source it uses.
 */
export interface StoredSnapshot {
  generatedAt: string;
  sourceBackup?: unknown;
  days: Record<string, unknown>;
  activity?: unknown;
}

/** What reading the snapshot gave: a snapshot, or why there is none. */
export type SnapshotRead =
  | {
      snapshot: StoredSnapshot;
      reason: null;
      /** null when the timestamp is not a date */
      ageMs: number | null;
    }
  | {
      snapshot: null;
      reason: 'snapshot-unreadable' | 'no-snapshot' | 'invalid-snapshot';
      ageMs: null;
    };

/** Why a build produced no snapshot. */
type BuildFailureReason = BackupsReason | 'snapshot-write-failed' | 'snapshot-build-failed';

/** A build that produced no snapshot. */
interface FailedBuild {
  ok: false;
  reason: BuildFailureReason;
  snapshot: null;
  path: string;
  ageMs: null;
}

/** What building the snapshot gave. */
export type SnapshotBuild =
  | { ok: true; reason: null; snapshot: HoursSnapshot; path: string; ageMs: number }
  | FailedBuild;

/** Why an operation has no snapshot to render from. */
export type MissingSnapshotReason = BuildFailureReason | NonNullable<SnapshotRead['reason']>;

/** A snapshot an operation can render from. */
export interface AvailableSnapshot {
  snapshot: StoredSnapshot;
  ageMs: number | null;
  missing: null;
}

/** One operation's snapshot, or the one explained reason there is none. */
export type PreparedSnapshot =
  | AvailableSnapshot
  | {
      snapshot: null;
      ageMs: null;
      missing: {
        reason: MissingSnapshotReason;
        /** the cause, that nothing was written, and the fix */
        text: string;
      };
    };

/** How a build runs. */
interface BuildOptions {
  /** `false` builds in memory only */
  write?: boolean;
}

/** The compact snapshot facts every outcome and Notice carries. */
export interface SnapshotInfo {
  generatedAt: string;
  /** as stored, so unchecked */
  sourceBackup: unknown;
  ageMs: number | null;
}

export function serialize(snapshot: HoursSnapshot): string {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

function validSnapshot(value: unknown): value is StoredSnapshot {
  return (
    isPlainObject(value) &&
    typeof value.generatedAt === 'string' &&
    isPlainObject(value.days)
  );
}

/** A build result that produced no snapshot. */
function failedBuild(reason: BuildFailureReason, path: string): FailedBuild {
  return { ok: false, reason, snapshot: null, path, ageMs: null };
}

/**
 * Builds the snapshot from the newest readable backup, persisting it unless
 * `write:false`, which builds in memory only so a plan can count accurately
 * without writing the snapshot file. Never throws.
 */
export async function rebuildSnapshot(env: EngineEnv, options: BuildOptions = {}): Promise<SnapshotBuild> {
  try {
    return await buildSnapshot(env, options);
  } catch (error) {
    logFailure('building the hours snapshot', error);
    return failedBuild('snapshot-build-failed', env.snapshotFile.path);
  }
}

async function buildSnapshot(env: EngineEnv, { write }: BuildOptions): Promise<SnapshotBuild> {
  const path = env.snapshotFile.path;
  const backups = await findBackups(env);
  if (!backups.capability) return failedBuild(backups.reason, path);

  let readable: ReadableBackup | null;
  try {
    readable = await readNewestReadable(backups.capability);
  } catch {
    return failedBuild('backups-unreadable', path);
  }

  if (!readable) {
    return failedBuild('no-readable-backup', path);
  }

  const snapshot: HoursSnapshot = {
    generatedAt: formatSnapshotTimestamp(env.now()),
    sourceBackup: readable.name,
    days: aggregate(readable.backup),
    activity: aggregateActivity(readable.backup, env.moment),
  };

  if (write === false) {
    return { ok: true, reason: null, snapshot, path, ageMs: 0 };
  }

  try {
    await env.snapshotFile.write(serialize(snapshot));
  } catch (error) {
    logFailure('writing the hours snapshot', error);
    return failedBuild('snapshot-write-failed', path);
  }

  return { ok: true, reason: null, snapshot, path, ageMs: 0 };
}

/**
 * The snapshot one operation renders from: the one just built, or else the
 * file as it stands, or else why there is neither. Never throws.
 */
export async function prepareSnapshot(env: EngineEnv, options: BuildOptions = {}): Promise<PreparedSnapshot> {
  const build = await rebuildSnapshot(env, options);
  if (build.ok) return { snapshot: build.snapshot, ageMs: build.ageMs, missing: null };

  const loaded = await loadSnapshot(env);
  // A phone never builds, so what is wrong is the file it was waiting for. A
  // desktop builds that file, so what is wrong is why it could not.
  if (!loaded.missing || build.reason === 'no-filesystem') return loaded;
  return missingSnapshot(build.reason);
}

/** The snapshot of an operation that never builds one: the file as it stands. Never throws. */
export async function loadSnapshot(env: EngineEnv): Promise<PreparedSnapshot> {
  const read = await readSnapshot(env);
  if (!read.snapshot) return missingSnapshot(read.reason);
  return { snapshot: read.snapshot, ageMs: read.ageMs, missing: null };
}

function missingSnapshot(reason: MissingSnapshotReason): PreparedSnapshot {
  return { snapshot: null, ageMs: null, missing: { reason, text: missingSnapshotText(reason) } };
}

/** Reads the snapshot file as it currently stands. */
export async function readSnapshot(env: EngineEnv): Promise<SnapshotRead> {
  let raw: string | null;
  try {
    raw = await env.snapshotFile.read();
  } catch {
    return { snapshot: null, reason: 'snapshot-unreadable', ageMs: null };
  }
  if (raw === null || raw === undefined) {
    return { snapshot: null, reason: 'no-snapshot', ageMs: null };
  }

  let snapshot: unknown;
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
export function dayTotalMs(projects: unknown): number {
  if (!isPlainObject(projects)) return 0;
  let total = 0;
  for (const value of Object.values(projects)) {
    const ms = Number(value);
    if (Number.isFinite(ms) && ms > 0) total += ms;
  }
  return total;
}

/** The compact snapshot facts every outcome and Notice carries. */
export function snapshotInfo(prepared: PreparedSnapshot): SnapshotInfo | null {
  if (!prepared.snapshot) return null;
  return {
    generatedAt: prepared.snapshot.generatedAt,
    sourceBackup: prepared.snapshot.sourceBackup,
    ageMs: prepared.ageMs,
  };
}

/**
 * How many days in the snapshot carry tracked hours.
 */
export function trackedDayCount(snapshot: StoredSnapshot | null): number {
  const days = snapshot && snapshot.days;
  if (!isPlainObject(days)) return 0;

  let count = 0;
  for (const projects of Object.values(days)) {
    if (dayTotalMs(projects) > 0) count += 1;
  }
  return count;
}

/**
 * How many distinct days carry tracked hours, focus sessions or tasks done.
 * Only valid `YYYY-MM-DD` keys count, as in backfill planning. A snapshot
 * without an `activity` object predates activity data, so the count falls
 * back to tracked days; no snapshot counts zero.
 */
export function activityDayCount(snapshot: StoredSnapshot | null): number {
  const activity = snapshot && snapshot.activity;
  if (!snapshot || !isPlainObject(activity)) return trackedDayCount(snapshot);

  const days = new Set<string>();
  const tracked = isPlainObject(snapshot.days) ? snapshot.days : {};
  for (const [day, projects] of Object.entries(tracked)) {
    if (DAY_KEY.test(day) && dayTotalMs(projects) > 0) days.add(day);
  }
  for (const [day, counts] of Object.entries(activity)) {
    if (!DAY_KEY.test(day) || !isPlainObject(counts)) continue;
    if (positiveCount(counts.focusSessions) > 0 || positiveCount(counts.tasksDone) > 0) {
      days.add(day);
    }
  }
  return days.size;
}

/** `just now`, `3 minutes old`, `2 hours old`, `4 days old`. */
export function formatAge(ageMs: number | null | undefined): string {
  if (ageMs === null || ageMs === undefined || !Number.isFinite(ageMs)) return 'age unknown';
  if (ageMs < 60 * 1000) return 'just now';

  const minutes = Math.floor(ageMs / (60 * 1000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} old`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} old`;

  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} old`;
}
