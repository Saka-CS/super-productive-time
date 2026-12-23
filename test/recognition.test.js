'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.ts');
const {
  WEEKLY_FOLDER,
  createEnv,
  weeklyOnlyConfig,
  fivePeriodConfig,
} = require('./helpers.js');

test('recognises a weekly note in the configured weekly folder and knows its seven days', () => {
  const { env } = createEnv({ calendar: weeklyOnlyConfig() });
  const engine = createEngine(env);

  const result = engine.recognizeNote(
    '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md',
  );

  assert.equal(result.recognized, true);
  assert.equal(result.period, 'weekly');
  assert.equal(result.key, '2026-W51');
  assert.deepEqual(result.days, [
    '2026-12-13',
    '2026-12-14',
    '2026-12-15',
    '2026-12-16',
    '2026-12-17',
    '2026-12-18',
    '2026-12-19',
  ]);
});

test('a week that starts in the previous year belongs to its week-year', () => {
  const { env } = createEnv({ calendar: weeklyOnlyConfig() });
  const engine = createEngine(env);

  const result = engine.recognizeNote(
    '99 - Meta/01 - Periodic Notes/Weekly/2027-W01.md',
  );

  assert.equal(result.recognized, true);
  assert.equal(result.key, '2027-W01');
  assert.deepEqual(result.days, [
    '2026-12-27',
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
  ]);
});

test('notes outside every period folder or with unparseable titles are not periodic notes', () => {
  const { env } = createEnv({ calendar: weeklyOnlyConfig() });
  const engine = createEngine(env);

  const outside = engine.recognizeNote('Journal/2026-W51.md');
  assert.equal(outside.recognized, false);
  assert.equal(outside.reason, 'not-in-period-folder');
  assert.deepEqual(outside.diagnostics, { period: 'weekly' });

  for (const path of [
    '99 - Meta/01 - Periodic Notes/Weekly/2026-W51-notes.md',
    '99 - Meta/01 - Periodic Notes/Weekly/meeting.md',
  ]) {
    const result = engine.recognizeNote(path);
    assert.equal(result.recognized, false, path);
    assert.equal(result.reason, 'title-does-not-match-format', path);
    assert.deepEqual(result.diagnostics, {
      period: 'weekly',
      format: 'gggg-[W]ww',
    });
  }
});

test('another usable period\'s title inside a period folder is a title mismatch', () => {
  const { env } = createEnv({ calendar: fivePeriodConfig() });

  const result = createEngine(env).recognizeNote(
    '99 - Meta/01 - Periodic Notes/Weekly/2026-12-13.md',
  );

  assert.equal(result.reason, 'title-does-not-match-format');
  assert.equal(result.diagnostics.period, 'weekly');
});

test('a weekly format mixing week and month tokens is read by its week tokens', () => {
  const calendar = weeklyOnlyConfig();
  calendar.weekly.format = 'YYYY-MM-[W]ww';
  const { env } = createEnv({ calendar });

  const result = createEngine(env).recognizeNote(
    '99 - Meta/01 - Periodic Notes/Weekly/2026-12-W51.md',
  );

  assert.equal(result.recognized, true);
  assert.equal(result.key, '2026-12-W51');
  assert.equal(result.startDate, '2026-12-13');
  assert.equal(result.endDate, '2026-12-19');
});

test('a weekly format containing a slash is parsed from its last segment', () => {
  const calendar = weeklyOnlyConfig();
  calendar.weekly.format = '2026/gggg-[W]ww';
  const { env } = createEnv({ calendar });

  const result = createEngine(env).recognizeNote(
    '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md',
  );

  assert.equal(result.recognized, true);
  assert.equal(result.key, '2026-W51');
  assert.equal(result.startDate, '2026-12-13');
});

test('the longest matching folder wins when period folders are nested', () => {
  const calendar = fivePeriodConfig();
  calendar.monthly.folder = `${WEEKLY_FOLDER}/Monthly`;
  const { env } = createEnv({ calendar });
  const engine = createEngine(env);

  const monthly = engine.recognizeNote(
    `99 - Meta/01 - Periodic Notes/Weekly/Monthly/2026-12.md`,
  );
  assert.equal(monthly.recognized, true);
  assert.equal(monthly.period, 'monthly');
  assert.equal(monthly.key, '2026-12');
  assert.equal(monthly.days.length, 31);
  assert.equal(monthly.days[0], '2026-12-01');
  assert.equal(monthly.days[30], '2026-12-31');

  const weekly = engine.recognizeNote(
    '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md',
  );
  assert.equal(weekly.recognized, true);
  assert.equal(weekly.period, 'weekly');
});

test('unconfigured periods are reported with their reason and never decorate notes', () => {
  const calendar = fivePeriodConfig();
  const { env } = createEnv({ calendar });
  const engine = createEngine(env);

  const status = Object.fromEntries(
    engine.periodStatus().map((entry) => [entry.period, entry]),
  );

  assert.equal(status.weekly.usable, true);
  assert.equal(status.weekly.reason, null);
  assert.equal(status.quarterly.usable, false);
  assert.equal(status.quarterly.reason, 'disabled-in-settings');

  calendar.daily.folder = '';
  const emptyFolder = createEngine(env);
  assert.equal(
    emptyFolder.periodStatus().find((entry) => entry.period === 'daily').reason,
    'empty-folder',
  );

  const onlyWeekly = weeklyOnlyConfig();
  onlyWeekly.weekly.folder = '';
  const { env: emptyEnv } = createEnv({ calendar: onlyWeekly });
  const notReady = createEngine(emptyEnv).recognizeNote('2026-W51.md');
  assert.equal(notReady.recognized, false);
  assert.equal(notReady.reason, 'no-usable-period');
  assert.deepEqual(notReady.diagnostics, {
    period: 'weekly',
    format: 'gggg-[W]ww',
    reason: 'empty-folder',
  });
});

