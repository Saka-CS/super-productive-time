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
import { discoveryOf, directoryCapability, backupsStatus } from './discover.ts';
import type { BackupsReason, BackupsStatus } from './discover.ts';
import { logFailure } from './diagnosis.ts';
import type { BackupsCapability, EngineEnv } from './env.ts';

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
export type BuildFailureReason = BackupsReason | 'snapshot-write-failed' | 'snapshot-build-failed';

/** A build that produced no snapshot. */
export interface FailedBuild {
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

/** One operation's snapshot: the build it tried and what it then reads. */
export interface PreparedSnapshot {
  capability: BackupsCapability | null;
  build: SnapshotBuild;
  read: SnapshotRead;
}

/** How a build runs. */
export interface BuildOptions {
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

/** The backups capability, or why there is none. */
type ResolvedCapability =
  | { capability: BackupsCapability; reason: null }
  | { capability: null; reason: BackupsReason };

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
export async function resolveCapability(env: EngineEnv): Promise<ResolvedCapability> {
  if (typeof env.isDesktop === 'function' && !env.isDesktop()) {
    return { capability: null, reason: 'no-filesystem' };
  }

  const discovery = discoveryOf(env);
  if (discovery) {
    let source: BackupsStatus;
    try {
      source = await backupsStatus(env);
    } catch {
      return { capability: null, reason: 'discovery-failed' };
    }
    if (!source.ok) {
      return { capability: null, reason: source.reason || 'no-backups-found' };
    }
    return { capability: directoryCapability(discovery, source.directory), reason: null };
  }

  const legacy = typeof env.backups === 'function' ? env.backups() : null;
  if (!legacy) return { capability: null, reason: 'no-filesystem' };
  return { capability: legacy, reason: null };
}

/** A build result that produced no snapshot. */
function failedBuild(reason: BuildFailureReason, path: string): FailedBuild {
  return { ok: false, reason, snapshot: null, path, ageMs: null };
}

/**
 * Builds the snapshot from the newest readable backup. With `write:false` the
 * snapshot is built in memory only, so a plan can count accurately without
 * writing the snapshot file. Never throws.
 */
async function buildWith(
  env: EngineEnv,
  capability: BackupsCapability,
  { write }: BuildOptions,
): Promise<SnapshotBuild> {
  const path = env.snapshotFile.path;
  let readable: ReadableBackup | null;
  try {
    readable = await readNewestReadable(capability);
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
 * Resolves the capability, builds (persisting unless `write:false`) and reads
 * the snapshot once. Bulk operations reuse one prepared result so a directory
 * of notes renders from a single backup instead of one read per note.
 */
export async function prepareSnapshot(env: EngineEnv, options: BuildOptions = {}): Promise<PreparedSnapshot> {
  const write = options.write !== false;

  let capability: BackupsCapability | null = null;
  let build: SnapshotBuild;
  try {
    const resolved = await resolveCapability(env);
    capability = resolved.capability;
    build = capability
      ? await buildWith(env, capability, { write })
      : failedBuild(resolved.reason || 'no-filesystem', env.snapshotFile.path);
  } catch (error) {
    logFailure('building the hours snapshot', error);
    capability = null;
    build = failedBuild('snapshot-build-failed', env.snapshotFile.path);
  }

  let read: SnapshotRead;
  try {
    read = await readSnapshot(env);
  } catch {
    read = { snapshot: null, reason: 'snapshot-unreadable', ageMs: null };
  }

  // A non-persisting build is the freshest data available and lives only in
  // memory, so planning counts from it without writing the snapshot file.
  if (!write && build.ok && build.snapshot) {
    read = { snapshot: build.snapshot, reason: null, ageMs: build.ageMs };
  }

  return { capability, build, read };
}

/** Rebuilds the snapshot, persisting it unless `write:false`. Never throws. */
export async function rebuildSnapshot(env: EngineEnv, options: BuildOptions = {}): Promise<SnapshotBuild> {
  return (await prepareSnapshot(env, options)).build;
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
export function snapshotInfo(read: SnapshotRead | null): SnapshotInfo | null {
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
