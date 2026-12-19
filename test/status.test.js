'use strict';

// The read-only status the settings page shows: what snapshot exists, how old
// it is, how many days it holds, and which periods can be decorated. Nothing
// here builds a snapshot or reads Super Productivity's backups.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.js');
const { createDefaultSettings } = require('../src/settings.js');
const { createEnv, fivePeriodConfig } = require('./helpers.js');
const { snapshotUnavailableText } = require('../src/diagnosis.js');

const NOW = '2026-12-20T10:00:00+03:00';
// Wherever the environment's snapshot file says it lives is what status shows.
const SNAPSHOT_PATH = '.config-profile/plugins/super-productive-time/snapshot.json';

function snapshot(overrides = {}) {
  return JSON.stringify({
    generatedAt: '2026-12-20T08:00:00+03:00',
    sourceBackup: '2026-12-20_080000.json',
    days: {
      '2026-12-13': { 'Draw A Box': 3600000 },
      '2026-12-14': { Inbox: 5400000 },
      '2026-12-20': { Inbox: 0 },
    },
    ...overrides,
  });
}

test('status reports the snapshot path, age, tracked-day count and every period', async () => {
  const { env, writes } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    settings: createDefaultSettings(),
    snapshotPath: SNAPSHOT_PATH,
    snapshot: snapshot(),
  });

  const status = await createEngine(env).status();

  assert.equal(status.snapshotPath, SNAPSHOT_PATH);
  assert.equal(status.available, true);
  assert.equal(status.generatedAt, '2026-12-20T08:00:00+03:00');
  assert.equal(status.sourceBackup, '2026-12-20_080000.json');
  assert.equal(status.ageMs, 2 * 60 * 60 * 1000);
  assert.equal(status.age, '2 hours old');
  assert.equal(status.trackedDays, 2);
  assert.equal(status.reason, null);

  const periods = Object.fromEntries(status.periods.map((entry) => [entry.series, entry]));
  assert.equal(periods.daily.configured, true);
  assert.equal(periods.daily.reason, null);
  for (const entry of status.periods) {
    assert.equal(
      Object.hasOwn(entry, 'enabled'),
      false,
      `${entry.series} must not publish an internal enabled flag`,
    );
  }
  assert.equal(periods.weekly.configured, true);
  assert.equal(periods.monthly.configured, true);
  assert.equal(periods.quarterly.configured, false);
  assert.equal(periods.quarterly.reason, 'disabled-in-calendar-plus');
  assert.match(periods.quarterly.reasonText, /Calendar Plus/i);
  assert.equal(periods.yearly.configured, true);

  assert.deepEqual(writes, []);
});

