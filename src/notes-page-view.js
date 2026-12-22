'use strict';

// The settings tab's Notes page (#70): one native row per period (switch,
// folder, filename format), then the sections grid, sections as rows and only
// the periods that are on as columns, with a grey sample under each section.
// Its look lives in styles.css (ADR-0003).
//
// Part of the Obsidian adapter: it is handed `SettingGroup` and uses
// Obsidian's DOM helpers, but never imports `obsidian` itself. What a row says,
// which sections a period can have, which sections are add-ons and what each
// sample shows all come from the engine.

const { PERIODS, PERIOD_LABELS, DEFAULT_FORMATS, SECTION_ADD_ONS } = require('./engine.js');
const { card } = require('./settings-frame-view.js');

/** Each period's column heading in the grid. */
const PERIOD_SHORT = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

/**
 * Draws the Notes page into `body`.
 *
 * Typing in a folder or format box saves and updates only that row's line and
 * warning (and, through `persist`, setup health): the page is never redrawn,
 * so focus stays in the box. A period switch redraws the page, since it adds
 * or removes the row's boxes and the period's grid column.
 *
 * @param {object} options
 * @param {Function} options.SettingGroup  Obsidian's `SettingGroup`
 * @param {object} options.engine  the plugin's engine
 * @param {object} options.settings  the live plugin settings, edited in place
 * @param {Record<string, string>} options.sectionLabels  each section's visible name, in block order
 * @param {(mutate: () => void) => Promise<void>} options.persist  applies `mutate` at once, then saves
 *   and refreshes setup health
 * @param {() => void} options.redraw  redraws the page
 * @param {(period: string, section: string, on: boolean) => void} [options.onSectionChange]
 *   told when a grid box is ticked or cleared
 * @returns {{showColumn: (period: string) => void}} tints the grid column of
 *   the period the note preview shows
 */
function drawNotesPage(body, options) {
  drawPeriodRows(body, options);
  return drawSectionsGrid(body, options);
}

function drawPeriodRows(body, { SettingGroup, engine, settings, persist, redraw }) {
  const rows = card(SettingGroup, body, 'Where notes live', 'periods');
  for (const period of PERIODS) {
    const config = settings.periods[period];
    rows.add((setting) => {
      setting.setName(PERIOD_LABELS[period]).setClass('spt-period-row');
      let folderEl = null;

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
            .setValue(config.folder)
            .onChange((value) => {
              const saved = persist(() => {
                config.folder = value.trim();
              });
              refresh();
              return saved;
            });
          if (folderEl) {
            folderEl.addClass('spt-period-folder');
            folderEl.setAttr('aria-label', `${PERIOD_SHORT[period]} folder`);
            folderEl.setAttr('data-spt-folder', period);
          }
        });
        setting.addText((text) => {
          text
            .setPlaceholder(DEFAULT_FORMATS[period])
            .setValue(config.format)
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
            text.inputEl.setAttr('aria-label', `${PERIOD_SHORT[period]} filename format`);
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
}

function drawSectionsGrid(body, { SettingGroup, engine, settings, sectionLabels, persist, onSectionChange = () => {} }) {
  const columns = PERIODS.filter((period) => settings.periods[period].enabled === true);
  const columnCells = Object.fromEntries(columns.map((period) => [period, []]));
  const showColumn = (shown) => {
    for (const [period, cells] of Object.entries(columnCells)) {
      for (const cell of cells) cell.toggleClass('is-shown', period === shown);
    }
  };
  if (columns.length === 0) return { showColumn };

  const applicable = Object.fromEntries(columns.map((period) => [period, engine.applicableSections(period)]));
  const sections = Object.keys(sectionLabels).filter((section) =>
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
    columnCells[period].push(head.createEl('th', { text: PERIOD_SHORT[period], attr: { scope: 'col' } }));
  }

  const boxes = [];
  const paintAddOns = () => {
    for (const { box, cell, period, section } of boxes) {
      const parent = SECTION_ADD_ONS[section];
      if (!parent) continue;
      // An add-on shows nothing while what it adds to is off.
      const off = settings.periods[period].sections[parent] !== true;
      cell.toggleClass('spt-grid-off', off);
      box.disabled = off;
      cell.setAttr('title', off ? `Turn on ${sectionLabels[parent]} first` : '');
    }
  };

  const rows = table.createEl('tbody');
  for (const section of sections) {
    const row = rows.createEl('tr', { cls: SECTION_ADD_ONS[section] ? ['spt-grid-add-on'] : [] });
    const name = row.createEl('th', { attr: { scope: 'row' } });
    name.createDiv({ cls: 'spt-grid-name', text: sectionLabels[section] });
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
          'aria-label': `${sectionLabels[section]} in ${period} notes`,
          'data-spt-period': period,
          'data-spt-section': section,
        },
      });
      box.checked = settings.periods[period].sections[section] === true;
      // Only `change`: a click also fires `input`, and one tick is one change.
      box.addEventListener('change', () => {
        const on = box.checked === true;
        // persist applies the change at once, so the preview can draw it
        // while the save is still under way.
        const saved = persist(() => {
          settings.periods[period].sections[section] = on;
        });
        paintAddOns();
        onSectionChange(period, section, on);
        return saved;
      });
      boxes.push({ box, cell, period, section });
    }
  }
  paintAddOns();

  grid.group.listEl.createDiv({
    cls: 'spt-grid-note',
    text: 'A dot means that kind of note cannot have the section.',
  });
  return { showColumn };
}

module.exports = {
  PERIOD_SHORT,
  drawNotesPage,
};
