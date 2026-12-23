// The settings tab's Notes page (#70): the import row (#48) while there is a
// source, one native row per period (switch, folder, filename format), then the
// sections grid, sections as rows and only the periods that are on as columns,
// with a grey sample under each section. Its look lives in styles.css
// (ADR-0003).
//
// Part of the Obsidian adapter: it is handed `SettingGroup` and uses
// Obsidian's DOM helpers, but never imports `obsidian` itself. What a row says,
// which sections a period can have, which sections are add-ons and what each
// sample shows all come from the engine.

import {
  PERIODS,
  PERIOD_LABELS,
  PERIOD_SHORT_LABELS,
  DEFAULT_FORMATS,
  SECTION_ADD_ONS,
  SECTION_KEYS,
  SECTION_LABELS,
  periodsOn,
} from './engine.ts';
import type { Engine } from './engine.ts';
import type { ImportSourceEntry } from './import.ts';
import type { SectionKey } from './sections.ts';
import type { Period, PluginSettings } from './settings.ts';
import { card } from './settings-frame-view.ts';
import type { Card, SettingGroupClass } from './settings-frame-view.ts';

interface NotesPageOptions {
  SettingGroup: SettingGroupClass;
  engine: Engine;
  /** the live plugin settings, edited in place */
  settings: PluginSettings;
  /** applies `mutate` at once, then saves and refreshes setup health */
  persist: (mutate: () => void) => Promise<void>;
  /** redraws the page */
  redraw: () => void;
  /** lists the vault's folders under a folder box */
  suggestFolders: (inputEl: HTMLInputElement) => void;
  /** the import sources offered, as the engine last listed them */
  importSources?: ImportSourceEntry[];
  /** opens a source's import dialog; needed once a source is offered */
  openImport?: (id: string) => void;
  /**
   * told when a grid box is ticked or cleared, after the change is applied
   * and the box's cell has started to glow
   */
  onSectionChange?: (period: Period, section: SectionKey, on: boolean) => void;
  /**
   * told which section's grid row the pointer or focus is on, and `null` when
   * it leaves
   */
  onSectionHover?: (section: SectionKey | null) => void;
}

interface SectionsGrid {
  /** tints the grid column of the period the note preview shows */
  showColumn: (period: Period) => void;
}

export interface NotesPage extends SectionsGrid {
  /** redraws the import row alone */
  showImportSources: (sources: ImportSourceEntry[]) => void;
}

/** How long a change's glow holds at full strength, then how long it fades (#72). */
const GLOW_HOLD_MS = 1600;
const GLOW_FADE_MS = 2000;
const GLOW_ID = 'spt-glow';

/**
 * The glow's look, as styles.css defines it on the settings tab
 * (`--spt-glow`, and `--spt-glow-ring` for a ring), or null where it is not
 * defined.
 */
function glowLook(el: HTMLElement, ring: boolean): { backgroundColor: string; boxShadow?: string } | null {
  const win = el.ownerDocument && el.ownerDocument.defaultView;
  if (!win || typeof win.getComputedStyle !== 'function') return null;
  const style = win.getComputedStyle(el);
  const backgroundColor = style.getPropertyValue('--spt-glow').trim();
  if (!backgroundColor) return null;
  const boxShadow = ring ? style.getPropertyValue('--spt-glow-ring').trim() : '';
  return boxShadow ? { backgroundColor, boxShadow } : { backgroundColor };
}

/**
 * Makes `el` glow at once, hold for about 1.6 s, then fade over about 2 s
 * into whatever its own style is then (a lasting mark, a shown column's tint,
 * or nothing). A glow already running on `el` starts over. Its look lives in
 * styles.css; its timing is an element animation here, so no timers and it
 * never waits on a frame of the hidden main window. Colour only, so it also
 * runs with reduced motion. `ring` also draws a halo around `el` (a stat in
 * running text).
 */
export function glow(el: HTMLElement, { ring = false }: { ring?: boolean } = {}): void {
  if (typeof el.animate !== 'function') return;
  if (typeof el.getAnimations === 'function') {
    for (const running of el.getAnimations()) if (running.id === GLOW_ID) running.cancel();
  }
  const lit = glowLook(el, ring);
  if (!lit) return;
  const hold = GLOW_HOLD_MS / (GLOW_HOLD_MS + GLOW_FADE_MS);
  // No last keyframe: the glow fades into the element's own style.
  const animation = el.animate(
    [
      { ...lit, offset: 0 },
      { ...lit, offset: hold, easing: 'ease-in' },
    ],
    { duration: GLOW_HOLD_MS + GLOW_FADE_MS },
  );
  animation.id = GLOW_ID;
}

