'use strict';

// The sections of an hours block, in one table.
//
// Every fact about a section lives in its row: its settings key, its visible
// name, how it appears in the block, what it adds to, whether it is on by
// default and which periods can have it. The rows are in block order, the
// order sections appear in a note and in the settings tab's grid. The
// renderer, the settings defaults and the settings tab all derive from it,
// so adding a section is one row here plus its rendering.
//
// `kind`: `stat` is one bold stat in the block's stat lines, `table` a table of
// its own, `column` a column of the table it adds to.
// `addsTo`: an add-on only ever adds to another shown section (Tasks created
// annotates Tasks done, ADR-0008; Share change is a project-table column).
// `needsShare`: shown only beside the share column (Show share column).
// `on`: the base default; a section defaulting off is strict opt-in.

const ALL = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'];
const LONGER = ['weekly', 'monthly', 'quarterly', 'yearly'];

const SECTIONS = [
  { key: 'total', label: 'Total', kind: 'stat', on: true, periods: ALL },
  { key: 'trackedDays', label: 'Tracked days', kind: 'stat', on: false, periods: LONGER },
  { key: 'average', label: 'Average', kind: 'stat', on: false, periods: LONGER },
  { key: 'weekendShare', label: 'Weekend share', kind: 'stat', on: false, periods: LONGER },
  { key: 'focusSessions', label: 'Focus', kind: 'stat', on: false, periods: ALL },
  { key: 'tasksDone', label: 'Tasks done', kind: 'stat', on: false, periods: ALL },
  { key: 'tasksCreated', label: 'Tasks created', kind: 'stat', addsTo: 'tasksDone', on: false, periods: ALL },
  {
    key: 'change',
    label: 'Compared with last period',
    kind: 'stat',
    on: false,
    periods: ['weekly', 'monthly', 'quarterly'],
  },
  { key: 'projectTable', label: 'Project table', kind: 'table', on: true, periods: ALL },
  {
    key: 'shareChange',
    label: 'Share change',
    kind: 'column',
    addsTo: 'projectTable',
    needsShare: true,
    on: false,
    periods: LONGER,
  },
  { key: 'weekTable', label: 'Week table', kind: 'table', on: false, periods: ['monthly'] },
  { key: 'monthTable', label: 'Month table', kind: 'table', on: false, periods: ['quarterly', 'yearly'] },
  { key: 'weekdayTable', label: 'Weekday table', kind: 'table', on: false, periods: ['monthly', 'quarterly', 'yearly'] },
];

/** Every section key, in block order. */
const SECTION_KEYS = SECTIONS.map((section) => section.key);

/** Each section's visible name, keyed in block order. */
const SECTION_LABELS = Object.fromEntries(SECTIONS.map((section) => [section.key, section.label]));

/** Each add-on, keyed by the add-on, naming the section it adds to. */
const SECTION_ADD_ONS = Object.fromEntries(
  SECTIONS.filter((section) => section.addsTo).map((section) => [section.key, section.addsTo]),
);

/** The sections each period can have, in block order. */
const APPLICABLE_SECTIONS = Object.fromEntries(
  ALL.map((period) => [period, SECTIONS.filter((section) => section.periods.includes(period)).map((section) => section.key)]),
);

/** The sections of `kind` (`stat`, `table` or `column`), in block order. */
function sectionsOfKind(kind) {
  return SECTIONS.filter((section) => section.kind === kind).map((section) => section.key);
}

/** Every section's base default; the ones defaulting off are strict opt-in. */
function sectionDefaults() {
  return Object.fromEntries(SECTIONS.map((section) => [section.key, section.on]));
}

/**
 * Why `section` of `period` cannot be ticked under `settings`, as the hint the
 * settings tab shows on its disabled box, or null when it can: an add-on
 * while the section it adds to is off, Share change while the share column
 * is hidden (the column it would add is not drawn).
 */
function sectionBlocker(settings, period, section) {
  const row = SECTIONS.find((candidate) => candidate.key === section);
  if (!row) return null;
  const sections = ((settings.periods || {})[period] || {}).sections || {};
  if (row.addsTo && sections[row.addsTo] !== true) return `Turn on ${SECTION_LABELS[row.addsTo]} first`;
  if (row.needsShare && settings.showShare === false) return 'Turn on Show share column first';
  return null;
}

module.exports = {
  SECTIONS,
  SECTION_KEYS,
  SECTION_LABELS,
  SECTION_ADD_ONS,
  APPLICABLE_SECTIONS,
  sectionsOfKind,
  sectionDefaults,
  sectionBlocker,
};
