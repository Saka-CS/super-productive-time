'use strict';

// The weekday table on monthly, quarterly and yearly notes (#45).
//
// Driven only through the engine's public operations; expected values are
// hand-computed from the snapshot fixtures. Week convention: language `en`,
// the suite's Sunday week start (see helpers.js), unless a test sets another.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings, mergeSettings } = require('../src/engine.ts');
const { createEnv, fivePeriodConfig, periodicNotePath } = require('./helpers.js');

const HOUR = 3600000;

const NOTES = {
  daily: '99 - Meta/01 - Periodic Notes/Daily/2026-12-14.md',
  weekly: '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md',
  monthly: '99 - Meta/01 - Periodic Notes/Monthly/2026-12.md',
  quarterly: '99 - Meta/01 - Periodic Notes/Quarterly/2026-Q4.md',
  yearly: '99 - Meta/01 - Periodic Notes/Yearly/2026.md',
};

// December 2026: Tuesday the 1st, Sunday the 13th.
const DAYS = {
  '2026-12-07': { Inbox: HOUR }, // Mon
  '2026-12-13': { 'Draw A Box': 2 * HOUR }, // Sun
  '2026-12-14': { Inbox: HOUR }, // Mon
  '2026-12-19': { 'Draw A Box': HOUR }, // Sat
};

function snapshot(days, extra = {}) {
  return JSON.stringify({
    generatedAt: '2026-12-20T08:00:00+03:00',
    sourceBackup: '2026-12-20_080000.json',
    days,
    ...extra,
  });
}

function withByWeekday(period, settings = createDefaultSettings()) {
  settings.periods[period].sections.weekdayTable = true;
  return settings;
}

async function render(note, { now = '2026-12-20T09:00:00+03:00', settings, days = DAYS, extra } = {}) {
  const { env, readFile } = createEnv({
    now,
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings: settings || createDefaultSettings(),
    snapshot: snapshot(days, extra),
    files: { [note]: '' },
  });
  const outcome = await createEngine(env).refreshNote(note);
  return { outcome, content: readFile(note) };
}

