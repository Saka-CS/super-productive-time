'use strict';

// Weekend share: the stat line `Weekend: <hours> h (<share>%)` among the hours
// block's stats, right after Average.
//
// The weekend is whatever Calendar Plus marks as weekend days, read from the
// live options on every operation (ADR-0001). Driven only through the engine's
// public operations; expected bytes are hand-computed from the fixtures.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.js');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const NOW = '2026-12-14T10:00:00+03:00';
const HOUR = 60 * 60 * 1000;

const NOTES = {
  daily: '99 - Meta/01 - Periodic Notes/Daily/2026-12-12.md',
  // Sunday-start week 50: Sunday 6 to Saturday 12 December, already complete.
  weekly: '99 - Meta/01 - Periodic Notes/Weekly/2026-W50.md',
  monthly: '99 - Meta/01 - Periodic Notes/Monthly/2026-12.md',
  quarterly: '99 - Meta/01 - Periodic Notes/Quarterly/2026-Q4.md',
  yearly: '99 - Meta/01 - Periodic Notes/Yearly/2026.md',
};

// 10 h in week 50, on a Sunday, a Wednesday, a Friday and a Saturday.
//   Sat + Sun: 1 h + 2 h = 3 h of 10 h → 30%
//   Fri + Sat: 4 h + 1 h = 5 h of 10 h → 50%
const DAYS = {
  '2026-12-06': { 'Draw A Box': 2 * HOUR }, // Sunday
  '2026-12-09': { Inbox: 3 * HOUR }, // Wednesday
  '2026-12-11': { 'Draw A Box': 4 * HOUR }, // Friday
  '2026-12-12': { Inbox: 1 * HOUR }, // Saturday
};

function storedSnapshot({ days = DAYS, activity } = {}) {
  const value = { generatedAt: '2026-12-14T09:00:00+03:00', sourceBackup: '2026-12-14_090000.json', days };
  if (activity !== undefined) value.activity = activity;
  return JSON.stringify(value);
}

function weekendSettings(periods = ['weekly']) {
  const settings = createDefaultSettings();
  for (const period of periods) settings.periods[period].sections.weekendShare = true;
  return settings;
}

/** Calendar Plus options; `weekendDays` is left out when undefined. */
function calendarPlus(weekendDays) {
  const cp = fivePeriodConfig({ withQuarterly: true });
  if (weekendDays !== undefined) cp.weekendDays = weekendDays;
  return cp;
}

function env({ settings = weekendSettings(), cp = calendarPlus([0, 6]), files, ...rest } = {}) {
  return createEnv({
    now: NOW,
    cp,
    settings,
    snapshot: storedSnapshot(),
    files: files || { [NOTES.weekly]: '' },
    ...rest,
  });
}

function block(body) {
  return `<!-- sp-hours:start -->\n## Tracked hours\n\n${body}\n<!-- sp-hours:end -->\n`;
}

const WEEK_50_PROJECTS = `| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 6.00 h | 60% |
| Inbox | 4.00 h | 40% |`;

test('a week with Saturday and Sunday as weekend days shows their hours and share after the tracked days', async () => {
  const { env: e, readFile } = env({ cp: calendarPlus([0, 6]) });

  await createEngine(e).refreshNote(NOTES.weekly);

  assert.equal(
    readFile(NOTES.weekly),
    block(
      `**Total: 10.00 h** - **Tracked days: 4 / 7** - **Weekend: 3.00 h (30%)**\n\n${WEEK_50_PROJECTS}`,
    ),
  );
});

test('a Friday and Saturday weekend gives a different, hand-checked share from Saturday and Sunday', async () => {
  const { env: e, readFile } = env({ cp: calendarPlus([5, 6]) });

  await createEngine(e).refreshNote(NOTES.weekly);

  assert.match(readFile(NOTES.weekly), /\*\*Tracked days: 4 \/ 7\*\* - \*\*Weekend: 5\.00 h \(50%\)\*\*\n/);
});

