'use strict';

// Atomic existing-note writes, exercised only through the engine's public
// operations. A note is read, then changed by "sync" before the atomic write
// callback runs. What a person sees afterwards is the only thing asserted: the
// note's bytes, the outcome and the Notice.
//
// The write path must never overwrite a newer block. If the note can no longer
// be written safely the callback returns it unchanged and the outcome says so;
// "written" is only ever claimed when the new block really was written.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, SNAPSHOT_PATH } = require('../src/engine.js');
const { createEnv, fivePeriodConfig, backup, task } = require('./helpers.js');

const ROOT = '99 - Meta/01 - Periodic Notes';
const WEEKLY_NOTE = `${ROOT}/Weekly/2026-W51.md`;
const DAILY_NOTE = `${ROOT}/Daily/2026-07-03.md`;

const NOW = '2026-12-14T10:00:00+03:00';
const START = '<!-- sp-hours:start -->';
const END = '<!-- sp-hours:end -->';

const SNAPSHOT = JSON.stringify({
  generatedAt: '2026-12-14T09:00:00+03:00',
  sourceBackup: '2026-12-14_085500.json',
  days: { '2026-12-14': { 'Draw A Box': 5400000 } },
});

const DAILY_SNAPSHOT = JSON.stringify({
  generatedAt: '2026-12-14T09:00:00+03:00',
  sourceBackup: '2026-12-14_085500.json',
  days: { '2026-07-03': { 'Draw A Box': 3600000 } },
});

// Independently derived from the snapshot: 1.50 h on one day, one project.
const BLOCK = `<!-- sp-hours:start -->
## Tracked hours

**Total: 1.50 h** - **Tracked days: 1 / 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.50 h | 100% |
<!-- sp-hours:end -->`;

const BLOCK_CRLF = BLOCK.replace(/\n/g, '\r\n');

const DAILY_BLOCK = `<!-- sp-hours:start -->
## Tracked hours

**Total: 1.00 h**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.00 h | 100% |
<!-- sp-hours:end -->`;

const AMBIGUOUS = [START, 'first', END, '', START, 'second', END, ''].join('\n');
const START_ONLY = ['Intro.', '', START, 'stale numbers', ''].join('\n');

function makeEnv(content, options = {}) {
  const created = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: {
      [SNAPSHOT_PATH]: options.snapshot || SNAPSHOT,
      [WEEKLY_NOTE]: content,
      ...(options.files || {}),
    },
  });
  return { engine: createEngine(created.env), ...created };
}

function changedDuringWrite(outcome) {
  assert.equal(outcome.status, 'skipped', 'a refused race is never reported as written');
  assert.equal(outcome.reason, 'changed-during-write');
  assert.equal(outcome.changed, false);
  assert.equal(
    outcome.notice,
    'Super Productive Time: 2026-W51 changed while the hours block was being written. ' +
      'Refresh it again; nothing was written.',
  );
}

// ---------------------------------------------------------------------------
// The callback writes from the latest content
// ---------------------------------------------------------------------------

test('refresh re-renders from the latest content and its line ending', async () => {
  const harness = makeEnv('# Week 51\n');
  harness.beforeProcess((path, store) => {
    store.set(path, '# Week 51\r\n\r\nChanged by sync.\r\n');
  });

  const outcome = await harness.engine.refreshNote(WEEKLY_NOTE);

  assert.equal(outcome.status, 'written');
  assert.equal(outcome.changed, true);
  assert.equal(harness.readFile(WEEKLY_NOTE), `${BLOCK_CRLF}\r\n\r\n# Week 51\r\n\r\nChanged by sync.\r\n`);
  assert.deepEqual(harness.processes, [WEEKLY_NOTE]);
  assert.equal(harness.writesTo(WEEKLY_NOTE).length, 1);
});

