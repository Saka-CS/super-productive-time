'use strict';

// The read-only status the settings page shows: what snapshot exists, how old
// it is, how many days it holds, and which periods can be decorated. Nothing
// here builds a snapshot or reads Super Productivity's backups.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../super-productive-time/src/engine.js');
const { createDefaultSettings } = require('../super-productive-time/src/settings.js');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const SNAPSHOT_PATH = 'super-productive-time/snapshot.json';
const NOW = '2026-12-20T10:00:00+03:00';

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
    files: { [SNAPSHOT_PATH]: snapshot() },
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
  assert.equal(periods.weekly.configured, true);
  assert.equal(periods.monthly.configured, true);
  assert.equal(periods.quarterly.configured, false);
  assert.equal(periods.quarterly.reason, 'disabled-in-calendar-plus');
  assert.match(periods.quarterly.reasonText, /Calendar Plus/i);
  assert.equal(periods.yearly.configured, true);

  assert.deepEqual(writes, []);
});

test('with no snapshot, status says so and never builds one or touches the backups', async () => {
  let backupsAsked = false;
  const { env, writes } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: {
      '2026-12-20_080000.json': JSON.stringify({
        task: { ids: [], entities: {} },
        project: { ids: [], entities: {} },
      }),
    },
    files: {},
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
});

test('an unreadable snapshot is reported without counting any days', async () => {
  const { env } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: { [SNAPSHOT_PATH]: '{ not json' },
  });

  const status = await createEngine(env).status();

  assert.equal(status.available, false);
  assert.equal(status.reason, 'invalid-snapshot');
  assert.equal(status.trackedDays, 0);
});

test('status reads Calendar Plus, settings and the snapshot afresh on every call', async () => {
  const cp = fivePeriodConfig();
  const settings = createDefaultSettings();
  const { env, store } = createEnv({
    now: NOW,
    cp,
    backups: null,
    settings,
    files: { [SNAPSHOT_PATH]: snapshot() },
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

  store.set(
    SNAPSHOT_PATH,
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
  const { env } = createEnv({ now: NOW, cp: null, backups: null, files: {} });

  const status = await createEngine(env).status();

  for (const entry of status.periods) {
    assert.equal(entry.configured, false);
    assert.equal(entry.reason, 'calendar-plus-missing');
  }
});
