'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../super-productive-time/engine.js');
const { createEnv, backup, task } = require('./helpers.js');

const SNAPSHOT_PATH = 'super-productive-time/snapshot.json';

function parseSnapshot(readFile) {
  const raw = readFile(SNAPSHOT_PATH);
  assert.notEqual(raw, null, `expected ${SNAPSHOT_PATH} to be written`);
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

  const { env, readFile, createdFolders } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    backups: {
      // Deliberately unordered, with a manual export and a non-JSON file that
      // do not match the automatic-backup filename pattern.
      '2026-12-14_092955.json': older,
      '2026-12-14_100000.json': newest,
      'sp-backup-2026-12-15.json': { days: { '2026-12-15': { Wrong: 1 } } },
      'notes.txt': 'not a backup',
    },
  });
  const engine = createEngine(env);

  const result = await engine.buildSnapshot();

  assert.equal(result.ok, true);
  assert.equal(result.reason, null);

  const snapshot = parseSnapshot(readFile);
  assert.equal(snapshot.sourceBackup, '2026-12-14_100000.json');
  assert.equal(snapshot.generatedAt, '2026-12-14T10:00:00+03:00');
  assert.deepEqual(snapshot.days, {
    '2026-12-13': { Inbox: 5400000 },
    '2026-12-14': { 'Draw A Box': 6000000 },
    '2026-12-15': { 'Draw A Box': 7200000 },
    '2026-12-16': { 'Read | Write': 3600000 },
    '2026-12-17': { Inbox: 1800000 },
  });
  assert.ok(createdFolders.has('super-productive-time'));
  assert.equal(result.ageMs, 0);
});

test('a malformed newest backup falls back to the newest readable one', async () => {
  const valid = backup({
    projects: { P1: 'Draw A Box' },
    task: [task('a', { projectId: 'P1', timeSpentOnDay: { '2026-12-13': 3600000 } })],
  });
  const { env, readFile } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    backups: {
      '2026-12-14_090000.json': valid,
      '2026-12-14_100000.json': '{ this is not json',
    },
  });

  const result = await createEngine(env).buildSnapshot();

  assert.equal(result.ok, true);
  assert.equal(parseSnapshot(readFile).sourceBackup, '2026-12-14_090000.json');
});

test('unreadable backups leave an existing snapshot untouched and report why', async () => {
  const previous = JSON.stringify({
    generatedAt: '2026-12-13T10:00:00+03:00',
    sourceBackup: '2026-12-13_100000.json',
    days: { '2026-12-13': { Inbox: 3600000 } },
  });
  const { env, readFile, writes } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    files: { [SNAPSHOT_PATH]: previous },
    backups: { '2026-12-14_100000.json': '{ broken' },
  });

  const result = await createEngine(env).buildSnapshot();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'no-readable-backup');
  assert.equal(readFile(SNAPSHOT_PATH), previous);
  assert.deepEqual(writes, []);
});

test('without a filesystem capability no snapshot is built (mobile)', async () => {
  const { env, writes } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    backups: null,
  });

  const result = await createEngine(env).buildSnapshot();

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'no-filesystem');
  assert.deepEqual(writes, []);
});
