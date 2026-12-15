'use strict';

// Byte-faithful BOM and line-ending preservation, exercised only through the
// engine's public operations. Every successful fixture must keep the bytes
// outside the block identical and produce zero diff on a second run.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createEngine,
  SNAPSHOT_PATH,
  createDefaultSettings,
} = require('../src/engine.js');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const ROOT = '99 - Meta/01 - Periodic Notes';
const DAILY_NOTE = `${ROOT}/Daily/2026-07-03.md`;
const WEEKLY_NOTE = `${ROOT}/Weekly/2026-W51.md`;

const NOW = '2026-12-14T10:00:00+03:00';
const BOM = '\uFEFF';
const START = '<!-- sp-hours:start -->';
const END = '<!-- sp-hours:end -->';

const SNAPSHOT = JSON.stringify({
  generatedAt: '2026-12-14T09:00:00+03:00',
  sourceBackup: '2026-12-14_085500.json',
  days: { '2026-12-14': { 'Draw A Box': 5400000 } },
});

// Independently derived from the snapshot: 1.50 h on one day, one project.
const BLOCK = `<!-- sp-hours:start -->
## Tracked hours

**Total: 1.50 h**

**Days worked: 1**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.50 h | 100% |
<!-- sp-hours:end -->`;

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

function makeEnv(files, options = {}) {
  const settings = options.settings || createDefaultSettings();
  const created = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    settings,
    files: {
      [SNAPSHOT_PATH]: options.snapshot || SNAPSHOT,
      ...files,
    },
  });
  return { engine: createEngine(created.env), ...created };
}

async function assertRoundTrip(note, content, expected, { insertion = 'after-frontmatter' } = {}) {
  const settings = createDefaultSettings();
  settings.insertion = insertion;
  const harness = makeEnv({ [note]: content }, { settings });

  const first = await harness.engine.refreshNote(note);
  assert.equal(first.status, 'written');
  assert.equal(first.changed, true);
  assert.equal(harness.readFile(note), expected);

  const second = await harness.engine.refreshNote(note);
  assert.equal(second.status, 'unchanged', 'the second run must be a no-op');
  assert.equal(second.changed, false);
  assert.equal(harness.readFile(note), expected, 'the second run must produce zero diff');
  return harness;
}

const BLOCK_CRLF = withEol(BLOCK, '\r\n');
const BLOCK_CR = withEol(BLOCK, '\r');

