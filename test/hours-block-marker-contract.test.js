'use strict';

// The strict hours-block marker contract, exercised only through the engine's
// public operations. Every fixture asserts what a person would see: the bytes
// left in the note, the outcome, and the Notice.
//
// The locator is a contract, not a guess: a marker line is accepted only when
// it is exactly the token at column zero after trailing spaces and tabs.
// Ambiguous and malformed notes are refused and left byte for byte alone.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createEngine,
  SNAPSHOT_PATH,
  createDefaultSettings,
} = require('../src/engine.js');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const ROOT = '99 - Meta/01 - Periodic Notes';
const WEEKLY_NOTE = `${ROOT}/Weekly/2026-W51.md`;
const DAILY_NOTE = `${ROOT}/Daily/2026-12-14.md`;
const MONTHLY_NOTE = `${ROOT}/Monthly/2026-12.md`;
const YEARLY_NOTE = `${ROOT}/Yearly/2026.md`;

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

function makeEnv(content, options = {}) {
  const created = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    settings: options.settings,
    files: {
      [SNAPSHOT_PATH]: SNAPSHOT,
      [WEEKLY_NOTE]: content,
      ...(options.files || {}),
    },
  });
  return { engine: createEngine(created.env), ...created };
}

async function refresh(content, options = {}) {
  const harness = makeEnv(content, options);
  const outcome = await harness.engine.refreshNote(WEEKLY_NOTE);
  return { ...harness, outcome, after: harness.readFile(WEEKLY_NOTE) };
}

async function assertRefused(content, expected) {
  const harness = await refresh(content);
  const { outcome, after } = harness;

  assert.equal(after, content, 'a refusal leaves every byte alone');
  assert.equal(outcome.status, 'skipped', 'a refusal is never reported as written');
  assert.equal(outcome.reason, expected.reason);
  assert.equal(outcome.changed, false);
  if (expected.line !== undefined) {
    assert.match(outcome.notice, new RegExp(`line ${expected.line}`));
  }
  if (expected.notice) assert.match(outcome.notice, expected.notice);
  assert.deepEqual(harness.writesTo(WEEKLY_NOTE), [], 'no write is attempted');
  return harness;
}

async function assertInserted(content, expected, noticePattern) {
  const harness = await refresh(content);
  const { outcome } = harness;

  assert.equal(outcome.status, 'written');
  assert.equal(outcome.changed, true);
  assert.equal(harness.readFile(WEEKLY_NOTE), expected);
  if (noticePattern) assert.match(outcome.notice, noticePattern);

  const second = await harness.engine.refreshNote(WEEKLY_NOTE);
  assert.equal(second.status, 'unchanged', 'the second run must be a no-op');
  assert.equal(harness.readFile(WEEKLY_NOTE), expected, 'the second run must produce zero diff');
  return harness;
}

// ---------------------------------------------------------------------------
// Refusals: ambiguous, malformed and unclosed frontmatter
// ---------------------------------------------------------------------------

const REFUSALS = [
  {
    name: 'two complete pairs are ambiguous instead of choosing the first',
    content: [START, 'first', END, '', START, 'second', END, ''].join('\n'),
    reason: 'ambiguous-markers',
    line: 5,
    notice: /more than one start marker/,
  },
  {
    name: 'two start markers and one end marker are ambiguous',
    content: [START, START, END, ''].join('\n'),
    reason: 'ambiguous-markers',
    line: 2,
    notice: /more than one start marker/,
  },
  {
    name: 'one start marker and two end markers are ambiguous',
    content: [START, END, END, ''].join('\n'),
    reason: 'ambiguous-markers',
    line: 3,
    notice: /more than one end marker/,
  },
  {
    name: 'nested pairs are ambiguous',
    content: [START, START, END, END, ''].join('\n'),
    reason: 'ambiguous-markers',
    line: 2,
    notice: /more than one start marker/,
  },
  {
    name: 'a start marker with no end marker is malformed',
    content: ['Intro.', '', START, 'stale numbers', ''].join('\n'),
    reason: 'missing-end-marker',
    line: 3,
    notice: /has no end marker/,
  },
  {
    name: 'an end marker with no start marker is malformed',
    content: ['Intro.', '', END, ''].join('\n'),
    reason: 'missing-start-marker',
    line: 3,
    notice: /has no start marker/,
  },
  {
    name: 'an end before a start is malformed and never spliced backwards',
    content: ['Intro.', '', END, '', 'Middle.', '', START, ''].join('\n'),
    reason: 'reversed-markers',
    line: 3,
    notice: /out of order.*line 3.*line 7/,
  },
  {
    name: 'an unclosed frontmatter block is refused at line one',
    content: ['---', 'tags: journal', '', START, 'stale', ''].join('\n'),
    reason: 'unclosed-frontmatter',
    line: 1,
    notice: /frontmatter.*not closed/,
  },
];

