// Rendering: an hours snapshot in, the hours block out, markers included.
//
// Nothing here knows about the note the block goes into. Finding and placing
// the block in a note belongs to hours-block.ts, which imports the marker
// strings from here.

import type moment from 'moment';
import { dayTotalMs } from './snapshot.ts';
import type { StoredSnapshot } from './snapshot.ts';
import { formatDayKey, formatMonthKey, isPlainObject, positiveCount } from './backups.ts';
import type { ActivityCounts } from './backups.ts';
import type { CalendarConfiguration, PrivateDates } from './calendar.ts';
import type { RecognizedNote } from './periods.ts';
import { APPLICABLE_SECTIONS, SECTION_ADD_ONS, sectionDefaults, sectionsOfKind } from './sections.ts';
import type { SectionKey, SectionKind } from './sections.ts';
import type { Period, PluginSettings } from './settings.ts';
import { hasWeekendShare } from './weekdays.ts';

export { APPLICABLE_SECTIONS, SECTION_ADD_ONS };

/** The part of a recognised note that rendering reads. */
export type RenderedPeriod = Pick<RecognizedNote, 'period' | 'days'>;

/** What one operation supplies to every block it renders. */
export interface RenderContext {
  /**
   * the operation's calendar configuration (calendar.ts); the weekend and the
   * private moment (weeks, months, change windows) come from it
   */
  calendar: CalendarConfiguration;
  /** the operation's clock reading, in the private locale */
  now: moment.Moment;
  /** the note's line ending (LF when absent) */
  eol?: string;
}

interface PartOf<Kind extends SectionKind> {
  kind: Kind;
  index: number;
}

interface ColumnPart extends PartOf<'column'> {
  /** the column of the index-th table */
  column: number;
}

/** Where a shown section sits in the rendered block. */
type SectionPart = PartOf<'stat'> | PartOf<'table'> | ColumnPart;

/** Each shown section's place in the block. */
export type SectionParts = Partial<Record<SectionKey, SectionPart>>;

/** A block without its markers, and what it shows. */
export interface RenderedBody {
  body: string;
  /** the sections it actually shows, in block order */
  sections: SectionKey[];
  parts: SectionParts;
}

/** A project's tracked hours in the period. */
interface ProjectTotal {
  title: string;
  ms: number;
}

/** Totals for one period. */
interface PeriodTotals {
  totalMs: number;
  trackedDays: number;
  /** most hours first */
  projects: ProjectTotal[];
  /** tracked milliseconds per day key; only days with some */
  trackedByDay: Map<string, number>;
}

/** The days compared: this period's and the previous period's, in order. */
interface MatchingWindows {
  /** whether the period is over, so both windows are full periods */
  complete: boolean;
  windowLength: number;
  current: readonly string[];
  previous: readonly string[];
  /** the previous period's first day key */
  previousStart: string;
}

/** What a partial period's suffix is made from. */
interface PartialPeriod {
  now: moment.Moment;
  windowLength: number;
  periodLength: number;
}

/** The change item's numbers and wording. */
interface PeriodChange {
  label: string;
  /** hours per day */
  delta: number;
  percent: number;
  /** empty for a completed period */
  suffix: string;
}

/** Looks up a project's share change. */
interface ShareChange {
  /** percentage points, or null for a project absent from the previous window */
  changeOf(title: string): number | null;
}

/** One row of an hours table. */
interface HoursRow {
  label: string;
  ms: number;
}

/** A column an hours table gains after Share. */
interface ExtraColumn {
  heading: string;
  cell(row: HoursRow): string;
}

export const MARKERS = {
  start: '<!-- sp-hours:start -->',
  end: '<!-- sp-hours:end -->',
};

export const MS_PER_HOUR = 60 * 60 * 1000;
// Stats on one grouped line are separated by ASCII space-hyphen-space.
const STAT_SEPARATOR = ' - ';

export function escapeTitle(title: string): string {
  return String(title)
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/\|/g, '\\|');
}

