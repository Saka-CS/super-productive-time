'use strict';

// The settings tab's frame (#68): three pages, General, Notes and Display,
// picked with underline tabs that stay at the top while the page scrolls, and
// the native setting groups (cards) the pages are built from. Its look lives
// in styles.css (ADR-0003).
//
// Part of the Obsidian adapter: it uses Obsidian's DOM helpers (`createDiv`,
// `createEl`) and is handed `SettingGroup` and `setIcon`, but it never imports
// `obsidian` itself. Which page shows is the tab's business, not the
// settings': Settings always opens on General.

const SETTINGS_PAGES = [
  { id: 'general', label: 'General', icon: 'gauge' },
  { id: 'notes', label: 'Notes', icon: 'notebook-pen' },
  { id: 'display', label: 'Display', icon: 'palette' },
];

const FIRST_PAGE = SETTINGS_PAGES[0].id;

const PANEL_ID = 'spt-page-panel';

// Keyboard reach (#74). Obsidian 1.15's Settings walks `.setting-item` rows:
// Tab visits them and the controls inside them, the up and down arrows move
// between those not classed `.setting-item-heading`, and Escape climbs from a
// control to its closest row or block, which must be focusable. These classes
// are undocumented. styles.css cancels their row look. On Obsidian without this
// model, `tabindex="-1"` leaves the native Tab order as it was.

/** The classes that make an element a keyboard block: see `navBlock`. */
const BLOCK_CLASSES = ['setting-item', 'setting-item-heading'];

/** A wrapper under `el` that the up and down arrows stop on. */
function navRow(el) {
  return el.createDiv({ cls: ['setting-item', 'spt-nav'], attr: { tabindex: '-1' } });
}

/** A wrapper under `el` that Tab enters and Escape returns to, but the arrows pass by. */
function navBlock(el) {
  return el.createDiv({ cls: [...BLOCK_CLASSES, 'spt-nav'], attr: { tabindex: '-1' } });
}

/** The keyboard model of the page tabs: the page `key` moves to from `index`, or null. */
function pageForKey(index, key) {
  const last = SETTINGS_PAGES.length - 1;
  const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: last }[key];
  if (next === undefined) return null;
  return SETTINGS_PAGES[(next + SETTINGS_PAGES.length) % SETTINGS_PAGES.length].id;
}

/**
 * Escape's extra step (#74): from a row or card to the current page tab.
 * Obsidian acts first: from a control it climbs to the row and prevents the
 * default, which is left alone; from a row it has just moved to the sidebar,
 * which this overrides.
 */
function addEscapeStep(body, currentTab) {
  body.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (!event.target.matches('.setting-item')) return;
    event.preventDefault();
    currentTab.focus({ preventScroll: true, focusVisible: true });
  });
}

/**
 * Draws the frame into `containerEl`: the tab list, then an empty page body
 * the caller fills (`frame.body`); `frame.tabs` holds each page's tab button
 * and `frame.badge` the empty problem count on General's tab.
 *
 * @param {object} options
 * @param {string} options.page  the id of the page shown
 * @param {(page: string) => void} options.pick  shows `page`
 * @param {(el: HTMLElement, icon: string) => void} options.setIcon  Obsidian's `setIcon`
 */
function drawSettingsFrame(containerEl, { page, pick, setIcon }) {
  const root = containerEl.createDiv({ cls: 'spt-settings' });
  // No aria-label on the list: Obsidian shows any aria-label as a hover
  // tooltip, and it would pop up over every tab. Each tab names itself.
  const list = root.createDiv({ cls: 'spt-page-tabs', attr: { role: 'tablist' } });

  const tabs = {};
  let badge = null;
  SETTINGS_PAGES.forEach((entry, index) => {
    const active = entry.id === page;
    const button = list.createEl('button', {
      // To the keyboard model (#74) each tab is its own block: Tab reaches it
      // from the first row, and Escape goes from it to the sidebar.
      cls: ['spt-page-tab', ...BLOCK_CLASSES, ...(active ? ['is-active'] : [])],
      attr: {
        type: 'button',
        role: 'tab',
        id: `spt-page-tab-${entry.id}`,
        'aria-selected': String(active),
        'aria-controls': PANEL_ID,
        tabindex: active ? '0' : '-1',
        'data-spt-page': entry.id,
        'data-spt-focus': `page:${entry.id}`,
      },
    });
    const icon = button.createSpan({ cls: 'spt-page-tab-icon', attr: { 'aria-hidden': 'true' } });
    setIcon(icon, entry.icon);
    button.createSpan({ cls: 'spt-page-tab-label', text: entry.label });
    // General carries setup health's problem count, filled in once it is known.
    if (entry.id === FIRST_PAGE) badge = button.createSpan({ cls: 'spt-page-tab-badge' });
    tabs[entry.id] = button;

    button.addEventListener('click', () => pick(entry.id));
    button.addEventListener('keydown', (event) => {
      const target = pageForKey(index, event.key);
      if (!target) return;
      event.preventDefault();
      pick(target, { focusTab: true });
    });
  });

  const body = root.createDiv({
    cls: 'spt-page-body',
    attr: { role: 'tabpanel', id: PANEL_ID, 'aria-labelledby': `spt-page-tab-${page}` },
  });
  addEscapeStep(body, tabs[page]);
  return { root, list, tabs, body, badge };
}

