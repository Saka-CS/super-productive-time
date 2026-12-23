'use strict';

// The week strip: what the settings tab's weekend picker shows (#49).
//
// Seven cells in work-week order (from the week start), weekend cells marked
// and joined to weekend neighbours so a weekend reads as one block, a
// description naming the days in words, and an inline note when the weekend
// is empty or has all seven days. The adapter only draws this and calls the
// helpers below; it decides nothing about order, joins or wording.

const { readCalendarConfiguration } = require('./calendar.ts');
const { DAY_NAMES, hasWeekendShare } = require('./weekdays.ts');

const NOTE = 'Notes show no weekend share while the weekend is empty or has all seven days.';

// Any Sunday will do: day names are read from it plus 0 … 6 days.
const A_SUNDAY = '2026-12-13';

/** "A", "A and B", "A, B and C". */
function listInWords(names) {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The weekend days named, in the order of `order`; 'Every day' and 'No weekend days' at the ends. */
function weekendInWords(order, weekendDays) {
  if (weekendDays.length === 0) return 'No weekend days';
  if (weekendDays.length >= 7) return 'Every day';
  return listInWords(order.filter((day) => weekendDays.includes(day)).map((day) => DAY_NAMES[day]));
}

/** The seven weekdays from `weekStart`. */
const weekOrder = (weekStart) => Array.from({ length: 7 }, (_, index) => (weekStart + index) % 7);

/**
 * The weekend in words. It stays English while the cells use Obsidian's display
 * language: the plugin's settings text is English throughout, and localised
 * names inside an English sentence ("samedi and dimanche. Used for …") would
 * read worse than either language alone.
 */
function describe(order, weekendDays) {
  return `${weekendInWords(order, weekendDays)}. Used for the weekend share.`;
}

/**
 * @typedef {Object} WeekStripCell
 * @property {number} day  0 = Sunday … 6 = Saturday
 * @property {string} short  the short weekday name in Obsidian's display language
 * @property {string} long  the long name, the cell's accessible name
 * @property {boolean} weekend
 * @property {boolean} joinsPrevious  a weekend cell whose previous cell is also weekend
 * @property {boolean} joinsNext  a weekend cell whose next cell is also weekend
 *
 * @typedef {Object} WeekStrip
 * @property {WeekStripCell[]} cells  seven, in work-week order
 * @property {string} description  the weekend in words
 * @property {string|null} note  shown under the strip when no weekend share can be rendered
 */

/** The strip for the current settings, read live. @returns {WeekStrip} */
function weekendStrip(env) {
  const calendar = readCalendarConfiguration(env);
  const { weekStart, weekendDays } = calendar;
  const order = weekOrder(weekStart);
  const sunday = calendar.moment(A_SUNDAY, 'YYYY-MM-DD', true);
  const isWeekend = (index) => index >= 0 && index < 7 && weekendDays.includes(order[index]);

  const cells = order.map((day, index) => {
    const date = sunday.clone().add(day, 'days');
    const weekend = isWeekend(index);
    return {
      day,
      short: date.format('ddd'),
      long: date.format('dddd'),
      weekend,
      joinsPrevious: weekend && isWeekend(index - 1),
      joinsNext: weekend && isWeekend(index + 1),
    };
  });

  const note = hasWeekendShare(weekendDays) ? null : NOTE;
  return { cells, description: describe(order, weekendDays), note };
}

/** The weekend with `day` switched in or out, sorted. */
function toggleWeekendDay(weekendDays, day) {
  const next = weekendDays.includes(day)
    ? weekendDays.filter((value) => value !== day)
    : [...weekendDays, day];
  return next.sort((a, b) => a - b);
}

/**
 * What a key does on the strip's focused cell at `index` (0 … 6): move the
 * focus (arrows by one, stopping at the ends; Home and End to the ends), toggle
 * the cell (Space, Enter), or nothing (null). Arrows are mirrored right to left.
 */
function weekStripKey(index, key, { rtl = false } = {}) {
  const clamp = (value) => Math.min(6, Math.max(0, value));
  const forward = rtl ? -1 : 1;
  switch (key) {
    case 'ArrowRight':
      return { focus: clamp(index + forward) };
    case 'ArrowLeft':
      return { focus: clamp(index - forward) };
    case 'Home':
      return { focus: 0 };
    case 'End':
      return { focus: 6 };
    case ' ':
    case 'Enter':
      return { toggle: true };
    default:
      return null;
  }
}

module.exports = { weekendInWords, weekOrder, weekendStrip, toggleWeekendDay, weekStripKey };
