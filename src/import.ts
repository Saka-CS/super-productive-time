// Import (#48): copying period settings from an import source once.
//
// A source's saved settings reach this module as text, through the
// environment's `readImportSource`; where the file lives is the adapter's
// business. Nothing is read outside these operations, and nothing is written
// to a source.

import { isPlainObject } from './backups.ts';
import type { EngineEnv } from './env.ts';
import { PERIODS, PERIOD_SHORT_LABELS, DEFAULT_FORMATS } from './settings.ts';
import type { Period, PluginSettings } from './settings.ts';
import { normalizeFolder } from './periods.ts';
import { weekendInWords, weekOrder } from './weekend.ts';
import {
  DAY_NAMES,
  isWeekday,
  normalizeWeekStart,
  normalizeWeekendDays,
} from './weekdays.ts';

/** A source's saved settings: an object whose fields are still unchecked. */
type SavedSettings = Record<string, unknown>;

/** One period's folder and format in a source, each only when it is to be imported. */
interface OfferedPeriod {
  folder?: string;
  format?: string;
}

/** What a source has to import; `SOURCES` explains it. */
interface ImportOffer {
  periods: Partial<Record<Period, OfferedPeriod>>;
  weekStart?: number | undefined;
  weekendDays?: number[] | undefined;
}

interface ImportSource {
  id: string;
  label: string;
  parse: (saved: SavedSettings) => ImportOffer | null;
}

/** The settings values an import sets. */
interface ImportValues {
  periods: Partial<Record<Period, OfferedPeriod & { enabled: true }>>;
  weekStart?: number;
  weekendDays?: number[];
}

/** One setting an import would change, both values in words. */
interface ImportChange {
  label: string;
  from: string;
  to: string;
}

/** The import dialog's content; `importPlan` explains it. */
export interface ImportPlan {
  title: string;
  changes: ImportChange[];
  notes: string[];
  message: string | null;
  values: ImportValues | null;
}

/**
 * A saved folder or format: '' when there is none, undefined when it is not
 * text, which is not imported.
 */
function textOf(value: unknown): string | undefined {
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : undefined;
}

/**
 * One period's offered {folder, format}. An empty folder ('') is the vault
 * root; an empty or blank format is the default, and any other is copied as
 * written. A value that is not text is left out.
 */
function offeredFor(period: Period, folder: unknown, format: unknown): OfferedPeriod {
  const offered: OfferedPeriod = {};
  const folderText = textOf(folder);
  const formatText = textOf(format);
  if (folderText !== undefined) offered.folder = normalizeFolder(folderText.trim());
  if (formatText !== undefined) {
    offered.format = formatText.trim() ? formatText : DEFAULT_FORMATS[period];
  }
  return offered;
}

/**
 * Daily notes (core) saves `folder`, `format` and `template`, only once one of
 * them has been changed. It has no switch: a saved folder or format means on.
 */
function parseDailyNotes(saved: SavedSettings): ImportOffer | null {
  const { folder, format } = saved;
  if (typeof folder !== 'string' && typeof format !== 'string') return null;
  return { periods: { daily: offeredFor('daily', folder, format) } };
}

/**
 * A week start saved as a weekday name, as our weekday number; undefined for
 * "locale default" or anything else, which leaves the week start unchanged.
 */
function parseWeekStart(value: unknown): number | undefined {
  const day = DAY_NAMES.findIndex((name) => name.toLowerCase() === value);
  return day === -1 ? undefined : day;
}

/** Saved weekend weekday numbers, or undefined when missing or unreadable. */
function parseWeekendDays(value: unknown): number[] | undefined {
  return Array.isArray(value) && value.every(isWeekday) ? normalizeWeekendDays(value) : undefined;
}

/** The periods switched on in a source that keeps a config per period. */
function periodsSwitchedOn(saved: SavedSettings): ImportOffer['periods'] {
  const periods: ImportOffer['periods'] = {};
  for (const period of PERIODS) {
    const config = saved[period];
    if (!isPlainObject(config) || config.enabled !== true) continue;
    periods[period] = offeredFor(period, config.folder, config.format);
  }
  return periods;
}

