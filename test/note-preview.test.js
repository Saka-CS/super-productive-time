'use strict';

// The note preview's Example view (#66, #70): the hours block a period's note
// would get, rendered by the real renderer from the made-up Example snapshot
// shipped in the plugin, at fixed reference dates. The settings tab's sample
// lines under each section come from the same Example. Expected values are
// written out by hand from the shipped Example data.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.js');
const { createEnv } = require('./helpers.js');

function previewEngine({ settings = createDefaultSettings(), ...options } = {}) {
  const { env } = createEnv({ settings, weekStart: null, ...options });
  return { engine: createEngine(env), settings };
}

test('the Example daily note is 18 June 2025, named by the daily format inside its folder', () => {
  const { engine, settings } = previewEngine();
  settings.periods.daily.folder = 'Journal/Daily';

  const preview = engine.notePreview('daily', 'example');

  assert.equal(preview.view, 'example');
  assert.equal(preview.available, true);
  assert.equal(preview.label, 'Example');
  assert.equal(preview.title, '2025-06-18');
  assert.equal(preview.path, 'Journal/Daily/2025-06-18.md');
});

const EXAMPLE_DAILY = [
  '## Tracked hours',
  '',
  '**Total: 6.50 h**',
  '',
  '| Project | Hours | Share |',
  '| :--- | ---: | ---: |',
  '| Writing | 2.50 h | 38% |',
  '| Client work | 2.00 h | 31% |',
  '| Learning | 1.25 h | 19% |',
  '| Admin | 0.75 h | 12% |',
].join('\n');

test('a fresh install previews the Example daily note with its total and project table', () => {
  const { engine } = previewEngine();

  const preview = engine.notePreview('daily', 'example');

  assert.equal(preview.markdown, EXAMPLE_DAILY);
  assert.deepEqual(preview.sections, ['total', 'projectTable']);
});

test('Example ignores the hours snapshot and today', () => {
  const ownHours = JSON.stringify({
    generatedAt: '2026-12-20T08:00:00+03:00',
    sourceBackup: 'b.json',
    days: { '2025-06-18': { Mine: 36000000 } },
  });
  const { engine } = previewEngine({ snapshot: ownHours, now: '2031-03-02T09:00:00+03:00' });

  assert.equal(engine.notePreview('daily', 'example').markdown, EXAMPLE_DAILY);
});

test('the Example note follows the sections, decimals and share column in the settings', () => {
  const { engine, settings } = previewEngine();
  settings.decimals = 0;
  settings.showShare = false;
  Object.assign(settings.periods.monthly.sections, {
    projectTable: false,
    trackedDays: true,
    change: true,
    weekTable: true,
  });

  const preview = engine.notePreview('monthly', 'example');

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

test('the section list names only what the Example note shows, add-ons included', () => {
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
  Object.assign(settings.periods.daily.sections, { tasksCreated: true, projectTable: false });

  assert.deepEqual(engine.notePreview('weekly', 'example').sections, [
    'tasksDone',
    'tasksCreated',
    'projectTable',
    'shareChange',
  ]);
  assert.deepEqual(engine.notePreview('daily', 'example').sections, ['total']);
});

test('with nothing turned on the Example note has an empty block and no sections', () => {
  const { engine, settings } = previewEngine();
  settings.heading = '';
  for (const name of Object.keys(settings.periods.yearly.sections)) {
    settings.periods.yearly.sections[name] = false;
  }

  const preview = engine.notePreview('yearly', 'example');

  assert.equal(preview.markdown, '');
  assert.deepEqual(preview.sections, []);
  assert.equal(preview.title, '2025');
});

test('the Example quarter is the second quarter of 2025', () => {
  const { engine, settings } = previewEngine();
  settings.periods.quarterly.folder = '/Periodic/Quarterly/';

  const preview = engine.notePreview('quarterly', 'example');

  assert.equal(preview.title, '2025-Q2');
  assert.equal(preview.path, 'Periodic/Quarterly/2025-Q2.md');
  assert.match(preview.markdown, /\*\*Total: 444\.00 h\*\*/);
});

test('each section samples what it adds in the first shown period that can have it', () => {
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

test('samples follow the decimals and share column, whatever sections are on', () => {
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
});
