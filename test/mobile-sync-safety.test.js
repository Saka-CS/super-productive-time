'use strict';

// Mobile rendering and sync safety.
//
// A phone cannot read Super Productivity's backups (and may have no desktop
// filesystem at all). Rendering therefore reads only the snapshot already in
// the vault. These tests assert what a person sees in notes and what the
// plugin reports, never internal helpers.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.js');
const { createEnv, fivePeriodConfig, backup, task } = require('./helpers.js');

const SNAPSHOT_PATH = 'super-productive-time/snapshot.json';
const NOW = '2026-12-14T10:00:00+03:00';
const HOUR = 60 * 60 * 1000;

const START = '<!-- sp-hours:start -->';
const END = '<!-- sp-hours:end -->';

const NO_TIME_BLOCK = `${START}
## Tracked hours

No tracked time.
${END}`;

const PERIOD_NOTES = {
  daily: '99 - Meta/01 - Periodic Notes/Daily/2026-12-14.md',
  weekly: '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md',
  monthly: '99 - Meta/01 - Periodic Notes/Monthly/2026-12.md',
  quarterly: '99 - Meta/01 - Periodic Notes/Quarterly/2026-Q4.md',
  yearly: '99 - Meta/01 - Periodic Notes/Yearly/2026.md',
};

// One tracked day in every period, with two projects so the tables are not
// trivially single-row.
const DAYS = {
  '2026-01-10': { 'Draw A Box': 2 * HOUR },
  '2026-10-05': { Inbox: 3 * HOUR },
  '2026-12-13': { 'Draw A Box': 1 * HOUR },
  '2026-12-14': { 'Draw A Box': 1.5 * HOUR, Inbox: 0.5 * HOUR },
};

function snapshot(generatedAt = '2026-12-14T09:00:00+03:00') {
  return JSON.stringify({ generatedAt, sourceBackup: '2026-12-14_090000.json', days: DAYS });
}

/** The same data as DAYS, as Super Productivity would have it in a backup. */
function backupWithDays() {
  return backup({
    projects: { P1: 'Draw A Box' },
    task: [
      task('p1', {
        projectId: 'P1',
        timeSpentOnDay: {
          '2026-01-10': 2 * HOUR,
          '2026-12-13': 1 * HOUR,
          '2026-12-14': 1.5 * HOUR,
        },
      }),
      task('inbox', {
        projectId: 'INBOX_PROJECT',
        timeSpentOnDay: {
          '2026-10-05': 3 * HOUR,
          '2026-12-14': 0.5 * HOUR,
        },
      }),
    ],
  });
}

function noteFiles(content = '') {
  return Object.fromEntries(Object.values(PERIOD_NOTES).map((path) => [path, content]));
}

function mobileEnv(extra = {}) {
  return createEnv({
    now: NOW,
    desktop: false,
    backups: null,
    cp: fivePeriodConfig({ withQuarterly: true }),
    files: { ...noteFiles(), ...extra.files },
    ...extra,
  });
}

test('mobile creating a note in each of the five periods writes the markers and says there is no tracked time', async () => {
  const files = noteFiles();
  const { env, readFile, writes } = createEnv({
    now: NOW,
    desktop: false,
    backups: null,
    cp: fivePeriodConfig({ withQuarterly: true }),
    files,
  });
  // Literally no filesystem capability: not even a getter to call.
  delete env.backups;
  const engine = createEngine(env);

  for (const [period, path] of Object.entries(PERIOD_NOTES)) {
    const outcome = await engine.onNoteCreated(path);

    assert.equal(outcome.status, 'written', period);
    assert.equal(outcome.period, period);
    assert.match(outcome.notice, /no hours snapshot available/, period);
    assert.equal(readFile(path), `${NO_TIME_BLOCK}\n`, period);
    assert.match(readFile(path), /<!-- sp-hours:start -->/, period);
    assert.match(readFile(path), /No tracked time\./, period);
  }

  assert.deepEqual(
    writes.map((write) => write.path).sort(),
    Object.values(PERIOD_NOTES).sort(),
  );
});

