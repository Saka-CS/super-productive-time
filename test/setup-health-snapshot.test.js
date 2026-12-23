'use strict';

// Setup health's snapshot facts and the period status: what snapshot exists,
// how old it is, how many days it holds, and which periods can be decorated.
// Nothing here builds a snapshot or writes anything.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.ts');
const { createDefaultSettings } = require('../src/settings.ts');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const NOW = '2026-12-20T10:00:00+03:00';
// Wherever the environment's snapshot file says it lives is what setup health shows.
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

test('setup health reports the snapshot path, age and tracked-day count, and the period status every period', async () => {
  const { env, writes } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    settings: createDefaultSettings(),
    snapshotPath: SNAPSHOT_PATH,
    snapshot: snapshot(),
  });

  const engine = createEngine(env);
  const { snapshot: facts } = await engine.setupHealth();

  assert.equal(facts.path, SNAPSHOT_PATH);
  assert.equal(facts.available, true);
  assert.equal(facts.ageMs, 2 * 60 * 60 * 1000);
  assert.equal(facts.built, 'Snapshot built 2 hours ago');
  assert.equal(facts.trackedDays, 2);
  assert.equal(facts.reason, null);

  const status = engine.periodStatus();
  const periods = Object.fromEntries(status.map((entry) => [entry.period, entry]));
  assert.equal(periods.daily.usable, true);
  assert.equal(periods.daily.reason, null);
  for (const entry of status) {
    assert.equal(
      Object.hasOwn(entry, 'enabled'),
      false,
      `${entry.period} must not publish an internal enabled flag`,
    );
  }
  assert.equal(periods.weekly.usable, true);
  assert.equal(periods.monthly.usable, true);
  assert.equal(periods.quarterly.usable, false);
  assert.equal(periods.quarterly.reason, 'disabled-in-settings');
  assert.match(periods.quarterly.reasonText, /Super Productive Time settings/);
  assert.equal(periods.yearly.usable, true);

  assert.deepEqual(writes, []);
});

test('period status rows carry the shared cause and hint with their period label', async () => {
  const cases = [
    {
      reason: 'disabled-in-settings',
      period: 'quarterly',
      calendar: () => fivePeriodConfig(),
      text: 'Quarterly is switched off. Turn Quarterly on in Super Productive Time settings.',
    },
    {
      reason: 'empty-folder',
      period: 'weekly',
      calendar: () => {
        const config = fivePeriodConfig();
        config.weekly.folder = '';
        return config;
      },
      text: 'no Weekly folder is set. Set the Weekly folder in Super Productive Time settings.',
    },
    {
      reason: 'empty-format',
      period: 'weekly',
      calendar: () => {
        const config = fivePeriodConfig();
        config.weekly.format = '';
        return config;
      },
      text:
        'no Weekly filename format is set. ' +
        'Set a filename format for Weekly in Super Productive Time settings.',
    },
    {
      reason: 'disabled-in-settings',
      period: 'daily',
      calendar: () => {
        const config = fivePeriodConfig();
        // A switched-off period is reported as switched off even when its
        // folder and filename format are also empty.
        config.daily = { enabled: false, folder: '', format: '' };
        return config;
      },
      text: 'Daily is switched off. Turn Daily on in Super Productive Time settings.',
    },
  ];

  for (const item of cases) {
    const { env } = createEnv({
      now: NOW,
      calendar: item.calendar(),
      backups: null,
    });

    const entry = createEngine(env).periodStatus().find(
      (candidate) => candidate.period === item.period,
    );

    assert.equal(entry.usable, false, item.reason);
    assert.equal(entry.reason, item.reason, item.reason);
    assert.equal(entry.reasonText, item.text, item.reason);
    assert.equal(entry.reasonText.includes(item.reason), false, `${item.reason} leaked`);
  }
});

test('with no snapshot, setup health says so and never builds one or touches the backups', async () => {
  let backupsAsked = false;
  const { env, writes, snapshotWrites } = createEnv({
    now: NOW,
    snapshotPath: SNAPSHOT_PATH,
    calendar: fivePeriodConfig(),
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

  const { snapshot: facts } = await createEngine(env).setupHealth();

  assert.equal(facts.path, SNAPSHOT_PATH);
  assert.equal(facts.available, false);
  assert.equal(facts.ageMs, null);
  assert.equal(facts.built, 'No snapshot yet');
  assert.equal(facts.trackedDays, 0);
  assert.equal(facts.reason, 'no-snapshot');
  assert.equal(backupsAsked, false);
  assert.deepEqual(writes, []);
  assert.deepEqual(snapshotWrites, []);
});

test('an unreadable snapshot is reported without counting any days', async () => {
  const { env } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: '{ not json',
  });

  const { snapshot: facts } = await createEngine(env).setupHealth();

  assert.equal(facts.available, false);
  assert.equal(facts.reason, 'invalid-snapshot');
  assert.equal(facts.trackedDays, 0);
});

test('setup health and the period status read the settings and the snapshot afresh on every call', async () => {
  const settings = createDefaultSettings();
  for (const [period, config] of Object.entries(fivePeriodConfig())) {
    Object.assign(settings.periods[period], config);
  }
  const { env, setSnapshot } = createEnv({
    now: NOW,
    backups: null,
    settings,
    snapshot: snapshot(),
  });
  const engine = createEngine(env);

  const before = engine.periodStatus();
  assert.equal(
    before.find((entry) => entry.period === 'weekly').usable,
    true,
  );

  // The settings tab mutates the live settings object; nothing may be cached.
  settings.periods.weekly.folder = '';
  const afterConfig = engine.periodStatus();
  assert.equal(
    afterConfig.find((entry) => entry.period === 'weekly').reason,
    'empty-folder',
  );

  settings.periods.daily.enabled = false;
  const afterSettings = engine.periodStatus();
  assert.equal(
    afterSettings.find((entry) => entry.period === 'daily').reason,
    'disabled-in-settings',
  );

  setSnapshot(
    snapshot({
      generatedAt: '2026-12-19T10:00:00+03:00',
      days: { '2026-12-01': { Inbox: 3600000 } },
    }),
  );
  const { snapshot: afterSnapshot } = await engine.setupHealth();
  assert.equal(afterSnapshot.built, 'Snapshot built 1 day ago');
  assert.equal(afterSnapshot.trackedDays, 1);
});

test('activity days count the union of tracked, focus and tasks-done days', async () => {
  const { env } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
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

  const { snapshot: status } = await createEngine(env).setupHealth();

  assert.equal(status.trackedDays, 2);
  assert.equal(status.activityDays, 4);
});

test('activity days count only valid YYYY-MM-DD day keys', async () => {
  const { env } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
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

  const { snapshot: status } = await createEngine(env).setupHealth();

  // 2026-12-13 and 2026-12-14 (tracked) plus 2026-12-15 (focus).
  assert.equal(status.activityDays, 3);
});

test('without an activity object, activity days fall back to tracked days', async () => {
  const { env } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: snapshot(),
  });

  const { snapshot: status } = await createEngine(env).setupHealth();

  assert.equal(status.activityDays, 2);
});

test('with no snapshot, activity days are zero', async () => {
  const { env } = createEnv({ now: NOW, calendar: fivePeriodConfig(), backups: null });

  const { snapshot: status } = await createEngine(env).setupHealth();

  assert.equal(status.activityDays, 0);
});