export function formatHours(durationMs: number, decimals: number): string {
  return `${(durationMs / MS_PER_HOUR).toFixed(decimals)} h`;
}

function decimalsOf(settings: PluginSettings): number {
  return Number.isInteger(settings.decimals) && settings.decimals >= 0 && settings.decimals <= 2
    ? settings.decimals
    : 2;
}

/**
 * Focus sessions, tasks done and tasks created summed over the period's days,
 * or null when the snapshot predates activity data: unavailable, not zero.
 */
function periodActivity(activity: unknown, periodDays: readonly string[]): ActivityCounts | null {
  if (!isPlainObject(activity)) return null;
  let focusSessions = 0;
  let tasksDone = 0;
  let tasksCreated = 0;
  for (const day of periodDays) {
    const counts = activity[day];
    if (!isPlainObject(counts)) continue;
    focusSessions += positiveCount(counts.focusSessions);
    tasksDone += positiveCount(counts.tasksDone);
    tasksCreated += positiveCount(counts.tasksCreated);
  }
  return { focusSessions, tasksDone, tasksCreated };
}

/** Totals for one period, taken only from snapshot days inside the period. */
export function periodTotals(days: Record<string, unknown>, periodDays: readonly string[]): PeriodTotals {
  const projectMs = new Map<string, number>();
  const trackedByDay = new Map<string, number>();
  let totalMs = 0;
  let trackedDays = 0;

  for (const day of periodDays) {
    const projects = days[day];
    if (!projects || typeof projects !== 'object') continue;
    for (const [title, value] of Object.entries(projects)) {
      const entryMs = Number(value);
      if (!Number.isFinite(entryMs) || entryMs <= 0) continue;
      projectMs.set(title, (projectMs.get(title) || 0) + entryMs);
    }
    const dayMs = dayTotalMs(projects);
    if (dayMs > 0) {
      trackedDays += 1;
      totalMs += dayMs;
      trackedByDay.set(day, dayMs);
    }
  }

  const projects = [...projectMs.entries()]
    .map(([title, ms]) => ({ title, ms }))
    .filter((entry) => entry.ms > 0)
    .sort((a, b) => b.ms - a.ms || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));

  return { totalMs, trackedDays, projects, trackedByDay };
}

// The sections table (sections.ts) says which period shapes can have each
// section; render honours it even when a settings file is edited by hand: a
// daily note never grows a week table.

/** The sections written as one bold stat each, and those written as a table of their own. */
const STAT_SECTIONS = sectionsOfKind('stat');
const TABLE_SECTIONS = sectionsOfKind('table');

/** Where Share change's Δ share column sits in the project table: after Project, Hours and Share. */
const SHARE_CHANGE_COLUMN = 3;

/**
 * Where each of `shown` (sections in block order, as `renderBlockBody` gives
 * them) sits in the rendered block: `stat` is the index-th bold stat,
 * `table` the index-th table, and `column` one column of the index-th table.
 * An add-on lives inside the part it adds to.
 */
function sectionParts(shown: readonly SectionKey[]): SectionParts {
  const parts: SectionParts = {};
  let stats = 0;
  let tables = 0;
  for (const section of shown) {
    if (STAT_SECTIONS.includes(section)) parts[section] = { kind: 'stat', index: stats++ };
    else if (TABLE_SECTIONS.includes(section)) parts[section] = { kind: 'table', index: tables++ };
  }
  if (parts.tasksDone && shown.includes('tasksCreated')) parts.tasksCreated = { ...parts.tasksDone };
  if (parts.projectTable && shown.includes('shareChange')) {
    parts.shareChange = { kind: 'column', index: parts.projectTable.index, column: SHARE_CHANGE_COLUMN };
  }
  return parts;
}

/** The sections this period's shape can carry, in block order. */
export function applicableSections(period: Period): SectionKey[] {
  return (APPLICABLE_SECTIONS[period] || []).slice();
}

// The sections that default off are strict opt-in.
const STRICT_OPT_IN: readonly string[] = Object.entries(sectionDefaults())
  .filter(([, on]) => on === false)
  .map(([name]) => name);

