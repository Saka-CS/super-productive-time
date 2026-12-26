// Period recognition.
//
// Every function here receives the calendar configuration (calendar.ts) the
// current operation built; nothing reads the settings directly or keeps them
// past that configuration.
// Keys are parsed and formatted with the configuration's private moment, so
// the week start and digits never come from the shared moment locale.
//
// A note is a periodic note only when
//   1. its path sits inside that period's configured folder, and
//   2. its basename round-trips through that period's configured moment format;
//      for a daily note whose format puts part of the date in folders, its
//      whole path below the Daily folder does.
// The longest (most specific) matching folder wins.

import type moment from 'moment';
import { PERIODS } from './settings.ts';
import type { Period } from './settings.ts';
import { causeHint, describeReason } from './diagnosis.ts';
import { formatDayKey } from './backups.ts';
import { readCalendarConfiguration } from './calendar.ts';
import type { CalendarConfiguration, PrivateDates } from './calendar.ts';
import type { EngineEnv } from './env.ts';
import type { Operation } from './operation.ts';

/** The moment unit one period spans. */
type PeriodUnit = 'day' | 'week' | 'month' | 'quarter' | 'year';

/** Why a period is not usable. */
export type PeriodReason =
  | 'disabled-in-settings'
  | 'empty-folder'
  | 'empty-format'
  | 'mismatching-format'
  | 'partial-date-format';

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
  format: string;
  usable: boolean;
  reason: PeriodReason | null;
  reasonText: string | null;
}

/** One period's row on the settings tab's Notes page. */
export interface PeriodRow {
  line: string;
  warn: boolean;
  folderWarn: boolean;
  /** the address of a page that explains the warning, if there is one */
  readMore?: string;
}

