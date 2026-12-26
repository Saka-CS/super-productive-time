'use strict';

// Backup discovery: finding Super Productivity's automatic backups without
// knowing how it was installed, and letting a manual directory take over.
//
// Everything here runs against an in-memory filesystem profile. No test reads
// the real vault or the real Super Productivity data.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const { createEnv, weeklyOnlyConfig, backup, task } = require('./helpers.js');

const HOME = '/home/person';
const FLATPAK = `${HOME}/.var/app/com.super_productivity.SuperProductivity/config/superProductivity/backups`;
const XDG = `${HOME}/.config/superProductivity/backups`;
const SNAP = `${HOME}/snap/super-productivity/common/.config/superProductivity/backups`;
const CUSTOM = '/srv/backups/super-productivity';
const WEEKLY_NOTE = '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md';

const NOW = '2026-12-20T10:00:00+03:00';

function backupText(hours = 0, day = '2026-12-14') {
  if (hours === 0) {
    return JSON.stringify({
      task: { ids: [], entities: {} },
      project: { ids: [], entities: {} },
    });
  }
  return JSON.stringify(
    backup({
      projects: { P1: 'Draw A Box' },
      task: [task('leaf', { projectId: 'P1', timeSpentOnDay: { [day]: hours } })],
    }),
  );
}

/**
 * A fake platform filesystem: directory path → { filename: content }.
 * `unreadable` directories reject, `stats` supplies mtimes for the newest file.
 */
function profile({ platform = 'linux', home = HOME, env = {}, dirs = {}, unreadable = [], stats = {} } = {}) {
  return {
    platform,
    home,
    env,
    async listDir(directory) {
      if (unreadable.includes(directory)) {
        const error = new Error(`EACCES: permission denied, scandir '${directory}'`);
        error.code = 'EACCES';
        throw error;
      }
      return Object.keys(dirs[directory] || {});
    },
    async readFile(directory, name) {
      const files = dirs[directory] || {};
      if (files[name] === undefined) throw new Error(`missing ${name}`);
      return files[name];
    },
    async stat(directory, name) {
      return { mtimeMs: stats[`${directory}/${name}`] || 0 };
    },
  };
}

function envWith(discovery, options = {}) {
  const created = createEnv({
    now: NOW,
    backups: {},
    ...options,
  });
  created.env.discovery = () => discovery;
  return created;
}

test('the Flatpak backups directory is found and validated by the JSON files it holds', async () => {
  const discovery = profile({
    dirs: {
      [FLATPAK]: {
        '2026-12-14_085000.json': backupText(),
        '2026-12-14_092955.json': backupText(),
        'notes.txt': 'ignore me',
        'sp-backup-2026-12-01.json': backupText(),
      },
    },
    stats: {
      [`${FLATPAK}/2026-12-14_085000.json`]: 1000,
      [`${FLATPAK}/2026-12-14_092955.json`]: 3000,
      [`${FLATPAK}/sp-backup-2026-12-01.json`]: 2000,
    },
  });
  const { env } = envWith(discovery);

  const result = await createEngine(env).discoverBackups();

  assert.equal(result.ok, true);
  assert.equal(result.directory, FLATPAK);
  assert.equal(result.reason, null);

  const flatpak = result.candidates.find((candidate) => candidate.path === FLATPAK);
  assert.equal(flatpak.valid, true);
  assert.equal(flatpak.count, 3, 'every JSON file counts, whatever it is named');
  assert.equal(flatpak.newest, '2026-12-14_092955.json', 'the newest file time wins');

  const xdg = result.candidates.find((candidate) => candidate.path === XDG);
  assert.equal(xdg.valid, false);
});

