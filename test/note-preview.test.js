'use strict';

// The note preview's Example view (#66, #70): the hours block a period's note
// would get, rendered by the real renderer from the made-up Example snapshot
// shipped in the plugin, at fixed reference dates. The settings tab's sample
// lines under each section come from the same Example. Expected values are
// written out by hand from the shipped Example data.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const { createEnv } = require('./helpers.js');

function previewEngine({ settings = createDefaultSettings(), ...options } = {}) {
  const { env } = createEnv({ settings, weekStart: null, ...options });
  return { engine: createEngine(env), settings };
}

test('the Example daily note is 18 June 2025, named by the daily format inside its folder', async () => {
  const { engine, settings } = previewEngine();
  settings.periods.daily.folder = 'Journal/Daily';

  const preview = await engine.notePreview('daily', 'example');

  assert.equal(preview.view, 'example');
  assert.equal(preview.available, true);
  assert.equal(preview.label, 'Example');
  assert.equal(preview.title, '2025-06-18');
  assert.equal(preview.path, 'Journal/Daily/2025-06-18.md');
});

test('the Example note path is the path a refresh writes, and a period without a format names none', async () => {
  const { engine, settings } = previewEngine();
  settings.periods.daily.folder = 'Journal/Daily';
  settings.periods.daily.format = 'YYYY//MM-DD';

  const preview = await engine.notePreview('daily', 'example');

  assert.equal(preview.path, 'Journal/Daily/2025/06-18.md');
  assert.equal(preview.title, '06-18');

  settings.periods.daily.format = '  ';
  const unnamed = await engine.notePreview('daily', 'example');
  assert.equal(unnamed.path, '');
  assert.equal(unnamed.title, '');
});

const EXAMPLE_DAILY = [
  '## Tracked hours',
  '',
  '**Total: 6.50 h** - **Tasks done: 2 (1 created)**',
  '',
  '| Project | Hours | Share |',
  '| :--- | ---: | ---: |',
  '| Writing | 2.50 h | 38% |',
  '| Client work | 2.00 h | 31% |',
  '| Learning | 1.25 h | 19% |',
  '| Admin | 0.75 h | 12% |',
].join('\n');

test('a fresh install previews the Example daily note with its total, tasks and project table', async () => {
  const { engine } = previewEngine();

  const preview = await engine.notePreview('daily', 'example');

  assert.equal(preview.markdown, EXAMPLE_DAILY);
  assert.deepEqual(preview.sections, ['total', 'tasksDone', 'tasksCreated', 'projectTable']);
});

test('Example ignores the hours snapshot and today', async () => {
  const ownHours = JSON.stringify({
    generatedAt: '2026-12-20T08:00:00+03:00',
    sourceBackup: 'b.json',
    days: { '2025-06-18': { Mine: 36000000 } },
  });
  const { engine } = previewEngine({ snapshot: ownHours, now: '2031-03-02T09:00:00+03:00' });

  assert.equal((await engine.notePreview('daily', 'example')).markdown, EXAMPLE_DAILY);
});

test('the Example note follows the sections, decimals and share column in the settings', async () => {
  const { engine, settings } = previewEngine();
  settings.decimals = 0;
  settings.showShare = false;
  Object.assign(settings.periods.monthly.sections, {
    projectTable: false,
    trackedDays: true,
    tasksDone: false,
    change: true,
    weekTable: true,
  });

  const preview = await engine.notePreview('monthly', 'example');

  assert.equal(
    preview.markdown,
    [
      '## Tracked hours',
      '',
      '**Total: 149 h** - **Tracked days: 27 / 30**',
      '**vs May: +0 h/day (+0%)**',
      '',
      '| Week | Hours |',
      '| :--- | ---: |',
      '| Jun 2–8 | 35 h |',
      '| Jun 9–15 | 33 h |',
      '| Jun 16–22 | 40 h |',
      '| Jun 23–29 | 35 h |',
      '| Jun 30–30 | 6 h |',
    ].join('\n'),
  );
  assert.deepEqual(preview.sections, ['total', 'trackedDays', 'change', 'weekTable']);
});

test('the section list names only what the Example note shows, add-ons included', async () => {
  const { engine, settings } = previewEngine();
  Object.assign(settings.periods.weekly.sections, {
    total: false,
    trackedDays: false,
    average: false,
    tasksDone: true,
    tasksCreated: true,
    shareChange: true,
  });
  // Tasks created rides on Tasks done (ADR-0008): alone it shows nothing.
  Object.assign(settings.periods.daily.sections, { tasksDone: false, tasksCreated: true, projectTable: false });

  assert.deepEqual((await engine.notePreview('weekly', 'example')).sections, [
    'tasksDone',
    'tasksCreated',
    'projectTable',
    'shareChange',
  ]);
  assert.deepEqual((await engine.notePreview('daily', 'example')).sections, ['total']);
});

