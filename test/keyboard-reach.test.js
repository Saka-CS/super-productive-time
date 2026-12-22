'use strict';

// Keyboard reach (#74): the keys the settings tab handles itself. Obsidian's
// own Settings key handler is not part of these tests. It runs before the
// tab's listeners, preventing the default when it moves from a control to its
// row, and not when it moves from a row to the sidebar.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.js');
const { drawSettingsFrame } = require('../src/settings-frame-view.js');
const { drawNotesPage } = require('../src/notes-page-view.js');
const { El, SettingGroup, setIcon } = require('./acceptance/obsidian-stub.js');
const { createEnv } = require('./helpers.js');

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

test('each page tab is a block of its own, so Escape goes from it to the sidebar', () => {
  const { frame } = frameWith('setting-item');

  for (const tab of Object.values(frame.tabs)) {
    assert.ok(tab.matches('.setting-item') && tab.matches('.setting-item-heading'));
  }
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
