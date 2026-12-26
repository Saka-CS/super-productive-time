// Backfill: writing history into periodic notes behind a warning.
//
// Planning is derived entirely from the live snapshot and the operation's
// calendar configuration. It counts what would happen to every period key that
// has renderable activity and writes nothing. Execution saves the refreshed
// snapshot on desktop, then writes exactly the rows a person selected, never
// rewriting a note that already has a complete hours block. A note backfill
// creates holds only the hours block: no template is ever read or applied.

import { PERIODS } from './settings.ts';
import type { Period, PluginSettings } from './settings.ts';
import * as periods from './periods.ts';
import type { PeriodReason, UnrecognizedNote } from './periods.ts';
import { readCalendarConfiguration } from './calendar.ts';
import type { CalendarConfiguration } from './calendar.ts';
import * as snapshotModule from './snapshot.ts';
import type { AvailableSnapshot, SnapshotInfo, StoredSnapshot } from './snapshot.ts';
import { DAY_KEY, formatDayKey, isPlainObject } from './backups.ts';
import { renderBlock, hasRenderableActivity } from './render.ts';
import type { RenderContext, RenderedPeriod } from './render.ts';
import * as hoursBlock from './hours-block.ts';
import type { MarkerReason } from './hours-block.ts';
import { NOTICE_PREFIX } from './decorate.ts';
import { PERIOD_SHORT_LABELS } from './settings.ts';
import {
  describeReason,
  causeHint,
  TRY_AGAIN,
  logFailure,
  noRenderableActivityToBackfillText,
  nothingSelectedText,
  BACKFILL_FAILED_RETRY,
  BACKFILL_WARNING,
} from './diagnosis.ts';
import type { EngineEnv } from './env.ts';

/** How many notes a plan creates, modifies and skips. */
interface BackfillTotals {
  create: number;
  modify: number;
  skip: number;
}

/** What a backfill would do to one period's note. */
interface PlannedNote {
  /** the period's note name; `path` may be a note it already has under another name */
  name: string;
  path: string;
  state: 'create' | 'modify' | 'skip';
  /** why the note is skipped; null otherwise */
  reason: 'unreadable' | 'already-has-markers' | MarkerReason | null;
}

/** One period of a plan. A period that is not set up has zero counts and can never be selected. */
export interface BackfillRow extends BackfillTotals {
  period: Period;
  label: string;
  usable: boolean;
  /** null when the period is usable */
  reason: PeriodReason | null;
  reasonText: string | null;
  /** one entry per note, used by execution */
  notes: PlannedNote[];
}

/** What the backfill modal shows. */
export interface BackfillPlan {
  /**
   * one row per period that has renderable activity, except a usable one whose
   * notes would all belong to another period
   */
  rows: BackfillRow[];
  totals: BackfillTotals;
  /** the summary line for the default selection */
  summary: string;
  snapshot: SnapshotInfo | null;
  /** days with tracked hours only */
  trackedDays: number;
  /** why there is nothing to plan, or null */
  notice: string | null;
  /** shown before anything is written, advising a vault backup */
  warning: string;
}

/** How many notes a backfill wrote, skipped and could not write. */
interface BackfillCounts {
  created: number;
  modified: number;
  skipped: number;
  failed: number;
}

/** What a backfill did. */
export interface BackfillResult extends BackfillCounts {
  /** one entry per selected period */
  periods: (BackfillCounts & { period: Period })[];
  /** one entry per note that could not be written */
  errors: { path: string; reason: UnrecognizedNote['reason'] | 'write-failed' }[];
  snapshot: SnapshotInfo | null;
  notice: string;
}

/** `Creates 62 notes, modifies 20 notes` with singular/plural handled. */
function noteCount(count: number): string {
  return `${count} note${count === 1 ? '' : 's'}`;
}

function summaryFor(totals: BackfillTotals): string {
  return `Creates ${noteCount(totals.create)}, modifies ${noteCount(totals.modify)}`;
}

function emptyTotals(): BackfillTotals {
  return { create: 0, modify: 0, skip: 0 };
}

/**
 * The summary line for a selection: "Creates N notes, modifies M notes"
 * totalled over the selected rows only. `selected` is any iterable of period
 * names; rows that are not set up never count because they can never be written.
 * `plan.summary` is this for the default selection, so the modal's opening
 * text and its live text come from the same function.
 */
export function selectionSummary(plan: BackfillPlan | null, selected: Iterable<Period>): string {
  const chosen = new Set(selected);
  const totals = emptyTotals();
  for (const row of (plan && plan.rows) || []) {
    if (!row.usable || !chosen.has(row.period)) continue;
    totals.create += row.create;
    totals.modify += row.modify;
  }
  return summaryFor(totals);
}