test('a candidate directory that exists without JSON backups is ignored', async () => {
  const discovery = profile({
    dirs: {
      [FLATPAK]: {
        'notes.txt': 'not a backup',
        'sp-backup-2026-12-01.txt': '{}',
      },
      [XDG]: { '2026-12-14_080000.json': backupText() },
    },
  });
  const { env } = envWith(discovery);

  const result = await createEngine(env).discoverBackups();

  assert.equal(result.ok, true);
  assert.equal(result.directory, XDG);

  const flatpak = result.candidates.find((candidate) => candidate.path === FLATPAK);
  assert.equal(flatpak.valid, false);
  assert.equal(flatpak.count, 0);
  assert.equal(flatpak.reason, 'no-backups');
  assert.match(flatpak.reasonText, /no JSON backup files/);
});

test('any JSON file can be the newest backup, chosen by file time', async () => {
  const discovery = profile({
    dirs: {
      [FLATPAK]: {
        '2026-12-14_085000.json': backupText(3600000),
        'sp-export-2026-12-15.json': backupText(7200000),
      },
    },
    stats: {
      [`${FLATPAK}/2026-12-14_085000.json`]: 1000,
      [`${FLATPAK}/sp-export-2026-12-15.json`]: 2000,
    },
  });
  const { env, readFile, snapshotText } = envWith(discovery, {
    now: '2026-12-14T10:00:00+03:00',
    calendar: weeklyOnlyConfig(),
    files: { [WEEKLY_NOTE]: '' },
  });
  const engine = createEngine(env);

  const found = await engine.discoverBackups();
  assert.equal(found.ok, true);
  assert.equal(found.directory, FLATPAK);
  assert.equal(
    found.candidates.find((candidate) => candidate.path === FLATPAK).newest,
    'sp-export-2026-12-15.json',
  );

  await engine.refreshNote(WEEKLY_NOTE);
  assert.equal(
    JSON.parse(snapshotText()).sourceBackup,
    'sp-export-2026-12-15.json',
    'the snapshot is built from the file with the newest time',
  );
  assert.match(readFile(WEEKLY_NOTE), /\*\*Total: 2\.00 h\*\*/);
});

test('a corrupt newest JSON file falls back to the newest readable one by file time', async () => {
  const discovery = profile({
    dirs: {
      [FLATPAK]: {
        '2026-12-14_085000.json': backupText(3600000),
        'sp-export-2026-12-15.json': '{ this is not json',
      },
    },
    stats: {
      [`${FLATPAK}/2026-12-14_085000.json`]: 1000,
      [`${FLATPAK}/sp-export-2026-12-15.json`]: 2000,
    },
  });
  const { env, snapshotText } = envWith(discovery, {
    now: '2026-12-14T10:00:00+03:00',
    calendar: weeklyOnlyConfig(),
    files: { [WEEKLY_NOTE]: '' },
  });

  const built = await createEngine(env).rebuildSnapshot();

  assert.equal(built.ok, true);
  assert.equal(JSON.parse(snapshotText()).sourceBackup, '2026-12-14_085000.json');
});

test('when several candidates hold backups the one with the newest backup wins', async () => {
  const discovery = profile({
    dirs: {
      [FLATPAK]: { '2026-12-14_085000.json': backupText() },
      [XDG]: { '2026-12-14_092955.json': backupText() },
      [SNAP]: { '2026-12-14_090000.json': backupText() },
    },
  });
  const { env } = envWith(discovery);

  const result = await createEngine(env).discoverBackups();

  assert.equal(result.ok, true);
  assert.equal(result.directory, XDG);
  assert.equal(
    result.candidates.find((candidate) => candidate.path === XDG).newest,
    '2026-12-14_092955.json',
  );
});

