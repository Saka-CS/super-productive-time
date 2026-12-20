'use strict';

// The calendar configuration: every period's switch, folder and filename
// format, the weekend days, and the operation's private dates (week start and
// language).
//
// `readCalendarConfiguration` is the only place that turns the plugin's
// settings into this configuration. Every operation (recognition, status,
// refresh, rendering, backfill) builds it once at its start and hands the same
// object down; nothing caches it across operations, so a change in the
// settings tab takes effect on the next one.

const { isPlainObject } = require('./backups.js');
const { PERIODS } = require('./settings.js');

/** Saturday and Sunday: the weekend when the settings name none. */
const DEFAULT_WEEKEND_DAYS = Object.freeze([0, 6]);

/**
 * The weekend as JS/moment weekday numbers (0 = Sunday … 6 = Saturday). A
 * missing or malformed value means Saturday and Sunday.
 */
function weekendDaysOf(settings) {
  const value = isPlainObject(settings) ? settings.weekendDays : undefined;
  if (!Array.isArray(value)) return DEFAULT_WEEKEND_DAYS.slice();
  if (!value.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)) {
    return DEFAULT_WEEKEND_DAYS.slice();
  }
  return [...new Set(value)];
}

/** Monday: the week start when the settings name none (0 = Sunday … 6 = Saturday). */
const DEFAULT_WEEK_START = 1;

/** The first day of the week from the settings; anything malformed means Monday. */
function weekStartOf(settings) {
  const value = isPlainObject(settings) ? settings.weekStart : undefined;
  return Number.isInteger(value) && value >= 0 && value <= 6 ? value : DEFAULT_WEEK_START;
}

/**
 * Obsidian display languages whose moment locale has another name. Everything
 * else is tried as given, then by its base language, then falls back to `en`.
 */
const LANGUAGE_ALIASES = { zh: 'zh-cn', no: 'nb' };

/**
 * Whether `name` is a moment locale this moment knows. Asked of a throwaway
 * moment instance, which loads a bundled locale on demand and otherwise keeps
 * another locale; the shared locale is never changed.
 */
function hasLocale(moment, name) {
  return moment().locale(name).locale() === name;
}

/** The moment locale that carries `language`'s digits and names. */
function baseLocaleOf(moment, language) {
  const normalized = String(language || '').toLowerCase().replace(/_/g, '-');
  const candidates = [LANGUAGE_ALIASES[normalized] || normalized];
  const base = normalized.split('-')[0];
  if (base !== normalized) candidates.push(LANGUAGE_ALIASES[base] || base);
  return candidates.find((name) => name && hasLocale(moment, name)) || 'en';
}

/**
 * The plugin's own moment locale for a language and week start: `language`'s
 * digits and names, weeks starting on `weekStart`, and week 1 being the week
 * containing 1 January (`doy = 6 + dow`). Defined once per combination and
 * never made the shared locale: moment's `defineLocale` switches the shared
 * locale as a side effect, so it is switched straight back.
 */
function privateLocale(moment, language, weekStart) {
  const base = baseLocaleOf(moment, language);
  const name = `x-spt-${base}-${weekStart}`;
  if (!moment.locales().includes(name)) {
    const shared = moment.locale();
    moment.defineLocale(name, { parentLocale: base, week: { dow: weekStart, doy: 6 + weekStart } });
    moment.locale(shared);
  }
  return name;
}

/**
 * The operation's dates: a moment factory and clock in the private locale.
 * `moment(input)` and `moment(input, format, strict)` behave like moment's own
 * but always parse and format with the plugin's week convention and language,
 * whatever the shared locale is.
 */
function privateDates(env, weekStart) {
  const lib = env.moment;
  const language = typeof env.language === 'function' ? env.language() : 'en';
  const locale = privateLocale(lib, language, weekStart);
  const dates = (input, format, strict) =>
    format === undefined ? lib(input).locale(locale) : lib(input, format, locale, strict);
  return { moment: dates, now: () => env.now().clone().locale(locale) };
}

/** One period's switch, folder and format; anything malformed reads as unset. */
function periodOf(raw) {
  const value = isPlainObject(raw) ? raw : {};
  return {
    enabled: value.enabled === true,
    folder: typeof value.folder === 'string' ? value.folder : '',
    format: typeof value.format === 'string' ? value.format : '',
  };
}

/**
 * @typedef {Object} CalendarConfiguration
 * @property {Record<string, {enabled: boolean, folder: string, format: string}>} periods
 *   one entry per period kind
 * @property {number[]} weekendDays  0 = Sunday … 6 = Saturday
 * @property {number} weekStart  the first day of the week, 0 = Sunday … 6 = Saturday
 * @property {(input?: any, format?: string, strict?: boolean) => moment.Moment} moment
 *   moment in the plugin's private locale: every period key, span and week
 *   goes through it, never through the shared locale
 * @property {() => moment.Moment} now  the clock in the private locale
 */

/**
 * Builds the calendar configuration for one operation from the plugin's
 * settings.
 *
 * @returns {CalendarConfiguration}
 */
function readCalendarConfiguration(env) {
  const settings = env.settings();
  const stored = isPlainObject(settings) && isPlainObject(settings.periods) ? settings.periods : {};
  const periods = {};
  for (const name of PERIODS) periods[name] = periodOf(stored[name]);
  const weekStart = weekStartOf(settings);
  return { periods, weekendDays: weekendDaysOf(settings), weekStart, ...privateDates(env, weekStart) };
}

module.exports = {
  readCalendarConfiguration,
};
