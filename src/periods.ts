// Period recognition.
//
// Every function here receives the calendar configuration (calendar.ts) the
// current operation built; nothing reads the settings directly or caches them.
// Keys are parsed and formatted with the configuration's private moment, so
// the week start and digits never come from the shared moment locale.
//
// A note is a periodic note only when
//   1. its path sits inside that period's configured folder, and
//   2. its basename round-trips through that period's configured moment format.
// The longest (most specific) matching folder wins.

import type moment from 'moment';
import { PERIODS } from './settings.ts';
import type { Period } from './settings.ts';
import { causeHint, describeReason } from './diagnosis.ts';
import { formatDayKey } from './backups.ts';
import { readCalendarConfiguration } from './calendar.ts';
import type { CalendarConfiguration, PrivateDates } from './calendar.ts';
import type { EngineEnv } from './env.ts';

/** The moment unit one period spans. */
type PeriodUnit = 'day' | 'week' | 'month' | 'quarter' | 'year';

/** Why a period is not usable. */
export type PeriodReason =
  | 'disabled-in-settings'
  | 'empty-folder'
  | 'empty-format'
  | 'iso-weekly-format';

/** One period's configuration with the usable-period rule applied. */
export interface PeriodEntry {
  period: Period;
  format: string;
  folder: string;
  usable: boolean;
  /** null when the period is usable */
  reason: PeriodReason | null;
}

/** One period's public status row. */
export interface PeriodStatus {
  period: Period;
  usable: boolean;
  reason: PeriodReason | null;
  reasonText: string | null;
}

/** One period's row on the settings tab's Notes page. */
export interface PeriodRow {
  line: string;
  warn: boolean;
  folderWarn: boolean;
}

/** A note recognised as a periodic note. */
export interface RecognizedNote {
  recognized: true;
  period: Period;
  /** the note's title, which names the period */
  key: string;
  format: string;
  folder: string;
  /** the first and last day key */
  startDate: string;
  endDate: string;
  /** every day key of the period, in order */
  days: string[];
}

/** A note that is not a periodic note, and what is known about why. */
export interface UnrecognizedNote {
  recognized: false;
  reason:
    | 'not-a-markdown-note'
    | 'no-usable-period'
    | 'not-in-period-folder'
    | 'title-does-not-match-format';
  diagnostics?: {
    period: Period;
    format?: string | null;
    reason?: PeriodReason | null;
  };
}

export type Recognition = RecognizedNote | UnrecognizedNote;

export const UNIT_BY_PERIOD: Record<Period, PeriodUnit> = {
  daily: 'day',
  weekly: 'week',
  monthly: 'month',
  quarterly: 'quarter',
  yearly: 'year',
};

export function normalizePath(path: unknown): string {
  return String(path || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\//, '')
    .replace(/\/$/, '');
}

export function normalizeFolder(folder: unknown): string {
  return normalizePath(folder).replace(/^\/+|\/+$/g, '');
}

/**
 * The vault path of the note named `key` in `folder`: the one path rule
 * refresh, backfill, the period rows and the note preview all share.
 */
export function notePathOf(folder: string, key: string): string {
  return normalizePath(`${normalizeFolder(folder)}/${key}.md`);
}

/** The vault path of the note `format` names for `date` in `folder`. */
export function periodNotePath(folder: string, format: string, date: moment.Moment): string {
  return notePathOf(folder, date.format(format));
}

export function basenameOf(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf('/');
  return index === -1 ? normalized : normalized.slice(index + 1);
}

export function parentOf(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf('/');
  return index === -1 ? '' : normalized.slice(0, index);
}

function isInsideFolder(path: string, folder: string): boolean {
  return path.startsWith(`${folder}/`);
}

function removeEscapedCharacters(format: string): string {
  return String(format || '').replace(/\[[^\]]*\]/g, '');
}

/**
 * Only the last `/` segment of a format names the file, because a filename
 * cannot contain a slash. Recognition reads that segment, as the tools that
 * create periodic notes do.
 */
export function effectiveFormat(format: string): string {
  const value = String(format || '');
  return value.split('/').pop() || value;
}

/**
 * A weekly format that names both a week and a month/day is ambiguous to
 * moment: it silently ignores the week tokens. Recognition re-parses with the
 * month/day tokens stripped, so the week tokens decide which week a note is.
 */
