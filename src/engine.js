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
 * Getters are functions because the values are live: the settings tab mutates
 * the plugin settings object in place, and the engine reads no other plugin.
 *
 * @typedef {Object} EngineEnv
 * @property {VaultAdapter} vault
 *   Vault paths are vault-relative, forward slashes, no leading slash.
 *   @property {(path: string) => Promise<string|null>} vault.read
 *     Resolves to the file's text, or null when the file does not exist.
 *   @property {(path: string, data: string) => Promise<void>} vault.write
 *     Replaces the file's content; creates the file when absent. Used for new
 *     notes, where there is no prior content to race against.
 *   @property {(path: string, transform: (data: string) => string|Promise<string>)
 *     => Promise<string|null>} vault.process
 *     Atomically rewrites an existing file: reads the latest text, applies
 *     `transform`, and writes the returned text. Resolves to the new text, or
 *     null when the file no longer exists. It never creates a file. Used for
 *     every existing-note write, so a concurrent change is re-checked against
 *     the latest bytes instead of overwriting them.
 *   @property {(path: string) => Promise<boolean>} vault.exists
 *   @property {(path: string) => Promise<void>} vault.createFolder
 *     Idempotent: creating an existing folder is not an error.
 *   @property {(prefix: string) => Promise<string[]>} vault.list
 *     All file paths under `prefix` (recursive). Reserved for backfill and
 *     bulk refresh; ticket 01 does not call it.
 *
 * @property {SnapshotFile} snapshotFile
 *   The hours snapshot's own file. The engine reads and writes the snapshot
 *   only through this capability and never through `vault`; the adapter alone
 *   decides where the file lives.
 *   @typedef {Object} SnapshotFile
 *   @property {string} path  where the file lives, as shown to the person
 *   @property {() => Promise<string|null>} read
 *     Resolves to the file's text, or null when the file does not exist.
 *   @property {(text: string) => Promise<void>} write
 *     Writes the whole file, creating any missing parent folder first.
 *
 * @property {() => BackupsCapability|null} backups
 *   Live capability for Super Productivity's backups directory. `null` means
 *   "this platform cannot reach the filesystem" (mobile) — the engine then
 *   never builds a snapshot and renders only from the existing snapshot file.
 *   @typedef {Object} BackupsCapability
 *   @property {() => Promise<string[]>} list   backup filenames, not paths
 *   @property {(name: string) => Promise<string>} read  raw JSON text
 *
 * @property {() => DiscoveryCapability|null} discovery
 *   Live local-profile capability for backup detection, or `null` when the
 *   platform cannot reach the filesystem (mobile). Optional: when absent the
 *   engine keeps using the pre-bound `backups` capability above, which is what
 *   tests and older adapters provide. The engine never reads `process`,
 *   `os.homedir()` or platform globals itself.
 *   @typedef {Object} DiscoveryCapability
 *   @property {'linux'|'darwin'|'win32'|string} platform
 *   @property {string} home  the person's home directory
 *   @property {Record<string, string|undefined>} env  environment-variable map
 *   @property {(directory: string) => Promise<string[]>} listDir
 *     entry names in an absolute directory; rejects when unreadable
 *   @property {(directory: string, name: string) => Promise<string>} [readFile]
 *   @property {(directory: string, name: string) => Promise<{mtimeMs: number}>} [stat]
 *     optional; mtime is only a tie-breaker when filenames cannot order
 *
 * @property {() => boolean} isDesktop
 *   Whether Obsidian runs as a desktop app (`Platform.isDesktopApp`). Shared
 *   rendering asks this before ever touching `backups`, so mobile never calls
 *   into a filesystem capability at all. Optional for older environments: when
 *   absent, `backups()` remains the signal.
 *
 * @property {(id: string) => Promise<string|null>} [readImportSource]
 *   The text of an import source's saved settings, by source id
 *   ('daily-notes'), or null when nothing is saved. Read-only: only the adapter
 *   knows where those files live, and they are never written. Only the import
 *   operations call it. Optional: when absent no source is offered.
 *
 * @property {() => object} settings
 *   The plugin's own settings (see settings.js), including each period's
 *   `{ enabled, folder, format }`. Read live on every operation; only
 *   `readCalendarConfiguration` (calendar.js) turns the period fields into the
 *   operation's calendar configuration.
 *
 * @property {() => string} language
 *   Obsidian's display language (e.g. `en`, `ar`, `zh-TW`). Period keys use its
 *   digits; an unknown language, or no getter at all, means `en`.
 *
 * @property {() => moment.Moment} now
 *   The clock, as the app's moment instance.
 *
 * @property {moment} moment
 *   The app's moment library (the one Obsidian exposes). calendar.js builds a
 *   private locale from the week-start setting and `language()`, and every
 *   period key, span and week goes through that. The shared locale is touched
 *   only when a private locale is first defined: moment's `defineLocale`
 *   switches the shared locale as a side effect, so calendar.js restores it at
 *   once, within that one synchronous call. It is never otherwise read or
 *   changed.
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
 * @property {string|null} period  daily|weekly|monthly|quarterly|yearly
 * @property {string|null} key          e.g. "2026-W51"
 * @property {boolean} changed          whether the vault file was written
 * @property {{generatedAt: string, sourceBackup: string, ageMs: number}|null} snapshot
 * @property {string|null} reason       machine-readable explanation
 * @property {string|null} notice       user-facing text for a Notice
 *
 * The adapter shows `notice` when it is not null and translates nothing else.
 *
 * ---------------------------------------------------------------------------
 * Read operations
 * ---------------------------------------------------------------------------
 *
 * `recognizeNote(path)`  the period a note belongs to, or why it is not one.
 *                        A refusal may carry an internal `diagnostics` object
 *                        with the inferred period and, for a wrong
 *                        title, the expected format. It changes no outcome.
 * `periodStatus()`       every period as {period, usable, reason, reasonText}.
 *                        `reasonText` is the shared catalog cause followed by
 *                        its fix; usable rows have a null reason.
 * `applicableSections(period)`
 *                        the section switches that period's shape can carry,
 *                        in block order. The settings tab offers exactly these.
 * `setupHealth()`        read-only setup health for the settings tab's
 *                        General page (src/setup-health.js): {kind ('ok' |
 *                        'warn' | 'error'), headline, snapshot, backups,
 *                        periods, problems, canRebuild, canDetect}. Each
 *                        problem is {kind, text, action} with an action id
 *                        the view maps to rebuild, detect or navigation;
 *                        rebuild and detect only where a filesystem exists.
 *                        `snapshot` is {path, available, reason, ageMs, built,
 *                        trackedDays, activityDays, kind}: `activityDays`
 *                        counts distinct days with tracked hours, focus
 *                        sessions or tasks done, and falls back to
 *                        `trackedDays` for a snapshot without activity data.
 *                        Reads the settings and the snapshot afresh on every
 *                        call; never builds, detects or writes.
 * `notePreview(period, view, {stillOn})`
 *                        the note preview (src/preview.js): the hours block
 *                        `period`'s note would get in `view` ('example',
 *                        'last' or 'soFar'), with its title, path, the
 *                        sections it shows and where each sits. Never writes.
 * `notePreviews(period, {stillOn})`
 *                        every view of that note at once, keyed by view, from
 *                        one read of the hours snapshot.
 * `sectionSamples(periods)`
 *                        the sample line under each section of the settings
 *                        tab's grid, rendered from the Example.
 * `periodRow(period)`    the line under a period's row on the settings tab's
 *                        Notes page, and whether it warns.
 * `sectionBlocker(period, section)`
 *                        why that grid box cannot be ticked now, as its hint,
 *                        or null when it can.
 * `importSources()`      the import sources offered now, as {id, label}
 *                        (src/import.js): those whose saved settings can be
 *                        read and hold something to import.
 * `importPlan(id)`       reads that source afresh: {title, changes ({label,
 *                        from, to}), notes, message, values}. `message` is set
 *                        when there is nothing to change. Never writes.
 * `applyImport(plan)`    copies what the plan showed into the settings object;
 *                        the caller saves.
 * `discoverBackups()`    scans Super Productivity's known backup locations
 *                        (Flatpak, XDG config, snap, Windows roaming/MSIX,
 *                        macOS Application Support), validating a candidate by
 *                        it holding a readable backup and picking the one
 *                        whose newest readable backup is newest. Ignores a
 *                        manual setting: this is the Detect action. Resolves to
 *                        {ok, directory, candidates, source, reason, reasonText}
 *                        where each candidate is
 *                        {path, source, valid, count, newest, mtimeMs, reason,
 *                         reasonText}, `newest` and `mtimeMs` being those of
 *                        its newest readable backup. Never throws.
 * `backupsStatus()`      the effective backups source: a manually configured
 *                        directory (`source: 'setting'`) wins over detection,
 *                        and an empty setting means auto-detect. Same shape as
 *                        `discoverBackups()`. Setup health uses this to show
 *                        the directory, its source and any failure.
 *
 * Snapshot building honours the same rule: a manual directory is never swapped
 * for a detected one, an empty setting is detected, and a failed detection leaves any existing
 * snapshot untouched so rendering can still complete from it.
 *
 * ---------------------------------------------------------------------------
 * Bulk refresh operations
 * ---------------------------------------------------------------------------
 *
 * `refreshToday()`  refreshes the existing notes among the daily, weekly,
 *                   monthly, quarterly and yearly periods containing "today"
 *                   (the injected clock). A period without a note is not
 *                   reported and nothing is created.
 * `refreshAll()`    refreshes every recognized periodic note under the configured
 *                   period folders. Nothing is created; notes that fail
 *                   recognition are left byte for byte alone.
 *
 * Bulk outcomes extend Outcome with
 *   `refreshed`  notes processed (written or already up to date)
 *   `written`    notes whose bytes changed
 *   `skipped`    notes left alone because their period has no renderable
 *                activity (no tracked hours and no section turned on to show)
 *   `failed`     notes that could not be refreshed
 *   `results`    one `{path,status,reason,changed,failed,notice}` per note
 *
 * Both rebuild the snapshot once on desktop before rendering, never throw, and
 * explain a period that is not set up without writing anything.
 *
 * ---------------------------------------------------------------------------
 * Backfill operations
 * ---------------------------------------------------------------------------
 *
 * `planBackfill()`      read-only plan for the backfill command. On desktop it
 *                        refreshes the snapshot first, like a render; it never
 *                        writes a periodic note or creates a folder. Resolves to
 *                        {rows, totals, summary, snapshot, trackedDays, notice,
 *                         warning}. `warning` is the sentence shown before
 *                         confirming, advising a vault backup. Each row is
 *                        {period, label, usable, reason, reasonText,
 *                         create, modify, skip, notes} and is present only
 *                         when that period has an eligible day: tracked hours, or a positive focus or
 *                         tasks-done count whose section is enabled for that
 *                         period. Notes exist only for keys with an eligible
 *                         day; `trackedDays` still counts tracked-hour days
 *                         only. Periods that are not set up carry zero counts
 *                        and a human-readable reason and cannot be selected.
 *                        `summary` is "Creates N notes, modifies M notes"
 *                        for the default selection (every usable row);
 *                        it equals `selectionSummary(plan, periods)` for
 *                        those periods.
 * `selectionSummary(plan, periods)`
 *                        module-level and pure: the summary line totalled
 *                        over the selected periods only, so the modal can
 *                        follow its toggles live. No rows gives
 *                        "Creates 0 notes, modifies 0 notes".
 * `defaultSelection(plan)`
 *                        module-level and pure: the periods the modal selects
 *                        when it opens (every usable row).
 * `executeBackfill(selection)`
 *                        writes exactly the selected rows. `selection` is an
 *                        array of period names. Creates missing notes holding
 *                        only the hours block (and their parent folders) and
 *                        never reads a template; inserts into existing notes
 *                        without markers, and skips notes that already have a
 *                        complete block. Resolves to
 *                        {created, modified, skipped, failed, periods, errors,
 *                         snapshot, notice}; per-note failures never abort the
 *                         rest and never throw.
 */