test('a period switched off in the plugin settings is skipped', () => {
  const calendar = weeklyOnlyConfig({ enabled: false });
  const { env } = createEnv({ calendar });
  const engine = createEngine(env);

  assert.equal(
    engine.periodStatus().find((entry) => entry.period === 'weekly').reason,
    'disabled-in-settings',
  );
  assert.equal(
    engine.recognizeNote('99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md').recognized,
    false,
  );
});

test('the period status lists exactly the five periods', () => {
  const { env } = createEnv({ calendar: fivePeriodConfig({ withQuarterly: true }) });

  const status = createEngine(env).periodStatus();

  assert.deepEqual(
    status.map((entry) => entry.period),
    ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'],
  );
  assert.equal(status.every((entry) => entry.usable), true);
});

test('all five configured periods are recognised with their own keys and spans', () => {
  const { env } = createEnv({ calendar: fivePeriodConfig({ withQuarterly: true }) });
  const engine = createEngine(env);

  const cases = [
    ['99 - Meta/01 - Periodic Notes/Daily/2026-12-14.md', 'daily', '2026-12-14', '2026-12-14'],
    ['99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md', 'weekly', '2026-W51', '2026-12-19'],
    ['99 - Meta/01 - Periodic Notes/Monthly/2026-12.md', 'monthly', '2026-12', '2026-12-31'],
    ['99 - Meta/01 - Periodic Notes/Quarterly/2026-Q4.md', 'quarterly', '2026-Q4', '2026-12-31'],
    ['99 - Meta/01 - Periodic Notes/Yearly/2026.md', 'yearly', '2026', '2026-12-31'],
  ];

  for (const [path, period, key, lastDay] of cases) {
    const result = engine.recognizeNote(path);
    assert.equal(result.recognized, true, path);
    assert.equal(result.period, period);
    assert.equal(result.key, key);
    assert.equal(result.days[result.days.length - 1], lastDay);
  }
});

test('titles must round-trip through the configured format, not merely look like a date', () => {
  const { env } = createEnv({ calendar: fivePeriodConfig({ withQuarterly: true }) });
  const engine = createEngine(env);

  const nearMisses = [
    '99 - Meta/01 - Periodic Notes/Daily/2026-1-5.md',
    '99 - Meta/01 - Periodic Notes/Daily/2026-13-01.md',
    '99 - Meta/01 - Periodic Notes/Daily/2026-12-14-extra.md',
    '99 - Meta/01 - Periodic Notes/Daily/2026-12-14 .md',
    '99 - Meta/01 - Periodic Notes/Weekly/2026-W1.md',
    '99 - Meta/01 - Periodic Notes/Weekly/2026-W53.md',
    '99 - Meta/01 - Periodic Notes/Monthly/2026-1.md',
    '99 - Meta/01 - Periodic Notes/Monthly/2026-13.md',
    '99 - Meta/01 - Periodic Notes/Quarterly/2026-Q5.md',
    '99 - Meta/01 - Periodic Notes/Yearly/02026.md',
  ];

  for (const path of nearMisses) {
    const result = engine.recognizeNote(path);
    assert.equal(result.recognized, false, path);
    assert.equal(result.reason, 'title-does-not-match-format', path);
  }
});

test('an ambiguous period kind leaves the recognition outcome without inference metadata', () => {
  const calendar = weeklyOnlyConfig();
  calendar.weekly = { enabled: false, format: 'gggg-[W]ww', folder: '' };
  calendar.daily = { enabled: true, format: 'YYYY-MM', folder: '' };
  calendar.monthly = { enabled: false, format: 'YYYY-MM', folder: '' };
  const { env } = createEnv({ calendar });

  const result = createEngine(env).recognizeNote('2026-12.md');

  assert.equal(result.recognized, false);
  assert.equal(result.reason, 'no-usable-period');
  assert.equal(result.diagnostics, undefined);
});

test('inference reads a weekly format the same way recognition does', () => {
  const slash = weeklyOnlyConfig();
  slash.weekly = { enabled: true, format: '2026/gggg-[W]ww', folder: '' };
  const first = createEngine(createEnv({ calendar: slash }).env).recognizeNote('2026-W51.md');
  assert.equal(first.reason, 'no-usable-period');
  assert.deepEqual(first.diagnostics, {
    period: 'weekly',
    format: '2026/gggg-[W]ww',
    reason: 'empty-folder',
  });

  const mixed = weeklyOnlyConfig();
  mixed.weekly = { enabled: true, format: 'YYYY-MM-[W]ww', folder: '' };
  const second = createEngine(createEnv({ calendar: mixed }).env).recognizeNote('2026-12-W51.md');
  assert.equal(second.reason, 'no-usable-period');
  assert.equal(second.diagnostics.period, 'weekly');
});