test('period status rows carry the shared cause and hint with their period label', async () => {
  const cases = [
    {
      reason: 'calendar-plus-missing',
      series: 'daily',
      cp: () => null,
      settings: () => createDefaultSettings(),
      text:
        'Calendar Plus is not installed or enabled. ' +
        'Install and enable Calendar Plus, then reload Obsidian.',
    },
    {
      reason: 'disabled-in-calendar-plus',
      series: 'quarterly',
      cp: () => fivePeriodConfig(),
      settings: () => createDefaultSettings(),
      text: 'Quarterly is disabled in Calendar Plus. Enable Quarterly in Calendar Plus settings.',
    },
    {
      reason: 'empty-folder',
      series: 'weekly',
      cp: () => {
        const config = fivePeriodConfig();
        config.weekly.folder = '';
        return config;
      },
      settings: () => createDefaultSettings(),
      text:
        'no Weekly folder is set in Calendar Plus. ' +
        'Set the Weekly folder in Calendar Plus settings.',
    },
    {
      reason: 'same-folder-as-daily',
      series: 'secondDaily',
      cp: () => {
        const config = fivePeriodConfig();
        config.secondDaily = {
          enabled: true,
          format: 'YYYY-MM-DD',
          folder: config.daily.folder,
          template: '',
        };
        return config;
      },
      settings: () => createDefaultSettings(),
      text:
        'Second daily uses the same folder as Daily. ' +
        'Choose a different folder for Second daily in Calendar Plus settings, or turn it off.',
    },
    {
      reason: 'empty-format',
      series: 'weekly',
      cp: () => {
        const config = fivePeriodConfig();
        config.weekly.format = '';
        return config;
      },
      settings: () => createDefaultSettings(),
      text:
        'no Weekly filename format is set in Calendar Plus. ' +
        'Set a filename format for Weekly in Calendar Plus settings.',
    },
    {
      reason: 'disabled-in-settings',
      series: 'daily',
      cp: () => {
        const config = fivePeriodConfig();
        // A switched-off period is reported as switched off even when its
        // Calendar Plus filename format is also empty.
        config.daily.format = '';
        return config;
      },
      settings: () => {
        const settings = createDefaultSettings();
        settings.periods.daily.enabled = false;
        return settings;
      },
      text:
        'Daily is switched off in Super Productive Time. ' +
        'Turn Daily back on in Super Productive Time settings.',
    },
  ];

  for (const item of cases) {
    const { env } = createEnv({
      now: NOW,
      cp: item.cp(),
      backups: null,
      settings: item.settings(),
    });

    const entry = (await createEngine(env).status()).periods.find(
      (candidate) => candidate.series === item.series,
    );

    assert.equal(entry.configured, false, item.reason);
    assert.equal(entry.reason, item.reason, item.reason);
    assert.equal(entry.reasonText, item.text, item.reason);
    assert.equal(entry.reasonText.includes(item.reason), false, `${item.reason} leaked`);
  }
});

test('with no snapshot, status says so and never builds one or touches the backups', async () => {
  let backupsAsked = false;
  const { env, writes, snapshotWrites } = createEnv({
    now: NOW,
    snapshotPath: SNAPSHOT_PATH,
    cp: fivePeriodConfig(),
    backups: {
      '2026-12-20_080000.json': JSON.stringify({
        task: { ids: [], entities: {} },
        project: { ids: [], entities: {} },
      }),
    },
  });
  env.backups = () => {
    backupsAsked = true;
    return null;
  };

  const status = await createEngine(env).status();

  assert.equal(status.snapshotPath, SNAPSHOT_PATH);
  assert.equal(status.available, false);
  assert.equal(status.generatedAt, null);
  assert.equal(status.sourceBackup, null);
  assert.equal(status.ageMs, null);
  assert.equal(status.age, null);
  assert.equal(status.trackedDays, 0);
  assert.equal(status.reason, 'no-snapshot');
  assert.equal(backupsAsked, false);
  assert.deepEqual(writes, []);
  assert.deepEqual(snapshotWrites, []);
});

test('an unreadable snapshot is reported without counting any days', async () => {
  const { env } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    snapshot: '{ not json',
  });

  const status = await createEngine(env).status();

  assert.equal(status.available, false);
  assert.equal(status.reason, 'invalid-snapshot');
  assert.equal(status.trackedDays, 0);
});

test('the no-snapshot row tells a phone to turn on plugin-folder sync as well as desktop refresh', async () => {
  const { env } = createEnv({ now: NOW, cp: fivePeriodConfig(), backups: null });
  const status = await createEngine(env).status();

  assert.deepEqual(snapshotUnavailableText(status.reason), {
    cause: 'no snapshot has been written yet',
    hint:
      'Refresh a periodic note on desktop to create a snapshot; on mobile, turn on ' +
      'plugin-folder sync for this device.',
  });
});

