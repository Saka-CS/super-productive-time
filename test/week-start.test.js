'use strict';

// The plugin's own week convention (#56, ADR-0009).
//
// The first day of the week is a setting (Monday by default) and week 1 of a
// year is the week containing 1 January. The engine keeps a private date
// configuration built from that setting and `language()`; it never reads or
// changes the shared moment locale. Driven only through the engine's public
// operations; expected days are hand-computed from the calendar.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');
const moment = require('moment');

const { createEngine, createDefaultSettings } = require('../src/engine.js');
const { createEnv, weeklyOnlyConfig, WEEKLY_FOLDER } = require('./helpers.js');

const weeklyNote = (key) => `${WEEKLY_FOLDER}/${key}.md`;

function engineFor({ weekStart, format, settings } = {}) {
  const { env } = createEnv({
    calendar: weeklyOnlyConfig(format ? { format } : {}),
    settings,
    weekStart,
  });
  return createEngine(env);
}

function span(recognition) {
  assert.equal(recognition.recognized, true, JSON.stringify(recognition));
  return [recognition.startDate, recognition.endDate];
}

test('a fresh install starts the week on Monday', () => {
  assert.equal(createDefaultSettings().weekStart, 1);
  // Week 51 of 2026 under Monday-start weeks: Mon 14 – Sun 20 December.
  const engine = engineFor({ weekStart: null });
  assert.deepEqual(span(engine.recognizeNote(weeklyNote('2026-W51'))), ['2026-12-14', '2026-12-20']);
});

test('a Sunday week start moves the same weekly note to Sun 13 – Sat 19 December', () => {
  const engine = engineFor({ weekStart: 0 });
  assert.deepEqual(span(engine.recognizeNote(weeklyNote('2026-W51'))), ['2026-12-13', '2026-12-19']);
});

test('week 1 is the week containing 1 January for every week start, even when 1 January is a Saturday', () => {
  // 1 January 2022 is a Saturday: week 1 always reaches back to the latest
  // week-start day on or before it.
  const expectedStart = {
    0: '2021-12-26',
    1: '2021-12-27',
    2: '2021-12-28',
    3: '2021-12-29',
    4: '2021-12-30',
    5: '2021-12-31',
    6: '2022-01-01',
  };
  for (const [weekStart, start] of Object.entries(expectedStart)) {
    const recognition = engineFor({ weekStart: Number(weekStart) }).recognizeNote(weeklyNote('2022-W01'));
    assert.equal(recognition.startDate, start, `week start ${weekStart}`);
    assert.equal(recognition.days.length, 7, `week start ${weekStart}`);
    assert.ok(recognition.days.includes('2022-01-01'), `week start ${weekStart}`);
  }
});

test('the weekly note for today follows the week start', async () => {
  // Sunday 20 December 2026: the last day of Monday-start W51, the first of Sunday-start W52.
  for (const [weekStart, key] of [[1, '2026-W51'], [0, '2026-W52']]) {
    const { env, writtenPaths } = createEnv({
      calendar: weeklyOnlyConfig(),
      weekStart,
      now: '2026-12-20T10:00:00+03:00',
      snapshot: JSON.stringify({
        generatedAt: '2026-12-20T08:00:00+03:00',
        sourceBackup: 'b.json',
        days: { '2026-12-20': { Inbox: 3600000 } },
      }),
      files: { [weeklyNote('2026-W51')]: '', [weeklyNote('2026-W52')]: '' },
    });
    await createEngine(env).refreshToday();
    assert.deepEqual(writtenPaths(), [weeklyNote(key)], `week start ${weekStart}`);
  }
});

test('changing the shared moment locale, as another plugin would, changes no period key or span', async () => {
  const before = moment.locale();
  const engine = engineFor({ weekStart: 0 });
  const untouched = engine.recognizeNote(weeklyNote('2026-W51'));
  try {
    moment.updateLocale('en', { week: { dow: 1, doy: 4 } });
    moment.locale('fr');
    const shifted = engine.recognizeNote(weeklyNote('2026-W51'));
    assert.deepEqual(shifted, untouched);
    assert.deepEqual(span(shifted), ['2026-12-13', '2026-12-19']);
    // The engine leaves the shared locale as it found it.
    assert.equal(moment.locale(), 'fr');
  } finally {
    moment.locale('en');
    moment.updateLocale('en', null);
    moment.locale(before);
  }
});

test('the engine never changes the shared moment locale or its week convention', async () => {
  const before = { name: moment.locale(), dow: moment.localeData().firstDayOfWeek(), doy: moment.localeData().firstDayOfYear() };
  for (const weekStart of [0, 3, 6]) {
    const { env } = createEnv({ calendar: weeklyOnlyConfig(), weekStart, language: 'ar' });
    const engine = createEngine(env);
    engine.recognizeNote(weeklyNote('٢٠٢٦-W٥١'));
    engine.periodStatus();
  }
  assert.deepEqual(
    { name: moment.locale(), dow: moment.localeData().firstDayOfWeek(), doy: moment.localeData().firstDayOfYear() },
    before,
  );
});

test('a weekly format with an ISO week token is not set up, with a hint to use gggg/ww', () => {
  for (const format of ['GGGG-[W]WW', 'YYYY-[W]W', 'gggg-[W]ww-E', 'gggg-[W]WW']) {
    const engine = engineFor({ format });
    const weekly = engine.periodStatus().find((row) => row.period === 'weekly');
    assert.equal(weekly.configured, false, format);
    assert.equal(weekly.reason, 'iso-weekly-format', format);
    assert.match(weekly.reasonText, /ISO week/, format);
    assert.match(weekly.reasonText, /gggg/, format);
    assert.match(weekly.reasonText, /ww/, format);
    assert.equal(engine.recognizeNote(weeklyNote('2026-W51')).recognized, false, format);
  }
});

test('escaped letters and the plugin week tokens do not count as ISO tokens', () => {
  for (const format of ['gggg-[W]ww', 'gggg-[WEEK]ww', '[GW]gggg-ww']) {
    const weekly = engineFor({ format }).periodStatus().find((row) => row.period === 'weekly');
    assert.equal(weekly.configured, true, format);
  }
});