/**
 * Periodic Notes (0.0.17) saves a switch, folder and format per period; the
 * switch is missing until it is first used. Its 1.0 beta saves `calendarSets`
 * (and may keep the old keys beside them), and is not a source.
 */
function parsePeriodicNotes(saved: SavedSettings): ImportOffer | null {
  if (saved.calendarSets !== undefined) return null;
  const periods = periodsSwitchedOn(saved);
  return Object.keys(periods).length === 0 ? null : { periods };
}

/**
 * Calendar Plus saves a switch, folder and format per period, a week start and
 * the weekend days. Its second daily series and its templates are not read.
 */
function parseCalendarPlus(saved: SavedSettings): ImportOffer | null {
  const periods = periodsSwitchedOn(saved);
  const weekStart = parseWeekStart(saved.weekStart);
  const weekendDays = parseWeekendDays(saved.weekendDays);
  const nothing = Object.keys(periods).length === 0 && weekStart === undefined && !weekendDays;
  return nothing ? null : { periods, weekStart, weekendDays };
}

/**
 * Calendar saves a week start and, for weekly notes only, a week-number switch,
 * a folder and a format. Any of the three means weekly is on.
 */
function parseCalendar(saved: SavedSettings): ImportOffer | null {
  const { showWeeklyNote, weeklyNoteFolder: folder, weeklyNoteFormat: format } = saved;
  const filled = (value: unknown) => typeof value === 'string' && value.trim() !== '';
  const periods: ImportOffer['periods'] = {};
  if (showWeeklyNote === true || filled(folder) || filled(format)) {
    periods.weekly = offeredFor('weekly', folder, format);
  }
  const weekStart = parseWeekStart(saved.weekStart);
  const nothing = !periods.weekly && weekStart === undefined;
  return nothing ? null : { periods, weekStart };
}

/**
 * Every import source, in the order their buttons show. `parse` turns the
 * saved object into what there is to import, or null when there is nothing:
 * `periods` holds only the periods that are on in the source, each as
 * `offeredFor` builds it.
 * A source with a week start or weekend adds `weekStart` (a weekday number) and
 * `weekendDays`, each only when it is to be imported.
 */
const SOURCES: readonly ImportSource[] = [
  { id: 'calendar-plus', label: 'Calendar Plus', parse: parseCalendarPlus },
  { id: 'periodic-notes', label: 'Periodic Notes', parse: parsePeriodicNotes },
  { id: 'daily-notes', label: 'Daily notes', parse: parseDailyNotes },
  { id: 'calendar', label: 'Calendar', parse: parseCalendar },
];

/** What `source` has to import now, or null when it is not to be offered. */
async function readSource(env: EngineEnv, source: ImportSource): Promise<ImportOffer | null> {
  if (typeof env.readImportSource !== 'function') return null;
  try {
    const text = await env.readImportSource(source.id);
    if (typeof text !== 'string') return null;
    const saved: unknown = JSON.parse(text.replace(/^\ufeff/, ''));
    if (!isPlainObject(saved)) return null;
    return source.parse(saved);
  } catch {
    // Unreadable or broken: not a source.
    return null;
  }
}

/** An import source, as the settings tab offers it. */
export interface ImportSourceEntry {
  id: string;
  label: string;
}

/** The sources offered now. */
export async function importSources(env: EngineEnv): Promise<ImportSourceEntry[]> {
  const found = await Promise.all(SOURCES.map((source) => readSource(env, source)));
  return SOURCES.filter((_source, index) => found[index]).map(({ id, label }) => ({ id, label }));
}

/**
 * The settings values an offer sets: only what `applyImport` copies, so what
 * the dialog lists and what Import does cannot differ.
 */