function sectionEnabled(
  period: Period,
  sections: Partial<Record<SectionKey, unknown>>,
  name: SectionKey,
): boolean {
  if (!(APPLICABLE_SECTIONS[period] || []).includes(name)) return false;
  const value = sections[name];
  // Strict opt-in: a missing or older stored preference never switches these on.
  if (STRICT_OPT_IN.includes(name)) {
    return value === true;
  }
  return value !== false;
}

/**
 * Days of the period from its start through today inclusive: the full length
 * once today is on or after the last day, zero for a future period.
 */
function elapsedDays(periodDays: readonly string[], now: moment.Moment): number {
  const today = formatDayKey(now);
  return periodDays.filter((day) => day <= today).length;
}

/** The matching window as `K / days in the period`, for partial months and quarters. */
function dayCountSuffix({ windowLength, periodLength }: PartialPeriod): string {
  return `${windowLength} / ${periodLength}`;
}

/**
 * The moment unit stepped back to find the previous period, for every period
 * that can be compared with the one before it. Daily notes have none.
 */
const COMPARISON_UNITS: Partial<Record<Period, 'week' | 'month' | 'quarter' | 'year'>> = {
  weekly: 'week',
  monthly: 'month',
  quarterly: 'quarter',
  yearly: 'year',
};

/**
 * Everything period-specific about the change item's wording, one descriptor
 * per period that has one: its label (from the previous period's first day) and
 * its partial-period suffix. Daily and yearly have no change item.
 */
const CHANGE_PERIODS: Partial<
  Record<Period, { label(previousStart: moment.Moment): string; suffix(partial: PartialPeriod): string }>
> = {
  weekly: {
    label: () => 'vs last week',
    suffix: ({ now }) => `As of ${now.format('dddd')}`,
  },
  monthly: {
    label: (previousStart) => `vs ${previousStart.format('MMM')}`,
    suffix: dayCountSuffix,
  },
  quarterly: {
    label: (previousStart) => `vs Q${previousStart.quarter()}`,
    suffix: dayCountSuffix,
  },
};

/** The calendar days of the period immediately before this one, in order. */
function previousPeriodDays(
  period: Period,
  periodDays: readonly string[],
  moment: PrivateDates['moment'],
): string[] {
  const unit = COMPARISON_UNITS[period];
  if (!unit || !moment || periodDays.length === 0) return [];
  const first = moment(periodDays[0], 'YYYY-MM-DD', true);
  // Weeks follow the plugin's week start, so step back by length.
  const start =
    unit === 'week' ? first.clone().subtract(7, 'days') : first.clone().subtract(1, unit).startOf(unit);
  const end = unit === 'week' ? first.clone().subtract(1, 'day') : start.clone().endOf(unit);
  const days: string[] = [];
  for (const cursor = start.clone(); cursor.isSameOrBefore(end, 'day'); cursor.add(1, 'day')) {
    days.push(formatDayKey(cursor));
  }
  return days;
}

/**
 * The matching windows for comparing a period with the one before it, or null
 * when there is no honest comparison (no elapsed days, no previous period).
 * A completed period compares in full with the full previous period; a
 * partial one compares its first K elapsed days with the previous period's
 * first K days, K capped at the previous period's length.
 */
function matchingWindows({
  period,
  periodDays,
  moment,
  now,
}: {
  period: Period;
  periodDays: readonly string[];
  moment: PrivateDates['moment'];
  now: moment.Moment;
}): MatchingWindows | null {
  if (!now) return null;
  const previousDays = previousPeriodDays(period, periodDays, moment);
  const elapsed = elapsedDays(periodDays, now);
  if (previousDays.length === 0 || elapsed === 0) return null;

  const complete = elapsed >= periodDays.length;
  // K: the matching window length for a partial period.
  const windowLength = Math.min(elapsed, previousDays.length);
  return {
    complete,
    windowLength,
    current: complete ? periodDays : periodDays.slice(0, windowLength),
    previous: complete ? previousDays : previousDays.slice(0, windowLength),
    previousStart: previousDays[0]!,
  };
}

