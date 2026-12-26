'use strict';

// Test fixtures for the Super Productive Time engine.
//
// Every test constructs its own environment (vault, backups, plugin settings
// with their period configuration, clock). Nothing is shared between tests.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const moment = require('moment');

const PERIODIC_ROOT = '99 - Meta/01 - Periodic Notes';
const WEEKLY_FOLDER = `${PERIODIC_ROOT}/Weekly`;
const MONTHLY_FOLDER = `${PERIODIC_ROOT}/Monthly`;
const PERIOD_FOLDERS = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

/** The path of a periodic note in `fivePeriodConfig`'s folders. */
const periodicNotePath = (period, key) => `${PERIODIC_ROOT}/${PERIOD_FOLDERS[period]}/${key}.md`;

/** Where the fake snapshot file says it lives unless a test picks a path. */
const DEFAULT_SNAPSHOT_PATH = '.obsidian/plugins/super-productive-time/snapshot.json';

/**
 * The suite's week start: Sunday (0 = Sunday … 6 = Saturday), the owner's
 * convention. Week 1 is always the week holding 1 January. A test that needs
 * another week start passes `weekStart` to createEnv; `weekStart: null` keeps
 * whatever the settings say (a fresh install's Monday).
 */
const SUITE_WEEK_START = 0;

function emptyPeriod(overrides = {}) {
  return { enabled: false, format: '', folder: '', ...overrides };
}

/** Period configuration (switch, folder, format) with only weekly usable. */
function weeklyOnlyConfig(overrides = {}) {
  return {
    daily: emptyPeriod({ format: 'YYYY-MM-DD' }),
    weekly: {
      enabled: true,
      format: 'gggg-[W]ww',
      folder: WEEKLY_FOLDER,
      ...overrides,
    },
    monthly: emptyPeriod({ format: 'YYYY-MM' }),
    quarterly: emptyPeriod({ format: 'YYYY-[Q]Q' }),
    yearly: emptyPeriod({ format: 'YYYY' }),
  };
}

/** Period configuration with daily, weekly, monthly and yearly usable, as in the real vault. */
function fivePeriodConfig({ withQuarterly = false } = {}) {
  return {
    daily: { enabled: true, format: 'YYYY-MM-DD', folder: `${PERIODIC_ROOT}/Daily` },
    weekly: { enabled: true, format: 'gggg-[W]ww', folder: WEEKLY_FOLDER },
    monthly: { enabled: true, format: 'YYYY-MM', folder: MONTHLY_FOLDER },
    quarterly: withQuarterly
      ? { enabled: true, format: 'YYYY-[Q]Q', folder: `${PERIODIC_ROOT}/Quarterly` }
      : emptyPeriod({ format: 'YYYY-[Q]Q' }),
    yearly: { enabled: true, format: 'YYYY', folder: `${PERIODIC_ROOT}/Yearly` },
  };
}

/**
 * The plugin settings an environment reports: `base` with each period's
 * switch, folder and format taken from `calendar`. Built on every read, so a
 * test that changes `calendar` (or `base`) mid-test sees it on the next
 * operation, exactly as an edit in the settings tab would.
 */
function settingsWithCalendar(base, calendar, weekStart) {
  const withWeek = weekStart === null ? base : { ...base, weekStart };
  if (!calendar) return withWeek;
  const periods = { ...(base.periods || {}) };
  for (const [period, config] of Object.entries(calendar)) {
    const { enabled, folder, format } = config;
    periods[period] = { ...(periods[period] || {}), enabled, folder, format };
  }
  return { ...withWeek, periods };
}

/** Where `createEnv` puts its backups: a folder detection looks in on Linux. */
const BACKUPS_FOLDER = '/home/person/.config/superProductivity/backups';

/**
 * An in-memory `discovery`: a Linux profile whose disk holds only `folders`
 * (folder → filename → parsed JSON or raw text). It reports no file times, so
 * backups are ordered by filename.
 */
