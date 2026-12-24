'use strict';

// Setup health: the read-only view model at the top of the settings tab's
// General page. One headline, the snapshot, the backups and every period at a
// glance, and each problem with the action that fixes it. Nothing here builds
// a snapshot, detects backups or writes anything.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.ts');
const { createDefaultSettings } = require('../src/settings.ts');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const NOW = '2026-12-20T10:00:00+03:00';
const HOME = '/home/person';
const DETECTED = `${HOME}/.config/superProductivity/backups`;
const MANUAL = '/srv/sp-backups';

function snapshot() {
  return JSON.stringify({
    generatedAt: '2026-12-20T09:48:00+03:00',
    sourceBackup: '2026-12-20_094800.json',
    days: {
      '2026-12-13': { 'Draw A Box': 3600000 },
      '2026-12-14': { Inbox: 5400000 },
      '2026-12-15': { Inbox: 1800000 },
    },
    activity: {
      '2026-12-16': { focusSessions: 2, tasksDone: 1, tasksCreated: 0 },
    },
  });
}

/** A fake local profile: directory path → { filename: content }. */
function profile(dirs = {}) {
  return {
    platform: 'linux',
    home: HOME,
    env: {},
    async listDir(directory) {
      if (!dirs[directory]) {
        const error = new Error(`ENOENT: no such file or directory, scandir '${directory}'`);
        error.code = 'ENOENT';
        throw error;
      }
      return Object.keys(dirs[directory]);
    },
    async readFile(directory, name) {
      return dirs[directory][name];
    },
    async stat() {
      return { mtimeMs: 0 };
    },
  };
}

const BACKUP = '{"task":{"ids":[],"entities":{}},"project":{"ids":[],"entities":{}}}';

/**
 * A desktop with Super Productivity's backups where detection looks, unless
 * `backupsFound` is false; `dirs` replaces what the disk holds. `calendar` and
 * `snapshot` default to a working setup.
 */
function desktop({
  backupsFound = true,
  calendar = fivePeriodConfig(),
  snapshotText = snapshot(),
  settings,
  dirs = backupsFound ? { [DETECTED]: { '2026-12-20_094800.json': BACKUP } } : {},
} = {}) {
  const created = createEnv({
    now: NOW,
    backups: {},
    calendar,
    settings,
    snapshot: snapshotText,
  });
  created.env.discovery = () => profile(dirs);
  return created;
}

/** A phone: no filesystem, so the snapshot can only arrive through sync. */
function mobile({ calendar = fivePeriodConfig(), snapshotText = snapshot(), settings } = {}) {
  return createEnv({ now: NOW, backups: null, calendar, settings, snapshot: snapshotText });
}

function byPeriod(health) {
  return Object.fromEntries(health.periods.map((entry) => [entry.period, entry]));
}

test('a working setup is "Everything is set up" with the snapshot, backups and periods at a glance', async () => {
  const { env, writes, snapshotWrites } = desktop();

  const health = await createEngine(env).setupHealth();

  assert.equal(health.kind, 'ok');
  assert.equal(health.headline, 'Everything is set up');
  assert.deepEqual(health.problems, []);

  assert.equal(health.snapshot.available, true);
  assert.equal(health.snapshot.built, 'Snapshot built 12 minutes ago');
  assert.equal(health.snapshot.trackedDays, 3);
  assert.equal(health.snapshot.activityDays, 4);
  assert.equal(health.snapshot.kind, 'ok');

  assert.equal(health.backups.kind, 'ok');
  assert.equal(health.backups.value, DETECTED);
  assert.equal(health.backups.detail, 'Detected automatically');

  const periods = byPeriod(health);
  assert.deepEqual(
    health.periods.map((entry) => entry.period),
    ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'],
  );
  assert.deepEqual(
    { state: periods.daily.state, kind: periods.daily.kind, text: periods.daily.text },
    { state: 'set-up', kind: 'ok', text: 'Set up' },
  );
  assert.deepEqual(
    { state: periods.quarterly.state, kind: periods.quarterly.kind, text: periods.quarterly.text },
    { state: 'off', kind: 'off', text: 'Off' },
  );
  assert.equal(periods.daily.label, 'Daily notes');

  assert.equal(health.canRebuild, true);
  assert.deepEqual(writes, []);
  assert.deepEqual(snapshotWrites, []);
});

test('a manually set backups folder says so', async () => {
  const { env } = desktop({ settings: { ...createDefaultSettings(), backupsDir: DETECTED } });

  const health = await createEngine(env).setupHealth();

  assert.equal(health.kind, 'ok');
  assert.equal(health.backups.value, DETECTED);
  assert.equal(health.backups.detail, 'Set manually');
});

test('backups not found with a snapshot still serving notes is one thing that needs attention, fixed by Detect', async () => {
  const { env } = desktop({ backupsFound: false });

  const health = await createEngine(env).setupHealth();

  assert.equal(health.kind, 'warn');
  assert.equal(health.headline, '1 thing needs attention');
  assert.equal(health.backups.kind, 'warn');
  assert.equal(health.backups.value, 'Not found');
  assert.deepEqual(health.problems, [
    {
      kind: 'warn',
      text: 'No Super Productivity backups were found in the known locations, so the snapshot (12 minutes old) is not refreshed.',
      action: { id: 'detect', label: 'Detect' },
    },
  ]);
});

