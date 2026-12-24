'use strict';

// A small, faithful Obsidian API stub.
//
// It exposes only the surface this plugin uses, but that surface is backed by
// the real temporary directory: the vault reads and writes actual files, the
// create event really fires, and the plugin's own `manifest.json` and `main.js`
// from the installed folder are what run. Nothing here decides anything about
// periods, hours or notes.

const path = require('node:path');
const Module = require('node:module');
const realMoment = require('moment');

const { CLOCK } = require('./expected.js');

// ---------------------------------------------------------------------------
// A moment with a frozen clock. The shared locale is left exactly as moment
// ships it: the plugin's week convention comes from its own week-start setting
// and its digits from `getLanguage()`, never from the shared locale.
// ---------------------------------------------------------------------------

function createMoment() {
  const fixed = (...args) => (args.length === 0 ? realMoment(CLOCK) : realMoment(...args));
  for (const key of Object.keys(realMoment)) {
    const value = realMoment[key];
    fixed[key] = typeof value === 'function' ? value.bind(realMoment) : value;
  }
  return fixed;
}

// ---------------------------------------------------------------------------
// Fake DOM elements, enough for Settings and Modals to build themselves.
// ---------------------------------------------------------------------------

class El {
  constructor(tag = 'div') {
    this.tagName = tag;
    this.text = '';
    this.children = [];
    this.settings = [];
    this.classes = [];
    this.attributes = {};
    this.listeners = {};
    this.parent = null;
  }

  setText(value) {
    this.text = String(value);
    this.children = [];
    return this;
  }

  appendText(value) {
    this.text += String(value);
  }

  empty() {
    this.text = '';
    this.children = [];
    this.settings = [];
    return this;
  }

  /** Obsidian's `createEl`: `cls` (string or array), `text`, `href` and `attr` options. */
  createEl(tag, options = {}) {
    const child = new El(tag);
    child.parent = this;
    if (options && options.text !== undefined) child.setText(options.text);
    if (options && options.cls) {
      for (const name of [].concat(options.cls)) child.addClass(...String(name).split(/\s+/).filter(Boolean));
    }
    if (options && options.href) child.setAttribute('href', options.href);
    if (options && options.attr) {
      for (const [name, value] of Object.entries(options.attr)) child.setAttribute(name, value);
    }
    this.children.push(child);
    return child;
  }

  createDiv(options = {}) {
    return this.createEl('div', options);
  }

  createSpan(options = {}) {
    return this.createEl('span', options);
  }

  addClass(...names) {
    for (const name of names) if (!this.classes.includes(name)) this.classes.push(name);
    return this;
  }

  removeClass(...names) {
    this.classes = this.classes.filter((name) => !names.includes(name));
    return this;
  }

  hasClass(name) {
    return this.classes.includes(name);
  }

  toggleClass(name, on) {
    return on ? this.addClass(name) : this.removeClass(name);
  }

  setAttribute(name, value) {
    if (name !== undefined) this.attributes[name] = String(value);
    return this;
  }

  setAttr(name, value) {
    return this.setAttribute(name, value);
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  }

  getAttr(name) {
    return this.getAttribute(name);
  }

  addEventListener(type, handler) {
    (this.listeners[type] = this.listeners[type] || []).push(handler);
  }

  /** Test-only: dispatches an event to this element's listeners; returns whether one prevented the default. */
  async dispatch(type, init = {}) {
    let prevented = false;
    const event = { type, target: this, ...init, preventDefault: () => { prevented = true; } };
    for (const handler of this.listeners[type] || []) await handler(event);
    return prevented;
  }

  focus() {
    El.activeElement = this;
  }

  /** Only one `.class` selector, or `:focus-visible`, which the stub never shows. */
  matches(selector) {
    if (selector === ':focus-visible') return false;
    const match = /^\.([\w-]+)$/.exec(selector);
    if (!match) throw new Error(`the stub cannot match ${selector}`);
    return this.hasClass(match[1]);
  }

  /** A click on a checkbox: it flips and says so, unless it is disabled. */
  click() {
    if (this.disabled) return Promise.resolve();
    this.checked = !this.checked;
    return this.trigger('change');
  }

