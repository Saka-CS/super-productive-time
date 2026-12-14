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
  Platform,
  TFile,
  TFolder,
  normalizePath,
  moment,
} = require('obsidian');

const { createEngine, mergeSettings } = require('./engine.js');

const REFRESH_COMMAND_ID = 'refresh-this-note';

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

    // Register inside onLayoutReady so the vault's startup scan does not look
    // like a stream of newly created notes: installing the plugin must not
    // decorate existing files.
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(
        this.app.vault.on('create', (file) => this.handleCreate(file)),
      );
      this.reportMissingDependency();
    });
  }

  onunload() {}

  async loadSettings() {
    this.settings = mergeSettings(await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  reportMissingDependency() {
    if (this.calendarPlus()) return;

    const plugins = this.app.plugins;
    const installed = plugins && plugins.manifests && plugins.manifests['calendar-plus'];
    const enabled = plugins && plugins.enabledPlugins && plugins.enabledPlugins.has('calendar-plus');

    // Load order is not guaranteed: an enabled plugin may simply not have
    // finished loading yet. Only report when it cannot be expected to appear.
    if (installed && enabled) return;

    new Notice(
      'Super Productive Time: Calendar Plus is not installed or enabled. ' +
        'Period notes cannot be decorated until it is configured.',
    );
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
      new Notice('Super Productive Time: the hours block could not be refreshed.');
    }
  }

  async handleCreate(file) {
    if (!(file instanceof TFile) || file.extension !== 'md') return;

    try {
      const outcome = await this.engine.onNoteCreated(file.path);
      if (outcome.notice) new Notice(outcome.notice);
    } catch {
      new Notice('Super Productive Time: the new note could not be decorated.');
    }
  }

  calendarPlus() {
    const plugin = this.app.plugins && this.app.plugins.plugins
      ? this.app.plugins.plugins['calendar-plus']
      : null;
    return plugin && plugin.options ? plugin.options : null;
  }

  /** Filesystem access exists only behind this desktop check. */
  backupCapability() {
    if (!Platform.isDesktopApp) return null;

    const directory = String(this.settings.backupsDir || '').trim();
    if (!directory) return null; // Detection arrives in ticket 06.

    // eslint-disable-next-line no-undef
    const fs = window.require('fs');
    // eslint-disable-next-line no-undef
    const path = window.require('path');

    return {
      async list() {
        return fs.readdirSync(directory);
      },
      async read(name) {
        return fs.readFileSync(path.join(directory, name), 'utf8');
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

      backups: () => this.backupCapability(),
      calendarPlus: () => this.calendarPlus(),
      settings: () => this.settings,
      now: () => moment(),
      moment,
    };
  }
};

class SuperProductiveTimeSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName('Data').setHeading();

    new Setting(containerEl)
      .setName('Backups directory')
      .setDesc('Super Productivity backup folder. Leave empty to disable reading backups.')
      .addText((text) =>
        text
          .setPlaceholder('/path/to/backups')
          .setValue(this.plugin.settings.backupsDir)
          .onChange(async (value) => {
            this.plugin.settings.backupsDir = value.trim();
            await this.plugin.saveSettings();
          }),
      );
  }
}

module.exports.SuperProductiveTimeSettingTab = SuperProductiveTimeSettingTab;