test('a monthly note lists each weekday’s total hours and share after the week table', async () => {
  const { content } = await render(NOTES.monthly, { settings: withByWeekday('monthly') });

  assert.equal(
    content,
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 5.00 h** - **Tracked days: 4 / 20**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 3.00 h | 60% |
| Inbox | 2.00 h | 40% |

| Week | Hours |
| :--- | ---: |
| Dec 6–12 | 1.00 h |
| Dec 13–19 | 4.00 h |

| Weekday | Hours | Share |
| :--- | ---: | ---: |
| Sun | 2.00 h | 40% |
| Mon | 2.00 h | 40% |
| Sat | 1.00 h | 20% |
<!-- sp-hours:end -->
`,
  );
});

test('the weekday table is off by default on every period', async () => {
  for (const period of ['monthly', 'quarterly', 'yearly']) {
    const { content } = await render(NOTES[period]);
    assert.doesNotMatch(content, /\| Weekday \|/, period);
  }
  const settings = createDefaultSettings();
  for (const period of ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']) {
    assert.equal(settings.periods[period].sections.weekdayTable, false, period);
  }
});

test('the weekday table opts in strictly: a stored value other than true never enables it', async () => {
  for (const value of ['true', 1, 'yes', null]) {
    const settings = createDefaultSettings();
    settings.periods.monthly.sections.weekdayTable = value;
    const { content } = await render(NOTES.monthly, { settings: mergeSettings(settings) });
    assert.doesNotMatch(content, /\| Weekday \|/, String(value));
  }
});

test('weekly and daily notes never get a weekday table, even when a settings file asks for it', async () => {
  const settings = withByWeekday('weekly', withByWeekday('daily'));
  for (const period of ['daily', 'weekly']) {
    const { content } = await render(NOTES[period], { settings });
    assert.match(content, /\*\*Total:/, period);
    assert.doesNotMatch(content, /\| Weekday \|/, period);
  }
});

test('with a Monday week start the rows start on Monday and Sunday comes last', async () => {
  const { env, readFile } = createEnv({
    now: '2026-12-20T09:00:00+03:00',
    calendar: fivePeriodConfig({ withQuarterly: true }),
    weekStart: 1,
    backups: null,
    settings: withByWeekday('monthly'),
    snapshot: snapshot(DAYS),
    files: { [NOTES.monthly]: '' },
  });
  await createEngine(env).refreshNote(NOTES.monthly);
  assert.match(
    readFile(NOTES.monthly),
    /\| Weekday \| Hours \| Share \|\n\| :--- \| ---: \| ---: \|\n\| Mon \| 2\.00 h \| 40% \|\n\| Sat \| 1\.00 h \| 20% \|\n\| Sun \| 2\.00 h \| 40% \|\n<!-- sp-hours:end -->/,
  );
});

test('with a Wednesday week start the rows start on Wednesday', async () => {
  const { env, readFile } = createEnv({
    now: '2026-12-20T09:00:00+03:00',
    calendar: fivePeriodConfig({ withQuarterly: true }),
    weekStart: 3,
    backups: null,
    settings: withByWeekday('monthly'),
    snapshot: snapshot(DAYS),
    files: { [NOTES.monthly]: '' },
  });
  await createEngine(env).refreshNote(NOTES.monthly);
  assert.match(
    readFile(NOTES.monthly),
    /\| Weekday \| Hours \| Share \|\n\| :--- \| ---: \| ---: \|\n\| Sat \| 1\.00 h \| 20% \|\n\| Sun \| 2\.00 h \| 40% \|\n\| Mon \| 2\.00 h \| 40% \|\n<!-- sp-hours:end -->/,
  );
});

test('zero-hour weekdays appear only when zero rows are on', async () => {
  const settings = withByWeekday('monthly');
  settings.showZeroRows = true;
  const { content } = await render(NOTES.monthly, { settings });
  assert.match(
    content,
    /\| Weekday \| Hours \| Share \|\n\| :--- \| ---: \| ---: \|\n\| Sun \| 2\.00 h \| 40% \|\n\| Mon \| 2\.00 h \| 40% \|\n\| Tue \| 0\.00 h \| 0% \|\n\| Wed \| 0\.00 h \| 0% \|\n\| Thu \| 0\.00 h \| 0% \|\n\| Fri \| 0\.00 h \| 0% \|\n\| Sat \| 1\.00 h \| 20% \|\n/,
  );
});

test('with share hidden the table shows hours only, in the configured decimals', async () => {
  const settings = withByWeekday('monthly');
  settings.showShare = false;
  settings.decimals = 1;
  const { content } = await render(NOTES.monthly, { settings });
  assert.match(
    content,
    /\| Weekday \| Hours \|\n\| :--- \| ---: \|\n\| Sun \| 2\.0 h \|\n\| Mon \| 2\.0 h \|\n\| Sat \| 1\.0 h \|\n<!-- sp-hours:end -->/,
  );
});

test('quarterly and yearly rows add up to the period total across months, weekend rows unmarked', async () => {
  // Fri 2 Oct 1.5 h, Sat 3 Oct 2.25 h, Fri 6 Nov 0.75 h, Sat 19 Dec 1 h, Mon 14 Dec 0.5 h: 6.00 h.
  const days = {
    '2026-10-02': { Read: 1.5 * HOUR },
    '2026-10-03': { Read: 2.25 * HOUR },
    '2026-11-06': { Inbox: 0.75 * HOUR },
    '2026-12-14': { Inbox: 0.5 * HOUR },
    '2026-12-19': { Read: HOUR },
  };
  for (const period of ['quarterly', 'yearly']) {
    const { content } = await render(NOTES[period], { settings: withByWeekday(period), days });
    assert.match(content, /\*\*Total: 6\.00 h\*\*/, period);
    assert.match(
      content,
      /\| Month \| Hours \|\n\| :--- \| ---: \|\n\| Oct \| 3\.75 h \|\n\| Nov \| 0\.75 h \|\n\| Dec \| 1\.50 h \|\n\n\| Weekday \| Hours \| Share \|\n\| :--- \| ---: \| ---: \|\n\| Mon \| 0\.50 h \| 8% \|\n\| Fri \| 2\.25 h \| 38% \|\n\| Sat \| 3\.25 h \| 54% \|\n<!-- sp-hours:end -->/,
      period,
    );
  }
});

test('a period with no tracked hours, rendered for its activity, has no weekday table', async () => {
  const settings = withByWeekday('monthly');
  settings.periods.monthly.sections.tasksDone = true;
  settings.showZeroRows = true;
  const { outcome, content } = await render(NOTES.monthly, {
    settings,
    days: {},
    extra: { activity: { '2026-12-14': { focusSessions: 0, tasksDone: 3 } } },
  });
  assert.equal(outcome.status, 'written');
  assert.match(content, /Tasks done: 3/);
  assert.doesNotMatch(content, /\| Weekday \|/);
});

test('an Arabic display language labels the rows with Arabic short weekday names', async () => {
  // The December note is named in the language's own digits.
  const note = periodicNotePath('monthly', '٢٠٢٦-١٢');
  const { env, readFile } = createEnv({
    now: '2026-12-20T09:00:00+03:00',
    calendar: fivePeriodConfig({ withQuarterly: true }),
    language: 'ar',
    backups: null,
    settings: withByWeekday('monthly'),
    snapshot: snapshot(DAYS),
    files: { [note]: '' },
  });
  await createEngine(env).refreshNote(note);
  // moment's `ar` short names for Sunday, Monday and Saturday.
  assert.match(
    readFile(note),
    /\| Weekday \| Hours \| Share \|\n\| :--- \| ---: \| ---: \|\n\| أحد \| 2\.00 h \| 40% \|\n\| إثنين \| 2\.00 h \| 40% \|\n\| سبت \| 1\.00 h \| 20% \|\n/,
  );
});
