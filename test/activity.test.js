'use strict';

// Activity: per-day focus-session and task-done counts in the snapshot, and the
// `Focus` and `Tasks done` stats they feed.
//
// Driven only through the engine's public operations; expected values are
// hand-computed from the fixtures. The host timezone is pinned to UTC+03:00 so
// completion timestamps convert to the same local days on every machine.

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

test('the snapshot carries sorted per-day focus sessions and tasks done after the tracked-hours map', async () => {
  const base = backup({
    projects: { P1: 'Draw A Box' },
    task: [
      task('tracked', { projectId: 'P1', timeSpentOnDay: { '2026-12-13': 3600000 } }),
      // Completion-only day.
      task('doneA', { isDone: true, doneOn: at('2026-12-15T09:00:00Z') }),
      task('doneB', { isDone: true, doneOn: at('2026-12-15T12:00:00Z') }),
      // Shares a day with focus sessions.
      task('doneC', { isDone: true, doneOn: at('2026-12-13T09:00:00Z') }),
    ],
  });
  const json = withMetrics(base, {
    // Deliberately out of order; focus-only day.
    '2026-12-16': { focusSessions: [1500000] },
    '2026-12-13': { focusSessions: [1500000, 1500000, 600000] },
    // An empty array adds nothing.
    '2026-12-17': { focusSessions: [] },
  });

  const { result, raw } = await rebuild(json);
  assert.equal(result.ok, true);

  assert.equal(
    raw,
    `{
  "generatedAt": "2026-12-14T10:00:00+03:00",
  "sourceBackup": "2026-12-14_100000.json",
  "days": {
    "2026-12-13": {
      "Draw A Box": 3600000
    }
  },
  "activity": {
    "2026-12-13": {
      "focusSessions": 3,
      "tasksDone": 1,
      "tasksCreated": 0
    },
    "2026-12-15": {
      "focusSessions": 0,
      "tasksDone": 2,
      "tasksCreated": 0
    },
    "2026-12-16": {
      "focusSessions": 1,
      "tasksDone": 0,
      "tasksCreated": 0
    }
  }
}
`,
  );
});

test("tasks done counts each deduplicated record once, excludes won't-do, and keeps parents and subtasks", async () => {
  const json = backup({
    task: [
      // Active copy wins over both archives: done on the 14th.
      task('dup', { isDone: true, doneOn: at('2026-12-14T08:00:00Z') }),
      // Won't-do: wontDoOn equals doneOn.
      task('wontDo', { isDone: true, doneOn: at('2026-12-14T09:00:00Z'), wontDoOn: at('2026-12-14T09:00:00Z') }),
      // A wontDoOn that differs from doneOn is a real completion.
      task('reopened', { isDone: true, doneOn: at('2026-12-14T10:00:00Z'), wontDoOn: at('2026-12-01T10:00:00Z') }),
      // Not done, or done without a valid doneOn.
      task('open', { isDone: false, doneOn: at('2026-12-14T09:00:00Z') }),
      task('noDoneOn', { isDone: true }),
      task('badDoneOn', { isDone: true, doneOn: 'yesterday' }),
    ],
    archiveYoung: [
      task('dup', { isDone: true, doneOn: at('2026-12-10T08:00:00Z') }),
      // An archived parent and its subtask are both raw records.
      task('parent', { isDone: true, subTaskIds: ['child'], doneOn: at('2026-12-12T08:00:00Z') }),
      task('child', { isDone: true, parentId: 'parent', doneOn: at('2026-12-12T07:00:00Z') }),
    ],
    archiveOld: [task('dup', { isDone: true, doneOn: at('2026-12-11T08:00:00Z') })],
  });

  const { raw } = await rebuild(json);
  assert.deepEqual(JSON.parse(raw).activity, {
    '2026-12-12': { focusSessions: 0, tasksDone: 2, tasksCreated: 0 },
    '2026-12-14': { focusSessions: 0, tasksDone: 2, tasksCreated: 0 },
  });
});

test('completion timestamps land on the local calendar day, not the UTC one', async () => {
  const json = backup({
    task: [
      // 22:30 UTC on the 13th is 01:30 on the 14th at UTC+03:00.
      task('lateUtc', { isDone: true, doneOn: at('2026-12-13T22:30:00Z') }),
      // 20:30 UTC is 23:30 local, still the 13th.
      task('beforeMidnight', { isDone: true, doneOn: at('2026-12-13T20:30:00Z') }),
    ],
  });

  const { raw } = await rebuild(json);
  assert.deepEqual(JSON.parse(raw).activity, {
    '2026-12-13': { focusSessions: 0, tasksDone: 1, tasksCreated: 0 },
    '2026-12-14': { focusSessions: 0, tasksDone: 1, tasksCreated: 0 },
  });
});