for (const fixture of REFUSALS) {
  test(fixture.name, async () => {
    await assertRefused(fixture.content, fixture);
  });
}

// ---------------------------------------------------------------------------
// Marker-shaped text that is not a marker: inserted into, never rewritten
// ---------------------------------------------------------------------------

const IGNORED = [
  {
    name: 'a marker inside a backtick fence is ignored',
    body: ['Intro.', '', '```', START, 'sample', END, '```', '', 'Outro.', ''],
    line: 4,
    notice: /fenced code block/,
  },
  {
    name: 'a marker inside a tilde fence is ignored',
    body: ['Intro.', '', '~~~', START, 'sample', END, '~~~', '', 'Outro.', ''],
    line: 4,
    notice: /fenced code block/,
  },
  {
    name: 'a marker inside a four-backtick outer fence is ignored',
    body: [
      'Intro.',
      '',
      '````',
      '```',
      START,
      'sample',
      END,
      '```',
      '````',
      '',
      'Outro.',
      '',
    ],
    line: 5,
    notice: /fenced code block/,
  },
  {
    name: 'a four-space-indented marker is ignored',
    body: ['Intro.', '', `    ${START}`, `    ${END}`, '', 'Outro.', ''],
    line: 3,
    notice: /indented as code/,
  },
  {
    name: 'a marker inside a blockquote is ignored',
    body: [`> ${START}`, '> sample', `> ${END}`, ''],
    line: 1,
    notice: /inside a quote/,
  },
  {
    name: 'a marker inside a callout is ignored',
    body: ['> [!note] Hours sample', `> ${START}`, `> ${END}`, ''],
    line: 2,
    notice: /inside a quote/,
  },
  {
    name: 'text after a marker disqualifies the line and is preserved',
    body: [`${START} extra`, `${END} extra`, ''],
    line: 1,
    notice: /text on the marker line/,
  },
  {
    name: 'both markers inside frontmatter are ignored and a body block is inserted',
    body: ['---', 'tags: journal', START, END, '---', 'Body.', ''],
    line: 3,
    notice: /YAML frontmatter/,
    expected: (content) => {
      const frontmatter = '---\ntags: journal\n' + START + '\n' + END + '\n---\n';
      return `${frontmatter}${BLOCK}\n\n${content.slice(frontmatter.length)}`;
    },
  },
];

for (const fixture of IGNORED) {
  test(fixture.name, async () => {
    const content = fixture.body.join('\n');
    const expected = fixture.expected ? fixture.expected(content) : `${BLOCK}\n\n${content}`;
    const harness = await assertInserted(content, expected, new RegExp(`line ${fixture.line}`));
    assert.match(harness.outcome.notice, fixture.notice);
  });
}

test('a markerless period note still gets the block inserted', async () => {
  const content = '---\ntags: journal\n---\n# Week 51\n';
  await assertInserted(
    content,
    `---\ntags: journal\n---\n${BLOCK}\n\n# Week 51\n`,
  );
});

test('a note that begins with a BOM keeps it, skips closed frontmatter, and replaces only the real block', async () => {
  const content =
    BOM +
    [
      '---',
      'tags: journal',
      START,
      END,
      '---',
      'Intro.',
      '',
      START,
      'stale numbers',
      END,
      '',
      'Outro.',
      '',
    ].join('\n');
  const expected =
    BOM +
    [
      '---',
      'tags: journal',
      START,
      END,
      '---',
      'Intro.',
      '',
      BLOCK,
      '',
      'Outro.',
      '',
    ].join('\n');

  const harness = await refresh(content);

  assert.equal(harness.outcome.status, 'written');
  assert.equal(harness.readFile(WEEKLY_NOTE), expected);
  assert.equal(harness.readFile(WEEKLY_NOTE)[0], BOM, 'the BOM stays at byte zero');
  assert.doesNotMatch(harness.outcome.notice, /Marker-shaped text/);
});

