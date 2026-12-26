'use strict';

// One operation, one set of facts (glossary: Operation). Settings changed, or
// midnight passed, while an operation runs apply to the next operation, never
// to the rest of this one. Every test drives the engine's public operations.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.ts');
const { createDefaultSettings } = require('../src/settings.ts');
const moment = require('moment');
const { createEnv, fivePeriodConfig, periodicNotePath, snapshotOf, oneHourOn, backup, task } = require('./helpers.js');

const WEEK_50 = periodicNotePath('weekly', '2026-W50');
const WEEK_51 = periodicNotePath('weekly', '2026-W51');

/** An environment with one tracked hour in each of weeks 50 and 51, and the settings object it reads. */
function twoWeeks(options = {}) {
  const settings = createDefaultSettings();
  const harness = createEnv({
    now: '2026-12-18T10:00:00+03:00',
    calendar: fivePeriodConfig(),
    settings,
    snapshot: snapshotOf(oneHourOn(['2026-12-08', '2026-12-15']), '2026-12-18T09:00:00+03:00'),
    files: { [WEEK_50]: '# Week 50\n', [WEEK_51]: '# Week 51\n' },
    ...options,
  });
  return { ...harness, settings, engine: createEngine(harness.env) };
}

test('a heading edited during a bulk refresh applies from the next refresh', async () => {
  const { engine, settings, beforeProcess, readFile } = twoWeeks();
  beforeProcess(() => {
    settings.heading = 'Changed';
  });

  await engine.refreshAll();

  assert.match(readFile(WEEK_50), /^## Tracked hours$/m);
  assert.match(readFile(WEEK_51), /^## Tracked hours$/m);

  await engine.refreshAll();

  assert.match(readFile(WEEK_50), /^## Changed$/m);
  assert.match(readFile(WEEK_51), /^## Changed$/m);
});

test('a bulk refresh that runs past midnight dates every note from its start', async () => {
  const { engine, env, settings, beforeProcess, readFile } = twoWeeks({
    now: '2026-12-18T23:59:00+03:00',
    // Both notes read as week 51, the week in progress.
    files: {
      [periodicNotePath('weekly', 'A/2026-W51')]: '# First\n',
      [periodicNotePath('weekly', 'B/2026-W51')]: '# Second\n',
    },
  });
  settings.periods.weekly.sections.change = true;
  beforeProcess(() => {
    env.now = () => moment('2026-12-19T00:01:00+03:00');
  });

  await engine.refreshAll();

  for (const folder of ['A', 'B']) {
    const note = readFile(periodicNotePath('weekly', `${folder}/2026-W51`));
    assert.match(note, /As of Friday/, folder);
    assert.match(note, /Tracked days: 1 \/ 6/, folder);
  }
});

test('an insertion place edited during a backfill does not reach its later notes', async () => {
  const { engine, settings, beforeProcess, readFile } = twoWeeks();
  beforeProcess(() => {
    settings.insertion = 'end';
  });

  const result = await engine.executeBackfill(['weekly']);

  assert.equal(result.modified, 2);
  for (const path of [WEEK_50, WEEK_51]) {
    assert.ok(readFile(path).startsWith('<!-- sp-hours:start -->'), `${path} has its block at the top`);
  }
});

/** A Linux profile with one backup in each of two folders, each tracking its own project. */
function twoBackupFolders(reads) {
  const folders = { '/old': 'Old project', '/new': 'New project' };
  return {
    platform: 'linux',
    home: '/home/person',
    env: {},
    async listDir(directory) {
      if (!folders[directory]) throw new Error('ENOENT');
      return ['2026-12-18_090000.json'];
    },
    async readFile(directory) {
      reads.push(directory);
      return JSON.stringify(
        backup({
          projects: { P1: folders[directory] },
          task: [task('leaf', { projectId: 'P1', timeSpentOnDay: { '2026-12-15': 3600000 } })],
        }),
      );
    },
  };
}

test('a backups folder edited after a refresh starts is used from the next refresh', async () => {
  const { engine, env, settings, readFile } = twoWeeks({ snapshot: null });
  const profile = twoBackupFolders([]);
  env.discovery = () => profile;
  settings.backupsDir = '/old';
  // The folders are listed before the snapshot is built.
  const list = env.vault.list;
  env.vault.list = async (prefix) => {
    settings.backupsDir = '/new';
    return list(prefix);
  };

  await engine.refreshAll();
  assert.match(readFile(WEEK_51), /Old project/);

  await engine.refreshAll();
  assert.match(readFile(WEEK_51), /New project/);
});

test('creating a note that is not periodic reads no backup and writes no snapshot', async () => {
  const other = 'Ideas/Shopping.md';
  const { engine, env, settings, snapshotWrites, readFile } = twoWeeks({
    snapshot: null,
    files: { [other]: '# Shopping\n', [WEEK_51]: '# Week 51\n' },
  });
  const reads = [];
  const profile = twoBackupFolders(reads);
  env.discovery = () => profile;
  settings.backupsDir = '/old';

  const outcome = await engine.onNoteCreated(other);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.notice, null);
  assert.deepEqual(reads, []);
  assert.deepEqual(snapshotWrites, []);
  assert.equal(readFile(other), '# Shopping\n');

  // The same environment does build for a periodic note.
  await engine.onNoteCreated(WEEK_51);
  assert.equal(snapshotWrites.length, 1);
});

test('an operation that cannot start still answers with a notice', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { engine, env, writes } = twoWeeks();
  env.settings = () => {
    throw new Error('boom');
  };

  for (const outcome of [await engine.refreshNote(WEEK_51), await engine.onNoteCreated(WEEK_51)]) {
    assert.equal(outcome.status, 'error');
    assert.equal(
      outcome.notice,
      'Super Productive Time: the hours block could not be written; nothing was changed. Try again.',
    );
  }
  const plan = await engine.planBackfill();
  assert.deepEqual(plan.rows, []);
  assert.equal(plan.notice, 'Super Productive Time: the backfill plan could not be prepared. Try again.');
  assert.deepEqual(writes, []);
});
