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

/** The keyboard model of the page tabs: the page `key` moves to from `index`, or null. */
function pageForKey(index, key) {
  const last = SETTINGS_PAGES.length - 1;
  const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: last }[key];
  if (next === undefined) return null;
  return SETTINGS_PAGES[(next + SETTINGS_PAGES.length) % SETTINGS_PAGES.length].id;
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
      cls: active ? ['spt-page-tab', 'is-active'] : ['spt-page-tab'],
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
  return { root, list, tabs, body, badge };
}

/**
 * A native setting group (a card) under `el`. `add` builds one setting row in
 * it and marks the row so a redraw can put focus back on the same control.
 */
function card(SettingGroup, el, heading, key = heading) {
  const group = new SettingGroup(el);
  if (heading) group.setHeading(heading);
  let rows = 0;
  return {
    group,
    add(configure) {
      const row = (rows += 1);
      group.addSetting((setting) => {
        configure(setting);
        setting.settingEl.setAttribute('data-spt-focus', `${key}:${row}`);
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
  // A row can be focusable itself (Obsidian gives rows a tabindex for its
  // keyboard model), so remember whether the row or a control in it had focus.
  if (active === marked) return { key, index: -1 };
  return { key, index: Math.max(0, [...marked.querySelectorAll(FOCUSABLE)].indexOf(active)) };
}

/** Focuses the control `memory` names after a redraw, without scrolling. */
function restoreFocus(containerEl, memory) {
  if (!memory || typeof containerEl.querySelector !== 'function') return;
  const marked = [...containerEl.querySelectorAll('[data-spt-focus]')].find(
    (el) => el.getAttribute('data-spt-focus') === memory.key,
  );
  if (!marked) return;
  const target =
    memory.index < 0
      ? marked
      : marked.querySelectorAll(FOCUSABLE)[memory.index] || marked.querySelector(FOCUSABLE);
  if (target) target.focus({ preventScroll: true });
}

const FIELD_ATTRIBUTE = 'data-spt-field';

/**
 * Marks `control` as `period`'s `field` ('enabled', 'folder' or 'format') on
 * the Notes page, so setup health's actions can land on it.
 */
function markSettingsField(control, period, field) {
  control.setAttribute(FIELD_ATTRIBUTE, `${period}:${field}`);
}

/**
 * Focuses and scrolls to the control `target` names after a redraw: the
 * period's `field`, or its switch when that field is not shown. Returns
 * whether a control took focus.
 */
function focusSettingsField(containerEl, { period, field }) {
  if (typeof containerEl.querySelector !== 'function') return false;
  const control = [`${period}:${field}`, `${period}:enabled`]
    .map((key) => containerEl.querySelector(`[${FIELD_ATTRIBUTE}="${key}"]`))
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
  card,
  rememberFocus,
  restoreFocus,
  markSettingsField,
  focusSettingsField,
};
