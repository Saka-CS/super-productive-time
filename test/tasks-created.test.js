'use strict';

// Tasks created: the third per-day activity count in the snapshot (ADR-0008),
// and the `(N created)` footnote it adds to a rendered Tasks done line.
//
// Driven only through the engine's public operations; expected values are
// hand-computed from the fixtures. The host timezone is pinned to UTC+03:00 so
// creation timestamps convert to the same local days on every machine.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings, mergeSettings } = require('../src/engine.ts');
const { createEnv, fivePeriodConfig, backup, task, entityState } = require('./helpers.js');

/** A UTC instant in milliseconds. */
const at = (iso) => Date.parse(iso);

function withMetrics(base, metrics) {
  return { ...base, metric: entityState(Object.entries(metrics).map(([id, m]) => ({ id, ...m }))) };
}

async function rebuild(backupJson, now = '2026-12-14T10:00:00+03:00') {
  const { env, snapshotText } = createEnv({ now, backups: { '2026-12-14_100000.json': backupJson } });
  const result = await createEngine(env).rebuildSnapshot();
  return { result, raw: snapshotText() };
}

test('every activity day carries focus sessions, tasks done and tasks created, and created-only days appear', async () => {
  const json = withMetrics(
    backup({
      task: [
        task('tracked', { timeSpentOnDay: { '2026-12-13': 3600000 }, created: at('2026-12-13T08:00:00Z') }),
        // Done on the 15th, created on the 10th: a created-only day.
        task('done', { isDone: true, doneOn: at('2026-12-15T09:00:00Z'), created: at('2026-12-10T09:00:00Z') }),
      ],
    }),
    { '2026-12-13': { focusSessions: [1500000] } },
  );

  const { result, raw } = await rebuild(json);
  assert.equal(result.ok, true);
  assert.equal(
    raw,
    `{
  "generatedAt": "2026-12-14T10:00:00+03:00",
  "sourceBackup": "2026-12-14_100000.json",
  "days": {
    "2026-12-13": {
      "Inbox": 3600000
    }
  },
  "activity": {
    "2026-12-10": {
      "focusSessions": 0,
      "tasksDone": 0,
      "tasksCreated": 1
    },
    "2026-12-13": {
      "focusSessions": 1,
      "tasksDone": 0,
      "tasksCreated": 1
    },
    "2026-12-15": {
      "focusSessions": 0,
      "tasksDone": 1,
      "tasksCreated": 0
    }
  }
}
`,
  );
});

test("tasks created counts each deduplicated record once on its local day, won't-do tasks and sub-tasks included", async () => {
  const json = backup({
    task: [
      // Active copy wins over the archive: created on the 14th.
      task('dup', { created: at('2026-12-14T08:00:00Z') }),
      // 22:30 UTC on the 13th is 01:30 on the 14th at UTC+03:00.
      task('lateUtc', { created: at('2026-12-13T22:30:00Z') }),
      // 20:30 UTC is 23:30 local, still the 13th.
      task('beforeMidnight', { created: at('2026-12-13T20:30:00Z') }),
      // Won't-do still counts as created.
      task('wontDo', {
        isDone: true,
        doneOn: at('2026-12-20T09:00:00Z'),
        wontDoOn: at('2026-12-20T09:00:00Z'),
        created: at('2026-12-14T09:00:00Z'),
      }),
      // Missing or invalid timestamps are skipped.
      task('noCreated'),
      task('textCreated', { created: 'yesterday' }),
      task('infiniteCreated', { created: Infinity }),
      task('nanCreated', { created: NaN }),
    ],
    archiveYoung: [
      task('dup', { created: at('2026-12-01T08:00:00Z') }),
      task('parent', { subTaskIds: ['child'], created: at('2026-12-12T08:00:00Z') }),
      task('child', { parentId: 'parent', created: at('2026-12-12T07:00:00Z') }),
    ],
  });

  const { raw } = await rebuild(json);
  assert.deepEqual(JSON.parse(raw).activity, {
    '2026-12-12': { focusSessions: 0, tasksDone: 0, tasksCreated: 2 },
    '2026-12-13': { focusSessions: 0, tasksDone: 0, tasksCreated: 1 },
    '2026-12-14': { focusSessions: 0, tasksDone: 0, tasksCreated: 3 },
  });
});