/**
 * A native setting group (a card) under `el`. `add` builds one setting row in
 * it and marks the row so a redraw can put focus back on the same control.
 * Rows are marked by their place; one that is not always there takes its own
 * `focusKey`, so it never shifts the marks of the others.
 */
function card(SettingGroup, el, heading, key = heading) {
  const group = new SettingGroup(el);
  if (heading) group.setHeading(heading);
  let rows = 0;
  return {
    group,
    add(configure, focusKey) {
      const mark = focusKey || `${key}:${(rows += 1)}`;
      group.addSetting((setting) => {
        configure(setting);
        setting.settingEl.setAttribute('data-spt-focus', mark);
      });
      return this;
    },
  };
}

const FOCUSABLE = 'input, select, textarea, button, [tabindex]';

/**
 * Where focus is inside `containerEl`, as a key a later redraw can find again:
 * the nearest marked element and the control's place among its focusables.
 */
function rememberFocus(containerEl) {
  const doc = containerEl.ownerDocument;
  const active = doc && doc.activeElement;
  if (!active || !containerEl.contains(active) || typeof active.closest !== 'function') return null;
  const marked = active.closest('[data-spt-focus]');
  if (!marked) return null;
  const key = marked.getAttribute('data-spt-focus');
  // Whether the focus ring showed, so putting focus back never adds one after a click.
  const visible = typeof active.matches === 'function' ? active.matches(':focus-visible') : undefined;
  // A row can be focusable itself (Obsidian gives rows a tabindex for its
  // keyboard model), so remember whether the row or a control in it had focus.
  if (active === marked) return { key, index: -1, visible };
  return { key, index: Math.max(0, [...marked.querySelectorAll(FOCUSABLE)].indexOf(active)), visible };
}

/**
 * Focuses the control `memory` names after a redraw, without scrolling. When
 * it is gone, focuses the element marked `fallbackKey`, if one is given.
 */
function restoreFocus(containerEl, memory, fallbackKey) {
  if (!memory || typeof containerEl.querySelector !== 'function') return;
  const find = (key) =>
    [...containerEl.querySelectorAll('[data-spt-focus]')].find((el) => el.getAttribute('data-spt-focus') === key);
  const marked = find(memory.key);
  let target = null;
  if (!marked) target = fallbackKey && find(fallbackKey);
  else if (memory.index < 0) target = marked;
  else target = marked.querySelectorAll(FOCUSABLE)[memory.index] || marked.querySelector(FOCUSABLE);
  if (target) target.focus({ preventScroll: true, focusVisible: memory.visible });
}

/** How the Notes page marks each period's controls (#70). */
const FIELD_SELECTORS = {
  folder: (period) => `[data-spt-folder="${period}"]`,
  format: (period) => `[data-spt-format="${period}"]`,
  enabled: (period) => `[data-spt-focus="toggle:${period}"]`,
};

/**
 * Focuses and scrolls to the Notes control `target` names after a redraw:
 * the period's `field` ('folder', 'format' or 'enabled'), or its switch when
 * that field is not shown (an off period has no folder box). Returns whether
 * a control took focus.
 */
function focusSettingsField(containerEl, { period, field }) {
  if (typeof containerEl.querySelector !== 'function') return false;
  const control = [field, 'enabled']
    .map((name) => containerEl.querySelector(FIELD_SELECTORS[name](period)))
    .find(Boolean);
  if (!control) return false;
  control.focus({ preventScroll: true });
  control.scrollIntoView({ block: 'center' });
  return true;
}

module.exports = {
  SETTINGS_PAGES,
  FIRST_PAGE,
  drawSettingsFrame,
  navRow,
  navBlock,
  card,
  rememberFocus,
  restoreFocus,
  focusSettingsField,
};
