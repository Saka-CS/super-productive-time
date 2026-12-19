'use strict';

// Test fixtures for the Super Productive Time engine.
//
// Every test constructs its own environment (vault, backups, Calendar Plus
// options, settings, clock). Nothing is shared between tests.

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

/** The suite's calendar week convention: Sunday-first, the week holding 1 January numbered first. */
const SUNDAY_START_WEEK = Object.freeze({ dow: 0, doy: 6 });

/** Puts the shared moment back in `en` with the suite's Sunday-start weeks. */
function configureLocale() {
  moment.locale('en');
  moment.updateLocale('en', { week: { ...SUNDAY_START_WEEK } });
  return moment;
}

function emptyPeriod(overrides = {}) {
  return { enabled: false, format: '', folder: '', template: '', ...overrides };
}

/** Calendar Plus options with only the weekly period configured. */
function weeklyOnlyConfig(overrides = {}) {
  return {
    daily: emptyPeriod({ format: 'YYYY-MM-DD' }),
    weekly: {
      enabled: true,
      format: 'gggg-[W]ww',
      folder: WEEKLY_FOLDER,
      template: 'Templates/Weekly Note.md',
      ...overrides,
    },
    monthly: emptyPeriod({ format: 'YYYY-MM' }),
    quarterly: emptyPeriod({ format: 'YYYY-[Q]Q' }),
    yearly: emptyPeriod({ format: 'YYYY' }),
    secondDaily: emptyPeriod({ format: 'YYYY-MM-DD' }),
  };
}

/** Calendar Plus options with the five periods configured, as in the real vault. */
function fivePeriodConfig({ withQuarterly = false } = {}) {
  return {
    daily: {
      enabled: true,
      format: 'YYYY-MM-DD',
      folder: '99 - Meta/01 - Periodic Notes/Daily',
      template: 'Templates/Daily Note.md',
    },
    weekly: {
      enabled: true,
      format: 'gggg-[W]ww',
      folder: WEEKLY_FOLDER,
      template: 'Templates/Weekly Note.md',
    },
    monthly: {
      enabled: true,
      format: 'YYYY-MM',
      folder: MONTHLY_FOLDER,
      template: '',
    },
    quarterly: withQuarterly
      ? {
          enabled: true,
          format: 'YYYY-[Q]Q',
          folder: '99 - Meta/01 - Periodic Notes/Quarterly',
          template: '',
        }
      : emptyPeriod({ format: 'YYYY-[Q]Q' }),
    yearly: {
      enabled: true,
      format: 'YYYY',
      folder: '99 - Meta/01 - Periodic Notes/Yearly',
      template: '',
    },
    secondDaily: emptyPeriod({ format: 'YYYY-MM-DD' }),
  };
}

/**
 * Builds a fake environment for the engine.
 *
 * @param {Object} [options]
 * @param {Object<string,string>} [options.files] initial vault files (path → content)
 * @param {string[]} [options.folders] initial vault folders
 * @param {Object<string, (object|string)>|null} [options.backups] backup filename → parsed JSON or raw text; null means "no filesystem capability" (mobile)
 * @param {boolean} [options.desktop] whether this is a desktop app; defaults to `backups !== null`, so an env without backups is mobile
 * @param {object|null} [options.cp] live Calendar Plus options
 * @param {object} [options.settings] plugin settings
 * @param {string} [options.now] the clock, parseable by moment
 * @param {string} [options.snapshotPath] where the in-memory snapshot file says it lives
 * @param {string|null} [options.snapshot] initial snapshot file text; null or absent means no file
 * @param {boolean} [options.snapshotWriteFails] every snapshot write rejects, leaving the text as it was
 */
function createEnv(options = {}) {
  const {
    files = {},
    folders = [],
    backups = null,
    desktop = backups !== null,
    cp = null,
    settings = null,
    now = '2026-12-20T10:00:00+03:00',
    snapshotPath = DEFAULT_SNAPSHOT_PATH,
    snapshot = null,
    snapshotWriteFails = false,
  } = options;

  const mm = configureLocale();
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

  const backupsCapability =
    backups === null
      ? null
      : {
          async list() {
            return Object.keys(backups);
          },
          async read(name) {
            const entry = backups[name];
            if (entry === undefined) throw new Error(`missing backup ${name}`);
            return typeof entry === 'string' ? entry : JSON.stringify(entry);
          },
        };

  const env = {
    vault,
    moment: mm,
    backups: () => backupsCapability,
    snapshotFile,
    isDesktop: () => desktop,
    calendarPlus: () => cp,
    settings: () => settings || require('../src/settings.js').createDefaultSettings(),
    now: () => mm(now),
  };

  return {
    env,
    store,
    writes,
    processes,
    createdFolders,
    snapshotWrites,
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

/** Locales with their own digits, one per distinct digit system under test (ADR-0006). */
const NATIVE_DIGIT_LOCALES = ['ar', 'fa', 'hi'];

/**
 * Runs a scenario once under each native-digit locale under test.
 *
 * `build(locale)` constructs the environment first (createEnv resets the shared
 * moment to `en`); only then is the shared moment switched to the locale and the
 * Calendar Plus week convention applied, as Calendar Plus does at runtime. The
 * shared moment always returns to `en`, and each locale gets back the week
 * convention it had before, even when the scenario throws.
 *
 * @param {(locale: string) => any} build
 * @param {(fixture: any, locale: string) => Promise<void>|void} scenario
 * @param {Object} [options]
 * @param {{dow: number, doy: number}} [options.week] the calendar's week convention; defaults to the suite's Sunday-start weeks
 */
async function underEachNativeDigitLocale(build, scenario, { week = SUNDAY_START_WEEK } = {}) {
  for (const locale of NATIVE_DIGIT_LOCALES) {
    const fixture = build(locale);
    const data = moment.localeData(locale);
    const ownWeek = { dow: data.firstDayOfWeek(), doy: data.firstDayOfYear() };
    try {
      moment.locale(locale);
      moment.updateLocale(locale, { week: { ...week } });
      await scenario(fixture, locale);
    } finally {
      moment.updateLocale(locale, { week: ownWeek });
      moment.locale('en');
    }
  }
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

module.exports = {
  DEFAULT_SNAPSHOT_PATH,
  SUNDAY_START_WEEK,
  WEEKLY_FOLDER,
  MONTHLY_FOLDER,
  periodicNotePath,
  configureLocale,
  createEnv,
  NATIVE_DIGIT_LOCALES,
  underEachNativeDigitLocale,
  weeklyOnlyConfig,
  fivePeriodConfig,
  task,
  entityState,
  backup,
};
