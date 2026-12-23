'use strict';

// Import (#48, #75): which import sources are offered, what an import would
// change, and what the settings hold afterwards.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings, mergeSettings } = require('../src/engine.ts');
const { createEnv } = require('./helpers.js');

/** An engine over a fresh install's settings, with `dailyNotes` as the Daily notes source's saved text. */
function withDailyNotes(dailyNotes, settings = createDefaultSettings()) {
  const importSources =
    dailyNotes === null
      ? {}
      : { 'daily-notes': typeof dailyNotes === 'string' ? dailyNotes : JSON.stringify(dailyNotes) };
  const fixture = createEnv({ settings, weekStart: null, importSources });
  return { ...fixture, settings, engine: createEngine(fixture.env) };
}

test('Daily notes is offered when its settings are saved', async () => {
  const { engine } = withDailyNotes({ folder: 'Journal', format: 'DD.MM.YYYY', template: '' });

  assert.deepEqual(await engine.importSources(), [{ id: 'daily-notes', label: 'Daily notes' }]);
});

test('an import lists each change as current to new', async () => {
  const settings = createDefaultSettings();
  settings.periods.daily.enabled = false;
  const { engine } = withDailyNotes({ folder: 'Journal', format: 'DD.MM.YYYY' }, settings);

  const plan = await engine.importPlan('daily-notes');

  assert.equal(plan.title, 'Import from Daily notes');
  assert.deepEqual(plan.changes, [
    { label: 'Daily', from: 'Off', to: 'On' },
    { label: 'Daily folder', from: 'no folder', to: 'Journal' },
    { label: 'Daily filename format', from: 'YYYY-MM-DD', to: 'DD.MM.YYYY' },
  ]);
  assert.deepEqual(plan.notes, []);
  assert.equal(plan.message, null);
  assert.equal(settings.periods.daily.folder, '');
});

test('importing copies the folder and format and turns Daily on, leaving the rest', async () => {
  const settings = createDefaultSettings();
  settings.periods.daily.enabled = false;
  const { engine } = withDailyNotes({ folder: 'Journal/', format: 'DD.MM.YYYY' }, settings);
  const expected = createDefaultSettings();
  Object.assign(expected.periods.daily, { enabled: true, folder: 'Journal', format: 'DD.MM.YYYY' });

  engine.applyImport(await engine.importPlan('daily-notes'));

  assert.deepEqual(settings, expected);
});

test('an empty or missing source format imports the Daily notes default', async () => {
  for (const saved of [{ folder: 'Journal', format: '' }, { folder: 'Journal' }]) {
    const settings = createDefaultSettings();
    settings.periods.daily.format = 'DD.MM.YYYY';
    const { engine } = withDailyNotes(saved, settings);

    engine.applyImport(await engine.importPlan('daily-notes'));

    assert.equal(settings.periods.daily.format, 'YYYY-MM-DD');
  }
});

test('a source folder at the vault root leaves the folder unchanged, and the plan says so', async () => {
  for (const folder of ['', '/', undefined]) {
    const settings = createDefaultSettings();
    settings.periods.daily.folder = 'Mine';
    const { engine } = withDailyNotes({ folder, format: 'DD.MM.YYYY' }, settings);

    const plan = await engine.importPlan('daily-notes');
    assert.deepEqual(plan.notes, [
      'Daily notes keeps daily notes in the vault root, so the Daily folder here is left as it is.',
    ]);
    assert.deepEqual(plan.changes.map((change) => change.label), ['Daily filename format']);

    engine.applyImport(plan);
    assert.equal(settings.periods.daily.folder, 'Mine');
  }
});

test('a source that already matches says so', async () => {
  const settings = createDefaultSettings();
  settings.periods.daily.folder = 'Journal';
  const { engine } = withDailyNotes({ folder: 'Journal' }, settings);

  const plan = await engine.importPlan('daily-notes');

  assert.deepEqual(plan.changes, []);
  assert.equal(plan.message, 'Your settings already match Daily notes.');
});

test('a period saved with a damaged switch is off, and an import offers to turn it on', async () => {
  const daily = { enabled: 'yes', folder: 'Daily', format: 'YYYY-MM-DD' };
  const settings = mergeSettings({ periods: { daily } });
  const { engine } = withDailyNotes({ folder: 'Daily', format: 'YYYY-MM-DD' }, settings);

  const plan = await engine.importPlan('daily-notes');
  assert.deepEqual(plan.changes, [{ label: 'Daily', from: 'Off', to: 'On' }]);
  assert.equal(plan.message, null);

  engine.applyImport(plan);
  assert.equal(settings.periods.daily.enabled, true);
});