/** The rows the modal selects when it opens: every usable row. */
export function defaultSelection(plan: BackfillPlan): Period[] {
  return plan.rows.filter((row) => row.usable).map((row) => row.period);
}

/** The snapshot's tracked days, chronological. Zero days never count. */
function trackedDays(snapshot: StoredSnapshot | null): string[] {
  const days = snapshot && snapshot.days;
  if (!isPlainObject(days)) return [];

  const result: string[] = [];
  for (const day of Object.keys(days)) {
    if (!DAY_KEY.test(day)) continue;
    const projects = days[day];
    if (!projects || typeof projects !== 'object') continue;
    if (snapshotModule.dayTotalMs(projects) > 0) result.push(day);
  }
  return result.sort();
}

/** Every day key the snapshot mentions, in its hours or its activity. */
function candidateDays(snapshot: StoredSnapshot | null): string[] {
  const days = new Set<string>();
  for (const source of [snapshot && snapshot.days, snapshot && snapshot.activity]) {
    if (!isPlainObject(source)) continue;
    for (const day of Object.keys(source)) {
      if (DAY_KEY.test(day)) days.add(day);
    }
  }
  return [...days].sort();
}

/**
 * The days eligible for one period: the same renderable-activity decision a
 * render makes, asked one day at a time. Tracked-hour days always qualify;
 * focus-only or tasks-only days qualify only when that period shows them.
 */
function eligibleDays(
  period: Period,
  days: string[],
  snapshot: StoredSnapshot | null,
  settings: PluginSettings,
): string[] {
  return days.filter((day) => hasRenderableActivity(period, [day], snapshot, settings));
}

/**
 * The note names of the periods holding `days`, one per period, in order, by
 * the period's first day. Days are grouped by that day, not by their formatted
 * name: a format may write a period's days differently.
 */
function noteNames(
  calendar: CalendarConfiguration,
  period: Period,
  days: string[],
): Map<string, string> {
  const names = new Map<string, string>();
  for (const day of days) {
    const date = calendar.moment(day, 'YYYY-MM-DD', true);
    if (!date.isValid()) continue;
    const firstDay = formatDayKey(periods.firstDayOf(period, date));
    if (names.has(firstDay)) continue;
    names.set(firstDay, periods.periodNoteName(period, calendar.periods[period].format, date));
  }
  return names;
}

/** A note's text, or null when it cannot be read. */
async function readText(env: EngineEnv, path: string): Promise<string | null> {
  try {
    const content = await env.vault.read(path);
    return typeof content === 'string' ? content : null;
  } catch {
    return null;
  }
}

/**
 * What a backfill would do for one period. `path` is where its note name puts
 * it and `existing` the paths of the notes it already has, sorted. A complete
 * hours block in any of them settles the period, and one that cannot be read
 * may hold such a block, so it stops the period too. Otherwise the note at
 * `path` is used, or else the first existing one; only a period with none gets
 * a new note.
 */
async function planNote(
  env: EngineEnv,
  { name, path, existing }: { name: string; path: string; existing: string[] },
  insertion: PluginSettings['insertion'],
): Promise<PlannedNote> {
  // A note at `path` that is not recognised as this period's is still in the way.
  if (existing.length === 0 && !(await env.vault.exists(path))) {
    return { name, path, state: 'create', reason: null };
  }

  const skip = (at: string, reason: PlannedNote['reason']): PlannedNote => ({
    name,
    path: at,
    state: 'skip',
    reason,
  });
  const target = existing.includes(path) ? path : (existing[0] ?? path);
  const notes = await Promise.all(
    [target, ...existing.filter((other) => other !== target)].map(async (at) => {
      const content = await readText(env, at);
      return { at, markers: content === null ? null : hoursBlock.inspect(content, insertion) };
    }),
  );

  const complete = notes.find((note) => note.markers?.state === 'complete');
  if (complete) return skip(complete.at, 'already-has-markers');

  // A note that cannot be read is never treated as absent or empty: writing
  // could destroy text, or repeat hours, that we could not see.
  const unreadable = notes.find((note) => note.markers === null);
  if (unreadable) return skip(unreadable.at, 'unreadable');

  const chosen = notes.find((note) => note.at === target)?.markers;
  if (chosen?.refused) return skip(target, chosen.reason);
  return { name, path: target, state: 'modify', reason: null };
}

function emptyPlan(): BackfillPlan {
  return {
    rows: [],
    totals: emptyTotals(),
    summary: '',
    snapshot: null,
    trackedDays: 0,
    notice: null,
    warning: BACKFILL_WARNING,
  };
}