// ---------------------------------------------------------------------------
// Rendering: `(N created)` on the Tasks done line.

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
const ACTIVITY = {
  // Outside week 51, inside December.
  '2026-12-02': { focusSessions: 0, tasksDone: 5, tasksCreated: 4 },
  '2026-12-13': { focusSessions: 3, tasksDone: 1, tasksCreated: 0 },
  '2026-12-14': { focusSessions: 1, tasksDone: 2, tasksCreated: 6 },
};

function storedSnapshot({ days = DAYS, activity = ACTIVITY } = {}) {
  const value = { generatedAt: '2026-12-14T08:00:00+03:00', sourceBackup: '2026-12-14_080000.json', days };
  if (activity !== null) value.activity = activity;
  return JSON.stringify(value);
}

async function render(note, { settings, ...snapshotOptions } = {}) {
  const { env, readFile } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings: settings || createDefaultSettings(),
    snapshot: storedSnapshot(snapshotOptions),
    files: { [note]: '' },
  });
  const outcome = await createEngine(env).refreshNote(note);
  return { outcome, content: readFile(note) };
}

function withSections(names, periods = Object.keys(NOTES)) {
  const settings = createDefaultSettings();
  for (const period of periods) {
    for (const name of names) settings.periods[period].sections[name] = true;
  }
  return settings;
}