test('changing the weekend days in Calendar Plus changes the next render with no plugin setting involved', async () => {
  const cp = calendarPlus([0, 6]);
  const settings = weekendSettings();
  const before = JSON.stringify(settings);
  const { env: e, readFile } = env({ cp, settings });
  const engine = createEngine(e);

  await engine.refreshNote(NOTES.weekly);
  assert.match(readFile(NOTES.weekly), /\*\*Weekend: 3\.00 h \(30%\)\*\*/);

  cp.weekendDays = [5, 6];
  await engine.refreshNote(NOTES.weekly);
  assert.match(readFile(NOTES.weekly), /\*\*Weekend: 5\.00 h \(50%\)\*\*/);
  assert.equal(JSON.stringify(settings), before);
});

test('weekend shading being off in Calendar Plus does not change the weekend', async () => {
  const cp = calendarPlus([5, 6]);
  cp.shadeWeekendColumns = false;
  const { env: e, readFile } = env({ cp });

  await createEngine(e).refreshNote(NOTES.weekly);

  assert.match(readFile(NOTES.weekly), /\*\*Weekend: 5\.00 h \(50%\)\*\*/);
});

test('missing or malformed weekend days fall back to Calendar Plus default of Saturday and Sunday', async () => {
  for (const weekendDays of [undefined, null, '5,6', { 5: true }, [5, 7], [-1], [5.5, 6], ['5', '6']]) {
    const { env: e, readFile } = env({ cp: calendarPlus(weekendDays) });

    await createEngine(e).refreshNote(NOTES.weekly);

    assert.match(
      readFile(NOTES.weekly),
      /\*\*Tracked days: 4 \/ 7\*\* - \*\*Weekend: 3\.00 h \(30%\)\*\*\n/,
      JSON.stringify(weekendDays),
    );
  }
});

test('no weekend days, or all seven, leave the Weekend line out', async () => {
  for (const weekendDays of [[], [0, 1, 2, 3, 4, 5, 6], [6, 5, 4, 3, 2, 1, 0, 6]]) {
    const { env: e, readFile } = env({ cp: calendarPlus(weekendDays) });

    await createEngine(e).refreshNote(NOTES.weekly);

    assert.equal(
      readFile(NOTES.weekly),
      block(`**Total: 10.00 h** - **Tracked days: 4 / 7**\n\n${WEEK_50_PROJECTS}`),
      JSON.stringify(weekendDays),
    );
  }
});

test('the Weekend line comes right after Average and uses the configured decimals', async () => {
  const settings = weekendSettings();
  settings.decimals = 1;
  settings.periods.weekly.sections.average = true;
  settings.periods.weekly.sections.focusSessions = true;
  const { env: e, readFile } = env({
    settings,
    // 0.5 h more on Sunday: weekend 3.5 h of 10.5 h is 33.33…% → 33%.
    snapshot: storedSnapshot({
      days: { ...DAYS, '2026-12-06': { 'Draw A Box': 2.5 * HOUR } },
      activity: { '2026-12-09': { focusSessions: 2, tasksDone: 0 } },
    }),
  });

  await createEngine(e).refreshNote(NOTES.weekly);

  assert.equal(
    readFile(NOTES.weekly),
    block(
      '**Total: 10.5 h** - **Tracked days: 4 / 7** - **Average: 2.6 h** - **Weekend: 3.5 h (33%)**\n' +
        '**Focus: 2 sessions**\n\n' +
        '| Project | Hours | Share |\n| :--- | ---: | ---: |\n| Draw A Box | 6.5 h | 62% |\n| Inbox | 4.0 h | 38% |',
    ),
  );
});