test('malformed metric stores, days and arrays are skipped without failing the snapshot', async () => {
  const shapes = [
    { metric: null },
    { metric: 'nope' },
    { metric: { ids: [], entities: [] } },
    {
      metric: {
        ids: [],
        entities: {
          '2026-12-13': { id: '2026-12-13', focusSessions: [1, 2] },
          '2026-12-14': null,
          '2026-12-15': { id: '2026-12-15', focusSessions: 'three' },
          '2026-12-16': { id: '2026-12-16' },
          'not-a-day': { id: 'not-a-day', focusSessions: [1] },
        },
      },
    },
  ];
  const expected = [{}, {}, {}, { '2026-12-13': { focusSessions: 2, tasksDone: 0, tasksCreated: 0 } }];

  for (const [index, extra] of shapes.entries()) {
    const json = { ...backup({ task: [task('t', { timeSpentOnDay: { '2026-12-13': 60000 } })] }), ...extra };
    const { result, raw } = await rebuild(json);
    assert.equal(result.ok, true, String(index));
    assert.deepEqual(JSON.parse(raw).activity, expected[index], String(index));
    assert.deepEqual(JSON.parse(raw).days, { '2026-12-13': { Inbox: 60000 } }, String(index));
  }
});

test('a backup with no focus sessions and no completions writes an empty activity object', async () => {
  const { raw } = await rebuild(backup({ task: [task('t', { timeSpentOnDay: { '2026-12-13': 60000 } })] }));
  assert.match(raw, /\n {2}"activity": \{\}\n\}\n$/);
});

// ---------------------------------------------------------------------------
// Rendering: `Focus` and `Tasks done`.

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
  '2026-12-02': { focusSessions: 0, tasksDone: 5 },
  '2026-12-13': { focusSessions: 3, tasksDone: 0 },
  '2026-12-14': { focusSessions: 1, tasksDone: 2 },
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

function withActivity(periods = Object.keys(NOTES), names = ['focusSessions', 'tasksDone']) {
  const settings = createDefaultSettings();
  for (const period of periods) {
    for (const name of names) settings.periods[period].sections[name] = true;
  }
  return settings;
}

test('a weekly note shows focus sessions and tasks done on a secondary line under the primary line', async () => {
  const { content } = await render(NOTES.weekly, { settings: withActivity(['weekly']) });

  assert.equal(
    content,
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 3.00 h** - **Tracked days: 2 / 2**
**Focus: 4 sessions** - **Tasks done: 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 2.00 h | 67% |
| Inbox | 1.00 h | 33% |
<!-- sp-hours:end -->
`,
  );
});

test('a daily note joins total, focus and tasks done on one line', async () => {
  const { content } = await render(NOTES.daily, { settings: withActivity(['daily']) });

  assert.equal(
    content,
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 1.00 h** - **Focus: 1 session** - **Tasks done: 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Inbox | 1.00 h | 100% |
<!-- sp-hours:end -->
`,
  );
});

test('every period sums its own days, and a lone stat line still sits above the tables', async () => {
  const settings = withActivity();
  for (const period of ['weekly', 'monthly', 'quarterly', 'yearly']) {
    settings.periods[period].sections.total = false;
    settings.periods[period].sections.trackedDays = false;
  }
  // Week 51 holds the 13th and 14th; December, Q4 and 2026 also hold the 2nd.
  const expected = {
    weekly: '**Focus: 4 sessions** - **Tasks done: 2**',
    monthly: '**Focus: 4 sessions** - **Tasks done: 7**',
    quarterly: '**Focus: 4 sessions** - **Tasks done: 7**',
    yearly: '**Focus: 4 sessions** - **Tasks done: 7**',
  };
  for (const [period, line] of Object.entries(expected)) {
    const { content } = await render(NOTES[period], { settings });
    assert.ok(content.startsWith(`<!-- sp-hours:start -->\n## Tracked hours\n\n${line}\n\n| Project |`), period);
  }
});

test('zero-valued details are omitted rather than printed as zero', async () => {
  // Sunday the 13th alone: three focus sessions, no tasks done.
  const settings = withActivity(['weekly']);
  const days = { '2026-12-13': { 'Draw A Box': 7200000 } };
  const activity = { '2026-12-13': { focusSessions: 3, tasksDone: 0 } };
  const focusOnly = await render(NOTES.weekly, { settings, days, activity });
  assert.match(focusOnly.content, /^\*\*Total: 2\.00 h\*\* - \*\*Tracked days: 1 \/ 2\*\*\n\*\*Focus: 3 sessions\*\*\n\n/m);
  assert.doesNotMatch(focusOnly.content, /Tasks done/);

  // No activity in the period at all: no secondary line, no blank line.
  const none = await render(NOTES.weekly, { settings, activity: { '2026-12-02': { focusSessions: 2, tasksDone: 1 } } });
  assert.match(none.content, /\n\n\*\*Total: 3\.00 h\*\* - \*\*Tracked days: 2 \/ 2\*\*\n\n\| Project/);
  assert.doesNotMatch(none.content, /Focus|Tasks done/);

  // Daily with only completions.
  const daily = await render(NOTES.daily, {
    settings: withActivity(['daily']),
    activity: { '2026-12-14': { focusSessions: 0, tasksDone: 1 } },
  });
  assert.match(daily.content, /^\*\*Total: 1\.00 h\*\* - \*\*Tasks done: 1\*\*$/m);
});