/**
 * Draws the Notes page into `body`.
 *
 * Typing in a folder or format box saves and updates only that row's line and
 * warning (and, through `persist`, setup health): the page is never redrawn,
 * so focus stays in the box. A period switch redraws the page, since it adds
 * or removes the row's boxes and the period's grid column.
 */
export function drawNotesPage(body: HTMLElement, options: NotesPageOptions): NotesPage {
  const showImportSources = drawPeriodRows(body, options);
  return { ...drawSectionsGrid(body, options), showImportSources };
}

/**
 * The import row (#48) at the top of `rows`: one button per source offered; no
 * row when there is none. Returns a function that draws it again for another
 * list of sources, leaving the other rows as they are.
 */
function drawImportRow(
  rows: Card,
  { importSources = [], openImport }: NotesPageOptions,
): NotesPage['showImportSources'] {
  let rowEl: HTMLElement | null = null;
  const show = (sources: ImportSourceEntry[]) => {
    if (rowEl) rowEl.remove();
    rowEl = null;
    if (sources.length === 0) return;
    rows.add((setting) => {
      setting.setName('Import settings from');
      for (const { id, label } of sources) {
        setting.addButton((button) => button.setButtonText(label).onClick(() => openImport!(id)));
      }
      rowEl = setting.settingEl;
    }, 'import');
    // `add` has just set it, which the compiler cannot see.
    rows.group.listEl.prepend(rowEl!);
  };
  show(importSources);
  return show;
}

function drawPeriodRows(body: HTMLElement, options: NotesPageOptions): NotesPage['showImportSources'] {
  const { SettingGroup, engine, settings, persist, redraw, suggestFolders } = options;
  const rows = card(SettingGroup, body, 'Where notes live', 'periods');
  const showImportSources = drawImportRow(rows, options);
  for (const period of PERIODS) {
    const config = settings.periods[period];
    rows.add((setting) => {
      setting.setName(PERIOD_LABELS[period]).setClass('spt-period-row');
      let folderEl: HTMLInputElement | null = null;

      const refresh = () => {
        const row = engine.periodRow(period);
        setting.setDesc(row.line);
        if (setting.descEl) setting.descEl.toggleClass('spt-text-warn', row.warn);
        if (folderEl) folderEl.toggleClass('spt-input-warn', row.folderWarn);
      };

      // The boxes exist only while the period is on: no dead controls.
      if (config.enabled) {
        setting.addText((text) => {
          folderEl = text.inputEl || null;
          text
            .setPlaceholder('Folder')
            // As saved, unchecked: the text box shows any value as text (#95).
            .setValue(config.folder as string)
            .onChange((value) => {
              const saved = persist(() => {
                config.folder = value.trim();
              });
              refresh();
              return saved;
            });
          if (folderEl) {
            folderEl.addClass('spt-period-folder');
            folderEl.setAttr('aria-label', `${PERIOD_SHORT_LABELS[period]} folder`);
            folderEl.setAttr('data-spt-folder', period);
            suggestFolders(folderEl);
          }
        });
        setting.addText((text) => {
          text
            .setPlaceholder(DEFAULT_FORMATS[period])
            // As saved, unchecked, like the folder.
            .setValue(config.format as string)
            .onChange((value) => {
              const saved = persist(() => {
                config.format = value;
              });
              refresh();
              return saved;
            });
          if (text.inputEl) {
            text.inputEl.addClass('spt-period-format');
            text.inputEl.setAttr('data-spt-format', period);
            text.inputEl.setAttr('aria-label', `${PERIOD_SHORT_LABELS[period]} filename format`);
          }
        });
      }

      setting.addToggle((toggle) => {
        toggle.setValue(config.enabled === true).onChange(async (value) => {
          await persist(() => {
            config.enabled = value;
          });
          redraw();
        });
        if (toggle.toggleEl) {
          toggle.toggleEl.setAttr('aria-label', `Hours block in ${period} notes`);
          // Its own focus key: the boxes that appear before it must not take
          // its place when the redraw puts focus back.
          toggle.toggleEl.setAttr('data-spt-focus', `toggle:${period}`);
        }
      });

      refresh();
    });
  }
  return showImportSources;
}

/** A checkbox of the grid, its cell, and what it switches. */
interface GridBox {
  box: HTMLInputElement;
  cell: HTMLElement;
  period: Period;
  section: SectionKey;
}

