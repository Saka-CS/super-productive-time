// Reading Super Productivity automatic backups and turning them into per-day,
// per-project tracked hours.
//
// Facts this file relies on (see /tmp/opencode/sp-hours-research/NOTES.md):
// - automatic backups are named `YYYY-MM-DD_HHmmss.json` in local time, but a
//   manually exported or copied JSON file may sit beside them;
// - task stores are `task`, `archiveYoung.task` and `archiveOld.task`;
// - a parent's time is exactly the sum of its children, so only leaves count;
// - `timeSpentOnDay` values are milliseconds keyed by local calendar day;
// - tasks with no/unknown project belong to Inbox.

import type moment from 'moment';
import type { BackupsCapability, MomentLibrary } from './env.ts';

/** Tracked milliseconds per project title, per day key. */
export type HoursByDay = Record<string, Record<string, number>>;

/** One day's activity counts. */
export interface ActivityCounts {
  focusSessions: number;
  tasksDone: number;
  tasksCreated: number;
}

/** Activity counts per day key. */
export type ActivityByDay = Record<string, ActivityCounts>;

/** A parsed backup, or one record in it: an object whose fields are still unchecked. */
type BackupRecord = Record<string, unknown>;

/** A backup file and its time, or null when the capability reports none. */
interface BackupFile {
  name: string;
  mtimeMs: number | null;
}

/** The newest backup that could be read. */
export interface ReadableBackup extends BackupFile {
  backup: BackupRecord;
}

export const BACKUP_FILE = /\.json$/i;

export const INBOX_TITLE = 'Inbox';

/** A snapshot and backup day key: a local `YYYY-MM-DD` date. */
export const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

// Day keys, month keys and the snapshot timestamp are always written in Western
// digits, whatever the display language is (ADR-0006). Each formatter clones
// the moment and switches only the clone to `en`, at format time: the caller's
// moment keeps its locale and week convention, and any week arithmetic must
// already have happened in the plugin's private locale (calendar.ts).
function formatInEn(date: moment.Moment, pattern: string): string {
  return date.clone().locale('en').format(pattern);
}

/** A moment's day key: `YYYY-MM-DD` in Western digits. */
export function formatDayKey(date: moment.Moment): string {
  return formatInEn(date, 'YYYY-MM-DD');
}

/** A moment's month key: `YYYY-MM` in Western digits. */
export function formatMonthKey(date: moment.Moment): string {
  return formatInEn(date, 'YYYY-MM');
}

/** A moment as the snapshot's `generatedAt`: `YYYY-MM-DDTHH:mm:ssZ` in Western digits. */
export function formatSnapshotTimestamp(date: moment.Moment): string {
  return formatInEn(date, 'YYYY-MM-DDTHH:mm:ssZ');
}

/** A non-null, non-array object: the shape every snapshot and store map must have. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** A non-null object, arrays included: enough to look a field up on. */
function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

/** A stored count as a number: its value when a positive integer, otherwise zero. */
export function positiveCount(value: unknown): number {
  const count = Number(value);
  return Number.isInteger(count) && count > 0 ? count : 0;
}

/**
 * Any JSON file in the backups directory is a candidate backup. The spec reads
 * the newest `*.json`, and a filename says nothing reliable about its age.
 */
export function isBackupFile(name: unknown): name is string {
  return typeof name === 'string' && BACKUP_FILE.test(name);
}

export function backupFiles(names: unknown): string[] {
  return (Array.isArray(names) ? names : []).filter(isBackupFile);
}

/** Filename order, newest first. */
function byNameNewestFirst(a: string, b: string): number {
  return a < b ? 1 : a > b ? -1 : 0;
}

/** A file's time from the capability, or null when it reports none. */
async function fileTime(capability: BackupsCapability, name: string): Promise<number | null> {
  if (typeof capability.stat !== 'function') return null;
  try {
    const stats = await capability.stat(name);
    return stats && Number.isFinite(stats.mtimeMs) && stats.mtimeMs > 0 ? stats.mtimeMs : null;
  } catch {
    return null;
  }
}

/**
 * Backup files newest first, as `{name, mtimeMs}`: by file time when the
 * capability reports it and by filename otherwise. A file that cannot be
 * stat'ed sorts after one that can, so a readable timestamp always wins.
 */
async function newestBackupFiles(capability: BackupsCapability, names: unknown): Promise<BackupFile[]> {
  const files = await Promise.all(
    backupFiles(names).map(async (name) => ({ name, mtimeMs: await fileTime(capability, name) })),
  );
  return files.sort(
    (a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0) || byNameNewestFirst(a.name, b.name),
  );
}

/**
 * Parses a readable backup, or throws. Super Productivity always writes its
 * task store, even with no tasks yet, so JSON without one is some other file:
 * building from it would replace a good snapshot with an empty one (ADR-0002).
 */
function parseBackup(raw: unknown): BackupRecord {
  const text = String(raw).replace(/^\uFEFF/, '');
  const parsed: unknown = JSON.parse(text);
  if (!isPlainObject(parsed)) throw new Error('backup root is not an object');
  if (!isPlainObject(parsed.task) || !isPlainObject(parsed.task.entities)) {
    throw new Error('backup has no task store');
  }
  return parsed;
}

/**
 * Reads backups newest-first until one parses. A corrupt newest file must not
 * make history disappear when an older backup is intact.
 */
export async function readNewestReadable(capability: BackupsCapability): Promise<ReadableBackup | null> {
  const files = await newestBackupFiles(capability, await capability.list());
  for (const { name, mtimeMs } of files) {
    try {
      const backup = parseBackup(await capability.read(name));
      return { name, mtimeMs, backup };
    } catch {
      // Try the next newest file.
    }
  }
  return null;
}

