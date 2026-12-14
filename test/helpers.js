'use strict';

// Test fixtures for the Super Productive Time engine.
//
// Every test constructs its own environment (vault, backups, Calendar Plus
// options, settings, clock). Nothing is shared between tests.

const moment = require('moment');

const WEEKLY_FOLDER = '99 - Meta/01 - Periodic Notes/Weekly';
const MONTHLY_FOLDER = '99 - Meta/01 - Periodic Notes/Monthly';

function configureLocale() {
  moment.locale('en');
  moment.updateLocale('en', { week: { dow: 0, doy: 6 } });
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
  } = options;

  const mm = configureLocale();
  const store = new Map(Object.entries(files));
  const writes = [];
  const createdFolders = new Set();

  const vault = {
    async read(path) {
      return store.has(path) ? store.get(path) : null;
    },
    async write(path, content) {
      writes.push({ path, content });
      store.set(path, content);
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
    isDesktop: () => desktop,
    calendarPlus: () => cp,
    settings: () => settings || require('../super-productive-time/src/settings.js').createDefaultSettings(),
    now: () => mm(now),
  };

  return {
    env,
    store,
    writes,
    createdFolders,
    readFile: (path) => (store.has(path) ? store.get(path) : null),
    writtenPaths: () => writes.map((w) => w.path),
    writesTo: (path) => writes.filter((w) => w.path === path),
  };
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
  WEEKLY_FOLDER,
  MONTHLY_FOLDER,
  configureLocale,
  createEnv,
  weeklyOnlyConfig,
  fivePeriodConfig,
  task,
  entityState,
  backup,
};
