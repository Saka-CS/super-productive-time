// The Obsidian adapter.
//
// This file is the only place that loads `obsidian`; the view
// modules import its types alone. It translates Obsidian
// objects into the environment the engine expects and turns engine outcomes
// into Notices. It makes no decisions of its own: period recognition,
// aggregation, rendering and failure handling all live in the engine.

import {
  Plugin,
  Notice,
  PluginSettingTab,
  Setting,
  SettingGroup,
  setIcon,
  MarkdownRenderer,
  Modal,
  Platform,
  TFile,
  TFolder,
  normalizePath,
  moment,
  getLanguage,
  AbstractInputSuggest,
  prepareFuzzySearch,
  sortSearchResults,
  renderResults,
} from 'obsidian';
import type { App, SearchResult, TAbstractFile, TextComponent } from 'obsidian';

import {
  createEngine,
  mergeSettings,
  selectionSummary,
  defaultSelection,
  toggleWeekendDay,
  periodsOn,
  DAY_NAMES,
} from './engine.ts';
import type { Engine } from './engine.ts';
import {
  TRY_AGAIN,
  logFailure,
  detectionFailureText,
  snapshotBuildFailureText,
  withFullStop,
  noRenderableActivityToBackfillText,
} from './diagnosis.ts';
import { desktopOnly } from './platform.ts';
import { WeekStripView } from './week-strip-view.ts';
import { drawSetupHealth, drawHealthBadge } from './setup-health-view.ts';
import type { HealthRequest } from './setup-health-view.ts';
import { drawNotesPage } from './notes-page-view.ts';
import type { NotesPage } from './notes-page-view.ts';
import { NotePreviewView, createPreviewState } from './note-preview-view.ts';
import type { PreviewState } from './note-preview-view.ts';
import {
  FIRST_PAGE,
  drawSettingsFrame,
  card,
  rememberFocus,
  restoreFocus,
  focusSettingsField,
} from './settings-frame-view.ts';
import type { SettingsField, SettingsPage } from './settings-frame-view.ts';
import type { BackfillPlan, BackfillRow } from './backfill.ts';
import type { BackupsStatus } from './discover.ts';
import type { DiscoveryCapability, EngineEnv, SnapshotFile } from './env.ts';
import type { ImportPlan, ImportSourceEntry } from './import.ts';
import type { Insertion, Period, PluginSettings } from './settings.ts';
import type { SetupHealth } from './setup-health.ts';
import type { SnapshotBuild } from './snapshot.ts';

const REFRESH_COMMAND_ID = 'refresh-this-note';
const REFRESH_TODAY_COMMAND_ID = 'refresh-today';
const REFRESH_ALL_COMMAND_ID = 'refresh-all';
// Obsidian itself prefixes every command id with the plugin id, so the raw id
// stays short and the four commands stay consistent.
const BACKFILL_COMMAND_ID = 'backfill';

// The hours snapshot's file name inside the running plugin's own folder
// (ADR-0007). Only this adapter resolves the path; the engine reaches the file
// through the environment's `snapshotFile`.
const SNAPSHOT_FILE_NAME = 'snapshot.json';

const MAX_FOLDER_SUGGESTIONS = 100;

interface FolderMatch {
  folder: TFolder;
  match: SearchResult;
}

/**
 * The folder list under a period's folder box, behaving as the one in
 * Obsidian's own settings does (its class is not public, the parts are): every
 * folder but the vault root on focus, then fuzzy matches on the whole path, best
 * first. Picking one types it into the box. As in Obsidian, only the first 100
 * matches in the vault's own order are kept, and those are what get sorted.
 */
class FolderSuggest extends AbstractInputSuggest<FolderMatch> {
  /** The box itself. Obsidian sets it, but its published types leave it out. */
  declare textInputEl: HTMLInputElement;

  getSuggestions(query: string): FolderMatch[] {
    const search = prepareFuzzySearch(query);
    const results: FolderMatch[] = [];
    // The root is left out: an empty folder never means the whole vault.
    for (const folder of this.app.vault.getAllFolders(false)) {
      if (results.length >= MAX_FOLDER_SUGGESTIONS) break;
      const match = search(folder.path);
      if (match) results.push({ folder, match });
    }
    sortSearchResults(results);
    return results;
  }