test('mobile refresh with an existing block and no snapshot names it and says how to get one', async () => {
  const content = `Intro.\n\n${NO_TIME_BLOCK}\n\nOutro.\n`;
  const { env, readFile, writes } = mobileEnv({
    files: { [PERIOD_NOTES.daily]: content },
  });

  const outcome = await createEngine(env).refreshNote(PERIOD_NOTES.daily);

  assert.equal(outcome.status, 'no-data');
  assert.equal(outcome.changed, false);
  assert.equal(
    outcome.notice,
    'Super Productive Time: no hours snapshot is available; left the existing block in ' +
      '2026-12-14 unchanged. Refresh on desktop or wait for sync.',
  );
  assert.deepEqual(writes, [], 'nothing may be written without a snapshot');
  assert.equal(readFile(PERIOD_NOTES.daily), content);
});

test('given the same snapshot, mobile and desktop render byte-identical blocks in all five periods', async () => {
  const desktop = createEnv({
    now: NOW,
    desktop: true,
    cp: fivePeriodConfig({ withQuarterly: true }),
    backups: { '2026-12-14_095500.json': backupWithDays() },
    files: noteFiles('---\ntags: journal\n---\n'),
  });
  const mobile = createEnv({
    now: NOW,
    desktop: false,
    backups: null,
    cp: fivePeriodConfig({ withQuarterly: true }),
    files: {
      ...noteFiles('---\ntags: journal\n---\n'),
      [SNAPSHOT_PATH]: snapshot(),
    },
  });
  const desktopEngine = createEngine(desktop.env);
  const mobileEngine = createEngine(mobile.env);

  for (const [period, path] of Object.entries(PERIOD_NOTES)) {
    const onDesktop = await desktopEngine.onNoteCreated(path);
    const onMobile = await mobileEngine.onNoteCreated(path);

    assert.equal(onDesktop.status, 'written', period);
    assert.equal(onMobile.status, 'written', period);
    assert.equal(mobile.readFile(path), desktop.readFile(path), period);

    const content = mobile.readFile(path);
    assert.match(content, /<!-- sp-hours:start -->/, period);
    assert.match(content, /\*\*Total:/, period);
    assert.notEqual(
      content,
      `---\ntags: journal\n---\n${NO_TIME_BLOCK}\n`,
      period,
    );
  }

  assert.ok(desktop.writesTo(SNAPSHOT_PATH).length >= 1);
  assert.deepEqual(mobile.writesTo(SNAPSHOT_PATH), []);
});

test('the shared rendering path never touches the backups capability on mobile', async () => {
  const { env, readFile } = createEnv({
    now: NOW,
    desktop: false,
    backups: null,
    cp: fivePeriodConfig({ withQuarterly: true }),
    files: { ...noteFiles(), [SNAPSHOT_PATH]: snapshot() },
  });

  let touched = 0;
  Object.defineProperty(env, 'backups', {
    configurable: true,
    get() {
      touched += 1;
      throw new Error('the filesystem capability was touched on mobile');
    },
  });

  const engine = createEngine(env);

  for (const path of Object.values(PERIOD_NOTES)) {
    const outcome = await engine.onNoteCreated(path);
    assert.equal(outcome.status, 'written', path);
    assert.match(readFile(path), /\*\*Total:/, path);
  }

  const refreshed = await engine.refreshNote(PERIOD_NOTES.daily);
  assert.equal(refreshed.status, 'unchanged');
  const today = await engine.refreshToday();
  assert.equal(today.failed, 0);
  const all = await engine.refreshAll();
  assert.equal(all.failed, 0);
  const status = await engine.status();
  assert.equal(status.available, true);

  assert.equal(touched, 0, 'mobile must never call env.backups()');
});

