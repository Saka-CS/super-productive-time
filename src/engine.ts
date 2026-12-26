/**
 * Super Productive Time — Obsidian-free engine.
 *
 * Everything that needs a judgement lives here. `main.ts` is the only file
 * that loads `obsidian`, and it does nothing but translate Obsidian objects
 * into the environment `createEngine(env)` receives (`EngineEnv` in env.ts)
 * and turn returned outcomes into Notices.
 *
 * ===========================================================================
 * Public operations
 * ===========================================================================
 *
 * All operations resolve; none throws. Outcomes are plain objects, typed in
 * the module that owns each: `NoteOutcome` (decorate.ts), `RefreshOutcome`
 * (refresh.ts), `BackfillPlan` and `BackfillResult` (backfill.ts).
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
 * `periodStatus()`       every period's status. `reasonText` is the shared
 *                        catalog cause followed by its fix; usable rows have a
 *                        null reason.
 * `applicableSections(period)`
 *                        the section switches that period's shape can carry,
 *                        in block order. The settings tab offers exactly these.
 * `setupHealth()`        read-only setup health for the settings tab's
 *                        General page (src/setup-health.ts). A problem's
 *                        action id is what the view maps to rebuild, detect
 *                        or navigation; rebuild and detect only where a
 *                        filesystem exists. The snapshot's `activityDays`
 *                        counts distinct days with tracked hours, focus
 *                        sessions or tasks done, and falls back to
 *                        `trackedDays` for a snapshot without activity data.
 *                        Reads the settings and the snapshot afresh on every
 *                        call; never builds, detects or writes.
 * `notePreview(period, view, {stillOn})`
 *                        the note preview (src/preview.ts): the hours block
 *                        `period`'s note would get in `view` ('example',
 *                        'last' or 'soFar'), with its title, path, the
 *                        sections it shows and where each sits, or why the
 *                        note gets no block (`nothing`). Never writes.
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
 *                        (src/import.ts): those whose saved settings can be
 *                        read and hold something to import.
 * `importPlan(id)`       reads that source afresh. `message` is set when
 *                        there is nothing to change. Never writes.
 * `applyImport(plan)`    copies what the plan showed into the settings object;
 *                        the caller saves.
 * `discoverBackups()`    scans Super Productivity's known backup locations
 *                        (Flatpak, XDG config, snap, Windows roaming/MSIX,
 *                        macOS Application Support), validating a candidate by
 *                        it holding a readable backup and picking the one
 *                        whose newest readable backup is newest. Ignores a
 *                        manual setting: this is the Detect action. Never
 *                        throws.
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
 * Both rebuild the snapshot once on desktop before rendering, never throw, and
 * explain a period that is not set up without writing anything. With no
 * snapshot they touch no note and give the cause once (`status: 'no-data'`).
 *
 * ---------------------------------------------------------------------------
 * Backfill operations
 * ---------------------------------------------------------------------------
 *
 * `planBackfill()`       read-only plan for the backfill command. On desktop it
 *                        counts from a snapshot built in memory; it never
 *                        writes the snapshot or a note, or creates a folder. A row is
 *                        present, and a note planned, only for periods with
 *                        renderable activity (glossary);
 *                        `trackedDays` still counts tracked-hour days only.
 *                        Periods that are not set up carry zero counts and a
 *                        human-readable reason and cannot be selected.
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
 *                        complete block. Per-note failures never abort
 *                        the rest and never throw.
 */

import * as periods from './periods.ts';
import type { PeriodRow, PeriodStatus, Recognition } from './periods.ts';
import type { Period } from './settings.ts';
import * as snapshotModule from './snapshot.ts';
import type { SnapshotBuild, SnapshotRead } from './snapshot.ts';
import * as renderModule from './render.ts';
import * as sectionsModule from './sections.ts';
import type { SectionKey } from './sections.ts';
import * as discoverModule from './discover.ts';
import type { BackupsStatus } from './discover.ts';
import * as backfillModule from './backfill.ts';
import type { BackfillPlan, BackfillResult } from './backfill.ts';
import { decorateNote } from './decorate.ts';
import type { NoteOutcome } from './decorate.ts';
import * as refreshModule from './refresh.ts';
import type { RefreshOutcome } from './refresh.ts';
import * as weekendModule from './weekend.ts';
import type { WeekStrip } from './weekend.ts';
import { setupHealth } from './setup-health.ts';
import type { SetupHealth } from './setup-health.ts';
import * as previewModule from './preview.ts';
import type { NotePreview, PreviewOptions, PreviewView, SectionSample } from './preview.ts';
import * as importModule from './import.ts';
import type { ImportPlan, ImportSourceEntry } from './import.ts';
import { openOperation } from './operation.ts';
import type { EngineEnv } from './env.ts';

