'use strict';

// Grouped stat lines: `Total - Tracked days - Average` on one primary line.
//
// Driven only through the engine's public operations; expected values are
// hand-computed from the snapshot fixtures. Calendar convention: locale-en,
// Sunday-start weeks (see helpers.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings, mergeSettings } = require('../src/engine.ts');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const NOTES = {
  daily: '99 - Meta/01 - Periodic Notes/Daily/2026-12-14.md',
  weekly: '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md',
  monthly: '99 - Meta/01 - Periodic Notes/Monthly/2026-12.md',
  quarterly: '99 - Meta/01 - Periodic Notes/Quarterly/2026-Q4.md',
  yearly: '99 - Meta/01 - Periodic Notes/Yearly/2026.md',
};

// Week 51 of 2026 runs Sunday 13 December to Saturday 19 December.
const DAYS = {
  '2026-12-13': { 'Draw A Box': 7200000 }, // 2.00 h
  '2026-12-14': { Inbox: 3600000 }, // 1.00 h
};

function snapshot(days = DAYS) {
  return JSON.stringify({
    generatedAt: '2026-12-14T08:00:00+03:00',
    sourceBackup: '2026-12-14_080000.json',
    days,
  });
}

async function render(note, { now, settings, days } = {}) {
  const { env, readFile } = createEnv({
    now,
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings: settings || createDefaultSettings(),
    snapshot: snapshot(days),
    files: { [note]: '' },
  });
  const outcome = await createEngine(env).refreshNote(note);
  return { outcome, content: readFile(note) };
}

function withAverage(period) {
  const settings = createDefaultSettings();
  settings.periods[period].sections.average = true;
  return settings;
}

