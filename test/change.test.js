'use strict';

// Change vs the previous period: average tracked hours per elapsed day in the
// current window against the matching prior window.
//
// Driven only through the engine's public operations; expected values are
// hand-computed from the snapshot fixtures. Calendar convention: locale-en,
// Sunday-start weeks (see helpers.js). Every clock carries an explicit offset
// and the host timezone is pinned to match, so local days never drift.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings, mergeSettings } = require('../src/engine.js');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const SNAPSHOT_PATH = 'super-productive-time/snapshot.json';
const FOLDER = '99 - Meta/01 - Periodic Notes';
const note = {
  weekly: (key) => `${FOLDER}/Weekly/${key}.md`,
  monthly: (key) => `${FOLDER}/Monthly/${key}.md`,
  quarterly: (key) => `${FOLDER}/Quarterly/${key}.md`,
  yearly: (key) => `${FOLDER}/Yearly/${key}.md`,
};

const HOUR = 3600000;

/** One project's tracked hours on every day from `from` through `to` inclusive. */
function everyDay(from, to, hours, project = 'Draw A Box') {
  const days = {};
  const cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cursor <= end) {
    days[cursor.toISOString().slice(0, 10)] = { [project]: Math.round(hours * HOUR) };
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

function snapshotJson(days, activity) {
  const doc = {
    generatedAt: '2026-12-14T08:00:00+03:00',
    sourceBackup: '2026-12-14_080000.json',
    days,
  };
  if (activity) doc.activity = activity;
  return JSON.stringify(doc);
}

function withChange(period, extra = {}) {
  const settings = createDefaultSettings();
  Object.assign(settings.periods[period].sections, { change: true, ...extra });
  return settings;
}

async function render(path, { now, settings, days, activity }) {
  const { env, readFile } = createEnv({
    now,
    cp: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings,
    files: { [path]: '', [SNAPSHOT_PATH]: snapshotJson(days, activity) },
  });
  const outcome = await createEngine(env).refreshNote(path);
  return { outcome, content: readFile(path) };
}

/** The bold stat lines of a rendered block (lines starting with `**`). */
function statLines(content) {
  return content.split('\n').filter((line) => line.startsWith('**'));
}

test('a completed week compares with the full previous week on the secondary line, after focus and tasks done', async () => {
  // W51 2026: Sun 13 to Sat 19 December, 2.00 h every day = 2.00 h/day.
  // W50: Sun 6 to Sat 12 December, 1.00 h every day = 1.00 h/day.
  const days = { ...everyDay('2026-12-06', '2026-12-12', 1), ...everyDay('2026-12-13', '2026-12-19', 2) };
  const activity = { '2026-12-14': { focusSessions: 4, tasksDone: 3 } };
  const settings = withChange('weekly', { focusSessions: true, tasksDone: true });

  const { content } = await render(note.weekly('2026-W51'), {
    now: '2026-12-20T09:00:00+03:00',
    settings,
    days,
    activity,
  });

  assert.equal(
    content,
    `<!-- sp-hours:start -->
## Tracked hours

**Total: 14.00 h** - **Tracked days: 7 / 7**
**Focus: 4 sessions** - **Tasks done: 3** - **vs last week: +1.00 h/day (+100%)**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 14.00 h | 100% |
<!-- sp-hours:end -->
`,
  );
});

test('a week counts as complete on its last day, so it compares in full with no partial label', async () => {
  const days = { ...everyDay('2026-12-06', '2026-12-12', 1), ...everyDay('2026-12-13', '2026-12-19', 2) };
  const { content } = await render(note.weekly('2026-W51'), {
    now: '2026-12-19T09:00:00+03:00',
    settings: withChange('weekly'),
    days,
  });
  // An old snapshot without activity still compares; the change stands alone.
  assert.deepEqual(statLines(content), [
    '**Total: 14.00 h** - **Tracked days: 7 / 7**',
    '**vs last week: +1.00 h/day (+100%)**',
  ]);
});

test('a partial week compares the same weekday span and divides by elapsed days, not tracked days', async () => {
  // Today is Tuesday 15 December: K = 3 (Sun 13 to Tue 15).
  // Current: 3 h on Sun, nothing Mon, 3 h on Tue = 6 h / 3 days = 2.00 h/day.
  // Prior: Sun 6 to Tue 8 at 1 h = 1.00 h/day; the rest of W50 is ignored.
  const days = {
    ...everyDay('2026-12-06', '2026-12-08', 1),
    ...everyDay('2026-12-09', '2026-12-12', 10),
    '2026-12-13': { 'Draw A Box': 3 * HOUR },
    '2026-12-15': { 'Draw A Box': 3 * HOUR },
  };
  const { content } = await render(note.weekly('2026-W51'), {
    now: '2026-12-15T10:00:00+03:00',
    settings: withChange('weekly'),
    days,
  });
  assert.deepEqual(statLines(content), [
    '**Total: 6.00 h** - **Tracked days: 2 / 3**',
    '**vs last week: +1.00 h/day (+100%) (As of Tuesday)**',
  ]);
});

test('a drop renders with an ASCII minus, configured decimals and a rounded whole percent', async () => {
  // Current 1.00 h/day against prior 1.50 h/day: -0.50 h/day, -33.3% -> -33%.
  const days = { ...everyDay('2026-12-06', '2026-12-12', 1.5), ...everyDay('2026-12-13', '2026-12-19', 1) };
  const settings = withChange('weekly');
  settings.decimals = 1;
  const { content } = await render(note.weekly('2026-W51'), { now: '2026-12-20T09:00:00+03:00', settings, days });
  assert.deepEqual(statLines(content), [
    '**Total: 7.0 h** - **Tracked days: 7 / 7**',
    '**vs last week: -0.5 h/day (-33%)**',
  ]);
});

test('a change that rounds to zero is shown as plus zero, never negative zero', async () => {
  // Prior gets 25.2 s more over the week: 1.001 h/day against 1.000 h/day.
  const days = { ...everyDay('2026-12-06', '2026-12-12', 1), ...everyDay('2026-12-13', '2026-12-19', 1) };
  days['2026-12-06'] = { 'Draw A Box': HOUR + 25200 };
  const { content } = await render(note.weekly('2026-W51'), {
    now: '2026-12-20T09:00:00+03:00',
    settings: withChange('weekly'),
    days,
  });
  assert.match(content, /^\*\*vs last week: \+0\.00 h\/day \(\+0%\)\*\*$/m);
});

test('a percent never carries a sign the rounded h/day delta does not show', async () => {
  // Current 0.248 h/day against prior 0.25 h/day: -0.002 h/day shows as
  // +0.00, so its -0.8% must not show as -1%.
  const days = { ...everyDay('2026-12-06', '2026-12-12', 0.25), ...everyDay('2026-12-13', '2026-12-19', 0.248) };
  const { content } = await render(note.weekly('2026-W51'), {
    now: '2026-12-20T09:00:00+03:00',
    settings: withChange('weekly'),
    days,
  });
  assert.match(content, /^\*\*vs last week: \+0\.00 h\/day \(\+0%\)\*\*$/m);
});

test('a half percent rounds away from zero for drops and gains alike', async () => {
  // Against prior 2.00 h/day: 1.75 h/day is exactly -12.5%, 2.25 h/day +12.5%.
  const prior = everyDay('2026-12-06', '2026-12-12', 2);
  const drop = await render(note.weekly('2026-W51'), {
    now: '2026-12-20T09:00:00+03:00',
    settings: withChange('weekly'),
    days: { ...prior, ...everyDay('2026-12-13', '2026-12-19', 1.75) },
  });
  const gain = await render(note.weekly('2026-W51'), {
    now: '2026-12-20T09:00:00+03:00',
    settings: withChange('weekly'),
    days: { ...prior, ...everyDay('2026-12-13', '2026-12-19', 2.25) },
  });
  assert.match(drop.content, /^\*\*vs last week: -0\.25 h\/day \(-13%\)\*\*$/m);
  assert.match(gain.content, /^\*\*vs last week: \+0\.25 h\/day \(\+13%\)\*\*$/m);
});

test('a partial month compares the same day count from each start and labels it over the month length', async () => {
  // 18 December: Dec 1-18 at 2 h against Nov 1-18 at 1 h; late November ignored.
  const days = {
    ...everyDay('2026-11-01', '2026-11-18', 1),
    ...everyDay('2026-11-19', '2026-11-30', 5),
    ...everyDay('2026-12-01', '2026-12-18', 2),
  };
  const { content } = await render(note.monthly('2026-12'), {
    now: '2026-12-18T10:00:00+03:00',
    settings: withChange('monthly'),
    days,
  });
  assert.match(content, /^\*\*vs Nov: \+1\.00 h\/day \(\+100%\) \(18 \/ 31\)\*\*$/m);
});

test('a short prior February caps both windows at its length', async () => {
  // 30 March 2027 against a 28-day February: compare Mar 1-28 with Feb 1-28.
  const days = {
    ...everyDay('2027-02-01', '2027-02-28', 1),
    ...everyDay('2027-03-01', '2027-03-28', 2),
    ...everyDay('2027-03-29', '2027-03-30', 10),
  };
  const { content } = await render(note.monthly('2027-03'), {
    now: '2027-03-30T10:00:00+03:00',
    settings: withChange('monthly'),
    days,
  });
  assert.match(content, /^\*\*vs Feb: \+1\.00 h\/day \(\+100%\) \(28 \/ 31\)\*\*$/m);
});

test('a leap-year February caps both windows at 29 days', async () => {
  const days = {
    ...everyDay('2028-02-01', '2028-02-29', 1),
    ...everyDay('2028-03-01', '2028-03-29', 2),
    '2028-03-30': { 'Draw A Box': 10 * HOUR },
  };
  const { content } = await render(note.monthly('2028-03'), {
    now: '2028-03-30T10:00:00+03:00',
    settings: withChange('monthly'),
    days,
  });
  assert.match(content, /^\*\*vs Feb: \+1\.00 h\/day \(\+100%\) \(29 \/ 31\)\*\*$/m);
});

test("a completed January compares with the previous year's December, each over its full length", async () => {
  // Jan 2027 at 1 h/day against Dec 2026 at 2 h/day.
  const days = { ...everyDay('2026-12-01', '2026-12-31', 2), ...everyDay('2027-01-01', '2027-01-31', 1) };
  const { content } = await render(note.monthly('2027-01'), {
    now: '2027-02-05T10:00:00+03:00',
    settings: withChange('monthly'),
    days,
  });
  assert.match(content, /^\*\*vs Dec: -1\.00 h\/day \(-50%\)\*\*$/m);
});

test('completed periods of different lengths compare averages per day, not totals', async () => {
  // Feb 2027 (28 days) at 3 h/day against Jan 2027 (31 days) at 2 h/day.
  const days = { ...everyDay('2027-01-01', '2027-01-31', 2), ...everyDay('2027-02-01', '2027-02-28', 3) };
  const { content } = await render(note.monthly('2027-02'), {
    now: '2027-02-28T10:00:00+03:00',
    settings: withChange('monthly'),
    days,
  });
  assert.match(content, /^\*\*vs Jan: \+1\.00 h\/day \(\+50%\)\*\*$/m);
});

test('a completed quarter compares with the full previous quarter', async () => {
  const days = { ...everyDay('2026-07-01', '2026-09-30', 2), ...everyDay('2026-10-01', '2026-12-31', 3) };
  const { content } = await render(note.quarterly('2026-Q4'), {
    now: '2027-01-02T10:00:00+03:00',
    settings: withChange('quarterly'),
    days,
  });
  assert.match(content, /^\*\*vs Q3: \+1\.00 h\/day \(\+50%\)\*\*$/m);
});

test('a partial first quarter compares across the year boundary and labels days over the quarter length', async () => {
  // 10 February 2027: K = 31 + 10 = 41. Q1 2027 has 90 days.
  // Prior window: Oct 1 to Nov 10 2026 (41 days) at 1 h; the rest of Q4 is ignored.
  const days = {
    ...everyDay('2026-10-01', '2026-11-10', 1),
    ...everyDay('2026-11-11', '2026-12-31', 9),
    ...everyDay('2027-01-01', '2027-02-10', 2),
  };
  const { content } = await render(note.quarterly('2027-Q1'), {
    now: '2027-02-10T10:00:00+03:00',
    settings: withChange('quarterly'),
    days,
  });
  assert.match(content, /^\*\*vs Q4: \+1\.00 h\/day \(\+100%\) \(41 \/ 90\)\*\*$/m);
});

test('a leap-year first quarter is 91 days long', async () => {
  const days = { ...everyDay('2027-10-01', '2027-10-05', 1), ...everyDay('2028-01-01', '2028-01-05', 2) };
  const { content } = await render(note.quarterly('2028-Q1'), {
    now: '2028-01-05T10:00:00+03:00',
    settings: withChange('quarterly'),
    days,
  });
  assert.match(content, /^\*\*vs Q4: \+1\.00 h\/day \(\+100%\) \(5 \/ 91\)\*\*$/m);
});

test('change is suppressed when there is nothing honest to compare', async () => {
  const weekly = note.weekly('2026-W51');
  const full = { ...everyDay('2026-12-06', '2026-12-12', 1), ...everyDay('2026-12-13', '2026-12-19', 2) };
  const cases = {
    'off by default': { now: '2026-12-20T09:00:00+03:00', settings: createDefaultSettings(), days: full },
    'a future period has no elapsed days': {
      now: '2026-12-10T09:00:00+03:00',
      settings: withChange('weekly'),
      days: full,
    },
    'the current window has no tracked days': {
      // Tuesday; the only current hours fall on Thursday.
      now: '2026-12-15T09:00:00+03:00',
      settings: withChange('weekly'),
      days: { ...everyDay('2026-12-06', '2026-12-12', 1), '2026-12-17': { 'Draw A Box': HOUR } },
    },
    'the prior window has no tracked days': {
      now: '2026-12-20T09:00:00+03:00',
      settings: withChange('weekly'),
      days: everyDay('2026-12-13', '2026-12-19', 2),
    },
    'the prior hours fall outside the capped prior window': {
      // Monday: K = 2 (Sun 6, Mon 7); prior hours only on Fri 11.
      now: '2026-12-14T09:00:00+03:00',
      settings: withChange('weekly'),
      days: { '2026-12-11': { 'Draw A Box': HOUR }, ...everyDay('2026-12-13', '2026-12-14', 2) },
    },
  };
  for (const [name, { now, settings, days }] of Object.entries(cases)) {
    const { content } = await render(weekly, { now, settings, days });
    assert.match(content, /\*\*Total:/, name);
    assert.doesNotMatch(content, /vs /, name);
  }
});

test('change opts in strictly: a stored value other than true never enables it', async () => {
  const days = { ...everyDay('2026-12-06', '2026-12-12', 1), ...everyDay('2026-12-13', '2026-12-19', 2) };
  for (const value of ['true', 1, 'yes', null]) {
    const settings = createDefaultSettings();
    settings.periods.weekly.sections.change = value;
    const { content } = await render(note.weekly('2026-W51'), { now: '2026-12-20T09:00:00+03:00', settings, days });
    assert.doesNotMatch(content, /vs last week/, String(value));
  }
});

test('change defaults off for every period and is offered only on weekly, monthly and quarterly notes', () => {
  const defaults = createDefaultSettings();
  for (const period of ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']) {
    assert.equal(defaults.periods[period].sections.change, false, period);
  }
  assert.equal(mergeSettings({ periods: { weekly: { sections: {} } } }).periods.weekly.sections.change, false);

  const engine = createEngine(createEnv({ cp: fivePeriodConfig({ withQuarterly: true }) }).env);
  for (const period of ['weekly', 'monthly', 'quarterly']) {
    const sections = engine.applicableSections(period);
    const at = sections.indexOf('tasksDone');
    assert.deepEqual(sections.slice(at, at + 2), ['tasksDone', 'change'], period);
  }
  assert.equal(engine.applicableSections('daily').includes('change'), false);
  assert.equal(engine.applicableSections('yearly').includes('change'), false);
});

test('a yearly note renders no change even when settings ask for it', async () => {
  const days = { ...everyDay('2025-01-01', '2025-12-31', 1), ...everyDay('2026-01-01', '2026-12-31', 2) };
  const settings = createDefaultSettings();
  settings.periods.yearly.sections.change = true;
  const { content } = await render(note.yearly('2026'), { now: '2027-01-05T09:00:00+03:00', settings, days });
  assert.match(content, /\*\*Total: 730\.00 h\*\*/);
  assert.doesNotMatch(content, /vs /);
});

test('labels follow the moment locale for the weekday and the prior month name', async () => {
  const moment = require('moment');
  moment.defineLocale('xx-test', {
    parentLocale: 'en',
    week: { dow: 0, doy: 6 },
    weekdays: ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'],
    monthsShort: ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'],
  });

  const weekly = note.weekly('2026-W51');
  const monthly = note.monthly('2027-01');
  const days = { ...everyDay('2026-12-01', '2026-12-31', 1), ...everyDay('2027-01-01', '2027-01-05', 2) };
  const settings = withChange('weekly');
  settings.periods.monthly.sections.change = true;
  const { env, readFile } = createEnv({
    now: '2026-12-15T10:00:00+03:00',
    cp: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings,
    files: { [weekly]: '', [monthly]: '', [SNAPSHOT_PATH]: snapshotJson(days) },
  });
  try {
    moment.locale('xx-test');
    await createEngine(env).refreshNote(weekly);
    env.now = () => moment('2027-01-05T10:00:00+03:00');
    await createEngine(env).refreshNote(monthly);
  } finally {
    moment.locale('en');
  }

  assert.match(readFile(weekly), /^\*\*vs last week: \+0\.00 h\/day \(\+0%\) \(As of Dienstag\)\*\*$/m);
  assert.match(readFile(monthly), /^\*\*vs Dez: \+1\.00 h\/day \(\+100%\) \(5 \/ 31\)\*\*$/m);
});
