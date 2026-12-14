'use strict';

// End-to-end shapes: what a person sees in a note of each period kind, driven
// only through the engine's public operations.
//
// The calendar convention under test is locale-en: Sunday-start weeks,
// Jan 1 belongs to week 1 ({dow: 0, doy: 6}). `createEnv` configures it.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../super-productive-time/engine.js');
const { createDefaultSettings } = require('../super-productive-time/settings.js');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const SNAPSHOT_PATH = 'super-productive-time/snapshot.json';
const MONTHLY_NOTE = '99 - Meta/01 - Periodic Notes/Monthly/2026-12.md';
const QUARTERLY_NOTE = '99 - Meta/01 - Periodic Notes/Quarterly/2026-Q4.md';
const YEARLY_NOTE = '99 - Meta/01 - Periodic Notes/Yearly/2026.md';
const NOW = '2026-12-20T10:00:00+03:00';

function snapshot(days) {
  return JSON.stringify({
    generatedAt: NOW,
    sourceBackup: '2026-12-20_100000.json',
    days,
  });
}

const DECEMBER_DAYS = {
  // The first Sunday-start week of December 2026 begins on 29 November; the
  // last one ends on 2 January 2027. Neither outside day may be counted.
  '2026-11-29': { Outside: 3600000 },
  '2026-12-01': { 'Draw A Box': 3600000 },
  '2026-12-03': { Inbox: 1800000 },
  '2026-12-06': { 'Draw A Box': 7200000 },
  '2026-12-13': { 'Read | Write': 3600000 },
  '2026-12-27': { 'Draw A Box': 5400000 },
  '2027-01-01': { Outside: 7200000 },
};

test('a monthly note is split into Sunday-start weeks clipped to the month and labelled by date range', async () => {
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: {
      [MONTHLY_NOTE]: '',
      [SNAPSHOT_PATH]: snapshot(DECEMBER_DAYS),
    },
  });

  const outcome = await createEngine(env).refreshNote(MONTHLY_NOTE);

  assert.equal(outcome.status, 'written');
  assert.equal(outcome.periodicity, 'monthly');
  assert.equal(
    readFile(MONTHLY_NOTE),
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 6.00 h**

**Days worked: 5**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 4.50 h | 75% |
| Read \\| Write | 1.00 h | 17% |
| Inbox | 0.50 h | 8% |

| Week | Hours |
| :--- | ---: |
| Dec 1–5 | 1.50 h |
| Dec 6–12 | 2.00 h |
| Dec 13–19 | 1.00 h |
| Dec 27–31 | 1.50 h |
<!-- sp-hours:end -->
`,
  );
});

test('zero-value rows add the empty weeks of a month, still labelled by date range', async () => {
  const settings = createDefaultSettings();
  settings.showZeroRows = true;
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    settings,
    files: {
      [MONTHLY_NOTE]: '',
      [SNAPSHOT_PATH]: snapshot(DECEMBER_DAYS),
    },
  });

  await createEngine(env).refreshNote(MONTHLY_NOTE);

  assert.match(
    readFile(MONTHLY_NOTE),
    /\| Dec 13–19 \| 1\.00 h \|\n\| Dec 20–26 \| 0\.00 h \|\n\| Dec 27–31 \| 1\.50 h \|/,
  );
});

test('a quarterly note is split by short month name, omitting months without hours', async () => {
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    files: {
      [QUARTERLY_NOTE]: '',
      [SNAPSHOT_PATH]: snapshot({
        '2026-09-30': { Outside: 3600000 },
        '2026-10-05': { 'Draw A Box': 3600000 },
        '2026-11-10': { 'Draw A Box': 7200000 },
        '2027-01-01': { Outside: 3600000 },
      }),
    },
  });

  const outcome = await createEngine(env).refreshNote(QUARTERLY_NOTE);

  assert.equal(outcome.periodicity, 'quarterly');
  assert.equal(
    readFile(QUARTERLY_NOTE),
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 3.00 h**

**Days worked: 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 3.00 h | 100% |

| Month | Hours |
| :--- | ---: |
| Oct | 1.00 h |
| Nov | 2.00 h |
<!-- sp-hours:end -->
`,
  );
});