test('with nothing turned on the Example note has no block and no sections', async () => {
  const { engine, settings } = previewEngine();
  for (const name of Object.keys(settings.periods.yearly.sections)) {
    settings.periods.yearly.sections[name] = false;
  }

  const preview = await engine.notePreview('yearly', 'example');

  assert.equal(preview.nothing, 'no-section-on');
  assert.equal(preview.markdown, '');
  assert.deepEqual(preview.sections, []);
  assert.equal(preview.title, '2025');
});

test('the Example quarter is the second quarter of 2025', async () => {
  const { engine, settings } = previewEngine();
  settings.periods.quarterly.folder = '/Periodic/Quarterly/';

  const preview = await engine.notePreview('quarterly', 'example');

  assert.equal(preview.title, '2025-Q2');
  assert.equal(preview.path, 'Periodic/Quarterly/2025-Q2.md');
  assert.match(preview.markdown, /\*\*Total: 444\.00 h\*\*/);
});

test('each section samples what it adds in the first shown period that can have it', async () => {
  const { engine } = previewEngine();

  const samples = engine.sectionSamples(['daily', 'monthly']);

  assert.deepEqual(samples.total, { period: 'daily', text: 'Total: 6.50 h' });
  assert.deepEqual(samples.trackedDays, { period: 'monthly', text: 'Tracked days: 27 / 30' });
  assert.deepEqual(samples.tasksDone, { period: 'daily', text: 'Tasks done: 2' });
  assert.deepEqual(samples.tasksCreated, { period: 'daily', text: 'Tasks done: 2 (1 created)' });
  assert.deepEqual(samples.change, { period: 'monthly', text: 'vs May: +0.01 h/day (+0%)' });
  assert.deepEqual(samples.projectTable, {
    period: 'daily',
    text: '| Project | Hours | Share |\n| Writing | 2.50 h | 38% |',
  });
  assert.deepEqual(samples.shareChange, {
    period: 'monthly',
    text: '| Project | Hours | Share | Δ share |\n| Writing | 60.75 h | 41% | −1 pp |',
  });
  assert.deepEqual(samples.weekdayTable, {
    period: 'monthly',
    text: '| Weekday | Hours | Share |\n| Mon | 32.00 h | 21% |',
  });
  // No shown period has a month table, so it is sampled where it exists.
  assert.deepEqual(samples.monthTable, {
    period: 'quarterly',
    text: '| Month | Hours |\n| Apr | 141.25 h |',
  });
});

test('samples follow the decimals and share column, whatever sections are on', async () => {
  const { engine, settings } = previewEngine();
  settings.decimals = 1;
  settings.showShare = false;
  for (const name of Object.keys(settings.periods.weekly.sections)) {
    settings.periods.weekly.sections[name] = false;
  }

  const samples = engine.sectionSamples(['weekly']);

  assert.equal(samples.total.text, 'Total: 40.0 h');
  assert.equal(samples.average.text, 'Average: 5.7 h');
  assert.equal(samples.weekendShare.text, 'Weekend: 4.3 h (11%)');
  assert.equal(samples.projectTable.text, '| Project | Hours |\n| Writing | 16.5 h |');
  // Share change is a column of the share it compares, so its sample shows
  // that column even while the share column is hidden.
  assert.equal(samples.shareChange.text, '| Project | Hours | Share | Δ share |\n| Writing | 16.5 h | 41% | ±0 pp |');
});

// Last and So far: the person's own hours, read from the hours snapshot. The
// suite's clock is Sunday 20 December 2026, 10:00 (+03:00).

const HOUR = 3600000;

function ownHours(days, activity = {}) {
  return JSON.stringify({ generatedAt: '2026-12-20T08:00:00+03:00', sourceBackup: 'b.json', days, activity });
}

test('Last on a daily note is yesterday, built from the hours snapshot', async () => {
  const { engine, settings } = previewEngine({
    snapshot: ownHours({ '2026-12-19': { Thesis: 3 * HOUR, Admin: HOUR }, '2026-12-20': { Thesis: 9 * HOUR } }),
  });
  settings.periods.daily.folder = 'Daily';

  const preview = await engine.notePreview('daily', 'last');

  assert.equal(preview.available, true);
  assert.equal(preview.label, 'Yesterday');
  assert.equal(preview.title, '2026-12-19');
  assert.equal(preview.path, 'Daily/2026-12-19.md');
  assert.equal(
    preview.markdown,
    [
      '## Tracked hours',
      '',
      '**Total: 4.00 h**',
      '',
      '| Project | Hours | Share |',
      '| :--- | ---: | ---: |',
      '| Thesis | 3.00 h | 75% |',
      '| Admin | 1.00 h | 25% |',
    ].join('\n'),
  );
  assert.deepEqual(preview.sections, ['total', 'projectTable']);
});

