'use strict';

// Zero tracked hours: render activity-only periods, otherwise write nothing.
//
// A period with no tracked hours still gets a block when an enabled focus or
// tasks-done section has a positive count; with nothing renderable the note is
// left byte for byte alone and a warning Notice is returned. Driven only
// through the engine's public operations; expected bytes are hand-written.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.js');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const NOW = '2026-12-14T10:00:00+03:00';
const HOUR = 60 * 60 * 1000;

const NOTES = {
  daily: '99 - Meta/01 - Periodic Notes/Daily/2026-12-14.md',
  weekly: '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md',
  monthly: '99 - Meta/01 - Periodic Notes/Monthly/2026-12.md',
  quarterly: '99 - Meta/01 - Periodic Notes/Quarterly/2026-Q4.md',
  yearly: '99 - Meta/01 - Periodic Notes/Yearly/2026.md',
};

const OLD_NO_TIME_BLOCK = `<!-- sp-hours:start -->
## Tracked hours

No tracked time.
<!-- sp-hours:end -->`;

// Tracked hours only in January, so December, its week, its day and Q4 are
// all zero-hour periods.
const JANUARY_ONLY = { '2026-01-10': { 'Draw A Box': 2 * HOUR } };

function storedSnapshot({ days = JANUARY_ONLY, activity } = {}) {
  const value = { generatedAt: '2026-12-14T09:00:00+03:00', sourceBackup: '2026-12-14_090000.json', days };
  if (activity !== undefined) value.activity = activity;
  return JSON.stringify(value);
}

function withSections(periods, names) {
  const settings = createDefaultSettings();
  for (const period of periods) {
    for (const name of names) settings.periods[period].sections[name] = true;
  }
  return settings;
}

function env({ settings, files, ...rest } = {}) {
  return createEnv({
    now: NOW,
    calendar: fivePeriodConfig({ withQuarterly: true }),
    settings: settings || createDefaultSettings(),
    files,
    ...rest,
  });
}

test('a zero-hour week with focus sessions renders Total 0.00 h, Tracked days 0 / elapsed and the focus line', async () => {
  const settings = withSections(['weekly'], ['average', 'focusSessions', 'tasksDone', 'change']);
  const { env: e, readFile } = env({
    settings,
    // The previous week's matching Sunday has hours, so only the zero-hour
    // current window can suppress the change item.
    snapshot: storedSnapshot({
      days: { '2026-12-06': { 'Draw A Box': 2 * HOUR } },
      activity: { '2026-12-13': { focusSessions: 3, tasksDone: 0 } },
    }),
    files: {
      [NOTES.weekly]: '',
    },
  });

  const outcome = await createEngine(e).refreshNote(NOTES.weekly);

  assert.equal(outcome.status, 'written');
  assert.equal(
    readFile(NOTES.weekly),
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 0.00 h** - **Tracked days: 0 / 2**
**Focus: 3 sessions**
<!-- sp-hours:end -->
`,
  );
});

test('a zero-hour day with only tasks done renders Total 0.00 h and tasks done, omitting zero focus', async () => {
  const { env: e, readFile } = env({
    settings: withSections(['daily'], ['focusSessions', 'tasksDone']),
    snapshot: storedSnapshot({ activity: { '2026-12-14': { focusSessions: 0, tasksDone: 2 } } }),
    files: {
      [NOTES.daily]: '',
    },
  });

  await createEngine(e).refreshNote(NOTES.daily);

  assert.equal(
    readFile(NOTES.daily),
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 0.00 h** - **Tasks done: 2**
<!-- sp-hours:end -->
`,
  );
});