test('the unreadable-snapshot row tells a phone to turn on plugin-folder sync as well as desktop rebuild', async () => {
  const { env } = createEnv({ now: NOW, cp: fivePeriodConfig(), backups: null, snapshot: '{ not json' });
  const status = await createEngine(env).status();
  const unreadable =
    'Refresh a periodic note on desktop to rebuild it; on mobile, turn on plugin-folder sync ' +
    'for this device and wait for sync.';

  assert.equal(snapshotUnavailableText(status.reason).hint, unreadable);
  assert.equal(snapshotUnavailableText('snapshot-unreadable').hint, unreadable);
  assert.equal(
    snapshotUnavailableText('some-future-reason').hint,
    'Refresh a periodic note on desktop, or on mobile turn on plugin-folder sync for this ' +
      'device and wait for sync.',
  );
});

test('status reads Calendar Plus, settings and the snapshot afresh on every call', async () => {
  const cp = fivePeriodConfig();
  const settings = createDefaultSettings();
  const { env, setSnapshot } = createEnv({
    now: NOW,
    cp,
    backups: null,
    settings,
    snapshot: snapshot(),
  });
  const engine = createEngine(env);

  const before = await engine.status();
  assert.equal(
    before.periods.find((entry) => entry.series === 'weekly').configured,
    true,
  );

  // Calendar Plus replaces its options object on every write; mutate the live
  // object to prove nothing was cached.
  cp.weekly.folder = '';
  const afterConfig = await engine.status();
  assert.equal(
    afterConfig.periods.find((entry) => entry.series === 'weekly').reason,
    'empty-folder',
  );

  settings.periods.daily.enabled = false;
  const afterSettings = await engine.status();
  assert.equal(
    afterSettings.periods.find((entry) => entry.series === 'daily').reason,
    'disabled-in-settings',
  );

  setSnapshot(
    snapshot({
      generatedAt: '2026-12-19T10:00:00+03:00',
      days: { '2026-12-01': { Inbox: 3600000 } },
    }),
  );
  const afterSnapshot = await engine.status();
  assert.equal(afterSnapshot.age, '1 day old');
  assert.equal(afterSnapshot.trackedDays, 1);
});

test('status reports missing Calendar Plus for every period', async () => {
  const { env } = createEnv({ now: NOW, cp: null, backups: null });

  const status = await createEngine(env).status();

  for (const entry of status.periods) {
    assert.equal(entry.configured, false);
    assert.equal(entry.reason, 'calendar-plus-missing');
  }
});

test('activity days count the union of tracked, focus and tasks-done days', async () => {
  const { env } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    snapshot: snapshot({
      activity: {
        // Overlaps a tracked day: counted once.
        '2026-12-13': { focusSessions: 2, tasksDone: 1 },
        // Focus only.
        '2026-12-15': { focusSessions: 1, tasksDone: 0 },
        // Tasks done only, on a zero-hour tracked day.
        '2026-12-20': { focusSessions: 0, tasksDone: 3 },
        // Nothing positive: not an activity day.
        '2026-12-16': { focusSessions: 0, tasksDone: 0 },
      },
    }),
  });

  const status = await createEngine(env).status();

  assert.equal(status.trackedDays, 2);
  assert.equal(status.activityDays, 4);
});

test('activity days count only valid YYYY-MM-DD day keys', async () => {
  const { env } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    snapshot: snapshot({
      activity: {
        '2026-12-15': { focusSessions: 1, tasksDone: 0 },
        'not-a-day': { focusSessions: 5, tasksDone: 5 },
        '2026-12-1': { focusSessions: 1, tasksDone: 0 },
        '2026-12-15T00:00': { focusSessions: 0, tasksDone: 2 },
      },
    }),
  });

  const status = await createEngine(env).status();

  // 2026-12-13 and 2026-12-14 (tracked) plus 2026-12-15 (focus).
  assert.equal(status.activityDays, 3);
});

test('without an activity object, activity days fall back to tracked days', async () => {
  const { env } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    snapshot: snapshot(),
  });

  const status = await createEngine(env).status();

  assert.equal(status.activityDays, 2);
});

test('with no snapshot, activity days are zero', async () => {
  const { env } = createEnv({ now: NOW, cp: fivePeriodConfig(), backups: null });

  const status = await createEngine(env).status();

  assert.equal(status.activityDays, 0);
});
