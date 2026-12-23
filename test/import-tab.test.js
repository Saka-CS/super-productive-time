'use strict';

// Import (#48) on the settings tab: the import row and the dialog, on the
// Obsidian stub. No vault is opened.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const { El, createObsidian, requirePlugin } = require('./acceptance/obsidian-stub.js');
const { createEnv } = require('./helpers.js');

// The settings tab comes from the built plugin: Node cannot hand the stub to the
// source's `obsidian` import. A stale build fails in plugin-package.test.js.
const PLUGIN_DIR = path.join(__dirname, '..', 'super-productive-time');

/** The settings tab on its Notes page, over the sources in `importSources`. */
async function notesTab(importSources = { 'daily-notes': '{"folder":"Journal"}' }) {
  const obsidian = createObsidian({ vaultRoot: '/nonexistent', fakeHome: '/nonexistent', fs: {} });
  const { SuperProductiveTimeSettingTab } = requirePlugin(PLUGIN_DIR, obsidian.module);
  const settings = createDefaultSettings();
  const { env } = createEnv({ settings, weekStart: null, importSources, now: '2026-12-20T10:00:00+03:00' });
  const engine = createEngine(env);
  const tab = new SuperProductiveTimeSettingTab(obsidian.app, { engine, settings, saveSettings: async () => {} });
  tab.showPage('notes');
  await settle();
  return { tab, engine, settings, importSources, modals: obsidian.app.__modals };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** The rows of the "Where notes live" card, in order. */
function periodCard(tab) {
  const [card] = tab.containerEl.findAll((el) => el.group && el.group.heading === 'Where notes live');
  return card.group.listEl.settings;
}

const importRow = (tab) => periodCard(tab).find((setting) => setting.name === 'Import settings from');

/** Holds the engine's answer to `importPlan` until `release` is called. */
function holdPlan(engine) {
  const read = engine.importPlan;
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  engine.importPlan = async (id) => {
    await held;
    return read(id);
  };
  return release;
}

test('a double click opens one dialog', async () => {
  const { tab, engine, modals } = await notesTab();
  const release = holdPlan(engine);

  const clicks = [tab.openImport('daily-notes'), tab.openImport('daily-notes')];
  release();
  await Promise.all(clicks);

  assert.equal(modals.length, 1);
});

test('a dialog can be opened again once the first has opened', async () => {
  const { tab, modals } = await notesTab();

  await tab.openImport('daily-notes');
  modals[0].close();
  await tab.openImport('daily-notes');

  assert.equal(modals.length, 2);
});

test('closing Settings or leaving the page before the read ends shows no dialog', async () => {
  for (const leave of [(tab) => tab.hide(), (tab) => tab.showPage('general')]) {
    const { tab, engine, modals } = await notesTab();
    const release = holdPlan(engine);

    const click = tab.openImport('daily-notes');
    leave(tab);
    release();
    await click;

    assert.equal(modals.length, 0);
  }
});

test('the row arrives above the periods without redrawing the rest of the page', async () => {
  const { tab, importSources } = await notesTab({});
  assert.equal(importRow(tab), undefined);
  const daily = periodCard(tab)[0];

  importSources['daily-notes'] = '{"folder":"Journal"}';
  await tab.refreshImportSources();

  assert.equal(periodCard(tab)[0], importRow(tab));
  assert.equal(periodCard(tab)[1], daily);
});

test('a source that turns out to hold nothing loses its button', async () => {
  const { tab, importSources, modals } = await notesTab();
  assert.ok(importRow(tab));

  importSources['daily-notes'] = '{}';
  await tab.openImport('daily-notes');
  await settle();

  assert.equal(importRow(tab), undefined);
  assert.equal(modals.length, 1);
});
