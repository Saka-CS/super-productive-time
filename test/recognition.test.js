'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../super-productive-time/engine.js');
const { createEnv, weeklyOnlyConfig } = require('./helpers.js');

test('recognises a weekly note in the configured weekly folder and knows its seven days', () => {
  const { env } = createEnv({ cp: weeklyOnlyConfig() });
  const engine = createEngine(env);

  const result = engine.recognizeNote(
    '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md',
  );

  assert.equal(result.recognized, true);
  assert.equal(result.periodicity, 'weekly');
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