/** The operations above, bound to one environment. */
export type Engine = ReturnType<typeof createEngine>;

export function createEngine(env: EngineEnv) {
  return {
    recognizeNote(path: string): Recognition {
      return openOperation(env, 'read-file').recognize(path);
    },

    periodStatus(): PeriodStatus[] {
      return periods.periodStatus(openOperation(env, 'read-file').calendar);
    },

    applicableSections(period: Period): SectionKey[] {
      return renderModule.applicableSections(period);
    },

    rebuildSnapshot(): Promise<SnapshotBuild> {
      return snapshotModule.rebuildSnapshot(env);
    },

    readSnapshot(): Promise<SnapshotRead> {
      return snapshotModule.readSnapshot(env);
    },

    async onNoteCreated(path: string): Promise<NoteOutcome> {
      return decorateNote(openOperation(env, 'build-and-save'), path, 'create');
    },

    async refreshNote(path: string): Promise<NoteOutcome> {
      return decorateNote(openOperation(env, 'build-and-save'), path, 'refresh');
    },

    async refreshToday(): Promise<RefreshOutcome> {
      return refreshModule.refreshToday(openOperation(env, 'build-and-save'));
    },

    async refreshAll(): Promise<RefreshOutcome> {
      return refreshModule.refreshAll(openOperation(env, 'build-and-save'));
    },

    discoverBackups(): Promise<BackupsStatus> {
      return discoverModule.discoverBackups(env);
    },

    backupsStatus(): Promise<BackupsStatus> {
      return discoverModule.backupsStatus(env);
    },

    planBackfill(): Promise<BackfillPlan> {
      return backfillModule.planBackfill(env);
    },

    executeBackfill(selection: readonly Period[]): Promise<BackfillResult> {
      return backfillModule.executeBackfill(env, selection);
    },

    weekendStrip(): WeekStrip {
      return weekendModule.weekendStrip(openOperation(env, 'read-file'));
    },

    async setupHealth(): Promise<SetupHealth> {
      return setupHealth(env, openOperation(env, 'read-file'));
    },

    async notePreview(period: Period, view: PreviewView, options?: PreviewOptions): Promise<NotePreview> {
      return previewModule.notePreview(openOperation(env, 'read-file'), period, view, options);
    },

    async notePreviews(period: Period, options?: PreviewOptions): Promise<Record<PreviewView, NotePreview>> {
      return previewModule.notePreviews(openOperation(env, 'read-file'), period, options);
    },

    sectionSamples(periods?: readonly Period[]): Partial<Record<SectionKey, SectionSample>> {
      return previewModule.sectionSamples(openOperation(env, 'read-file'), periods);
    },

    periodRow(period: Period): PeriodRow {
      return periods.periodRow(openOperation(env, 'read-file'), period);
    },

    sectionBlocker(period: Period, section: SectionKey): string | null {
      return sectionsModule.sectionBlocker(env.settings(), period, section);
    },

    importSources(): Promise<ImportSourceEntry[]> {
      return importModule.importSources(env);
    },

    importPlan(id: string): Promise<ImportPlan> {
      return importModule.importPlan(env, id);
    },

    applyImport(plan: ImportPlan): void {
      importModule.applyImport(env, plan);
    },
  };
}

export { selectionSummary, defaultSelection } from './backfill.ts';
export {
  PERIODS,
  PERIOD_LABELS,
  PERIOD_SHORT_LABELS,
  periodsOn,
  DEFAULT_FORMATS,
  createDefaultSettings,
  mergeSettings,
} from './settings.ts';
export { PREVIEW_VIEWS } from './preview.ts';
export { APPLICABLE_SECTIONS, SECTION_ADD_ONS, SECTION_KEYS, SECTION_LABELS } from './sections.ts';
export { toggleWeekendDay, weekStripKey } from './weekend.ts';
export { DAY_NAMES } from './weekdays.ts';
