'use strict';

// The settings page's promises, observed as markdown in notes.
//
// Everything here drives the engine through its public operations: the plugin
// settings are input, the note's text is output. The settings tab itself is
// adapter code and is exercised by the acceptance run, not by these tests.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createEngine,
  createDefaultSettings,
  mergeSettings,
} = require('../src/engine.ts');
const { createEnv, fivePeriodConfig, weeklyOnlyConfig } = require('./helpers.js');

const NOW = '2026-12-14T10:44:55+03:00';
const WEEKLY_NOTE = '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md';

const PERIOD_NOTES = {
  daily: '99 - Meta/01 - Periodic Notes/Daily/2026-12-14.md',
  weekly: WEEKLY_NOTE,
  monthly: '99 - Meta/01 - Periodic Notes/Monthly/2026-12.md',
  quarterly: '99 - Meta/01 - Periodic Notes/Quarterly/2026-Q4.md',
  yearly: '99 - Meta/01 - Periodic Notes/Yearly/2026.md',
};

// Whole-hour values so each decimals setting has an unambiguous answer.
const DAYS = {
  '2026-12-13': { 'Draw A Box': 7200000 },
  '2026-12-14': { Inbox: 3600000 },
};

function snapshot(days = DAYS) {
  return JSON.stringify({
    generatedAt: NOW,
    sourceBackup: '2026-12-14_104455.json',
    days,
  });
}

function block(body) {
  return `<!-- sp-hours:start -->\n${body}\n<!-- sp-hours:end -->`;
}

const WEEKLY_BODY = `## Tracked hours

**Total: 3.00 h** - **Tracked days: 2 / 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 2.00 h | 67% |
| Inbox | 1.00 h | 33% |`;

function weeklyEnv(settings, content = '---\ntags: journal\n---\n# Week 51\n\nTemplate text.\n') {
  return createEnv({
    now: NOW,
    calendar: weeklyOnlyConfig(),
    backups: null,
    settings,
    snapshot: snapshot(),
    files: {
      [WEEKLY_NOTE]: content,
    },
  });
}

test('heading text and level shape the block', async () => {
  const settings = createDefaultSettings();
  settings.heading = 'Hours so far';
  settings.headingLevel = 3;
  const { env, readFile } = weeklyEnv(settings);

  await createEngine(env).refreshNote(WEEKLY_NOTE);

  assert.equal(
    readFile(WEEKLY_NOTE),
    `---\ntags: journal\n---\n${block(
      `### Hours so far

**Total: 3.00 h** - **Tracked days: 2 / 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 2.00 h | 67% |
| Inbox | 1.00 h | 33% |`,
    )}\n\n# Week 51\n\nTemplate text.\n`,
  );
});

test('an empty heading text omits the heading line', async () => {
  const settings = createDefaultSettings();
  settings.heading = '';
  const { env, readFile } = weeklyEnv(settings);

  await createEngine(env).refreshNote(WEEKLY_NOTE);

  assert.equal(
    readFile(WEEKLY_NOTE),
    `---\ntags: journal\n---\n${block(
      `**Total: 3.00 h** - **Tracked days: 2 / 2**\n\n| Project | Hours | Share |\n| :--- | ---: | ---: |\n| Draw A Box | 2.00 h | 67% |\n| Inbox | 1.00 h | 33% |`,
    )}\n\n# Week 51\n\nTemplate text.\n`,
  );
});

test('zero decimals render whole hours', async () => {
  const settings = createDefaultSettings();
  settings.decimals = 0;
  const { env, readFile } = weeklyEnv(settings);

  await createEngine(env).refreshNote(WEEKLY_NOTE);

  const content = readFile(WEEKLY_NOTE);
  assert.match(content, /\*\*Total: 3 h\*\*/);
  assert.match(content, /\| Draw A Box \| 2 h \| 67% \|/);
  assert.match(content, /\| Inbox \| 1 h \| 33% \|/);
});

test('the share column can be switched off', async () => {
  const settings = createDefaultSettings();
  settings.showShare = false;
  const { env, readFile } = weeklyEnv(settings);

  await createEngine(env).refreshNote(WEEKLY_NOTE);

  const content = readFile(WEEKLY_NOTE);
  assert.doesNotMatch(content, /Share/);
  assert.match(content, /\| Project \| Hours \|\n\| :--- \| ---: \|\n\| Draw A Box \| 2\.00 h \|/);
});