test('an already current note is compared before the atomic operation and never processes', async () => {
  const content = `${BLOCK}\n`;
  const harness = makeEnv(content);

  const outcome = await harness.engine.refreshNote(WEEKLY_NOTE);

  assert.equal(outcome.status, 'unchanged');
  assert.equal(outcome.reason, 'up-to-date');
  assert.equal(outcome.changed, false);
  assert.deepEqual(harness.processes, [], 'the outer comparison already saw no write was needed');
  assert.deepEqual(harness.writesTo(WEEKLY_NOTE), []);
  assert.equal(harness.readFile(WEEKLY_NOTE), content);
});

test('an outer marker refusal never reaches the atomic operation', async () => {
  const harness = makeEnv(AMBIGUOUS);

  const outcome = await harness.engine.refreshNote(WEEKLY_NOTE);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'ambiguous-markers');
  assert.deepEqual(harness.processes, []);
  assert.deepEqual(harness.writesTo(WEEKLY_NOTE), []);
  assert.equal(harness.readFile(WEEKLY_NOTE), AMBIGUOUS);
});

// ---------------------------------------------------------------------------
// A note that changes between the outer read and the callback
// ---------------------------------------------------------------------------

test('a note that becomes ambiguous during the write is refused and left untouched', async () => {
  const harness = makeEnv('# Week 51\n');
  harness.beforeProcess((path, store) => {
    store.set(path, AMBIGUOUS);
  });

  const outcome = await harness.engine.refreshNote(WEEKLY_NOTE);

  changedDuringWrite(outcome);
  assert.equal(harness.readFile(WEEKLY_NOTE), AMBIGUOUS, 'the newer note is not overwritten');
  assert.deepEqual(harness.writesTo(WEEKLY_NOTE), [], 'the plugin did not claim a write');
});

test('a note that becomes malformed during the write is refused and left untouched', async () => {
  const harness = makeEnv('# Week 51\n');
  harness.beforeProcess((path, store) => {
    store.set(path, START_ONLY);
  });

  const outcome = await harness.engine.refreshNote(WEEKLY_NOTE);

  changedDuringWrite(outcome);
  assert.equal(harness.readFile(WEEKLY_NOTE), START_ONLY);
  assert.deepEqual(harness.writesTo(WEEKLY_NOTE), []);
});

test('a note that becomes already current during the write is reported unchanged', async () => {
  const stale = ['Intro.', '', START, 'stale numbers', END, ''].join('\n');
  const harness = makeEnv(stale);
  harness.beforeProcess((path, store) => {
    store.set(path, `${BLOCK}\n`);
  });

  const outcome = await harness.engine.refreshNote(WEEKLY_NOTE);

  assert.equal(outcome.status, 'unchanged');
  assert.equal(outcome.reason, 'up-to-date');
  assert.equal(outcome.changed, false);
  assert.match(outcome.notice, /already up to date/);
  assert.equal(harness.readFile(WEEKLY_NOTE), `${BLOCK}\n`);
  assert.deepEqual(harness.writesTo(WEEKLY_NOTE), []);
});

test('a note that vanishes during the write is skipped as not found', async () => {
  const harness = makeEnv('# Week 51\n');
  harness.beforeProcess((path, store) => {
    store.delete(path);
  });

  const outcome = await harness.engine.refreshNote(WEEKLY_NOTE);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'note-not-found');
  assert.equal(outcome.changed, false);
  assert.equal(
    outcome.notice,
    'Super Productive Time: the note could not be read. Check that it still exists and try ' +
      'again; nothing was written.',
  );
  assert.equal(harness.readFile(WEEKLY_NOTE), null);
  assert.deepEqual(harness.writesTo(WEEKLY_NOTE), []);
});

// ---------------------------------------------------------------------------
// Create decoration follows the same atomic path for an existing note
// ---------------------------------------------------------------------------