  renderSuggestion({ folder, match }: FolderMatch, el: HTMLElement): void {
    renderResults(el, folder.path, match);
  }

  selectSuggestion({ folder }: FolderMatch): void {
    this.setValue(folder.path);
    // The box saves on `input`, which also reopens the list: close it after.
    this.textInputEl.trigger('input');
    this.close();
  }
}

export default class SuperProductiveTimePlugin extends Plugin {
  // Both are set first thing in `onload`.
  settings!: PluginSettings;
  engine!: Engine;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.engine = createEngine(this.createEnvironment());

    this.addSettingTab(new SuperProductiveTimeSettingTab(this.app, this));

    this.addCommand({
      id: REFRESH_COMMAND_ID,
      name: 'Refresh tracked hours (this note)',
      callback: () => this.refreshActiveNote(),
    });

    this.addCommand({
      id: REFRESH_TODAY_COMMAND_ID,
      name: 'Refresh tracked hours (all periods for today)',
      callback: () => this.refreshPeriods('refreshToday'),
    });

    this.addCommand({
      id: REFRESH_ALL_COMMAND_ID,
      name: 'Refresh all periodic notes',
      callback: () => this.refreshPeriods('refreshAll'),
    });

    this.addCommand({
      id: BACKFILL_COMMAND_ID,
      name: 'Backfill tracked hours',
      callback: () => this.openBackfill(),
    });

