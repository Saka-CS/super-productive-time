'use strict';

// The note preview (glossary: Note preview) and the sample lines under each
// section of the settings tab's sections grid.
//
// Read-only view models: they read the settings and render through the real
// renderer, but never write a note, the snapshot or the settings. The Example
// view renders the shipped Example snapshot at its fixed reference dates and
// clock, so it is independent of the person's own hours and of today.

const { readCalendarConfiguration } = require('./calendar.js');
const { readSnapshot } = require('./snapshot.js');
const { UNIT_BY_PERIOD, basenameOf, periodDaysAt, periodNotePath } = require('./periods.js');
const { SECTION_ADD_ONS, applicableSections, renderBlockBody } = require('./render.js');
const { PERIODS } = require('./settings.js');
const { EXAMPLE_REFERENCE_DATES, EXAMPLE_NOW, exampleSnapshot } = require('./example.js');

/** The views of the note preview, in the order the data switch lists them. */
const PREVIEW_VIEWS = ['example', 'last', 'soFar'];

/** Each period's labels for Last and So far. */
const OWN_VIEW_LABELS = {
  daily: { last: 'Yesterday', soFar: 'Today' },
  weekly: { last: 'Last week', soFar: 'This week so far' },
  monthly: { last: 'Last month', soFar: 'This month so far' },
  quarterly: { last: 'Last quarter', soFar: 'This quarter so far' },
  yearly: { last: 'Last year', soFar: 'This year so far' },
};

/** What the data switch calls `view` on `period`'s note. */
function viewLabel(period, view) {
  return view === 'example' ? 'Example' : OWN_VIEW_LABELS[period][view];
}

/** The settings with `period`'s sections replaced by `sections` (others untouched). */
function withSections(settings, period, sections) {
  const periods = { ...(settings.periods || {}) };
  periods[period] = { ...(periods[period] || {}), sections };
  return { ...settings, periods };
}

/** The settings with `section` of `period` on, when a section is named; `settings` itself otherwise. */
function withStillOn(settings, period, section) {
  if (!section) return settings;
  const sections = { ...(((settings.periods || {})[period] || {}).sections || {}), [section]: true };
  return withSections(settings, period, sections);
}

/** The Example rendering of `period` under `settings`: {body, sections, date}. */
function renderExample(calendar, settings, period) {
  const date = calendar.moment(EXAMPLE_REFERENCE_DATES[period], 'YYYY-MM-DD', true);
  const rendered = renderBlockBody(
    { period, days: periodDaysAt(period, date) },
    exampleSnapshot(),
    settings,
    { calendar, now: calendar.moment(EXAMPLE_NOW, 'YYYY-MM-DDTHH:mm:ss', true) },
  );
  return { ...rendered, date };
}

/**
 * The note a period's reference date names, by the path a refresh writes:
 * its title and its path. Without a filename format no note is named.
 */
function noteName(calendar, period, date) {
  const config = calendar.periods[period];
  if (!config.format.trim()) return { title: '', path: '' };
  const path = periodNotePath(config.folder, config.format, date);
  return { title: basenameOf(path).replace(/\.md$/i, ''), path };
}

/** One view of `period`'s note, from an already read snapshot (null when there is none). */
function previewOf(calendar, settings, period, view, snapshot) {
  const label = viewLabel(period, view);
  if (view === 'example') {
    const { body, sections, parts, date } = renderExample(calendar, settings, period);
    return { period, view, label, available: true, ...noteName(calendar, period, date), markdown: body, sections, parts };
  }
  if (!snapshot) {
    return { period, view, label, available: false, title: '', path: '', markdown: '', sections: [], parts: {} };
  }
  const now = calendar.now();
  const date = view === 'last' ? now.clone().subtract(1, UNIT_BY_PERIOD[period]) : now.clone();
  const { body, sections, parts } = renderBlockBody({ period, days: periodDaysAt(period, date) }, snapshot, settings, {
    calendar,
    now,
  });
  return { period, view, label, available: true, ...noteName(calendar, period, date), markdown: body, sections, parts };
}

/**
 * What `period`'s note would get under the current settings, in `view`:
 * `example` (the shipped Example at its reference date), `last` (the period
 * before the current one) or `soFar` (the current period up to now). Last and
 * So far read the hours snapshot and are unavailable without one.
 *
 * `stillOn` names a section to draw as if it were still on (a box just
 * cleared), so the note can be shown as it was; the settings are not changed.
 *
 * @returns {Promise<{period: string, view: string, label: string, available: boolean,
 *   title: string, path: string, markdown: string, sections: string[], parts: object}>}
 *   `markdown` is the block without its markers; `sections` are the sections
 *   that actually appear in it, in block order; `parts` says where each of
 *   them sits in the rendered block: `{kind: 'stat', index}` is the index-th
 *   bold stat, `{kind: 'table', index}` the index-th table and
 *   `{kind: 'column', index, column}` one column of the index-th table.
 */
async function notePreview(env, period, view, { stillOn = null } = {}) {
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
 *
 * @returns {Promise<Record<string, object>>}
 */
async function notePreviews(env, period, { stillOn = null } = {}) {
  if (!PERIODS.includes(period)) throw new Error(`unknown period ${period}`);
  const calendar = readCalendarConfiguration(env);
  const settings = withStillOn(env.settings(), period, stillOn);
  const { snapshot } = await readSnapshot(env);
  return Object.fromEntries(PREVIEW_VIEWS.map((view) => [view, previewOf(calendar, settings, period, view, snapshot)]));
}

/**
 * The settings a sample needs: no heading, and only `section` (with what it
 * rides on) on. Share change is a column after the share it compares, so its
 * sample shows the share column whatever the setting.
 */
function sampleSettings(settings, period, section) {
  const sections = {};
  for (const name of applicableSections(period)) sections[name] = false;
  sections[section] = true;
  if (SECTION_ADD_ONS[section]) sections[SECTION_ADD_ONS[section]] = true;
  const showShare = section === 'shareChange' ? true : settings.showShare;
  return withSections({ ...settings, heading: '', showShare }, period, sections);
}

/** A rendered sample: a stat line without its bold, or a table's header and first row. */
function sampleText(body) {
  const lines = body.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length === 0) return '';
  if (!lines[0].startsWith('|')) return lines[0].replace(/\*\*/g, '');
  const firstRow = lines.find((line, index) => index > 1 && line.startsWith('|'));
  return firstRow ? `${lines[0]}\n${firstRow}` : lines[0];
}

/**
 * The sample under each section of the sections grid: what that section adds
 * to the note (one line, or a table's header and first row on two lines), rendered from the Example under the current decimals and
 * share settings. Each section is sampled in the first of `periods` that can
 * have it (all periods when `periods` is empty or none can).
 *
 * @param {string[]} [periods] the periods the grid shows, in order
 * @returns {Record<string, {period: string, text: string}>}
 */
function sectionSamples(env, periods = []) {
  const calendar = readCalendarConfiguration(env);
  const settings = env.settings();
  const samples = {};
  const order = [...periods.filter((period) => PERIODS.includes(period)), ...PERIODS];
  for (const period of order) {
    for (const section of applicableSections(period)) {
      if (samples[section]) continue;
      const { body } = renderExample(calendar, sampleSettings(settings, period, section), period);
      samples[section] = { period, text: sampleText(body) };
    }
  }
  return samples;
}

module.exports = {
  PREVIEW_VIEWS,
  notePreview,
  notePreviews,
  sectionSamples,
};