// ---------------------------------------------------------------------------
// A valid pair is still refreshed, whole-line span, and silence for samples
// ---------------------------------------------------------------------------

test('the whole marker lines are replaced, consuming trailing spaces and tabs', async () => {
  const content = ['Intro.', '', `${START}  `, 'stale numbers', `${END}\t`, '', 'Outro.', ''].join(
    '\n',
  );
  const expected = ['Intro.', '', BLOCK, '', 'Outro.', ''].join('\n');

  const harness = await refresh(content);

  assert.equal(harness.outcome.status, 'written');
  assert.equal(harness.readFile(WEEKLY_NOTE), expected);
  assert.doesNotMatch(harness.readFile(WEEKLY_NOTE), /stale numbers/);
});

test('a valid pair plus a fenced sample refreshes only the real block and stays silent', async () => {
  const content = [
    '---',
    'tags: journal',
    '---',
    'Intro.',
    '',
    START,
    'stale numbers',
    END,
    '',
    '```',
    START,
    'sample',
    END,
    '```',
    '',
    'Outro.',
    '',
  ].join('\n');
  const expected = [
    '---',
    'tags: journal',
    '---',
    'Intro.',
    '',
    BLOCK,
    '',
    '```',
    START,
    'sample',
    END,
    '```',
    '',
    'Outro.',
    '',
  ].join('\n');

  const harness = await refresh(content);

  assert.equal(harness.outcome.status, 'written');
  assert.equal(harness.readFile(WEEKLY_NOTE), expected);
  assert.doesNotMatch(harness.outcome.notice, /Marker-shaped text/);

  const second = await harness.engine.refreshNote(WEEKLY_NOTE);
  assert.equal(second.status, 'unchanged');
});

test('a complete block that is already current is unchanged and writes nothing', async () => {
  const content = `${BLOCK}\n`;

  const harness = await refresh(content);

  assert.equal(harness.outcome.status, 'unchanged');
  assert.equal(harness.outcome.reason, 'up-to-date');
  assert.deepEqual(harness.writesTo(WEEKLY_NOTE), []);
  assert.equal(harness.readFile(WEEKLY_NOTE), content);
});

// ---------------------------------------------------------------------------
// Create follows the same contract
// ---------------------------------------------------------------------------

test('create refuses an ambiguous note with a line-specific Notice', async () => {
  const content = [START, 'first', END, '', START, 'second', END, ''].join('\n');
  const harness = makeEnv(content);

  const outcome = await harness.engine.onNoteCreated(WEEKLY_NOTE);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'ambiguous-markers');
  assert.match(outcome.notice, /line 5/);
  assert.deepEqual(harness.writesTo(WEEKLY_NOTE), []);
  assert.equal(harness.readFile(WEEKLY_NOTE), content);
});

test('create refuses a start-only note with the malformed reason and line', async () => {
  const content = ['Intro.', '', START, 'stale', ''].join('\n');
  const harness = makeEnv(content);

  const outcome = await harness.engine.onNoteCreated(WEEKLY_NOTE);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'missing-end-marker');
  assert.match(outcome.notice, /line 3/);
  assert.deepEqual(harness.writesTo(WEEKLY_NOTE), []);
  assert.equal(harness.readFile(WEEKLY_NOTE), content);
});

test('create keeps its silence for a complete block and writes nothing', async () => {
  const content = `${BLOCK}\n`;
  const harness = makeEnv(content);

  const outcome = await harness.engine.onNoteCreated(WEEKLY_NOTE);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'already-has-markers');
  assert.equal(outcome.notice, null);
  assert.deepEqual(harness.writesTo(WEEKLY_NOTE), []);
});

// ---------------------------------------------------------------------------
// Bulk refresh counts a refusal as a failure and leaves the note alone
// ---------------------------------------------------------------------------