    // Register inside onLayoutReady so the vault's startup scan does not look
    // like a stream of newly created notes: installing the plugin must not
    // decorate existing files.
    this.app.workspace.onLayoutReady(async () => {
      this.registerEvent(
        this.app.vault.on('create', (file) => this.handleCreate(file)),
      );
      // The snapshot is derived, not a note: refreshing it at load makes the
      // numbers current without creating or touching a single note.
      await this.rebuildSnapshotOnLoad();
    });
  }

  onunload(): void {}

  /**
   * Rebuilds the snapshot now. Desktop only: mobile has no filesystem and
   * renders whatever the vault holds. The acceptance run awaits this method,
   * which is also how the load-time rebuild is exercised.
   */
  async rebuildSnapshot(): Promise<SnapshotBuild | null> {
    if (!Platform.isDesktopApp) return null;
    try {
      return await this.engine.rebuildSnapshot();
    } catch (error) {
      logFailure('rebuilding the hours snapshot', error);
      return null;
    }
  }

  /**
   * The load-time rebuild. Having no backups is normal and stays quiet; only
   * a failure the person can act on is reported, and setup health always
   * reflects whatever happened.
   */
  async rebuildSnapshotOnLoad(): Promise<void> {
    const result = await this.rebuildSnapshot();
    if (!result || result.ok) return;

    const text = snapshotBuildFailureText(result.reason);
    if (text) new Notice(`Super Productive Time: ${text}`);
  }

  async loadSettings(): Promise<void> {
    this.settings = mergeSettings(await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async refreshActiveNote(): Promise<void> {
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== 'md') {
      new Notice('Super Productive Time: open a note to refresh its hours block.');
      return;
    }

    try {
      const outcome = await this.engine.refreshNote(file.path);
      if (outcome.notice) new Notice(outcome.notice);
    } catch (error) {
      logFailure('refreshing the hours block', error);
      new Notice(`Super Productive Time: the hours block could not be refreshed. ${TRY_AGAIN}`);
    }
  }

  /** Runs a bulk engine operation and shows the one Notice it returns. */
  async refreshPeriods(operation: 'refreshToday' | 'refreshAll'): Promise<void> {
    try {
      const outcome = await this.engine[operation]();
      if (outcome.notice) new Notice(outcome.notice);
    } catch (error) {
      logFailure('refreshing the periodic notes', error);
      new Notice(`Super Productive Time: the periodic notes could not be refreshed. ${TRY_AGAIN}`);
    }
  }

  async openBackfill(): Promise<void> {
    let plan: BackfillPlan;
    try {
      plan = await this.engine.planBackfill();
    } catch (error) {
      logFailure('preparing the backfill plan', error);
      new Notice(`Super Productive Time: the backfill plan could not be prepared. ${TRY_AGAIN}`);
      return;
    }

    if (!plan || !plan.rows || plan.rows.length === 0) {
      new Notice(
        (plan && plan.notice) ||
          `Super Productive Time: ${noRenderableActivityToBackfillText()}`,
      );
      return;
    }

    new BackfillModal(this.app, plan, (selection) => this.runBackfill(selection)).open();
  }

  async runBackfill(selection: Period[]): Promise<void> {
    try {
      const result = await this.engine.executeBackfill(selection);
      if (result.notice) new Notice(result.notice);
    } catch (error) {
      logFailure('running the backfill', error);
      new Notice(`Super Productive Time: the backfill could not be completed. ${TRY_AGAIN}`);
    }
  }

  async handleCreate(file: TAbstractFile): Promise<void> {
    if (!(file instanceof TFile) || file.extension !== 'md') return;

    try {
      const outcome = await this.engine.onNoteCreated(file.path);
      if (outcome.notice) new Notice(outcome.notice);
    } catch (error) {
      logFailure('decorating a new note', error);
      new Notice(
        'Super Productive Time: the new note could not be decorated. Run ' +
          '"Refresh tracked hours (this note)" to try again.',
      );
    }
  }

  /**
   * The local profile discovery needs, or null off desktop. The engine owns
   * the candidate list and every decision; this only exposes the machine's
   * platform, home directory, environment and directory listing.
   *
   * The Windows and macOS candidate locations are implemented in the engine
   * from Super Productivity's source but are untested here: this machine runs
   * Linux, so only the Flatpak/XDG/snap paths have been exercised.
   */
  discoveryCapability(): DiscoveryCapability | null {
    return desktopOnly({
      isDesktop: Platform.isDesktopApp,
      create: () => {
        // eslint-disable-next-line no-undef
        const fs: typeof import('fs') = window.require('fs');
        // eslint-disable-next-line no-undef
        const path: typeof import('path') = window.require('path');
        // eslint-disable-next-line no-undef
        const os: typeof import('os') = window.require('os');
        // eslint-disable-next-line no-undef
        const processModule: typeof import('process') = window.require('process');

        return {
          platform: os.platform(),
          home: os.homedir(),
          env: processModule.env || {},
          async listDir(directory) {
            return fs.readdirSync(directory);
          },
          async readFile(directory, name) {
            return fs.readFileSync(path.join(directory, name), 'utf8');
          },
          async stat(directory, name) {
            const stats = fs.statSync(path.join(directory, name));
            return { mtimeMs: stats.mtimeMs };
          },
        };
      },
    });
  }

  /**
   * The hours snapshot's own file, in the folder this plugin was loaded from
   * (`manifest.dir`), so it follows each device's config folder rather than a
   * pinned `.obsidian`. The Vault API does not index the config folder, so the
   * file goes through the vault adapter.
   *
   * Adapter-internal: only `createEnvironment` calls this, to supply the
   * environment's `snapshotFile` capability.
   */
  createSnapshotFile(): SnapshotFile {
    const adapter = this.app.vault.adapter;
    // Optional in Obsidian's types, but set on every plugin it loads.
    const folder = normalizePath(this.manifest.dir!);
    const filePath = normalizePath(`${folder}/${SNAPSHOT_FILE_NAME}`);
    return {
      path: filePath,
      async read() {
        if (!(await adapter.exists(filePath))) return null;
        return adapter.read(filePath);
      },
      async write(text) {
        if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
        await adapter.write(filePath, text);
      },
    };
  }

  /**
   * The saved settings of an import source (#48), as text. This is the only
   * place that knows where those files live: in the vault's config folder,
   * which the Vault API does not index. It reads saved files, never another
   * plugin's live object, and never writes them.
   *
   * Adapter-internal: only `createEnvironment` calls this, to supply the
   * environment's `readImportSource` capability.
   */
  createImportSourceReader(): (id: string) => Promise<string | null> {
    const { adapter, configDir } = this.app.vault;
    const files: Record<string, string> = {
      'calendar-plus': 'plugins/calendar-plus/data.json',
      'periodic-notes': 'plugins/periodic-notes/data.json',
      'daily-notes': 'daily-notes.json',
      calendar: 'plugins/calendar/data.json',
    };
    return async (id) => {
      if (!Object.prototype.hasOwnProperty.call(files, id)) return null;
      const filePath = normalizePath(`${configDir}/${files[id]!}`);
      if (!(await adapter.exists(filePath))) return null;
      return adapter.read(filePath);
    };
  }

  createEnvironment(): EngineEnv {
    const vault = this.app.vault;

    const exists = async (path: string) =>
      Boolean(vault.getAbstractFileByPath(normalizePath(path)));

    const ensureFolder = async (folderPath: string): Promise<void> => {
      const normalized = normalizePath(folderPath);
      if (!normalized) return;
      if (vault.getAbstractFileByPath(normalized) instanceof TFolder) return;

      const parent = normalized.split('/').slice(0, -1).join('/');
      if (parent) await ensureFolder(parent);

      if (!(vault.getAbstractFileByPath(normalized) instanceof TFolder)) {
        await vault.createFolder(normalized);
      }
    };

    return {
      vault: {
        async read(path) {
          const file = vault.getAbstractFileByPath(normalizePath(path));
          if (!(file instanceof TFile)) return null;
          return vault.read(file);
        },

        async write(path, data) {
          const normalized = normalizePath(path);
          const existing = vault.getAbstractFileByPath(normalized);
          if (existing instanceof TFile) {
            await vault.modify(existing, data);
            return;
          }
          const parent = normalized.split('/').slice(0, -1).join('/');
          if (parent) await ensureFolder(parent);
          await vault.create(normalized, data);
        },

        // Translation only: normalise the path, require an existing note, and
        // let Obsidian run the read-transform-write atomically. A note that
        // vanished resolves to null; this never creates a file.
        async process(path, transform) {
          const file = vault.getAbstractFileByPath(normalizePath(path));
          if (!(file instanceof TFile)) return null;
          return vault.process(file, transform);
        },

        async exists(path) {
          return exists(path);
        },

        async createFolder(path) {
          await ensureFolder(path);
        },

        async list(prefix) {
          const normalized = normalizePath(prefix || '');
          return vault
            .getMarkdownFiles()
            .map((file) => file.path)
            .filter((path) =>
              normalized ? path.startsWith(`${normalized}/`) : true,
            );
        },
      },

      snapshotFile: this.createSnapshotFile(),

      readImportSource: this.createImportSourceReader(),

      discovery: () => this.discoveryCapability(),
      isDesktop: () => Platform.isDesktopApp,
      settings: () => this.settings,
      language: displayLanguage,
      now: () => moment(),
      moment,
    };
  }
}

