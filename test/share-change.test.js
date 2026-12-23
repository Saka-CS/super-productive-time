'use strict';

// Share change: each project's share of the period total against its share of
// the previous period, over the matching windows `change` uses, as a Δ share
// column in the project table.
//
// Driven only through the engine's public operations with two-period
// fixtures; expected values are hand-computed. Calendar convention: locale-en,
// Sunday-start weeks (see helpers.js). The host timezone is pinned to match
// the clocks' offset, so local days never drift.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const FOLDER = '99 - Meta/01 - Periodic Notes';
const note = {
  weekly: (key) => `${FOLDER}/Weekly/${key}.md`,
  monthly: (key) => `${FOLDER}/Monthly/${key}.md`,
  quarterly: (key) => `${FOLDER}/Quarterly/${key}.md`,
  yearly: (key) => `${FOLDER}/Yearly/${key}.md`,
};

const HOUR = 3600000;

/** A day map from `{ day: { project: hours } }`, hours converted to ms. */
function hours(spec) {
  const days = {};
  for (const [day, projects] of Object.entries(spec)) {
    days[day] = {};
    for (const [title, h] of Object.entries(projects)) days[day][title] = Math.round(h * HOUR);
  }
  return days;
}

function snapshotJson(days, activity) {
  const doc = {
    generatedAt: '2026-12-14T08:00:00+03:00',
    sourceBackup: '2026-12-14_080000.json',
    days,
  };
  if (activity) doc.activity = activity;
  return JSON.stringify(doc);
}

function withShareChange(period, extra = {}, display = {}) {
  const settings = createDefaultSettings();
  Object.assign(settings, display);
  Object.assign(settings.periods[period].sections, { shareChange: true, ...extra });
  return settings;
}

async function render(path, { now, settings, days, activity }) {
  const { env, readFile } = createEnv({
    now,
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings,
    snapshot: snapshotJson(days, activity),
    files: { [path]: '' },
  });
  const outcome = await createEngine(env).refreshNote(path);
  return { outcome, content: readFile(path) };
}

/** The table lines of a rendered block (lines starting with `|`). */
function tableLines(content) {
  return content.split('\n').filter((line) => line.startsWith('|'));
}