function projectTitle(projects: Record<string, unknown>, projectId: unknown): string {
  const project = projectId ? projects[String(projectId)] : null;
  const title = isObject(project) ? project.title : null;
  return typeof title === 'string' && title.length > 0 ? title : INBOX_TITLE;
}

function taskStores(backup: BackupRecord): unknown[] {
  return [
    isObject(backup.archiveOld) ? backup.archiveOld.task : null,
    isObject(backup.archiveYoung) ? backup.archiveYoung.task : null,
    backup.task,
  ];
}

/** Deduplicated tasks; later stores (newer data) win on id conflicts. */
export function collectTasks(backup: BackupRecord): BackupRecord[] {
  const byId = new Map<string, BackupRecord>();
  for (const store of taskStores(backup)) {
    if (!isObject(store) || !isObject(store.entities)) continue;
    for (const [id, task] of Object.entries(store.entities)) {
      if (isObject(task)) byId.set(id, task);
    }
  }
  return [...byId.values()];
}

/**
 * An object of these entries, in key order. `fromEntries` keeps a `__proto__`
 * key, which plain assignment would drop.
 */
function sortedObject<T>(entries: Iterable<[string, T]>): Record<string, T> {
  return Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Aggregates a parsed backup into `{ "YYYY-MM-DD": { "<project title>": ms } }`.
 * Only leaves count; only day keys and positive values are kept.
 */
export function aggregate(backup: BackupRecord): HoursByDay {
  const projects =
    isObject(backup.project) && isObject(backup.project.entities)
      ? backup.project.entities
      : {};

  // Maps, because a plain object already has a `constructor` and a `__proto__`.
  const days = new Map<string, Map<string, number>>();
  for (const task of collectTasks(backup)) {
    if (Array.isArray(task.subTaskIds) && task.subTaskIds.length > 0) continue;

    const title = projectTitle(projects, task.projectId);
    const perDay = task.timeSpentOnDay;
    if (!isObject(perDay)) continue;

    for (const [day, value] of Object.entries(perDay)) {
      if (!DAY_KEY.test(day)) continue;
      const ms = Number(value);
      if (!Number.isFinite(ms) || ms <= 0) continue;
      const projectHours = days.get(day) || new Map<string, number>();
      projectHours.set(title, (projectHours.get(title) || 0) + ms);
      days.set(day, projectHours);
    }
  }

  // Deterministic output: chronological days, alphabetical project titles.
  return sortedObject([...days].map(([day, projectHours]) => [day, sortedObject(projectHours)]));
}

/** Focus sessions per metric day: the length of each day's array. */
function focusSessionsByDay(backup: BackupRecord): Record<string, number> {
  const counts: Record<string, number> = {};
  const metric = backup.metric;
  const entities = isPlainObject(metric) && isPlainObject(metric.entities) ? metric.entities : {};
  for (const [key, entry] of Object.entries(entities)) {
    if (!isPlainObject(entry) || !Array.isArray(entry.focusSessions)) continue;
    const day = typeof entry.id === 'string' ? entry.id : key;
    if (!DAY_KEY.test(day)) continue;
    counts[day] = (counts[day] || 0) + entry.focusSessions.length;
  }
  return counts;
}

/**
 * Completed task records per local day of `doneOn`. Each deduplicated record
 * counts once, parents and subtasks alike; won't-do records (whose `wontDoOn`
 * equals `doneOn`) are not completions.
 */
function tasksDoneByDay(backup: BackupRecord, moment: MomentLibrary): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const task of collectTasks(backup)) {
    if (task.isDone !== true) continue;
    const doneOn = task.doneOn;
    if (typeof doneOn !== 'number' || !Number.isFinite(doneOn)) continue;
    if (task.wontDoOn === doneOn) continue;
    const local = moment(doneOn);
    if (!local.isValid()) continue;
    const day = formatDayKey(local);
    counts[day] = (counts[day] || 0) + 1;
  }
  return counts;
}

/**
 * Task records per local day of `created`. Each deduplicated record counts
 * once, by the same raw-record rule as tasks done, except that won't-do
 * records count too: they were still created (ADR-0008).
 */
function tasksCreatedByDay(backup: BackupRecord, moment: MomentLibrary): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const task of collectTasks(backup)) {
    const created = task.created;
    if (typeof created !== 'number' || !Number.isFinite(created)) continue;
    const local = moment(created);
    if (!local.isValid()) continue;
    const day = formatDayKey(local);
    counts[day] = (counts[day] || 0) + 1;
  }
  return counts;
}

/**
 * Aggregates a parsed backup into
 * `{ "YYYY-MM-DD": { focusSessions: n, tasksDone: n, tasksCreated: n } }`,
 * keeping only days where any count is positive. Local days come from the
 * injected moment.
 */
export function aggregateActivity(backup: BackupRecord, moment: MomentLibrary): ActivityByDay {
  const focus = focusSessionsByDay(backup);
  const done = tasksDoneByDay(backup, moment);
  const created = tasksCreatedByDay(backup, moment);

  const activity: ActivityByDay = {};
  const allDays = new Set([...Object.keys(focus), ...Object.keys(done), ...Object.keys(created)]);
  for (const day of [...allDays].sort()) {
    const focusSessions = focus[day] || 0;
    const tasksDone = done[day] || 0;
    const tasksCreated = created[day] || 0;
    if (focusSessions > 0 || tasksDone > 0 || tasksCreated > 0) {
      activity[day] = { focusSessions, tasksDone, tasksCreated };
    }
  }
  return activity;
}
