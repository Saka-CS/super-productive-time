'use strict';

// BOM and line-ending preservation for newly created backfill notes, exercised
// only through the engine's public operations. The round-trip preservation
// fixtures live in the table-driven marker contract suite.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.js');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const ROOT = '99 - Meta/01 - Periodic Notes';
const DAILY_NOTE = `${ROOT}/Daily/2026-07-03.md`;

const NOW = '2026-12-14T10:00:00+03:00';

const DAILY_SNAPSHOT = JSON.stringify({
  generatedAt: '2026-12-14T09:00:00+03:00',
  sourceBackup: '2026-12-14_085500.json',
  days: { '2026-07-03': { 'Draw A Box': 3600000 } },
});

const DAILY_BLOCK = `<!-- sp-hours:start -->
## Tracked hours

**Total: 1.00 h**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.00 h | 100% |
<!-- sp-hours:end -->`;

// ---------------------------------------------------------------------------
// New notes created by backfill hold only the block, with LF line endings
// ---------------------------------------------------------------------------

test('a created note uses LF even when a CRLF template exists in the vault', async () => {
  const template = '# {{date}}\r\n\r\nTemplate text.\r\n';
  const { env, readFile } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: DAILY_SNAPSHOT,
    files: {
      'Templates/Daily Note.md': template,
    },
  });

  const result = await createEngine(env).executeBackfill([
    'daily',
  ]);

  assert.equal(result.created, 1);
  assert.equal(readFile(DAILY_NOTE), `${DAILY_BLOCK}\n`);
  assert.doesNotMatch(readFile(DAILY_NOTE), /\r/);
});