function isAmbiguousWeeklyFormat(format: string, period: Period): boolean {
  if (period !== 'weekly') return false;
  const clean = removeEscapedCharacters(format);
  return (
    /w{1,2}/i.test(clean) &&
    (/M{1,4}/.test(clean) || /D{1,4}/.test(clean))
  );
}

/**
 * The date a period key names. Returns null when the key does not parse.
 */
function parsePeriodKey(
  moment: PrivateDates['moment'],
  key: string,
  period: Period,
  format: string,
): moment.Moment | null {
  const pattern = effectiveFormat(format);
  if (!pattern) return null;

  const parsed = moment(key, pattern, true);
  if (!parsed.isValid()) return null;

  if (isAmbiguousWeeklyFormat(pattern, period)) {
    const stripped = pattern.replace(/M{1,4}/g, '').replace(/D{1,4}/g, '');
    return moment(key, stripped, false);
  }

  return parsed;
}

/**
 * ISO week tokens (`GGGG`, `WW`, `W`, `E`) number weeks from Monday with week 1
 * holding the first Thursday, whatever the plugin's week start is. A weekly
 * note named with them would cover different days than its title, so such a
 * format counts as not set up.
 */
function usesIsoWeekTokens(format: string): boolean {
  return /[GWE]/.test(removeEscapedCharacters(effectiveFormat(format)));
}

/**
 * Applies the usable-period rule to every period: a period is usable when it
 * is on, its folder is set and its format is set (for weekly, without ISO week
 * tokens). An empty folder never means
 * the whole vault. Returns one entry per period, in period order, with
 * `usable` and the stable `reason` it is not usable (null when it is).
 * Type inference needs the unusable entries too: a note may match the Daily
 * format while the Daily folder is missing.
 */
function periodEntries(calendar: CalendarConfiguration): PeriodEntry[] {
  return PERIODS.map((period) => {
    const raw = calendar.periods[period];
    const format = raw.format;
    const folder = normalizeFolder(raw.folder);

    let reason: PeriodReason | null = null;
    if (!raw.enabled) reason = 'disabled-in-settings';
    else if (!folder) reason = 'empty-folder';
    else if (!format.trim()) reason = 'empty-format';
    else if (period === 'weekly' && usesIsoWeekTokens(format)) reason = 'iso-weekly-format';

    return { period, format, folder, usable: reason === null, reason };
  });
}

/** The periods this plugin may decorate. */
export function usablePeriods(calendar: CalendarConfiguration): PeriodEntry[] {
  return periodEntries(calendar).filter((entry) => entry.usable);
}

/** Whether a basename round-trips through one period's configured format. */
function matchesFormat(moment: PrivateDates['moment'], entry: PeriodEntry, key: string): boolean {
  if (!entry.format) return false;
  const parsed = parsePeriodKey(moment, key, entry.period, entry.format);
  return Boolean(parsed && parsed.format(effectiveFormat(entry.format)) === key);
}

/**
 * The one period whose filename format a note's basename matches, usable or
 * not. Zero or several matching periods are ambiguous and return null.
 */
function singleInferredPeriod(
  env: EngineEnv,
  calendar: CalendarConfiguration,
  path: string,
): PeriodEntry | null {
  const key = basenameOf(path).replace(/\.md$/i, '');
  const matches = periodEntries(calendar).filter((entry) =>
    matchesFormat(calendar.moment, entry, key),
  );
  return matches.length === 1 ? matches[0]! : null;
}

/** Diagnosis for a note inside exactly one period's folder but with a wrong title. */
function titleFormatDiagnostics(candidates: PeriodEntry[]): { period: Period; format: string } | null {
  if (candidates.length !== 1) return null;
  const entry = candidates[0]!;
  if (!entry.format) return null;
  return { period: entry.period, format: entry.format };
}

/**
 * One period's public status row.
 * The reason prose comes from the shared diagnosis catalog, so a status row
 * and a Notice can never describe the same cause differently. The text is the
 * cause followed by its fix; setup health prefixes the period label.
 */
function statusRow(entry: PeriodEntry): PeriodStatus {
  const row = { period: entry.period, usable: entry.usable, reason: entry.reason };
  if (!entry.reason) return { ...row, reasonText: null };
  return { ...row, reasonText: causeHint(describeReason(entry.reason, { period: entry.period })) };
}