  /**
   * Obsidian's `trigger`: every listener hears the event at once, before any of
   * them finishes what it started.
   */
  trigger(type) {
    const event = { type, target: this, preventDefault() {} };
    return Promise.all((this.listeners[type] || []).map((handler) => handler(event)));
  }

  /** The document that makes elements: one shared fake for every element. */
  get ownerDocument() {
    return FAKE_DOCUMENT;
  }

  /** Puts `child` (detached or elsewhere) last among this element's children. */
  appendChild(child) {
    child.remove();
    child.parent = this;
    this.children.push(child);
    return child;
  }

  /** Puts `child` first; a setting row moves to the front of its list. */
  prepend(child) {
    const at = this.settings.findIndex((setting) => setting.settingEl === child);
    if (at >= 0) this.settings.unshift(...this.settings.splice(at, 1));
    else {
      this.appendChild(child);
      this.children.unshift(this.children.pop());
    }
  }

  /** Takes this element out of its parent, or a setting row out of its list. */
  remove() {
    if (this.list) this.list.splice(this.list.findIndex((setting) => setting.settingEl === this), 1);
    this.list = null;
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }

  scrollIntoView() {}

  /** Only the `[name="value"]` attribute selectors the plugin asks for. */
  querySelector(selector) {
    const match = /^\[([\w-]+)="([^"]*)"\]$/.exec(selector);
    if (!match) throw new Error(`the stub cannot query ${selector}`);
    const walk = (node) => {
      for (const child of node.children) {
        if (child.getAttribute(match[1]) === match[2]) return child;
        const found = walk(child);
        if (found) return found;
      }
      // A setting row hangs off its container's settings, not its children.
      for (const setting of node.settings || []) {
        const found = walk(setting.settingEl);
        if (found) return found;
      }
      return null;
    };
    return walk(this);
  }

  /** Test-only: every descendant (depth first) matching `predicate`. */
  findAll(predicate) {
    const found = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (predicate(child)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
}

El.activeElement = null;

/** Makes detached elements, as `document.createElement` does. */
const FAKE_DOCUMENT = { createElement: (tag) => new El(tag) };

class Component {
  constructor(kind) {
    this.kind = kind;
    this.value = undefined;
    this.text = '';
    this.disabled = false;
    this.options = new Map();
    this.changeHandler = null;
    this.clickHandler = null;
  }

  setValue(value) {
    this.value = value === undefined ? '' : value;
    if (this.inputEl) this.inputEl.value = this.value;
    return this;
  }

  setPlaceholder(value) {
    this.placeholder = value;
    return this;
  }

  setDisabled(value) {
    this.disabled = value === true;
    return this;
  }

  setButtonText(value) {
    this.text = String(value);
    return this;
  }

  setCta() {
    this.cta = true;
    return this;
  }

  setIcon() {
    return this;
  }

  setTooltip() {
    return this;
  }

  setLimits() {
    return this;
  }

  setDynamicTooltip() {
    return this;
  }

  addOption(value, label) {
    this.options.set(value, label);
    return this;
  }

  onChange(handler) {
    this.changeHandler = handler;
    return this;
  }

  onClick(handler) {
    this.clickHandler = handler;
    return this;
  }

  /** Test-only: trigger the registered change handler as a person would. */
  async change(value) {
    this.value = value;
    if (this.inputEl) this.inputEl.value = value;
    if (this.changeHandler) await this.changeHandler(value);
    return this;
  }

  /** Test-only: click the button. */
  async click() {
    if (this.clickHandler) return this.clickHandler();
    return undefined;
  }
}

class Setting {
  constructor(containerEl) {
    this.containerEl = containerEl;
    this.name = '';
    this.desc = '';
    this.components = [];
    this.settingEl = new El('div');
    this.settingEl.addClass('setting-item');
    this.infoEl = this.settingEl.createDiv({ cls: 'setting-item-info' });
    this.nameEl = this.infoEl.createDiv({ cls: 'setting-item-name' });
    this.descEl = this.infoEl.createDiv({ cls: 'setting-item-description' });
    this.controlEl = this.settingEl.createDiv({ cls: 'setting-item-control' });
    if (containerEl && Array.isArray(containerEl.settings)) {
      containerEl.settings.push(this);
      this.settingEl.list = containerEl.settings;
    }
  }

  setName(name) {
    this.name = String(name);
    return this;
  }

  setDesc(desc) {
    this.desc = String(desc);
    this.descEl.setText(desc);
    return this;
  }

  setHeading() {
    this.heading = true;
    return this;
  }

  setClass(name) {
    this.settingEl.addClass(name);
    return this;
  }

  setDisabled(value) {
    this.disabled = value === true;
    return this;
  }

  setTooltip() {
    return this;
  }

  component(kind) {
    const component = new Component(kind);
    // The elements Obsidian's components expose, children of the control area.
    if (kind === 'text') {
      const inputEl = this.controlEl.createEl('input', { attr: { type: 'text' } });
      inputEl.value = '';
      // As Obsidian's text component does: an `input` event is a change.
      inputEl.addEventListener('input', () => component.change(inputEl.value));
      component.inputEl = inputEl;
    }
    if (kind === 'button') component.buttonEl = this.controlEl.createEl('button');
    if (kind === 'toggle') component.toggleEl = this.controlEl.createDiv({ cls: 'checkbox-container' });
    this.components.push(component);
    return component;
  }

  addText(configure) {
    const component = this.component('text');
    configure(component);
    return this;
  }

  addTextArea(configure) {
    const component = this.component('textarea');
    configure(component);
    return this;
  }

  addToggle(configure) {
    const component = this.component('toggle');
    configure(component);
    return this;
  }

  addDropdown(configure) {
    const component = this.component('dropdown');
    configure(component);
    return this;
  }

  addButton(configure) {
    const component = this.component('button');
    configure(component);
    return this;
  }

  addExtraButton(configure) {
    const component = this.component('extra-button');
    configure(component);
    return this;
  }

  addSlider(configure) {
    const component = this.component('slider');
    configure(component);
    return this;
  }
}

/**
 * Obsidian's native setting group (a card): an optional heading over a list of
 * settings. `groupEl.group` lets a test find a card by its heading.
 */
class SettingGroup {
  constructor(containerEl) {
    this.groupEl = containerEl.createDiv({ cls: 'setting-group' });
    this.groupEl.group = this;
    this.headerEl = this.groupEl.createDiv({ cls: 'setting-group-heading' });
    this.listEl = this.groupEl.createDiv({ cls: 'setting-items' });
    this.heading = '';
  }

  setHeading(text) {
    this.heading = String(text);
    this.headerEl.setText(text);
    return this;
  }

  addClass(...names) {
    this.groupEl.addClass(...names);
    return this;
  }

  addSetting(configure) {
    configure(new Setting(this.listEl));
    return this;
  }
}

/** Obsidian's `MarkdownRenderer`: the stub keeps the Markdown as the element's text, one child per line. */
const MarkdownRenderer = {
  async render(app, markdown, el) {
    for (const line of String(markdown).split('\n')) el.createDiv({ text: line });
  },
};

/** Obsidian's `setIcon`: the stub records the icon's name. */
function setIcon(el, name) {
  el.setAttribute('data-icon', name);
}

/**
 * Obsidian's `AbstractInputSuggest`: a popup list under a text box, filled on
 * focus and on every keystroke. `textInputEl.suggest` lets a test reach it;
 * `suggestEl` holds one `.suggestion-item` per row, clicked to pick it.
 */
class AbstractInputSuggest {
  constructor(app, textInputEl) {
    this.app = app;
    this.textInputEl = textInputEl;
    this.limit = 100;
    this.isOpen = false;
    this.suggestEl = new El('div');
    textInputEl.suggest = this;
    textInputEl.addEventListener('focus', () => this.showSuggestions());
    textInputEl.addEventListener('input', () => this.showSuggestions());
    textInputEl.addEventListener('blur', () => this.close());
  }

  getValue() {
    return this.textInputEl.value;
  }

  setValue(value) {
    this.textInputEl.value = value;
  }

  showSuggestions() {
    // Like Obsidian, nothing is listed under a box that does not have focus.
    if (El.activeElement !== this.textInputEl) return;
    let values = this.getSuggestions(this.getValue());
    if (this.limit > 0) values = values.slice(0, this.limit);
    this.suggestEl.empty();
    for (const value of values) {
      const item = this.suggestEl.createDiv({ cls: 'suggestion-item' });
      this.renderSuggestion(value, item);
      item.addEventListener('click', (event) => this.selectSuggestion(value, event));
    }
    this.isOpen = values.length > 0;
  }

  selectSuggestion() {}

  close() {
    this.isOpen = false;
  }
}

/**
 * Obsidian's fuzzy search, simplified: a whole substring beats scattered
 * letters, and an empty query matches everything alike.
 */
function prepareFuzzySearch(query) {
  const wanted = query.toLowerCase();
  return (text) => {
    if (!wanted) return { score: 0, matches: [] };
    const lower = text.toLowerCase();
    const at = lower.indexOf(wanted);
    if (at >= 0) return { score: -at / 1000, matches: [[at, at + wanted.length]] };
    const matches = [];
    let from = 0;
    for (const letter of wanted) {
      const found = lower.indexOf(letter, from);
      if (found < 0) return null;
      matches.push([found, found + 1]);
      from = found + 1;
    }
    return { score: -1, matches };
  };
}

function sortSearchResults(results) {
  results.sort((a, b) => b.match.score - a.match.score);
}

/** Obsidian's `renderResults`: the text, with each matched run in its own highlight span. */
function renderResults(el, text, result) {
  let done = 0;
  for (const [from, to] of result.matches) {
    if (from > done) el.createSpan({ text: text.slice(done, from) });
    el.createSpan({ cls: 'suggestion-highlight', text: text.slice(from, to) });
    done = to;
  }
  if (done < text.length) el.createSpan({ text: text.slice(done) });
}

class PluginSettingTab {
  constructor(app, plugin) {
    this.app = app;
    this.plugin = plugin;
    this.containerEl = new El();
    this.settings = this.containerEl.settings;
  }

  display() {}

  /** Obsidian empties the tab when Settings closes or another tab is picked. */
  hide() {
    this.containerEl.empty();
  }
}

class Modal {
  constructor(app) {
    this.app = app;
    this.titleEl = new El();
    this.contentEl = new El();
    this.opened = false;
    if (app && Array.isArray(app.__modals)) app.__modals.push(this);
  }

  open() {
    this.opened = true;
    if (typeof this.onOpen === 'function') this.onOpen();
    return this;
  }

  close() {
    this.opened = false;
    if (typeof this.onClose === 'function') this.onClose();
  }
}

class Notice {
  constructor(message) {
    this.message = String(message);
    this.noticeEl = new El();
    if (Array.isArray(globalThis.__sptNotices)) globalThis.__sptNotices.push(this.message);
  }

  setMessage(message) {
    this.message = String(message);
    return this;
  }

  hide() {}
}

class TAbstractFile {
  constructor(vaultPath) {
    this.path = vaultPath;
    this.name = path.posix.basename(vaultPath);
  }
}

class TFolder extends TAbstractFile {
  constructor(vaultPath) {
    super(vaultPath);
    this.children = [];
  }

  isRoot() {
    return this.path === '/';
  }
}

class TFile extends TAbstractFile {
  constructor(vaultPath, stat = null) {
    super(vaultPath);
    const base = path.posix.basename(vaultPath);
    const dot = base.lastIndexOf('.');
    this.basename = dot > 0 ? base.slice(0, dot) : base;
    this.extension = dot > 0 ? base.slice(dot + 1) : '';
    this.stat = stat || { size: 0, mtime: 0 };
  }
}

function normalizePath(input) {
  return String(input == null ? '' : input)
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\//, '')
    .replace(/\/$/, '');
}

// ---------------------------------------------------------------------------
// The vault, backed by a real directory.
// ---------------------------------------------------------------------------

function createVault({ root, fs, configDir = '.obsidian', excludedPrefix = configDir }) {
  const files = new Map();
  const folders = new Map();
  const listeners = { create: [], modify: [], delete: [], rename: [] };
  // Every path read through the Vault API or the adapter, so a run can prove a
  // file was never read.
  const reads = [];

  const rootAbs = path.resolve(root);

  function absolute(vaultPath) {
    return path.join(rootAbs, normalizePath(vaultPath));
  }

  function statOf(vaultPath) {
    try {
      return fs.statSync(absolute(vaultPath));
    } catch {
      return null;
    }
  }

  function fileFor(vaultPath) {
    const normalized = normalizePath(vaultPath);
    const stat = statOf(normalized);
    if (!stat || stat.isDirectory()) return null;
    const existing = files.get(normalized);
    if (existing) {
      existing.stat = { size: stat.size, mtime: stat.mtimeMs };
      return existing;
    }
    const file = new TFile(normalized, { size: stat.size, mtime: stat.mtimeMs });
    files.set(normalized, file);
    return file;
  }

  function folderFor(vaultPath) {
    const normalized = normalizePath(vaultPath);
    const stat = statOf(normalized);
    if (!stat || !stat.isDirectory()) return null;
    if (folders.has(normalized)) return folders.get(normalized);
    const folder = new TFolder(normalized);
    folders.set(normalized, folder);
    return folder;
  }

  async function emit(name, file, extra) {
    const results = [];
    for (const listener of listeners[name] || []) {
      try {
        results.push(Promise.resolve(listener(file, extra)));
      } catch (error) {
        results.push(Promise.reject(error));
      }
    }
    await Promise.all(results);
  }

  function isExcluded(vaultPath) {
    return Boolean(
      excludedPrefix && (vaultPath === excludedPrefix || vaultPath.startsWith(`${excludedPrefix}/`)),
    );
  }

  function walk(directory, out) {
    let names;
    try {
      names = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      return out;
    }
    for (const entry of names) {
      const absolutePath = path.join(directory, entry.name);
      const relative = path.relative(rootAbs, absolutePath).split(path.sep).join('/');
      if (excludedPrefix && (relative === excludedPrefix || relative.startsWith(`${excludedPrefix}/`))) {
        continue;
      }
      if (entry.isDirectory()) walk(absolutePath, out);
      else out.push(relative);
    }
    return out;
  }

  const vault = {
    configDir,
    reads,

    // Like Obsidian, the Vault API does not index the config folder: plugins
    // reach files there only through the adapter.
    getAbstractFileByPath(vaultPath) {
      const normalized = normalizePath(vaultPath);
      if (!normalized || isExcluded(normalized)) return null;
      return folderFor(normalized) || fileFor(normalized);
    },

    getMarkdownFiles() {
      return walk(rootAbs, [])
        .filter((vaultPath) => /\.md$/i.test(vaultPath))
        .sort()
        .map((vaultPath) => fileFor(vaultPath))
        .filter(Boolean);
    },

    // Like Obsidian, dot folders (the config folder among them) are not indexed.
    getAllFolders(includeRoot = false) {
      const out = includeRoot ? [new TFolder('/')] : [];
      const visit = (directory) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
          const absolutePath = path.join(directory, entry.name);
          const relative = path.relative(rootAbs, absolutePath).split(path.sep).join('/');
          if (isExcluded(relative)) continue;
          out.push(folderFor(relative));
          visit(absolutePath);
        }
      };
      visit(rootAbs);
      return out;
    },

    getFiles() {
      return walk(rootAbs, [])
        .sort()
        .map((vaultPath) => fileFor(vaultPath))
        .filter(Boolean);
    },

    async create(vaultPath, data) {
      const normalized = normalizePath(vaultPath);
      if (vault.getAbstractFileByPath(normalized)) {
        throw new Error(`File already exists: ${normalized}`);
      }
      fs.mkdirSync(path.dirname(absolute(normalized)), { recursive: true });
      fs.writeFileSync(absolute(normalized), String(data == null ? '' : data), 'utf8');
      const file = fileFor(normalized);
      await emit('create', file);
      return file;
    },

    async createFolder(vaultPath) {
      const normalized = normalizePath(vaultPath);
      const existing = folderFor(normalized);
      if (existing) return existing;
      fs.mkdirSync(absolute(normalized), { recursive: true });
      const folder = folderFor(normalized);
      await emit('create', folder);
      return folder;
    },

    async modify(fileOrPath, data) {
      const normalized =
        typeof fileOrPath === 'string' ? normalizePath(fileOrPath) : normalizePath(fileOrPath.path);
      fs.writeFileSync(absolute(normalized), String(data == null ? '' : data), 'utf8');
      const file = fileFor(normalized);
      await emit('modify', file);
      return file;
    },

    async read(fileOrPath) {
      const normalized =
        typeof fileOrPath === 'string' ? normalizePath(fileOrPath) : normalizePath(fileOrPath.path);
      reads.push(normalized);
      return fs.readFileSync(absolute(normalized), 'utf8');
    },

    async cachedRead(fileOrPath) {
      return vault.read(fileOrPath);
    },

    async process(fileOrPath, transform) {
      const normalized =
        typeof fileOrPath === 'string' ? normalizePath(fileOrPath) : normalizePath(fileOrPath.path);
      const before = await vault.read(normalized);
      const after = await transform(before);
      await vault.modify(normalized, after);
      return after;
    },

    async delete(fileOrPath) {
      const normalized =
        typeof fileOrPath === 'string' ? normalizePath(fileOrPath) : normalizePath(fileOrPath.path);
      fs.rmSync(absolute(normalized), { force: true });
      files.delete(normalized);
      await emit('delete', new TFile(normalized));
    },

    on(name, listener) {
      if (!listeners[name]) listeners[name] = [];
      listeners[name].push(listener);
      return {
        name,
        listener,
        off() {
          const index = listeners[name].indexOf(listener);
          if (index >= 0) listeners[name].splice(index, 1);
        },
      };
    },

    // The raw file adapter. It reaches every path in the vault, including the
    // config folder the Vault API does not index, and fires no vault events.
    // Like Obsidian's, `write` needs the parent folder to exist; `mkdir`
    // creates a folder and its parents.
    adapter: {
      async exists(vaultPath) {
        return statOf(vaultPath) !== null;
      },
      async read(vaultPath) {
        reads.push(normalizePath(vaultPath));
        return fs.readFileSync(absolute(vaultPath), 'utf8');
      },
      async write(vaultPath, data) {
        fs.writeFileSync(absolute(vaultPath), String(data == null ? '' : data), 'utf8');
      },
      async mkdir(vaultPath) {
        fs.mkdirSync(absolute(vaultPath), { recursive: true });
      },
      async stat(vaultPath) {
        const stat = statOf(vaultPath);
        if (!stat) throw new Error(`ENOENT: ${vaultPath}`);
        return { size: stat.size, mtime: stat.mtimeMs, type: stat.isDirectory() ? 'folder' : 'file' };
      },
    },
  };

  return vault;
}