test('create writes through the atomic operation and refuses a block that arrived during the write', async () => {
  const harness = makeEnv('# Week 51\n');
  harness.beforeProcess((path, store) => {
    store.set(path, `${BLOCK}\n`);
  });

  const outcome = await harness.engine.onNoteCreated(WEEKLY_NOTE);

  changedDuringWrite(outcome);
  assert.equal(harness.readFile(WEEKLY_NOTE), `${BLOCK}\n`);
  assert.deepEqual(harness.writesTo(WEEKLY_NOTE), []);
});

// ---------------------------------------------------------------------------
// Backfill's existing-note path uses the same atomic operation
// ---------------------------------------------------------------------------

function makeBackfillEnv(content) {
  const created = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: {
      [SNAPSHOT_PATH]: DAILY_SNAPSHOT,
      [DAILY_NOTE]: content,
    },
  });
  return { engine: createEngine(created.env), ...created };
}

test('backfill modifies an existing note through the atomic operation', async () => {
  const harness = makeBackfillEnv('# Friday\n');

  const result = await harness.engine.executeBackfill([
    { period: 'daily', createMode: 'block-only' },
  ]);

  assert.equal(result.modified, 1);
  assert.equal(result.skipped, 0);
  assert.deepEqual(harness.processes, [DAILY_NOTE]);
  assert.match(harness.readFile(DAILY_NOTE), /<!-- sp-hours:start -->/);
});

test('backfill skips an existing note that becomes ambiguous during the write', async () => {
  const harness = makeBackfillEnv('# Friday\n');
  harness.beforeProcess((path, store) => {
    store.set(path, AMBIGUOUS);
  });

  const result = await harness.engine.executeBackfill([
    { period: 'daily', createMode: 'block-only' },
  ]);

  assert.equal(result.modified, 0);
  assert.equal(result.skipped, 1);
  assert.equal(result.failed, 0);
  assert.equal(harness.readFile(DAILY_NOTE), AMBIGUOUS);
  assert.deepEqual(harness.writesTo(DAILY_NOTE), []);
});

test('backfill skips an existing note that vanishes during the write', async () => {
  const harness = makeBackfillEnv('# Friday\n');
  harness.beforeProcess((path, store) => {
    store.delete(path);
  });

  const result = await harness.engine.executeBackfill([
    { period: 'daily', createMode: 'block-only' },
  ]);

  assert.equal(result.modified, 0);
  assert.equal(result.skipped, 1);
  assert.equal(result.failed, 0);
  assert.equal(harness.readFile(DAILY_NOTE), null);
  assert.deepEqual(harness.writesTo(DAILY_NOTE), []);
});

test('new-note creation and the snapshot keep the ordinary write path', async () => {
  const harness = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: {
      '2026-12-14_095500.json': backup({
        projects: { P1: 'Draw A Box' },
        task: [
          task('leaf', {
            projectId: 'P1',
            timeSpentOnDay: { '2026-12-14': 3600000 },
          }),
        ],
      }),
    },
  });

  const result = await createEngine(harness.env).executeBackfill([
    { period: 'daily', createMode: 'block-only' },
  ]);

  assert.equal(result.created, 1);
  assert.deepEqual(harness.processes, [], 'creation never uses the atomic operation');
  assert.ok(harness.writesTo(SNAPSHOT_PATH).length >= 1, 'the snapshot still uses write');
});

test('backfill skips an existing note that becomes already current during the write', async () => {
  // A complete block would already be skipped by the plan, so the note must be
  // markerless when planned and become current only inside the callback.
  const harness = makeBackfillEnv('# Friday\n');
  harness.beforeProcess((path, store) => {
    store.set(path, `${DAILY_BLOCK}\n`);
  });

  const result = await harness.engine.executeBackfill([
    { period: 'daily', createMode: 'block-only' },
  ]);

  assert.equal(result.modified, 0);
  assert.equal(result.skipped, 1);
  assert.equal(result.failed, 0);
  assert.equal(harness.readFile(DAILY_NOTE), `${DAILY_BLOCK}\n`);
  assert.deepEqual(harness.writesTo(DAILY_NOTE), []);
});