/** `calendar` is the operation's configuration; a lone status read builds its own. */
export function periodStatus(
  env: EngineEnv,
  calendar: CalendarConfiguration = readCalendarConfiguration(env),
): PeriodStatus[] {
  return periodEntries(calendar).map(statusRow);
}

/**
 * One period's row on the settings tab's Notes page: the line under its name
 * and whether the row (and its folder box) warns. Read live, so the tab can
 * redraw the row on every keystroke.
 */
export function periodRow(env: EngineEnv, period: Period): PeriodRow {
  const calendar = readCalendarConfiguration(env);
  const entry = periodEntries(calendar).find((candidate) => candidate.period === period)!;
  if (entry.reason === 'disabled-in-settings') return { line: 'Off', warn: false, folderWarn: false };
  if (entry.reason === 'empty-folder') {
    return { line: 'Set a folder, or no note is written.', warn: true, folderWarn: true };
  }
  if (entry.reason) {
    return { line: describeReason(entry.reason, { period }).causeSentence, warn: true, folderWarn: false };
  }
  const path = periodNotePath(entry.folder, entry.format, calendar.now());
  return { line: `Today's note: ${path}`, warn: false, folderWarn: false };
}

function rangeDays(parsed: moment.Moment, unit: PeriodUnit): string[] {
  const start = parsed.clone().startOf(unit);
  const end = parsed.clone().endOf(unit);
  const days: string[] = [];
  const cursor = start.clone();
  while (cursor.isSameOrBefore(end, 'day')) {
    days.push(formatDayKey(cursor));
    cursor.add(1, 'day');
  }
  return days;
}

/**
 * The day keys of the `period` holding `date` (a moment in the calendar's
 * private locale), as a recognised note of that period would carry them.
 */
export function periodDaysAt(period: Period, date: moment.Moment): string[] {
  return rangeDays(date, UNIT_BY_PERIOD[period]);
}

/**
 * Recognises `path` as a periodic note. The result carries the seven (or
 * month/year) day keys, because every later operation aggregates by day.
 * `calendar` is the operation's configuration; a lone recognition builds its own.
 */
export function recognizeNote(
  env: EngineEnv,
  path: string,
  calendar: CalendarConfiguration = readCalendarConfiguration(env),
): Recognition {
  const normalized = normalizePath(path);

  if (!/\.md$/i.test(normalized)) {
    return { recognized: false, reason: 'not-a-markdown-note' };
  }

  // A title that names one period that is not usable is reported as that
  // period's problem, wherever the note sits and whatever else is usable.
  const inferred = singleInferredPeriod(env, calendar, normalized);
  const notUsable = inferred && !inferred.usable ? inferred : null;
  const usable = usablePeriods(calendar);
  if (notUsable || usable.length === 0) {
    return {
      recognized: false,
      reason: 'no-usable-period',
      ...(notUsable
        ? {
            diagnostics: {
              period: notUsable.period,
              format: notUsable.format || null,
              reason: notUsable.reason,
            },
          }
        : {}),
    };
  }

  const key = basenameOf(normalized).replace(/\.md$/i, '');
  const candidates = usable
    .filter((entry) => isInsideFolder(normalized, entry.folder))
    .sort((a, b) => b.folder.length - a.folder.length || PERIODS.indexOf(a.period) - PERIODS.indexOf(b.period));

  if (candidates.length === 0) {
    return {
      recognized: false,
      reason: 'not-in-period-folder',
      ...(inferred ? { diagnostics: { period: inferred.period } } : {}),
    };
  }

  const moment = calendar.moment;
  for (const entry of candidates) {
    const parsed = parsePeriodKey(moment, key, entry.period, entry.format);
    if (!parsed || parsed.format(effectiveFormat(entry.format)) !== key) continue;

    const unit = UNIT_BY_PERIOD[entry.period];
    const start = parsed.clone().startOf(unit);
    const end = parsed.clone().endOf(unit);
    return {
      recognized: true,
      period: entry.period,
      key,
      format: entry.format,
      folder: entry.folder,
      startDate: formatDayKey(start),
      endDate: formatDayKey(end),
      days: rangeDays(parsed, unit),
    };
  }

  const titleDiagnostics = titleFormatDiagnostics(candidates);
  return {
    recognized: false,
    reason: 'title-does-not-match-format',
    ...(titleDiagnostics ? { diagnostics: titleDiagnostics } : {}),
  };
}
