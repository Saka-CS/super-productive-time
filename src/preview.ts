// The note preview (glossary: Note preview) and the sample lines under each
// section of the settings tab's sections grid.
//
// Read-only view models: they read the settings and render through the real
// renderer, but never write a note, the snapshot or the settings. The Example
// view renders the shipped Example snapshot at its fixed reference dates and
// clock, so it is independent of the person's own hours and of today.

import type moment from 'moment';
import { readCalendarConfiguration } from './calendar.ts';
import type { CalendarConfiguration } from './calendar.ts';
import type { EngineEnv } from './env.ts';
import { readSnapshot } from './snapshot.ts';
import type { StoredSnapshot } from './snapshot.ts';
import { UNIT_BY_PERIOD, basenameOf, periodDaysAt, periodNotePath, withoutExtension } from './periods.ts';
import { SECTION_ADD_ONS, applicableSections, renderPeriod } from './render.ts';
import type { NothingReason, NothingToShow, RenderedBlock, SectionParts } from './render.ts';
import type { SectionKey } from './sections.ts';
import { PERIODS } from './settings.ts';
import type { Period, PeriodSettings, PluginSettings } from './settings.ts';
import { EXAMPLE_REFERENCE_DATES, EXAMPLE_NOW, exampleSnapshot } from './example.ts';

/** The views of the note preview, in the order the data switch lists them. */
export const PREVIEW_VIEWS = ['example', 'last', 'soFar'] as const;

export type PreviewView = (typeof PREVIEW_VIEWS)[number];

/** What a period's note would get, in one view. Everything is empty when it is unavailable. */
export interface NotePreview {
  period: Period;
  view: PreviewView;
  /** what the data switch calls the view */
  label: string;
  available: boolean;
  title: string;
  path: string;
  /** why the note gets no hours block; null when it gets one, or when the view is unavailable */
  nothing: NothingReason | null;
  /** the block without its markers; empty when there is none */
  markdown: string;
  /** the sections that actually appear in it, in block order */
  sections: SectionKey[];
  /**
   * where each of them sits in the rendered block: `{kind: 'stat', index}` is
   * the index-th bold stat, `{kind: 'table', index}` the index-th table and
   * `{kind: 'column', index, column}` one column of the index-th table
   */
  parts: SectionParts;
}

/** How a preview is drawn. */
export interface PreviewOptions {
  /**
   * a section to draw as if it were still on (a box just cleared), so the note
   * can be shown as it was; the settings are not changed
   */
  stillOn?: SectionKey | null;
}

/** The sample under one section of the grid, and the period it is rendered for. */
export interface SectionSample {
  period: Period;
  text: string;
}

/** Each period's labels for Last and So far. */
const OWN_VIEW_LABELS: Record<Period, Record<Exclude<PreviewView, 'example'>, string>> = {
  daily: { last: 'Yesterday', soFar: 'Today' },
  weekly: { last: 'Last week', soFar: 'This week so far' },
  monthly: { last: 'Last month', soFar: 'This month so far' },
  quarterly: { last: 'Last quarter', soFar: 'This quarter so far' },
  yearly: { last: 'Last year', soFar: 'This year so far' },
};

/** What the data switch calls `view` on `period`'s note. */
function viewLabel(period: Period, view: PreviewView): string {
  return view === 'example' ? 'Example' : OWN_VIEW_LABELS[period][view];
}

/** The settings with `period`'s sections replaced by `sections` (others untouched). */
function withSections(settings: PluginSettings, period: Period, sections: PeriodSettings['sections']): PluginSettings {
  const periods = { ...settings.periods, [period]: { ...settings.periods[period], sections } };
  return { ...settings, periods };
}

/** The settings with `section` of `period` on, when a section is named; `settings` itself otherwise. */
function withStillOn(settings: PluginSettings, period: Period, section: SectionKey | null): PluginSettings {
  if (!section) return settings;
  const sections = { ...settings.periods[period].sections, [section]: true };
  return withSections(settings, period, sections);
}

/** The Example rendering of `period` under `settings`, and its reference date. */
function renderExample(
  calendar: CalendarConfiguration,
  settings: PluginSettings,
  period: Period,
): { rendered: RenderedBlock | NothingToShow; date: moment.Moment } {
  const date = calendar.moment(EXAMPLE_REFERENCE_DATES[period], 'YYYY-MM-DD', true);
  const rendered = renderPeriod(
    { period, days: periodDaysAt(period, date) },
    exampleSnapshot(),
    settings,
    { calendar, now: calendar.moment(EXAMPLE_NOW, 'YYYY-MM-DDTHH:mm:ss', true) },
  );
  return { rendered, date };
}

/**
 * The title and path the note name (glossary: Note name) of the period holding
 * `date` gives. Both are empty without a filename format.
 */
function titleAndPath(
  calendar: CalendarConfiguration,
  period: Period,
  date: moment.Moment,
): { title: string; path: string } {
  const config = calendar.periods[period];
  if (!config.format.trim()) return { title: '', path: '' };
  const path = periodNotePath(period, config.folder, config.format, date);
  return { title: withoutExtension(basenameOf(path)), path };
}