test('a partial week counts tracked days over the days elapsed so far, on one line with the total', async () => {
  const { content } = await render(NOTES.weekly, { now: '2026-12-14T10:00:00+03:00' });

  assert.equal(
    content,
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 3.00 h** - **Tracked days: 2 / 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 2.00 h | 67% |
| Inbox | 1.00 h | 33% |
<!-- sp-hours:end -->
`,
  );
});

test('a week counts as complete on its last day, so every day is elapsed', async () => {
  const { content } = await render(NOTES.weekly, { now: '2026-12-19T09:00:00+03:00' });
  assert.match(content, /^\*\*Total: 3\.00 h\*\* - \*\*Tracked days: 2 \/ 7\*\*$/m);
});

test('a week read after it ended divides by its full length', async () => {
  const { content } = await render(NOTES.weekly, { now: '2027-02-01T09:00:00+03:00' });
  assert.match(content, /^\*\*Total: 3\.00 h\*\* - \*\*Tracked days: 2 \/ 7\*\*$/m);
});

test('a period that has not started yet has no elapsed days', async () => {
  const { content } = await render(NOTES.weekly, { now: '2026-12-10T09:00:00+03:00' });
  assert.match(content, /^\*\*Total: 3\.00 h\*\* - \*\*Tracked days: 2 \/ 0\*\*$/m);
});

test('average is off by default and never offered on a daily note', async () => {
  const weekly = await render(NOTES.weekly, { now: '2026-12-14T10:00:00+03:00' });
  assert.doesNotMatch(weekly.content, /Average:/);

  const settings = withAverage('daily');
  settings.periods.daily.sections.trackedDays = true;
  const daily = await render(NOTES.daily, { now: '2026-12-14T10:00:00+03:00', settings });
  assert.doesNotMatch(daily.content, /Average:|Tracked days:/);
  assert.match(daily.content, /^\*\*Total: 1\.00 h\*\*$/m);
});

test('average is total hours over tracked days, joined after tracked days, with no outlier cap', async () => {
  // 12.00 h on one day and 0.50 h on another: 12.50 h over 2 tracked days.
  const days = {
    '2026-12-13': { 'Draw A Box': 43200000 },
    '2026-12-14': { Inbox: 1800000 },
  };
  const { content } = await render(NOTES.weekly, {
    now: '2026-12-14T10:00:00+03:00',
    settings: withAverage('weekly'),
    days,
  });
  assert.match(
    content,
    /^\*\*Total: 12\.50 h\*\* - \*\*Tracked days: 2 \/ 2\*\* - \*\*Average: 6\.25 h\*\*$/m,
  );
});

test('average uses the configured decimals', async () => {
  const settings = withAverage('weekly');
  settings.decimals = 1;
  const { content } = await render(NOTES.weekly, { now: '2026-12-14T10:00:00+03:00', settings });
  assert.match(content, /^\*\*Total: 3\.0 h\*\* - \*\*Tracked days: 2 \/ 2\*\* - \*\*Average: 1\.5 h\*\*$/m);
});

test('stats that are switched off drop out of the grouped line without a stray separator', async () => {
  const settings = withAverage('weekly');
  settings.periods.weekly.sections.total = false;
  const { content } = await render(NOTES.weekly, { now: '2026-12-14T10:00:00+03:00', settings });
  assert.match(content, /\n\n\*\*Tracked days: 2 \/ 2\*\* - \*\*Average: 1\.50 h\*\*\n\n\| Project/);
});

test('average opts in strictly: a stored value other than true never enables it', async () => {
  for (const value of ['true', 1, 'yes', null]) {
    const settings = createDefaultSettings();
    settings.periods.weekly.sections.average = value;
    const { content } = await render(NOTES.weekly, { now: '2026-12-14T10:00:00+03:00', settings: mergeSettings(settings) });
    assert.doesNotMatch(content, /Average:/, String(value));
  }
});

test('legacy stored settings keep tracked days on and average off', async () => {
  const legacy = {
    periods: {
      weekly: { enabled: true, sections: { total: true, trackedDays: true, projectTable: true } },
      monthly: { enabled: true, sections: { total: true, trackedDays: false, projectTable: true } },
    },
  };
  const settings = mergeSettings(legacy);
  for (const period of ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']) {
    assert.equal(settings.periods[period].sections.average, false, period);
  }
  assert.equal(settings.periods.weekly.sections.trackedDays, true);
  assert.equal(settings.periods.monthly.sections.trackedDays, false);

  const weekly = await render(NOTES.weekly, { now: '2026-12-14T10:00:00+03:00', settings });
  assert.match(weekly.content, /^\*\*Total: 3\.00 h\*\* - \*\*Tracked days: 2 \/ 2\*\*$/m);
  const monthly = await render(NOTES.monthly, { now: '2026-12-14T10:00:00+03:00', settings });
  assert.match(monthly.content, /^\*\*Total: 3\.00 h\*\*$/m);
});

test('defaults: tracked days on from weekly upwards, average off everywhere', () => {
  const settings = createDefaultSettings();
  for (const period of ['weekly', 'monthly', 'quarterly', 'yearly']) {
    assert.equal(settings.periods[period].sections.trackedDays, true, period);
  }
  for (const period of ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']) {
    assert.equal(settings.periods[period].sections.average, false, period);
  }
});

test('average is offered from weekly upwards, after tracked days', () => {
  const engine = createEngine(createEnv({ calendar: fivePeriodConfig({ withQuarterly: true }) }).env);
  assert.deepEqual(engine.applicableSections('daily'), ['total', 'focusSessions', 'tasksDone', 'tasksCreated', 'projectTable']);
  for (const period of ['weekly', 'monthly', 'quarterly', 'yearly']) {
    assert.deepEqual(engine.applicableSections(period).slice(0, 3), ['total', 'trackedDays', 'average'], period);
  }
});

test('each period shape renders its grouped primary line above the tables', async () => {
  const now = '2026-12-14T10:00:00+03:00';
  const table = `| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 2.00 h | 67% |
| Inbox | 1.00 h | 33% |`;
  const block = (body) => `<!-- sp-hours:start -->\n## Tracked hours\n\n${body}\n<!-- sp-hours:end -->\n`;

  const expected = {
    daily: block(`**Total: 1.00 h**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Inbox | 1.00 h | 100% |`),
    weekly: block(`**Total: 3.00 h** - **Tracked days: 2 / 2** - **Average: 1.50 h**

${table}`),
    // 1–14 December elapsed.
    monthly: block(`**Total: 3.00 h** - **Tracked days: 2 / 14** - **Average: 1.50 h**

${table}

| Week | Hours |
| :--- | ---: |
| Dec 13–19 | 3.00 h |`),
    // 1 October to 14 December: 31 + 30 + 14 = 75 days.
    quarterly: block(`**Total: 3.00 h** - **Tracked days: 2 / 75** - **Average: 1.50 h**

${table}

| Month | Hours |
| :--- | ---: |
| Dec | 3.00 h |`),
    // 1 January to 14 December 2026: 334 + 14 = 348 days.
    yearly: block(`**Total: 3.00 h** - **Tracked days: 2 / 348** - **Average: 1.50 h**

${table}

| Month | Hours |
| :--- | ---: |
| Dec | 3.00 h |`),
  };

  for (const [period, note] of Object.entries(NOTES)) {
    const settings = createDefaultSettings();
    for (const name of Object.keys(settings.periods)) settings.periods[name].sections.average = true;
    const { content } = await render(note, { now, settings });
    assert.equal(content, expected[period], period);
  }
});