/** Tracked hours (in ms) and tracked days inside one matching window. */
function windowStats(
  days: Record<string, unknown>,
  windowDays: readonly string[],
): { trackedMs: number; trackedDays: number } {
  let trackedMs = 0;
  let trackedDays = 0;
  for (const day of windowDays) {
    const dayMs = dayTotalMs(days[day]);
    if (dayMs > 0) {
      trackedMs += dayMs;
      trackedDays += 1;
    }
  }
  return { trackedMs, trackedDays };
}

/**
 * Average tracked hours per elapsed day against the previous matching window,
 * or null when there is nothing honest to compare (`windows` null included).
 */
function periodChange({
  period,
  days,
  windows,
  periodDays,
  moment,
  now,
}: {
  period: Period;
  days: Record<string, unknown>;
  windows: MatchingWindows | null;
  periodDays: readonly string[];
  moment: PrivateDates['moment'];
  now: moment.Moment;
}): PeriodChange | null {
  const descriptor = CHANGE_PERIODS[period];
  if (!descriptor || !windows) return null;

  const current = windowStats(days, windows.current);
  const previous = windowStats(days, windows.previous);
  if (current.trackedDays === 0 || previous.trackedDays === 0) return null;

  const currentAverage = current.trackedMs / MS_PER_HOUR / windows.current.length;
  const previousAverage = previous.trackedMs / MS_PER_HOUR / windows.previous.length;
  if (!Number.isFinite(previousAverage) || previousAverage <= 0) return null;

  const label = descriptor.label(moment(windows.previousStart, 'YYYY-MM-DD', true));
  const suffix = windows.complete
    ? ''
    : descriptor.suffix({ now, windowLength: windows.windowLength, periodLength: periodDays.length });

  const delta = currentAverage - previousAverage;
  // Unrounded: formatChange rounds it against the delta it displays.
  return { label, delta, percent: (delta / previousAverage) * 100, suffix };
}

/**
 * Each project's share change against the previous period, keyed by title, or
 * null when the column is left out: no honest matching windows (`windows`
 * null), or no tracked
 * hours in the displayed period or in the previous matching window. The
 * current share is the displayed one (the project table's Share, over the
 * period's `totals`); the previous share is taken over the previous matching
 * window. Both are rounded before subtracting, so a share change is always the
 * difference of the share shown and the previous window's share. A project
 * absent from the previous window maps to null (`new`). Yearly periods are
 * included, unlike change.
 */
function periodShareChange({
  days,
  totals,
  windows,
}: {
  days: Record<string, unknown>;
  totals: PeriodTotals;
  windows: MatchingWindows | null;
}): ShareChange | null {
  if (!windows) return null;
  const previous = periodTotals(days, windows.previous);
  if (totals.totalMs <= 0 || previous.totalMs <= 0) return null;

  const previousMs = new Map(previous.projects.map((entry) => [entry.title, entry.ms]));
  const currentMs = new Map(totals.projects.map((entry) => [entry.title, entry.ms]));
  return {
    changeOf(title) {
      if (!previousMs.has(title)) return null;
      return (
        sharePercent(currentMs.get(title) || 0, totals.totalMs) -
        sharePercent(previousMs.get(title)!, previous.totalMs)
      );
    },
  };
}

/** A share change cell: `+N pp`, `−N pp` (true minus sign), `±0 pp`, or `new`. */
function formatShareChange(points: number | null): string {
  if (points === null) return 'new';
  if (points === 0) return '±0 pp';
  return `${points > 0 ? '+' : '\u2212'}${Math.abs(points)} pp`;
}

/** Rounds a magnitude half away from zero, so -12.5 and +12.5 both move outward. */
function roundHalfAwayFromZero(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  return (Math.sign(value) * Math.round(Math.abs(value) * scale)) / scale;
}