/** One view of `period`'s note, from an already read snapshot (null when there is none). */
function previewOf(
  calendar: CalendarConfiguration,
  settings: PluginSettings,
  period: Period,
  view: PreviewView,
  snapshot: StoredSnapshot | null,
): NotePreview {
  const label = viewLabel(period, view);
  const empty = { period, view, label, nothing: null, markdown: '', sections: [], parts: {} };
  const shownAs = (rendered: RenderedBlock | NothingToShow, date: moment.Moment): NotePreview => {
    const note = { ...empty, available: true, ...titleAndPath(calendar, period, date) };
    if (rendered.nothing) return { ...note, nothing: rendered.nothing };
    return { ...note, markdown: rendered.body, sections: rendered.sections, parts: rendered.parts };
  };
  if (view === 'example') {
    const { rendered, date } = renderExample(calendar, settings, period);
    return shownAs(rendered, date);
  }
  if (!snapshot) return { ...empty, available: false, title: '', path: '' };
  const now = calendar.now();
  const date = view === 'last' ? now.clone().subtract(1, UNIT_BY_PERIOD[period]) : now.clone();
  return shownAs(renderPeriod({ period, days: periodDaysAt(period, date) }, snapshot, settings, { calendar, now }), date);
}

/**
 * What `period`'s note would get under the current settings, in `view`:
 * `example` (the shipped Example at its reference date), `last` (the period
 * before the current one) or `soFar` (the current period up to now). Last and
 * So far read the hours snapshot and are unavailable without one.
 */
export async function notePreview(
  env: EngineEnv,
  period: Period,
  view: PreviewView,
  { stillOn = null }: PreviewOptions = {},
): Promise<NotePreview> {
  if (!PERIODS.includes(period)) throw new Error(`unknown period ${period}`);
  if (!PREVIEW_VIEWS.includes(view)) throw new Error(`unknown preview view ${view}`);
  const calendar = readCalendarConfiguration(env);
  const settings = withStillOn(env.settings(), period, stillOn);
  const snapshot = view === 'example' ? null : (await readSnapshot(env)).snapshot;
  return previewOf(calendar, settings, period, view, snapshot);
}

/**
 * Every view of `period`'s note at once, keyed by view in `PREVIEW_VIEWS`
 * order, from a single read of the hours snapshot: what the preview card
 * draws each time. Same views and `stillOn` as `notePreview`.
 */
export async function notePreviews(
  env: EngineEnv,
  period: Period,
  { stillOn = null }: PreviewOptions = {},
): Promise<Record<PreviewView, NotePreview>> {
  if (!PERIODS.includes(period)) throw new Error(`unknown period ${period}`);
  const calendar = readCalendarConfiguration(env);
  const settings = withStillOn(env.settings(), period, stillOn);
  const { snapshot } = await readSnapshot(env);
  return Object.fromEntries(
    PREVIEW_VIEWS.map((view) => [view, previewOf(calendar, settings, period, view, snapshot)]),
  ) as Record<PreviewView, NotePreview>;
}

/**
 * The settings a sample needs: no heading, and only `section` (with what it
 * rides on) on. Share change is a column after the share it compares, so its
 * sample shows the share column whatever the setting.
 */
function sampleSettings(settings: PluginSettings, period: Period, section: SectionKey): PluginSettings {
  // Only the sections `period` can have: the renderer never reads another.
  const sections = {} as PeriodSettings['sections'];
  for (const name of applicableSections(period)) sections[name] = false;
  sections[section] = true;
  if (SECTION_ADD_ONS[section]) sections[SECTION_ADD_ONS[section]] = true;
  const showShare = section === 'shareChange' ? true : settings.showShare;
  return withSections({ ...settings, heading: '', showShare }, period, sections);
}

/** A rendered sample: a stat line without its bold, or a table's header and first row. */
function sampleText(body: string): string {
  const lines = body.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length === 0) return '';
  if (!lines[0]!.startsWith('|')) return lines[0]!.replace(/\*\*/g, '');
  const firstRow = lines.find((line, index) => index > 1 && line.startsWith('|'));
  return firstRow ? `${lines[0]}\n${firstRow}` : lines[0]!;
}

/**
 * The sample under each section of the sections grid: what that section adds
 * to the note (one line, or a table's header and first row on two lines), rendered from the Example under the current decimals and
 * share settings. Each section is sampled in the first of `periods` that can
 * have it (all periods when `periods` is empty or none can).
 *
 * @param periods the periods the grid shows, in order
 */
export function sectionSamples(
  env: EngineEnv,
  periods: readonly Period[] = [],
): Partial<Record<SectionKey, SectionSample>> {
  const calendar = readCalendarConfiguration(env);
  const settings = env.settings();
  const samples: Partial<Record<SectionKey, SectionSample>> = {};
  const order = [...periods.filter((period) => PERIODS.includes(period)), ...PERIODS];
  for (const period of order) {
    for (const section of applicableSections(period)) {
      if (samples[section]) continue;
      const { rendered } = renderExample(calendar, sampleSettings(settings, period, section), period);
      samples[section] = { period, text: rendered.nothing ? '' : sampleText(rendered.body) };
    }
  }
  return samples;
}