test('the block goes at the end of the note when the insertion point says so', async () => {
  const settings = createDefaultSettings();
  settings.insertion = 'end';
  const { env, readFile } = weeklyEnv(settings);

  await createEngine(env).refreshNote(WEEKLY_NOTE);

  assert.equal(
    readFile(WEEKLY_NOTE),
    `---\ntags: journal\n---\n# Week 51\n\nTemplate text.\n\n${block(WEEKLY_BODY)}\n`,
  );
});

test('after frontmatter remains the default insertion point', async () => {
  const { env, readFile } = weeklyEnv(createDefaultSettings());

  await createEngine(env).refreshNote(WEEKLY_NOTE);

  assert.equal(
    readFile(WEEKLY_NOTE),
    `---\ntags: journal\n---\n${block(WEEKLY_BODY)}\n\n# Week 51\n\nTemplate text.\n`,
  );
});

test('each period master switch off leaves its notes untouched and reports why', async () => {
  for (const [period, note] of Object.entries(PERIOD_NOTES)) {
    const calendar = fivePeriodConfig({ withQuarterly: true });
    calendar[period].enabled = false;

    const { env, readFile, writes } = createEnv({
      now: NOW,
      calendar,
      backups: null,
      snapshot: snapshot(),
      files: { [note]: 'Existing text.\n' },
    });
    const engine = createEngine(env);

    const refreshed = await engine.refreshNote(note);
    assert.equal(refreshed.changed, false, period);
    assert.equal(refreshed.status, 'skipped', period);

    const created = await engine.onNoteCreated(note);
    assert.equal(created.changed, false, period);
    assert.equal(created.status, 'skipped', period);

    assert.deepEqual(writes, [], period);
    assert.equal(readFile(note), 'Existing text.\n', period);

    const entry = engine.periodStatus().find((candidate) => candidate.period === period);
    assert.equal(entry.usable, false, period);
    assert.equal(entry.reason, 'disabled-in-settings', period);
  }
});

test('every applicable section can be switched off independently', async () => {
  const absent = {
    total: /\*\*Total:/,
    trackedDays: /Tracked days:/,
    average: /Average:/,
    weekendShare: /Weekend:/,
    focusSessions: /Focus:/,
    tasksDone: /Tasks done:/,
    tasksCreated: / created\)/,
    change: /\*\*vs /,
    projectTable: /\| Project \|/,
    shareChange: /Δ share/,
    weekTable: /\| Week \|/,
    monthTable: /\| Month \|/,
    weekdayTable: /\| Weekday \|/,
  };

  for (const [period, note] of Object.entries(PERIOD_NOTES)) {
    const applicable = createEngine(
      createEnv({ now: NOW, calendar: fivePeriodConfig({ withQuarterly: true }) }).env,
    ).applicableSections(period);

    for (const section of applicable) {
      const settings = createDefaultSettings();
      settings.periods[period].sections[section] = false;

      const { env, readFile, writes } = createEnv({
        now: NOW,
        calendar: fivePeriodConfig({ withQuarterly: true }),
        backups: null,
        settings,
        snapshot: snapshot(),
        files: { [note]: '' },
      });

      await createEngine(env).refreshNote(note);

      const content = readFile(note);
      assert.equal(writes.length, 1, `${period}/${section} should render`);
      assert.doesNotMatch(content, absent[section], `${period}/${section} should be absent`);
      if (section !== 'total') {
        assert.match(content, /\*\*Total:/, `${period}/${section} keeps the total`);
      }
    }
  }
});

test('daily notes never offer tracked days, even when a settings file asks for it', async () => {
  const settings = createDefaultSettings();
  settings.periods.daily.sections.trackedDays = true;
  const { env, readFile } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    settings,
    snapshot: snapshot(),
    files: { [PERIOD_NOTES.daily]: '' },
  });
  const engine = createEngine(env);

  assert.deepEqual(engine.applicableSections('daily'), ['total', 'focusSessions', 'tasksDone', 'tasksCreated', 'projectTable']);

  await engine.refreshNote(PERIOD_NOTES.daily);

  assert.doesNotMatch(readFile(PERIOD_NOTES.daily), /Tracked days:/);
});