test('a completed week gains a Δ share column against the full previous week', async () => {
  // W50 (Sun 6 to Sat 12 December): Draw A Box 3 h, Inbox 1 h -> 75% / 25%.
  // W51 (Sun 13 to Sat 19 December): Writing 4 h, Draw A Box 2 h, Inbox 2 h
  // -> 50% / 25% / 25%.
  const days = hours({
    '2026-12-07': { 'Draw A Box': 3 },
    '2026-12-12': { Inbox: 1 },
    '2026-12-13': { Writing: 4 },
    '2026-12-16': { 'Draw A Box': 2 },
    '2026-12-19': { Inbox: 2 },
  });

  const { content } = await render(note.weekly('2026-W51'), {
    now: '2026-12-20T09:00:00+03:00',
    settings: withShareChange('weekly'),
    days,
  });

  assert.equal(
    content,
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 8.00 h** - **Tracked days: 3 / 7**

| Project | Hours | Share | Δ share |
| :--- | ---: | ---: | ---: |
| Writing | 4.00 h | 50% | new |
| Draw A Box | 2.00 h | 25% | −50 pp |
| Inbox | 2.00 h | 25% | ±0 pp |
<!-- sp-hours:end -->
`,
  );
});

test('a partial month capped by a short February subtracts February 1–28 from the displayed month-to-date shares, and a dropped project gets no row', async () => {
  // Today is 30 March 2026 (31-day month, partial). February 2026 has 28 days,
  // so K = 28 and the previous matching window is February 1 to 28.
  // February: Draw A Box 1 h, Inbox 1 h, Writing 2 h -> 25% / 25% / 50%.
  // Displayed March to date: Inbox 1 h + 4 h on the 29th, Draw A Box 3 h
  // -> 63% / 38%. Each share change is the displayed share minus February's:
  // Inbox 63 - 25 = +38 pp, Draw A Box 38 - 25 = +13 pp.
  const days = hours({
    '2026-02-01': { 'Draw A Box': 1 },
    '2026-02-15': { Writing: 2 },
    '2026-02-28': { Inbox: 1 },
    '2026-03-01': { 'Draw A Box': 3 },
    '2026-03-28': { Inbox: 1 },
    '2026-03-29': { Inbox: 4 },
  });

  const { content } = await render(note.monthly('2026-03'), {
    now: '2026-03-30T09:00:00+03:00',
    settings: withShareChange('monthly', { weekTable: false }),
    days,
  });

  assert.deepEqual(tableLines(content), [
    '| Project | Hours | Share | Δ share |',
    '| :--- | ---: | ---: | ---: |',
    '| Inbox | 5.00 h | 63% | +38 pp |',
    '| Draw A Box | 3.00 h | 38% | +13 pp |',
  ]);
});

test('a partial week compares the same weekday span of the previous week', async () => {
  // Today is Tuesday 15 December: K = 3, Sun 13 to Tue 15 vs Sun 6 to Tue 8.
  // Previous window: Draw A Box 1 h -> 100%. Inbox's 5 h on Thu 10 is outside it.
  // Current window: Draw A Box 1 h, Inbox 1 h -> 50% / 50%.
  const days = hours({
    '2026-12-06': { 'Draw A Box': 1 },
    '2026-12-10': { Inbox: 5 },
    '2026-12-14': { 'Draw A Box': 1, Inbox: 1 },
  });

  const { content } = await render(note.weekly('2026-W51'), {
    now: '2026-12-15T09:00:00+03:00',
    settings: withShareChange('weekly'),
    days,
  });

  assert.deepEqual(tableLines(content), [
    '| Project | Hours | Share | Δ share |',
    '| :--- | ---: | ---: | ---: |',
    '| Draw A Box | 1.00 h | 50% | −50 pp |',
    '| Inbox | 1.00 h | 50% | new |',
  ]);
});

test('a completed quarter compares with the full previous quarter', async () => {
  // Q3 2026: Draw A Box 1 h (1 Jul), Inbox 3 h (30 Sep) -> 25% / 75%.
  // Q4 2026: Draw A Box 1 h (1 Oct), Inbox 1 h (31 Dec) -> 50% / 50%.
  const days = hours({
    '2026-07-01': { 'Draw A Box': 1 },
    '2026-09-30': { Inbox: 3 },
    '2026-10-01': { 'Draw A Box': 1 },
    '2026-12-31': { Inbox: 1 },
  });

  const { content } = await render(note.quarterly('2026-Q4'), {
    now: '2027-01-02T09:00:00+03:00',
    settings: withShareChange('quarterly', { monthTable: false }),
    days,
  });

  assert.deepEqual(tableLines(content), [
    '| Project | Hours | Share | Δ share |',
    '| :--- | ---: | ---: | ---: |',
    '| Draw A Box | 1.00 h | 50% | +25 pp |',
    '| Inbox | 1.00 h | 50% | −25 pp |',
  ]);
});

test('a completed year compares with the full previous year, as the difference of the displayed shares', async () => {
  // 2024: Draw A Box 2 h, Inbox 1 h -> 67% / 33%.
  // 2025: Draw A Box 1 h, Inbox 2 h -> 33% / 67%.
  // Displayed difference: 33 - 67 = -34 pp (not the unrounded -33.3).
  const days = hours({
    '2024-01-01': { 'Draw A Box': 2 },
    '2024-12-31': { Inbox: 1 },
    '2025-01-01': { 'Draw A Box': 1 },
    '2025-12-31': { Inbox: 2 },
  });

  const { content } = await render(note.yearly('2025'), {
    now: '2026-01-05T09:00:00+03:00',
    settings: withShareChange('yearly', { monthTable: false }),
    days,
  });

  assert.deepEqual(tableLines(content), [
    '| Project | Hours | Share | Δ share |',
    '| :--- | ---: | ---: | ---: |',
    '| Inbox | 2.00 h | 67% | +34 pp |',
    '| Draw A Box | 1.00 h | 33% | −34 pp |',
  ]);
});

test('a partial year compares its first K days with the previous year\'s first K days', async () => {
  // Today is 1 March 2026: K = 60, 1 Jan to 1 Mar in both years.
  // 2025 window: Draw A Box 1 h -> 100%. Inbox's 9 h in June 2025 is outside it.
  // 2026 window: Draw A Box 1 h, Inbox 1 h -> 50% / 50%.
  const days = hours({
    '2025-01-10': { 'Draw A Box': 1 },
    '2025-06-01': { Inbox: 9 },
    '2026-01-05': { 'Draw A Box': 1 },
    '2026-02-20': { Inbox: 1 },
  });

  const { content } = await render(note.yearly('2026'), {
    now: '2026-03-01T09:00:00+03:00',
    settings: withShareChange('yearly', { monthTable: false }),
    days,
  });

  assert.deepEqual(tableLines(content), [
    '| Project | Hours | Share | Δ share |',
    '| :--- | ---: | ---: | ---: |',
    '| Draw A Box | 1.00 h | 50% | −50 pp |',
    '| Inbox | 1.00 h | 50% | new |',
  ]);
});

// Two complete weeks, both with hours: the column would show if allowed.
const TWO_WEEKS = hours({
  '2026-12-07': { 'Draw A Box': 1 },
  '2026-12-14': { 'Draw A Box': 1, Inbox: 1 },
});
const AFTER_W51 = '2026-12-20T09:00:00+03:00';

test('share change is off by default', async () => {
  const { content } = await render(note.weekly('2026-W51'), {
    now: AFTER_W51,
    settings: createDefaultSettings(),
    days: TWO_WEEKS,
  });
  assert.equal(tableLines(content)[0], '| Project | Hours | Share |');
});

test('with share hidden, the Δ share column is left out', async () => {
  const { content } = await render(note.weekly('2026-W51'), {
    now: AFTER_W51,
    settings: withShareChange('weekly', {}, { showShare: false }),
    days: TWO_WEEKS,
  });
  assert.deepEqual(tableLines(content), [
    '| Project | Hours |',
    '| :--- | ---: |',
    '| Draw A Box | 1.00 h |',
    '| Inbox | 1.00 h |',
  ]);
});

test('an empty previous window leaves the column out', async () => {
  const days = hours({ '2026-12-14': { 'Draw A Box': 1 } });
  const { content } = await render(note.weekly('2026-W51'), {
    now: AFTER_W51,
    settings: withShareChange('weekly'),
    days,
  });
  assert.equal(tableLines(content)[0], '| Project | Hours | Share |');
});

test('hours only after the capped matching window still get a share change against the previous window', async () => {
  // 30 March: the previous matching window is 1-28 February (Draw A Box 1 h
  // -> 100%). March's only hours fall on the 29th, so the displayed share is
  // Draw A Box 100%: 100 - 100 = ±0 pp.
  const days = hours({
    '2026-02-10': { 'Draw A Box': 1 },
    '2026-03-29': { 'Draw A Box': 2 },
  });
  const { content } = await render(note.monthly('2026-03'), {
    now: '2026-03-30T09:00:00+03:00',
    settings: withShareChange('monthly', { weekTable: false }),
    days,
  });
  assert.deepEqual(tableLines(content), [
    '| Project | Hours | Share | Δ share |',
    '| :--- | ---: | ---: | ---: |',
    '| Draw A Box | 2.00 h | 100% | ±0 pp |',
  ]);
});

test('a period with no elapsed days leaves the column out', async () => {
  // W52 starts on Sunday 20 December; today is Saturday 19 December.
  const days = hours({
    '2026-12-14': { 'Draw A Box': 1 },
    '2026-12-21': { 'Draw A Box': 1 },
  });
  const { content } = await render(note.weekly('2026-W52'), {
    now: '2026-12-19T09:00:00+03:00',
    settings: withShareChange('weekly'),
    days,
  });
  assert.equal(tableLines(content)[0], '| Project | Hours | Share |');
});

test('a zero-hour period rendered for its activity shows no project table and no Δ share', async () => {
  const days = hours({ '2026-12-07': { 'Draw A Box': 1 } });
  const activity = { '2026-12-14': { focusSessions: 0, tasksDone: 3 } };
  const { content } = await render(note.weekly('2026-W51'), {
    now: AFTER_W51,
    settings: withShareChange('weekly', { tasksDone: true }),
    days,
    activity,
  });
  assert.match(content, /Tasks done: 3/);
  assert.deepEqual(tableLines(content), []);
});