test('a zero-hour month with both details omits average and every table, even with zero rows on', async () => {
  const settings = withSections(['monthly'], ['average', 'focusSessions', 'tasksDone', 'weekTable']);
  settings.showZeroRows = true;
  const { env: e, readFile } = env({
    settings,
    snapshot: storedSnapshot({
      activity: {
        '2026-12-02': { focusSessions: 1, tasksDone: 3 },
        '2026-12-14': { focusSessions: 0, tasksDone: 1 },
      },
    }),
    files: {
      [NOTES.monthly]: '',
    },
  });

  await createEngine(e).refreshNote(NOTES.monthly);

  assert.equal(
    readFile(NOTES.monthly),
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 0.00 h** - **Tracked days: 0 / 14**
**Focus: 1 session** - **Tasks done: 4**
<!-- sp-hours:end -->
`,
  );
});

function withTasksOff() {
  const settings = createDefaultSettings();
  settings.periods.weekly.sections.tasksDone = false;
  return settings;
}

const NOTHING_TO_SHOW = [
  ['activity present but focus and tasks sections off', withTasksOff(), { '2026-12-14': { focusSessions: 2, tasksDone: 5 } }],
  ['enabled sections with zero counts in the period', withSections(['weekly'], ['focusSessions', 'tasksDone']), { '2026-12-01': { focusSessions: 2, tasksDone: 5 } }],
  ['an older snapshot without activity', withSections(['weekly'], ['focusSessions', 'tasksDone']), undefined],
];

const UNTOUCHED_NOTES = {
  empty: '',
  markerless: '---\ntags: journal\n---\n# Week 51\n\nJournal text.\n',
  'old no-tracked-time block': `---\ntags: journal\n---\n${OLD_NO_TIME_BLOCK}\n\nJournal text.\n`,
};

for (const [label, settings, activity] of NOTHING_TO_SHOW) {
  for (const [kind, content] of Object.entries(UNTOUCHED_NOTES)) {
    test(`refreshing a zero-hour week with ${label} leaves a ${kind} note byte-identical and warns`, async () => {
      const { env: e, readFile, writes } = env({
        settings,
        snapshot: storedSnapshot({ activity }),
        files: { [NOTES.weekly]: content },
      });

      const outcome = await createEngine(e).refreshNote(NOTES.weekly);

      assert.equal(outcome.status, 'skipped');
      assert.equal(outcome.reason, 'no-renderable-data');
      assert.equal(outcome.changed, false);
      assert.equal(
        outcome.notice,
        'Super Productive Time: 2026-W51 has no tracked hours or enabled details; left the note unchanged.',
      );
      assert.deepEqual(writes, []);
      assert.equal(readFile(NOTES.weekly), content);
    });
  }
}

test('with default settings, creating a zero-hour note for a day with tasks done adds a block', async () => {
  const { env: e, readFile } = env({
    snapshot: storedSnapshot({ activity: { '2026-12-14': { focusSessions: 0, tasksDone: 2, tasksCreated: 1 } } }),
    files: { [NOTES.daily]: '' },
  });

  const outcome = await createEngine(e).onNoteCreated(NOTES.daily);

  assert.equal(outcome.status, 'written');
  assert.equal(
    readFile(NOTES.daily),
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 0.00 h** - **Tasks done: 2 (1 created)**
<!-- sp-hours:end -->
`,
  );
});

test('creating a zero-hour note with nothing renderable adds nothing and warns', async () => {
  const content = '---\ntags: journal\n---\n# Day\n';
  const { env: e, readFile, writes } = env({
    snapshot: storedSnapshot({ activity: {} }),
    files: { [NOTES.daily]: content },
  });

  const outcome = await createEngine(e).onNoteCreated(NOTES.daily);

  assert.equal(outcome.status, 'skipped');
  assert.equal(outcome.reason, 'no-renderable-data');
  assert.equal(outcome.changed, false);
  assert.equal(
    outcome.notice,
    'Super Productive Time: 2026-12-14 has no tracked hours or enabled details; nothing was added.',
  );
  assert.deepEqual(writes, []);
  assert.equal(readFile(NOTES.daily), content);
});

test('an old no-tracked-time block is replaced once its period has renderable activity, keeping the text around it', async () => {
  const content = `---\ntags: journal\n---\n${OLD_NO_TIME_BLOCK}\n\nJournal text.\n`;
  const { env: e, readFile } = env({
    settings: withSections(['weekly'], ['tasksDone']),
    snapshot: storedSnapshot({ activity: { '2026-12-14': { focusSessions: 4, tasksDone: 1 } } }),
    files: {
      [NOTES.weekly]: content,
    },
  });

  const outcome = await createEngine(e).refreshNote(NOTES.weekly);

  assert.equal(outcome.status, 'written');
  assert.equal(
    readFile(NOTES.weekly),
    `---\ntags: journal\n---\n<!-- sp-hours:start -->
## Tracked hours

**Total: 0.00 h** - **Tracked days: 0 / 2**
**Tasks done: 1**
<!-- sp-hours:end -->\n\nJournal text.\n`,
  );
});

test('mobile with no snapshot writes nothing on create or refresh and gives the same warnings', async () => {
  const content = '# Day\n';
  const { env: e, readFile, writes } = env({
    desktop: false,
    backups: null,
    settings: withSections(['daily', 'weekly'], ['focusSessions', 'tasksDone']),
    files: { [NOTES.daily]: content, [NOTES.weekly]: '' },
  });
  const engine = createEngine(e);

  const created = await engine.onNoteCreated(NOTES.daily);
  assert.equal(created.status, 'skipped');
  assert.equal(created.reason, 'no-renderable-data');
  assert.equal(created.changed, false);
  assert.equal(
    created.notice,
    'Super Productive Time: 2026-12-14 has no tracked hours or enabled details; nothing was added.',
  );

  const refreshed = await engine.refreshNote(NOTES.weekly);
  assert.equal(refreshed.status, 'skipped');
  assert.equal(refreshed.reason, 'no-renderable-data');
  assert.equal(
    refreshed.notice,
    'Super Productive Time: 2026-W51 has no tracked hours or enabled details; left the note unchanged.',
  );

  assert.deepEqual(writes, []);
  assert.equal(readFile(NOTES.daily), content);
  assert.equal(readFile(NOTES.weekly), '');
});