const periods = require('./periods.js');
const settingsModule = require('./settings.ts');
const snapshotModule = require('./snapshot.js');
const renderModule = require('./render.js');
const sectionsModule = require('./sections.ts');
const discoverModule = require('./discover.js');
const backfillModule = require('./backfill.js');
const { decorateNote } = require('./decorate.js');
const refreshModule = require('./refresh.js');
const weekendModule = require('./weekend.js');
const { setupHealth } = require('./setup-health.js');
const previewModule = require('./preview.js');
const importModule = require('./import.js');
const { DAY_NAMES } = require('./weekdays.ts');

function createEngine(env) {
  return {
    recognizeNote(path) {
      return periods.recognizeNote(env, path);
    },

    periodStatus() {
      return periods.periodStatus(env);
    },

    applicableSections(period) {
      return renderModule.applicableSections(period);
    },

    rebuildSnapshot() {
      return snapshotModule.rebuildSnapshot(env);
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

    refreshToday() {
      return refreshModule.refreshToday(env);
    },

    refreshAll() {
      return refreshModule.refreshAll(env);
    },

    discoverBackups() {
      return discoverModule.discoverBackups(env);
    },

    backupsStatus() {
      return discoverModule.backupsStatus(env);
    },

    planBackfill() {
      return backfillModule.planBackfill(env);
    },

    executeBackfill(selection) {
      return backfillModule.executeBackfill(env, selection);
    },

    weekendStrip() {
      return weekendModule.weekendStrip(env);
    },

    setupHealth() {
      return setupHealth(env);
    },

    notePreview(period, view, options) {
      return previewModule.notePreview(env, period, view, options);
    },

    notePreviews(period, options) {
      return previewModule.notePreviews(env, period, options);
    },

    sectionSamples(periods) {
      return previewModule.sectionSamples(env, periods);
    },

    periodRow(period) {
      return periods.periodRow(env, period);
    },

    sectionBlocker(period, section) {
      return sectionsModule.sectionBlocker(env.settings(), period, section);
    },

    importSources() {
      return importModule.importSources(env);
    },

    importPlan(id) {
      return importModule.importPlan(env, id);
    },

    applyImport(plan) {
      importModule.applyImport(env, plan);
    },
  };
}

module.exports = {
  createEngine,
  selectionSummary: backfillModule.selectionSummary,
  defaultSelection: backfillModule.defaultSelection,
  PERIODS: settingsModule.PERIODS,
  PERIOD_LABELS: settingsModule.PERIOD_LABELS,
  PERIOD_SHORT_LABELS: settingsModule.PERIOD_SHORT_LABELS,
  PREVIEW_VIEWS: previewModule.PREVIEW_VIEWS,
  periodsOn: settingsModule.periodsOn,
  DEFAULT_FORMATS: settingsModule.DEFAULT_FORMATS,
  APPLICABLE_SECTIONS: sectionsModule.APPLICABLE_SECTIONS,
  SECTION_ADD_ONS: sectionsModule.SECTION_ADD_ONS,
  SECTION_KEYS: sectionsModule.SECTION_KEYS,
  SECTION_LABELS: sectionsModule.SECTION_LABELS,
  createDefaultSettings: settingsModule.createDefaultSettings,
  mergeSettings: settingsModule.mergeSettings,
  toggleWeekendDay: weekendModule.toggleWeekendDay,
  weekStripKey: weekendModule.weekStripKey,
  DAY_NAMES,
};
