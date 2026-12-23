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
  createDefaultSettings,
} = require('../src/engine.ts');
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

**Total: 1.50 h** - **Tracked days: 1 / 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.50 h | 100% |
<!-- sp-hours:end -->`;

function withEol(block, eol) {
  return block.replace(/\n/g, eol);
}

const BLOCK_CRLF = withEol(BLOCK, '\r\n');
const BLOCK_CR = withEol(BLOCK, '\r');

function makeEnv(content, options = {}) {
  const created = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    settings: options.settings,
    snapshot: SNAPSHOT,
    files: {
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

async function assertRefused(content, expected, options = {}) {
  const harness = await refresh(content, options);
  const { outcome, after } = harness;

  assert.equal(after, content, 'a refusal leaves every byte alone');
  assert.equal(outcome.status, 'skipped', 'a refusal is never reported as written');
  assert.equal(outcome.reason, expected.reason);
  assert.equal(outcome.changed, false);
  assert.equal(outcome.notice, expected.notice, 'the Notice names the line and the repair');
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

async function assertRoundTrip(content, expected, options = {}) {
  const settings = createDefaultSettings();
  settings.insertion = options.insertion || 'after-frontmatter';
  const harness = makeEnv(content, { settings });

  const first = await harness.engine.refreshNote(WEEKLY_NOTE);
  assert.equal(first.status, 'written');
  assert.equal(first.changed, true);
  assert.equal(harness.readFile(WEEKLY_NOTE), expected);
  if (options.checkFirst) options.checkFirst(first);

  const second = await harness.engine.refreshNote(WEEKLY_NOTE);
  assert.equal(second.status, 'unchanged', 'the second run must be a no-op');
  assert.equal(second.changed, false);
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
    notice:
      'Super Productive Time: the hours markers are ambiguous: more than one start marker was ' +
      'found (line 5). Leave one start marker and one end marker, then try again; nothing was written.',
  },
  {
    name: 'two start markers and one end marker are ambiguous',
    content: [START, START, END, ''].join('\n'),
    reason: 'ambiguous-markers',
    notice:
      'Super Productive Time: the hours markers are ambiguous: more than one start marker was ' +
      'found (line 2). Leave one start marker and one end marker, then try again; nothing was written.',
  },
  {
    name: 'one start marker and two end markers are ambiguous',
    content: [START, END, END, ''].join('\n'),
    reason: 'ambiguous-markers',
    notice:
      'Super Productive Time: the hours markers are ambiguous: more than one end marker was ' +
      'found (line 3). Leave one start marker and one end marker, then try again; nothing was written.',
  },
  {
    name: 'nested pairs are ambiguous',
    content: [START, START, END, END, ''].join('\n'),
    reason: 'ambiguous-markers',
    notice:
      'Super Productive Time: the hours markers are ambiguous: more than one start marker was ' +
      'found (line 2). Leave one start marker and one end marker, then try again; nothing was written.',
  },
  {
    name: 'an end duplicate before a start duplicate names the earlier end line',
    content: [START, END, END, START, ''].join('\n'),
    reason: 'ambiguous-markers',
    notice:
      'Super Productive Time: the hours markers are ambiguous: more than one end marker was ' +
      'found (line 3). Leave one start marker and one end marker, then try again; nothing was written.',
  },
  {
    name: 'a start marker with no end marker is malformed',
    content: ['Intro.', '', START, 'stale numbers', ''].join('\n'),
    reason: 'missing-end-marker',
    notice:
      'Super Productive Time: the hours markers are incomplete: the start marker on line 3 has ' +
      'no end marker. Add an end marker after it, then try again; nothing was written.',
  },
  {
    name: 'an end marker with no start marker is malformed',
    content: ['Intro.', '', END, ''].join('\n'),
    reason: 'missing-start-marker',
    notice:
      'Super Productive Time: the hours markers are incomplete: the end marker on line 3 has ' +
      'no start marker. Add a start marker before it, then try again; nothing was written.',
  },
  {
    name: 'an end before a start is malformed and never spliced backwards',
    content: ['Intro.', '', END, '', 'Middle.', '', START, ''].join('\n'),
    reason: 'reversed-markers',
    notice:
      'Super Productive Time: the hours markers are out of order: the end marker on line 3 ' +
      'comes before the start marker on line 7. Put the start marker before the end marker, ' +
      'then try again; nothing was written.',
  },
  {
    name: 'an unclosed frontmatter block is refused at line one',
    content: ['---', 'tags: journal', '', START, 'stale', ''].join('\n'),
    reason: 'unclosed-frontmatter',
    notice:
      'Super Productive Time: the YAML frontmatter starting on line 1 is not closed. Close it ' +
      'with ---, then try again; nothing was written.',
  },
  {
    name: '... does not terminate Obsidian frontmatter so the block stays unclosed',
    content: ['---', 'tags: journal', '...', '', START, 'stale', END, ''].join('\n'),
    reason: 'unclosed-frontmatter',
    notice:
      'Super Productive Time: the YAML frontmatter starting on line 1 is not closed. Close it ' +
      'with ---, then try again; nothing was written.',
  },
];

for (const fixture of REFUSALS) {
  test(fixture.name, async () => {
    await assertRefused(fixture.content, fixture);
  });
}

// ---------------------------------------------------------------------------
// Refusals: a code fence that is never closed
// ---------------------------------------------------------------------------

function insertingAt(insertion) {
  const settings = createDefaultSettings();
  settings.insertion = insertion;
  return { settings };
}

const unclosedFence = (line) => ({
  reason: 'unclosed-fence',
  notice:
    `Super Productive Time: the code fence opened on line ${line} is not closed, so everything ` +
    'after it counts as code. Close it, then try again; nothing was written.',
});

for (const fence of ['```js', '~~~', '````']) {
  test(`end of note: an unclosed ${fence} fence is refused, because the block would be code`, async () => {
    await assertRefused(`text\n${fence}\ncode\n`, unclosedFence(2), insertingAt('end'));
  });
}