class Plugin {
  constructor(app, manifest) {
    this.app = app;
    this.manifest = manifest;
    this.commands = [];
    this.settingTabs = [];
    this.registeredEvents = [];
    this.dataPath = path.posix.join(manifest.dir || '', 'data.json');
  }

  async loadData() {
    const full = path.join(this.app.vaultRoot, this.dataPath);
    try {
      const text = this.app.fs.readFileSync(full, 'utf8');
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  async saveData(data) {
    const full = path.join(this.app.vaultRoot, this.dataPath);
    this.app.fs.mkdirSync(path.dirname(full), { recursive: true });
    this.app.fs.writeFileSync(full, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  }

  addCommand(command) {
    this.commands.push(command);
    return command;
  }

  addSettingTab(tab) {
    this.settingTabs.push(tab);
    return tab;
  }

  registerEvent(event) {
    this.registeredEvents.push(event);
    return event;
  }

  registerMarkdownPostProcessor() {}

  async onload() {}

  onunload() {}
}

/**
 * Builds the stub module and the app around one throwaway vault.
 *
 * @param {Object} options
 * @param {string} options.vaultRoot      absolute path of the throwaway vault
 * @param {string} options.fakeHome       absolute path standing in for the home directory
 * @param {boolean} [options.desktop]
 * @param {string} [options.configDir]  the vault's config folder, `.obsidian` by default
 * @param {Object} options.fs             the guarded filesystem
 * @param {string} [options.language]     Obsidian's display language, `en` by default
 */
function createObsidian({ vaultRoot, fakeHome, desktop = true, configDir, fs, language = 'en' }) {
  const moment = createMoment();
  const notices = [];
  const fsOpens = [];

  const vault = createVault({ root: vaultRoot, fs, configDir });

  const layoutCallbacks = [];

  const app = {
    vaultRoot,
    fs,
    __modals: [],
    vault,
    workspace: {
      onLayoutReady(callback) {
        layoutCallbacks.push(callback);
      },
      getActiveFile() {
        return app.activeFile || null;
      },
      getLeaf() {
        return { openFile: async () => {} };
      },
    },
    metadataCache: {
      getFileCache() {
        return null;
      },
      getFirstLinkpathDest() {
        return null;
      },
    },
    plugins: {
      // The only community plugin installed is this one.
      manifests: {
        'super-productive-time': { id: 'super-productive-time', name: 'Super Productive Time', version: '1.0.0' },
      },
      enabledPlugins: new Set(['super-productive-time']),
      plugins: {},
      getPlugin(id) {
        return app.plugins.plugins[id] || null;
      },
      on() {
        return { off() {} };
      },
    },
  };

  const Platform = {
    isDesktopApp: desktop === true,
    isDesktop: desktop === true,
    isMobile: desktop !== true,
    isMobileApp: desktop !== true,
  };

  const fakeOs = {
    platform: () => 'linux',
    homedir: () => fakeHome,
  };

  const fakeProcess = {
    env: { XDG_CONFIG_HOME: path.join(fakeHome, '.config') },
  };

  globalThis.__sptNotices = notices;

  function fakeWindowRequire(name) {
    fsOpens.push(name);
    if (name === 'os') return fakeOs;
    if (name === 'process') return fakeProcess;
    if (name === 'fs') return fs;
    return require(name);
  }

  const module = {
    Plugin,
    PluginSettingTab,
    Setting,
    SettingGroup,
    setIcon,
    MarkdownRenderer,
    Modal,
    Notice,
    TFile,
    TFolder,
    TAbstractFile,
    AbstractInputSuggest,
    prepareFuzzySearch,
    sortSearchResults,
    renderResults,
    Component,
    Platform,
    normalizePath,
    moment,
    getLanguage: () => language,
    getFrontMatterInfo(content) {
      const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(content);
      if (!match) return { exists: false, frontmatter: '', from: 0, to: 0 };
      return {
        exists: true,
        frontmatter: match[1],
        from: 4,
        to: 4 + match[1].length,
      };
    },
    requestUrl: async () => {
      throw new Error('the acceptance run makes no network requests');
    },
  };

  module.default = module;

  return {
    module,
    app,
    notices,
    fsOpens,
    vault,
    Platform,
    moment,
    windowRequire: fakeWindowRequire,
    async runLayoutReady() {
      const results = [];
      for (const callback of layoutCallbacks.splice(0)) results.push(callback());
      await Promise.all(results);
    },
  };
}

/**
 * Requires the installed plugin's `main.js` with `require('obsidian')` bound to
 * the stub. Nothing is written: the plugin folder already exists in the vault.
 */
function requirePlugin(pluginDir, stubModule) {
  const original = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'obsidian') return stubModule;
    return original.call(this, request, parent, isMain);
  };
  try {
    const entry = path.join(pluginDir, 'main.js');
    delete require.cache[require.resolve(entry)];
    return require(entry);
  } finally {
    Module._load = original;
  }
}

module.exports = {
  El,
  Component,
  Setting,
  SettingGroup,
  setIcon,
  Plugin,
  PluginSettingTab,
  Modal,
  Notice,
  TFile,
  TFolder,
  normalizePath,
  createMoment,
  createVault,
  createObsidian,
  requirePlugin,
};