test('nothing saved, a broken file or nothing to import is not offered', async () => {
  const unusable = [null, '', '{ "folder": "Journal"', 'null', '[]', '"Journal"', {}, { template: 'Templates/Daily' }, { folder: 7 }];
  for (const saved of unusable) {
    const { engine } = withDailyNotes(saved);

    assert.deepEqual(await engine.importSources(), [], JSON.stringify(saved));
  }
});

test('a source that cannot be read is not offered', async () => {
  const { env } = createEnv();
  env.readImportSource = async () => {
    throw new Error('EACCES');
  };

  assert.deepEqual(await createEngine(env).importSources(), []);
});

test('a file with a byte order mark is still read', async () => {
  const { engine } = withDailyNotes(`\ufeff${JSON.stringify({ folder: 'Journal' })}`);

  assert.equal((await engine.importSources()).length, 1);
});

test('a format is copied as written; a blank one is the default', async () => {
  const written = withDailyNotes({ folder: 'Journal', format: ' YYYY-MM-DD ' });
  written.engine.applyImport(await written.engine.importPlan('daily-notes'));
  assert.equal(written.settings.periods.daily.format, ' YYYY-MM-DD ');

  const blank = withDailyNotes({ folder: 'Journal', format: '  ' });
  blank.settings.periods.daily.format = 'DD';
  blank.engine.applyImport(await blank.engine.importPlan('daily-notes'));
  assert.equal(blank.settings.periods.daily.format, 'YYYY-MM-DD');
});

test('a folder or format of the wrong type is not imported', async () => {
  const settings = createDefaultSettings();
  Object.assign(settings.periods.daily, { folder: 'Mine', format: 'DD' });
  Object.assign(settings.periods.weekly, { folder: 'Weeks', format: 'w' });
  const { engine } = withSources(
    {
      'periodic-notes': {
        daily: { enabled: true, folder: 7, format: 'MM' },
        weekly: { enabled: true, folder: 'Theirs', format: ['gggg'] },
      },
    },
    settings,
  );

  const plan = await engine.importPlan('periodic-notes');
  assert.deepEqual(plan.notes, []);
  engine.applyImport(plan);

  const { daily, weekly } = settings.periods;
  assert.deepEqual([daily.folder, daily.format], ['Mine', 'MM']);
  assert.deepEqual([weekly.folder, weekly.format], ['Theirs', 'w']);
});

test('the plan is read afresh, and says when there is nothing left to import', async () => {
  const importSources = { 'daily-notes': '{"folder":"Journal"}' };
  const { env } = createEnv({ importSources });
  const engine = createEngine(env);
  assert.equal((await engine.importSources()).length, 1);

  importSources['daily-notes'] = '{"folder":"Elsewhere"}';
  const plan = await engine.importPlan('daily-notes');
  assert.equal(plan.changes.find((change) => change.label === 'Daily folder').to, 'Elsewhere');

  // Still readable, but holding nothing; then gone altogether.
  for (const saved of ['{}', undefined]) {
    importSources['daily-notes'] = saved;
    const empty = await engine.importPlan('daily-notes');
    assert.deepEqual(empty.changes, []);
    assert.equal(empty.message, 'There is nothing to import from Daily notes now.');
  }
});

test('only import reads a source', async () => {
  const settings = createDefaultSettings();
  settings.periods.daily.folder = 'Daily';
  const { engine, sourceReads } = withDailyNotes({ folder: 'Journal' }, settings);

  engine.recognizeNote('Daily/2026-12-20.md');
  await engine.onNoteCreated('Daily/2026-12-20.md');
  await engine.refreshNote('Daily/2026-12-20.md');
  await engine.refreshAll();
  await engine.planBackfill();
  await engine.setupHealth();

  assert.deepEqual(sourceReads, []);
});

// Calendar Plus (#76).

/** A Calendar Plus data.json as the plugin saves it, with `over` laid on top. */
function calendarPlusSaved(over = {}) {
  const off = (format) => ({ enabled: false, format, folder: '', template: '' });
  return {
    weekStart: 'locale',
    shadeWeekendColumns: true,
    weekendDays: [0, 6],
    daily: { enabled: true, format: 'YYYY-MM-DD', folder: '', template: '' },
    weekly: off('gggg-[W]ww'),
    monthly: off('YYYY-MM'),
    quarterly: off('YYYY-[Q]Q'),
    yearly: off('YYYY'),
    secondDaily: off('YYYY-MM-DD'),
    ...over,
  };
}

