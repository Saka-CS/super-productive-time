'use strict';

// The note preview card (#71) under the Notes page's sections grid: a period
// switch listing the periods that are on, a data switch (Example, and Last and
// So far when there is an hours snapshot), and the note itself: its path, its
// title and its hours block rendered as Markdown, as `notePreview` gives it.
// Its look lives in styles.css (ADR-0003).
//
// Part of the Obsidian adapter: it is handed `SettingGroup` and a Markdown
// renderer and uses Obsidian's DOM helpers, but never imports `obsidian`
// itself. What the note holds, which views exist and their labels all come
// from the engine.
//
// Motion: each switch's highlight (the pill) is placed synchronously and
// moved with an element animation, and a note of another period slides in.
// Never requestAnimationFrame: Settings is its own window, and the main
// window's frames stop while it is hidden. Reduced motion jumps instead.

const { PERIODS } = require('./engine.js');
const { card } = require('./settings-frame-view.js');
const { PERIOD_SHORT } = require('./notes-page-view.js');

const VIEWS = ['example', 'last', 'soFar'];
const EASING = 'cubic-bezier(.2,.8,.2,1)';
const PILL_MS = 380;
const SLIDE_MS = 400;
const SLIDE_PX = 36;

/** A fresh preview state: no period picked yet, Example. The tab keeps it while Settings stays open. */
function createPreviewState() {
  return { period: null, view: 'example' };
}