test('detection ranks locations by their newest readable backup and skips those without one', async () => {
  const discovery = profile({
    dirs: {
      [FLATPAK]: { 'damaged.json': '{ this is not json' },
      [XDG]: { 'old.json': backupText(), 'damaged.json': '{ this is not json' },
      [SNAP]: { 'newer.json': backupText() },
    },
    stats: {
      [`${FLATPAK}/damaged.json`]: 5000,
      [`${XDG}/old.json`]: 1000,
      [`${XDG}/damaged.json`]: 4000,
      [`${SNAP}/newer.json`]: 2000,
    },
  });
  const { env } = envWith(discovery);

  const result = await createEngine(env).discoverBackups();

  assert.equal(result.directory, SNAP);
  const at = (path) => result.candidates.find((candidate) => candidate.path === path);
  assert.equal(at(FLATPAK).valid, false);
  assert.equal(at(FLATPAK).count, 1);
  assert.equal(at(FLATPAK).reason, 'no-readable-backup');
  assert.equal(at(XDG).newest, 'old.json');
  assert.equal(at(XDG).mtimeMs, 1000);
});

test('detection finding only unreadable files says so, and a rebuild keeps its own reason', async () => {
  const discovery = profile({
    dirs: { [XDG]: { 'damaged.json': '{ this is not json' } },
    unreadable: [FLATPAK],
  });
  const { env, snapshotText } = envWith(discovery, { snapshot: existingSnapshot() });
  const engine = createEngine(env);

  const found = await engine.discoverBackups();
  assert.equal(found.ok, false);
  assert.equal(found.reason, 'no-readable-backup');
  assert.equal(found.reasonText, 'the known locations hold only unreadable files');

  const built = await engine.rebuildSnapshot();
  assert.equal(built.reason, 'no-readable-backup');
  assert.equal(snapshotText(), existingSnapshot());
});

test('with no readable backup and no snapshot, a note says so instead of claiming no tracked hours', async () => {
  const cases = [
    ['', { [XDG]: { 'damaged.json': '{ this is not json' } }],
    [CUSTOM, { [CUSTOM]: { 'damaged.json': '{ this is not json' } }],
    [CUSTOM, { [CUSTOM]: {} }],
  ];
  for (const [backupsDir, dirs] of cases) {
    const { env, readFile } = envWith(profile({ dirs }), {
      calendar: weeklyOnlyConfig(),
      settings: { ...createDefaultSettings(), backupsDir },
      files: { [WEEKLY_NOTE]: '' },
    });

    const outcome = await createEngine(env).refreshNote(WEEKLY_NOTE);

    assert.equal(outcome.status, 'no-data');
    assert.equal(outcome.reason, 'no-readable-backup');
    assert.match(outcome.notice, /no readable Super Productivity backup was found; nothing was written/);
    assert.equal(readFile(WEEKLY_NOTE), '');
  }
});

test('a manually set backups directory overrides detection for the next build and render', async () => {
  const discovery = profile({
    dirs: {
      [FLATPAK]: { '2026-12-14_085000.json': backupText(3600000) },
      [CUSTOM]: { '2026-12-14_095500.json': backupText(7200000) },
    },
  });
  const settings = createDefaultSettings();
  settings.backupsDir = CUSTOM;
  const { env, readFile, snapshotText } = envWith(discovery, {
    now: '2026-12-14T10:00:00+03:00',
    calendar: weeklyOnlyConfig(),
    settings,
    files: { [WEEKLY_NOTE]: '' },
  });
  const engine = createEngine(env);

  const status = await engine.backupsStatus();
  assert.equal(status.ok, true);
  assert.equal(status.source, 'setting');
  assert.equal(status.directory, CUSTOM);

  const built = await engine.rebuildSnapshot();
  assert.equal(built.ok, true);
  assert.equal(JSON.parse(snapshotText()).sourceBackup, '2026-12-14_095500.json');

  await engine.refreshNote(WEEKLY_NOTE);
  assert.match(readFile(WEEKLY_NOTE), /\*\*Total: 2\.00 h\*\*/);

  // Clearing the field returns to automatic detection on the next build.
  settings.backupsDir = '';
  await engine.rebuildSnapshot();
  assert.equal(
    JSON.parse(snapshotText()).sourceBackup,
    '2026-12-14_085000.json',
  );
});

function existingSnapshot() {
  return JSON.stringify({
    generatedAt: '2026-12-13T10:00:00+03:00',
    sourceBackup: '2026-12-13_100000.json',
    days: { '2026-12-14': { 'Draw A Box': 3600000 } },
  });
}