/**
 * Builds the plan from the operation's prepared snapshot: in memory only for the
 * plan the modal shows, persisted once for execution. Planning itself never
 * writes, so cancelling leaves the vault byte-identical.
 */
async function computePlan(
  env: EngineEnv,
  prepared: AvailableSnapshot,
  calendar: CalendarConfiguration | null = null,
): Promise<BackfillPlan> {
  const plan = emptyPlan();

  try {
    const { snapshot } = prepared;
    plan.snapshot = snapshotModule.snapshotInfo(prepared);
    plan.trackedDays = trackedDays(snapshot).length;

    // Section switches are per period, so eligibility is too. A period with
    // no eligible day gets no row at all.
    const settings = env.settings();
    const candidates = candidateDays(snapshot);
    const eligibleByPeriod = new Map(
      PERIODS.map((period) => [period, eligibleDays(period, candidates, snapshot, settings)]),
    );
    if (PERIODS.every((period) => eligibleByPeriod.get(period)!.length === 0)) {
      plan.summary = selectionSummary(plan, defaultSelection(plan));
      plan.notice = `${NOTICE_PREFIX}${noRenderableActivityToBackfillText()}`;
      return plan;
    }

    // Execution passes the configuration it already built; a plan builds its own.
    const calendarConfig = calendar || readCalendarConfiguration(env);
    const statusByPeriod = new Map(
      periods.periodStatus(env, calendarConfig).map((entry) => [entry.period, entry]),
    );

    const existingNotes = await periods.findPeriodNotes(env, calendarConfig);

    for (const period of PERIODS) {
      const days = eligibleByPeriod.get(period)!;
      if (days.length === 0) continue;

      const status = statusByPeriod.get(period)!;
      const usable = status.usable;

      const row: BackfillRow = {
        period,
        label: PERIOD_SHORT_LABELS[period],
        usable,
        reason: null,
        reasonText: null,
        create: 0,
        modify: 0,
        skip: 0,
        notes: [],
      };

      if (!usable) {
        row.reason = status.reason;

        // The same catalog prose the settings tab uses, so a disabled row
        // here and a status row there can never describe the cause differently.
        row.reasonText = causeHint(describeReason(row.reason, { period, format: status.format }));
        plan.rows.push(row);
        continue;
      }

      for (const [firstDay, name] of noteNames(calendarConfig, period, days)) {
        const path = periods.notePathOf(calendarConfig.periods[period].folder, name);
        const existing = existingNotes
          .filter((note) => note.period === period && note.startDate === firstDay)
          .map((note) => note.path);
        if (existing.length === 0) {
          // A note belongs to the one period recognition gives it, so a note
          // name that reads as another period's is not this period's to write.
          const recognition = periods.recognizeNote(env, path, calendarConfig);
          if (recognition.recognized && recognition.period !== period) continue;
        }
        const note = await planNote(env, { name, path, existing }, settings.insertion);
        row[note.state] += 1;
        row.notes.push(note);
      }

      if (row.notes.length > 0) plan.rows.push(row);
    }

    plan.totals = plan.rows.reduce(
      (totals, row) => ({
        create: totals.create + row.create,
        modify: totals.modify + row.modify,
        skip: totals.skip + row.skip,
      }),
      emptyTotals(),
    );
    plan.summary = selectionSummary(plan, defaultSelection(plan));
    return plan;
  } catch (error) {
    logFailure('preparing the backfill plan', error);
    plan.rows = [];
    plan.totals = emptyTotals();
    plan.summary = selectionSummary(plan, defaultSelection(plan));
    plan.notice = `${NOTICE_PREFIX}the backfill plan could not be prepared. ${TRY_AGAIN}`;
    return plan;
  }
}

/**
 * The read-only plan for the backfill modal.
 *
 * One row per period that has renderable activity, except a usable one whose
 * notes would all belong to another period. Periods that are not set up appear
 * with zero counts and a human-readable reason; they can never be selected.
 *
 * `warning` is the sentence the modal shows before anything is written,
 * advising a vault backup.
 */
export async function planBackfill(env: EngineEnv): Promise<BackfillPlan> {
  const prepared = await snapshotModule.prepareSnapshot(env, { write: false });
  if (prepared.missing) {
    const plan = emptyPlan();
    plan.summary = selectionSummary(plan, defaultSelection(plan));
    plan.notice = `${NOTICE_PREFIX}${prepared.missing.text}`;
    return plan;
  }
  return computePlan(env, prepared);
}