/** An engine over `settings`, with `saved` as each source's saved settings. */
function withSources(saved, settings = createDefaultSettings()) {
  const importSources = Object.fromEntries(
    Object.entries(saved).map(([id, value]) => [id, JSON.stringify(value)]),
  );
  const fixture = createEnv({ settings, weekStart: null, importSources });
  return { ...fixture, settings, importSources, engine: createEngine(fixture.env) };
}

const withCalendarPlus = (over, settings) =>
  withSources({ 'calendar-plus': calendarPlusSaved(over) }, settings);

const period = (folder, format, enabled = true) => ({ enabled, folder, format, template: 'T' });

test('every period on in Calendar Plus is imported, and nothing else changes', async () => {
  const settings = createDefaultSettings();
  settings.periods.weekly.folder = 'Mine';
  settings.periods.monthly.enabled = false;
  settings.periods.monthly.sections.total = false;
  const { engine } = withCalendarPlus(
    {
      daily: period('Days/', 'DD.MM.YYYY'),
      weekly: period('Weeks', 'gggg-[W]w', false),
      monthly: period('Months', 'MM.YYYY'),
      quarterly: period('Quarters', 'YYYY-Q'),
      yearly: period('Years', '[Y]YYYY'),
      secondDaily: period('Second', 'DD'),
    },
    settings,
  );
  const expected = createDefaultSettings();
  Object.assign(expected.periods.weekly, { folder: 'Mine' });
  expected.periods.monthly.sections.total = false;
  Object.assign(expected.periods.daily, { folder: 'Days', format: 'DD.MM.YYYY' });
  Object.assign(expected.periods.monthly, { enabled: true, folder: 'Months', format: 'MM.YYYY' });
  Object.assign(expected.periods.quarterly, { enabled: true, folder: 'Quarters', format: 'YYYY-Q' });
  Object.assign(expected.periods.yearly, { enabled: true, folder: 'Years', format: '[Y]YYYY' });
  expected.weekStart = 1;

  assert.deepEqual(await engine.importSources(), [{ id: 'calendar-plus', label: 'Calendar Plus' }]);
  engine.applyImport(await engine.importPlan('calendar-plus'));

  assert.deepEqual(settings, expected);
});

test('the week start and weekend days are imported and named by weekday', async () => {
  const { engine, settings } = withCalendarPlus({ weekStart: 'sunday', weekendDays: [6, 5] });

  const plan = await engine.importPlan('calendar-plus');
  assert.deepEqual(
    plan.changes.filter((change) => !change.label.startsWith('Daily')),
    [
      { label: 'First day of the week', from: 'Monday', to: 'Sunday' },
      { label: 'Weekend', from: 'Sunday and Saturday', to: 'Friday and Saturday' },
    ],
  );

  engine.applyImport(plan);
  assert.equal(settings.weekStart, 0);
  assert.deepEqual(settings.weekendDays, [5, 6]);
});

test('a week start of "locale", missing or unreadable leaves the week start unchanged', async () => {
  for (const weekStart of ['locale', undefined, 'someday', 3]) {
    const settings = createDefaultSettings();
    settings.weekStart = 4;
    const { engine } = withCalendarPlus({ weekStart }, settings);

    const plan = await engine.importPlan('calendar-plus');
    assert.ok(plan.changes.every((change) => change.label !== 'First day of the week'));
    engine.applyImport(plan);

    assert.equal(settings.weekStart, 4, String(weekStart));
  }
});

test('missing or unreadable weekend days leave the weekend unchanged; none is a value', async () => {
  for (const weekendDays of [undefined, 'sunday', [7]]) {
    const settings = createDefaultSettings();
    settings.weekendDays = [5];
    const { engine } = withCalendarPlus({ weekendDays }, settings);

    engine.applyImport(await engine.importPlan('calendar-plus'));

    assert.deepEqual(settings.weekendDays, [5], JSON.stringify(weekendDays));
  }

  const { engine, settings } = withCalendarPlus({ weekendDays: [] });
  const plan = await engine.importPlan('calendar-plus');
  assert.equal(plan.changes.find((change) => change.label === 'Weekend').to, 'No weekend days');
  engine.applyImport(plan);
  assert.deepEqual(settings.weekendDays, []);
});