test('refresh all counts ambiguous and malformed notes as failed and leaves them byte-identical', async () => {
  const ambiguous = [START, 'one', END, '', START, 'two', END, ''].join('\n');
  const malformed = ['Intro.', '', START, 'stale', ''].join('\n');
  const current = `${BLOCK}\n`;
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: {
      [SNAPSHOT_PATH]: SNAPSHOT,
      [WEEKLY_NOTE]: current,
      [MONTHLY_NOTE]: ambiguous,
      [YEARLY_NOTE]: malformed,
    },
  });

  const outcome = await createEngine(env).refreshAll();

  assert.equal(outcome.refreshed, 1);
  assert.equal(outcome.failed, 2);
  assert.equal(outcome.status, 'error');
  assert.match(outcome.notice, /2 notes could not be refreshed/);
  assert.match(outcome.notice, /2026-12/);
  assert.match(outcome.notice, /2026/);
  assert.equal(readFile(MONTHLY_NOTE), ambiguous);
  assert.equal(readFile(YEARLY_NOTE), malformed);
  assert.equal(readFile(WEEKLY_NOTE), current);
});

// ---------------------------------------------------------------------------
// Backfill planning refuses the same notes and counts them as skipped
// ---------------------------------------------------------------------------

test('backfill planning skips ambiguous and malformed notes with dedicated reasons', async () => {
  const ambiguous = [START, 'one', END, '', START, 'two', END, ''].join('\n');
  const startOnly = ['Intro.', '', START, 'stale', ''].join('\n');
  const unclosed = ['---', 'tags: journal', '', START, ''].join('\n');
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: {
      [SNAPSHOT_PATH]: SNAPSHOT,
      [DAILY_NOTE]: ambiguous,
      [WEEKLY_NOTE]: startOnly,
      [YEARLY_NOTE]: unclosed,
    },
  });
  const engine = createEngine(env);

  const plan = await engine.planBackfill();
  const byPeriod = new Map(plan.rows.map((row) => [row.period, row]));

  assert.equal(byPeriod.get('daily').skip, 1);
  assert.equal(byPeriod.get('daily').notes[0].reason, 'ambiguous-markers');
  assert.equal(byPeriod.get('weekly').skip, 1);
  assert.equal(byPeriod.get('weekly').notes[0].reason, 'missing-end-marker');
  assert.equal(byPeriod.get('yearly').skip, 1);
  assert.equal(byPeriod.get('yearly').notes[0].reason, 'unclosed-frontmatter');

  const result = await engine.executeBackfill([
    { period: 'daily', createMode: 'block-only' },
    { period: 'weekly', createMode: 'block-only' },
    { period: 'yearly', createMode: 'block-only' },
  ]);

  assert.equal(result.created, 0);
  assert.equal(result.modified, 0);
  assert.equal(result.skipped, 3);
  assert.match(result.notice, /skipped 3 notes/);
  assert.equal(readFile(DAILY_NOTE), ambiguous);
  assert.equal(readFile(WEEKLY_NOTE), startOnly);
  assert.equal(readFile(YEARLY_NOTE), unclosed);
});

test('backfill still modifies an existing markerless note', async () => {
  const content = '---\ntags: journal\n---\n# Week 51\n';
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: { [SNAPSHOT_PATH]: SNAPSHOT, [WEEKLY_NOTE]: content },
  });

  const result = await createEngine(env).executeBackfill([
    { period: 'weekly', createMode: 'block-only' },
  ]);

  assert.equal(result.modified, 1);
  assert.equal(
    readFile(WEEKLY_NOTE),
    `---\ntags: journal\n---\n${BLOCK}\n\n# Week 51\n`,
  );
});

// ---------------------------------------------------------------------------
// Settings are untouched by the locator contract
// ---------------------------------------------------------------------------

test('the configured insertion point is still honoured for a markerless note', async () => {
  const settings = createDefaultSettings();
  settings.insertion = 'end';
  const content = '# Week 51\n\nLast line without newline';
  const harness = makeEnv(content, { settings });

  await harness.engine.refreshNote(WEEKLY_NOTE);

  assert.equal(
    harness.readFile(WEEKLY_NOTE),
    `${content}\n\n${BLOCK}\n`,
  );
});