function backupsProfile(folders) {
  return {
    platform: 'linux',
    home: '/home/person',
    env: {},
    async listDir(directory) {
      if (!Object.hasOwn(folders, directory)) {
        const error = new Error(`ENOENT: no such file or directory, scandir '${directory}'`);
        error.code = 'ENOENT';
        throw error;
      }
      return Object.keys(folders[directory]);
    },
    async readFile(directory, name) {
      const entry = folders[directory][name];
      if (entry === undefined) throw new Error(`missing backup ${name}`);
      return typeof entry === 'string' ? entry : JSON.stringify(entry);
    },
  };
}

/**
 * Builds a fake environment for the engine.
 *
 * @param {Object} [options]
 * @param {Object<string,string>} [options.files] initial vault files (path → content)
 * @param {string[]} [options.folders] initial vault folders
 * @param {Object<string, (object|string)>|null} [options.backups] backup filename → parsed JSON or raw text, held in the one folder detection finds; null means a phone, which has no filesystem
 * @param {object|null} [options.calendar] each period's `{enabled, folder, format}`, laid over `settings`
 * @param {object} [options.settings] plugin settings; defaults to a fresh install's
 * @param {number|null} [options.weekStart] the week-start setting laid over `settings`; defaults to the suite's Sunday, null keeps the settings' own
 * @param {string} [options.language] what `language()` reports (Obsidian's display language); defaults to `en`
 * @param {string} [options.now] the clock, parseable by moment
 * @param {string} [options.snapshotPath] where the in-memory snapshot file says it lives
 * @param {string|null} [options.snapshot] initial snapshot file text; null or absent means no file
 * @param {boolean} [options.snapshotWriteFails] every snapshot write rejects, leaving the text as it was
 * @param {Object<string,string>} [options.importSources] each import source's saved settings text, by source id
 */
function createEnv(options = {}) {
  const {
    files = {},
    folders = [],
    backups = null,
    calendar = null,
    settings = null,
    weekStart = SUITE_WEEK_START,
    language = 'en',
    now = '2026-12-20T10:00:00+03:00',
    snapshotPath = DEFAULT_SNAPSHOT_PATH,
    snapshot = null,
    snapshotWriteFails = false,
    importSources = {},
  } = options;

  const baseSettings = settings || require('../src/settings.ts').createDefaultSettings();
  const store = new Map(Object.entries(files));
  const writes = [];
  const processes = [];
  const processHooks = [];
  const createdFolders = new Set();
  // One counter across vault and snapshot writes, so a test can tell which
  // came first without the two logs being merged.
  let sequence = 0;
  let snapshotText = snapshot;
  const snapshotWrites = [];
  const sourceReads = [];

  // The hours snapshot's own capability: never part of the vault store.
  const snapshotFile = {
    path: snapshotPath,
    async read() {
      return snapshotText;
    },
    async write(text) {
      if (snapshotWriteFails) throw new Error('snapshot write failed');
      snapshotWrites.push({ content: text, seq: sequence++ });
      snapshotText = text;
    },
  };

  const vault = {
    async read(path) {
      return store.has(path) ? store.get(path) : null;
    },
    async write(path, content) {
      writes.push({ path, content, seq: sequence++ });
      store.set(path, content);
    },
    // The atomic existing-note write. A hook can change or delete the note
    // between the outer read and this read, which is exactly the sync race the
    // engine has to survive. A vanished note resolves to null.
    async process(path, transform) {
      processes.push(path);
      for (const hook of processHooks.splice(0)) await hook(path, store);
      if (!store.has(path)) return null;
      const before = store.get(path);
      const after = await transform(before);
      if (typeof after !== 'string') {
        throw new Error('a process transform must return text');
      }
      if (after !== before) await vault.write(path, after);
      return after;
    },
    async exists(path) {
      return store.has(path) || folders.includes(path) || createdFolders.has(path);
    },
    async createFolder(path) {
      createdFolders.add(path);
    },
    async list(prefix) {
      return [...store.keys()].filter((path) => path.startsWith(prefix));
    },
  };

  const discovery = backups === null ? null : backupsProfile({ [BACKUPS_FOLDER]: backups });

  const env = {
    vault,
    moment,
    discovery: () => discovery,
    snapshotFile,
    settings: () => settingsWithCalendar(baseSettings, calendar, weekStart),
    language: () => language,
    now: () => moment(now),
    async readImportSource(id) {
      sourceReads.push(id);
      return Object.hasOwn(importSources, id) ? importSources[id] : null;
    },
  };

  return {
    env,
    store,
    writes,
    processes,
    createdFolders,
    snapshotWrites,
    /** The ids of the import sources read, in order. */
    sourceReads,
    /** The snapshot file's current text, or null when there is none. */
    snapshotText: () => snapshotText,
    /** Test-only: replaces the snapshot file, as sync delivering a new one would. */
    setSnapshot(text) {
      snapshotText = text;
    },
    readFile: (path) => (store.has(path) ? store.get(path) : null),
    writtenPaths: () => writes.map((w) => w.path),
    writesTo: (path) => writes.filter((w) => w.path === path),
    /** Test-only: runs before the next atomic process reads the note. */
    beforeProcess(hook) {
      processHooks.push(hook);
    },
  };
}

