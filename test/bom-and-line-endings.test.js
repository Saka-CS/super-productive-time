'use strict';

// BOM and line-ending preservation for newly created backfill notes, exercised
// only through the engine's public operations. The round-trip preservation
// fixtures live in the table-driven marker contract suite.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, SNAPSHOT_PATH } = require('../src/engine.js');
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

function withEol(block, eol) {
  return block.replace(/\n/g, eol);
}

// ---------------------------------------------------------------------------
// New notes created by backfill use the template's line ending
// ---------------------------------------------------------------------------

test('a new note created from a CRLF template uses CRLF for the block and inserted separators', async () => {
  const template = [
    '---',
    'created: {{date}}',
    '---',
    '# {{date:dddd}}',
    '',
    'Started {{time}}.',
    '',
  ].join('\r\n');
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: {
      [SNAPSHOT_PATH]: DAILY_SNAPSHOT,
      'Templates/Daily Note.md': template,
    },
  });
  const engine = createEngine(env);

  const result = await engine.executeBackfill([{ period: 'daily', createMode: 'template' }]);

  assert.equal(result.created, 1);
  const expected =
    '---\r\ncreated: 2026-07-03\r\n---\r\n' +
    `${withEol(DAILY_BLOCK, '\r\n')}\r\n\r\n# Friday\r\n\r\nStarted 10:00.\r\n`;
  assert.equal(readFile(DAILY_NOTE), expected);

  const again = await engine.executeBackfill([{ period: 'daily', createMode: 'template' }]);
  assert.equal(again.created, 0);
  assert.equal(again.modified, 0);
  assert.equal(readFile(DAILY_NOTE), expected);
});

test('a new note created from a CRLF template without a trailing newline keeps that absence', async () => {
  const template = '# {{date}}\r\n\r\nNo trailing newline';
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: {
      [SNAPSHOT_PATH]: DAILY_SNAPSHOT,
      'Templates/Daily Note.md': template,
    },
  });

  const result = await createEngine(env).executeBackfill([
    { period: 'daily', createMode: 'template' },
  ]);

  assert.equal(result.created, 1);
  assert.equal(
    readFile(DAILY_NOTE),
    `${withEol(DAILY_BLOCK, '\r\n')}\r\n\r\n# 2026-07-03\r\n\r\nNo trailing newline`,
  );
});

test('a block-only creation uses LF even when a CRLF template is configured', async () => {
  const template = '# {{date}}\r\n\r\nTemplate text.\r\n';
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: {
      [SNAPSHOT_PATH]: DAILY_SNAPSHOT,
      'Templates/Daily Note.md': template,
    },
  });

  const result = await createEngine(env).executeBackfill([
    { period: 'daily', createMode: 'block-only' },
  ]);

  assert.equal(result.created, 1);
  assert.equal(readFile(DAILY_NOTE), `${DAILY_BLOCK}\n`);
  assert.doesNotMatch(readFile(DAILY_NOTE), /\r/);
});