test('sections belonging to another period are never offered and never render', async () => {
  const engine = createEngine(
    createEnv({ now: NOW, calendar: fivePeriodConfig({ withQuarterly: true }) }).env,
  );

  assert.deepEqual(engine.applicableSections('daily'), ['total', 'focusSessions', 'tasksDone', 'tasksCreated', 'projectTable']);
  assert.deepEqual(engine.applicableSections('weekly'), [
    'total',
    'trackedDays',
    'average',
    'weekendShare',
    'focusSessions',
    'tasksDone',
    'tasksCreated',
    'change',
    'projectTable',
    'shareChange',
  ]);
  assert.deepEqual(engine.applicableSections('monthly'), [
    'total',
    'trackedDays',
    'average',
    'weekendShare',
    'focusSessions',
    'tasksDone',
    'tasksCreated',
    'change',
    'projectTable',
    'shareChange',
    'weekTable',
    'weekdayTable',
  ]);
  assert.deepEqual(engine.applicableSections('quarterly'), [
    'total',
    'trackedDays',
    'average',
    'weekendShare',
    'focusSessions',
    'tasksDone',
    'tasksCreated',
    'change',
    'projectTable',
    'shareChange',
    'monthTable',
    'weekdayTable',
  ]);
  assert.deepEqual(engine.applicableSections('yearly'), [
    'total',
    'trackedDays',
    'average',
    'weekendShare',
    'focusSessions',
    'tasksDone',
    'tasksCreated',
    'projectTable',
    'shareChange',
    'monthTable',
    'weekdayTable',
  ]);
  assert.deepEqual(engine.applicableSections('hourly'), []);

  const settings = createDefaultSettings();
  settings.periods.daily.sections.weekTable = true;
  settings.periods.daily.sections.monthTable = true;
  settings.periods.monthly.sections.monthTable = true;
  settings.periods.quarterly.sections.weekTable = true;
  settings.periods.yearly.sections.weekTable = true;

  const files = {
    [PERIOD_NOTES.daily]: '',
    [PERIOD_NOTES.monthly]: '',
    [PERIOD_NOTES.quarterly]: '',
    [PERIOD_NOTES.yearly]: '',
  };
  const { env, readFile } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings,
    snapshot: snapshot(),
    files,
  });
  const renderer = createEngine(env);

  for (const period of ['daily', 'monthly', 'quarterly', 'yearly']) {
    await renderer.refreshNote(PERIOD_NOTES[period]);
  }

  assert.doesNotMatch(readFile(PERIOD_NOTES.daily), /\| Week \||\| Month \|/);
  assert.doesNotMatch(readFile(PERIOD_NOTES.monthly), /\| Month \|/);
  assert.doesNotMatch(readFile(PERIOD_NOTES.quarterly), /\| Week \|/);
  assert.doesNotMatch(readFile(PERIOD_NOTES.yearly), /\| Week \|/);
});

test('the default settings round-trip through a saved data.json unchanged', () => {
  const defaults = createDefaultSettings();

  assert.deepEqual(mergeSettings(JSON.parse(JSON.stringify(defaults))), defaults);
  assert.deepEqual(mergeSettings({}), defaults);
  assert.deepEqual(mergeSettings(null), defaults);
});

test('a shaped settings file survives a reload byte for byte', () => {
  const shaped = createDefaultSettings();
  shaped.backupsDir = '/home/person/sp-backups';
  shaped.heading = 'Hours';
  shaped.headingLevel = 4;
  shaped.decimals = 1;
  shaped.showShare = false;
  shaped.showZeroRows = true;
  shaped.insertion = 'end';
  shaped.periods.daily.enabled = false;
  shaped.periods.monthly.sections.weekTable = false;
  shaped.periods.yearly.sections.monthTable = false;

  assert.deepEqual(mergeSettings(JSON.parse(JSON.stringify(shaped))), shaped);
});

test('partial and legacy settings files merge over the defaults', () => {
  const defaults = createDefaultSettings();
  const merged = mergeSettings({
    decimals: 1,
    periods: {
      weekly: { sections: { projectTable: false } },
      monthly: { enabled: true, folder: 'Months' },
    },
  });

  assert.equal(merged.decimals, 1);
  assert.equal(merged.heading, defaults.heading);
  assert.equal(merged.headingLevel, defaults.headingLevel);
  assert.equal(merged.insertion, defaults.insertion);
  assert.equal(merged.backupsDir, '');
  assert.equal(merged.periods.weekly.enabled, true);
  assert.deepEqual(merged.periods.weekly.sections, {
    total: true,
    trackedDays: true,
    average: false,
    weekendShare: false,
    focusSessions: false,
    tasksDone: true,
    tasksCreated: true,
    change: false,
    projectTable: false,
    shareChange: false,
    weekTable: false,
    monthTable: false,
    weekdayTable: false,
  });
  assert.equal(merged.periods.monthly.enabled, true);
  assert.equal(merged.periods.monthly.folder, 'Months');
  assert.equal(merged.periods.monthly.format, 'YYYY-MM');
  assert.deepEqual(merged.periods.monthly.sections, defaults.periods.monthly.sections);
});

