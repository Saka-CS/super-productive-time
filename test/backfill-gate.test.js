'use strict';

// Backfill's renderable-activity gate: a day is eligible for a period when it
// has tracked hours, or when that period's focus-sessions or tasks-done
// section is enabled and the day has a positive count. Only eligible days
// become plan rows and notes. Driven only through the engine's public
// operations.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const ROOT = '99 - Meta/01 - Periodic Notes';
const NOW = '2026-12-14T10:00:00+03:00';
const HOUR = 60 * 60 * 1000;

function storedSnapshot({ days = {}, activity } = {}) {
  const value = {
    generatedAt: '2026-12-14T09:00:00+03:00',
    sourceBackup: '2026-12-14_085500.json',
    days,
  };
  if (activity !== undefined) value.activity = activity;
  return JSON.stringify(value);
}

/** Settings showing only the named activity sections, whatever the defaults are. */
function withOnlySections(sectionsByPeriod) {
  const settings = createDefaultSettings();
  for (const period of Object.values(settings.periods)) {
    Object.assign(period.sections, { focusSessions: false, tasksDone: false, tasksCreated: false });
  }
  for (const [period, names] of Object.entries(sectionsByPeriod)) {
    for (const name of names) settings.periods[period].sections[name] = true;
  }
  return settings;
}

function env({ settings = createDefaultSettings(), files = {}, snapshot = null } = {}) {
  return createEnv({
    now: NOW,
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings,
    snapshot,
    files,
  });
}

function keysByPeriod(plan) {
  return Object.fromEntries(
    plan.rows.map((row) => [row.period, row.notes.map((note) => note.name)]),
  );
}

test('with default settings a tasks-done day is planned for every period, a focus-only or created-only day for none', async () => {
  const { env: e } = env({
    snapshot: storedSnapshot({
      activity: {
        '2026-03-10': { focusSessions: 3, tasksDone: 0, tasksCreated: 0 },
        '2026-05-10': { focusSessions: 0, tasksDone: 0, tasksCreated: 4 },
        '2026-07-03': { focusSessions: 0, tasksDone: 2, tasksCreated: 1 },
      },
    }),
  });

  const plan = await createEngine(e).planBackfill();

  assert.deepEqual(keysByPeriod(plan), {
    daily: ['2026-07-03'],
    weekly: ['2026-W27'],
    monthly: ['2026-07'],
    quarterly: ['2026-Q3'],
    yearly: ['2026'],
  });
  assert.equal(plan.trackedDays, 0);
});

test('a focus-only day is planned only for the period whose focus section is enabled', async () => {
  const { env: e, writes } = env({
    settings: withOnlySections({ weekly: ['focusSessions'] }),
    snapshot: storedSnapshot({
      activity: { '2026-12-14': { focusSessions: 2, tasksDone: 0 } },
    }),
  });

  const plan = await createEngine(e).planBackfill();

  assert.deepEqual(keysByPeriod(plan), { weekly: ['2026-W51'] });
  assert.equal(plan.notice, null);
  assert.equal(plan.trackedDays, 0);
  assert.deepEqual(plan.totals, { create: 1, modify: 0, skip: 0 });
  assert.equal(plan.summary, 'Creates 1 note, modifies 0 notes');
  assert.deepEqual(writes, []);
});

test('a completion-only day is planned only where the tasks-done section is enabled', async () => {
  const { env: e } = env({
    settings: withOnlySections({ monthly: ['tasksDone'], weekly: ['focusSessions'] }),
    snapshot: storedSnapshot({
      activity: { '2026-07-03': { focusSessions: 0, tasksDone: 4 } },
    }),
  });

  const plan = await createEngine(e).planBackfill();

  // Weekly shows focus only, and this day has none.
  assert.deepEqual(keysByPeriod(plan), { monthly: ['2026-07'] });
});

test('each period gates on its own switches, while tracked-hour days qualify everywhere', async () => {
  const { env: e } = env({
    settings: withOnlySections({
      weekly: ['focusSessions'],
      monthly: ['tasksDone'],
      yearly: ['focusSessions', 'tasksDone'],
    }),
    snapshot: storedSnapshot({
      days: { '2026-12-14': { 'Draw A Box': 2 * HOUR } },
      activity: {
        '2026-07-03': { focusSessions: 2, tasksDone: 0 },
        '2026-08-20': { focusSessions: 0, tasksDone: 1 },
      },
    }),
  });

  const plan = await createEngine(e).planBackfill();

  assert.deepEqual(keysByPeriod(plan), {
    daily: ['2026-12-14'],
    weekly: ['2026-W27', '2026-W51'],
    monthly: ['2026-08', '2026-12'],
    quarterly: ['2026-Q4'],
    yearly: ['2026'],
  });
  // Tracked days still count only days with tracked hours.
  assert.equal(plan.trackedDays, 1);
  assert.deepEqual(plan.totals, { create: 7, modify: 0, skip: 0 });
  assert.equal(plan.summary, 'Creates 7 notes, modifies 0 notes');
});