const ROUND_TRIPS = [
  {
    name: 'BOM plus frontmatter keeps the BOM first and inserts the block after the frontmatter',
    content: BOM + ['---', 'tags: journal', '---', '# Week 51', ''].join('\n'),
    expected:
      BOM + ['---', 'tags: journal', '---', BLOCK, '', '# Week 51', ''].join('\n'),
    check: (after) => assert.equal(after[0], BOM, 'the BOM stays at byte zero'),
  },
  {
    name: 'BOM without frontmatter keeps the BOM first and inserts the block after it',
    content: BOM + '# Week 51\n',
    expected: BOM + `${BLOCK}\n\n# Week 51\n`,
    check: (after) => {
      assert.equal(after[0], BOM, 'the BOM stays at byte zero');
      assert.ok(after.startsWith(`${BOM}${START}`), 'no newline is placed before the block');
    },
  },
  {
    name: 'BOM plus CRLF frontmatter is detected and receives a CRLF block after it',
    content: BOM + ['---', 'tags: journal', '---', '# Week 51', ''].join('\r\n'),
    expected:
      BOM +
      `---\r\ntags: journal\r\n---\r\n${BLOCK_CRLF}\r\n\r\n# Week 51\r\n`,
    check: (after) => assert.equal(after[0], BOM),
  },
  {
    name: 'BOM plus lone-CR frontmatter is detected and receives a CR block after it',
    content: BOM + ['---', 'tags: journal', '---', 'Body.', ''].join('\r'),
    expected: BOM + `---\rtags: journal\r---\r${BLOCK_CR}\r\rBody.\r`,
    check: (after) => assert.equal(after[0], BOM),
  },
  {
    name: 'a CRLF note receives a CRLF block and CRLF separators',
    content: ['# Week 51', '', 'Journal line.', ''].join('\r\n'),
    expected: `${BLOCK_CRLF}\r\n\r\n# Week 51\r\n\r\nJournal line.\r\n`,
  },
  {
    name: 'a mixed-ending note uses its CRLF majority without changing surrounding lines',
    content: '# Week 51\r\n\r\nJournal line.\n\r\nOutro.\r\n',
    expected: `${BLOCK_CRLF}\r\n\r\n# Week 51\r\n\r\nJournal line.\n\r\nOutro.\r\n`,
  },
  {
    name: 'a mixed-ending note uses its LF majority without changing surrounding lines',
    content: '# Week 51\n\nJournal line.\r\nOutro.\n',
    expected: `${BLOCK}\n\n# Week 51\n\nJournal line.\r\nOutro.\n`,
  },
  {
    name: 'a mixed-ending note uses its lone-CR majority without changing surrounding lines',
    content: '# Week 51\r\rJournal line.\nOutro.\r',
    expected: `${BLOCK_CR}\r\r# Week 51\r\rJournal line.\nOutro.\r`,
  },
  {
    name: 'a CRLF and LF tie uses LF for generated text and keeps the mixed bytes',
    content: '# Week 51\r\nJournal line.\n',
    expected: `${BLOCK}\n\n# Week 51\r\nJournal line.\n`,
  },
  {
    name: 'a lone-CR and CRLF tie uses LF for generated text and keeps the mixed bytes',
    content: 'Line one\r\nLine two\r',
    expected: `${BLOCK}\n\nLine one\r\nLine two\r`,
  },
  {
    name: 'a single-line note without a line ending uses LF and keeps its absent trailing newline',
    content: 'Just one line without newline',
    expected: `${BLOCK}\n\nJust one line without newline`,
  },
  {
    name: 'an empty note receives an LF block',
    content: '',
    expected: `${BLOCK}\n`,
  },
  {
    name: 'end insertion of a trailing-newline note uses LF separators and keeps its final newline',
    content: '# Week 51\n\nJournal line.\n',
    insertion: 'end',
    expected: `# Week 51\n\nJournal line.\n\n${BLOCK}\n`,
  },
  {
    name: 'end insertion of a note without a trailing newline keeps that absence',
    content: '# Week 51\n\nLast line without newline',
    insertion: 'end',
    expected: `# Week 51\n\nLast line without newline\n\n${BLOCK}`,
  },
  {
    name: 'a frontmatter-only note without a trailing newline keeps that absence after insertion',
    content: '---\ntags: journal\n---',
    expected: `---\ntags: journal\n---\n${BLOCK}`,
  },
  {
    name: 'replacement in a note without a trailing newline keeps that absence',
    content: `Intro.\n\n${START}\nstale numbers\n${END}`,
    expected: `Intro.\n\n${BLOCK}`,
  },
  {
    name: 'replacement in a CRLF note keeps every surrounding byte and the CRLF block',
    content: `---\r\ntags: journal\r\n---\r\nIntro.\r\n\r\n${START}\r\nstale numbers\r\n${END}\r\n\r\nOutro.\r\n`,
    expected: `---\r\ntags: journal\r\n---\r\nIntro.\r\n\r\n${BLOCK_CRLF}\r\n\r\nOutro.\r\n`,
  },
  {
    name: 'replacement in a mixed note uses the dominant ending and preserves the mixed surroundings',
    content: `Intro.\n${START}\r\nstale numbers\r\n${END}\nOutro.\r\n`,
    expected: `Intro.\n${BLOCK_CRLF}\nOutro.\r\n`,
  },
  {
    name: 'replacement in a BOM note with CRLF keeps the BOM first and the CRLF block',
    content: BOM + `---\r\ntags: journal\r\n---\r\n${START}\r\nstale numbers\r\n${END}\r\n`,
    expected: BOM + `---\r\ntags: journal\r\n---\r\n${BLOCK_CRLF}\r\n`,
    check: (after) => assert.equal(after[0], BOM),
  },
];

for (const fixture of ROUND_TRIPS) {
  test(fixture.name, async () => {
    const harness = await assertRoundTrip(WEEKLY_NOTE, fixture.content, fixture.expected, {
      insertion: fixture.insertion,
    });
    if (fixture.check) fixture.check(harness.readFile(WEEKLY_NOTE));
  });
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