export class SuperProductiveTimeSettingTab extends PluginSettingTab {
  plugin: SuperProductiveTimePlugin;
  page: SettingsPage;
  previewState: PreviewState;
  healthEl: HTMLElement | null;
  healthBadge: HTMLElement | null;
  healthRequest: number;
  pendingFocus: { period: Period; field: SettingsField } | null;
  backupsDirText: TextComponent | null;
  weekStrip: WeekStripView | null;
  importSources: ImportSourceEntry[];
  importRequest: number;
  notesPage: NotesPage | null;
  visit: number;
  importOpening: number | null;

  constructor(app: App, plugin: SuperProductiveTimePlugin) {
    super(app, plugin);
    this.plugin = plugin;
    // The page shown lives only here, never in the settings: Settings always
    // opens on General, and a redraw while it stays open keeps the page.
    this.page = FIRST_PAGE;
    // Likewise the note preview's picks: Example again each time Settings opens.
    this.previewState = createPreviewState();
    this.healthEl = null;
    this.healthBadge = null;
    this.healthRequest = 0;
    // The Notes control a setup health action asked for, focused after the redraw.
    this.pendingFocus = null;
    this.backupsDirText = null;
    this.weekStrip = null;
    // The import sources last listed, drawn at once and then listed again.
    this.importSources = [];
    this.importRequest = 0;
    // The Notes page as drawn, while it shows.
    this.notesPage = null;
    // Counts each leaving of a page or of Settings, so a late answer for an
    // import dialog is dropped; `importOpening` is the visit one is being read in.
    this.visit = 0;
    this.importOpening = null;
  }

