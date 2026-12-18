'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.js');
const { createEnv, weeklyOnlyConfig } = require('./helpers.js');

const SNAPSHOT_PATH = 'super-productive-time/snapshot.json';
const WEEKLY_NOTE = '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md';
const NOW = '2026-12-14T10:44:55+03:00';

function snapshot(overrides = {}) {
  return {
    generatedAt: '2026-12-14T08:44:55+03:00',
    sourceBackup: '2026-12-14_084455.json',
    days: {
      '2026-12-13': { 'Draw A Box': 3600000, Inbox: 1800000 },
      '2026-12-14': { 'Draw A Box': 5400000 },
      '2026-12-16': { 'Read | Write': 3600000, 'Draw A Box': 1800000 },
      '2026-12-20': { Outside: 9999999 },
    },
    ...overrides,
  };
}

const WEEKLY_BLOCK = `<!-- sp-hours:start -->
## Tracked hours

**Total: 4.50 h** - **Tracked days: 3 / 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 3.00 h | 67% |
| Read \\| Write | 1.00 h | 22% |
| Inbox | 0.50 h | 11% |
<!-- sp-hours:end -->`;

test('refreshing a weekly note inserts the block after frontmatter and reports snapshot age', async () => {
  const { env, readFile, writes } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    files: {
      [WEEKLY_NOTE]: '---\ntags:\n  - journal\ndate: 2026-12-13\n---\n# Week 51\n\nTemplate text.\n',
      [SNAPSHOT_PATH]: JSON.stringify(snapshot()),
    },
  });
  const engine = createEngine(env);

  const outcome = await engine.refreshNote(WEEKLY_NOTE);

  assert.equal(outcome.status, 'written');
  assert.equal(outcome.changed, true);
  assert.equal(outcome.period, 'weekly');
  assert.equal(outcome.key, '2026-W51');
  assert.equal(outcome.snapshot.ageMs, 2 * 60 * 60 * 1000);
  assert.equal(
    outcome.notice,
    'Super Productive Time: refreshed hours block in 2026-W51 (snapshot 2 hours old).',
    'the success Notice keeps its factual wording',
  );

  assert.equal(
    readFile(WEEKLY_NOTE),
    `---\ntags:\n  - journal\ndate: 2026-12-13\n---\n${WEEKLY_BLOCK}\n\n# Week 51\n\nTemplate text.\n`,
  );
  assert.equal(writes.length, 1);
});

test('a second refresh is byte-identical and reports the note unchanged', async () => {
  const { env, readFile } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    files: {
      [WEEKLY_NOTE]: '---\ntags: journal\n---\n# Week 51\n',
      [SNAPSHOT_PATH]: JSON.stringify(snapshot()),
    },
  });
  const engine = createEngine(env);

  await engine.refreshNote(WEEKLY_NOTE);
  const afterFirst = readFile(WEEKLY_NOTE);
  const second = await engine.refreshNote(WEEKLY_NOTE);

  assert.equal(readFile(WEEKLY_NOTE), afterFirst);
  assert.equal(second.status, 'unchanged');
  assert.equal(second.changed, false);
  assert.equal(
    second.notice,
    'Super Productive Time: 2026-W51 is already up to date (snapshot 2 hours old).',
    'the unchanged Notice keeps its factual wording',
  );
});

test('refresh replaces only the region between the markers', async () => {
  const { env, readFile } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    files: {
      [WEEKLY_NOTE]: [
        '---',
        'tags: journal',
        '---',
        'Intro stays.',
        '',
        '<!-- sp-hours:start -->',
        'stale numbers',
        '<!-- sp-hours:end -->',
        '',
        'Outro stays.',
        '',
      ].join('\n'),
      [SNAPSHOT_PATH]: JSON.stringify(snapshot()),
    },
  });
  const engine = createEngine(env);

  const outcome = await engine.refreshNote(WEEKLY_NOTE);

  assert.equal(outcome.status, 'written');
  assert.equal(
    readFile(WEEKLY_NOTE),
    `---\ntags: journal\n---\nIntro stays.\n\n${WEEKLY_BLOCK}\n\nOutro stays.\n`,
  );
});

test('a week with no tracked days says so instead of rendering an empty table', async () => {
  const { env, readFile } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    files: {
      [WEEKLY_NOTE]: '---\ntags: journal\n---\n',
      [SNAPSHOT_PATH]: JSON.stringify(
        snapshot({ days: { '2026-12-20': { Outside: 9999999 } } }),
      ),
    },
  });
  const engine = createEngine(env);

  const outcome = await engine.refreshNote(WEEKLY_NOTE);

  assert.equal(outcome.status, 'written');
  assert.equal(
    readFile(WEEKLY_NOTE),
    '---\ntags: journal\n---\n' +
      '<!-- sp-hours:start -->\n## Tracked hours\n\nNo tracked time.\n<!-- sp-hours:end -->\n',
  );
  assert.match(outcome.notice, /2 hours old/);
});

test('numbers use the configured decimals', async () => {
  const { env, readFile } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    settings: {
      ...require('../src/settings.js').createDefaultSettings(),
      decimals: 1,
    },
    files: {
      [WEEKLY_NOTE]: '',
      [SNAPSHOT_PATH]: JSON.stringify(snapshot()),
    },
  });
  const engine = createEngine(env);

  await engine.refreshNote(WEEKLY_NOTE);

  const content = readFile(WEEKLY_NOTE);
  assert.match(content, /\*\*Total: 4\.5 h\*\*/);
  assert.match(content, /\| Draw A Box \| 3\.0 h \| 67% \|/);
});

test('project titles cannot break the table with pipes or newlines', async () => {
  const { env, readFile } = createEnv({
    now: NOW,
    cp: weeklyOnlyConfig(),
    files: {
      [WEEKLY_NOTE]: '',
      [SNAPSHOT_PATH]: JSON.stringify(
        snapshot({
          days: { '2026-12-14': { 'Line\nBreak | Pipe': 3600000 } },
        }),
      ),
    },
  });
  const engine = createEngine(env);

  await engine.refreshNote(WEEKLY_NOTE);

  assert.match(readFile(WEEKLY_NOTE), /\| Line Break \\\| Pipe \| 1\.00 h \| 100% \|/);
});