test('an empty format imports the default, and an empty folder stays and is named', async () => {
  const settings = createDefaultSettings();
  settings.periods.weekly.folder = 'Mine';
  settings.periods.weekly.format = 'gggg-[w]w';
  const { engine } = withCalendarPlus(
    { daily: period('Days', ''), weekly: period('', ''), quarterly: period('/', '') },
    settings,
  );

  const plan = await engine.importPlan('calendar-plus');
  assert.deepEqual(plan.notes, [
    'Calendar Plus keeps weekly notes in the vault root, so the Weekly folder here is left as it is.',
    'Calendar Plus keeps quarterly notes in the vault root, so the Quarterly folder here is left as it is.',
  ]);
  engine.applyImport(plan);

  assert.equal(settings.periods.daily.format, 'YYYY-MM-DD');
  assert.equal(settings.periods.weekly.format, 'gggg-[W]ww');
  assert.equal(settings.periods.weekly.folder, 'Mine');
  assert.equal(settings.periods.quarterly.format, 'YYYY-[Q]Q');
});

test('each source has its own button, nothing is merged, and a second import compares with current values', async () => {
  const { engine, settings } = withSources({
    'calendar-plus': calendarPlusSaved({ weekStart: 'sunday', daily: period('Plus', 'DD') }),
    'daily-notes': { folder: 'Core' },
  });

  assert.deepEqual((await engine.importSources()).map((source) => source.label), [
    'Calendar Plus',
    'Daily notes',
  ]);
  engine.applyImport(await engine.importPlan('calendar-plus'));
  assert.equal(settings.periods.daily.folder, 'Plus');

  const second = await engine.importPlan('daily-notes');

  assert.deepEqual(second.changes, [
    { label: 'Daily folder', from: 'Plus', to: 'Core' },
    { label: 'Daily filename format', from: 'DD', to: 'YYYY-MM-DD' },
  ]);
});

test('a Calendar Plus import that already matches says so', async () => {
  const settings = createDefaultSettings();
  const { engine } = withCalendarPlus({ weekStart: 'monday' }, settings);

  const plan = await engine.importPlan('calendar-plus');

  assert.deepEqual(plan.changes, []);
  assert.equal(plan.message, 'Your settings already match Calendar Plus.');
});

// Periodic Notes (#77).

/** A Periodic Notes 0.0.17 data.json, with `over` laid on top. */
function periodicNotesSaved(over = {}) {
  const blank = () => ({ format: '', folder: '', template: '' });
  return {
    showGettingStartedBanner: false,
    hasMigratedDailyNoteSettings: true,
    hasMigratedWeeklyNoteSettings: true,
    daily: blank(),
    weekly: blank(),
    monthly: blank(),
    quarterly: blank(),
    yearly: blank(),
    ...over,
  };
}

const withPeriodicNotes = (over, settings) =>
  withSources({ 'periodic-notes': periodicNotesSaved(over) }, settings);

test('every period on in Periodic Notes is imported; week start and weekend stay', async () => {
  const settings = createDefaultSettings();
  settings.weekStart = 4;
  settings.weekendDays = [5];
  settings.periods.weekly.folder = 'Mine';
  const { engine } = withPeriodicNotes(
    {
      daily: period('Days/', ''),
      weekly: period('Weeks', 'gggg-[W]w', false),
      monthly: period('Months', 'MM.YYYY'),
      quarterly: { folder: 'Quarters', format: 'YYYY-Q', template: '' },
      yearly: period('Years', '[Y]YYYY'),
    },
    settings,
  );
  const expected = createDefaultSettings();
  expected.weekStart = 4;
  expected.weekendDays = [5];
  expected.periods.weekly.folder = 'Mine';
  Object.assign(expected.periods.daily, { folder: 'Days', format: 'YYYY-MM-DD' });
  Object.assign(expected.periods.monthly, { enabled: true, folder: 'Months', format: 'MM.YYYY' });
  Object.assign(expected.periods.yearly, { enabled: true, folder: 'Years', format: '[Y]YYYY' });

  assert.deepEqual(await engine.importSources(), [{ id: 'periodic-notes', label: 'Periodic Notes' }]);
  engine.applyImport(await engine.importPlan('periodic-notes'));

  assert.deepEqual(settings, expected);
});