  display({ focusTab = false }: { focusTab?: boolean } = {}): void {
    const { containerEl } = this;
    const focus = rememberFocus(containerEl);
    const scrollTop = containerEl.scrollTop;
    containerEl.empty();
    this.healthEl = null;
    this.backupsDirText = null;
    this.weekStrip = null;
    this.notesPage = null;

    const frame = drawSettingsFrame(containerEl, {
      page: this.page,
      pick: (page, options) => this.showPage(page, options),
      setIcon,
    });
    this.healthBadge = frame.badge;
    if (this.page === 'notes') this.renderNotes(frame.body);
    else if (this.page === 'display') this.renderDisplay(frame.body);
    else this.renderGeneral(frame.body);

    containerEl.scrollTop = scrollTop;
    const pending = this.pendingFocus;
    this.pendingFocus = null;
    if (focusTab) frame.tabs[this.page].focus();
    else if (!(pending && focusSettingsField(containerEl, pending))) restoreFocus(containerEl, focus);

    this.refreshSetupHealth();
    if (this.page === 'notes') this.refreshImportSources();
  }

  /** Obsidian calls this when Settings closes or another tab is picked. */
  hide(): void {
    super.hide();
    this.page = FIRST_PAGE;
    this.previewState = createPreviewState();
    this.healthEl = null;
    this.healthBadge = null;
    this.weekStrip = null;
    this.notesPage = null;
    this.importRequest += 1;
    this.visit += 1;
  }

  /** Shows `page` from its top; `focusTab` puts focus on its tab (keyboard). */
  showPage(page: SettingsPage, { focusTab = false }: { focusTab?: boolean } = {}): void {
    const changed = page !== this.page;
    this.page = page;
    if (changed) {
      this.containerEl.scrollTop = 0;
      this.visit += 1;
    }
    this.display({ focusTab });
  }

  /**
   * Applies `mutate` at once, saves, then refreshes setup health so it never
   * shows stale facts. Every settings change, including each keystroke in a
   * Notes page folder or format box, goes through here.
   */
  async persist(mutate: () => void): Promise<void> {
    mutate();
    try {
      await this.plugin.saveSettings();
    } catch (error) {
      logFailure('saving the settings', error);
      new Notice('Super Productive Time: the settings could not be saved.');
    }
    await this.refreshSetupHealth();
  }

  /**
   * Lists the import sources again and, when the list has changed, redraws
   * the Notes page's import row alone, so the rest of the page keeps its caret,
   * folder list and scroll position. An older answer that arrives late is
   * ignored.
   */
  async refreshImportSources(): Promise<void> {
    const request = (this.importRequest += 1);
    const sources = await this.plugin.engine.importSources();
    if (request !== this.importRequest) return;
    const ids = (list: ImportSourceEntry[]) => list.map((source) => source.id).join();
    if (ids(sources) === ids(this.importSources)) return;
    this.importSources = sources;
    if (this.notesPage) this.notesPage.showImportSources(sources);
  }

  /**
   * Reads the source afresh and shows what importing it would change. One read
   * at a time, and no dialog once its page has been left.
   */
  async openImport(id: string): Promise<void> {
    const { engine } = this.plugin;
    const { visit } = this;
    if (this.importOpening === visit) return;
    this.importOpening = visit;
    try {
      const plan = await engine.importPlan(id);
      if (visit !== this.visit) return;
      new ImportModal(this.app, plan, async () => {
        await this.persist(() => engine.applyImport(plan));
        this.display();
      }).open();
      // The source holds nothing now: its button goes.
      if (!plan.values) await this.refreshImportSources();
    } finally {
      if (this.importOpening === visit) this.importOpening = null;
    }
  }

  /** General: setup health, then the Backups and Weeks cards. */
  renderGeneral(body: HTMLElement): void {
    this.healthEl = body.createDiv({ cls: 'spt-health-host' });
    this.renderBackups(body);
    this.renderWeeks(body);
  }

  renderBackups(body: HTMLElement): void {
    card(SettingGroup, body, 'Backups').add((setting) => {
      setting
        .setName('Backups directory')
        .setDesc(
          'Super Productivity backup folder. Leave empty to detect it automatically on desktop.',
        )
        .addText((text) => {
          this.backupsDirText = text;
          text
            .setPlaceholder('/path/to/backups')
            // As saved, unchecked: the text box shows any value as text.
            .setValue(this.plugin.settings.backupsDir as string)
            .onChange((value) =>
              this.persist(() => {
                this.plugin.settings.backupsDir = value.trim();
              }),
            );
        });

      if (Platform.isDesktopApp) {
        setting.addButton((button) =>
          button.setButtonText('Detect').onClick(() => this.detectBackups()),
        );
      }
    });
  }