function prefersReducedMotion(el) {
  const win = (el.ownerDocument && el.ownerDocument.defaultView) || globalThis;
  return Boolean(win && typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

class NotePreviewView {
  /**
   * Builds the card under `body`; call `draw()` to fill it.
   *
   * @param {HTMLElement} body  the page body the card goes into
   * @param {object} options
   * @param {Function} options.SettingGroup  Obsidian's `SettingGroup`
   * @param {object} options.engine  the plugin's engine
   * @param {object} options.settings  the live plugin settings
   * @param {{period: string|null, view: string}} options.state  what is picked; edited in place
   * @param {(markdown: string, el: HTMLElement) => Promise<void>} options.renderMarkdown  renders into `el`
   * @param {(period: string) => void} [options.onShow]  told which period's note is shown
   */
  constructor(body, { SettingGroup, engine, settings, state, renderMarkdown, onShow = () => {} }) {
    this.engine = engine;
    this.settings = settings;
    this.state = state;
    this.renderMarkdown = renderMarkdown;
    this.onShow = onShow;
    this.queue = Promise.resolve();
    this.generation = 0;
    this.shownPeriod = null;
    this.pillAt = {};

    const group = card(SettingGroup, body, 'Preview', 'preview').group;
    group.addClass('spt-preview-card');
    this.periodBar = group.headerEl.createDiv({ cls: 'spt-preview-periods' });
    const wrap = group.listEl.createDiv({ cls: 'spt-preview' });
    this.viewBar = wrap.createDiv({ cls: 'spt-preview-views' });
    this.pageBox = wrap.createDiv({ cls: 'spt-preview-pagebox' });
    this.footEl = wrap.createDiv({ cls: 'spt-preview-foot' });
    this.page = null;
  }

  /** The periods that are on, in order: the period switch lists only these. */
  periods() {
    return PERIODS.filter((period) => this.settings.periods[period].enabled === true);
  }

  /**
   * Runs `job` after every earlier one: draws never overlap, so a later
   * change (#72) always lands on the note drawn before it.
   */
  enqueue(job) {
    this.queue = this.queue.then(job).catch((error) => console.error('Super Productive Time: preview', error));
    return this.queue;
  }

  /** Redraws the card with the current settings and picks. */
  draw() {
    return this.enqueue(() => this.drawNow());
  }

  /** Shows `period`'s note. */
  pickPeriod(period) {
    this.state.period = period;
    return this.draw();
  }

  /** Shows `view` of the current note. */
  pickView(view) {
    this.state.view = view;
    return this.draw();
  }

  async drawNow() {
    const periods = this.periods();
    if (periods.length === 0) return false;
    const generation = (this.generation += 1);
    if (!periods.includes(this.state.period)) this.state.period = periods[0];
    const period = this.state.period;

    const previews = {};
    for (const view of VIEWS) previews[view] = await this.engine.notePreview(period, view);
    if (generation !== this.generation) return false;
    if (!previews[this.state.view] || !previews[this.state.view].available) this.state.view = 'example';
    const preview = previews[this.state.view];

    this.drawSwitch(
      this.periodBar,
      'period',
      periods.map((key) => [key, PERIOD_SHORT[key]]),
      period,
      (key) => this.pickPeriod(key),
    );
    this.drawSwitch(
      this.viewBar,
      'view',
      VIEWS.filter((view) => previews[view].available).map((view) => [view, previews[view].label]),
      this.state.view,
      (key) => this.pickView(key),
    );

    // The next note is built hidden beside the shown one, then swapped in, so
    // the card never shows half a note; a newer draw drops this one.
    const next = this.pageBox.createDiv({ cls: ['spt-preview-page', 'is-pending'] });
    next.createDiv({ cls: 'spt-preview-path', text: preview.path });
    next.createDiv({ cls: 'spt-preview-title', text: preview.title });
    const block = next.createDiv({ cls: ['spt-preview-block', 'markdown-rendered'] });
    if (this.nothingOn(period)) {
      block.createDiv({ cls: 'spt-preview-empty', text: 'Nothing is turned on, so this note gets no block.' });
    } else {
      await this.renderMarkdown(preview.markdown, block);
    }
    if (generation !== this.generation) {
      next.remove();
      return false;
    }

    const previous = this.shownPeriod;
    if (this.page) this.page.remove();
    next.removeClass('is-pending');
    this.page = next;
    this.block = block;
    this.shownPeriod = period;
    this.footEl.setText(
      this.state.view === 'example'
        ? 'Example: a made-up full period, the same for everyone.'
        : 'Built from your own tracked hours.',
    );
    if (previous && previous !== period) this.slideIn(next, PERIODS.indexOf(period) > PERIODS.indexOf(previous));
    this.onShow(period);
    return true;
  }

  /** Whether `period` has no section turned on at all. */
  nothingOn(period) {
    const sections = this.settings.periods[period].sections;
    return !this.engine.applicableSections(period).some((section) => sections[section] === true);
  }

  /**
   * A segmented switch in `bar`: one button per `[key, label]`, the picked
   * one pressed and under the pill. Focus stays on the option that had it.
   */
  drawSwitch(bar, id, items, picked, pick) {
    const doc = bar.ownerDocument;
    const active = doc && doc.activeElement;
    const focused =
      active && typeof bar.contains === 'function' && bar.contains(active) ? active.getAttribute('data-spt-option') : null;
    bar.empty();
    const group = bar.createDiv({ cls: 'spt-switch' });
    let pressed = null;
    for (const [key, label] of items) {
      const on = key === picked;
      const button = group.createEl('button', {
        text: label,
        cls: on ? ['spt-switch-option', 'is-active'] : ['spt-switch-option'],
        attr: { type: 'button', 'aria-pressed': String(on), 'data-spt-option': key },
      });
      button.addEventListener('click', () => {
        if (key !== picked) pick(key);
      });
      if (on) pressed = button;
      if (key === focused) button.focus({ preventScroll: true });
    }
    if (pressed) this.placePill(group, pressed, id);
  }

  /**
   * Puts the pill under `pressed` at once and, when it was elsewhere before,
   * slides it there. Until it is placed the pressed button wears the
   * highlight itself (no `is-pill-ready`), so an unlaid-out switch still shows
   * what is picked.
   */
  placePill(group, pressed, id) {
    const pill = group.createDiv({ cls: 'spt-switch-pill', attr: { 'aria-hidden': 'true' } });
    if (!pressed.offsetWidth || typeof pill.animate !== 'function') {
      delete this.pillAt[id];
      return;
    }
    const to = { transform: `translateX(${pressed.offsetLeft}px)`, width: `${pressed.offsetWidth}px` };
    const from = this.pillAt[id];
    const moves = from && (from.transform !== to.transform || from.width !== to.width) && !prefersReducedMotion(group);
    pill.animate(moves ? [from, to] : [to, to], {
      duration: moves ? PILL_MS : 0,
      easing: EASING,
      fill: 'forwards',
    });
    this.pillAt[id] = to;
    group.addClass('is-pill-ready');
  }

  /** Slides a note of another period in from the side it lies on. */
  slideIn(page, fromRight) {
    if (typeof page.animate !== 'function' || prefersReducedMotion(page)) return;
    const offset = `translateX(${fromRight ? SLIDE_PX : -SLIDE_PX}px)`;
    page.animate([{ opacity: 0, transform: offset }, { opacity: 1, transform: 'none' }], {
      duration: SLIDE_MS,
      easing: EASING,
    });
  }
}

module.exports = {
  NotePreviewView,
  createPreviewState,
};
