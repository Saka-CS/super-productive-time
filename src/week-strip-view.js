'use strict';

// The settings tab's week strip (#49): the DOM and keyboard half of the
// weekend picker. It draws what the engine's `weekendStrip()` returns and
// forwards a toggle; order, joins, wording and key meanings all come from the
// engine (weekend.js). Its look lives in styles.css (ADR-0003).
//
// Part of the Obsidian adapter: it is handed an Obsidian `Setting` and uses
// Obsidian's DOM helpers (`createDiv`, `createEl`, `empty`, `setText`), but it
// never imports `obsidian` itself.

const { weekStripKey } = require('./engine.js');

class WeekStripView {
  /**
   * @param {object} setting  the Obsidian `Setting` the strip lives in
   * @param {object} callbacks
   * @param {() => object} callbacks.read  the engine's live strip model
   * @param {(day: number, redraw: () => void) => Promise<void>} callbacks.toggle
   *   switches `day` in or out of the weekend, calls `redraw` once the setting
   *   has changed, and saves
   */
  constructor(setting, { read, toggle }) {
    this.setting = setting;
    this.read = read;
    this.toggle = toggle;
    this.strip = setting.infoEl.createDiv({
      cls: 'spt-week-strip',
      attr: { role: 'group', 'aria-label': 'Weekend days' },
    });
    this.note = setting.infoEl.createDiv({ cls: ['spt-week-strip-note', 'setting-item-description'] });
    this.buttons = [];
    this.focus = 0;
    this.draw();
  }

  /** Redraws the strip, description and note from the live settings. */
  draw({ refocus = false } = {}) {
    const model = this.read();

    this.setting.setDesc(model.description);
    this.note.setText(model.note || '');
    this.strip.empty();
    this.buttons = model.cells.map((cell, index) => {
      const cls = ['spt-week-day'];
      if (cell.weekend) cls.push('is-weekend');
      if (cell.joinsPrevious) cls.push('joins-previous');
      if (cell.joinsNext) cls.push('joins-next');
      const button = this.strip.createEl('button', {
        cls,
        attr: {
          type: 'button',
          'aria-label': cell.long,
          'aria-pressed': String(cell.weekend),
          tabindex: index === this.focus ? '0' : '-1',
        },
      });
      button.createSpan({ cls: 'spt-week-day-name', text: cell.short, attr: { 'aria-hidden': 'true' } });
      button.createSpan({ cls: 'spt-week-day-mark', attr: { 'aria-hidden': 'true' } });
      button.addEventListener('click', () => this.toggleAt(index));
      button.addEventListener('keydown', (event) => this.keydown(event, index));
      return { button, day: cell.day };
    });
    if (refocus) this.buttons[this.focus].button.focus();
  }

  toggleAt(index) {
    this.focus = index;
    return this.toggle(this.buttons[index].day, () => this.draw({ refocus: true }));
  }

  keydown(event, index) {
    const action = weekStripKey(index, event.key, { rtl: isRightToLeft(this.strip) });
    if (!action) return undefined;
    event.preventDefault();
    if (action.toggle) return this.toggleAt(index);

    this.focus = action.focus;
    this.buttons.forEach(({ button }, position) =>
      button.setAttribute('tabindex', position === action.focus ? '0' : '-1'),
    );
    this.buttons[action.focus].button.focus();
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

module.exports = { WeekStripView };