  /** Runs discovery, fills the field on success, and explains a failure. */
  async detectBackups(): Promise<void> {
    if (!Platform.isDesktopApp) {
      new Notice('Super Productive Time: backup detection is only available on desktop.');
      return;
    }

    let result: BackupsStatus | null = null;
    try {
      result = await this.plugin.engine.discoverBackups();
    } catch {
      result = null;
    }

    if (result && result.ok) {
      await this.persist(() => {
        this.plugin.settings.backupsDir = result.directory;
      });
      if (this.backupsDirText) this.backupsDirText.setValue(result.directory);
      new Notice(`Super Productive Time: found Super Productivity backups in ${result.directory}.`);
      return;
    }

    await this.refreshSetupHealth();
    new Notice(`Super Productive Time: ${detectionFailureText(result)}`);
  }

  /** Setup health's Rebuild: builds the hours snapshot now and says how it went. */
  async rebuildFromSettings(): Promise<void> {
    const result = await this.plugin.rebuildSnapshot();
    await this.refreshSetupHealth();
    if (result && result.ok) {
      new Notice('Super Productive Time: rebuilt the hours snapshot.');
      return;
    }
    const text = result && snapshotBuildFailureText(result.reason);
    new Notice(
      `Super Productive Time: ${
        text || `the hours snapshot could not be rebuilt. ${TRY_AGAIN}`
      }`,
    );
  }

  /** Does what a setup health action says: rebuild, detect, or go to a Notes control. */
  runHealthAction(action: HealthRequest): Promise<void> | undefined {
    if (action.id === 'rebuild') return this.rebuildFromSettings();
    if (action.id === 'detect') return this.detectBackups();
    const field = ({ 'set-folder': 'folder', 'set-format': 'format', 'turn-on': 'enabled' } as const)[
      action.id
    ];
    if (!field) return undefined;
    this.pendingFocus = { period: action.period || 'daily', field };
    this.showPage('notes');
    return undefined;
  }

  /**
   * The one way setup health is brought up to date: the General card (when
   * General shows) and the General tab's problem count. Call it after any
   * setting that could change setup health; an older answer that arrives late
   * is ignored.
   */
  async refreshSetupHealth(): Promise<void> {
    if (!this.healthEl && !this.healthBadge) return;
    const request = (this.healthRequest += 1);

    let health: SetupHealth | null = null;
    try {
      health = await this.plugin.engine.setupHealth();
    } catch (error) {
      logFailure('reading setup health', error);
      health = null;
    }
    if (request !== this.healthRequest) return;

    if (this.healthBadge) drawHealthBadge(this.healthBadge, health);
    if (!this.healthEl) return;
    if (!health) {
      this.healthEl.empty();
      this.healthEl.createEl('p', {
        cls: 'spt-health-unavailable',
        text: 'Setup health is unavailable.',
      });
      return;
    }
    drawSetupHealth(this.healthEl, health, {
      run: (action) => this.runHealthAction(action),
      setIcon,
    });
  }

