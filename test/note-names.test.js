'use strict';

// Note names (#91, #99). A filename format may give one period several names:
// with weeks starting on Monday, `gggg-MM-[W]ww` calls week 40 of 2026
// `2026-09-W40` on 30 September and `2026-10-W40` on 1 October. The plugin
// writes one of them, taken from the period's first day. Driven only through
// the engine's public operations.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.ts');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const NOW = '2026-10-02T10:00:00+03:00';
const HOUR = 3600000;

/** Tracked hours in one project on each of `days`. */
function snapshotOf(days) {
  return JSON.stringify({
    generatedAt: NOW,
    sourceBackup: 'backup.json',
    days: Object.fromEntries(days.map((day) => [day, { Writing: HOUR }])),
  });
}

/** Only `period` set up, in the folder `Notes`, on 2 October 2026 with weeks starting on Monday. */
function setup(period, format, { days = [], ...options } = {}) {
  const calendar = fivePeriodConfig();
  for (const config of Object.values(calendar)) config.enabled = false;
  calendar[period] = { enabled: true, folder: 'Notes', format };
  const fixture = createEnv({ calendar, weekStart: 1, now: NOW, snapshot: snapshotOf(days), ...options });
  return { ...fixture, engine: createEngine(fixture.env) };
}

/** Days with tracked hours in week 40 of 2026, which starts on Monday 28 September. */
const WEEK_40 = ['2026-09-29', '2026-10-01', '2026-10-02'];

/** A format, the days with hours, and the one note a backfill plans for them. */
const ONE_NOTE = [
  ['weekly', 'gggg-MM-[W]ww', WEEK_40, 'Notes/2026-09-W40.md'],
  ['weekly', 'gggg-MM-DD [W]ww', WEEK_40, 'Notes/2026-09-28 W40.md'],
  ['weekly', 'YYYY/MM/gggg-[W]ww', WEEK_40, 'Notes/2026/09/2026-W40.md'],
  ['weekly', 'gggg-[W]ww', WEEK_40, 'Notes/2026-W40.md'],
  ['weekly', 'YYYY/gggg-[W]ww', ['2025-12-30', '2026-01-02'], 'Notes/2025/2026-W01.md'],
  ['monthly', 'YYYY-MM-DD', ['2026-10-01', '2026-10-02', '2026-10-30'], 'Notes/2026-10-01.md'],
  ['quarterly', 'YYYY/MM/YYYY-[Q]Q', ['2026-10-02', '2026-11-05', '2026-12-31'], 'Notes/2026/10/2026-Q4.md'],
  ['yearly', 'YYYY-MM', ['2026-02-03', '2026-10-02'], 'Notes/2026-01.md'],
];

for (const [period, format, days, path] of ONE_NOTE) {
  test(`${period} ${format} gives one name per period, from its first day`, async () => {
    const now = `${days.at(-1)}T10:00:00+03:00`;
    const { engine, writtenPaths } = setup(period, format, { days, now });

    assert.equal(engine.periodRow(period).line, `Today's note: ${path}`);

    const preview = await engine.notePreview(period, 'soFar');
    assert.equal(preview.path, path);
    assert.equal(`${preview.title}.md`, path.split('/').at(-1));

    const plan = await engine.planBackfill();
    const row = plan.rows.find((entry) => entry.period === period);
    assert.deepEqual(row.notes.map((note) => note.path), [path]);
    assert.equal(plan.totals.create, 1);

    const result = await engine.executeBackfill([period]);
    assert.equal(result.created, 1);
    assert.equal(result.failed, 0);
    assert.deepEqual(writtenPaths(), [path]);

    const refreshed = await engine.refreshToday();
    assert.deepEqual(refreshed.results.map((note) => note.path), [path]);
    assert.equal(refreshed.failed, 0);
  });
}

test('the first day follows the work week', () => {
  const names = [[1, '2026-09-28'], [0, '2026-09-27'], [6, '2026-09-26']];
  for (const [weekStart, day] of names) {
    const { engine } = setup('weekly', 'gggg-MM-DD [W]ww', { weekStart });
    assert.equal(engine.periodRow('weekly').line, `Today's note: Notes/${day} W40.md`);
  }
});

test('the note preview names every view from the first day of its period', async () => {
  const { engine } = setup('weekly', 'YYYY/MM/gggg-MM-DD [W]ww');
  const { example, last, soFar } = await engine.notePreviews('weekly');

  assert.equal(example.path, 'Notes/2025/06/2025-06-16 W25.md');
  assert.equal(example.title, '2025-06-16 W25');
  assert.equal(last.path, 'Notes/2026/09/2026-09-21 W39.md');
  assert.equal(last.title, '2026-09-21 W39');
  assert.equal(soFar.path, 'Notes/2026/09/2026-09-28 W40.md');
  assert.equal(soFar.title, '2026-09-28 W40');
});

