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
//
// Change feedback (#72): a ticked section's part glows and stays marked, a
// cleared one is struck out in red and fades. Every change and draw goes
// through one queue, so rapid clicks never lose a strike-out or mark the
// wrong note, and a pane no longer on the page drops its queued work.
//
// Example fallback (#73): a change the shown view's section list lacks (own
// hours without it, such as no focus sessions yesterday) switches the preview
// to Example, which shows every section, and a warning under the data switch
// says why until the next change or view pick.

import { PERIODS, PERIOD_SHORT_LABELS, PREVIEW_VIEWS, SECTION_LABELS, periodsOn } from './engine.ts';
import type { Engine } from './engine.ts';
import type { NotePreview, PreviewOptions, PreviewView } from './preview.ts';
import type { NothingReason } from './render.ts';
import type { SectionKey } from './sections.ts';
import type { Period, PluginSettings } from './settings.ts';
import { card, navBlock } from './settings-frame-view.ts';
import type { SetIcon, SettingGroupClass } from './settings-frame-view.ts';
import { glow } from './notes-page-view.ts';

/** What the two switches have picked. */
export interface PreviewState {
  period: Period | null;
  view: PreviewView;
}

interface NotePreviewOptions {
  SettingGroup: SettingGroupClass;
  engine: Engine;
  /** the live plugin settings */
  settings: PluginSettings;
  /** what is picked; edited in place */
  state: PreviewState;
  /** renders into `el` */
  renderMarkdown: (markdown: string, el: HTMLElement) => Promise<void>;
  setIcon: SetIcon;
  /** told which period's note is shown */
  onShow?: (period: Period) => void;
}

type SwitchId = 'period' | 'view';

/** Where a switch's pill sits, as an animation keyframe. */
type PillPlace = { transform: string; width: string };

const EASING = 'cubic-bezier(.2,.8,.2,1)';
const PILL_MS = 380;
const SLIDE_MS = 400;
const SLIDE_PX = 36;
/** A struck-out part stays fully visible for the first third, then fades. */
const GONE_MS = 900;
const GONE_REDUCED_MS = 250;
/** Room left above a part scrolled to, so the line before it still shows. */
const SCROLL_MARGIN_PX = 28;

/** What the card says in place of the block when the note gets none. */
const NOTHING_TEXT: Record<NothingReason, string> = {
  'no-section-on': 'Nothing is turned on, so this note gets no block.',
  'nothing-to-show': 'The sections turned on have nothing to show, so this note gets no block.',
};

/** A fresh preview state: no period picked yet, Example. The tab keeps it while Settings stays open. */
export function createPreviewState(): PreviewState {
  return { period: null, view: 'example' };
}