  /** Display: the Hours block card (heading, level, insertion point) and the Numbers card (decimals, share column, zero rows). */
  renderDisplay(body: HTMLElement): void {
    const settings = this.plugin.settings;

    card(SettingGroup, body, 'Hours block')
      .add((setting) =>
        setting
          .setName('Heading text')
          .setDesc('The heading above the hours block. Leave empty to omit it.')
          .addText((text) =>
            text
              .setPlaceholder('Tracked hours')
              // As saved, unchecked: the text box shows any value as text.
              .setValue(settings.heading as string)
              .onChange((value) =>
                this.persist(() => {
                  settings.heading = value;
                }),
              ),
          ),
      )
      .add((setting) =>
        setting.setName('Heading level').addDropdown((dropdown) => {
          for (let level = 1; level <= 6; level += 1) {
            dropdown.addOption(String(level), `Heading ${level}`);
          }
          dropdown.setValue(String(settings.headingLevel)).onChange((value) =>
            this.persist(() => {
              settings.headingLevel = Number(value);
            }),
          );
        }),
      )
      .add((setting) =>
        setting
          .setName('Insertion point')
          .setDesc('Where a new block is placed in the note.')
          .addDropdown((dropdown) =>
            dropdown
              .addOption('after-frontmatter', 'After frontmatter')
              .addOption('end', 'End of note')
              .setValue(settings.insertion)
              .onChange((value) =>
                this.persist(() => {
                  settings.insertion = value as Insertion;
                }),
              ),
          ),
      );

    card(SettingGroup, body, 'Numbers')
      .add((setting) =>
        setting
          .setName('Decimal places')
          .setDesc('How many decimals hours are shown with.')
          .addDropdown((dropdown) => {
            for (const decimals of [0, 1, 2]) {
              dropdown.addOption(String(decimals), String(decimals));
            }
            dropdown.setValue(String(settings.decimals)).onChange((value) =>
              this.persist(() => {
                settings.decimals = Number(value);
              }),
            );
          }),
      )
      .add((setting) =>
        setting
          .setName('Show share column')
          .setDesc('Show each project as a percentage of the period total.')
          .addToggle((toggle) =>
            toggle.setValue(settings.showShare !== false).onChange((value) =>
              this.persist(() => {
                settings.showShare = value;
              }),
            ),
          ),
      )
      .add((setting) =>
        setting
          .setName('Show zero-value rows')
          .setDesc('Include weeks and months that have no tracked hours.')
          .addToggle((toggle) =>
            toggle.setValue(settings.showZeroRows === true).onChange((value) =>
              this.persist(() => {
                settings.showZeroRows = value;
              }),
            ),
          ),
      );
  }

  /**
   * Notes: the period rows and the sections grid (#70), then the note preview
   * (#71), which shows each grid change (#72). Text boxes never redraw it.
   */
  renderNotes(body: HTMLElement): void {
    let preview: NotePreviewView | null = null;
    const grid = drawNotesPage(body, {
      SettingGroup,
      engine: this.plugin.engine,
      settings: this.plugin.settings,
      persist: (mutate) => this.persist(mutate),
      redraw: () => this.display(),
      suggestFolders: (inputEl) => new FolderSuggest(this.app, inputEl),
      importSources: this.importSources,
      openImport: (id) => this.openImport(id),
      onSectionChange: (period, section, on) => preview && preview.changed(period, section, on),
      onSectionHover: (section) => preview && preview.light(section),
    });
    this.notesPage = grid;
    // No card while every period is off: there is no note to preview.
    if (periodsOn(this.plugin.settings).length === 0) return;
    preview = new NotePreviewView(body, {
      SettingGroup,
      engine: this.plugin.engine,
      settings: this.plugin.settings,
      state: this.previewState,
      renderMarkdown: (markdown, el) => MarkdownRenderer.render(this.app, markdown, el, '', this.plugin),
      setIcon,
      onShow: (period) => grid.showColumn(period),
    });
    preview.draw();
  }

  /** The Weeks card: first day of the week, then the weekend's week strip (#49). */
  renderWeeks(body: HTMLElement): void {
    const settings = this.plugin.settings;

    card(SettingGroup, body, 'Weeks')
      .add((setting) =>
        setting
          .setName('First day of the week')
          .setDesc(
            'Weekly notes, the days they cover and the weekday order follow it. Week 1 is the week containing 1 January.',
          )
          .addDropdown((dropdown) => {
            for (const [day, label] of WEEKDAY_OPTIONS) dropdown.addOption(String(day), label);
            dropdown.setValue(String(settings.weekStart)).onChange((value) =>
              this.persist(() => {
                settings.weekStart = Number(value);
                if (this.weekStrip) this.weekStrip.draw();
              }),
            );
          }),
      )
      .add((setting) => {
        setting.setName('Weekend').setClass('spt-weekend-setting');
        this.weekStrip = new WeekStripView(setting, {
          read: () => this.plugin.engine.weekendStrip(),
          toggle: (day, redraw) =>
            this.persist(() => {
              settings.weekendDays = toggleWeekendDay(settings.weekendDays, day);
              redraw();
            }),
        });
      });
  }
}

/**
 * Obsidian's display language: `getLanguage()` where the API has it, otherwise
 * the `language` Obsidian keeps in local storage (absent means English).
 */