test('rendering from a synced snapshot reports its age so staleness is visible', async () => {
  const age = 3 * 24 * HOUR;
  const { env, readFile } = createEnv({
    now: NOW,
    desktop: false,
    backups: null,
    cp: fivePeriodConfig({ withQuarterly: true }),
    files: {
      ...noteFiles('---\ntags: journal\n---\n'),
      [SNAPSHOT_PATH]: snapshot('2026-12-11T10:00:00+03:00'),
    },
  });
  const engine = createEngine(env);

  const created = await engine.onNoteCreated(PERIOD_NOTES.daily);
  assert.equal(created.status, 'written');
  assert.equal(created.snapshot.ageMs, age);
  assert.match(created.notice, /snapshot 3 days old/);

  const refreshed = await engine.refreshNote(PERIOD_NOTES.daily);
  assert.equal(refreshed.status, 'unchanged');
  assert.equal(refreshed.snapshot.ageMs, age);
  assert.match(refreshed.notice, /snapshot 3 days old/);

  const bulk = await engine.refreshToday();
  assert.equal(bulk.failed, 0);
  assert.match(bulk.notice, /snapshot 3 days old/);
  assert.match(readFile(PERIOD_NOTES.daily), /\*\*Total: 2\.00 h\*\*/);
});

test('a note that already has markers, as one that arrived by sync would, is never written by the creation listener', async () => {
  const synced = [
    '---',
    'tags: journal',
    '---',
    START,
    '## Tracked hours',
    '',
    '**Total: 0.50 h**',
    END,
    '',
    'Journal text that must stay.',
    '',
  ].join('\n');
  const { env, readFile, writes } = createEnv({
    now: NOW,
    desktop: true,
    cp: fivePeriodConfig({ withQuarterly: true }),
    // A fresher desktop backup is available; the stale synced block must win.
    backups: { '2026-12-14_095500.json': backupWithDays() },
    files: { [PERIOD_NOTES.daily]: synced },
  });

  const outcome = await createEngine(env).onNoteCreated(PERIOD_NOTES.daily);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'already-has-markers');
  assert.equal(outcome.changed, false);
  assert.deepEqual(writes, [], 'the write function must never be called');
  assert.equal(readFile(PERIOD_NOTES.daily), synced);
});

test('a note with one malformed marker is reported and left byte for byte alone on create', async () => {
  const malformed = 'Intro.\n\n<!-- sp-hours:start -->\nstale numbers\n';
  const { env, readFile, writes } = createEnv({
    now: NOW,
    desktop: false,
    backups: null,
    cp: fivePeriodConfig({ withQuarterly: true }),
    files: {
      [PERIOD_NOTES.daily]: malformed,
      [SNAPSHOT_PATH]: snapshot(),
    },
  });

  const outcome = await createEngine(env).onNoteCreated(PERIOD_NOTES.daily);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'missing-end-marker');
  assert.equal(outcome.changed, false);
  assert.match(outcome.notice, /markers.*incomplete/);
  assert.deepEqual(writes, []);
  assert.equal(readFile(PERIOD_NOTES.daily), malformed);
});

test('creating a second note in the same period, and re-firing create for either, is idempotent', async () => {
  const first = PERIOD_NOTES.daily;
  const second = '99 - Meta/01 - Periodic Notes/Daily/2026-12-13.md';
  const { env, readFile, writes } = createEnv({
    now: NOW,
    desktop: false,
    backups: null,
    cp: fivePeriodConfig({ withQuarterly: true }),
    files: {
      [first]: '',
      [second]: '',
      [SNAPSHOT_PATH]: snapshot(),
    },
  });
  const engine = createEngine(env);

  const firstWrite = await engine.onNoteCreated(first);
  const secondWrite = await engine.onNoteCreated(second);
  assert.equal(firstWrite.status, 'written');
  assert.equal(secondWrite.status, 'written');
  assert.equal(writes.length, 2);

  const firstContent = readFile(first);
  const secondContent = readFile(second);

  const firstAgain = await engine.onNoteCreated(first);
  const secondAgain = await engine.onNoteCreated(second);

  assert.equal(firstAgain.status, 'skipped');
  assert.equal(secondAgain.status, 'skipped');
  assert.equal(firstAgain.reason, 'already-has-markers');
  assert.equal(secondAgain.reason, 'already-has-markers');
  assert.equal(writes.length, 2, 're-firing create must not write again');
  assert.equal(readFile(first), firstContent);
  assert.equal(readFile(second), secondContent);
  assert.match(firstContent, /\*\*Total: 2\.00 h\*\*/);
  assert.match(secondContent, /\*\*Total: 1\.00 h\*\*/);
});