test('monthly, quarterly and yearly notes show the weekend share of their own total', async () => {
  // Weekend hours outside week 50 but inside the month, quarter and year.
  //   Saturday 28 November: 2 h, in Q4 and the year but not December.
  //   Sunday 4 January: 5 h, in the year only.
  const days = {
    ...DAYS,
    '2026-11-28': { Inbox: 2 * HOUR },
    '2026-01-04': { Inbox: 5 * HOUR },
  };
  const periods = ['monthly', 'quarterly', 'yearly'];
  const { env: e, readFile } = env({
    settings: weekendSettings(periods),
    snapshot: storedSnapshot({ days }),
    files: Object.fromEntries(periods.map((period) => [NOTES[period], ''])),
  });
  const engine = createEngine(e);

  for (const period of periods) await engine.refreshNote(NOTES[period]);

  // December: 3 h of 10 h. Q4: 5 h of 12 h = 41.67% → 42%. Year: 10 h of 17 h = 58.8% → 59%.
  assert.match(readFile(NOTES.monthly), /\*\*Total: 10\.00 h\*\* - \*\*Tracked days: 4 \/ 14\*\* - \*\*Weekend: 3\.00 h \(30%\)\*\*\n/);
  assert.match(readFile(NOTES.quarterly), /\*\*Total: 12\.00 h\*\* - \*\*Tracked days: 5 \/ 75\*\* - \*\*Weekend: 5\.00 h \(42%\)\*\*\n/);
  assert.match(readFile(NOTES.yearly), /\*\*Total: 17\.00 h\*\* - \*\*Tracked days: 6 \/ 348\*\* - \*\*Weekend: 10\.00 h \(59%\)\*\*\n/);
});

test('weekend share is off by default and never offered on daily notes', async () => {
  const defaults = createDefaultSettings();
  for (const period of ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']) {
    assert.equal(defaults.periods[period].sections.weekendShare, false, period);
  }

  const settings = createDefaultSettings();
  settings.periods.daily.sections.weekendShare = true;
  const { env: e, readFile } = env({
    settings,
    files: { [NOTES.daily]: '', [NOTES.weekly]: '' },
  });
  const engine = createEngine(e);

  assert.equal(engine.applicableSections('daily').includes('weekendShare'), false);
  await engine.refreshNote(NOTES.daily);
  await engine.refreshNote(NOTES.weekly);

  assert.doesNotMatch(readFile(NOTES.daily), /Weekend:/);
  assert.doesNotMatch(readFile(NOTES.weekly), /Weekend:/);
});

test('a zero-hour week rendered for its focus sessions has no Weekend line', async () => {
  const settings = weekendSettings();
  settings.periods.weekly.sections.focusSessions = true;
  const { env: e, readFile } = env({
    settings,
    snapshot: storedSnapshot({
      days: {},
      activity: { '2026-12-12': { focusSessions: 3, tasksDone: 0 } },
    }),
  });

  await createEngine(e).refreshNote(NOTES.weekly);

  assert.equal(
    readFile(NOTES.weekly),
    block('**Total: 0.00 h** - **Tracked days: 0 / 7**\n**Focus: 3 sessions**'),
  );
});

test('turning weekend share on never makes an empty week renderable', async () => {
  const { env: e, readFile, writes } = env({ snapshot: storedSnapshot({ days: {} }) });

  const outcome = await createEngine(e).refreshNote(NOTES.weekly);

  assert.equal(outcome.reason, 'no-renderable-data');
  assert.deepEqual(writes, []);
  assert.equal(readFile(NOTES.weekly), '');
});

test('backfill creates weekly notes whose Weekend line follows the live Calendar Plus weekend', async () => {
  const { env: e, readFile } = env({ cp: calendarPlus([5, 6]), files: {} });
  const engine = createEngine(e);

  await engine.planBackfill();
  const result = await engine.executeBackfill([{ period: 'weekly', createMode: 'block-only' }]);

  assert.equal(result.created, 1);
  assert.equal(
    readFile(NOTES.weekly),
    block(
      `**Total: 10.00 h** - **Tracked days: 4 / 7** - **Weekend: 5.00 h (50%)**\n\n${WEEK_50_PROJECTS}`,
    ),
  );
});