test('with both detail sections off, backfill stays hours-only', async () => {
  const { env: e } = env({
    settings: withOnlySections({}),
    snapshot: storedSnapshot({
      days: { '2026-12-14': { 'Draw A Box': 2 * HOUR } },
      activity: {
        '2026-07-03': { focusSessions: 5, tasksDone: 3 },
      },
    }),
  });

  const plan = await createEngine(e).planBackfill();

  assert.deepEqual(keysByPeriod(plan), {
    daily: ['2026-12-14'],
    weekly: ['2026-W51'],
    monthly: ['2026-12'],
    quarterly: ['2026-Q4'],
    yearly: ['2026'],
  });
});

test('activity with every detail section off is nothing to backfill', async () => {
  const { env: e, writes } = env({
    settings: withOnlySections({}),
    snapshot: storedSnapshot({
      activity: { '2026-12-14': { focusSessions: 5, tasksDone: 3 } },
    }),
  });

  const plan = await createEngine(e).planBackfill();

  assert.deepEqual(plan.rows, []);
  assert.deepEqual(plan.totals, { create: 0, modify: 0, skip: 0 });
  assert.equal(plan.summary, 'Creates 0 notes, modifies 0 notes');
  assert.equal(plan.trackedDays, 0);
  assert.equal(
    plan.notice,
    'Super Productive Time: there are no tracked hours or enabled activity to backfill. ' +
      'Track time in Super Productivity, or turn on Focus or Tasks done for a period ' +
        'that has them, then try again.',
  );
  assert.deepEqual(writes, []);
});

test('activity-only keys keep the existing modify and skip decisions', async () => {
  const weekly = `${ROOT}/Weekly/2026-W51.md`;
  const monthly = `${ROOT}/Monthly/2026-12.md`;
  const complete = '<!-- sp-hours:start -->\n## Tracked hours\n\nold\n<!-- sp-hours:end -->\n';
  const malformed = '<!-- sp-hours:start -->\nno end marker\n';
  const { env: e, writes } = env({
    settings: withOnlySections({ weekly: ['focusSessions'], monthly: ['focusSessions'] }),
    snapshot: storedSnapshot({
      activity: { '2026-12-14': { focusSessions: 2, tasksDone: 0 } },
    }),
    files: {
      [weekly]: complete,
      [monthly]: malformed,
    },
  });

  const plan = await createEngine(e).planBackfill();

  const notes = Object.fromEntries(
    plan.rows.flatMap((row) => row.notes.map((note) => [note.name, note.state])),
  );
  assert.deepEqual(notes, { '2026-W51': 'skip', '2026-12': 'skip' });
  assert.deepEqual(plan.totals, { create: 0, modify: 0, skip: 2 });
  assert.deepEqual(writes, []);
});

test('execution writes only eligible keys, rendering the activity they were planned for', async () => {
  const daily = `${ROOT}/Daily/2026-12-14.md`;
  const weekly = `${ROOT}/Weekly/2026-W51.md`;
  const monthly = `${ROOT}/Monthly/2026-12.md`;
  const { env: e, writtenPaths, readFile } = env({
    settings: withOnlySections({ weekly: ['focusSessions'] }),
    snapshot: storedSnapshot({
      activity: { '2026-12-14': { focusSessions: 2, tasksDone: 1 } },
    }),
    files: {
      [monthly]: '# December\n',
    },
  });
  const engine = createEngine(e);

  const plan = await engine.planBackfill();
  const result = await engine.executeBackfill(
    plan.rows.map((row) => row.period),
  );

  assert.equal(result.created, 1);
  assert.equal(result.modified, 0);
  assert.equal(result.failed, 0);
  // Weekly shows focus but not tasks done: the tasks count is not rendered.
  assert.equal(
    readFile(weekly),
    '<!-- sp-hours:start -->\n## Tracked hours\n\n' +
      '**Total: 0.00 h** - **Tracked days: 0 / 2**\n' +
      '**Focus: 2 sessions**\n' +
      '<!-- sp-hours:end -->\n',
  );
  assert.equal(readFile(daily), null);
  assert.equal(readFile(monthly), '# December\n');
  assert.deepEqual(writtenPaths(), [weekly]);
});

test('execution never creates a note for a key that stopped being renderable', async () => {
  const weekly = `${ROOT}/Weekly/2026-W51.md`;
  const settings = withOnlySections({ weekly: ['focusSessions'] });
  const { env: e, writes } = env({
    settings,
    snapshot: storedSnapshot({
      activity: { '2026-12-14': { focusSessions: 2, tasksDone: 0 } },
    }),
  });
  const engine = createEngine(e);

  const plan = await engine.planBackfill();
  assert.deepEqual(keysByPeriod(plan), { weekly: ['2026-W51'] });

  settings.periods.weekly.sections.focusSessions = false;
  const result = await engine.executeBackfill(['weekly']);

  assert.equal(result.created, 0);
  assert.equal(result.failed, 0);
  assert.deepEqual(writes, []);
  assert.equal(
    result.notice,
    'Super Productive Time: backfill created 0 notes, modified 0 notes, skipped 0 notes (snapshot 1 hour old).',
  );
});