test('a yearly note splits by short month name, in order, and ignores other years', async () => {
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: {
      [YEARLY_NOTE]: '',
      [SNAPSHOT_PATH]: snapshot({
        '2025-12-31': { Outside: 3600000 },
        '2026-01-15': { Inbox: 3600000 },
        '2026-03-02': { Inbox: 5400000 },
        '2026-12-13': { Inbox: 1800000 },
        '2027-01-01': { Outside: 3600000 },
      }),
    },
  });

  const outcome = await createEngine(env).refreshNote(YEARLY_NOTE);

  assert.equal(outcome.periodicity, 'yearly');
  assert.equal(
    readFile(YEARLY_NOTE),
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 3.00 h**

**Days worked: 3**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Inbox | 3.00 h | 100% |

| Month | Hours |
| :--- | ---: |
| Jan | 1.00 h |
| Mar | 1.50 h |
| Dec | 0.50 h |
<!-- sp-hours:end -->
`,
  );
});

test('zero-value rows add the empty months of a quarter and of a year', async () => {
  const settings = createDefaultSettings();
  settings.showZeroRows = true;
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings,
    files: {
      [QUARTERLY_NOTE]: '',
      [YEARLY_NOTE]: '',
      [SNAPSHOT_PATH]: snapshot({ '2026-10-05': { Inbox: 3600000 } }),
    },
  });

  const engine = createEngine(env);
  await engine.refreshNote(QUARTERLY_NOTE);
  await engine.refreshNote(YEARLY_NOTE);

  assert.match(
    readFile(QUARTERLY_NOTE),
    /\| Oct \| 1\.00 h \|\n\| Nov \| 0\.00 h \|\n\| Dec \| 0\.00 h \|/,
  );
  assert.match(
    readFile(YEARLY_NOTE),
    /\| Jan \| 0\.00 h \|[\s\S]*\| Oct \| 1\.00 h \|\n\| Nov \| 0\.00 h \|\n\| Dec \| 0\.00 h \|/,
  );
});

// The shapes agreed for the five periods, with one shared snapshot and one
// note created in each configured folder. Exact equality is deliberate: a
// section belonging to another period would show up as an unexpected chunk.
const FIVE_NOTE_DAYS = {
  '2026-12-13': { 'Draw A Box': 3600000 },
  '2026-12-14': { 'Draw A Box': 5400000, Inbox: 1800000 },
};

function block(body) {
  return `<!-- sp-hours:start -->\n${body}\n<!-- sp-hours:end -->`;
}

const PROJECTS = `| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 2.50 h | 83% |
| Inbox | 0.50 h | 17% |`;

test('creating one note in each of the five folders yields exactly that period shape', async () => {
  const daily = '99 - Meta/01 - Periodic Notes/Daily/2026-12-14.md';
  const weekly = '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md';
  const monthly = '99 - Meta/01 - Periodic Notes/Monthly/2026-12.md';
  const quarterly = '99 - Meta/01 - Periodic Notes/Quarterly/2026-Q4.md';
  const yearly = '99 - Meta/01 - Periodic Notes/Yearly/2026.md';

  const cases = [
    [
      daily,
      block(`## Tracked hours

**Total: 2.00 h**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.50 h | 75% |
| Inbox | 0.50 h | 25% |`),
    ],
    [
      weekly,
      block(`## Tracked hours

**Total: 3.00 h**

**Days worked: 2**

${PROJECTS}`),
    ],
    [
      monthly,
      block(`## Tracked hours

**Total: 3.00 h**

**Days worked: 2**

${PROJECTS}

| Week | Hours |
| :--- | ---: |
| Dec 13–19 | 3.00 h |`),
    ],
    [
      quarterly,
      block(`## Tracked hours

**Total: 3.00 h**

**Days worked: 2**

${PROJECTS}

| Month | Hours |
| :--- | ---: |
| Dec | 3.00 h |`),
    ],
    [
      yearly,
      block(`## Tracked hours

**Total: 3.00 h**

**Days worked: 2**

${PROJECTS}

| Month | Hours |
| :--- | ---: |
| Dec | 3.00 h |`),
    ],
  ];

  const files = Object.fromEntries(cases.map(([path]) => [path, '---\ntags: journal\n---\n']));
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    files: { ...files, [SNAPSHOT_PATH]: snapshot(FIVE_NOTE_DAYS) },
  });
  const engine = createEngine(env);

  for (const [path, expected] of cases) {
    const outcome = await engine.onNoteCreated(path);
    assert.equal(outcome.status, 'written', path);
    assert.equal(
      readFile(path),
      `---\ntags: journal\n---\n${expected}\n`,
      path,
    );
  }
});

test('a year-boundary week belongs to its week-year and counts exactly its seven days', async () => {
  const note = '99 - Meta/01 - Periodic Notes/Weekly/2027-W01.md';
  const { env, readFile } = createEnv({
    now: '2027-01-01T10:00:00+03:00',
    cp: fivePeriodConfig(),
    backups: null,
    files: {
      [note]: '',
      [SNAPSHOT_PATH]: snapshot({
        '2026-12-26': { Outside: 9999999 },
        '2026-12-27': { Inbox: 3600000 },
        '2027-01-01': { Inbox: 1800000 },
        '2027-01-03': { Outside: 9999999 },
      }),
    },
  });

  await createEngine(env).refreshNote(note);

  assert.match(readFile(note), /\*\*Total: 1\.50 h\*\*/);
  assert.match(readFile(note), /\*\*Days worked: 2\*\*/);
  assert.match(readFile(note), /\| Inbox \| 1\.50 h \| 100% \|/);
});

test('notes outside every configured folder, with non-parsing titles, or in a disabled period stay untouched', async () => {
  const cp = fivePeriodConfig();
  cp.quarterly.folder = '99 - Meta/01 - Periodic Notes/Quarterly'; // disabled but pointed at a folder
  cp.daily.folder = ''; // empty folder must never mean "the whole vault"

  const outside = 'Journal/2026-12-14.md';
  const nonParsing = '99 - Meta/01 - Periodic Notes/Daily/2026-12-14-extra.md';
  const disabled = '99 - Meta/01 - Periodic Notes/Quarterly/2026-Q4.md';
  const emptyFolder = '99 - Meta/01 - Periodic Notes/Daily/2026-12-14.md';

  const { env, readFile, writes } = createEnv({
    now: NOW,
    cp,
    backups: null,
    files: {
      [outside]: 'Journal text.\n',
      [nonParsing]: 'Not a period note.\n',
      [disabled]: 'Quarterly text.\n',
      [emptyFolder]: 'Daily text.\n',
      [SNAPSHOT_PATH]: snapshot(FIVE_NOTE_DAYS),
    },
  });
  const engine = createEngine(env);

  for (const path of [outside, nonParsing, disabled, emptyFolder]) {
    const outcome = await engine.onNoteCreated(path);
    assert.equal(outcome.status, 'skipped', path);
    assert.equal(outcome.changed, false, path);
  }

  assert.deepEqual(writes, []);
  assert.equal(readFile(outside), 'Journal text.\n');
  assert.equal(readFile(nonParsing), 'Not a period note.\n');
  assert.equal(readFile(disabled), 'Quarterly text.\n');
  assert.equal(readFile(emptyFolder), 'Daily text.\n');

  const status = Object.fromEntries(
    engine.periodStatus().map((entry) => [entry.series, entry]),
  );
  assert.equal(status.quarterly.configured, false);
  assert.equal(status.quarterly.reason, 'disabled-in-calendar-plus');
  assert.equal(status.daily.configured, false);
  assert.equal(status.daily.reason, 'empty-folder');
});

test('a period folder nested inside another is recognised as the more specific period', async () => {
  const cp = fivePeriodConfig();
  cp.monthly.folder = '99 - Meta/01 - Periodic Notes/Weekly/Monthly';
  const note = '99 - Meta/01 - Periodic Notes/Weekly/Monthly/2026-12.md';
  const { env, readFile } = createEnv({
    now: NOW,
    cp,
    backups: null,
    files: { [note]: '', [SNAPSHOT_PATH]: snapshot(FIVE_NOTE_DAYS) },
  });
  const engine = createEngine(env);

  const outcome = await engine.onNoteCreated(note);

  assert.equal(outcome.periodicity, 'monthly');
  assert.equal(outcome.key, '2026-12');
  assert.match(readFile(note), /\| Week \| Hours \|/);
  assert.match(readFile(note), /\| Dec 13–19 \| 3\.00 h \|/);
});

test('a second daily series in its own folder is decorated as a daily note', async () => {
  const cp = fivePeriodConfig();
  cp.secondDaily = {
    enabled: true,
    format: 'YYYY-MM-DD',
    folder: 'Journal/Daily',
    template: '',
  };
  const note = 'Journal/Daily/2026-12-14.md';
  const { env, readFile } = createEnv({
    now: NOW,
    cp,
    backups: null,
    files: { [note]: '', [SNAPSHOT_PATH]: snapshot(FIVE_NOTE_DAYS) },
  });
  const engine = createEngine(env);

  const secondDaily = engine.periodStatus().find((entry) => entry.series === 'secondDaily');
  assert.equal(secondDaily.configured, true);
  assert.equal(secondDaily.periodicity, 'daily');

  const outcome = await engine.onNoteCreated(note);

  assert.equal(outcome.periodicity, 'daily');
  assert.equal(outcome.key, '2026-12-14');
  assert.equal(
    readFile(note),
    `${block(`## Tracked hours

**Total: 2.00 h**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.50 h | 75% |
| Inbox | 0.50 h | 25% |`)}\n`,
  );
});

test('a second daily series sharing the daily folder is skipped, and the note is still daily', async () => {
  const cp = fivePeriodConfig();
  cp.secondDaily = {
    enabled: true,
    format: 'YYYY-MM-DD',
    folder: cp.daily.folder,
    template: '',
  };
  const note = '99 - Meta/01 - Periodic Notes/Daily/2026-12-14.md';
  const { env, readFile, writes } = createEnv({
    now: NOW,
    cp,
    backups: null,
    files: { [note]: '', [SNAPSHOT_PATH]: snapshot(FIVE_NOTE_DAYS) },
  });
  const engine = createEngine(env);

  const secondDaily = engine.periodStatus().find((entry) => entry.series === 'secondDaily');
  assert.equal(secondDaily.configured, false);
  assert.equal(secondDaily.reason, 'same-folder-as-daily');

  const outcome = await engine.onNoteCreated(note);

  assert.equal(outcome.periodicity, 'daily');
  assert.equal(writes.length, 1);
  assert.match(readFile(note), /\*\*Total: 2\.00 h\*\*/);
  assert.equal(readFile(note).match(/sp-hours:start/g).length, 1);
});

test('per-period section toggles are respected and a section of another period never appears', async () => {
  const settings = createDefaultSettings();
  settings.periods.daily.sections = {
    total: true,
    daysWorked: false,
    byProject: true,
    byWeek: true, // inapplicable on a daily note
    byMonth: true, // inapplicable on a daily note
  };
  settings.periods.weekly.sections = {
    total: true,
    daysWorked: false,
    byProject: false,
    byWeek: true, // inapplicable on a weekly note
    byMonth: true, // inapplicable on a weekly note
  };

  const daily = '99 - Meta/01 - Periodic Notes/Daily/2026-12-14.md';
  const weekly = '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md';
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    settings,
    files: {
      [daily]: '',
      [weekly]: '',
      [SNAPSHOT_PATH]: snapshot(FIVE_NOTE_DAYS),
    },
  });
  const engine = createEngine(env);

  await engine.refreshNote(daily);
  await engine.refreshNote(weekly);

  assert.equal(
    readFile(daily),
    `${block(`## Tracked hours

**Total: 2.00 h**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.50 h | 75% |
| Inbox | 0.50 h | 25% |`)}\n`,
  );
  assert.equal(
    readFile(weekly),
    `${block(`## Tracked hours

**Total: 3.00 h**`)}\n`,
  );
});

test('decimals and the share toggle shape the tables from settings', async () => {
  const settings = createDefaultSettings();
  settings.decimals = 1;
  settings.showShare = false;
  const { env, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    settings,
    files: { [MONTHLY_NOTE]: '', [SNAPSHOT_PATH]: snapshot(FIVE_NOTE_DAYS) },
  });

  await createEngine(env).refreshNote(MONTHLY_NOTE);

  const content = readFile(MONTHLY_NOTE);
  assert.match(content, /\*\*Total: 3\.0 h\*\*/);
  assert.match(content, /\| Project \| Hours \|\n\| :--- \| ---: \|\n\| Draw A Box \| 2\.5 h \|/);
  assert.match(content, /\| Dec 13–19 \| 3\.0 h \|/);
  assert.doesNotMatch(content, /Share/);
});
