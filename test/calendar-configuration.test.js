'use strict';

// The calendar configuration (period folders, formats, switches and the
// weekend) is read once per operation and never cached across operations.
//
// The environment's calendar source is part of the engine's seam, so these
// tests count how often an operation asks it: once, however many notes the
// operation touches, and again on the next operation.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.js');
const { createEnv, fivePeriodConfig, periodicNotePath } = require('./helpers.js');

const NOW = '2026-12-14T10:00:00+03:00';

const START = '<!-- sp-hours:start -->';
const END = '<!-- sp-hours:end -->';

function snapshot() {
  return JSON.stringify({
    generatedAt: '2026-12-14T09:00:00+03:00',
    sourceBackup: '2026-12-14_085500.json',
    days: {
      '2026-07-03': { 'Draw A Box': 3600000 },
      '2026-12-13': { 'Draw A Box': 3600000 },
      '2026-12-14': { 'Draw A Box': 7200000 },
    },
  });
}

const stale = `# note\n\n${START}\nstale\n${END}\n`;

function countingEnv(files = {}) {
  const fixture = createEnv({
    now: NOW,
    cp: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    snapshot: snapshot(),
    files,
  });
  const source = fixture.env.calendarPlus;
  let reads = 0;
  fixture.env.calendarPlus = () => {
    reads += 1;
    return source();
  };
  return { ...fixture, reads: () => reads };
}

const SEVERAL_NOTES = {
  [periodicNotePath('daily', '2026-12-13')]: stale,
  [periodicNotePath('daily', '2026-12-14')]: stale,
  [periodicNotePath('weekly', '2026-W51')]: stale,
  [periodicNotePath('monthly', '2026-12')]: stale,
  [periodicNotePath('yearly', '2026')]: stale,
};

test('refreshing every periodic note reads the calendar configuration once', async () => {
  const { env, reads, writes } = countingEnv(SEVERAL_NOTES);

  await createEngine(env).refreshAll();

  assert.ok(writes.length >= 4, 'several notes were refreshed');
  assert.equal(reads(), 1);
});

test('refreshing today reads the calendar configuration once', async () => {
  const { env, reads } = countingEnv(SEVERAL_NOTES);

  await createEngine(env).refreshToday();

  assert.equal(reads(), 1);
});

test('refreshing one note reads the calendar configuration once', async () => {
  const { env, reads, writes } = countingEnv(SEVERAL_NOTES);

  await createEngine(env).refreshNote(periodicNotePath('weekly', '2026-W51'));

  assert.equal(writes.length, 1);
  assert.equal(reads(), 1);
});

test('planning a backfill reads the calendar configuration once', async () => {
  const { env, reads } = countingEnv();

  await createEngine(env).planBackfill();

  assert.equal(reads(), 1);
});

test('running a backfill reads the calendar configuration once', async () => {
  const { env, reads, writes } = countingEnv();

  const result = await createEngine(env).executeBackfill([
    { period: 'daily', createMode: 'block-only' },
    { period: 'weekly', createMode: 'block-only' },
    { period: 'monthly', createMode: 'block-only' },
  ]);

  assert.ok(result.created >= 4, 'several notes were created');
  assert.ok(writes.length >= 4);
  assert.equal(reads(), 1);
});

test('the status read reads the calendar configuration once', async () => {
  const { env, reads } = countingEnv();

  await createEngine(env).status();

  assert.equal(reads(), 1);
});

test('each operation reads the calendar configuration afresh', async () => {
  const { env, reads } = countingEnv(SEVERAL_NOTES);
  const engine = createEngine(env);

  await engine.refreshNote(periodicNotePath('daily', '2026-12-14'));
  await engine.refreshNote(periodicNotePath('daily', '2026-12-13'));
  engine.periodStatus();
  engine.recognizeNote(periodicNotePath('daily', '2026-12-14'));

  assert.equal(reads(), 4);
});
