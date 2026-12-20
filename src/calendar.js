'use strict';

// The calendar configuration: every period's switch, folder, format and
// template, plus the weekend days.
//
// `readCalendarConfiguration` is the only place that reads where this
// configuration comes from. Every operation (recognition, status, refresh,
// rendering, backfill) builds it once at its start and hands the same object
// down; nothing caches it across operations, so a change takes effect on the
// next one.

const { isPlainObject } = require('./backups.js');

/** Every note series, in the order recognition and status list them. */
const SERIES = ['daily', 'secondDaily', 'weekly', 'monthly', 'quarterly', 'yearly'];

// Calendar Plus's own default when `weekendDays` is missing or malformed.
const DEFAULT_WEEKEND_DAYS = Object.freeze([0, 6]);

/**
 * The weekend as JS/moment weekday numbers (0 = Sunday … 6 = Saturday). A
 * missing or malformed value means the default.
 */
function weekendDaysOf(source) {
  const value = isPlainObject(source) ? source.weekendDays : undefined;
  if (!Array.isArray(value)) return DEFAULT_WEEKEND_DAYS.slice();
  if (!value.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)) {
    return DEFAULT_WEEKEND_DAYS.slice();
  }
  return [...new Set(value)];
}

/** One series' configuration, or null when the source does not describe it. */
function seriesOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    enabled: raw.enabled === true,
    folder: typeof raw.folder === 'string' ? raw.folder : '',
    format: typeof raw.format === 'string' ? raw.format : '',
    template: typeof raw.template === 'string' ? raw.template : '',
  };
}

/**
 * @typedef {Object} CalendarConfiguration
 * @property {boolean} available  whether a configuration source exists at all
 * @property {Record<string, {enabled: boolean, folder: string, format: string,
 *   template: string}|null>} series  per series, null when not described
 * @property {number[]} weekendDays  0 = Sunday … 6 = Saturday
 */

/**
 * Builds the calendar configuration for one operation from the environment.
 * Today the source is the live Calendar Plus options.
 *
 * @returns {CalendarConfiguration}
 */
function readCalendarConfiguration(env) {
  const source = env.calendarPlus();
  const available = Boolean(source && typeof source === 'object');
  const series = {};
  for (const name of SERIES) series[name] = available ? seriesOf(source[name]) : null;
  return {
    available,
    series,
    weekendDays: weekendDaysOf(available ? source : null),
  };
}

module.exports = {
  SERIES,
  readCalendarConfiguration,
};
