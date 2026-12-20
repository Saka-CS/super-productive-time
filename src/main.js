'use strict';

// The Obsidian adapter.
//
// This file is the only place that imports `obsidian`. It translates Obsidian
// objects into the environment the engine expects and turns engine outcomes
// into Notices. It makes no decisions of its own: period recognition,
// aggregation, rendering and failure handling all live in the engine.

const {
  Plugin,
  Notice,
  PluginSettingTab,
  Setting,
  Modal,
  Platform,
  TFile,
  TFolder,
  normalizePath,
  moment,
  getLanguage,
} = require('obsidian');

const {
  createEngine,
  mergeSettings,
  selectionSummary,
  defaultSelection,
  PERIODS,
  PERIOD_LABELS: SETTINGS_PERIOD_LABELS,
  toggleWeekendDay,
  weekStripKey,
} = require('./engine.js');
const {
  RETRY_REPORT,
  PERIOD_LABELS: PERIOD_KIND_LABELS,
  detectionFailureText,
  safeBackupCause,
  snapshotBuildFailureText,
  snapshotUnavailableText,
  withFullStop,
  noRenderableActivityToBackfillText,
} = require('./diagnosis.js');
const { desktopOnly } = require('./platform.js');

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

const SECTION_LABELS = {
  total: 'Total',
  // The stored key stays `daysWorked`; only the visible label changed.
  daysWorked: 'Tracked days',
  average: 'Average',
  weekendShare: 'Weekend share',
  focusSessions: 'Focus sessions',
  tasksDone: 'Tasks done',
  tasksCreated: 'Tasks created',
  change: 'Change',
  byProject: 'By project',
  shareShift: 'Share shift',
  byWeek: 'By week',
  byMonth: 'By month',
  byWeekday: 'By weekday',
};