test('mobile with no snapshot leaves an existing block alone with the zero-hour warning, and bulk refresh counts it as skipped', async () => {
  const withBlock = `# Week\n\n${OLD_NO_TIME_BLOCK}\n\nJournal text.\n`;
  const { env: e, readFile, writes } = env({
    desktop: false,
    backups: null,
    files: { [NOTES.weekly]: withBlock },
  });
  const engine = createEngine(e);

  const refreshed = await engine.refreshNote(NOTES.weekly);
  assert.equal(refreshed.status, 'skipped');
  assert.equal(refreshed.reason, 'no-renderable-data');
  assert.equal(refreshed.changed, false);
  assert.equal(
    refreshed.notice,
    'Super Productive Time: 2026-W51 has no tracked hours or enabled details; left the note unchanged.',
  );

  const bulk = await engine.refreshAll();
  assert.equal(bulk.skipped, 1);
  assert.equal(bulk.failed, 0);
  assert.equal(bulk.status, 'skipped');
  assert.equal(
    bulk.notice,
    'Super Productive Time: refreshed 0 periodic notes (no hours snapshot available); ' +
      'skipped 1 note with no tracked hours or enabled details.',
  );

  assert.deepEqual(writes, []);
  assert.equal(readFile(NOTES.weekly), withBlock);
});

test('a bulk refresh counts notes with nothing renderable as skipped, not failed, and leaves them untouched', async () => {
  const markerless = '# Day\n\nJournal text.\n';
  const { env: e, readFile, writesTo } = env({
    desktop: false,
    backups: null,
    snapshot: storedSnapshot({ days: { '2026-12-02': { Inbox: HOUR } }, activity: {} }),
    files: {
      [NOTES.daily]: markerless,
      [NOTES.weekly]: OLD_NO_TIME_BLOCK + '\n',
      [NOTES.monthly]: '',
    },
  });

  const outcome = await createEngine(e).refreshAll();

  assert.equal(outcome.refreshed, 1);
  assert.equal(outcome.written, 1);
  assert.equal(outcome.skipped, 2);
  assert.equal(outcome.failed, 0);
  assert.equal(outcome.status, 'written');
  assert.equal(
    outcome.notice,
    'Super Productive Time: refreshed 1 periodic note (snapshot 1 hour old); ' +
      'skipped 2 notes with no tracked hours or enabled details.',
  );
  const skipped = outcome.results.filter((result) => result.status === 'skipped');
  assert.deepEqual(skipped.map((result) => [result.path, result.reason, result.failed]), [
    [NOTES.daily, 'no-renderable-data', false],
    [NOTES.weekly, 'no-renderable-data', false],
  ]);
  assert.equal(readFile(NOTES.daily), markerless);
  assert.equal(readFile(NOTES.weekly), OLD_NO_TIME_BLOCK + '\n');
  assert.deepEqual(writesTo(NOTES.daily), []);
  assert.deepEqual(writesTo(NOTES.weekly), []);
  assert.match(readFile(NOTES.monthly), /\*\*Total: 1\.00 h\*\*/);
});

test('a bulk refresh keeps failure guidance for real failures alongside a skipped clause', async () => {
  const { env: e } = env({
    desktop: false,
    backups: null,
    snapshot: storedSnapshot({ activity: {} }),
    files: {
      [NOTES.daily]: '',
      [NOTES.weekly]: '<!-- sp-hours:start -->\nno end marker\n',
    },
  });

  const outcome = await createEngine(e).refreshAll();

  assert.equal(outcome.skipped, 1);
  assert.equal(outcome.failed, 1);
  assert.equal(outcome.status, 'error');
  assert.equal(
    outcome.notice,
    'Super Productive Time: refreshed 0 periodic notes (snapshot 1 hour old); ' +
      'skipped 1 note with no tracked hours or enabled details; ' +
      '1 note could not be refreshed: 2026-W51. Refresh those notes individually for details.',
  );
});

test('desktop with no readable backup and no snapshot keeps its no-data Notice ahead of the zero-hour warning', async () => {
  const { env: e, writes } = env({ backups: {}, files: { [NOTES.daily]: '' } });

  const outcome = await createEngine(e).refreshNote(NOTES.daily);

  assert.equal(outcome.status, 'no-data');
  assert.doesNotMatch(outcome.notice, /no tracked hours or enabled details/);
  assert.deepEqual(writes, []);
});