/** Languages with their own digits, one per distinct digit system under test (ADR-0006). */
const NATIVE_DIGIT_LOCALES = ['ar', 'fa', 'hi'];

/**
 * Runs a scenario once per native-digit language under test. `build(language)`
 * constructs the environment, normally passing `language` to createEnv so the
 * engine's `language()` reports it; the shared moment locale is never touched.
 *
 * @param {(language: string) => any} build
 * @param {(fixture: any, language: string) => Promise<void>|void} scenario
 */
async function underEachNativeDigitLocale(build, scenario) {
  for (const language of NATIVE_DIGIT_LOCALES) {
    await scenario(build(language), language);
  }
}

/** Hours snapshot text for `days`: tracked milliseconds per project, by day key. */
function snapshotOf(days, generatedAt) {
  return JSON.stringify({ generatedAt, sourceBackup: 'backup.json', days });
}

/** Snapshot `days` with one tracked hour in the project Writing on each day key given. */
function oneHourOn(dayKeys) {
  return Object.fromEntries(dayKeys.map((day) => [day, { Writing: 3600000 }]));
}

/** Envelope for a Super Productivity task entity. */
function task(id, fields = {}) {
  return {
    id,
    subTaskIds: [],
    timeSpentOnDay: {},
    timeSpent: 0,
    title: id,
    projectId: 'INBOX_PROJECT',
    ...fields,
  };
}

function entityState(tasks) {
  const entities = {};
  const ids = [];
  for (const item of tasks) {
    entities[item.id] = item;
    ids.push(item.id);
  }
  return { ids, entities };
}

/**
 * Minimal automatic-backup envelope. Stores are passed as arrays of tasks.
 */
function backup({ task: active = [], archiveYoung, archiveOld, projects = {} } = {}) {
  const result = {
    task: entityState(active),
    project: entityState(Object.entries(projects).map(([id, title]) => ({ id, title }))),
  };
  if (archiveYoung) result.archiveYoung = { task: entityState(archiveYoung) };
  if (archiveOld) result.archiveOld = { task: entityState(archiveOld) };
  return result;
}

/**
 * A temporary copy of the plugin folder, removed when the test process exits.
 * The built `main.js` is CommonJS, and inside the repo Node would read it as an
 * ES module (`"type": "module"`), so tests that load it do so from here.
 */
function builtPluginCopy() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'spt-plugin-'));
  process.once('exit', () => fs.rmSync(directory, { recursive: true, force: true }));
  fs.cpSync(path.join(__dirname, '..', 'super-productive-time'), directory, { recursive: true });
  return directory;
}

module.exports = {
  DEFAULT_SNAPSHOT_PATH,
  SUITE_WEEK_START,
  WEEKLY_FOLDER,
  MONTHLY_FOLDER,
  periodicNotePath,
  createEnv,
  NATIVE_DIGIT_LOCALES,
  underEachNativeDigitLocale,
  weeklyOnlyConfig,
  fivePeriodConfig,
  snapshotOf,
  oneHourOn,
  task,
  entityState,
  backup,
  builtPluginCopy,
};