function displayLanguage(): string {
  if (typeof getLanguage === 'function') {
    const language = getLanguage();
    if (language) return language;
  }
  try {
    const stored = globalThis.localStorage && globalThis.localStorage.getItem('language');
    if (stored) return stored;
  } catch {
    // No local storage: English.
  }
  return 'en';
}

/** The seven weekdays as the week-start dropdown offers them, Monday first. */
const WEEKDAY_OPTIONS = [1, 2, 3, 4, 5, 6, 0].map((day) => [day, DAY_NAMES[day]!] as const);

/**
 * The import dialog (#48): each change as current → new, with Import and
 * Cancel. It only presents the engine's plan and forwards the confirmation.
 */
class ImportModal extends Modal {
  plan: ImportPlan;
  onImport: () => Promise<void>;

  constructor(app: App, plan: ImportPlan, onImport: () => Promise<void>) {
    super(app);
    this.plan = plan;
    this.onImport = onImport;
  }

  onOpen(): void {
    const { contentEl, titleEl } = this;
    const { title, changes, notes, message } = this.plan;
    titleEl.setText(title);

    if (message) contentEl.createEl('p', { text: message });
    for (const change of changes) {
      new Setting(contentEl).setName(change.label).setDesc(`${change.from} → ${change.to}`);
    }
    for (const note of notes) contentEl.createEl('p', { text: note });

    const buttons = new Setting(contentEl);
    if (changes.length > 0) {
      buttons.addButton((button) =>
        button
          .setButtonText('Import')
          .setCta()
          .onClick(() => {
            this.close();
            return this.onImport();
          }),
      );
    }
    buttons.addButton((button) => button.setButtonText('Cancel').onClick(() => this.close()));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * The backfill warning. It only presents the engine's plan and forwards the
 * confirmation; every count, sentence and write belongs to the engine.
 */
class BackfillModal extends Modal {
  plan: BackfillPlan;
  onConfirm: (selection: Period[]) => void;
  rows: Map<Period, { checked: boolean }>;

  constructor(app: App, plan: BackfillPlan, onConfirm: (selection: Period[]) => void) {
    super(app);
    this.plan = plan;
    this.onConfirm = onConfirm;
    this.rows = new Map();
  }

  onOpen(): void {
    const { contentEl, titleEl } = this;
    titleEl.setText('Backfill tracked hours');

    if (this.plan.warning) contentEl.createEl('p', { text: this.plan.warning });

    const summary = contentEl.createEl('p', { text: this.plan.summary });
    const refreshSummary = () =>
      summary.setText(selectionSummary(this.plan, this.selectedPeriods()));

    const selectedByDefault = new Set(defaultSelection(this.plan));
    for (const row of this.plan.rows) {
      const state = { checked: selectedByDefault.has(row.period) };
      this.rows.set(row.period, state);

      new Setting(contentEl)
        .setName(row.label)
        .setDesc(this.rowText(row))
        .addToggle((toggle) =>
          toggle
            .setValue(state.checked)
            .setDisabled(!row.usable)
            .onChange((value) => {
              state.checked = value;
              refreshSummary();
            }),
        );
    }

    new Setting(contentEl)
      .addButton((button) =>
        button
          .setButtonText('Backfill')
          .setCta()
          .onClick(() => {
            const selection = this.selectedPeriods();
            this.close();
            this.onConfirm(selection);
          }),
      )
      .addButton((button) =>
        button.setButtonText('Cancel').onClick(() => this.close()),
      );
  }

  /**
   * The rows whose toggle is on, in plan order. Rows that are not set up start off
   * and their toggles are disabled, so they can never appear here.
   */
  selectedPeriods(): Period[] {
    return this.plan.rows
      .filter((row) => this.rows.get(row.period)!.checked)
      .map((row) => row.period);
  }

  rowText(row: BackfillRow): string {
    if (!row.usable) {
      const reason = withFullStop(row.reasonText || 'not set up');
      return `${row.label}: ${reason} Nothing will be written.`;
    }

    const notes = (count: number) => `${count} note${count === 1 ? '' : 's'}`;
    let text = `Creates ${notes(row.create)}, modifies ${notes(row.modify)}`;
    if (row.skip > 0) text += `, skips ${notes(row.skip)}`;
    return text;
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