/** A note recognised as a periodic note. */
export interface RecognizedNote {
  recognized: true;
  period: Period;
  /**
   * what names the period: the note's title, or its path below the Daily
   * folder when the format spreads the date over folders
   */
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
    /** true when the format reads the note's path, not only its title */
    readsPath?: boolean;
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
 * The vault path of the note named `name` in `folder`: the one path rule
 * backfill, the period rows and the note preview share.
 */
export function notePathOf(folder: string, name: string): string {
  return normalizePath(`${normalizeFolder(folder)}/${normalizePath(name)}.md`);
}

/**
 * The first day of the `period` holding `date`, a moment in the calendar's
 * private locale, whose week start decides where a week begins.
 */
export function firstDayOf(period: Period, date: moment.Moment): moment.Moment {
  return date.clone().startOf(UNIT_BY_PERIOD[period]);
}

/**
 * The note name (glossary: Note name) of the `period` holding `date`, folders
 * included: `format` written on the period's first day, so that every day of
 * the period gives the same name.
 */
export function periodNoteName(period: Period, format: string, date: moment.Moment): string {
  return firstDayOf(period, date).format(format);
}

/** The vault path of the note named for the `period` holding `date` in `folder`. */
export function periodNotePath(period: Period, folder: string, format: string, date: moment.Moment): string {
  return notePathOf(folder, periodNoteName(period, format, date));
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

/** A format's slashes as they end up in a note's path: single, none at the ends. */
function pathFormat(format: string): string {
  return format.replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
}

/**
 * Only the last `/` segment of a format names the file, because a filename
 * cannot contain a slash. Recognition reads that segment, as the tools that
 * create periodic notes do; only Daily formats may also need their folders
 * (`readPeriodKey`).
 */
function effectiveFormat(format: string): string {
  return pathFormat(format).split('/').pop()!;
}

/**
 * A weekly format that names both a week and a month/day is ambiguous to
 * moment: it silently ignores the week tokens. Recognition re-parses with the
 * month/day tokens stripped, so the week tokens decide which week a note is;
 * the month and day need not belong to that week.
 */
function isAmbiguousWeeklyFormat(format: string, period: Period): boolean {
  if (period !== 'weekly') return false;
  const clean = removeEscapedCharacters(format);
  return (
    /w{1,2}/i.test(clean) &&
    (/M{1,4}/.test(clean) || /D{1,4}/.test(clean))
  );
}

/** The date `text` names when it round-trips through `pattern`, or null. */
function parseExactly(
  moment: PrivateDates['moment'],
  text: string,
  pattern: string,
): moment.Moment | null {
  const parsed = moment(text, pattern, true);
  return parsed.isValid() && parsed.format(pattern) === text ? parsed : null;
}

/**
 * Whether `title` fits the whole of `pattern`. Moment takes a missing year or
 * month from today, which turns down 29 February or the 31st at other times, so
 * the title may also fit in January 2000. That is only a second try, because
 * with a year given moment checks a weekday name against it.
 */
function fitsFormat(moment: PrivateDates['moment'], title: string, pattern: string): boolean {
  return (
    moment(title, pattern, true).isValid() ||
    moment(`2000 01 ${title}`, `YYYY MM ${pattern}`, true).isValid()
  );
}

/**
 * Whether `title` has the week and week year of `date` where `pattern` puts
 * them. Its other date parts may read anything: each is formatted as a NUL
 * character, which no title contains, and the title is then matched against
 * the written text with "anything" in place of every NUL.
 */
function namesWeekOf(date: moment.Moment, title: string, pattern: string): boolean {
  const written = date.format(
    pattern.replace(/\[[^\]]*\]|[gw]+|[A-Za-fh-vx-z]+/g, (part) => (/^[[gw]/.test(part) ? part : '[\0]')),
  );
  const literals = written.split('\0').map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${literals.join('.+')}$`).test(title);
}

/** The date a note's title names in one period's format, or null. */
function parseTitle(
  moment: PrivateDates['moment'],
  title: string,
  period: Period,
  format: string,
): moment.Moment | null {
  const pattern = effectiveFormat(format);
  if (!pattern) return null;
  if (!isAmbiguousWeeklyFormat(pattern, period)) return parseExactly(moment, title, pattern);

  if (!fitsFormat(moment, title, pattern)) return null;
  const stripped = pattern.replace(/M{1,4}/g, '').replace(/D{1,4}/g, '');
  const parsed = moment(title, stripped, false);
  return parsed.isValid() && namesWeekOf(parsed, title, pattern) ? parsed : null;
}

/**
 * Days the format checks write and read back, as `[year, month from 0, day]`.
 * A format that leaves out part of its date, or its period, cannot read them
 * all back: moment fills in a missing part with the current year, January, the
 * first of the month, the first month of the quarter or the first day of the
 * week, and each of those is wrong for one of these days.
 */
const PROBE_DAYS = [
  [2019, 9, 14], // a Monday
  [2022, 11, 25], // a Sunday, late in its quarter
  [2024, 11, 30], // in week 1 of 2025, so a week needs its own year
  [2025, 0, 13], // a one-digit month before a two-digit day: `YYYYMD` reads 2025113 as 3 November
];

/**
 * Whether `format` names a full date: moment reads the same day back from what
 * the format writes. Asking moment covers every way to write a date (`L`,
 * `DDDD`, `Do`, ...) without a list of tokens, and turns down formats moment
 * cannot read back.
 */
function namesFullDate({ englishMoment }: PrivateDates, format: string): boolean {
  return PROBE_DAYS.every((day) => {
    const date = englishMoment(day);
    const parsed = englishMoment(date.format(format), format, true);
    return parsed.isValid() && parsed.isSame(date, 'day');
  });
}

/**
 * Whether a format's title names its own `period`: moment reads the same
 * period back from the title written on the period's first day, its note name.
 * The title of its last day, which another tool may write, may be one
 * recognition does not accept, but must never read as another period.
 * Checked in English for the same reason as `namesFullDate`.
 */
function namesOwnPeriod({ englishMoment }: PrivateDates, period: Period, format: string): boolean {
  const unit = UNIT_BY_PERIOD[period];
  return PROBE_DAYS.every((day) => {
    const readBack = (date: moment.Moment) =>
      parseTitle(englishMoment, basenameOf(date.format(format)), period, format);
    const first = englishMoment(day).startOf(unit);
    const fromFirst = readBack(first);
    const fromLast = readBack(first.clone().endOf(unit));
    return (
      fromFirst !== null &&
      fromFirst.isSame(first, unit) &&
      (fromLast === null || fromLast.isSame(first, unit))
    );
  });
}

/** Whether a Daily format needs its date folders: its filename alone is not a full date. */
function spreadsDateOverFolders(dates: PrivateDates, entry: PeriodEntry): boolean {
  return entry.period === 'daily' && !namesFullDate(dates, effectiveFormat(entry.format));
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
 * Each configuration's entries, worked out once: a refresh of the whole vault
 * asks for them for every note, and the format checks parse several dates.
 */
const entriesByCalendar = new WeakMap<CalendarConfiguration, PeriodEntry[]>();

function periodEntries(calendar: CalendarConfiguration): PeriodEntry[] {
  let entries = entriesByCalendar.get(calendar);
  if (!entries) {
    entries = readPeriodEntries(calendar);
    entriesByCalendar.set(calendar, entries);
  }
  return entries;
}

/**
 * Applies the usable-period rule to every period: a period is usable when it
 * is on, its folder is set and its format is set. A Daily format must also name
 * a full date; any other format needs a title that names its own period, and a
 * Weekly one no ISO week tokens. An empty folder never means the whole vault.
 * Returns one entry per period, in period order, with `usable` and the stable
 * `reason` it is not usable (null when it is).
 * Type inference needs the unusable entries too: a note may match the Daily
 * format while the Daily folder is missing.
 */
function readPeriodEntries(calendar: CalendarConfiguration): PeriodEntry[] {
  return PERIODS.map((period) => {
    const raw = calendar.periods[period];
    const format = raw.format;
    const folder = normalizeFolder(raw.folder);

    let reason: PeriodReason | null = null;
    if (!raw.enabled) reason = 'disabled-in-settings';
    else if (!folder) reason = 'empty-folder';
    else if (!format.trim()) reason = 'empty-format';
    else if (period === 'daily') {
      if (!namesFullDate(calendar, pathFormat(format))) reason = 'partial-date-format';
    } else if (
      (period === 'weekly' && usesIsoWeekTokens(format)) ||
      !namesOwnPeriod(calendar, period, format)
    ) {
      reason = 'mismatching-format';
    }

    return { period, format, folder, usable: reason === null, reason };
  });
}

/** The periods this plugin may decorate. */
export function usablePeriods(calendar: CalendarConfiguration): PeriodEntry[] {
  return periodEntries(calendar).filter((entry) => entry.usable);
}

/** `path` without its `.md`. */
export function withoutExtension(path: string): string {
  return path.replace(/\.md$/i, '');
}

/**
 * The date `entry`'s format reads from a note, and the key that names it: the
 * title when that names the date, otherwise, for a daily note, its path below
 * the Daily folder (`datedPath`), as in Obsidian's core Daily notes. A title
 * that is a full date settles the day, so its folders need no check.
 */
function readPeriodKey(
  dates: PrivateDates,
  entry: PeriodEntry,
  datedPath: string,
): { key: string; date: moment.Moment } | null {
  if (!spreadsDateOverFolders(dates, entry)) {
    const title = datedPath.slice(datedPath.lastIndexOf('/') + 1);
    const date = parseTitle(dates.moment, title, entry.period, entry.format);
    if (date) return { key: title, date };
  }
  if (entry.period !== 'daily') return null;
  const date = parseExactly(dates.moment, datedPath, pathFormat(entry.format));
  return date && { key: datedPath, date };
}

/**
 * Whether a note reads as one of `entry`'s, wherever it sits: as many trailing
 * parts of its path as the format writes are compared.
 */
function matchesFormat(dates: PrivateDates, entry: PeriodEntry, path: string): boolean {
  if (!entry.format) return false;
  // Counted in a written name, because a token such as `L` writes slashes too.
  const parts = dates.now().format(pathFormat(entry.format)).split('/').length;
  const trailing = withoutExtension(path).split('/').slice(-parts).join('/');
  return readPeriodKey(dates, entry, trailing) !== null;
}

/**
 * The one period whose filename format a note matches, usable or not. Zero or
 * several matching periods are ambiguous and return null.
 */
function singleInferredPeriod(calendar: CalendarConfiguration, path: string): PeriodEntry | null {
  const matches = periodEntries(calendar).filter((entry) => matchesFormat(calendar, entry, path));
  return matches.length === 1 ? matches[0]! : null;
}

/** Diagnosis for a note inside exactly one period's folder but with a wrong title or path. */
function titleFormatDiagnostics(
  dates: PrivateDates,
  candidates: PeriodEntry[],
): UnrecognizedNote['diagnostics'] | null {
  if (candidates.length !== 1) return null;
  const entry = candidates[0]!;
  if (!entry.format) return null;
  return {
    period: entry.period,
    format: entry.format,
    ...(spreadsDateOverFolders(dates, entry) ? { readsPath: true } : {}),
  };
}

/**
 * One period's public status row.
 * The reason prose comes from the shared diagnosis catalog, so a status row
 * and a Notice can never describe the same cause differently. The text is the
 * cause followed by its fix; setup health prefixes the period label.
 */
function statusRow(entry: PeriodEntry): PeriodStatus {
  const { period, format, usable, reason } = entry;
  const row = { period, format, usable, reason };
  if (!reason) return { ...row, reasonText: null };
  return { ...row, reasonText: causeHint(describeReason(reason, { period, format })) };
}

export function periodStatus(calendar: CalendarConfiguration): PeriodStatus[] {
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
    const { causeSentence, hintHere, readMore } = describeReason(entry.reason, { period, format: entry.format });
    // The format to use instead belongs next to the box it is typed in.
    const line = entry.reason === 'mismatching-format' ? `${causeSentence} ${hintHere}` : causeSentence;
    return { line, warn: true, folderWarn: false, ...(readMore ? { readMore } : {}) };
  }
  const path = periodNotePath(period, entry.folder, entry.format, calendar.now());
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

  // A note that reads as one period that is not usable is reported as that
  // period's problem, wherever the note sits and whatever else is usable.
  const inferred = singleInferredPeriod(calendar, normalized);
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

  for (const entry of candidates) {
    const read = readPeriodKey(
      calendar,
      entry,
      withoutExtension(normalized.slice(entry.folder.length + 1)),
    );
    if (!read) continue;

    const { key, date } = read;
    const unit = UNIT_BY_PERIOD[entry.period];
    const start = firstDayOf(entry.period, date);
    const end = date.clone().endOf(unit);
    return {
      recognized: true,
      period: entry.period,
      key,
      format: entry.format,
      folder: entry.folder,
      startDate: formatDayKey(start),
      endDate: formatDayKey(end),
      days: rangeDays(date, unit),
    };
  }

  const titleDiagnostics = titleFormatDiagnostics(calendar, candidates);
  return {
    recognized: false,
    reason: 'title-does-not-match-format',
    ...(titleDiagnostics ? { diagnostics: titleDiagnostics } : {}),
  };
}

/** A periodic note that exists in the vault. */
export interface ExistingNote extends RecognizedNote {
  path: string;
}

/** How `findPeriodNotes` treats a folder that cannot be listed. */
export interface FindOptions {
  skipUnlistable?: boolean;
}

/**
 * The existing notes of every usable period, sorted by path: whatever is
 * recognised in the period folders, under any name and in any subfolder. A
 * bulk operation calls this once, because it lists and recognises whole folders.
 *
 * A folder that cannot be listed rejects, because a caller that creates notes
 * must not take its notes for missing. With `skipUnlistable` that folder counts
 * as empty, for a caller that only updates notes.
 */
export async function findPeriodNotes(
  { vault, calendar, recognize }: Pick<Operation, 'vault' | 'calendar' | 'recognize'>,
  { skipUnlistable = false }: FindOptions = {},
): Promise<ExistingNote[]> {
  const paths = new Set<string>();
  for (const folder of new Set(usablePeriods(calendar).map((entry) => entry.folder))) {
    try {
      for (const path of await vault.list(folder)) paths.add(normalizePath(path));
    } catch (error) {
      if (!skipUnlistable) throw error;
    }
  }

  const notes: ExistingNote[] = [];
  for (const path of [...paths].sort()) {
    const recognition = recognize(path);
    if (recognition.recognized) notes.push({ ...recognition, path });
  }
  return notes;
}

/** What a notice calls the note at `path`: its period key, or its title when it is not a periodic note. */
export function keyOrTitleOf(operation: Pick<Operation, 'recognize'>, path: string): string {
  const recognition = operation.recognize(path);
  return recognition.recognized ? recognition.key : withoutExtension(basenameOf(path));
}