test('without an hours snapshot only Example is available, on every period', async () => {
  const { engine } = previewEngine();

  for (const period of ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']) {
    assert.equal((await engine.notePreview(period, 'example')).available, true);
    for (const view of ['last', 'soFar']) {
      const preview = await engine.notePreview(period, view);
      assert.equal(preview.available, false, `${period} ${view}`);
      assert.equal(preview.markdown, '');
      assert.deepEqual(preview.sections, []);
    }
  }
});

test('an unreadable hours snapshot leaves Last and So far unavailable', async () => {
  const { engine } = previewEngine({ snapshot: '{ not json' });

  assert.equal((await engine.notePreview('weekly', 'last')).available, false);
  assert.equal((await engine.notePreview('weekly', 'soFar')).available, false);
});

test('each view is labelled for its period', async () => {
  const { engine } = previewEngine({ snapshot: ownHours({}) });
  const labels = {};
  for (const period of ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']) {
    labels[period] = [];
    for (const view of ['example', 'last', 'soFar']) labels[period].push((await engine.notePreview(period, view)).label);
  }

  assert.deepEqual(labels, {
    daily: ['Example', 'Yesterday', 'Today'],
    weekly: ['Example', 'Last week', 'This week so far'],
    monthly: ['Example', 'Last month', 'This month so far'],
    quarterly: ['Example', 'Last quarter', 'This quarter so far'],
    yearly: ['Example', 'Last year', 'This year so far'],
  });
});

test('So far on a weekly note is the week holding today, counted up to today', async () => {
  const { engine, settings } = previewEngine({
    snapshot: ownHours({
      '2026-12-13': { Thesis: 8 * HOUR },
      '2026-12-14': { Thesis: 2 * HOUR },
      '2026-12-16': { Thesis: 4 * HOUR },
      '2026-12-20': { Admin: 2 * HOUR },
      '2026-12-21': { Thesis: 5 * HOUR },
    }),
  });
  settings.weekStart = 1;
  settings.periods.weekly.folder = 'Weekly';
  Object.assign(settings.periods.weekly.sections, { trackedDays: true, average: false, projectTable: false });

  const preview = await engine.notePreview('weekly', 'soFar');

  assert.equal(preview.label, 'This week so far');
  assert.equal(preview.title, '2026-W51');
  assert.equal(preview.path, 'Weekly/2026-W51.md');
  assert.equal(preview.markdown, ['## Tracked hours', '', '**Total: 8.00 h** - **Tracked days: 3 / 7**'].join('\n'));
  assert.deepEqual(preview.sections, ['total', 'trackedDays']);
});

test('Last on a weekly note is the week before, whatever day the week starts on', async () => {
  const days = { '2026-12-13': { Thesis: 8 * HOUR }, '2026-12-07': { Thesis: HOUR } };
  const { engine, settings } = previewEngine({ snapshot: ownHours(days) });
  Object.assign(settings.periods.weekly.sections, { average: false, projectTable: false });

  settings.weekStart = 1;
  const monday = await engine.notePreview('weekly', 'last');
  settings.weekStart = 0;
  const sunday = await engine.notePreview('weekly', 'last');

  // Monday start: last week is 7–13 Dec; Sunday start: 13–19 Dec.
  assert.match(monday.markdown, /\*\*Total: 9\.00 h\*\*/);
  assert.match(sunday.markdown, /\*\*Total: 8\.00 h\*\*/);
});

test('Last on a yearly note is last year, and So far is this year', async () => {
  const { engine } = previewEngine({
    snapshot: ownHours({ '2025-03-01': { Thesis: 10 * HOUR }, '2026-02-01': { Thesis: 6 * HOUR } }),
  });

  const last = await engine.notePreview('yearly', 'last');
  const soFar = await engine.notePreview('yearly', 'soFar');

  assert.equal(last.title, '2025');
  assert.match(last.markdown, /\*\*Total: 10\.00 h\*\*/);
  assert.equal(soFar.title, '2026');
  assert.match(soFar.markdown, /\*\*Total: 6\.00 h\*\*/);
});