/** The first day of the period `Notes/<title>.md` is read as, or null. */
function firstDayOf(format, title, options) {
  const result = setup('weekly', format, options).engine.recognizeNote(`Notes/${title}.md`);
  if (!result.recognized) return null;
  assert.equal(result.period, 'weekly');
  assert.equal(result.key, title.split('/').at(-1));
  assert.equal(result.days.length, 7);
  return result.startDate;
}

test('a weekly title with a month or day is read by its week number', () => {
  const cases = [
    ['gggg-MM-[W]ww', '2026-09-W40', '2026-09-28'],
    ['gggg-MM-[W]ww', '2026-10-W40', '2026-09-28'],
    ['gggg-MM-[W]ww', '2026-11-W40', '2026-09-28'],
    ['gggg-MM-[W]ww', '2026-10-W60', null],
    ['gggg-MM-[W]ww', '2026-10-W53', null], // 2026 has 52 weeks
    ['gggg-MM-[W]ww', '2026-10-W00', null],
    ['gggg-MM-[W]ww', '2026-13-W40', null],
    ['gggg-MM-[W]ww', '2026-9-W40', null],
    ['gggg-MM-[W]ww', '2026-10-W40 plan', null],
    ['gggg-MM-[W]ww', '2026-W40', null],
    ['gggg-MM-DD [W]ww', '2026-10-02 W40', '2026-09-28'],
    ['gggg-MM-DD [W]ww', '2026-02-31 W40', null],
    ['gggg-MM-DD [W]ww', '2028-02-29 W10', '2028-02-28'], // a leap day, read in a year without one
    ['gggg-DD-[W]ww', '2026-31-W05', '2026-01-26'],
    ['gggg-MM-DD ddd [W]ww', '2026-10-02 Fri W40', '2026-09-28'],
    ['[W]ww, D MMMM gggg', 'W40, 2 October 2026', '2026-09-28'],
    ['YYYY/MM/gggg-MM-[W]ww', '2026/10/2026-10-W40', '2026-09-28'],
  ];
  for (const [format, title, day] of cases) {
    assert.equal(firstDayOf(format, title), day, `${title} with ${format}`);
  }
});

test('the week number decides with another week start too', () => {
  for (const [weekStart, day] of [[0, '2026-09-27'], [6, '2026-09-26']]) {
    for (const title of ['2026-09-W40', '2026-10-W40', '2026-11-W40']) {
      assert.equal(firstDayOf('gggg-MM-[W]ww', title, { weekStart }), day, title);
    }
    assert.equal(firstDayOf('gggg-MM-[W]ww', '2026-10-W60', { weekStart }), null);
  }
});

test("the week number decides in the display language's digits", () => {
  const titles = {
    ar: ['٢٠٢٦-٠٩-W٤٠', '٢٠٢٦-١٠-W٤٠', '٢٠٢٦-١١-W٤٠', '٢٠٢٦-١٠-W٦٠'],
    fa: ['۲۰۲۶-۰۹-W۴۰', '۲۰۲۶-۱۰-W۴۰', '۲۰۲۶-۱۱-W۴۰', '۲۰۲۶-۱۰-W۶۰'],
    hi: ['२०२६-०९-W४०', '२०२६-१०-W४०', '२०२६-११-W४०', '२०२६-१०-W६०'],
  };
  for (const [language, [first, ...others]] of Object.entries(titles)) {
    const { engine } = setup('weekly', 'gggg-MM-[W]ww', { language });
    assert.equal(engine.periodRow('weekly').line, `Today's note: Notes/${first}.md`);
    const days = [first, ...others].map((title) => firstDayOf('gggg-MM-[W]ww', title, { language }));
    assert.deepEqual(days, ['2026-09-28', '2026-09-28', '2026-09-28', null], language);
  }
});

test('"refresh all" fills in every recognised name of a week with that week\'s hours', async () => {
  const names = ['2026-09-W40', '2026-10-W40', '2026-11-W40'];
  const files = Object.fromEntries([...names, '2026-10-W60'].map((name) => [`Notes/${name}.md`, 'Text.\n']));
  const { engine, readFile } = setup('weekly', 'gggg-MM-[W]ww', { days: [...WEEK_40, '2026-10-05'], files });

  const outcome = await engine.refreshAll();

  assert.equal(outcome.refreshed, 3);
  assert.equal(outcome.failed, 0);
  for (const name of names) assert.match(readFile(`Notes/${name}.md`), /\*\*Total: 3\.00 h\*\*/, name);
  assert.equal(readFile('Notes/2026-10-W60.md'), 'Text.\n');
});