test('a manual backups folder that cannot be used names the folder and why', async () => {
  const { env } = desktop({
    settings: { ...createDefaultSettings(), backupsDir: MANUAL },
  });

  const health = await createEngine(env).setupHealth();

  assert.equal(health.backups.value, MANUAL);
  assert.equal(health.problems.length, 1);
  assert.equal(
    health.problems[0].text,
    `The backups folder ${MANUAL} could not be used (the configured backups directory does not exist), ` +
      'so the snapshot (12 minutes old) is not refreshed.',
  );
  assert.equal(health.problems[0].action.id, 'detect');
});

/** JSON files that are damaged, or not Super Productivity's. */
const UNREADABLE = { 'a.json': 'not json', 'b.json': '[]', 'c.json': '{"task":', 'd.json': '{}' };

test('a manual backups folder without a readable backup is a problem, and Rebuild keeps the snapshot', async () => {
  const { env, snapshotText } = desktop({
    dirs: { [MANUAL]: UNREADABLE },
    settings: { ...createDefaultSettings(), backupsDir: MANUAL },
  });
  const engine = createEngine(env);

  const health = await engine.setupHealth();

  assert.equal(health.kind, 'warn');
  assert.equal(health.headline, '1 thing needs attention');
  assert.equal(health.backups.available, false);
  assert.equal(health.backups.value, MANUAL);
  assert.equal(health.backups.detail, 'Set manually, cannot be used');
  assert.deepEqual(health.problems, [
    {
      kind: 'warn',
      text:
        `The backups folder ${MANUAL} could not be used (none of its JSON files is a readable ` +
        'Super Productivity backup), so the snapshot (12 minutes old) is not refreshed.',
      action: { id: 'detect', label: 'Detect' },
    },
  ]);

  const built = await engine.rebuildSnapshot();
  assert.equal(built.reason, 'no-readable-backup');
  assert.equal(snapshotText(), snapshot());
});

test('no readable backup and no snapshot means "Nothing is being written", and Rebuild is not offered', async () => {
  const { env } = desktop({
    dirs: { [MANUAL]: UNREADABLE },
    settings: { ...createDefaultSettings(), backupsDir: MANUAL },
    snapshotText: null,
  });

  const health = await createEngine(env).setupHealth();

  assert.equal(health.headline, 'Nothing is being written');
  assert.deepEqual(
    health.problems.map((problem) => problem.action && problem.action.id),
    ['detect', null],
  );
});

test('known locations holding only unreadable files are told apart from finding nothing', async () => {
  const { env } = desktop({ dirs: { [DETECTED]: UNREADABLE } });

  const health = await createEngine(env).setupHealth();

  assert.equal(health.backups.value, 'Not found');
  assert.equal(health.backups.detail, 'No readable backup in the usual places');
  assert.deepEqual(health.problems, [
    {
      kind: 'warn',
      text:
        'No Super Productivity backups were found (the known locations hold only unreadable ' +
        'files), so the snapshot (12 minutes old) is not refreshed.',
      action: { id: 'detect', label: 'Detect' },
    },
  ]);
});

test('a damaged backup beside a readable one is not a problem', async () => {
  const { env } = desktop({
    dirs: { [DETECTED]: { '2026-12-20_094800.json': BACKUP, '2026-12-20_095300.json': '{"task":' } },
  });

  const health = await createEngine(env).setupHealth();

  assert.equal(health.headline, 'Everything is set up');
  assert.deepEqual(health.problems, []);
});

test('no backups and no snapshot means "Nothing is being written", fixed by Detect alone', async () => {
  const { env } = desktop({ backupsFound: false, snapshotText: null });

  const health = await createEngine(env).setupHealth();

  assert.equal(health.kind, 'error');
  assert.equal(health.headline, 'Nothing is being written');
  assert.equal(health.snapshot.available, false);
  assert.equal(health.snapshot.built, 'No snapshot yet');
  assert.equal(health.snapshot.kind, 'error');
  assert.equal(health.snapshot.trackedDays, 0);
  assert.deepEqual(health.problems, [
    {
      kind: 'error',
      text: 'No Super Productivity backups were found in the known locations, so no snapshot can be built.',
      action: { id: 'detect', label: 'Detect' },
    },
    {
      kind: 'error',
      text: 'There is no snapshot yet, so no note gets an hours block.',
      action: null,
    },
  ]);
});

test('no snapshot while backups are found needs attention, fixed by Rebuild', async () => {
  const { env } = desktop({ snapshotText: null });

  const health = await createEngine(env).setupHealth();

  assert.equal(health.kind, 'warn');
  assert.equal(health.snapshot.kind, 'warn');
  assert.equal(health.headline, '1 thing needs attention');
  assert.deepEqual(health.problems, [
    {
      kind: 'warn',
      text: 'There is no snapshot yet. Rebuild it now, or it is built when a note is refreshed.',
      action: { id: 'rebuild', label: 'Rebuild' },
    },
  ]);
});

