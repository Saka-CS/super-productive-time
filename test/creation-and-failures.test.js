'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, SNAPSHOT_PATH } = require('../super-productive-time/src/engine.js');
const {
  createEnv,
  weeklyOnlyConfig,
  backup,
  task,
} = require('./helpers.js');

const WEEKLY_NOTE = '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md';
const NOW = '2026-12-14T10:00:00+03:00';

const ONE_AND_A_HALF_HOURS = `<!-- sp-hours:start -->
## Tracked hours

**Total: 1.50 h**

**Days worked: 1**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.50 h | 100% |
<!-- sp-hours:end -->`;

const NO_TIME_BLOCK = `<!-- sp-hours:start -->
## Tracked hours

No tracked time.
<!-- sp-hours:end -->`;

function backupWith(hours, projects = { P1: 'Draw A Box' }) {
  return backup({
    projects,
    task: [
      task('leaf', {
        projectId: projects.P1 ? 'P1' : undefined,
        timeSpentOnDay: { '2026-12-14': hours },
      }),
    ],
  });
}

test('a newly created weekly note gets the block above the template text, and a second create leaves it alone', async () => {
  const { env, readFile, writes } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    backups: { '2026-12-14_095500.json': backupWith(5400000) },
    files: {
      [WEEKLY_NOTE]: '---\ntags: journal\n---\n# Week 51\n\nTemplate text.\n',
    },
  });
  const engine = createEngine(env);

  const first = await engine.onNoteCreated(WEEKLY_NOTE);

  assert.equal(first.status, 'written');
  assert.equal(first.action, 'create');
  assert.match(first.notice, /added hours block/);
  assert.match(first.notice, /snapshot just now/);
  assert.equal(
    readFile(WEEKLY_NOTE),
    '---\ntags: journal\n---\n' + ONE_AND_A_HALF_HOURS + '\n\n# Week 51\n\nTemplate text.\n',
  );

  const writesAfterFirst = writes.length;
  const second = await engine.onNoteCreated(WEEKLY_NOTE);

  assert.equal(second.status, 'skipped');
  assert.equal(second.reason, 'already-has-markers');
  assert.equal(second.changed, false);
  assert.equal(writes.length, writesAfterFirst);
  assert.equal(
    readFile(WEEKLY_NOTE),
    '---\ntags: journal\n---\n' + ONE_AND_A_HALF_HOURS + '\n\n# Week 51\n\nTemplate text.\n',
  );
});

test('creating a note outside the period folders writes nothing', async () => {
  const { env, writes, readFile } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    backups: { '2026-12-14_095500.json': backupWith(5400000) },
    files: { 'Journal/2026-12-14.md': 'A journal entry.\n' },
  });

  const outcome = await createEngine(env).onNoteCreated('Journal/2026-12-14.md');

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'not-in-period-folder');
  assert.equal(outcome.notice, null);
  assert.deepEqual(writes, []);
  assert.equal(readFile('Journal/2026-12-14.md'), 'A journal entry.\n');
});

test('missing Calendar Plus is explained by a command and never writes on create', async () => {
  const { env, writes, readFile } = createEnv({
    now: NOW,
    cp: null,
    backups: { '2026-12-14_095500.json': backupWith(5400000) },
    files: { [WEEKLY_NOTE]: '# Week 51\n' },
  });
  const engine = createEngine(env);

  const refresh = await engine.refreshNote(WEEKLY_NOTE);
  assert.equal(refresh.status, 'skipped');
  assert.equal(refresh.reason, 'calendar-plus-missing');
  assert.match(refresh.notice, /Calendar Plus is not installed or enabled/);

  const created = await engine.onNoteCreated(WEEKLY_NOTE);
  assert.equal(created.status, 'skipped');
  assert.equal(created.notice, null);

  assert.deepEqual(writes, []);
  assert.equal(readFile(WEEKLY_NOTE), '# Week 51\n');
});

test('with no snapshot a new note still gets markers and states there is no tracked time', async () => {
  const { env, readFile } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    backups: null,
    files: { [WEEKLY_NOTE]: '# Week 51\n' },
  });

  const outcome = await createEngine(env).onNoteCreated(WEEKLY_NOTE);

  assert.equal(outcome.status, 'written');
  assert.match(outcome.notice, /no hours snapshot available/);
  assert.equal(readFile(WEEKLY_NOTE), `${NO_TIME_BLOCK}\n\n# Week 51\n`);
});