/** A signed number with an ASCII minus and never a negative zero. */
function signed(value: number, decimals: number): string {
  const rounded = roundHalfAwayFromZero(value, decimals);
  return `${rounded < 0 ? '-' : '+'}${Math.abs(rounded).toFixed(decimals)}`;
}

/**
 * The change item. Zero is always `+`. The percent is rounded from the
 * unrounded delta, but a delta that displays as zero forces `+0%`, so the
 * delta and the percent can never show opposite signs.
 */
function formatChange(change: PeriodChange, decimals: number): string {
  const deltaShowsZero = roundHalfAwayFromZero(change.delta, decimals) === 0;
  const percent = deltaShowsZero ? 0 : change.percent;
  const parts = [
    `${change.label}: ${signed(change.delta, decimals)} h/day`,
    `(${signed(percent, 0)}%)`,
  ];
  if (change.suffix) parts.push(`(${change.suffix})`);
  return `**${parts.join(' ')}**`;
}

/** The weekday (0 = Sunday) of a `YYYY-MM-DD` day key, independent of locale and week start. */
function weekdayOf(dayKey: string): number {
  const [year, month, day] = dayKey.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/**
 * Tracked hours (in ms) on weekend days, or null when the weekend is empty or
 * covers the whole week: a 0% or 100% line would say nothing.
 */
function weekendMs(trackedByDay: ReadonlyMap<string, number>, weekendDays: readonly number[]): number | null {
  if (!hasWeekendShare(weekendDays)) return null;
  let total = 0;
  for (const [day, dayMs] of trackedByDay) {
    if (weekendDays.includes(weekdayOf(day))) total += dayMs;
  }
  return total;
}

function dayRangeMs(trackedByDay: ReadonlyMap<string, number>, start: moment.Moment, end: moment.Moment): number {
  let rangeMs = 0;
  const cursor = start.clone();
  while (cursor.isSameOrBefore(end, 'day')) {
    rangeMs += trackedByDay.get(formatDayKey(cursor)) || 0;
    cursor.add(1, 'day');
  }
  return rangeMs;
}

/**
 * Spans of the period starting on the plugin's week start,
 * period, clipped to the period and labelled by date range rather than week
 * number. Only rows with hours appear unless zero-value rows are enabled.
 */
function weekRows(
  moment: PrivateDates['moment'],
  periodDays: readonly string[],
  trackedByDay: ReadonlyMap<string, number>,
  showZeroRows: boolean,
): HoursRow[] {
  if (!moment || periodDays.length === 0) return [];
  const first = moment(periodDays[0], 'YYYY-MM-DD', true);
  const last = moment(periodDays[periodDays.length - 1], 'YYYY-MM-DD', true);
  const cursor = first.clone().startOf('week');
  const rows: HoursRow[] = [];

  while (cursor.isSameOrBefore(last, 'day')) {
    const weekEnd = cursor.clone().add(6, 'days');
    const start = cursor.isBefore(first, 'day') ? first.clone() : cursor.clone();
    const end = weekEnd.isAfter(last, 'day') ? last.clone() : weekEnd.clone();
    const weekMs = dayRangeMs(trackedByDay, start, end);
    if (weekMs > 0 || showZeroRows) {
      rows.push({ label: `${start.format('MMM')} ${start.date()}–${end.date()}`, ms: weekMs });
    }
    cursor.add(1, 'week');
  }

  return rows;
}

/** Short month names of the period, in order, omitting empty months unless zero rows are on. */
function monthRows(
  moment: PrivateDates['moment'],
  periodDays: readonly string[],
  trackedByDay: ReadonlyMap<string, number>,
  showZeroRows: boolean,
): HoursRow[] {
  if (!moment || periodDays.length === 0) return [];
  const msByMonth = new Map<string, number>();
  for (const [day, dayMs] of trackedByDay) {
    const month = day.slice(0, 7);
    msByMonth.set(month, (msByMonth.get(month) || 0) + dayMs);
  }

  const first = moment(periodDays[0], 'YYYY-MM-DD', true);
  const last = moment(periodDays[periodDays.length - 1], 'YYYY-MM-DD', true);
  const cursor = first.clone().startOf('month');
  const rows: HoursRow[] = [];

  while (cursor.isSameOrBefore(last, 'month')) {
    const monthMs = msByMonth.get(formatMonthKey(cursor)) || 0;
    if (monthMs > 0 || showZeroRows) rows.push({ label: cursor.format('MMM'), ms: monthMs });
    cursor.add(1, 'month');
  }

  return rows;
}

/**
 * Total tracked hours per weekday in work-week order, starting on the plugin's
 * week start and labelled with the display language's short weekday names.
 * Totals, not averages per occurrence. Empty weekdays only with zero rows on.
 */
function weekdayRows(
  moment: PrivateDates['moment'],
  periodDays: readonly string[],
  trackedByDay: ReadonlyMap<string, number>,
  showZeroRows: boolean,
): HoursRow[] {
  if (!moment || periodDays.length === 0) return [];
  const msByWeekday = new Map<number, number>();
  for (const [day, dayMs] of trackedByDay) {
    const weekday = weekdayOf(day);
    msByWeekday.set(weekday, (msByWeekday.get(weekday) || 0) + dayMs);
  }

  const cursor = moment(periodDays[0], 'YYYY-MM-DD', true).startOf('week');
  const rows: HoursRow[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const weekdayMs = msByWeekday.get(cursor.day()) || 0;
    if (weekdayMs > 0 || showZeroRows) rows.push({ label: cursor.format('ddd'), ms: weekdayMs });
    cursor.add(1, 'day');
  }
  return rows;
}

/** A share of the period total, rounded to a whole percent, as in the project table. */
function sharePercent(ms: number, totalMs: number): number {
  return totalMs > 0 ? Math.round((ms / totalMs) * 100) : 0;
}

/**
 * A labelled hours table: the label column left-aligned, then Hours, then a
 * Share column when `totalMs` is given and share is shown, then any `extra`
 * columns, which only ever follow a shown Share.
 */
function hoursTable(
  labelHeading: string,
  rows: readonly HoursRow[],
  settings: PluginSettings,
  {
    totalMs = null,
    extra = [],
    eol = '\n',
  }: { totalMs?: number | null; extra?: readonly ExtraColumn[]; eol?: string } = {},
): string {
  const showShare = totalMs !== null && settings.showShare !== false;
  const extraColumns = showShare ? extra : [];
  const headings = [
    labelHeading,
    'Hours',
    ...(showShare ? ['Share'] : []),
    ...extraColumns.map((column) => column.heading),
  ];
  const lines = [
    `| ${headings.join(' | ')} |`,
    `| ${headings.map((_, index) => (index === 0 ? ':---' : '---:')).join(' | ')} |`,
    ...rows.map((row) => {
      const cells = [escapeTitle(row.label), formatHours(row.ms, decimalsOf(settings))];
      if (showShare) cells.push(`${sharePercent(row.ms, totalMs)}%`);
      for (const column of extraColumns) cells.push(column.cell(row));
      return `| ${cells.join(' | ')} |`;
    }),
  ];
  return lines.join(eol);
}

function projectTable(
  projects: readonly ProjectTotal[],
  totalMs: number,
  settings: PluginSettings,
  shareChange: ShareChange | null,
  eol = '\n',
): string {
  const rows = projects.map((entry) => ({ label: entry.title, ms: entry.ms }));
  // A share change is never shown without the shares it compares.
  const extra: ExtraColumn[] = shareChange
    ? [{ heading: 'Δ share', cell: (row) => formatShareChange(shareChange.changeOf(row.label)) }]
    : [];
  return hoursTable('Project', rows, settings, { totalMs, extra, eol });
}

/**
 * Renders the block body (between, not including, the markers), and the
 * sections it shows, in block order.
 */
function renderBody({
  period,
  totals,
  activity,
  change,
  shareChange,
  weekendDays,
  periodDays,
  settings,
  moment,
  now,
  eol = '\n',
}: {
  period: Period;
  totals: PeriodTotals;
  activity: ActivityCounts | null;
  change: PeriodChange | null;
  shareChange: ShareChange | null;
  weekendDays: readonly number[];
  periodDays: readonly string[];
  settings: PluginSettings;
  moment: PrivateDates['moment'];
  now: moment.Moment;
  eol?: string;
}): Omit<RenderedBody, 'parts'> {
  const shown: SectionKey[] = [];
  const periodSettings = ((settings.periods || {})[period] || {});
  const sections = periodSettings.sections || {};
  const level = Math.min(6, Math.max(1, settings.headingLevel || 2));
  const heading = String(settings.heading || '').trim();
  const showZeroRows = settings.showZeroRows === true;

  const chunks: string[] = [];
  if (heading) chunks.push(`${'#'.repeat(level)} ${heading}`);

  const decimals = decimalsOf(settings);
  const primary: string[] = [];
  if (sectionEnabled(period, sections, 'total')) {
    primary.push(`**Total: ${formatHours(totals.totalMs, decimals)}**`);
    shown.push('total');
  }
  if (sectionEnabled(period, sections, 'trackedDays')) {
    primary.push(`**Tracked days: ${totals.trackedDays} / ${elapsedDays(periodDays, now)}**`);
    shown.push('trackedDays');
  }
  if (sectionEnabled(period, sections, 'average') && totals.trackedDays > 0) {
    primary.push(`**Average: ${formatHours(totals.totalMs / totals.trackedDays, decimals)}**`);
    shown.push('average');
  }
  if (sectionEnabled(period, sections, 'weekendShare') && totals.totalMs > 0) {
    const ms = weekendMs(totals.trackedByDay, weekendDays);
    if (ms !== null) {
      primary.push(`**Weekend: ${formatHours(ms, decimals)} (${sharePercent(ms, totals.totalMs)}%)**`);
      shown.push('weekendShare');
    }
  }
  const secondary: string[] = [];
  if (activity && sectionEnabled(period, sections, 'focusSessions') && activity.focusSessions > 0) {
    const sessions = activity.focusSessions;
    secondary.push(`**Focus: ${sessions} session${sessions === 1 ? '' : 's'}**`);
    shown.push('focusSessions');
  }
  if (activity && sectionEnabled(period, sections, 'tasksDone') && activity.tasksDone > 0) {
    // Tasks created only ever annotates a shown Tasks done line (ADR-0008).
    const created =
      sectionEnabled(period, sections, 'tasksCreated') && activity.tasksCreated > 0
        ? ` (${activity.tasksCreated} created)`
        : '';
    secondary.push(`**Tasks done: ${activity.tasksDone}${created}**`);
    shown.push('tasksDone');
    if (created) shown.push('tasksCreated');
  }
  if (change && sectionEnabled(period, sections, 'change')) {
    secondary.push(formatChange(change, decimals));
    shown.push('change');
  }

  // Daily is a single-day view: its stats share one line. Longer periods put
  // activity details on a second, adjacent line.
  const statLines =
    period === 'daily'
      ? [[...primary, ...secondary]]
      : [primary, secondary];
  const stats = statLines
    .filter((line) => line.length > 0)
    .map((line) => line.join(STAT_SEPARATOR));
  if (stats.length > 0) chunks.push(stats.join(eol));
  // Project, week and month tables describe tracked hours; a zero-hour period
  // rendered for its activity details has none to show.
  if (totals.totalMs <= 0) return { body: chunks.join(`${eol}${eol}`), sections: shown };
  if (sectionEnabled(period, sections, 'projectTable') && totals.projects.length > 0) {
    // Without the share column there is no share to compare (hoursTable).
    const projectShareChange =
      sectionEnabled(period, sections, 'shareChange') && settings.showShare !== false ? shareChange : null;
    chunks.push(projectTable(totals.projects, totals.totalMs, settings, projectShareChange, eol));
    shown.push('projectTable');
    if (projectShareChange) shown.push('shareChange');
  }
  if (sectionEnabled(period, sections, 'weekTable')) {
    const rows = weekRows(moment, periodDays, totals.trackedByDay, showZeroRows);
    if (rows.length > 0) {
      chunks.push(hoursTable('Week', rows, settings, { eol }));
      shown.push('weekTable');
    }
  }
  if (sectionEnabled(period, sections, 'monthTable')) {
    const rows = monthRows(moment, periodDays, totals.trackedByDay, showZeroRows);
    if (rows.length > 0) {
      chunks.push(hoursTable('Month', rows, settings, { eol }));
      shown.push('monthTable');
    }
  }
  if (sectionEnabled(period, sections, 'weekdayTable')) {
    const rows = weekdayRows(moment, periodDays, totals.trackedByDay, showZeroRows);
    if (rows.length > 0) {
      chunks.push(hoursTable('Weekday', rows, settings, { totalMs: totals.totalMs, eol }));
      shown.push('weekdayTable');
    }
  }

  return { body: chunks.join(`${eol}${eol}`), sections: shown };
}

/**
 * Renderable activity: the one decision whether a period has anything to show.
 *
 * True when the period has positive tracked hours, or when the snapshot carries
 * activity data and an enabled, applicable focus-sessions or tasks-done section
 * has a positive count over `periodDays`. Tasks created never counts: it only
 * annotates a shown Tasks done line (ADR-0008). Rendering, note decoration, bulk
 * refresh and backfill all ask this, so a period is never written by one
 * surface and skipped by another. `periodDays` may be a single day.
 *
 * @param periodDays local `YYYY-MM-DD` days of the period
 */
export function hasRenderableActivity(
  period: Period,
  periodDays: readonly string[],
  snapshot: StoredSnapshot | null,
  settings: PluginSettings,
): boolean {
  const totals = periodTotals((snapshot && snapshot.days) || {}, periodDays);
  if (totals.totalMs > 0) return true;
  const activity = periodActivity(snapshot && snapshot.activity, periodDays);
  if (!activity) return false;
  const sections = (((settings || {}).periods || {})[period] || {}).sections || {};
  return (
    (sectionEnabled(period, sections, 'focusSessions') && activity.focusSessions > 0) ||
    (sectionEnabled(period, sections, 'tasksDone') && activity.tasksDone > 0)
  );
}

/** The canonical marker-delimited block for a recognition + snapshot. */
export function renderBlock(
  recognition: RenderedPeriod,
  snapshot: StoredSnapshot | null,
  settings: PluginSettings,
  context: RenderContext,
): string {
  const eol = context.eol || '\n';
  const { body } = renderBlockBody(recognition, snapshot, settings, context);
  return `${MARKERS.start}${eol}${body}${eol}${MARKERS.end}`;
}

/**
 * The block's body without its markers, and the sections it actually shows,
 * in block order. A section switched on can still be missing: a table with no
 * rows, Focus with no sessions. Same `context` as `renderBlock`.
 *
 * `parts` says where each shown section sits in the block (`sectionParts`).
 */
export function renderBlockBody(
  recognition: RenderedPeriod,
  snapshot: StoredSnapshot | null,
  settings: PluginSettings,
  context: RenderContext,
): RenderedBody {
  const { calendar, now } = context;
  const eol = context.eol || '\n';
  const { moment, weekendDays } = calendar;
  const days = (snapshot && snapshot.days) || {};
  const totals = periodTotals(days, recognition.days);
  const windows = matchingWindows({
    period: recognition.period,
    periodDays: recognition.days,
    moment,
    now,
  });
  const { body, sections } = renderBody({
    period: recognition.period,
    totals,
    activity: periodActivity(snapshot && snapshot.activity, recognition.days),
    change: periodChange({
      period: recognition.period,
      days,
      windows,
      periodDays: recognition.days,
      moment,
      now,
    }),
    shareChange: periodShareChange({ days, totals, windows }),
    weekendDays,
    periodDays: recognition.days,
    settings,
    moment,
    now,
    eol,
  });
  return { body, sections, parts: sectionParts(sections) };
}