test('an unreadable snapshot file is reported as such', async () => {
  const { env } = desktop({ backupsFound: false, snapshotText: '{not json' });

  const health = await createEngine(env).setupHealth();

  assert.equal(health.kind, 'error');
  assert.equal(
    health.problems[1].text,
    'The snapshot file could not be read, so no note gets an hours block.',
  );
  assert.equal(health.problems[1].action, null);
});

test('a period on without a folder is "No folder", and Set folder names that period', async () => {
  const calendar = fivePeriodConfig();
  calendar.weekly.folder = '';
  calendar.monthly.folder = '';
  const { env } = desktop({ calendar });

  const health = await createEngine(env).setupHealth();

  assert.equal(health.kind, 'warn');
  assert.equal(health.headline, '2 things need attention');
  const periods = byPeriod(health);
  assert.deepEqual(
    { state: periods.weekly.state, kind: periods.weekly.kind, text: periods.weekly.text },
    { state: 'no-folder', kind: 'warn', text: 'No folder' },
  );
  assert.deepEqual(health.problems, [
    {
      kind: 'warn',
      text: 'Weekly notes are on but have no folder, so none is written.',
      action: { id: 'set-folder', label: 'Set folder', period: 'weekly' },
    },
    {
      kind: 'warn',
      text: 'Monthly notes are on but have no folder, so none is written.',
      action: { id: 'set-folder', label: 'Set folder', period: 'monthly' },
    },
  ]);
});

test('a period whose filename format cannot name a note is offered Set format', async () => {
  const calendar = fivePeriodConfig();
  calendar.daily.format = '';
  const { env } = desktop({ calendar });

  const health = await createEngine(env).setupHealth();

  assert.equal(byPeriod(health).daily.state, 'bad-format');
  assert.deepEqual(health.problems, [
    {
      kind: 'warn',
      text: 'Daily notes are on but none is written: no Daily filename format is set.',
      action: { id: 'set-format', label: 'Set format', period: 'daily' },
    },
  ]);
});

test('no period turned on is a warning with an action that turns one on', async () => {
  const calendar = fivePeriodConfig();
  for (const config of Object.values(calendar)) config.enabled = false;
  const { env } = desktop({ calendar });

  const health = await createEngine(env).setupHealth();

  assert.equal(health.kind, 'warn');
  assert.equal(health.headline, '1 thing needs attention');
  assert.ok(health.periods.every((entry) => entry.state === 'off'));
  assert.deepEqual(health.problems, [
    {
      kind: 'warn',
      text: 'No period is turned on, so no note gets an hours block.',
      action: { id: 'turn-on', label: 'Turn one on' },
    },
  ]);
});

test('on mobile the backups line says the snapshot arrives through sync, and nothing offers Rebuild or Detect', async () => {
  const { env } = mobile();

  const health = await createEngine(env).setupHealth();

  assert.equal(health.kind, 'ok');
  assert.equal(health.headline, 'Everything is set up');
  assert.equal(health.canRebuild, false);
  assert.equal(health.canDetect, false);
  assert.equal(health.backups.kind, 'ok');
  assert.equal(health.backups.value, 'Not used on this device');
  assert.equal(health.backups.detail, 'The snapshot arrives through plugin-folder sync');
});

test('on mobile without a snapshot nothing is written, and no action is offered that cannot run there', async () => {
  const calendar = fivePeriodConfig();
  calendar.weekly.folder = '';
  const { env } = mobile({
    snapshotText: null,
    calendar,
    settings: { ...createDefaultSettings(), backupsDir: MANUAL },
  });

  const health = await createEngine(env).setupHealth();

  assert.equal(health.kind, 'error');
  assert.equal(health.headline, 'Nothing is being written');
  assert.equal(health.backups.value, 'Not used on this device');
  assert.deepEqual(health.problems[0], {
    kind: 'error',
    text: 'There is no snapshot yet, so no note gets an hours block. It arrives through plugin-folder sync.',
    action: null,
  });
  const ids = health.problems.map((problem) => problem.action && problem.action.id);
  assert.deepEqual(ids, [null, 'set-folder']);
});

test('an ISO-week weekly format keeps the hint that fixes it', async () => {
  const calendar = fivePeriodConfig();
  calendar.weekly.format = 'GGGG-[W]WW';
  const { env } = desktop({ calendar });

  const health = await createEngine(env).setupHealth();

  assert.deepEqual(health.problems, [
    {
      kind: 'warn',
      text:
        'Weekly notes are on but none is written: the weekly filename format "GGGG-[W]WW" can ' +
        'produce mismatching dates. ' +
        'Use gggg-[W]ww here and in the tool that creates your weekly notes.',
      readMore: 'https://github.com/Saka-CS/super-productive-time/blob/master/docs/filename-formats.md',
      action: { id: 'set-format', label: 'Set format', period: 'weekly' },
    },
  ]);
});

test('the snapshot facts name where the snapshot file lives', async () => {
  const { env } = desktop();

  const health = await createEngine(env).setupHealth();

  assert.equal(health.snapshot.path, env.snapshotFile.path);
});