test('discovery failures explain themselves in prose, never a raw reason code', async () => {
  const noFilesystem = envWith(null, { backups: null, desktop: false });
  const unavailable = await createEngine(noFilesystem.env).discoverBackups();
  assert.equal(unavailable.reason, 'no-filesystem');
  assert.equal(unavailable.reasonText, 'filesystem access is unavailable on this device');

  const nothingFound = envWith(profile({ dirs: {} }));
  const found = await createEngine(nothingFound.env).discoverBackups();
  assert.equal(found.reason, 'no-backups-found');
  assert.equal(found.reasonText, 'in the known locations');

  const unreadable = envWith(profile({ dirs: {}, unreadable: [FLATPAK] }));
  const blocked = await createEngine(unreadable.env).discoverBackups();
  assert.equal(blocked.reason, 'no-backups-found');
  assert.equal(blocked.reasonText, 'some known folders could not be read');

  // The adapter shows this prose as the Detect cause, so it must never be the
  // stable reason code.
  const rawCode = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;
  for (const result of [unavailable, found, blocked]) {
    assert.equal(rawCode.test(result.reasonText), false, result.reasonText);
    assert.equal(String(result.reasonText).includes(result.reason), false);
  }
});

test('no backups anywhere is explained and rendering completes from the last snapshot', async () => {
  const discovery = profile({ dirs: {} });
  const { env, readFile, snapshotText } = envWith(discovery, {
    now: '2026-12-14T10:00:00+03:00',
    calendar: weeklyOnlyConfig(),
    snapshot: existingSnapshot(),
    files: { [WEEKLY_NOTE]: '' },
  });
  const engine = createEngine(env);

  const found = await engine.discoverBackups();
  assert.equal(found.ok, false);
  assert.equal(found.reason, 'no-backups-found');
  assert.match(found.reasonText, /known locations/i);

  const built = await engine.rebuildSnapshot();
  assert.equal(built.ok, false);
  assert.equal(built.reason, 'no-backups-found');
  assert.equal(snapshotText(), existingSnapshot());

  const outcome = await engine.refreshNote(WEEKLY_NOTE);
  assert.match(readFile(WEEKLY_NOTE), /\*\*Total: 1\.00 h\*\*/);
  assert.match(outcome.notice, /snapshot 1 day old/);
});

test('an unreadable candidate is reported, not thrown, and does not block rendering', async () => {
  const discovery = profile({ dirs: {}, unreadable: [FLATPAK] });
  const { env, readFile } = envWith(discovery, {
    now: '2026-12-14T10:00:00+03:00',
    calendar: weeklyOnlyConfig(),
    snapshot: existingSnapshot(),
    files: { [WEEKLY_NOTE]: '' },
  });
  const engine = createEngine(env);

  const found = await engine.discoverBackups();
  assert.equal(found.ok, false);
  const flatpak = found.candidates.find((candidate) => candidate.path === FLATPAK);
  assert.equal(flatpak.valid, false);
  assert.equal(flatpak.reason, 'unreadable');
  assert.match(flatpak.reasonText, /could not be read/);
  assert.match(found.reasonText, /could not be read/);

  await engine.refreshNote(WEEKLY_NOTE);
  assert.match(readFile(WEEKLY_NOTE), /\*\*Total: 1\.00 h\*\*/);
});

test('a manually set but unreadable directory is explained by the backups status', async () => {
  const discovery = profile({ dirs: {}, unreadable: [CUSTOM] });
  const settings = createDefaultSettings();
  settings.backupsDir = CUSTOM;
  const { env } = envWith(discovery, { settings });

  const status = await createEngine(env).backupsStatus();

  assert.equal(status.ok, false);
  assert.equal(status.source, 'setting');
  assert.equal(status.directory, CUSTOM);
  assert.equal(status.reason, 'backups-unreadable');
  assert.match(status.reasonText, /could not be read/);
});

