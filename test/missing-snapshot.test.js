'use strict';

// With no hours snapshot there is nothing to write from. Every operation says
// why there is none and how to fix it, and never claims a period has no
// tracked hours, which it cannot know.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const { createEnv, fivePeriodConfig, periodicNotePath, backup, task } = require('./helpers.js');

const NOW = '2026-12-14T10:00:00+03:00';
const DAILY = periodicNotePath('daily', '2026-12-14');
const WEEKLY = periodicNotePath('weekly', '2026-W51');
const PREFIX = 'Super Productive Time: ';
const CUSTOM = '/srv/backups';

const TRACKED = backup({
  task: [task('t', { timeSpentOnDay: { '2026-12-14': 3600000 } })],
});

const denied = async () => {
  throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
};

const CASES = [
  {
    name: 'a phone sync has not reached',
    options: { backups: null },
    reason: 'no-snapshot',
    text:
      'no hours snapshot has reached this device; nothing was written. Turn on plugin-folder ' +
      'sync on this device and wait for sync, then try again.',
  },
  {
    name: 'a phone with a damaged snapshot',
    options: { backups: null, snapshot: '{ half a file' },
    reason: 'invalid-snapshot',
    text:
      'the hours snapshot on this device could not be read; nothing was written. Rebuild it on ' +
      'desktop and wait for sync, then try again.',
  },
  {
    name: 'a phone whose snapshot file cannot be opened',
    options: { backups: null },
    change: (env) => {
      env.snapshotFile.read = denied;
    },
    reason: 'snapshot-unreadable',
    text:
      'the hours snapshot on this device could not be read; nothing was written. Rebuild it on ' +
      'desktop and wait for sync, then try again.',
  },
  {
    name: 'a desktop where the build fails unexpectedly',
    // A hand-edited settings file can hold a backups folder that is not text.
    options: { backups: {}, settings: { ...createDefaultSettings(), backupsDir: null } },
    reason: 'snapshot-build-failed',
    text: 'the hours snapshot could not be built; nothing was written. Try again.',
  },
  {
    name: 'a phone with a backups folder set',
    options: { backups: null, settings: { ...createDefaultSettings(), backupsDir: CUSTOM } },
    reason: 'no-snapshot',
    text:
      'no hours snapshot has reached this device; nothing was written. Turn on plugin-folder ' +
      'sync on this device and wait for sync, then try again.',
  },
  {
    name: 'a desktop with no backups',
    options: { backups: {} },
    reason: 'no-backups-found',
    text:
      'no Super Productivity backups were found; nothing was written. Choose your backup folder ' +
      'in Super Productive Time settings or use Detect, then try again.',
  },
  {
    name: 'a desktop with only damaged backups',
    options: { backups: { 'damaged.json': '{ half a file' } },
    reason: 'no-readable-backup',
    text:
      'no readable Super Productivity backup was found; nothing was written. Choose your backup ' +
      'folder in Super Productive Time settings or use Detect, then try again.',
  },
  {
    name: 'a desktop whose chosen backups folder cannot be opened',
    options: { backups: {}, settings: { ...createDefaultSettings(), backupsDir: CUSTOM } },
    discovery: (profile) => ({ ...profile, listDir: denied }),
    reason: 'backups-unreadable',
    text:
      'the backups directory could not be read; nothing was written. Choose your backup folder ' +
      'in Super Productive Time settings or use Detect, then try again.',
  },
  {
    name: 'a desktop where detection fails',
    options: { backups: {} },
    discovery: () => {
      throw new Error('no filesystem module');
    },
    reason: 'discovery-failed',
    text:
      'backup detection could not run; nothing was written. Enter your backup folder in Super ' +
      'Productive Time settings, then try again.',
  },
  {
    name: 'a desktop that cannot save the snapshot',
    options: { backups: { '2026-12-14_095500.json': TRACKED }, snapshotWriteFails: true },
    reason: 'snapshot-write-failed',
    // A backfill plan never saves the snapshot, so it still has one to count.
    plans: true,
    text:
      'the hours snapshot could not be written; nothing was written to your notes. Check that ' +
      'the plugin folder is writable, then try again.',
  },
];

function envFor({ options, discovery, change }) {
  const created = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    files: { [DAILY]: '', [WEEKLY]: '# Week\n' },
    ...options,
  });
  if (discovery) {
    const profile = created.env.discovery();
    created.env.discovery = () => discovery(profile);
  }
  if (change) change(created.env);
  return created;
}

for (const item of CASES) {
  const notice = PREFIX + item.text;

  test(`${item.name}: creating or refreshing a note gives the cause and writes nothing`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const { env, writes } = envFor(item);
    const engine = createEngine(env);

    for (const outcome of [await engine.onNoteCreated(DAILY), await engine.refreshNote(WEEKLY)]) {
      assert.equal(outcome.notice, notice);
      assert.equal(outcome.status, 'no-data');
      assert.equal(outcome.reason, item.reason);
      assert.equal(outcome.changed, false);
    }
    assert.deepEqual(writes, []);
  });

  test(`${item.name}: a bulk refresh gives the cause once and touches no note`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const { env, writes } = envFor(item);
    const engine = createEngine(env);

    for (const outcome of [await engine.refreshAll(), await engine.refreshToday()]) {
      assert.equal(outcome.notice, notice);
      assert.equal(outcome.status, 'no-data');
      assert.equal(outcome.reason, item.reason);
      assert.equal(outcome.skipped, 0);
      assert.equal(outcome.failed, 0);
      assert.deepEqual(outcome.results, []);
    }
    assert.deepEqual(writes, []);
  });

  test(`${item.name}: backfill gives the cause and writes nothing`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const { env, writes } = envFor(item);
    const engine = createEngine(env);

    const plan = await engine.planBackfill();
    assert.equal(plan.notice, item.plans ? null : notice);
    assert.equal(plan.rows.length > 0, item.plans === true);

    const result = await engine.executeBackfill(['daily']);
    assert.equal(result.notice, notice);
    assert.deepEqual(writes, []);
  });
}

test('a snapshot whose period is empty still says the period has no tracked hours', async () => {
  const { env } = envFor({ options: { backups: { 'backup.json': backup() } } });

  const outcome = await createEngine(env).refreshNote(WEEKLY);

  assert.equal(outcome.reason, 'no-renderable-data');
  assert.equal(
    outcome.notice,
    `${PREFIX}2026-W51 has nothing to show in the sections turned on; left the note unchanged.`,
  );
});

test('a desktop whose filesystem cannot be opened is not taken for a phone', async () => {
  const { env } = envFor({
    options: { backups: {} },
    discovery: () => {
      throw new Error('no filesystem module');
    },
  });
  const engine = createEngine(env);

  assert.equal((await engine.discoverBackups()).reason, 'discovery-failed');
  assert.equal((await engine.backupsStatus()).reason, 'discovery-failed');
  assert.equal((await engine.setupHealth()).canDetect, true);
});
