'use strict';

// The note preview (glossary: Note preview) and the sample lines under each
// section of the settings tab's sections grid.
//
// Read-only view models: they read the settings and render through the real
// renderer, but never write a note, the snapshot or the settings. The Example
// view renders the shipped Example snapshot at its fixed reference dates and
// clock, so it is independent of the person's own hours and of today.

const { readCalendarConfiguration } = require('./calendar.js');
const { normalizeFolder, periodDaysAt } = require('./periods.js');
const { SECTION_ADD_ONS, applicableSections, renderBlockBody } = require('./render.js');
const { PERIODS, DEFAULT_FORMATS } = require('./settings.js');
const { EXAMPLE_REFERENCE_DATES, EXAMPLE_NOW, exampleSnapshot } = require('./example.js');

const VIEW_LABELS = { example: 'Example' };

/** The settings with `period`'s sections replaced by `sections` (others untouched). */
function withSections(settings, period, sections) {
  const periods = { ...(settings.periods || {}) };
  periods[period] = { ...(periods[period] || {}), sections };
  return { ...settings, periods };
}

/** The Example rendering of `period` under `settings`: {body, sections, date}. */
function renderExample(env, calendar, settings, period) {
  const date = calendar.moment(EXAMPLE_REFERENCE_DATES[period], 'YYYY-MM-DD', true);
  const rendered = renderBlockBody(
    { period, days: periodDaysAt(period, date) },
    exampleSnapshot(),
    settings,
    { calendar, now: calendar.moment(EXAMPLE_NOW, 'YYYY-MM-DDTHH:mm:ss', true) },
  );
  return { ...rendered, date };
}

/** The note a period's reference date names: its title and its path. */
function noteName(calendar, period, date) {
  const config = calendar.periods[period];
  const formatted = date.format(config.format.trim() || DEFAULT_FORMATS[period]);
  const title = formatted.split('/').pop() || formatted;
  const folder = normalizeFolder(config.folder);
  return { title, path: `${folder ? `${folder}/` : ''}${formatted}.md` };
}

/**
 * What `period`'s note would get under the current settings, in `view`.
 * Only the Example view exists so far; Last and So far arrive with the
 * preview card (#71) and read as unavailable until then.
 *
 * @returns {{period: string, view: string, label: string, available: boolean,
 *   title: string, path: string, markdown: string, sections: string[]}}
 *   `markdown` is the block without its markers; `sections` are the sections
 *   that actually appear in it, in block order.
 */
function notePreview(env, period, view) {
  if (!PERIODS.includes(period)) throw new Error(`unknown period ${period}`);
  const calendar = readCalendarConfiguration(env);
  const settings = env.settings();
  const label = VIEW_LABELS[view] || view;
  if (view !== 'example') {
    return { period, view, label, available: false, title: '', path: '', markdown: '', sections: [] };
  }
  const { body, sections, date } = renderExample(env, calendar, settings, period);
  return { period, view, label, available: true, ...noteName(calendar, period, date), markdown: body, sections };
}

/** The settings a sample needs: no heading, and only `section` (with what it rides on) on. */
function sampleSettings(settings, period, section) {
  const sections = {};
  for (const name of applicableSections(period)) sections[name] = false;
  sections[section] = true;
  if (SECTION_ADD_ONS[section]) sections[SECTION_ADD_ONS[section]] = true;
  return withSections({ ...settings, heading: '' }, period, sections);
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
      const { body } = renderExample(env, calendar, sampleSettings(settings, period, section), period);
      samples[section] = { period, text: sampleText(body) };
    }
  }
  return samples;
}

module.exports = {
  notePreview,
  sectionSamples,
};