test('on desktop, an unreadable backups directory is a no-op with an explanation', async () => {
  const { env, writes, readFile } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    backups: {}, // capability exists, but there is no readable backup
    files: { [WEEKLY_NOTE]: '# Week 51\n' },
  });
  const engine = createEngine(env);

  const created = await engine.onNoteCreated(WEEKLY_NOTE);
  assert.equal(created.status, 'no-data');
  assert.equal(created.reason, 'no-readable-backup');
  assert.match(created.notice, /no readable Super Productivity backup/);
  assert.match(created.notice, /left unchanged/);

  const refreshed = await engine.refreshNote(WEEKLY_NOTE);
  assert.equal(refreshed.status, 'no-data');
  assert.match(refreshed.notice, /left unchanged/);

  assert.deepEqual(writes, []);
  assert.equal(readFile(WEEKLY_NOTE), '# Week 51\n');
});

test('refresh with no snapshot leaves an existing block untouched instead of erasing it', async () => {
  const content = `Intro.\n\n${ONE_AND_A_HALF_HOURS}\n\nOutro.\n`;
  const { env, writes, readFile } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    backups: null,
    files: { [WEEKLY_NOTE]: content },
  });

  const outcome = await createEngine(env).refreshNote(WEEKLY_NOTE);

  assert.equal(outcome.status, 'no-data');
  assert.match(outcome.notice, /no hours snapshot is available/);
  assert.deepEqual(writes, []);
  assert.equal(readFile(WEEKLY_NOTE), content);
});

test('desktop rebuilds the snapshot before rendering; mobile renders the snapshot it has', async () => {
  const staleSnapshot = JSON.stringify({
    generatedAt: '2026-12-13T10:00:00+03:00',
    sourceBackup: '2026-12-13_100000.json',
    days: { '2026-12-14': { 'Draw A Box': 3600000 } },
  });
  const note = '---\ntags: journal\n---\n';

  const desktop = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    backups: { '2026-12-14_095500.json': backupWith(7200000) },
    files: { [WEEKLY_NOTE]: note, [SNAPSHOT_PATH]: staleSnapshot },
  });
  await createEngine(desktop.env).refreshNote(WEEKLY_NOTE);

  assert.match(desktop.readFile(WEEKLY_NOTE), /\*\*Total: 2\.00 h\*\*/);
  const rebuilt = JSON.parse(desktop.readFile(SNAPSHOT_PATH));
  assert.equal(rebuilt.sourceBackup, '2026-12-14_095500.json');
  assert.equal(rebuilt.generatedAt, NOW);
  assert.deepEqual(rebuilt.days, { '2026-12-14': { 'Draw A Box': 7200000 } });

  const mobile = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    backups: null,
    files: { [WEEKLY_NOTE]: note, [SNAPSHOT_PATH]: staleSnapshot },
  });
  const mobileOutcome = await createEngine(mobile.env).refreshNote(WEEKLY_NOTE);

  assert.match(mobile.readFile(WEEKLY_NOTE), /\*\*Total: 1\.00 h\*\*/);
  assert.match(mobileOutcome.notice, /snapshot 1 day old/);
  assert.deepEqual(mobile.writesTo(SNAPSHOT_PATH), []);
});

test('rendering uses the snapshot when the newest backup cannot be read', async () => {
  const snapshot = JSON.stringify({
    generatedAt: '2026-12-14T09:00:00+03:00',
    sourceBackup: '2026-12-14_090000.json',
    days: { '2026-12-14': { 'Draw A Box': 5400000 } },
  });
  const { env, readFile } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    backups: { '2026-12-14_100000.json': '{ not json' },
    files: { [WEEKLY_NOTE]: '', [SNAPSHOT_PATH]: snapshot },
  });

  const outcome = await createEngine(env).refreshNote(WEEKLY_NOTE);

  assert.match(outcome.notice, /snapshot 1 hour old/);
  assert.equal(readFile(WEEKLY_NOTE), `${ONE_AND_A_HALF_HOURS}\n`);
  assert.equal(readFile(SNAPSHOT_PATH), snapshot);
});

test('incomplete markers are reported and never overwritten', async () => {
  const content = 'Intro.\n\n<!-- sp-hours:start -->\nstale\n';
  const { env, writes, readFile } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    backups: null,
    files: {
      [WEEKLY_NOTE]: content,
      [SNAPSHOT_PATH]: JSON.stringify({
        generatedAt: NOW,
        sourceBackup: '2026-12-14_100000.json',
        days: {},
      }),
    },
  });

  const outcome = await createEngine(env).refreshNote(WEEKLY_NOTE);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'malformed-markers');
  assert.match(outcome.notice, /markers.*incomplete/);
  assert.deepEqual(writes, []);
  assert.equal(readFile(WEEKLY_NOTE), content);
});