test('a weekly note appends the created count to its Tasks done line', async () => {
  const { content } = await render(NOTES.weekly, { settings: withSections(['tasksDone', 'tasksCreated'], ['weekly']) });

  assert.equal(
    content,
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 3.00 h** - **Tracked days: 2 / 2**
**Tasks done: 3 (6 created)**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 2.00 h | 67% |
| Inbox | 1.00 h | 33% |
<!-- sp-hours:end -->
`,
  );
});

test('every period sums its own created counts after its tasks done', async () => {
  const settings = withSections(['focusSessions', 'tasksDone', 'tasksCreated']);
  const expected = {
    daily: '**Total: 1.00 h** - **Focus: 1 session** - **Tasks done: 2 (6 created)**',
    weekly: '**Focus: 4 sessions** - **Tasks done: 3 (6 created)**',
    monthly: '**Focus: 4 sessions** - **Tasks done: 8 (10 created)**',
    quarterly: '**Focus: 4 sessions** - **Tasks done: 8 (10 created)**',
    yearly: '**Focus: 4 sessions** - **Tasks done: 8 (10 created)**',
  };
  for (const [period, line] of Object.entries(expected)) {
    const { content } = await render(NOTES[period], { settings });
    assert.match(content, new RegExp(`^${line.replace(/[*().]/g, '\\$&')}$`, 'm'), period);
  }
});

test('the created count is left out when it is zero, when Tasks done is not shown, or without activity', async () => {
  const settings = withSections(['tasksDone', 'tasksCreated'], ['weekly']);

  const zero = await render(NOTES.weekly, {
    settings,
    activity: { '2026-12-14': { focusSessions: 0, tasksDone: 2, tasksCreated: 0 } },
  });
  assert.match(zero.content, /^\*\*Tasks done: 2\*\*$/m);

  // Tasks done is off: no line to attach the footnote to.
  const doneOffSettings = withSections(['focusSessions', 'tasksCreated'], ['weekly']);
  doneOffSettings.periods.weekly.sections.tasksDone = false;
  const doneOff = await render(NOTES.weekly, { settings: doneOffSettings });
  assert.match(doneOff.content, /^\*\*Focus: 4 sessions\*\*$/m);
  assert.doesNotMatch(doneOff.content, /created/);

  // Tasks done is on but zero in the period: no line, so no footnote.
  const doneZero = await render(NOTES.weekly, {
    settings,
    activity: { '2026-12-14': { focusSessions: 0, tasksDone: 0, tasksCreated: 6 } },
  });
  assert.doesNotMatch(doneZero.content, /Tasks done|created/);

  // A snapshot without activity.
  const none = await render(NOTES.weekly, { settings, activity: null });
  assert.equal(none.outcome.status, 'written');
  assert.doesNotMatch(none.content, /Tasks done|created/);
});

test('tasks created is on by default, and turning it off leaves the plain Tasks done line', async () => {
  const defaults = createDefaultSettings();
  for (const period of Object.keys(NOTES)) {
    assert.equal(defaults.periods[period].sections.tasksCreated, true, period);
  }
  const on = await render(NOTES.weekly);
  assert.match(on.content, /^\*\*Tasks done: 3 \(6 created\)\*\*$/m);

  const settings = createDefaultSettings();
  settings.periods.weekly.sections.tasksCreated = false;
  const off = await render(NOTES.weekly, { settings });
  assert.match(off.content, /^\*\*Tasks done: 3\*\*$/m);
});

test('a damaged saved value for tasks done or tasks created counts as on', async () => {
  for (const name of ['tasksDone', 'tasksCreated']) {
    for (const value of ['true', 1, null]) {
      const settings = createDefaultSettings();
      settings.periods.weekly.sections[name] = value;
      const { content } = await render(NOTES.weekly, { settings: mergeSettings(settings) });
      assert.match(content, /^\*\*Tasks done: 3 \(6 created\)\*\*$/m, `${name}: ${value}`);
    }
  }
});

// ---------------------------------------------------------------------------
// Created counts never make a period renderable.

// No tracked hours anywhere; December holds created tasks only, plus tasks
// done and focus sessions that are zero.
const CREATED_ONLY = { '2026-12-14': { focusSessions: 0, tasksDone: 0, tasksCreated: 7 } };
const EVERY_DETAIL = ['focusSessions', 'tasksDone', 'tasksCreated'];

function createdOnlyEnv(files, extra = {}) {
  return createEnv({
    now: '2026-12-14T10:00:00+03:00',
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings: withSections(EVERY_DETAIL),
    snapshot: storedSnapshot({ days: {}, activity: CREATED_ONLY }),
    files,
    ...extra,
  });
}

test('creating or refreshing a created-only period adds nothing and reports a skip', async () => {
  for (const note of Object.values(NOTES)) {
    const { env, readFile, writes } = createdOnlyEnv({ [note]: '# Note\n' });
    const engine = createEngine(env);

    const created = await engine.onNoteCreated(note);
    assert.equal(created.status, 'skipped', note);
    assert.equal(created.reason, 'no-renderable-data', note);

    const refreshed = await engine.refreshNote(note);
    assert.equal(refreshed.status, 'skipped', note);
    assert.equal(refreshed.reason, 'no-renderable-data', note);

    assert.deepEqual(writes, [], note);
    assert.equal(readFile(note), '# Note\n', note);
  }
});

test('a bulk refresh counts created-only notes as skipped', async () => {
  const files = Object.fromEntries(Object.values(NOTES).map((note) => [note, '']));
  const { env, writes } = createdOnlyEnv(files, { desktop: false });

  const outcome = await createEngine(env).refreshAll();

  assert.equal(outcome.written, 0);
  assert.equal(outcome.skipped, 5);
  assert.equal(outcome.failed, 0);
  assert.deepEqual(writes, []);
});

test('backfill plans and creates no note for created-only days', async () => {
  const { env, writes } = createdOnlyEnv({});
  const engine = createEngine(env);

  const plan = await engine.planBackfill();
  assert.deepEqual(plan.rows, []);
  assert.deepEqual(plan.totals, { create: 0, modify: 0, skip: 0 });

  const result = await engine.executeBackfill(['weekly']);
  assert.equal(result.created, 0);
  assert.deepEqual(writes, []);
});