/** Creates every missing ancestor folder, root first. Idempotent. */
async function ensureParentFolders(env: EngineEnv, path: string): Promise<void> {
  const segments = periods.normalizePath(path).split('/');
  segments.pop();
  let accumulated = '';
  for (const segment of segments) {
    accumulated = accumulated ? `${accumulated}/${segment}` : segment;
    if (!accumulated) continue;
    await env.vault.createFolder(accumulated);
  }
}

/** A created note: the hours block alone, with LF line endings. */
function contentForCreate(
  recognition: RenderedPeriod,
  snapshot: StoredSnapshot,
  settings: PluginSettings,
  context: RenderContext,
): string {
  return `${renderBlock(recognition, snapshot, settings, { ...context, eol: '\n' })}\n`;
}

/**
 * Writes the selected rows.
 *
 * @param selection the period names to write
 */
export async function executeBackfill(
  env: EngineEnv,
  selection: readonly Period[],
): Promise<BackfillResult> {
  const result: BackfillResult = {
    created: 0,
    modified: 0,
    skipped: 0,
    failed: 0,
    periods: [],
    errors: [],
    snapshot: null,
    notice: '',
  };

  const selected = new Set<Period>(
    (Array.isArray(selection) ? selection : []).filter((period) => PERIODS.includes(period)),
  );

  if (selected.size === 0) {
    result.notice = `${NOTICE_PREFIX}${nothingSelectedText()}`;
    return result;
  }

  try {
    // One calendar configuration for the whole backfill: plan, recognition
    // and every render share it.
    const calendar = readCalendarConfiguration(env);
    const prepared = await snapshotModule.prepareSnapshot(env);
    if (prepared.missing) {
      result.notice = `${NOTICE_PREFIX}${prepared.missing.text}`;
      return result;
    }

    const plan = await computePlan(env, prepared, calendar);
    result.snapshot = snapshotModule.snapshotInfo(prepared);
    const { snapshot } = prepared;
    const settings = env.settings();
    const insertion = settings.insertion;
    const now = calendar.now();

    for (const row of plan.rows) {
      if (!row.usable || !selected.has(row.period)) continue;

      const periodResult: BackfillResult['periods'][number] = {
        period: row.period,
        created: 0,
        modified: 0,
        skipped: 0,
        failed: 0,
      };

      for (const note of row.notes) {
        if (note.state === 'skip') {
          periodResult.skipped += 1;
          result.skipped += 1;
          continue;
        }

        try {
          const recognition = periods.recognizeNote(env, note.path, calendar);
          if (!recognition.recognized) {
            periodResult.failed += 1;
            result.failed += 1;
            result.errors.push({ path: note.path, reason: recognition.reason });
            continue;
          }

          if (note.state === 'create') {
            const content = contentForCreate(recognition, snapshot, settings, {
              calendar,
              now,
            });
            await ensureParentFolders(env, note.path);
            if (await env.vault.exists(note.path)) {
              // The path became occupied after planning; never create over it.
              periodResult.skipped += 1;
              result.skipped += 1;
              continue;
            }
            await env.vault.write(note.path, content);
            periodResult.created += 1;
            result.created += 1;
            continue;
          }

          // The note may have changed since it was planned. A complete block
          // that arrived (most likely by sync) is kept, and a note that
          // vanished is not recreated: whatever was not written is skipped,
          // never modified and never failed.
          const writeResult = await hoursBlock.write(env.vault, note.path, {
            insertion,
            existing: 'keep',
            render: (eol) =>
              renderBlock(recognition, snapshot, settings, {
                calendar,
                now: calendar.now(),
                eol,
              }),
          });
          if (writeResult.status !== 'written') {
            periodResult.skipped += 1;
            result.skipped += 1;
            continue;
          }

          periodResult.modified += 1;
          result.modified += 1;
        } catch (error) {
          logFailure('writing a backfill note', error);
          periodResult.failed += 1;
          result.failed += 1;
          result.errors.push({ path: note.path, reason: 'write-failed' });
        }
      }

      result.periods.push(periodResult);
    }
  } catch (error) {
    logFailure('running the backfill', error);
    result.notice =
      `${NOTICE_PREFIX}the backfill could not be completed; nothing else was written. ` +
      TRY_AGAIN;
    return result;
  }

  const counts = `created ${noteCount(result.created)}, modified ${noteCount(
    result.modified,
  )}, skipped ${noteCount(result.skipped)}`;
  const failedClause = result.failed > 0 ? `; ${noteCount(result.failed)} could not be written` : '';
  const age = `snapshot ${snapshotModule.formatAge(result.snapshot?.ageMs)}`;
  const retry = result.failed > 0 ? BACKFILL_FAILED_RETRY : '';
  result.notice = `${NOTICE_PREFIX}backfill ${counts} (${age})${failedClause}.${retry}`;
  return result;
}
