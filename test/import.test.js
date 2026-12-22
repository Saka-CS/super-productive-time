'use strict';

// Import (#48, #75): which import sources are offered, what an import would
// change, and what the settings hold afterwards.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.js');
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

test('the plan is read afresh, and says when the source can no longer be read', async () => {
  const importSources = { 'daily-notes': '{"folder":"Journal"}' };
  const { env } = createEnv({ importSources });
  const engine = createEngine(env);
  assert.equal((await engine.importSources()).length, 1);

  importSources['daily-notes'] = '{"folder":"Elsewhere"}';
  const plan = await engine.importPlan('daily-notes');
  assert.equal(plan.changes.find((change) => change.label === 'Daily folder').to, 'Elsewhere');

  delete importSources['daily-notes'];
  const gone = await engine.importPlan('daily-notes');
  assert.deepEqual(gone.changes, []);
  assert.equal(gone.message, 'The saved settings of Daily notes can no longer be read.');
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