function prefersReducedMotion(el: HTMLElement): boolean {
  const win = (el.ownerDocument && el.ownerDocument.defaultView) || globalThis;
  return Boolean(win && typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class NotePreviewView {
  engine: Engine;
  setIcon: SetIcon;
  settings: PluginSettings;
  state: PreviewState;
  renderMarkdown: NotePreviewOptions['renderMarkdown'];
  onShow: (period: Period) => void;
  queue: Promise<unknown>;
  generation: number;
  shownPeriod: Period | null;
  shown: NotePreview | null;
  block: HTMLElement | null;
  marked: { period: Period; section: SectionKey } | null;
  lit: SectionKey | null;
  pillAt: Partial<Record<SwitchId, PillPlace>>;
  periodBar: HTMLElement;
  viewBar: HTMLElement;
  whyEl: HTMLElement;
  pageBox: HTMLElement;
  footEl: HTMLElement;
  page: HTMLElement | null;

  /** Builds the card under `body`, the page body; call `draw()` to fill it. */
  constructor(
    body: HTMLElement,
    { SettingGroup, engine, settings, state, renderMarkdown, setIcon, onShow = () => {} }: NotePreviewOptions,
  ) {
    this.engine = engine;
    this.setIcon = setIcon;
    this.settings = settings;
    this.state = state;
    this.renderMarkdown = renderMarkdown;
    this.onShow = onShow;
    this.queue = Promise.resolve();
    this.generation = 0;
    this.shownPeriod = null;
    this.shown = null;
    this.block = null;
    // The last change's part, marked until the next change.
    this.marked = null;
    // The section whose grid row the pointer or focus is on, lit in the note.
    this.lit = null;
    this.pillAt = {};

    const group = card(SettingGroup, body, 'Preview', 'preview').group;
    group.addClass('spt-preview-card');
    this.periodBar = group.headerEl.createDiv({ cls: 'spt-preview-periods' });
    // The card's header and body are keyboard blocks (#74), so Escape from a
    // switch or the note lands on the card.
    group.headerEl.setAttr('tabindex', '-1');
    const bodyBlock = navBlock(group.listEl);
    const wrap = bodyBlock.createDiv({ cls: 'spt-preview' });
    // The card is no up or down arrow stop (#74), but Obsidian would send the
    // down arrow from it to the page's first row.
    for (const block of [group.headerEl, bodyBlock]) {
      block.addEventListener('keydown', (event) => {
        if (event.target === block && ['ArrowDown', 'j'].includes(event.key)) event.preventDefault();
      });
    }
    this.viewBar = wrap.createDiv({ cls: 'spt-preview-views' });
    this.whyEl = wrap.createDiv({ cls: 'spt-preview-why', attr: { role: 'status', 'aria-live': 'polite' } });
    this.pageBox = wrap.createDiv({ cls: 'spt-preview-pagebox' });
    this.footEl = wrap.createDiv({ cls: 'spt-preview-foot' });
    this.page = null;
  }

  /** The periods that are on, in order: the period switch lists only these. */
  periods(): Period[] {
    return periodsOn(this.settings);
  }

  /**
   * Runs `job` after every earlier one: draws never overlap, so a later
   * change (#72) always lands on the note drawn before it.
   */
  enqueue(job: () => unknown): Promise<unknown> {
    this.queue = this.queue
      .then(() => (this.live() ? job() : null))
      .catch((error) => console.error('Super Productive Time: preview', error));
    return this.queue;
  }

  /** Whether the card is still on the page: a redraw of the tab replaces it, and the old one goes quiet. */
  live(): boolean {
    return this.pageBox.isConnected !== false;
  }

  /**
   * A grid box was ticked (`on`) or cleared: show `period`'s note and its
   * part going in or out. The grid has already applied the change.
   */
  changed(period: Period, section: SectionKey, on: boolean): Promise<unknown> {
    return this.enqueue(() => this.applyChange(period, section, on));
  }

  async applyChange(period: Period, section: SectionKey, on: boolean): Promise<void> {
    this.marked = null;
    this.say(null);
    if (this.periods().includes(period)) this.state.period = period;

    if (!on) {
      // The note as it was, with the part struck out; then the note without it.
      if (!(await this.drawNow({ stillOn: section }))) return;
      if (!this.shows(section) && !(await this.cannotShow(period, section, on))) return;
      const parts = this.partsOf(section);
      if (parts.length > 0) await this.strike(parts);
      await this.drawNow();
      return;
    }

    if (!(await this.drawNow())) return;
    if (!this.shows(section) && !(await this.cannotShow(period, section, on))) return;
    const parts = this.partsOf(section);
    if (parts.length === 0) return;
    this.marked = { period, section };
    this.mark(parts);
    for (const part of parts) glow(part, { ring: part.tagName === 'STRONG' });
    this.scrollTo(parts[0]!);
  }

  /** Whether the note shown has `section`, by `notePreview`'s section list. */
  shows(section: SectionKey): boolean {
    return Boolean(this.shown && this.shown.sections.includes(section));
  }

  /**
   * The note shown cannot show `section` (own hours without it, such as no
   * focus sessions yesterday): switch to Example, say why, and redraw it (as
   * it was, for a cleared box). Returns whether the redrawn note is shown.
   * Example itself shows every section that can be ticked, so it has nowhere
   * else to go.
   */
  async cannotShow(period: Period, section: SectionKey, on: boolean): Promise<boolean> {
    if (this.state.view === 'example' || !this.shown) return false;
    const from = this.shown.label;
    const what = SECTION_LABELS[section] || section;
    this.state.view = 'example';
    this.say(
      on
        ? `${from} has no ${what} to show, so the preview switched to Example.`
        : `${from} has no ${what} to show, so the preview switched to Example to show it being removed.`,
    );
    return this.drawNow(on ? {} : { stillOn: section });
  }

  /** Shows `text` as the warning under the data switch, or clears it (`null`). */
  say(text: string | null): void {
    this.whyEl.empty();
    if (!text) return;
    this.setIcon(this.whyEl.createSpan({ cls: 'spt-preview-why-icon' }), 'alert-circle');
    this.whyEl.createSpan({ text });
  }

  /** The elements of `section`'s part in the note shown, as `notePreview` places it. */
  partsOf(section: SectionKey): HTMLElement[] {
    const part = this.shown && this.shown.parts && this.shown.parts[section];
    const block = this.block;
    if (!part || !block || typeof block.querySelectorAll !== 'function') return [];
    if (part.kind === 'stat') {
      // Stats are the bold runs of the stat lines: never bold text in the
      // heading or in a table.
      const stats = [...block.querySelectorAll('strong')].filter(
        (el) => !el.closest('table, h1, h2, h3, h4, h5, h6'),
      );
      return stats[part.index] ? [stats[part.index]!] : [];
    }
    const table = block.querySelectorAll('table')[part.index];
    if (!table) return [];
    if (part.kind === 'table') return [table];
    return [...table.querySelectorAll('tr')].map((row) => row.children[part.column]).filter(Boolean) as HTMLElement[];
  }

  /**
   * Lights `section`'s part in the note shown while its grid row has the
   * pointer or focus; `null` puts the light out. A redrawn note keeps it.
   */
  light(section: SectionKey | null): void {
    this.lit = section;
    this.paintLight();
  }

  paintLight(): void {
    const block = this.block;
    if (!block || typeof block.querySelectorAll !== 'function') return;
    for (const el of block.querySelectorAll('.spt-preview-lit')) el.removeClass('spt-preview-lit');
    if (this.lit) for (const part of this.partsOf(this.lit)) part.addClass('spt-preview-lit');
  }

  /** Marks the last change's part until the next change. */
  mark(parts: readonly HTMLElement[]): void {
    for (const part of parts) part.addClass('spt-preview-mark');
  }

  /** Strikes `parts` out in red at once, fades them, and waits until they are gone. */
  async strike(parts: readonly HTMLElement[]): Promise<void> {
    this.scrollTo(parts[0]!);
    const reduced = prefersReducedMotion(parts[0]!);
    for (const part of parts) {
      part.addClass('spt-preview-gone');
      if (!reduced && typeof part.animate === 'function') {
        part.animate([{ opacity: 1 }, { opacity: 1, offset: 0.35, easing: 'ease-in' }, { opacity: 0 }], {
          duration: GONE_MS,
          fill: 'forwards',
        });
      }
    }
    await sleep(reduced ? GONE_REDUCED_MS : GONE_MS);
  }

  /** Scrolls the note so `part` is in view: smoothly, or at once with reduced motion. */
  scrollTo(part: HTMLElement): void {
    const page = this.page;
    if (!page || typeof page.scrollTo !== 'function' || typeof part.getBoundingClientRect !== 'function') return;
    const top =
      part.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop - SCROLL_MARGIN_PX;
    page.scrollTo({ top: Math.max(0, top), behavior: prefersReducedMotion(page) ? 'auto' : 'smooth' });
  }

  /** Redraws the card with the current settings and picks. */
  draw(): Promise<unknown> {
    return this.enqueue(() => this.drawNow());
  }

  /** Shows `period`'s note. */
  pickPeriod(period: Period): Promise<unknown> {
    this.state.period = period;
    return this.draw();
  }

  /** Shows `view` of the current note. */
  pickView(view: PreviewView): Promise<unknown> {
    this.say(null);
    this.state.view = view;
    return this.draw();
  }

  /**
   * Draws the picked period's note now (callers queue it). `stillOn` draws it
   * with that section still on: the note as it was before a box was cleared.
   * Returns whether this draw is the one shown.
   */
  async drawNow({ stillOn = null }: PreviewOptions = {}): Promise<boolean> {
    const periods = this.periods();
    if (periods.length === 0) return false;
    const generation = (this.generation += 1);
    if (!periods.includes(this.state.period!)) this.state.period = periods[0]!;
    const period = this.state.period!;

    const previews = await this.engine.notePreviews(period, { stillOn });
    if (generation !== this.generation) return false;
    if (!previews[this.state.view] || !previews[this.state.view].available) this.state.view = 'example';
    const preview = previews[this.state.view];

    this.drawSwitch(
      this.periodBar,
      'period',
      periods.map((key) => [key, PERIOD_SHORT_LABELS[key]]),
      period,
      (key) => this.pickPeriod(key),
    );
    this.drawSwitch(
      this.viewBar,
      'view',
      PREVIEW_VIEWS.filter((view) => previews[view].available).map((view) => [view, previews[view].label]),
      this.state.view,
      (key) => this.pickView(key),
    );

    // The next note is built detached, off the page, and put in only if it is
    // still the current draw, so the card never shows half a note; a newer
    // draw drops this one.
    const next = this.pageBox.ownerDocument.createElement('div');
    next.addClass('spt-preview-page');
    // One Tab stop (#74), which the arrow keys scroll.
    next.setAttr('tabindex', '0');
    next.createDiv({ cls: 'spt-preview-path', text: preview.path });
    next.createDiv({ cls: 'spt-preview-title', text: preview.title });
    const block = next.createDiv({ cls: ['spt-preview-block', 'markdown-rendered'] });
    if (preview.nothing) {
      block.createDiv({ cls: 'spt-preview-empty', text: NOTHING_TEXT[preview.nothing] });
    } else {
      await this.renderMarkdown(preview.markdown, block);
    }
    if (generation !== this.generation) return false;
    // The note is one Tab stop, so nothing in it is another.
    if (typeof block.querySelectorAll === 'function') {
      for (const link of block.querySelectorAll('a')) link.setAttr('tabindex', '-1');
    }

    const previous = this.shownPeriod;
    // The same note keeps its place; another note starts at its top.
    const keep = previous === period && this.page ? this.page.scrollTop : 0;
    if (this.page) this.page.remove();
    this.pageBox.appendChild(next);
    if (keep) next.scrollTop = keep;
    this.page = next;
    this.block = block;
    this.shown = preview;
    this.shownPeriod = period;
    if (this.marked && this.marked.period === period) this.mark(this.partsOf(this.marked.section));
    this.paintLight();
    this.footEl.setText(
      this.state.view === 'example'
        ? 'Example: a made-up full period, the same for everyone.'
        : 'Built from your own tracked hours.',
    );
    if (previous && previous !== period) this.slideIn(next, PERIODS.indexOf(period) > PERIODS.indexOf(previous));
    this.onShow(period);
    return true;
  }

  /**
   * A segmented switch in `bar`: one button per `[key, label]`, the picked
   * one pressed and under the pill. Focus stays on the option that had it.
   */
  drawSwitch<Key extends string>(
    bar: HTMLElement,
    id: SwitchId,
    items: readonly (readonly [Key, string])[],
    picked: Key,
    pick: (key: Key) => void,
  ): void {
    const doc = bar.ownerDocument;
    const active = doc && doc.activeElement;
    const focused =
      active && typeof bar.contains === 'function' && bar.contains(active) ? active.getAttribute('data-spt-option') : null;
    bar.empty();
    const group = bar.createDiv({ cls: 'spt-switch' });
    let pressed: HTMLElement | null = null;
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
  placePill(group: HTMLElement, pressed: HTMLElement, id: SwitchId): void {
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
  slideIn(page: HTMLElement, fromRight: boolean): void {
    if (typeof page.animate !== 'function' || prefersReducedMotion(page)) return;
    const offset = `translateX(${fromRight ? SLIDE_PX : -SLIDE_PX}px)`;
    page.animate([{ opacity: 0, transform: offset }, { opacity: 1, transform: 'none' }], {
      duration: SLIDE_MS,
      easing: EASING,
    });
  }
}
