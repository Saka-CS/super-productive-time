'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.js');
const {
  createEnv,
  weeklyOnlyConfig,
  fivePeriodConfig,
  backup,
  task,
} = require('./helpers.js');

const WEEKLY_NOTE = '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md';
const DAILY_FOLDER = '99 - Meta/01 - Periodic Notes/Daily';
const DAILY_NOTE = `${DAILY_FOLDER}/2026-12-15.md`;
const NOW = '2026-12-14T10:00:00+03:00';

/** The triggering vault: Daily enabled with no folder, every other period off. */
function dailyWithoutFolder({ dailyEnabled = true } = {}) {
  return {
    daily: { enabled: dailyEnabled, format: 'YYYY-MM-DD', folder: '' },
    weekly: { enabled: false, format: 'gggg-[W]ww', folder: '' },
    monthly: { enabled: false, format: 'YYYY-MM', folder: '' },
    quarterly: { enabled: false, format: 'YYYY-[Q]Q', folder: '' },
    yearly: { enabled: false, format: 'YYYY', folder: '' },
  };
}

const ONE_AND_A_HALF_HOURS = `<!-- sp-hours:start -->
## Tracked hours

**Total: 1.50 h** - **Tracked days: 1 / 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.50 h | 100% |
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
    calendar: weeklyOnlyConfig(),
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
    calendar: weeklyOnlyConfig(),
    backups: { '2026-12-14_095500.json': backupWith(5400000) },
    files: { 'Journal/2026-W51.md': 'A journal entry.\n' },
  });

  const outcome = await createEngine(env).onNoteCreated('Journal/2026-W51.md');

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'not-in-period-folder');
  assert.equal(outcome.notice, null);
  assert.deepEqual(writes, []);
  assert.equal(readFile('Journal/2026-W51.md'), 'A journal entry.\n');
});

test('a fresh install with no folders is explained by a command and never writes on create', async () => {
  const { env, writes, readFile } = createEnv({
    now: NOW,
    backups: { '2026-12-14_095500.json': backupWith(5400000) },
    files: { [WEEKLY_NOTE]: '# Week 51\n' },
  });
  const engine = createEngine(env);

  const refresh = await engine.refreshNote(WEEKLY_NOTE);
  assert.equal(refresh.status, 'skipped');
  assert.equal(refresh.reason, 'no-usable-period');
  assert.match(refresh.notice, /no Weekly folder is set\. Set the Weekly folder in Super Productive Time settings/);

  const created = await engine.onNoteCreated(WEEKLY_NOTE);
  assert.equal(created.status, 'skipped');
  assert.equal(created.notice, null);

  assert.deepEqual(writes, []);
  assert.equal(readFile(WEEKLY_NOTE), '# Week 51\n');
});

test('with no snapshot a new note is left unchanged with a warning that nothing was added', async () => {
  const { env, readFile, writes } = createEnv({
    now: NOW,
    calendar: weeklyOnlyConfig(),
    backups: null,
    files: { [WEEKLY_NOTE]: '# Week 51\n' },
  });

  const outcome = await createEngine(env).onNoteCreated(WEEKLY_NOTE);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'no-renderable-data');
  assert.equal(
    outcome.notice,
    'Super Productive Time: 2026-W51 has no tracked hours or enabled details; nothing was added.',
  );
  assert.deepEqual(writes, []);
  assert.equal(readFile(WEEKLY_NOTE), '# Week 51\n');
});

test('on desktop, an unreadable backups directory is a no-op with an explanation', async () => {
  const { env, writes, readFile } = createEnv({
    now: NOW,
    calendar: weeklyOnlyConfig(),
    backups: {}, // capability exists, but there is no readable backup
    files: { [WEEKLY_NOTE]: '# Week 51\n' },
  });
  const engine = createEngine(env);

  const created = await engine.onNoteCreated(WEEKLY_NOTE);
  assert.equal(created.status, 'no-data');
  assert.equal(created.reason, 'no-readable-backup');
  assert.equal(
    created.notice,
    'Super Productive Time: no readable Super Productivity backup was found; the note was left ' +
      'unchanged. Choose your backup folder in Super Productive Time settings or use Detect, ' +
      'then try again.',
  );

  const refreshed = await engine.refreshNote(WEEKLY_NOTE);
  assert.equal(refreshed.status, 'no-data');
  assert.equal(
    refreshed.notice,
    'Super Productive Time: no hours snapshot is available; the note was left unchanged. ' +
      'Refresh on desktop after choosing your Super Productivity backup folder, or wait for ' +
      'sync on mobile.',
  );

  assert.deepEqual(writes, []);
  assert.equal(readFile(WEEKLY_NOTE), '# Week 51\n');
});

test('refresh with no snapshot leaves an existing block untouched instead of erasing it', async () => {
  const content = `Intro.\n\n${ONE_AND_A_HALF_HOURS}\n\nOutro.\n`;
  const { env, writes, readFile } = createEnv({
    now: NOW,
    calendar: weeklyOnlyConfig(),
    backups: null,
    files: { [WEEKLY_NOTE]: content },
  });

  const outcome = await createEngine(env).refreshNote(WEEKLY_NOTE);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'no-renderable-data');
  assert.equal(
    outcome.notice,
    'Super Productive Time: 2026-W51 has no tracked hours or enabled details; left the note unchanged.',
  );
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
    calendar: weeklyOnlyConfig(),
    backups: { '2026-12-14_095500.json': backupWith(7200000) },
    snapshot: staleSnapshot,
    files: { [WEEKLY_NOTE]: note },
  });
  await createEngine(desktop.env).refreshNote(WEEKLY_NOTE);

  assert.match(desktop.readFile(WEEKLY_NOTE), /\*\*Total: 2\.00 h\*\*/);
  const rebuilt = JSON.parse(desktop.snapshotText());
  assert.equal(rebuilt.sourceBackup, '2026-12-14_095500.json');
  assert.equal(rebuilt.generatedAt, NOW);
  assert.deepEqual(rebuilt.days, { '2026-12-14': { 'Draw A Box': 7200000 } });

  const mobile = createEnv({
    now: NOW,
    calendar: weeklyOnlyConfig(),
    backups: null,
    snapshot: staleSnapshot,
    files: { [WEEKLY_NOTE]: note },
  });
  const mobileOutcome = await createEngine(mobile.env).refreshNote(WEEKLY_NOTE);

  assert.match(mobile.readFile(WEEKLY_NOTE), /\*\*Total: 1\.00 h\*\*/);
  assert.match(mobileOutcome.notice, /snapshot 1 day old/);
  assert.deepEqual(mobile.snapshotWrites, []);
});

test('rendering uses the snapshot when the newest backup cannot be read', async () => {
  const snapshot = JSON.stringify({
    generatedAt: '2026-12-14T09:00:00+03:00',
    sourceBackup: '2026-12-14_090000.json',
    days: { '2026-12-14': { 'Draw A Box': 5400000 } },
  });
  const { env, readFile, snapshotText } = createEnv({
    now: NOW,
    calendar: weeklyOnlyConfig(),
    backups: { '2026-12-14_100000.json': '{ not json' },
    snapshot,
    files: { [WEEKLY_NOTE]: '' },
  });

  const outcome = await createEngine(env).refreshNote(WEEKLY_NOTE);

  assert.match(outcome.notice, /snapshot 1 hour old/);
  assert.equal(readFile(WEEKLY_NOTE), `${ONE_AND_A_HALF_HOURS}\n`);
  assert.equal(snapshotText(), snapshot);
});

test('incomplete markers are reported and never overwritten', async () => {
  const content = 'Intro.\n\n<!-- sp-hours:start -->\nstale\n';
  const { env, writes, readFile } = createEnv({
    now: NOW,
    calendar: weeklyOnlyConfig(),
    backups: null,
    snapshot: JSON.stringify({
      generatedAt: NOW,
      sourceBackup: '2026-12-14_100000.json',
      days: {},
    }),
    files: {
      [WEEKLY_NOTE]: content,
    },
  });

  const outcome = await createEngine(env).refreshNote(WEEKLY_NOTE);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'missing-end-marker');
  assert.match(outcome.notice, /markers.*incomplete/);
  assert.deepEqual(writes, []);
  assert.equal(readFile(WEEKLY_NOTE), content);
});

test('the triggering case names the missing Daily folder in this plugin settings', async () => {
  const content = '# 2026-12-15\n';
  const { env, writes, readFile } = createEnv({
    now: NOW,
    calendar: dailyWithoutFolder(),
    files: { [DAILY_NOTE]: content },
  });

  const outcome = await createEngine(env).refreshNote(DAILY_NOTE);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'no-usable-period');
  assert.equal(
    outcome.notice,
    "Super Productive Time: no Daily folder is set. " +
      'Set the Daily folder in Super Productive Time settings; nothing was written.',
  );
  assert.deepEqual(writes, []);
  assert.equal(readFile(DAILY_NOTE), content);
});

test('an inferred period switched off in this plugin points at this plugin settings', async () => {
  const calendar = dailyWithoutFolder({ dailyEnabled: false });
  calendar.daily.folder = DAILY_FOLDER;
  const { env, writes } = createEnv({
    now: NOW,
    calendar,
    files: { [DAILY_NOTE]: '# 2026-12-15\n' },
  });

  const outcome = await createEngine(env).refreshNote(DAILY_NOTE);

  assert.equal(outcome.reason, 'no-usable-period');
  assert.equal(
    outcome.notice,
    "Super Productive Time: Daily is switched off. " +
      'Turn Daily on in Super Productive Time settings; nothing was written.',
  );
  assert.deepEqual(writes, []);
});

test('a note whose period kind cannot be inferred gets the generic period guidance', async () => {
  const { env, writes } = createEnv({
    now: NOW,
    calendar: dailyWithoutFolder(),
    files: { 'Journal/entry.md': 'A journal entry.\n' },
  });

  const outcome = await createEngine(env).refreshNote('Journal/entry.md');

  assert.equal(outcome.reason, 'no-usable-period');
  assert.equal(
    outcome.notice,
    "Super Productive Time: this note isn't a periodic note because no periodic notes are " +
      'set up. Turn on the periods you use and set their folders and filename formats in ' +
      'Super Productive Time settings; nothing was written.',
  );
  assert.deepEqual(writes, []);
});

test('a basename matching several period kinds falls back to the generic message', async () => {
  const calendar = dailyWithoutFolder();
  calendar.daily.format = 'YYYY-MM';
  calendar.monthly.format = 'YYYY-MM';
  const { env } = createEnv({
    now: NOW,
    calendar,
    files: { 'Journal/2026-12.md': 'A note.\n' },
  });

  const outcome = await createEngine(env).refreshNote('Journal/2026-12.md');

  assert.equal(outcome.reason, 'no-usable-period');
  assert.equal(
    outcome.notice,
    "Super Productive Time: this note isn't a periodic note because no periodic notes are " +
      'set up. Turn on the periods you use and set their folders and filename formats in ' +
      'Super Productive Time settings; nothing was written.',
  );
});

test('a switched-off period is named even while other periods are usable', async () => {
  const calendar = fivePeriodConfig();
  calendar.daily.enabled = false;
  // Outside every usable folder, and inside a usable period's folder.
  for (const path of [DAILY_NOTE, `${WEEKLY_NOTE.slice(0, WEEKLY_NOTE.lastIndexOf('/'))}/2026-12-14.md`]) {
    const { env, writes } = createEnv({ now: NOW, calendar, files: { [path]: 'A day.\n' } });

    const outcome = await createEngine(env).refreshNote(path);

    assert.equal(outcome.reason, 'no-usable-period', path);
    assert.equal(
      outcome.notice,
      'Super Productive Time: Daily is switched off. ' +
        'Turn Daily on in Super Productive Time settings; nothing was written.',
      path,
    );
    assert.deepEqual(writes, [], path);
  }
});

test('a missing folder is named even while other periods are usable', async () => {
  const calendar = fivePeriodConfig();
  calendar.daily.folder = '';
  const { env, writes } = createEnv({ now: NOW, calendar, files: { [DAILY_NOTE]: 'A day.\n' } });

  const outcome = await createEngine(env).refreshNote(DAILY_NOTE);

  assert.equal(outcome.reason, 'no-usable-period');
  assert.equal(
    outcome.notice,
    'Super Productive Time: no Daily folder is set. ' +
      'Set the Daily folder in Super Productive Time settings; nothing was written.',
  );
  assert.deepEqual(writes, []);
});

test('a note outside the folders names the inferred period folder when unambiguous', async () => {
  const { env, writes } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    files: { 'Journal/2026-12-14.md': 'A daily note.\n' },
  });

  const outcome = await createEngine(env).refreshNote('Journal/2026-12-14.md');

  assert.equal(outcome.reason, 'not-in-period-folder');
  assert.equal(
    outcome.notice,
    "Super Productive Time: this Daily note isn't inside the Daily folder. " +
      'Move it into the Daily folder or change the Daily folder in Super ' +
      'Productive Time settings; nothing was written.',
  );
  assert.deepEqual(writes, []);
});

test('a note outside the folders with an unknown period kind stays generic', async () => {
  const { env } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    files: { 'Journal/notes.md': 'Notes.\n' },
  });

  const outcome = await createEngine(env).refreshNote('Journal/notes.md');

  assert.equal(outcome.reason, 'not-in-period-folder');
  assert.equal(
    outcome.notice,
    "Super Productive Time: this note isn't a periodic note: it isn't inside a configured " +
      'periodic-notes folder. Move it into a configured folder or set its folder in Super ' +
      'Productive Time settings; nothing was written.',
  );
});

test('a wrong title in one period folder names that period filename format', async () => {
  const { env, writes } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    files: { [`${DAILY_FOLDER}/2026-12-14-extra.md`]: 'Bad title.\n' },
  });

  const outcome = await createEngine(env).refreshNote(`${DAILY_FOLDER}/2026-12-14-extra.md`);

  assert.equal(outcome.reason, 'title-does-not-match-format');
  assert.equal(
    outcome.notice,
    "Super Productive Time: this note's title doesn't match the " +
      'Daily filename format (YYYY-MM-DD). Rename the note to match that format or change the ' +
      'format in Super Productive Time settings; nothing was written.',
  );
  assert.deepEqual(writes, []);
});

test('a wrong title inside several period folders stays generic', async () => {
  const calendar = fivePeriodConfig();
  calendar.monthly.folder = DAILY_FOLDER;
  const path = `${DAILY_FOLDER}/not-a-date.md`;
  const { env } = createEnv({ now: NOW, calendar, files: { [path]: 'Bad title.\n' } });

  const outcome = await createEngine(env).refreshNote(path);

  assert.equal(outcome.reason, 'title-does-not-match-format');
  assert.equal(
    outcome.notice,
    "Super Productive Time: this note isn't a periodic note: its title doesn't match the " +
      'configured filename format. Rename the note to match the format or change it in ' +
      'Super Productive Time settings; nothing was written.',
  );
});

test('an unexpected decoration failure keeps the consequence and logs the error', async (t) => {
  for (const action of ['refresh', 'create']) {
    const logged = t.mock.method(console, 'error', () => {});
    const { env, writes } = createEnv({
      now: NOW,
      calendar: weeklyOnlyConfig(),
      files: { [WEEKLY_NOTE]: '# Week 51\n' },
    });
    env.vault.read = async () => {
      throw new Error('the vault read exploded');
    };

    const engine = createEngine(env);
    const outcome =
      action === 'refresh'
        ? await engine.refreshNote(WEEKLY_NOTE)
        : await engine.onNoteCreated(WEEKLY_NOTE);

    assert.equal(outcome.status, 'error', action);
    assert.equal(outcome.reason, 'unexpected-error', action);
    assert.equal(outcome.changed, false, action);
    assert.equal(
      outcome.notice,
      'Super Productive Time: the hours block could not be written; nothing was changed. ' +
        'Try again.',
      action,
    );
    assert.deepEqual(
      logged.mock.calls.map((call) => call.arguments.map((a) => a.message || a)),
      [['Super Productive Time: writing the hours block', 'the vault read exploded']],
      action,
    );
    logged.mock.restore();
    assert.deepEqual(writes, [], action);
  }
});

test('a non-Markdown note is explained with a way forward and nothing written', async () => {
  const { env, writes, readFile } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    files: { 'Journal/2026-12-14.txt': 'Plain text.\n' },
  });

  const outcome = await createEngine(env).refreshNote('Journal/2026-12-14.txt');

  assert.equal(outcome.reason, 'not-a-markdown-note');
  assert.equal(
    outcome.notice,
    "Super Productive Time: this note isn't a periodic note because it isn't a Markdown (.md) " +
      'file. Open a Markdown note and try again; nothing was written.',
  );
  assert.deepEqual(writes, []);
  assert.equal(readFile('Journal/2026-12-14.txt'), 'Plain text.\n');
});