test('an older snapshot without activity omits focus and tasks done instead of showing zero', async () => {
  const { outcome, content } = await render(NOTES.weekly, { settings: withActivity(['weekly']), activity: null });
  assert.equal(outcome.status, 'written');
  assert.match(content, /\n\n\*\*Total: 3\.00 h\*\* - \*\*Tracked days: 2 \/ 2\*\*\n\n\| Project/);
  assert.doesNotMatch(content, /Focus|Tasks done/);
});

test('focus sessions is off and tasks done is on by default for every period', async () => {
  const settings = createDefaultSettings();
  for (const period of Object.keys(NOTES)) {
    assert.equal(settings.periods[period].sections.focusSessions, false, period);
    assert.equal(settings.periods[period].sections.tasksDone, true, period);
    const { content } = await render(NOTES[period]);
    assert.doesNotMatch(content, /Focus/, period);
    assert.match(content, /\*\*Tasks done: \d+\*\*/, period);
  }
});

test('focus sessions opts in strictly, and settings that never mention it keep it off', async () => {
  for (const value of ['true', 1, 'yes', null]) {
    const settings = createDefaultSettings();
    settings.periods.weekly.sections.focusSessions = value;
    const { content } = await render(NOTES.weekly, { settings: mergeSettings(settings) });
    assert.doesNotMatch(content, /Focus/, String(value));
  }

  const partial = mergeSettings({ periods: { weekly: { sections: { total: true } } } });
  for (const period of Object.keys(NOTES)) {
    assert.equal(partial.periods[period].sections.focusSessions, false, period);
  }
});

test('tasks done stays on unless a person turns it off', async () => {
  const partial = mergeSettings({ periods: { weekly: { sections: { total: true } } } });
  assert.equal(partial.periods.weekly.sections.tasksDone, true);

  const off = mergeSettings({ periods: { weekly: { sections: { tasksDone: false } } } });
  assert.equal(off.periods.weekly.sections.tasksDone, false);
  const { content } = await render(NOTES.weekly, { settings: off });
  assert.doesNotMatch(content, /Tasks done/);
});

test('focus sessions and tasks done are offered for every period, in settings order', () => {
  const engine = createEngine(createEnv({ calendar: fivePeriodConfig({ withQuarterly: true }) }).env);
  assert.deepEqual(engine.applicableSections('daily'), ['total', 'focusSessions', 'tasksDone', 'tasksCreated', 'projectTable']);
  assert.deepEqual(engine.applicableSections('weekly'), [
    'total', 'trackedDays', 'average', 'weekendShare', 'focusSessions', 'tasksDone', 'tasksCreated', 'change', 'projectTable',
    'shareChange',
  ]);
  assert.deepEqual(engine.applicableSections('monthly'), [
    'total', 'trackedDays', 'average', 'weekendShare', 'focusSessions', 'tasksDone', 'tasksCreated', 'change', 'projectTable',
    'shareChange', 'weekTable', 'weekdayTable',
  ]);
  assert.deepEqual(engine.applicableSections('quarterly'), [
    'total', 'trackedDays', 'average', 'weekendShare', 'focusSessions', 'tasksDone', 'tasksCreated', 'change', 'projectTable',
    'shareChange', 'monthTable', 'weekdayTable',
  ]);
  assert.deepEqual(engine.applicableSections('yearly'), [
    'total', 'trackedDays', 'average', 'weekendShare', 'focusSessions', 'tasksDone', 'tasksCreated', 'projectTable',
    'shareChange', 'monthTable', 'weekdayTable',
  ]);
});

test('a rebuilt snapshot feeds the same counts into the note', async () => {
  const json = withMetrics(
    backup({
      task: [
        task('t', { timeSpentOnDay: { '2026-12-14': 3600000 } }),
        task('done', { isDone: true, doneOn: at('2026-12-13T22:30:00Z') }),
      ],
    }),
    { '2026-12-14': { focusSessions: [1, 2] } },
  );
  const { env, readFile } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: { '2026-12-14_100000.json': json },
    settings: withActivity(['daily']),
    files: { [NOTES.daily]: '' },
  });
  await createEngine(env).refreshNote(NOTES.daily);
  assert.match(readFile(NOTES.daily), /^\*\*Total: 1\.00 h\*\* - \*\*Focus: 2 sessions\*\* - \*\*Tasks done: 1\*\*$/m);
});
