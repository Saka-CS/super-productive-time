'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.ts');
const { createEnv, backup, task, weeklyOnlyConfig, WEEKLY_FOLDER } = require('./helpers.js');

function parseSnapshot(snapshotText) {
  const raw = snapshotText();
  assert.notEqual(raw, null, 'expected the snapshot file to be written');
  return JSON.parse(raw);
}

test('the snapshot counts leaf tasks once across every store and attributes time by project', async () => {
  const newest = backup({
    projects: {
      P1: 'Draw A Box',
      P2: 'Read | Write',
      INBOX_PROJECT: 'Inbox',
    },
    task: [
      task('parent', {
        projectId: 'P1',
        subTaskIds: ['child1', 'child2'],
        // A parent's time is the sum of its children; it must not be counted.
        timeSpentOnDay: { '2026-12-14': 5400000 },
      }),
      task('child1', { projectId: 'P1', timeSpentOnDay: { '2026-12-14': 3600000 } }),
      task('child2', { projectId: 'P1', timeSpentOnDay: { '2026-12-14': 1800000 } }),
      task('noProject', { projectId: undefined, timeSpentOnDay: { '2026-12-13': 1800000 } }),
      task('unknownProject', { projectId: 'ghost', timeSpentOnDay: { '2026-12-13': 3600000 } }),
      task('zero', { projectId: 'P1', timeSpentOnDay: { '2026-12-13': 0 } }),
      // Same id also archived; the newest store (active) wins.
      task('dup', { projectId: 'P1', timeSpentOnDay: { '2026-12-14': 600000 } }),
    ],
    archiveYoung: [
      task('dup', { projectId: 'P1', timeSpentOnDay: { '2026-12-14': 1800000 } }),
      task('youngLeaf', { projectId: 'P2', timeSpentOnDay: { '2026-12-16': 3600000 } }),
      task('youngParent', {
        projectId: 'P1',
        subTaskIds: ['childA'],
        timeSpentOnDay: { '2026-12-15': 7200000 },
        // Legacy nested copy of a child that is not in the entity store.
        subTasks: [
          task('nestedOnly', { projectId: 'P1', timeSpentOnDay: { '2026-12-15': 888888 } }),
        ],
      }),
      task('childA', { projectId: 'P1', timeSpentOnDay: { '2026-12-15': 7200000 } }),
    ],
    archiveOld: [
      task('dup', { projectId: 'P1', timeSpentOnDay: { '2026-12-14': 999999 } }),
      task('oldLeaf', { projectId: 'gone', timeSpentOnDay: { '2026-12-17': 1800000 } }),
    ],
  });

  const older = backup({
    projects: { P1: 'Draw A Box' },
    task: [task('old', { projectId: 'P1', timeSpentOnDay: { '2026-01-01': 1000 } })],
  });

  const { env, snapshotText } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    backups: {
      // Deliberately unordered, with a non-JSON file beside the backups.
      '2026-12-14_092955.json': older,
      '2026-12-14_100000.json': newest,
      'notes.txt': 'not a backup',
    },
  });
  const engine = createEngine(env);

  const result = await engine.rebuildSnapshot();

  assert.equal(result.ok, true);
  assert.equal(result.reason, null);

  const snapshot = parseSnapshot(snapshotText);
  assert.equal(snapshot.sourceBackup, '2026-12-14_100000.json');
  assert.equal(snapshot.generatedAt, '2026-12-14T10:00:00+03:00');
  assert.deepEqual(snapshot.days, {
    '2026-12-13': { Inbox: 5400000 },
    '2026-12-14': { 'Draw A Box': 6000000 },
    '2026-12-15': { 'Draw A Box': 7200000 },
    '2026-12-16': { 'Read | Write': 3600000 },
    '2026-12-17': { Inbox: 1800000 },
  });
  assert.equal(result.ageMs, 0);
});

test('a malformed newest backup falls back to the newest readable one', async () => {
  const valid = backup({
    projects: { P1: 'Draw A Box' },
    task: [task('a', { projectId: 'P1', timeSpentOnDay: { '2026-12-13': 3600000 } })],
  });
  const { env, snapshotText } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    backups: {
      '2026-12-14_090000.json': valid,
      '2026-12-14_100000.json': '{ this is not json',
    },
  });

  const result = await createEngine(env).rebuildSnapshot();

  assert.equal(result.ok, true);
  assert.equal(parseSnapshot(snapshotText).sourceBackup, '2026-12-14_090000.json');
});