test('invalid decimals, heading level and insertion fall back safely', () => {
  for (const decimals of [-1, 3, 1.5, '1', null, NaN]) {
    assert.equal(mergeSettings({ decimals }).decimals, 2, String(decimals));
  }
  for (const headingLevel of [0, 7, 2.5, '2', null]) {
    assert.equal(mergeSettings({ headingLevel }).headingLevel, 2, String(headingLevel));
  }
  for (const insertion of ['middle', '', null, 7]) {
    assert.equal(
      mergeSettings({ insertion }).insertion,
      'after-frontmatter',
      String(insertion),
    );
  }

  assert.equal(mergeSettings({ decimals: 0 }).decimals, 0);
  assert.equal(mergeSettings({ headingLevel: 1 }).headingLevel, 1);
  assert.equal(mergeSettings({ headingLevel: 6 }).headingLevel, 6);
  assert.equal(mergeSettings({ insertion: 'end' }).insertion, 'end');
});

test('the weekend defaults to Saturday and Sunday and survives a reload', () => {
  assert.deepEqual(createDefaultSettings().weekendDays, [0, 6]);

  const shaped = createDefaultSettings();
  shaped.weekendDays = [5, 6];
  assert.deepEqual(mergeSettings(JSON.parse(JSON.stringify(shaped))).weekendDays, [5, 6]);

  // An empty weekend and all seven days are choices, not errors.
  assert.deepEqual(mergeSettings({ weekendDays: [] }).weekendDays, []);
  assert.deepEqual(mergeSettings({ weekendDays: [0, 1, 2, 3, 4, 5, 6] }).weekendDays, [0, 1, 2, 3, 4, 5, 6]);
});

test('a malformed weekend falls back to Saturday and Sunday', () => {
  for (const weekendDays of [null, '5,6', { 5: true }, [5, 7], [-1], [5.5, 6], ['5', '6']]) {
    assert.deepEqual(mergeSettings({ weekendDays }).weekendDays, [0, 6], JSON.stringify(weekendDays));
  }
  assert.deepEqual(mergeSettings({ weekendDays: [6, 5, 6] }).weekendDays, [5, 6]);
});

test('a damaged period switch is off, and a damaged folder or format is empty', () => {
  for (const enabled of ['yes', 'true', 1, null, {}]) {
    assert.equal(mergeSettings({ periods: { daily: { enabled } } }).periods.daily.enabled, false, String(enabled));
  }
  for (const value of [5, true, null, ['Daily'], {}]) {
    const { daily } = mergeSettings({ periods: { daily: { enabled: true, folder: value, format: value } } }).periods;
    assert.deepEqual([daily.enabled, daily.folder, daily.format], [true, '', ''], JSON.stringify(value));
  }
});

test('a period that is damaged as a whole has its defaults', () => {
  const defaults = createDefaultSettings();
  for (const value of ['yes', 5, null, []]) {
    assert.deepEqual(mergeSettings({ periods: { daily: value } }), defaults, JSON.stringify(value));
    assert.deepEqual(mergeSettings({ periods: value }), defaults, JSON.stringify(value));
  }
});

test('a missing period value keeps its default', () => {
  const { daily } = mergeSettings({ periods: { daily: { folder: 'Daily' } } }).periods;
  assert.deepEqual([daily.enabled, daily.folder, daily.format], [true, 'Daily', 'YYYY-MM-DD']);
});

test('a damaged section switch is on for the sections that are on by default, off for the rest', () => {
  const on = ['total', 'tasksDone', 'tasksCreated', 'projectTable'];
  const names = Object.keys(createDefaultSettings().periods.monthly.sections);
  for (const value of ['yes', 'false', 1, 0, null, {}]) {
    const saved = Object.fromEntries(names.map((name) => [name, value]));
    const { sections } = mergeSettings({ periods: { monthly: { sections: saved } } }).periods.monthly;
    assert.deepEqual(Object.keys(sections).filter((name) => sections[name] === true), on, JSON.stringify(value));
    assert.deepEqual(Object.values(sections).filter((state) => typeof state !== 'boolean'), []);
  }
});

test('damaged display and backup settings fall back to their defaults', () => {
  for (const value of ['yes', 'false', 0, 1, null, {}]) {
    const merged = mergeSettings({ showShare: value, showZeroRows: value });
    assert.deepEqual([merged.showShare, merged.showZeroRows], [true, false], JSON.stringify(value));
  }
  for (const value of [2026, true, null, ['x'], {}]) {
    const merged = mergeSettings({ heading: value, backupsDir: value });
    assert.deepEqual([merged.heading, merged.backupsDir], ['Tracked hours', ''], JSON.stringify(value));
  }
  assert.equal(mergeSettings({ heading: '' }).heading, '', 'an empty heading is a choice');
});
