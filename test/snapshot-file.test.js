'use strict';

// The hours snapshot goes through its own environment capability,
// `snapshotFile`, and never through the vault. Wherever the adapter says the
// file lives is where every build, read and status line points.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.js');
const {
  createEnv,
  backup,
  task,
  weeklyOnlyConfig,
  fivePeriodConfig,
  periodicNotePath,
  WEEKLY_FOLDER,
} = require('./helpers.js');

const NOW = '2026-12-14T10:00:00+03:00';
const PLUGIN_SNAPSHOT = 'cfg/plugins/super-productive-time/snapshot.json';
const OLD_VAULT_SNAPSHOT = 'super-productive-time/snapshot.json';
const WEEKLY_NOTE = `${WEEKLY_FOLDER}/2026-W51.md`;

function oneTaskBackup() {
  return backup({
    projects: { P1: 'Draw A Box' },
    task: [task('a', { projectId: 'P1', timeSpentOnDay: { '2026-12-13': 3600000 } })],
  });
}

function storedSnapshot() {
  return JSON.stringify({
    generatedAt: '2026-12-13T10:00:00+03:00',
    sourceBackup: '2026-12-13_100000.json',
    days: { '2026-12-13': { Inbox: 3600000 } },
  });
}

test('a desktop rebuild writes only through the snapshot file and touches no vault file or folder', async () => {
  const fixture = createEnv({
    now: NOW,
    snapshotPath: PLUGIN_SNAPSHOT,
    backups: { '2026-12-14_100000.json': oneTaskBackup() },
  });

  const result = await createEngine(fixture.env).rebuildSnapshot();

  assert.equal(result.ok, true);
  assert.equal(result.path, PLUGIN_SNAPSHOT);
  assert.equal(fixture.snapshotWrites.length, 1);
  const written = JSON.parse(fixture.snapshotText());
  assert.equal(written.sourceBackup, '2026-12-14_100000.json');
  assert.deepEqual(written.days, { '2026-12-13': { 'Draw A Box': 3600000 } });
  assert.deepEqual(fixture.writes, [], 'no vault file is written');
  assert.deepEqual([...fixture.createdFolders], [], 'no vault folder is created');
});

test('a failing snapshot write keeps the previous snapshot readable and is reported', async () => {
  const previous = storedSnapshot();
  const fixture = createEnv({
    now: NOW,
    snapshotPath: PLUGIN_SNAPSHOT,
    snapshot: previous,
    snapshotWriteFails: true,
    cp: weeklyOnlyConfig(),
    backups: { '2026-12-14_100000.json': oneTaskBackup() },
    files: { [WEEKLY_NOTE]: '' },
  });
  const engine = createEngine(fixture.env);

  const build = await engine.rebuildSnapshot();
  assert.equal(build.ok, false);
  assert.equal(build.reason, 'snapshot-write-failed');
  assert.equal(build.path, PLUGIN_SNAPSHOT);
  assert.equal(fixture.snapshotText(), previous);

  const read = await engine.readSnapshot();
  assert.equal(read.snapshot.sourceBackup, '2026-12-13_100000.json');

  const outcome = await engine.refreshNote(WEEKLY_NOTE);
  assert.match(fixture.readFile(WEEKLY_NOTE), /\*\*Total: 1\.00 h\*\*/);
  assert.match(outcome.notice, /snapshot 1 day old/, 'rendered from the previous snapshot');
});

test('a snapshot left at the old vault path is never read', async () => {
  const fixture = createEnv({
    now: NOW,
    snapshotPath: PLUGIN_SNAPSHOT,
    cp: weeklyOnlyConfig(),
    backups: null,
    files: { [OLD_VAULT_SNAPSHOT]: storedSnapshot(), [WEEKLY_NOTE]: '' },
  });
  const engine = createEngine(fixture.env);

  const read = await engine.readSnapshot();
  assert.equal(read.snapshot, null);
  assert.equal(read.reason, 'no-snapshot');

  const status = await engine.status();
  assert.equal(status.available, false);
  assert.equal(status.snapshotPath, PLUGIN_SNAPSHOT);

  const outcome = await engine.refreshNote(WEEKLY_NOTE);
  assert.equal(outcome.status, 'skipped');
  assert.equal(fixture.readFile(WEEKLY_NOTE), '');
});

test('mobile never writes the snapshot file in create, refresh, bulk refresh or backfill', async () => {
  const fixture = createEnv({
    now: NOW,
    desktop: false,
    backups: null,
    snapshotPath: PLUGIN_SNAPSHOT,
    snapshot: storedSnapshot(),
    cp: fivePeriodConfig({ withQuarterly: true }),
    files: { [periodicNotePath('weekly', '2026-W51')]: '' },
  });
  const engine = createEngine(fixture.env);

  await engine.onNoteCreated(periodicNotePath('daily', '2026-12-13'));
  await engine.refreshNote(periodicNotePath('weekly', '2026-W51'));
  await engine.refreshToday();
  await engine.refreshAll();
  const plan = await engine.planBackfill();
  await engine.executeBackfill(
    plan.rows.map((row) => ({ period: row.period, createMode: 'block-only' })),
  );

  assert.ok(fixture.writes.length > 0, 'mobile still renders notes');
  assert.deepEqual(fixture.snapshotWrites, []);
  assert.equal(fixture.snapshotText(), storedSnapshot());
});