test('Last on a monthly note is last month, and So far is this month', async () => {
  const { engine } = previewEngine({
    snapshot: ownHours({
      '2026-10-31': { Thesis: 7 * HOUR },
      '2026-11-01': { Thesis: 2 * HOUR },
      '2026-11-30': { Thesis: 3 * HOUR },
      '2026-12-01': { Thesis: HOUR },
      '2026-12-20': { Thesis: 6 * HOUR },
    }),
  });

  const last = await engine.notePreview('monthly', 'last');
  const soFar = await engine.notePreview('monthly', 'soFar');

  assert.equal(last.label, 'Last month');
  assert.equal(last.title, '2026-11');
  assert.match(last.markdown, /\*\*Total: 5\.00 h\*\* - \*\*Tracked days: 2 \/ 30\*\*/);
  assert.equal(soFar.label, 'This month so far');
  assert.equal(soFar.title, '2026-12');
  assert.match(soFar.markdown, /\*\*Total: 7\.00 h\*\* - \*\*Tracked days: 2 \/ 20\*\*/);
});

test('Last on a quarterly note is last quarter, and So far is this quarter', async () => {
  const { engine } = previewEngine({
    snapshot: ownHours({
      '2026-06-30': { Thesis: 11 * HOUR },
      '2026-07-01': { Thesis: 4 * HOUR },
      '2026-09-30': { Thesis: 5 * HOUR },
      '2026-10-01': { Thesis: 2 * HOUR },
      '2026-12-20': { Thesis: 6 * HOUR },
    }),
  });

  const last = await engine.notePreview('quarterly', 'last');
  const soFar = await engine.notePreview('quarterly', 'soFar');

  assert.equal(last.label, 'Last quarter');
  assert.equal(last.title, '2026-Q3');
  assert.match(last.markdown, /\*\*Total: 9\.00 h\*\* - \*\*Tracked days: 2 \/ 92\*\*/);
  assert.equal(soFar.label, 'This quarter so far');
  assert.equal(soFar.title, '2026-Q4');
  assert.match(soFar.markdown, /\*\*Total: 8\.00 h\*\* - \*\*Tracked days: 2 \/ 81\*\*/);
});

test('the section list of own hours names only what shows: no focus line without focus sessions', async () => {
  const { engine, settings } = previewEngine({
    snapshot: ownHours(
      { '2026-12-19': { Thesis: 3 * HOUR } },
      { '2026-12-19': { focusSessions: 0, tasksDone: 2, tasksCreated: 1 } },
    ),
  });
  Object.assign(settings.periods.daily.sections, { focusSessions: true, tasksDone: true, tasksCreated: true });

  const preview = await engine.notePreview('daily', 'last');

  assert.deepEqual(preview.sections, ['total', 'tasksDone', 'tasksCreated', 'projectTable']);
  assert.doesNotMatch(preview.markdown, /Focus/);
  assert.match(preview.markdown, /Tasks done: 2 \(1 created\)/);
});

// Where each shown section sits in the rendered block (#72), so the preview
// can glow, mark or strike out exactly that part: the nth bold stat, the nth
// table, or one column of a table.

test('each shown section names its part of the block: a stat, a table or a table column', async () => {
  const { engine, settings } = previewEngine();
  for (const name of Object.keys(settings.periods.yearly.sections)) settings.periods.yearly.sections[name] = true;

  const preview = await engine.notePreview('yearly', 'example');

  assert.deepEqual(preview.parts, {
    total: { kind: 'stat', index: 0 },
    trackedDays: { kind: 'stat', index: 1 },
    average: { kind: 'stat', index: 2 },
    weekendShare: { kind: 'stat', index: 3 },
    focusSessions: { kind: 'stat', index: 4 },
    tasksDone: { kind: 'stat', index: 5 },
    // Tasks created is written inside the Tasks done stat.
    tasksCreated: { kind: 'stat', index: 5 },
    projectTable: { kind: 'table', index: 0 },
    // Δ share is the project table's fourth column.
    shareChange: { kind: 'column', index: 0, column: 3 },
    monthTable: { kind: 'table', index: 1 },
    weekdayTable: { kind: 'table', index: 2 },
  });
});

test('a part counts only the stats and tables actually shown before it', async () => {
  const { engine, settings } = previewEngine();
  Object.assign(settings.periods.monthly.sections, {
    total: false,
    trackedDays: false,
    average: true,
    weekendShare: false,
    focusSessions: false,
    tasksDone: false,
    change: true,
    projectTable: false,
    weekTable: true,
    weekdayTable: true,
  });

  const preview = await engine.notePreview('monthly', 'example');

  assert.deepEqual(preview.parts, {
    average: { kind: 'stat', index: 0 },
    change: { kind: 'stat', index: 1 },
    weekTable: { kind: 'table', index: 0 },
    weekdayTable: { kind: 'table', index: 1 },
  });
});

