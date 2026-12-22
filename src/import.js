'use strict';

// Import (#48): copying period settings from an import source once.
//
// A source's saved settings reach this module as text, through the
// environment's `readImportSource`; where the file lives is the adapter's
// business. Nothing is read outside these operations, and nothing is written
// to a source.

const { PERIODS, PERIOD_SHORT_LABELS, DEFAULT_FORMATS } = require('./settings.js');
const { normalizeFolder } = require('./periods.js');
const { weekendInWords, weekOrder } = require('./weekend.js');
const {
  DAY_NAMES,
  isWeekday,
  normalizeWeekStart,
  normalizeWeekendDays,
} = require('./weekdays.js');

const textOf = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * Daily notes (core) saves `folder`, `format` and `template`, only once one of
 * them has been changed. It has no switch: a saved folder or format means on.
 */
function parseDailyNotes(saved) {
  const { folder, format } = saved;
  if (typeof folder !== 'string' && typeof format !== 'string') return null;
  return {
    periods: {
      daily: {
        folder: normalizeFolder(textOf(folder)),
        format: textOf(format) || DEFAULT_FORMATS.daily,
      },
    },
  };
}

/**
 * A week start saved as a weekday name, as our weekday number; undefined for
 * "locale default" or anything else, which leaves the week start unchanged.
 */
function parseWeekStart(value) {
  const day = DAY_NAMES.findIndex((name) => name.toLowerCase() === value);
  return day === -1 ? undefined : day;
}

/** Saved weekend weekday numbers, or undefined when missing or unreadable. */
function parseWeekendDays(value) {
  return Array.isArray(value) && value.every(isWeekday) ? normalizeWeekendDays(value) : undefined;
}

/** The periods switched on in a source that keeps a config per period. */
function periodsSwitchedOn(saved) {
  const periods = {};
  for (const period of PERIODS) {
    const config = saved[period];
    if (!config || config.enabled !== true) continue;
    periods[period] = {
      folder: normalizeFolder(textOf(config.folder)),
      format: textOf(config.format) || DEFAULT_FORMATS[period],
    };
  }
  return periods;
}

/**
 * Periodic Notes (0.0.17) saves a switch, folder and format per period; the
 * switch is missing until it is first used. Its 1.0 beta saves `calendarSets`
 * (and may keep the old keys beside them), and is not a source.
 */
function parsePeriodicNotes(saved) {
  if (saved.calendarSets !== undefined) return null;
  const periods = periodsSwitchedOn(saved);
  return Object.keys(periods).length === 0 ? null : { periods };
}

/**
 * Calendar Plus saves a switch, folder and format per period, a week start and
 * the weekend days. Its second daily series and its templates are not read.
 */
function parseCalendarPlus(saved) {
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
function parseCalendar(saved) {
  const folder = textOf(saved.weeklyNoteFolder);
  const format = textOf(saved.weeklyNoteFormat);
  const periods = {};
  if (saved.showWeeklyNote === true || folder || format) {
    periods.weekly = {
      folder: normalizeFolder(folder),
      format: format || DEFAULT_FORMATS.weekly,
    };
  }
  const weekStart = parseWeekStart(saved.weekStart);
  const nothing = !periods.weekly && weekStart === undefined;
  return nothing ? null : { periods, weekStart };
}

/**
 * Every import source, in the order their buttons show. `parse` turns the
 * saved object into what there is to import, or null when there is nothing:
 * `periods` holds only the periods that are on in the source, each with its
 * folder ('' for the vault root) and its filename format, defaults filled in.
 * A source with a week start or weekend adds `weekStart` (a weekday number) and
 * `weekendDays`, each only when it is to be imported.
 */
const SOURCES = [
  { id: 'calendar-plus', label: 'Calendar Plus', parse: parseCalendarPlus },
  { id: 'periodic-notes', label: 'Periodic Notes', parse: parsePeriodicNotes },
  { id: 'daily-notes', label: 'Daily notes', parse: parseDailyNotes },
  { id: 'calendar', label: 'Calendar', parse: parseCalendar },
];

/** What `source` has to import now, or null when it is not to be offered. */
async function readSource(env, source) {
  if (typeof env.readImportSource !== 'function') return null;
  try {
    const text = await env.readImportSource(source.id);
    if (typeof text !== 'string') return null;
    const saved = JSON.parse(text.replace(/^\ufeff/, ''));
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
    return source.parse(saved);
  } catch {
    // Unreadable or broken: not a source.
    return null;
  }
}

/** The sources offered now, as {id, label}. */
async function importSources(env) {
  const found = await Promise.all(SOURCES.map((source) => readSource(env, source)));
  return SOURCES.filter((_source, index) => found[index]).map(({ id, label }) => ({ id, label }));
}

/** The settings values an offer would set, against the current `settings`. */
function changesOf(offer, settings) {
  const changes = [];
  const add = (label, from, to) => {
    if (from !== to) changes.push({ label, from, to });
  };
  for (const period of PERIODS) {
    const source = offer.periods[period];
    if (!source) continue;
    const current = settings.periods[period];
    const name = PERIOD_SHORT_LABELS[period];
    add(name, current.enabled ? 'On' : 'Off', 'On');
    if (source.folder) {
      add(`${name} folder`, normalizeFolder(current.folder) || 'no folder', source.folder);
    }
    add(`${name} filename format`, current.format || 'no format', source.format);
  }
  const weekStart = normalizeWeekStart(settings.weekStart);
  const newWeekStart = offer.weekStart ?? weekStart;
  add('First day of the week', DAY_NAMES[weekStart], DAY_NAMES[newWeekStart]);
  if (offer.weekendDays) {
    // Both sides in the order of the week as it will be, so only the days differ.
    const order = weekOrder(newWeekStart);
    const current = normalizeWeekendDays(settings.weekendDays);
    add('Weekend', weekendInWords(order, current), weekendInWords(order, offer.weekendDays));
  }
  return changes;
}

/** What an offer leaves out, said in words. */
function notesOf(offer, label) {
  return PERIODS.filter((period) => offer.periods[period] && !offer.periods[period].folder).map(
    (period) =>
      `${label} keeps ${period} notes in the vault root, so the ` +
      `${PERIOD_SHORT_LABELS[period]} folder here is left as it is.`,
  );
}

/**
 * The import dialog's content, read from the source now: {title, changes,
 * notes, message, offer}. `offer` is what `applyImport` copies.
 */
async function importPlan(env, id) {
  const source = SOURCES.find((candidate) => candidate.id === id);
  const offer = source ? await readSource(env, source) : null;
  const label = source ? source.label : id;
  const plan = { title: `Import from ${label}`, changes: [], notes: [], message: null, offer };
  if (!offer) {
    plan.message = `The saved settings of ${label} can no longer be read.`;
    return plan;
  }
  plan.changes = changesOf(offer, env.settings());
  plan.notes = notesOf(offer, label);
  if (plan.changes.length === 0) plan.message = `Your settings already match ${label}.`;
  return plan;
}

/** Copies what `plan` showed into the plugin's settings; the caller saves. */
function applyImport(env, plan) {
  if (!plan.offer) return;
  const settings = env.settings();
  for (const [period, source] of Object.entries(plan.offer.periods)) {
    const config = settings.periods[period];
    config.enabled = true;
    if (source.folder) config.folder = source.folder;
    config.format = source.format;
  }
  if (plan.offer.weekStart !== undefined) settings.weekStart = plan.offer.weekStart;
  if (plan.offer.weekendDays) settings.weekendDays = [...plan.offer.weekendDays];
}

module.exports = {
  importSources,
  importPlan,
  applyImport,
};
