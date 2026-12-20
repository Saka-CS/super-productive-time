'use strict';

// The week strip: the settings tab's weekend picker (#49, #54).
//
// What the strip shows comes from the engine's `weekendStrip()`, read live from
// the settings: seven cells in work-week order, weekend cells marked and joined
// to weekend neighbours, a description naming the days in words, and an inline
// note when the weekend is empty or all seven days. Toggling and keyboard moves
// are the pure helpers the settings tab calls. Expected values are written out
// by hand.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createEngine,
  createDefaultSettings,
  toggleWeekendDay,
  weekStripKey,
} = require('../src/engine.js');
const { createEnv } = require('./helpers.js');

function stripFor({ weekStart = 1, weekendDays, language = 'en' } = {}) {
  const settings = createDefaultSettings();
  settings.weekStart = weekStart;
  if (weekendDays !== undefined) settings.weekendDays = weekendDays;
  const { env } = createEnv({ settings, weekStart: null, language });
  return { strip: createEngine(env).weekendStrip(), settings, env };
}

const compact = (cells) =>
  cells.map((cell) => {
    let shape = cell.weekend ? 'W' : '.';
    if (cell.joinsPrevious) shape = `<${shape}`;
    if (cell.joinsNext) shape = `${shape}>`;
    return `${cell.short}${shape}`;
  });

test('a fresh install shows Monday first, with Saturday and Sunday as one block at the end', () => {
  const { strip } = stripFor();

  assert.deepEqual(compact(strip.cells), ['Mon.', 'Tue.', 'Wed.', 'Thu.', 'Fri.', 'SatW>', 'Sun<W']);
  assert.deepEqual(
    strip.cells.map((cell) => cell.long),
    ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  );
  assert.deepEqual(strip.cells.map((cell) => cell.day), [1, 2, 3, 4, 5, 6, 0]);
  assert.equal(strip.description, 'Saturday and Sunday. Used for the weekend share.');
  assert.equal(strip.note, null);
});

test('with Sunday first the same weekend splits into the two ends', () => {
  const { strip } = stripFor({ weekStart: 0 });

  assert.deepEqual(compact(strip.cells), ['SunW', 'Mon.', 'Tue.', 'Wed.', 'Thu.', 'Fri.', 'SatW']);
  assert.equal(strip.description, 'Sunday and Saturday. Used for the weekend share.');
});

test('the strip follows every week start', () => {
  assert.deepEqual(
    stripFor({ weekStart: 6 }).strip.cells.map((cell) => cell.day),
    [6, 0, 1, 2, 3, 4, 5],
  );
  assert.deepEqual(
    stripFor({ weekStart: 3 }).strip.cells.map((cell) => cell.day),
    [3, 4, 5, 6, 0, 1, 2],
  );
});

test('three neighbouring weekend days form one block and the description lists them', () => {
  const { strip } = stripFor({ weekendDays: [4, 5, 6] });

  assert.deepEqual(compact(strip.cells), ['Mon.', 'Tue.', 'Wed.', 'ThuW>', 'Fri<W>', 'Sat<W', 'Sun.']);
  assert.equal(strip.description, 'Thursday, Friday and Saturday. Used for the weekend share.');
});

test('a single weekend day stands alone', () => {
  const { strip } = stripFor({ weekendDays: [5] });

  assert.deepEqual(compact(strip.cells), ['Mon.', 'Tue.', 'Wed.', 'Thu.', 'FriW', 'Sat.', 'Sun.']);
  assert.equal(strip.description, 'Friday. Used for the weekend share.');
  assert.equal(strip.note, null);
});

test('an empty weekend and all seven days are allowed, with an inline note', () => {
  const NOTE = 'Notes show no weekend share while the weekend is empty or has all seven days.';

  const empty = stripFor({ weekendDays: [] }).strip;
  assert.deepEqual(compact(empty.cells), ['Mon.', 'Tue.', 'Wed.', 'Thu.', 'Fri.', 'Sat.', 'Sun.']);
  assert.equal(empty.description, 'No weekend days. Used for the weekend share.');
  assert.equal(empty.note, NOTE);

  const all = stripFor({ weekendDays: [0, 1, 2, 3, 4, 5, 6] }).strip;
  assert.deepEqual(compact(all.cells), ['MonW>', 'Tue<W>', 'Wed<W>', 'Thu<W>', 'Fri<W>', 'Sat<W>', 'Sun<W']);
  assert.equal(all.description, 'Every day. Used for the weekend share.');
  assert.equal(all.note, NOTE);
});

test('the strip reads the settings live', () => {
  const { settings, env } = stripFor();
  const engine = createEngine(env);

  settings.weekendDays = [5, 6];
  settings.weekStart = 0;

  assert.deepEqual(compact(engine.weekendStrip().cells), ['Sun.', 'Mon.', 'Tue.', 'Wed.', 'Thu.', 'FriW>', 'Sat<W']);
});

test('day names follow Obsidian\'s display language; the description stays English', () => {
  const { strip } = stripFor({ language: 'fr' });

  assert.deepEqual(
    strip.cells.map((cell) => cell.short),
    ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'],
  );
  assert.deepEqual(
    strip.cells.map((cell) => cell.long),
    ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'],
  );
  assert.equal(strip.description, 'Saturday and Sunday. Used for the weekend share.');
});

test('toggling a day adds or removes it and keeps the weekend sorted', () => {
  assert.deepEqual(toggleWeekendDay([0, 6], 5), [0, 5, 6]);
  assert.deepEqual(toggleWeekendDay([0, 5, 6], 0), [5, 6]);
  assert.deepEqual(toggleWeekendDay([6], 6), []);
  assert.deepEqual(toggleWeekendDay([], 3), [3]);
});

test('arrow keys move by one and stop at the ends, Home and End jump, Space and Enter toggle', () => {
  assert.deepEqual(weekStripKey(2, 'ArrowRight'), { focus: 3 });
  assert.deepEqual(weekStripKey(2, 'ArrowLeft'), { focus: 1 });
  assert.deepEqual(weekStripKey(6, 'ArrowRight'), { focus: 6 });
  assert.deepEqual(weekStripKey(0, 'ArrowLeft'), { focus: 0 });
  assert.deepEqual(weekStripKey(4, 'Home'), { focus: 0 });
  assert.deepEqual(weekStripKey(1, 'End'), { focus: 6 });
  assert.deepEqual(weekStripKey(3, ' '), { toggle: true });
  assert.deepEqual(weekStripKey(3, 'Enter'), { toggle: true });
  assert.equal(weekStripKey(3, 'Tab'), null);
  assert.equal(weekStripKey(3, 'a'), null);
});

test('in a right-to-left layout the arrow keys are mirrored', () => {
  assert.deepEqual(weekStripKey(2, 'ArrowRight', { rtl: true }), { focus: 1 });
  assert.deepEqual(weekStripKey(2, 'ArrowLeft', { rtl: true }), { focus: 3 });
  assert.deepEqual(weekStripKey(4, 'Home', { rtl: true }), { focus: 0 });
  assert.deepEqual(weekStripKey(1, 'End', { rtl: true }), { focus: 6 });
});