for (const insertion of ['after-frontmatter', 'end']) {
  test(`${insertion}: a block covered by an unclosed fence is refused, and refreshes in place once the fence is closed`, async () => {
    const covered = `text\n\`\`\`js\ncode\n\n${START}\nstale\n${END}\n`;
    await assertRefused(covered, unclosedFence(2), insertingAt(insertion));

    await assertRoundTrip(
      covered.replace('code\n', 'code\n```\n'),
      `text\n\`\`\`js\ncode\n\`\`\`\n\n${BLOCK}\n`,
      { insertion },
    );
  });

  test(`${insertion}: an unclosed fence that covers one of the two markers is named instead of a missing marker`, async () => {
    await assertRefused(
      `Intro.\n\n${START}\n\`\`\`\nstale\n${END}\n`,
      unclosedFence(4),
      insertingAt(insertion),
    );
    await assertRefused(
      `${END}\n\n\`\`\`\n${START}\nstale\n`,
      unclosedFence(3),
      insertingAt(insertion),
    );
  });

  test(`${insertion}: a marker missing from the whole note is still named when a fence is unclosed`, async () => {
    await assertRefused(
      `Intro.\n\n${START}\nstale\n\`\`\`\ncode\n`,
      {
        reason: 'missing-end-marker',
        notice:
          'Super Productive Time: the hours markers are incomplete: the start marker on line 3 has no ' +
          'end marker. Add an end marker after it, then try again; nothing was written.',
      },
      insertingAt(insertion),
    );
  });

  test(`${insertion}: a block above an unclosed fence is refreshed, even with a sample inside the fence`, async () => {
    const after = `\n\n\`\`\`\n${START}\nsample\n${END}\n`;
    await assertRoundTrip(`${START}\nstale\n${END}${after}`, `${BLOCK}${after}`, { insertion });
  });
}

test('after frontmatter: an unclosed fence without markers still gets the block above it', async () => {
  const content = 'text\n```js\ncode\n';
  await assertRoundTrip(content, `${BLOCK}\n\n${content}`);
});

test('end of note: a sample inside a closed fence still gets a block after it', async () => {
  const content = `\`\`\`\n${START}\nsample\n${END}\n\`\`\`\n`;
  await assertRoundTrip(content, `${content}\n${BLOCK}\n`, { insertion: 'end' });
});

test('create refuses an unclosed fence in a periodic note and says why', async () => {
  const content = 'text\n```js\ncode\n';
  const harness = makeEnv(content, insertingAt('end'));

  const outcome = await harness.engine.onNoteCreated(WEEKLY_NOTE);

  assert.equal(outcome.reason, 'unclosed-fence');
  assert.equal(outcome.notice, unclosedFence(2).notice);
  assert.equal(harness.readFile(WEEKLY_NOTE), content);
});