test('a manually set directory without JSON backups is explained by the backups status', async () => {
  const discovery = profile({ dirs: { [CUSTOM]: { 'notes.txt': 'not a backup' } } });
  const settings = createDefaultSettings();
  settings.backupsDir = CUSTOM;
  const { env } = envWith(discovery, { settings });

  const status = await createEngine(env).backupsStatus();

  assert.equal(status.ok, false);
  assert.equal(status.source, 'setting');
  assert.equal(status.directory, CUSTOM);
  assert.equal(status.reason, 'no-readable-backup');
  assert.equal(
    status.reasonText,
    'the configured backups directory holds no JSON backup files',
  );
});

test('without filesystem access the backups status says so instead of throwing', async () => {
  const { env } = createEnv({ now: NOW, backups: null });
  env.discovery = () => null;

  const status = await createEngine(env).backupsStatus();

  assert.equal(status.ok, false);
  assert.equal(status.reason, 'no-filesystem');
  assert.equal(status.reasonText, 'filesystem access is unavailable on this device');
});

test('an empty XDG_CONFIG_HOME falls back to ~/.config', async () => {
  const discovery = profile({ dirs: {}, env: { XDG_CONFIG_HOME: '' } });
  const { env } = envWith(discovery);

  const result = await createEngine(env).discoverBackups();
  const paths = result.candidates.map((candidate) => candidate.path);

  assert.ok(paths.includes(XDG), 'expected the ~/.config candidate');
  assert.ok(!paths.includes('/superProductivity/backups'), 'an empty XDG value must not become a path');
});

test('a set XDG_CONFIG_HOME is probed before ~/.config', async () => {
  const customConfig = '/home/person/custom-config';
  const discovery = profile({ dirs: {}, env: { XDG_CONFIG_HOME: customConfig } });
  const { env } = envWith(discovery);

  const result = await createEngine(env).discoverBackups();
  const paths = result.candidates.map((candidate) => candidate.path);

  assert.deepEqual(paths.slice(0, 3), [
    FLATPAK,
    `${customConfig}/superProductivity/backups`,
    XDG,
  ]);
});

test('Windows candidates are built without throwing under a simulated platform', async () => {
  const discovery = profile({
    platform: 'win32',
    home: 'C:\\Users\\person',
    env: {
      APPDATA: 'C:\\Users\\person\\AppData\\Roaming',
      LOCALAPPDATA: 'C:\\Users\\person\\AppData\\Local',
    },
    dirs: {},
  });
  const { env } = envWith(discovery);

  const result = await createEngine(env).discoverBackups();
  const paths = result.candidates.map((candidate) => candidate.path);

  assert.equal(result.ok, false);
  assert.ok(
    paths.includes('C:\\Users\\person\\AppData\\Roaming\\superProductivity\\backups'),
  );
  assert.ok(
    paths.includes(
      'C:\\Users\\person\\AppData\\Local\\Packages\\53707johannesjo.SuperProductivity_ch45amy23cdv6\\LocalCache\\Roaming\\superProductivity\\backups',
    ),
  );
});

test('Windows candidates fall back to the home directory when env values are absent', async () => {
  const discovery = profile({ platform: 'win32', home: 'C:\\Users\\person', env: {}, dirs: {} });
  const { env } = envWith(discovery);

  const result = await createEngine(env).discoverBackups();
  const paths = result.candidates.map((candidate) => candidate.path);

  assert.ok(paths.includes('C:\\Users\\person\\AppData\\Roaming\\superProductivity\\backups'));
});

test('macOS candidates are built without throwing under a simulated platform', async () => {
  const discovery = profile({ platform: 'darwin', home: '/Users/person', dirs: {} });
  const { env } = envWith(discovery);

  const result = await createEngine(env).discoverBackups();
  const paths = result.candidates.map((candidate) => candidate.path);

  assert.equal(result.ok, false);
  assert.deepEqual(paths, [
    '/Users/person/Library/Application Support/superProductivity/backups',
  ]);
});
