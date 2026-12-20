'use strict';

// The calendar configuration: every period's switch, folder and filename
// format, plus the weekend days.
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
  return { periods, weekendDays: weekendDaysOf(settings) };
}

module.exports = {
  readCalendarConfiguration,
};
