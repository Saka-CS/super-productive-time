'use strict';

// The Notes page's period rows (#70): each period's line under its name and
// whether its folder box warns. The settings tab redraws them in place while
// the person types, so the engine reads the settings live on every call.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const { createEnv } = require('./helpers.js');

function rows(mutate = () => {}) {
  const settings = createDefaultSettings();
  mutate(settings);
  const { env } = createEnv({ settings, weekStart: null, now: '2026-12-20T10:00:00+03:00' });
  return { engine: createEngine(env), settings };
}

test('a period that is off says Off and never warns', () => {
  const { engine } = rows();

  assert.deepEqual(engine.periodRow('monthly'), { line: 'Off', warn: false, folderWarn: false });
});

test('a period that is on without a folder asks for one and warns on its folder box', () => {
  const { engine } = rows();

  assert.deepEqual(engine.periodRow('daily'), {
    line: 'Set a folder, or no note is written.',
    warn: true,
    folderWarn: true,
  });
});

test("a period that is set up names today's note, and follows each keystroke", () => {
  const { engine, settings } = rows((s) => {
    s.periods.daily.folder = 'Journal/';
  });

  assert.deepEqual(engine.periodRow('daily'), {
    line: "Today's note: Journal/2026-12-20.md",
    warn: false,
    folderWarn: false,
  });

  settings.periods.daily.format = 'YYYY/MM/DD';
  assert.equal(engine.periodRow('daily').line, "Today's note: Journal/2026/12/20.md");

  settings.periods.daily.format = 'YYYY//MM-DD';
  assert.equal(engine.periodRow('daily').line, "Today's note: Journal/2026/12-20.md", 'as a refresh writes it');
});

test('a weekly row explains a format it cannot use, without blaming the folder', () => {
  const { engine } = rows((s) => {
    s.periods.weekly.folder = 'Weekly';
    s.periods.weekly.format = 'GGGG-[W]WW';
  });

  const row = engine.periodRow('weekly');

  assert.equal(row.warn, true);
  assert.equal(row.folderWarn, false);
  assert.match(row.line, /Use gggg-\[W\]ww here/);
});