test('create is silent about an unclosed fence in a note that is not periodic', async () => {
  const path = 'Projects/Readme.md';
  const harness = makeEnv('', { ...insertingAt('end'), files: { [path]: 'text\n```js\ncode\n' } });

  const outcome = await harness.engine.onNoteCreated(path);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.notice, null);
});

test('refresh says a note is not periodic before it says anything about its markers', async () => {
  const path = 'Projects/Readme.md';
  const content = `${START}\nstale\n`;
  const harness = makeEnv('', { files: { [path]: content } });

  const outcome = await harness.engine.refreshNote(path);

  assert.equal(outcome.status, 'skipped');
  assert.match(outcome.notice, /periodic note/);
  assert.equal(harness.readFile(path), content);
});

test('refresh all and backfill leave a note with an unclosed fence alone and count it', async () => {
  const content = 'text\n```js\ncode\n';
  const refreshed = makeEnv(content, insertingAt('end'));
  const all = await refreshed.engine.refreshAll();
  assert.equal(all.failed, 1);
  assert.match(all.notice, /1 note could not be refreshed: 2026-W51/);
  assert.equal(refreshed.readFile(WEEKLY_NOTE), content);

  const backfilled = makeEnv(content, insertingAt('end'));
  const plan = await backfilled.engine.planBackfill();
  const weekly = plan.rows.find((row) => row.period === 'weekly');
  assert.equal(weekly.notes[0].reason, 'unclosed-fence');
  const result = await backfilled.engine.executeBackfill(['weekly']);
  assert.equal(result.skipped, 1);
  assert.equal(result.modified, 0);
  assert.equal(backfilled.readFile(WEEKLY_NOTE), content);
});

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
  {
    name: 'a quoted marker after a BOM is classified as a quote',
    body: [`${BOM}> ${START}`, `> ${END}`, ''],
    line: 1,
    notice: /inside a quote/,
    expected: (content) => `${BOM}${BLOCK}\n\n${content.slice(1)}`,
  },
  {
    name: 'an indented marker after a BOM is classified as indentation',
    body: [`${BOM}    ${START}`, `    ${END}`, ''],
    line: 1,
    notice: /indented as code/,
    expected: (content) => `${BOM}${BLOCK}\n\n${content.slice(1)}`,
  },
  {
    name: 'a marker on a backtick fence opener line is ignored and reported',
    body: ['Intro.', '', `\`\`\` ${START}`, 'sample', '```', '', 'Outro.', ''],
    line: 3,
    notice: /fenced code block/,
  },
  {
    name: 'a marker on a tilde fence opener line is ignored and reported',
    body: ['Intro.', '', `~~~ ${START}`, 'sample', '~~~', '', 'Outro.', ''],
    line: 3,
    notice: /fenced code block/,
  },
  {
    name: 'a backtick fence info string containing a backtick is not a fence',
    body: ['Intro.', '', '```not`a fence', `${START} extra`, `${END} extra`, ''],
    line: 4,
    notice: /text on the marker line/,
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

// ---------------------------------------------------------------------------
// Preservation fixtures: every outside byte kept, and a second run is a no-op
// ---------------------------------------------------------------------------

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
  {
    name: 'a valid pair plus a fenced sample refreshes only the real block and stays silent',
    content: [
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
    ].join('\n'),
    expected: [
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
    ].join('\n'),
    checkFirst: (first) => assert.doesNotMatch(first.notice, /Marker-shaped text/),
  },
  {
    name: 'a backtick fence info string with a backtick is not a fence so the markers after it are real',
    content: ['Intro.', '', '```not`a real fence', START, 'stale numbers', END, '', 'Outro.', ''].join(
      '\n',
    ),
    expected: ['Intro.', '', '```not`a real fence', BLOCK, '', 'Outro.', ''].join('\n'),
  },
];

for (const fixture of ROUND_TRIPS) {
  test(fixture.name, async () => {
    const harness = await assertRoundTrip(fixture.content, fixture.expected, {
      insertion: fixture.insertion,
      checkFirst: fixture.checkFirst,
    });
    if (fixture.check) fixture.check(harness.readFile(WEEKLY_NOTE));
  });
}

test('a markerless periodic note still gets the block inserted', async () => {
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
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: SNAPSHOT,
    files: {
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
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: SNAPSHOT,
    files: {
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
    'daily',
    'weekly',
    'yearly',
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
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: SNAPSHOT,
    files: { [WEEKLY_NOTE]: content },
  });

  const result = await createEngine(env).executeBackfill([
    'weekly',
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
    `${content}\n\n${BLOCK}`,
  );
});
