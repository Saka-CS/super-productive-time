'use strict';

// Weekdays as the plugin stores them: JS/moment weekday numbers, 0 = Sunday …
// 6 = Saturday. The week start and the weekend are both read through the two
// normalisers here, so every reader agrees on what a malformed value means.

/** English weekday names, indexed by weekday number. */
const DAY_NAMES = Object.freeze([
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
]);

/** Monday: the week start when the settings name none. */
const DEFAULT_WEEK_START = 1;

/** Saturday and Sunday: the weekend when the settings name none. */
const DEFAULT_WEEKEND_DAYS = Object.freeze([0, 6]);

/** Whether `value` is a weekday number (an integer 0 … 6). */
function isWeekday(value) {
  return Number.isInteger(value) && value >= 0 && value <= 6;
}

/** The week start from a stored value; anything malformed means Monday. */
function normalizeWeekStart(value) {
  return isWeekday(value) ? value : DEFAULT_WEEK_START;
}

/**
 * The weekend from a stored value: weekday numbers, deduplicated and sorted.
 * Anything malformed means Saturday and Sunday.
 */
function normalizeWeekendDays(value) {
  if (!Array.isArray(value) || !value.every(isWeekday)) return DEFAULT_WEEKEND_DAYS.slice();
  return [...new Set(value)].sort((a, b) => a - b);
}

/**
 * Whether a weekend share can be shown: not while the weekend is empty or has
 * all seven days.
 */
function hasWeekendShare(weekendDays) {
  return weekendDays.length > 0 && weekendDays.length < 7;
}

module.exports = {
  DAY_NAMES,
  DEFAULT_WEEK_START,
  DEFAULT_WEEKEND_DAYS,
  isWeekday,
  normalizeWeekStart,
  normalizeWeekendDays,
  hasWeekendShare,
};