test('with the share column hidden, Share change is not shown and has no part', async () => {
  const { engine, settings } = previewEngine();
  settings.showShare = false;
  Object.assign(settings.periods.weekly.sections, { projectTable: true, shareChange: true });

  const preview = await engine.notePreview('weekly', 'example');

  assert.match(preview.markdown, /\| Project \| Hours \|\n/);
  assert.equal(preview.sections.includes('shareChange'), false);
  assert.equal(preview.parts.shareChange, undefined);
});

// Unticking a box shows the note as it was, so the part can be struck out
// before it goes (#72): the preview can be drawn with one section still on.

test('a preview can show one section as still on, without changing the settings', async () => {
  const { engine, settings } = previewEngine();
  settings.periods.daily.sections.projectTable = false;

  const preview = await engine.notePreview('daily', 'example', { stillOn: 'projectTable' });

  assert.deepEqual(preview.sections, ['total', 'tasksDone', 'tasksCreated', 'projectTable']);
  assert.deepEqual(preview.parts.projectTable, { kind: 'table', index: 0 });
  assert.equal(settings.periods.daily.sections.projectTable, false);
  assert.deepEqual((await engine.notePreview('daily', 'example')).sections, ['total', 'tasksDone', 'tasksCreated']);
});

// The Example fallback (#73): when a tick adds a section the shown view's
// section list lacks, the preview switches to Example. That only helps if
// Example's list holds every section a period can have.

test('with every section on, Example shows every section each period can have', async () => {
  const { engine, settings } = previewEngine();
  for (const period of Object.keys(settings.periods)) {
    for (const name of Object.keys(settings.periods[period].sections)) settings.periods[period].sections[name] = true;
  }

  for (const period of Object.keys(settings.periods)) {
    const preview = await engine.notePreview(period, 'example');
    assert.deepEqual(
      [...preview.sections].sort(),
      [...engine.applicableSections(period)].sort(),
      `${period} Example sections`,
    );
  }
});

test('own hours without a year before list no Share change on Last year, while Example does', async () => {
  const { engine, settings } = previewEngine({
    snapshot: ownHours({ '2025-03-01': { Thesis: 10 * HOUR, Admin: 2 * HOUR } }),
  });
  Object.assign(settings.periods.yearly.sections, { projectTable: true, shareChange: true });

  const last = await engine.notePreview('yearly', 'last');
  const example = await engine.notePreview('yearly', 'example');

  assert.equal(last.label, 'Last year');
  assert.equal(last.sections.includes('projectTable'), true);
  assert.equal(last.sections.includes('shareChange'), false);
  assert.equal(example.sections.includes('shareChange'), true);
});

test('an add-on cannot be ticked while what it adds to is off, nor Share change while the share column is hidden', async () => {
  const { engine, settings } = previewEngine();
  settings.periods.weekly.sections.projectTable = true;
  settings.periods.weekly.sections.tasksDone = false;

  assert.equal(engine.sectionBlocker('weekly', 'total'), null);
  assert.equal(engine.sectionBlocker('weekly', 'shareChange'), null);
  assert.equal(engine.sectionBlocker('weekly', 'tasksCreated'), 'Turn on Tasks done first');

  settings.showShare = false;
  assert.equal(engine.sectionBlocker('weekly', 'shareChange'), 'Turn on Show share column first');

  settings.periods.weekly.sections.projectTable = false;
  assert.equal(engine.sectionBlocker('weekly', 'shareChange'), 'Turn on Project table first');
});

test('all three views of a note come from one read of the hours snapshot', async () => {
  const { env } = createEnv({
    settings: createDefaultSettings(),
    weekStart: null,
    snapshot: ownHours({ '2026-12-19': { Thesis: 3 * HOUR }, '2026-12-20': { Thesis: HOUR } }),
  });
  let reads = 0;
  const read = env.snapshotFile.read.bind(env.snapshotFile);
  env.snapshotFile.read = async () => {
    reads += 1;
    return read();
  };
  const engine = createEngine(env);

  const previews = await engine.notePreviews('daily');

  assert.equal(reads, 1);
  assert.deepEqual(Object.keys(previews), ['example', 'last', 'soFar']);
  assert.deepEqual(previews.last, await engine.notePreview('daily', 'last'));
  assert.match(previews.soFar.markdown, /\*\*Total: 1\.00 h\*\*/);
  assert.equal(previews.example.label, 'Example');
});
