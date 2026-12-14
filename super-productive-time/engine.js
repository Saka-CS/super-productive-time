'use strict';

/**
 * Super Productive Time — Obsidian-free engine.
 *
 * Everything that needs a judgement lives here. `main.js` is the only file
 * that imports `obsidian`, and it does nothing but translate Obsidian objects
 * into the environment described below and turn returned outcomes into
 * Notices.
 *
 * ===========================================================================
 * Environment contract
 * ===========================================================================
 *
 * `createEngine(env)` receives one object. Tests build the same object by hand.
 * Getters are functions because the values are live: Calendar Plus replaces
 * its options object on every settings write, and the settings tab mutates the
 * plugin settings object in place.
 *
 * @typedef {Object} EngineEnv
 * @property {VaultAdapter} vault
 *   Vault paths are vault-relative, forward slashes, no leading slash.
 *   @property {(path: string) => Promise<string|null>} vault.read
 *     Resolves to the file's text, or null when the file does not exist.
 *   @property {(path: string, data: string) => Promise<void>} vault.write
 *     Replaces the file's content; creates the file when absent.
 *   @property {(path: string) => Promise<boolean>} vault.exists
 *   @property {(path: string) => Promise<void>} vault.createFolder
 *     Idempotent: creating an existing folder is not an error.
 *   @property {(prefix: string) => Promise<string[]>} vault.list
 *     All file paths under `prefix` (recursive). Reserved for backfill and
 *     bulk refresh; ticket 01 does not call it.
 *
 * @property {() => BackupsCapability|null} backups
 *   Live capability for Super Productivity's backups directory. `null` means
 *   "this platform cannot reach the filesystem" (mobile) — the engine then
 *   never builds a snapshot and renders only what is already in the vault.
 *   @typedef {Object} BackupsCapability
 *   @property {() => Promise<string[]>} list   backup filenames, not paths
 *   @property {(name: string) => Promise<string>} read  raw JSON text
 *
 * @property {() => object|null} calendarPlus
 *   Live `app.plugins.plugins['calendar-plus'].options`, or null when the
 *   plugin is absent/disabled. Period objects are
 *   `{ enabled, format, folder, template }` for `daily`, `weekly`, `monthly`,
 *   `quarterly`, `yearly` and `secondDaily`.
 *
 * @property {() => object} settings
 *   The plugin's own settings (see settings.js). Read live on every operation.
 *
 * @property {() => moment.Moment} now
 *   The clock, as the app's moment instance.
 *
 * @property {moment} moment
 *   The app's moment instance (`require('obsidian').moment`). Week start and
 *   week-numbering come from its locale, which Calendar Plus configures; the
 *   engine never invents a second week convention.
 *
 * ===========================================================================
 * Public operations
 * ===========================================================================
 *
 * All operations resolve; none throws. Outcomes are plain objects:
 *
 * @typedef {Object} Outcome
 * @property {'create'|'refresh'} action
 * @property {'written'|'unchanged'|'skipped'|'no-data'|'error'} status
 * @property {string|null} periodicity  daily|weekly|monthly|quarterly|yearly
 * @property {string|null} key          e.g. "2026-W51"
 * @property {boolean} changed          whether the vault file was written
 * @property {{generatedAt: string, sourceBackup: string, ageMs: number}|null} snapshot
 * @property {string|null} reason       machine-readable explanation
 * @property {string|null} notice       user-facing text for a Notice
 *
 * The adapter shows `notice` when it is not null and translates nothing else.
 */

const periods = require('./periods.js');
const settingsModule = require('./settings.js');
const snapshotModule = require('./snapshot.js');
const { decorateNote } = require('./decorate.js');

function createEngine(env) {
  return {
    recognizeNote(path) {
      return periods.recognizeNote(env, path);
    },

    periodStatus() {
      return periods.periodStatus(env);
    },

    buildSnapshot() {
      return snapshotModule.buildSnapshot(env);
    },

    readSnapshot() {
      return snapshotModule.readSnapshot(env);
    },

    onNoteCreated(path) {
      return decorateNote(env, path, 'create');
    },

    refreshNote(path) {
      return decorateNote(env, path, 'refresh');
    },
  };
}

module.exports = {
  createEngine,
  SNAPSHOT_PATH: snapshotModule.SNAPSHOT_PATH,
  createDefaultSettings: settingsModule.createDefaultSettings,
  mergeSettings: settingsModule.mergeSettings,
};
