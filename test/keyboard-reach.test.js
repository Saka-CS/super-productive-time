'use strict';

// Keyboard reach (#74): the keys the settings tab handles itself. Obsidian's
// own Settings key handler is not part of these tests. It runs before the
// tab's listeners, preventing the default when it moves from a control to its
// row, and not when it moves from a row to the sidebar.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const { drawSettingsFrame } = require('../src/settings-frame-view.ts');
const { drawNotesPage } = require('../src/notes-page-view.ts');
const { El, SettingGroup, setIcon, createObsidian, requirePlugin } = require('./acceptance/obsidian-stub.js');
const { createEnv } = require('./helpers.js');

// The settings tab comes from the built plugin: Node cannot hand the stub to the
// source's `obsidian` import. A stale build fails in plugin-package.test.js.
const PLUGIN_DIR = path.join(__dirname, '..', 'super-productive-time');

/** The frame on the Notes page, with an element of class `cls` in its body. */
function frameWith(cls) {
  const frame = drawSettingsFrame(new El(), { page: 'notes', pick: () => {}, setIcon });
  El.activeElement = null;
  return { frame, target: frame.body.createDiv({ cls }) };
}

test('Escape on a row goes to the current page tab, not the sidebar', async () => {
  const { frame, target } = frameWith('setting-item');

  const prevented = await frame.body.dispatch('keydown', { key: 'Escape', target });

  assert.equal(El.activeElement, frame.tabs.notes);
  assert.equal(prevented, true);
});

test('Escape that Obsidian has already used to leave a control stays on the row', async () => {
  const { frame, target } = frameWith('setting-item');

  await frame.body.dispatch('keydown', { key: 'Escape', target, defaultPrevented: true });

  assert.equal(El.activeElement, null);
});

/** The Notes page's grid box for daily notes' total, and the settings behind it. */
function dailyTotalBox() {
  const settings = createDefaultSettings();
  const { env } = createEnv({ settings, weekStart: null, now: '2026-12-20T10:00:00+03:00' });
  const body = new El();
  drawNotesPage(body, {
    SettingGroup,
    engine: createEngine(env),
    settings,
    persist: async (mutate) => mutate(),
    redraw: () => {},
    suggestFolders: () => {},
  });
  const [box] = body.findAll(
    (el) => el.getAttribute('data-spt-period') === 'daily' && el.getAttribute('data-spt-section') === 'total',
  );
  return { box, daily: settings.periods.daily };
}

test('Enter on a grid box ticks and clears it', async () => {
  const { box, daily } = dailyTotalBox();
  assert.equal(daily.sections.total, true);

  const prevented = await box.dispatch('keydown', { key: 'Enter' });
  assert.equal(daily.sections.total, false);
  assert.equal(prevented, true);

  await box.dispatch('keydown', { key: 'Enter' });
  assert.equal(daily.sections.total, true);
});

test('a held Enter ticks a grid box only once', async () => {
  const { box, daily } = dailyTotalBox();

  await box.dispatch('keydown', { key: 'Enter', repeat: true });

  assert.equal(daily.sections.total, true);
});

/** The settings tab's Notes page with one import source, and the modals it opens. */
async function tabWithSource() {
  const obsidian = createObsidian({ vaultRoot: '/nonexistent', fakeHome: '/nonexistent', fs: {} });
  const { SuperProductiveTimeSettingTab } = requirePlugin(PLUGIN_DIR, obsidian.module);
  const settings = createDefaultSettings();
  const importSources = { 'daily-notes': '{"folder":"Journal"}' };
  const { env } = createEnv({ settings, weekStart: null, importSources, now: '2026-12-20T10:00:00+03:00' });
  const tab = new SuperProductiveTimeSettingTab(obsidian.app, {
    engine: createEngine(env),
    settings,
    saveSettings: async () => {},
  });
  tab.showPage('notes');
  await new Promise((resolve) => setImmediate(resolve));
  return { tab, modals: obsidian.app.__modals };
}

/** A button Tab reaches and Enter or Space presses: a native one, left in the Tab order. */
function assertNativeButton(button) {
  assert.equal(button.buttonEl.tagName, 'button');
  assert.equal(button.buttonEl.getAttribute('tabindex'), null);
  assert.equal(button.disabled, false);
}

test('the import buttons are in a row of the keyboard model, and Escape leaves it for the tab', async () => {
  const { tab } = await tabWithSource();
  const [body] = tab.containerEl.findAll((el) => el.hasClass('spt-page-body'));
  const [notesTab] = tab.containerEl.findAll((el) => el.getAttribute('data-spt-page') === 'notes');
  const [card] = body.findAll((el) => el.group && el.group.heading === 'Where notes live');
  const [row] = card.group.listEl.settings;

  assert.equal(row.name, 'Import settings from');
  assert.equal(row.settingEl.hasClass('setting-item'), true);
  assert.equal(row.settingEl.hasClass('setting-item-heading'), false);
  row.components.forEach(assertNativeButton);

  El.activeElement = null;
  await body.dispatch('keydown', { key: 'Escape', target: row.settingEl });
  assert.equal(El.activeElement, notesTab);
});

test("the import dialog's Import and Cancel are native buttons", async () => {
  const { tab, modals } = await tabWithSource();

  await tab.openImport('daily-notes');

  const buttons = modals[0].contentEl.settings.flatMap((setting) => setting.components);
  assert.deepEqual(buttons.map((button) => button.text), ['Import', 'Cancel']);
  buttons.forEach(assertNativeButton);
});