module.exports = class SuperProductiveTimePlugin extends Plugin {
  async onload() {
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

  onunload() {}

  /**
   * Rebuilds the snapshot now. Desktop only: mobile has no filesystem and
   * renders whatever the vault holds. The acceptance run awaits this method,
   * which is also how the load-time rebuild is exercised.
   */
  async rebuildSnapshot() {
    if (!Platform.isDesktopApp) return null;
    try {
      return await this.engine.rebuildSnapshot();
    } catch {
      return null;
    }
  }

  /**
   * The load-time rebuild. Having no backups is normal and stays quiet; only
   * a failure the person can act on is reported, and the status panel always
   * reflects whatever happened.
   */
  async rebuildSnapshotOnLoad() {
    const result = await this.rebuildSnapshot();
    if (!result || result.ok) return;

    const text = snapshotBuildFailureText(result.reason);
    if (text) new Notice(`Super Productive Time: ${text}`);
  }

  async loadSettings() {
    this.settings = mergeSettings(await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  async refreshActiveNote() {
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== 'md') {
      new Notice('Super Productive Time: open a note to refresh its hours block.');
      return;
    }

    try {
      const outcome = await this.engine.refreshNote(file.path);
      if (outcome.notice) new Notice(outcome.notice);
    } catch {
      new Notice(`Super Productive Time: the hours block could not be refreshed. ${RETRY_REPORT}`);
    }
  }

  /** Runs a bulk engine operation and shows the one Notice it returns. */
  async refreshPeriods(operation) {
    try {
      const outcome = await this.engine[operation]();
      if (outcome.notice) new Notice(outcome.notice);
    } catch {
      new Notice(`Super Productive Time: the periodic notes could not be refreshed. ${RETRY_REPORT}`);
    }
  }

  async openBackfill() {
    let plan;
    try {
      plan = await this.engine.planBackfill();
    } catch {
      new Notice(`Super Productive Time: the backfill plan could not be prepared. ${RETRY_REPORT}`);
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

  async runBackfill(selection) {
    try {
      const result = await this.engine.executeBackfill(selection);
      if (result.notice) new Notice(result.notice);
    } catch {
      new Notice(`Super Productive Time: the backfill could not be completed. ${RETRY_REPORT}`);
    }
  }

  async handleCreate(file) {
    if (!(file instanceof TFile) || file.extension !== 'md') return;

    try {
      const outcome = await this.engine.onNoteCreated(file.path);
      if (outcome.notice) new Notice(outcome.notice);
    } catch {
      new Notice(
        'Super Productive Time: the new note could not be decorated. Run ' +
          '"Refresh tracked hours (this note)" to try again; if it keeps failing, report this message.',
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
  discoveryCapability() {
    return desktopOnly({
      isDesktop: Platform.isDesktopApp,
      create: () => {
        // eslint-disable-next-line no-undef
        const fs = window.require('fs');
        // eslint-disable-next-line no-undef
        const path = window.require('path');
        // eslint-disable-next-line no-undef
        const os = window.require('os');
        // eslint-disable-next-line no-undef
        const processModule = window.require('process');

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
  createSnapshotFile() {
    const adapter = this.app.vault.adapter;
    const folder = normalizePath(this.manifest.dir);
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

  createEnvironment() {
    const vault = this.app.vault;

    const exists = async (path) =>
      Boolean(vault.getAbstractFileByPath(normalizePath(path)));

    const ensureFolder = async (folderPath) => {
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

      discovery: () => this.discoveryCapability(),
      isDesktop: () => Platform.isDesktopApp,
      settings: () => this.settings,
      language: displayLanguage,
      now: () => moment(),
      moment,
    };
  }
};

class SuperProductiveTimeSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.statusEl = null;
    this.statusRequest = 0;
    this.backupsDirText = null;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    this.statusEl = null;
    this.backupsDirText = null;

    this.renderData(containerEl);
    this.renderDisplay(containerEl);
    this.renderPeriods(containerEl);
    this.renderWeeks(containerEl);

    this.refreshStatus();
  }

  /** Saves first, then redraws the status panel so it never shows stale facts. */
  async persist(mutate) {
    mutate();
    try {
      await this.plugin.saveSettings();
    } catch {
      new Notice(`Super Productive Time: the settings could not be saved. ${RETRY_REPORT}`);
    }
    await this.refreshStatus();
  }

  renderData(containerEl) {
    new Setting(containerEl).setName('Data').setHeading();

    const setting = new Setting(containerEl)
      .setName('Backups directory')
      .setDesc(
        'Super Productivity backup folder. Leave empty to detect it automatically on desktop.',
      )
      .addText((text) => {
        this.backupsDirText = text;
        text
          .setPlaceholder('/path/to/backups')
          .setValue(this.plugin.settings.backupsDir)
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

    this.statusEl = containerEl.createDiv();
  }

  /** Runs discovery, fills the field on success, and explains a failure. */
  async detectBackups() {
    if (!Platform.isDesktopApp) {
      new Notice('Super Productive Time: backup detection is only available on desktop.');
      return;
    }

    let result = null;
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

    await this.refreshStatus();
    new Notice(`Super Productive Time: ${detectionFailureText(result)}`);
  }

  async refreshStatus() {
    const target = this.statusEl;
    if (!target) return;
    const request = (this.statusRequest += 1);

    let status = null;
    let backups = null;
    try {
      const [statusResult, backupsResult] = await Promise.allSettled([
        this.plugin.engine.status(),
        this.plugin.engine.backupsStatus(),
      ]);
      status = statusResult.status === 'fulfilled' ? statusResult.value : null;
      backups = backupsResult.status === 'fulfilled' ? backupsResult.value : null;
    } catch {
      status = null;
      backups = null;
    }
    if (request !== this.statusRequest || !this.statusEl) return;

    target.empty();

    new Setting(target).setName('Status').setHeading();

    const paragraph = (text) => target.createEl('p', { text });

    if (!status) {
      paragraph(`The status is unavailable. ${RETRY_REPORT}`);
    } else {
      paragraph(`Snapshot: ${status.snapshotPath}`);
      if (status.available) {
        paragraph(`Snapshot age: ${status.age}`);
      } else {
        const { cause, hint } = snapshotUnavailableText(status.reason);
        paragraph(`Snapshot age: not available (${cause}). ${hint}`);
      }
      paragraph(`Tracked days: ${status.trackedDays}`);
      paragraph(`Activity days: ${status.activityDays}`);
    }

    if (!backups) {
      paragraph(`Backups: the backups directory could not be checked. ${RETRY_REPORT}`);
    } else if (backups.ok) {
      paragraph(
        `Backups: ${backups.directory} (${
          backups.source === 'setting' ? 'set manually' : 'detected automatically'
        }).`,
      );
    } else if (backups.reason === 'no-filesystem') {
      paragraph(
        'Backups: not available on this device; rendering uses the snapshot that sync delivers ' +
          "to the plugin's folder.",
      );
    } else if (backups.directory) {
      paragraph(
        `Backups: ${backups.directory} could not be used ` +
          `(${safeBackupCause(backups, 'the backups directory could not be used')}). ` +
          'Use Detect or correct the backup folder in Super Productive Time settings.',
      );
    } else {
      paragraph(
        `Backups: not found (${safeBackupCause(
          backups,
          'no Super Productivity backups were found',
        )}). Use Detect or enter the backup folder in Super Productive Time settings.`,
      );
    }

    new Setting(target).setName('Periods').setHeading();

    if (status) {
      for (const period of status.periods) {
        const label = PERIOD_KIND_LABELS[period.period] || period.period;
        paragraph(
          period.configured
            ? `${label}: set up`
            : `${label}: not set up — ${period.reasonText || 'not set up'}`,
        );
      }
    }
  }

  renderDisplay(containerEl) {
    const settings = this.plugin.settings;

    new Setting(containerEl).setName('Display').setHeading();

    new Setting(containerEl)
      .setName('Heading text')
      .setDesc('The heading above the hours block. Leave empty to omit it.')
      .addText((text) =>
        text
          .setPlaceholder('Tracked hours')
          .setValue(settings.heading)
          .onChange((value) =>
            this.persist(() => {
              settings.heading = value;
            }),
          ),
      );

    new Setting(containerEl).setName('Heading level').addDropdown((dropdown) => {
      for (let level = 1; level <= 6; level += 1) {
        dropdown.addOption(String(level), `Heading ${level}`);
      }
      dropdown.setValue(String(settings.headingLevel)).onChange((value) =>
        this.persist(() => {
          settings.headingLevel = Number(value);
        }),
      );
    });

    new Setting(containerEl)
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
      });

    new Setting(containerEl)
      .setName('Show share column')
      .setDesc('Show each project as a percentage of the period total.')
      .addToggle((toggle) =>
        toggle.setValue(settings.showShare !== false).onChange((value) =>
          this.persist(() => {
            settings.showShare = value;
          }),
        ),
      );

    new Setting(containerEl)
      .setName('Show zero-value rows')
      .setDesc('Include weeks and months that have no tracked hours.')
      .addToggle((toggle) =>
        toggle.setValue(settings.showZeroRows === true).onChange((value) =>
          this.persist(() => {
            settings.showZeroRows = value;
          }),
        ),
      );

    new Setting(containerEl)
      .setName('Insertion point')
      .setDesc('Where a new block is placed in the note.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('after-frontmatter', 'After frontmatter')
          .addOption('end', 'End of note')
          .setValue(settings.insertion)
          .onChange((value) =>
            this.persist(() => {
              settings.insertion = value;
            }),
          ),
      );
  }

  renderPeriods(containerEl) {
    const settings = this.plugin.settings;

    new Setting(containerEl).setName('Per period').setHeading();

    for (const period of PERIODS) {
      const config = settings.periods[period];

      new Setting(containerEl).setName(SETTINGS_PERIOD_LABELS[period]).setHeading();

      new Setting(containerEl)
        .setName('Tracked hours block')
        .setDesc(`Write the hours block into ${period} notes.`)
        .addToggle((toggle) =>
          toggle.setValue(config.enabled === true).onChange((value) =>
            this.persist(() => {
              config.enabled = value;
            }),
          ),
        );

      new Setting(containerEl)
        .setName('Folder')
        .setDesc(`Where ${period} notes live. Leave empty and no ${period} note is written.`)
        .addText((text) =>
          text.setValue(config.folder).onChange((value) =>
            this.persist(() => {
              config.folder = value.trim();
            }),
          ),
        );

      new Setting(containerEl)
        .setName('Filename format')
        .setDesc(`The moment.js format of ${period} note titles.`)
        .addText((text) =>
          text.setValue(config.format).onChange((value) =>
            this.persist(() => {
              config.format = value;
            }),
          ),
        );

      // The engine owns which sections a period can carry; the tab only asks.
      for (const section of this.plugin.engine.applicableSections(period)) {
        new Setting(containerEl).setName(SECTION_LABELS[section] || section).addToggle((toggle) =>
          toggle.setValue(config.sections[section] === true).onChange((value) =>
            this.persist(() => {
              config.sections[section] = value;
            }),
          ),
        );
      }
    }
  }

  renderWeeks(containerEl) {
    const settings = this.plugin.settings;

    new Setting(containerEl).setName('Weeks').setHeading();

    new Setting(containerEl)
      .setName('First day of the week')
      .setDesc(
        'Weekly notes, the days they cover and the weekday order follow it. Week 1 is the week containing 1 January.',
      )
      .addDropdown((dropdown) => {
        for (const [day, label] of WEEKDAY_OPTIONS) dropdown.addOption(String(day), label);
        dropdown.setValue(String(settings.weekStart)).onChange((value) =>
          this.persist(() => {
            settings.weekStart = Number(value);
            this.drawWeekStrip();
          }),
        );
      });

    this.renderWeekend(containerEl);
  }

  /**
   * The weekend's week strip (#49), on its own row under the setting's name
   * and description. Its look lives in styles.css (ADR-0003).
   */
  renderWeekend(containerEl) {
    const setting = new Setting(containerEl).setName('Weekend').setClass('spt-weekend-setting');
    const strip = setting.infoEl.createDiv({
      cls: 'spt-week-strip',
      attr: { role: 'group', 'aria-label': 'Weekend days' },
    });
    const note = setting.infoEl.createDiv({ cls: ['spt-week-strip-note', 'setting-item-description'] });
    this.weekStrip = { setting, strip, note, buttons: [], focus: 0 };
    this.drawWeekStrip();
  }

  /** Redraws the strip, description and note from the live settings. */
  drawWeekStrip({ refocus = false } = {}) {
    const view = this.weekStrip;
    if (!view) return;
    const model = this.plugin.engine.weekendStrip();

    view.setting.setDesc(model.description);
    view.note.setText(model.note || '');
    view.strip.empty();
    view.buttons = model.cells.map((cell, index) => {
      const cls = ['spt-week-day'];
      if (cell.weekend) cls.push('is-weekend');
      if (cell.joinsPrevious) cls.push('joins-previous');
      if (cell.joinsNext) cls.push('joins-next');
      const button = view.strip.createEl('button', {
        cls,
        attr: {
          type: 'button',
          'aria-label': cell.long,
          'aria-pressed': String(cell.weekend),
          tabindex: index === view.focus ? '0' : '-1',
        },
      });
      button.createSpan({ cls: 'spt-week-day-name', text: cell.short, attr: { 'aria-hidden': 'true' } });
      button.createSpan({ cls: 'spt-week-day-mark', attr: { 'aria-hidden': 'true' } });
      button.addEventListener('click', () => this.toggleWeekendAt(index));
      button.addEventListener('keydown', (event) => this.weekStripKeydown(event, index));
      return { button, day: cell.day };
    });
    if (refocus) view.buttons[view.focus].button.focus();
  }

  toggleWeekendAt(index) {
    const view = this.weekStrip;
    const settings = this.plugin.settings;
    view.focus = index;
    return this.persist(() => {
      settings.weekendDays = toggleWeekendDay(settings.weekendDays, view.buttons[index].day);
      this.drawWeekStrip({ refocus: true });
    });
  }

  weekStripKeydown(event, index) {
    const view = this.weekStrip;
    const action = weekStripKey(index, event.key, { rtl: isRightToLeft(view.strip) });
    if (!action) return undefined;
    event.preventDefault();
    if (action.toggle) return this.toggleWeekendAt(index);

    view.focus = action.focus;
    view.buttons.forEach(({ button }, position) =>
      button.setAttribute('tabindex', position === action.focus ? '0' : '-1'),
    );
    view.buttons[action.focus].button.focus();
    return undefined;
  }
}

/** Whether `el` is laid out right to left (an RTL display language). */
function isRightToLeft(el) {
  try {
    const view = el.win || globalThis;
    return view.getComputedStyle(el).direction === 'rtl';
  } catch {
    return false;
  }
}

/**
 * Obsidian's display language: `getLanguage()` where the API has it, otherwise
 * the `language` Obsidian keeps in local storage (absent means English).
 */
function displayLanguage() {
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
const WEEKDAY_OPTIONS = [
  [1, 'Monday'],
  [2, 'Tuesday'],
  [3, 'Wednesday'],
  [4, 'Thursday'],
  [5, 'Friday'],
  [6, 'Saturday'],
  [0, 'Sunday'],
];

/**
 * The backfill warning. It only presents the engine's plan and forwards the
 * confirmation; every count, sentence and write belongs to the engine.
 */
class BackfillModal extends Modal {
  constructor(app, plan, onConfirm) {
    super(app);
    this.plan = plan;
    this.onConfirm = onConfirm;
    this.rows = new Map();
  }

  onOpen() {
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
            .setDisabled(!row.configured)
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
   * The rows whose toggle is on, in plan order. Unconfigured rows start off
   * and their toggles are disabled, so they can never appear here.
   */
  selectedPeriods() {
    return this.plan.rows
      .filter((row) => this.rows.get(row.period).checked)
      .map((row) => row.period);
  }

  rowText(row) {
    if (!row.configured) {
      const reason = withFullStop(row.reasonText || 'not configured');
      return `${row.label}: ${reason} Nothing will be written.`;
    }

    const notes = (count) => `${count} note${count === 1 ? '' : 's'}`;
    let text = `Creates ${notes(row.create)}, modifies ${notes(row.modify)}`;
    if (row.skip > 0) text += `, skips ${notes(row.skip)}`;
    return text;
  }

  onClose() {
    this.contentEl.empty();
  }
}

module.exports.SuperProductiveTimeSettingTab = SuperProductiveTimeSettingTab;