test('Periodic Notes with no period on, or in its 1.0 beta layout, is not offered', async () => {
  const day = { enabled: true, openAtStartup: false, format: '', folder: 'Daily', templatePath: '' };
  const unusable = [
    {},
    // The beta keeps the old keys beside its calendar sets after an upgrade.
    {
      activeCalendarSet: 'Default',
      calendarSets: [{ id: 'Default', day }],
      daily: period('Daily', ''),
    },
  ];
  for (const over of unusable) {
    const { engine } = withPeriodicNotes(over);

    assert.deepEqual(await engine.importSources(), [], JSON.stringify(over));
  }
});

// Calendar (#77).

/** A Calendar 1.5.10 data.json as a default install saves it, with `over` laid on top. */
function calendarSaved(over = {}) {
  return {
    shouldConfirmBeforeCreate: true,
    weekStart: 'locale',
    wordsPerDot: 250,
    showWeeklyNote: false,
    weeklyNoteFormat: '',
    weeklyNoteTemplate: '',
    weeklyNoteFolder: '',
    localeOverride: 'system-default',
    ...over,
  };
}

const withCalendar = (over, settings) => withSources({ calendar: calendarSaved(over) }, settings);

test('Calendar imports the week start and the weekly period, leaving the rest', async () => {
  const settings = createDefaultSettings();
  settings.weekendDays = [5];
  settings.periods.weekly.enabled = false;
  const { engine } = withCalendar(
    { weekStart: 'sunday', weeklyNoteFolder: 'Weeks/', weeklyNoteFormat: 'gggg-[w]w' },
    settings,
  );
  const expected = createDefaultSettings();
  expected.weekStart = 0;
  expected.weekendDays = [5];
  Object.assign(expected.periods.weekly, { enabled: true, folder: 'Weeks', format: 'gggg-[w]w' });

  assert.deepEqual(await engine.importSources(), [{ id: 'calendar', label: 'Calendar' }]);
  engine.applyImport(await engine.importPlan('calendar'));

  assert.deepEqual(settings, expected);
});

test('Calendar weekly is on by its week-number switch, a folder or a format', async () => {
  const cases = [
    [{ showWeeklyNote: true }, { folder: 'Mine', format: 'gggg-[W]ww' }],
    [{ weeklyNoteFolder: 'Weeks' }, { folder: 'Weeks', format: 'gggg-[W]ww' }],
    [{ weeklyNoteFormat: 'gggg-w' }, { folder: 'Mine', format: 'gggg-w' }],
  ];
  for (const [over, imported] of cases) {
    const settings = createDefaultSettings();
    Object.assign(settings.periods.weekly, { enabled: false, folder: 'Mine', format: 'w' });
    const { engine } = withCalendar(over, settings);

    engine.applyImport(await engine.importPlan('calendar'));

    const { enabled, folder, format } = settings.periods.weekly;
    assert.deepEqual({ enabled, folder, format }, { enabled: true, ...imported }, JSON.stringify(over));
  }
});

test('a Calendar week start of "locale" or unreadable leaves the week start unchanged', async () => {
  for (const weekStart of ['locale', undefined, 'someday']) {
    const settings = createDefaultSettings();
    settings.weekStart = 4;
    const { engine } = withCalendar({ weekStart, showWeeklyNote: true }, settings);

    engine.applyImport(await engine.importPlan('calendar'));

    assert.equal(settings.weekStart, 4, String(weekStart));
  }
});

test('a week start alone is enough to offer Calendar; a default install is not offered', async () => {
  const { engine, settings } = withCalendar({ weekStart: 'saturday' });
  const plan = await engine.importPlan('calendar');
  assert.deepEqual(plan.changes, [{ label: 'First day of the week', from: 'Monday', to: 'Saturday' }]);
  assert.deepEqual(plan.notes, []);
  engine.applyImport(plan);
  assert.equal(settings.weekStart, 6);

  assert.deepEqual(await withCalendar({}).engine.importSources(), []);
});

test('all four sources are offered in a fixed order', async () => {
  const { engine } = withSources({
    calendar: calendarSaved({ showWeeklyNote: true }),
    'daily-notes': { folder: 'Core' },
    'periodic-notes': periodicNotesSaved({ daily: period('Days', '') }),
    'calendar-plus': calendarPlusSaved(),
  });

  assert.deepEqual((await engine.importSources()).map((source) => source.label), [
    'Calendar Plus',
    'Periodic Notes',
    'Daily notes',
    'Calendar',
  ]);
});