function drawSectionsGrid(
  body: HTMLElement,
  { SettingGroup, engine, settings, persist, onSectionChange = () => {}, onSectionHover = () => {} }: NotesPageOptions,
): SectionsGrid {
  const columns = periodsOn(settings);
  // Both records hold only the periods shown, and are read only for those.
  const columnCells = Object.fromEntries(columns.map((period) => [period, []])) as unknown as Record<Period, HTMLElement[]>;
  const showColumn = (shown: Period) => {
    for (const [period, cells] of Object.entries(columnCells)) {
      for (const cell of cells) cell.toggleClass('is-shown', period === shown);
    }
  };
  if (columns.length === 0) return { showColumn };

  const applicable = Object.fromEntries(columns.map((period) => [period, engine.applicableSections(period)])) as Record<
    Period,
    SectionKey[]
  >;
  const sections = SECTION_KEYS.filter((section) =>
    columns.some((period) => applicable[period].includes(section)),
  );
  const samples = engine.sectionSamples(columns);

  const grid = card(SettingGroup, body, 'What each note shows', 'grid');
  grid.group.addClass('spt-grid-card');
  const table = grid.group.listEl
    .createDiv({ cls: 'spt-grid-scroll' })
    .createEl('table', { cls: 'spt-grid' });

  const head = table.createEl('thead').createEl('tr');
  head.createEl('th', { text: 'Section', attr: { scope: 'col' } });
  for (const period of columns) {
    columnCells[period].push(head.createEl('th', { text: PERIOD_SHORT_LABELS[period], attr: { scope: 'col' } }));
  }

  const boxes: GridBox[] = [];
  // A box that would show nothing is disabled, with the engine's hint: an
  // add-on while what it adds to is off, Share change while the share column
  // is hidden.
  const paintBlocked = () => {
    for (const { box, cell, period, section } of boxes) {
      const blocker = engine.sectionBlocker(period, section);
      cell.toggleClass('spt-grid-off', blocker !== null);
      box.disabled = blocker !== null;
      cell.setAttr('title', blocker || '');
    }
  };

  const rows = table.createEl('tbody');
  for (const section of sections) {
    // A keyboard row (#74): see navRow in settings-frame-view.ts.
    const row = rows.createEl('tr', {
      cls: SECTION_ADD_ONS[section] ? ['setting-item', 'spt-grid-add-on'] : ['setting-item'],
      attr: { tabindex: '-1' },
    });
    row.addEventListener('mouseenter', () => onSectionHover(section));
    row.addEventListener('mouseleave', () => onSectionHover(null));
    row.addEventListener('focusin', () => onSectionHover(section));
    row.addEventListener('focusout', () => onSectionHover(null));
    const name = row.createEl('th', { attr: { scope: 'row' } });
    name.createDiv({ cls: 'spt-grid-name', text: SECTION_LABELS[section] });
    if (samples[section] && samples[section].text) {
      name.createEl('code', { cls: 'spt-grid-sample', text: samples[section].text });
    }

    for (const period of columns) {
      const cell = row.createEl('td');
      columnCells[period].push(cell);
      if (!applicable[period].includes(section)) {
        // No checkbox where the period cannot have the section.
        cell.createSpan({ cls: 'spt-grid-none', text: '\u00b7', attr: { 'aria-hidden': 'true' } });
        cell.setAttr('title', `Not available in ${period} notes`);
        continue;
      }
      const box = cell.createEl('input', {
        attr: {
          type: 'checkbox',
          'aria-label': `${SECTION_LABELS[section]} in ${period} notes`,
          'data-spt-period': period,
          'data-spt-section': section,
        },
      });
      box.checked = settings.periods[period].sections[section] === true;
      // Enter ticks or clears the box, as Space does (#74).
      box.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.defaultPrevented || event.repeat) return;
        event.preventDefault();
        box.click();
      });
      // Only `change`: a click also fires `input`, and one tick is one change.
      box.addEventListener('change', () => {
        const on = box.checked === true;
        // persist applies the change at once, so the preview can draw it
        // while the save is still under way.
        const saved = persist(() => {
          settings.periods[period].sections[section] = on;
        });
        paintBlocked();
        // The cell answers the click at once; the preview follows in turn.
        glow(cell);
        onSectionChange(period, section, on);
        return saved;
      });
      boxes.push({ box, cell, period, section });
    }
  }
  paintBlocked();

  grid.group.listEl.createDiv({
    cls: 'spt-grid-note',
    text: 'A dot means that kind of note cannot have the section.',
  });
  return { showColumn };
}