test('unreadable backups leave an existing snapshot untouched and report why', async () => {
  const previous = JSON.stringify({
    generatedAt: '2026-12-13T10:00:00+03:00',
    sourceBackup: '2026-12-13_100000.json',
    days: { '2026-12-13': { Inbox: 3600000 } },
  });
  const { env, snapshotText, snapshotWrites, writes } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    snapshot: previous,
    backups: { '2026-12-14_100000.json': '{ broken' },
  });

  const result = await createEngine(env).rebuildSnapshot();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'no-readable-backup');
  assert.equal(snapshotText(), previous);
  assert.deepEqual(snapshotWrites, []);
  assert.deepEqual(writes, []);
});

test('without a filesystem capability no snapshot is built (mobile)', async () => {
  const { env, writes } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    backups: null,
  });

  const result = await createEngine(env).rebuildSnapshot();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'no-filesystem');
  assert.deepEqual(writes, []);
});

test('JSON without Super Productivity\'s tasks is not a readable backup and never replaces a snapshot', async () => {
  const previous = JSON.stringify({
    generatedAt: '2026-12-13T10:00:00+03:00',
    sourceBackup: '2026-12-13_100000.json',
    days: { '2026-12-13': { Inbox: 3600000 } },
  });
  for (const text of ['{}', '[]', '{"name":"some-package"}', '{"task":{}}', '{"task":{"entities":[]}}']) {
    const { env, snapshotText, snapshotWrites } = createEnv({
      now: '2026-12-14T10:00:00+03:00',
      snapshot: previous,
      backups: { 'other.json': text },
    });

    const result = await createEngine(env).rebuildSnapshot();

    assert.equal(result.ok, false, text);
    assert.equal(result.reason, 'no-readable-backup', text);
    assert.equal(snapshotText(), previous, text);
    assert.deepEqual(snapshotWrites, [], text);
  }
});

test('a project titled like a property every object inherits keeps its hours, from backup to note', async () => {
  const note = `${WEEKLY_FOLDER}/2026-W51.md`;
  const hour = 3600000;
  const twoTasks = (projectId, firstHours, secondHours) => [
    task(`${projectId}-1`, { projectId, timeSpentOnDay: { '2026-12-14': firstHours * hour } }),
    task(`${projectId}-2`, { projectId, timeSpentOnDay: { '2026-12-14': secondHours * hour } }),
  ];
  const { env, readFile } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    calendar: weeklyOnlyConfig(),
    files: { [note]: '# Week 51\n' },
    backups: {
      '2026-12-14_090000.json': backup({
        projects: { P1: 'constructor', P2: 'toString', P3: 'valueOf', P4: '__proto__', P5: 'Normal' },
        task: [
          ...twoTasks('P1', 4, 2),
          ...twoTasks('P2', 4, 1),
          ...twoTasks('P3', 3, 1),
          ...twoTasks('P4', 2, 1),
          ...twoTasks('P5', 1, 1),
        ],
      }),
    },
  });

  await createEngine(env).refreshNote(note);

  const rows = readFile(note).split('\n').filter((line) => line.startsWith('| '));
  assert.deepEqual(rows, [
    '| Project | Hours | Share |',
    '| :--- | ---: | ---: |',
    '| constructor | 6.00 h | 30% |',
    '| toString | 5.00 h | 25% |',
    '| valueOf | 4.00 h | 20% |',
    '| \\_\\_proto\\_\\_ | 3.00 h | 15% |',
    '| Normal | 2.00 h | 10% |',
  ]);
});

test('tracked hours on a day that is not a day key are left out of the snapshot and leak nowhere', async (t) => {
  t.after(() => delete Object.prototype.Leaky);
  const { env, snapshotText } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    backups: {
      '2026-12-14_090000.json': backup({
        projects: { P1: 'Leaky' },
        task: [
          task('a', {
            projectId: 'P1',
            timeSpentOnDay: { '2026-12-14': 3600000, 'not-a-day': 1800000, ['__proto__']: 1800000 },
          }),
        ],
      }),
    },
  });

  await createEngine(env).rebuildSnapshot();

  assert.equal({}.Leaky, undefined);
  assert.deepEqual(Object.entries(parseSnapshot(snapshotText).days), [['2026-12-14', { Leaky: 3600000 }]]);
});
