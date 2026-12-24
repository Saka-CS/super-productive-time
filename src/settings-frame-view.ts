// The types for looping over DOM lists, for the whole program: the sample
// plugin's compiler options lack them (ADR-0003).
/// <reference lib="dom.iterable" />

// The settings tab's frame (#68): three pages, General, Notes and Display,
// picked with underline tabs that stay at the top while the page scrolls, and
// the native setting groups (cards) the pages are built from. Its look lives
// in styles.css (ADR-0003).
//
// Part of the Obsidian adapter: it uses Obsidian's DOM helpers (`createDiv`,
// `createEl`) and is handed `SettingGroup` and `setIcon`, but it never loads
// `obsidian` itself, only its types. Which page shows is the tab's business, not the
// settings': Settings always opens on General.

import type { Setting, SettingGroup } from 'obsidian';
import type { Period } from './settings.ts';

declare global {
  /** Whether focusing shows the focus ring; the compiler's DOM types lack it. */
  interface FocusOptions {
    focusVisible?: boolean | undefined;
  }
}

/** Obsidian's `setIcon`. */
export type SetIcon = (el: HTMLElement, icon: string) => void;

/** Obsidian's `SettingGroup` class, handed in by the adapter. */
export type SettingGroupClass = typeof SettingGroup;

export const SETTINGS_PAGES = [
  { id: 'general', label: 'General', icon: 'gauge' },
  { id: 'notes', label: 'Notes', icon: 'notebook-pen' },
  { id: 'display', label: 'Display', icon: 'palette' },
] as const;

export type SettingsPage = (typeof SETTINGS_PAGES)[number]['id'];

export const FIRST_PAGE = SETTINGS_PAGES[0].id;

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
export function navRow(el: HTMLElement): HTMLDivElement {
  return el.createDiv({ cls: ['setting-item', 'spt-nav'], attr: { tabindex: '-1' } });
}

/** A wrapper under `el` that Tab enters and Escape returns to, but the arrows pass by. */
export function navBlock(el: HTMLElement): HTMLDivElement {
  return el.createDiv({ cls: [...BLOCK_CLASSES, 'spt-nav'], attr: { tabindex: '-1' } });
}

/** The keyboard model of the page tabs: the page `key` moves to from `index`, or null. */
function pageForKey(index: number, key: string): SettingsPage | null {
  const last = SETTINGS_PAGES.length - 1;
  const next = ({ ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: last } as Record<string, number | undefined>)[key];
  if (next === undefined) return null;
  return SETTINGS_PAGES[(next + SETTINGS_PAGES.length) % SETTINGS_PAGES.length]!.id;
}

/**
 * Escape's extra step (#74): from a row or card to the current page tab.
 * Obsidian acts first: from a control it climbs to the row and prevents the
 * default, which is left alone; from a row it has just moved to the sidebar,
 * which this overrides.
 */
function addEscapeStep(body: HTMLElement, currentTab: HTMLElement): void {
  body.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (!(event.target as Element).matches('.setting-item')) return;
    event.preventDefault();
    currentTab.focus({ preventScroll: true, focusVisible: true });
  });
}

interface SettingsFrameOptions {
  /** the id of the page shown */
  page: SettingsPage;
  /** shows `page`; `focusTab` puts focus on its tab */
  pick: (page: SettingsPage, options?: { focusTab?: boolean }) => void;
  setIcon: SetIcon;
}

interface SettingsFrame {
  root: HTMLElement;
  list: HTMLElement;
  tabs: Record<SettingsPage, HTMLButtonElement>;
  body: HTMLElement;
  badge: HTMLElement | null;
}

/**
 * Draws the frame into `containerEl`: the tab list, then an empty page body
 * the caller fills (`frame.body`); `frame.tabs` holds each page's tab button
 * and `frame.badge` the empty problem count on General's tab.
 */
export function drawSettingsFrame(
  containerEl: HTMLElement,
  { page, pick, setIcon }: SettingsFrameOptions,
): SettingsFrame {
  const root = containerEl.createDiv({ cls: 'spt-settings' });
  // No aria-label on the list: Obsidian shows any aria-label as a hover
  // tooltip, and it would pop up over every tab. Each tab names itself.
  const list = root.createDiv({ cls: 'spt-page-tabs', attr: { role: 'tablist' } });

  const tabs = {} as Record<SettingsPage, HTMLButtonElement>;
  let badge: HTMLElement | null = null;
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
 * A `SettingGroup` with its header and its list of rows. Obsidian has both
 * elements, but its published types leave them out.
 */
type CardGroup = SettingGroup & { headerEl: HTMLElement; listEl: HTMLElement };

export interface Card {
  group: CardGroup;
  add(configure: (setting: Setting) => void, focusKey?: string): Card;
}

/**
 * A native setting group (a card) under `el`. `add` builds one setting row in
 * it and marks the row so a redraw can put focus back on the same control.
 * Rows are marked by their place; one that is not always there takes its own
 * `focusKey`, so it never shifts the marks of the others.
 */
export function card(SettingGroup: SettingGroupClass, el: HTMLElement, heading: string, key: string = heading): Card {
  const group = new SettingGroup(el) as CardGroup;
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

/** Ends the text in `el` with a "Read more" link to `url`, which opens in the browser. */
export function addReadMore(el: HTMLElement, url: string): void {
  el.appendText(' ');
  el.createEl('a', { text: 'Read more', href: url });
}

const FOCUSABLE = 'a[href], input, select, textarea, button, [tabindex]';

/** The control that had focus, as `rememberFocus` explains it. */
interface FocusMemory {
  /** the marked element's `data-spt-focus` */
  key: string | null;
  /** the control's place among the marked element's focusables; -1 for that element itself */
  index: number;
  /** whether the focus ring showed; undefined when that cannot be told */
  visible: boolean | undefined;
}

/**
 * Where focus is inside `containerEl`, as a key a later redraw can find again:
 * the nearest marked element and the control's place among its focusables.
 */
export function rememberFocus(containerEl: HTMLElement): FocusMemory | null {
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
export function restoreFocus(containerEl: HTMLElement, memory: FocusMemory | null, fallbackKey?: string): void {
  if (!memory || typeof containerEl.querySelector !== 'function') return;
  const find = (key: string | null) =>
    [...containerEl.querySelectorAll<HTMLElement>('[data-spt-focus]')].find((el) => el.getAttribute('data-spt-focus') === key);
  const marked = find(memory.key);
  let target: HTMLElement | null | undefined = null;
  if (!marked) target = fallbackKey ? find(fallbackKey) : null;
  else if (memory.index < 0) target = marked;
  else target = marked.querySelectorAll<HTMLElement>(FOCUSABLE)[memory.index] || marked.querySelector<HTMLElement>(FOCUSABLE);
  if (target) target.focus({ preventScroll: true, focusVisible: memory.visible });
}

/** A period's control on the Notes page. */
export type SettingsField = 'folder' | 'format' | 'enabled';

/** How the Notes page marks each period's controls (#70). */
const FIELD_SELECTORS: Record<SettingsField, (period: Period) => string> = {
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
export function focusSettingsField(
  containerEl: HTMLElement,
  { period, field }: { period: Period; field: SettingsField },
): boolean {
  if (typeof containerEl.querySelector !== 'function') return false;
  const control = ([field, 'enabled'] as const)
    .map((name) => containerEl.querySelector<HTMLElement>(FIELD_SELECTORS[name](period)))
    .find(Boolean);
  if (!control) return false;
  control.focus({ preventScroll: true });
  control.scrollIntoView({ block: 'center' });
  return true;
}