function valuesOf(offer: ImportOffer): ImportValues {
  const periods: ImportValues['periods'] = {};
  for (const [period, offered] of Object.entries(offer.periods)) {
    const values: OfferedPeriod & { enabled: true } = { enabled: true };
    // The vault root leaves the folder here as it is.
    if (offered.folder) values.folder = offered.folder;
    if (offered.format !== undefined) values.format = offered.format;
    periods[period as Period] = values;
  }
  const values: ImportValues = { periods };
  if (offer.weekStart !== undefined) values.weekStart = offer.weekStart;
  if (offer.weekendDays) values.weekendDays = offer.weekendDays;
  return values;
}

/** Where `values` differ from the current `settings`, as the dialog lists it. */
function changesOf(values: ImportValues, settings: PluginSettings): ImportChange[] {
  const changes: ImportChange[] = [];
  const add = (label: string, from: string, to: string) => {
    if (from !== to) changes.push({ label, from, to });
  };
  for (const period of PERIODS) {
    const next = values.periods[period];
    if (!next) continue;
    const current = settings.periods[period];
    const name = PERIOD_SHORT_LABELS[period];
    // Any truthy saved value counts as on here, though only `true` does elsewhere (#95).
    add(name, current.enabled ? 'On' : 'Off', 'On');
    if (next.folder !== undefined) {
      add(`${name} folder`, normalizeFolder(current.folder) || 'no folder', next.folder);
    }
    if (next.format !== undefined) {
      // As saved, unchecked: a value that is not text is listed as it is (#95).
      add(`${name} filename format`, (current.format as string) || 'no format', next.format);
    }
  }
  const weekStart = normalizeWeekStart(settings.weekStart);
  const newWeekStart = values.weekStart ?? weekStart;
  add('First day of the week', DAY_NAMES[weekStart]!, DAY_NAMES[newWeekStart]!);
  if (values.weekendDays) {
    // Both sides in the order of the week as it will be, so only the days differ.
    const order = weekOrder(newWeekStart);
    const current = normalizeWeekendDays(settings.weekendDays);
    add('Weekend', weekendInWords(order, current), weekendInWords(order, values.weekendDays));
  }
  return changes;
}

/** What an offer leaves out, said in words. */
function notesOf(offer: ImportOffer, label: string): string[] {
  return PERIODS.filter((period) => offer.periods[period]?.folder === '').map(
    (period) =>
      `${label} keeps ${period} notes in the vault root, so the ` +
      `${PERIOD_SHORT_LABELS[period]} folder here is left as it is.`,
  );
}

/**
 * The import dialog's content, read from the source now: {title, changes,
 * notes, message, values}. `values` is what `applyImport` copies, or null
 * when the source has nothing to import any more.
 */
export async function importPlan(env: EngineEnv, id: string): Promise<ImportPlan> {
  const source = SOURCES.find((candidate) => candidate.id === id);
  const offer = source ? await readSource(env, source) : null;
  const label = source ? source.label : id;
  const plan: ImportPlan = { title: `Import from ${label}`, changes: [], notes: [], message: null, values: null };
  if (!offer) {
    plan.message = `There is nothing to import from ${label} now.`;
    return plan;
  }
  plan.values = valuesOf(offer);
  plan.changes = changesOf(plan.values, env.settings());
  plan.notes = notesOf(offer, label);
  if (plan.changes.length === 0) plan.message = `Your settings already match ${label}.`;
  return plan;
}

/** Copies what `plan` showed into the plugin's settings; the caller saves. */
export function applyImport(env: EngineEnv, plan: ImportPlan): void {
  if (!plan.values) return;
  const settings = env.settings();
  const { periods, weekStart, weekendDays } = plan.values;
  for (const [period, values] of Object.entries(periods)) {
    Object.assign(settings.periods[period as Period], values);
  }
  if (weekStart !== undefined) settings.weekStart = weekStart;
  if (weekendDays) settings.weekendDays = [...weekendDays];
}
