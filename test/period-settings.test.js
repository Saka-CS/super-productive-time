'use strict';

// Each period's switch, folder and filename format live in this plugin's own
// settings (ADR-0009). These tests drive the engine with plugin settings only:
// the environment has no other plugin to read.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.ts');
const { createDefaultSettings } = require('../src/settings.ts');
const { createEnv } = require('./helpers.js');

const NOW = '2026-12-20T10:00:00+03:00';

function snapshot() {
  return JSON.stringify({
    generatedAt: '2026-12-20T08:00:00+03:00',
    sourceBackup: '2026-12-20_080000.json',
    days: { '2026-12-20': { Inbox: 3600000 } },
  });
}

function statusByPeriod(status) {
  return Object.fromEntries(status.map((entry) => [entry.period, entry]));
}

test('a fresh install has the standard formats, empty folders, and only daily and weekly on', () => {
  const { periods } = createDefaultSettings();

  assert.deepEqual(
    Object.fromEntries(
      Object.entries(periods).map(([period, { enabled, folder, format }]) => [
        period,
        { enabled, folder, format },
      ]),
    ),
    {
      daily: { enabled: true, folder: '', format: 'YYYY-MM-DD' },
      weekly: { enabled: true, folder: '', format: 'gggg-[W]ww' },
      monthly: { enabled: false, folder: '', format: 'YYYY-MM' },
      quarterly: { enabled: false, folder: '', format: 'YYYY-[Q]Q' },
      yearly: { enabled: false, folder: '', format: 'YYYY' },
    },
  );
});

test('on a fresh install the period status asks for the daily and weekly folders in this plugin', async () => {
  const { env } = createEnv({ now: NOW, snapshot: snapshot() });
  assert.equal(Object.hasOwn(env, 'calendarPlus'), false);

  const periods = statusByPeriod(createEngine(env).periodStatus());

  assert.equal(periods.daily.usable, false);
  assert.equal(periods.daily.reason, 'empty-folder');
  assert.equal(
    periods.daily.reasonText,
    'no Daily folder is set. Set the Daily folder in Super Productive Time settings.',
  );
  assert.equal(periods.weekly.reason, 'empty-folder');
  assert.equal(periods.monthly.reason, 'disabled-in-settings');
  assert.equal(
    periods.monthly.reasonText,
    'Monthly is switched off. Turn Monthly on in Super Productive Time settings.',
  );
});

test('a period that is on with a folder but no format is not set up', async () => {
  const settings = createDefaultSettings();
  settings.periods.daily.folder = 'Daily';
  settings.periods.daily.format = '  ';
  const { env } = createEnv({ now: NOW, settings, snapshot: snapshot() });

  const { daily } = statusByPeriod(createEngine(env).periodStatus());

  assert.equal(daily.reason, 'empty-format');
  assert.equal(
    daily.reasonText,
    'no Daily filename format is set. Set a filename format for Daily in Super Productive Time settings.',
  );
});

test('a change to a period folder applies on the next operation without reload', async () => {
  const settings = createDefaultSettings();
  const { env, readFile } = createEnv({ now: NOW, settings, snapshot: snapshot() });
  const engine = createEngine(env);

  assert.equal(engine.recognizeNote('Journal/2026-12-20.md').recognized, false);

  settings.periods.daily.folder = 'Journal';
  const recognition = engine.recognizeNote('Journal/2026-12-20.md');
  assert.equal(recognition.recognized, true);
  assert.equal(recognition.period, 'daily');
  assert.equal(Object.hasOwn(recognition, 'series'), false);

  settings.periods.daily.format = 'DD.MM.YYYY';
  assert.equal(engine.recognizeNote('Journal/2026-12-20.md').recognized, false);
  assert.equal(engine.recognizeNote('Journal/20.12.2026.md').recognized, true);

  settings.periods.daily.enabled = false;
  assert.equal(engine.recognizeNote('Journal/20.12.2026.md').recognized, false);
  assert.equal(readFile('Journal/20.12.2026.md'), null);
});

test('an empty folder never means the whole vault', async () => {
  const settings = createDefaultSettings();
  const { env, writes } = createEnv({ now: NOW, settings, snapshot: snapshot() });

  const outcome = await createEngine(env).onNoteCreated('2026-12-20.md');

  assert.equal(outcome.changed, false);
  assert.deepEqual(writes, []);
});

// Import (#48) reads other tools' saved files through the environment's
// `readImportSource`; test/import.test.js checks that recognition, note
// creation, refresh, backfill and setup health never call it. This guard
// covers live plugin objects only, not file access.
test('no source file reaches another plugin\'s live object', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '..', 'src');
  const offenders = [];
  const files = fs.readdirSync(dir).filter((file) => /\.ts$/.test(file));
  assert.ok(files.length > 0, 'the scan must find source files');
  for (const name of files) {
    fs.readFileSync(path.join(dir, name), 'utf8')
      .split('\n')
      .forEach((line, index) => {
        if (/\.(internal)?plugins\b|getPlugin(ById)?\(/i.test(line)) offenders.push(`src/${name}:${index + 1}: ${line.trim()}`);
      });
  }
  assert.deepEqual(offenders, []);
});
