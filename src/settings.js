'use strict';

// Plugin settings and their defaults.
//
// The settings tab edits this shape in place and the engine reads it live
// through `settings()` on the injected environment, so a change applies on the
// next operation. Each period's switch, folder and filename format live here
// (ADR-0009): no other plugin is read.

const {
  DEFAULT_WEEK_START,
  DEFAULT_WEEKEND_DAYS,
  normalizeWeekStart,
  normalizeWeekendDays,
} = require('./weekdays.js');

/** The five period kinds, shortest first. */
const PERIODS = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'];

/** The heading each period's settings group and backfill row uses. */
const PERIOD_LABELS = {
  daily: 'Daily notes',
  weekly: 'Weekly notes',
  monthly: 'Monthly notes',
  quarterly: 'Quarterly notes',
  yearly: 'Yearly notes',
};

/** The short name a period goes by: in a sentence, a grid column, a chip or a switch. */
const PERIOD_SHORT_LABELS = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

/** The periods that are on, in period order. */
function periodsOn(settings) {
  return PERIODS.filter((period) => ((settings.periods || {})[period] || {}).enabled === true);
}

/** Every section's base default; the ones defaulting off are strict opt-in. */
function sectionDefaults() {
  return {
    total: true,
    trackedDays: false,
    average: false,
    weekendShare: false,
    focusSessions: false,
    tasksDone: false,
    tasksCreated: false,
    change: false,
    projectTable: true,
    shareChange: false,
    weekTable: false,
    monthTable: false,
    weekdayTable: false,
  };
}

/** The filename format a fresh install fills in for each period. */
const DEFAULT_FORMATS = {
  daily: 'YYYY-MM-DD',
  weekly: 'gggg-[W]ww',
  monthly: 'YYYY-MM',
  quarterly: 'YYYY-[Q]Q',
  yearly: 'YYYY',
};

/**
 * One period's defaults. Every folder starts empty, so nothing is written
 * until the person chooses where that period's notes live.
 */
function periodDefaults(period, { enabled, sections }) {
  return {
    enabled,
    folder: '',
    format: DEFAULT_FORMATS[period],
    sections: { ...sectionDefaults(), ...sections },
  };
}

function createDefaultSettings() {
  return {
    // Data
    backupsDir: '',

    // Display
    heading: 'Tracked hours',
    headingLevel: 2,
    decimals: 2,
    showShare: true,
    showZeroRows: false,
    insertion: 'after-frontmatter',

    // Weeks: the first day of the week, 0 = Sunday … 6 = Saturday. Week 1 of a
    // year is always the week containing 1 January (ADR-0009).
    weekStart: DEFAULT_WEEK_START,
    // The weekend, as weekday numbers (0 = Sunday … 6 = Saturday). Empty and
    // all seven are allowed; either leaves the weekend share out.
    weekendDays: DEFAULT_WEEKEND_DAYS.slice(),

    // Per period
    periods: {
      daily: periodDefaults('daily', {
        enabled: true,
        sections: { total: true, projectTable: true },
      }),
      weekly: periodDefaults('weekly', {
        enabled: true,
        sections: { total: true, trackedDays: true, projectTable: true },
      }),
      monthly: periodDefaults('monthly', {
        enabled: false,
        sections: { total: true, trackedDays: true, projectTable: true, weekTable: true },
      }),
      quarterly: periodDefaults('quarterly', {
        enabled: false,
        sections: { total: true, trackedDays: true, projectTable: true, monthTable: true },
      }),
      yearly: periodDefaults('yearly', {
        enabled: false,
        sections: { total: true, trackedDays: true, projectTable: true, monthTable: true },
      }),
    },
  };
}

/** Deep-merges a persisted data.json over the defaults. */
function mergeSettings(stored = {}) {
  const defaults = createDefaultSettings();
  if (!stored || typeof stored !== 'object') return defaults;

  const merged = {
    ...defaults,
    ...stored,
    periods: { ...defaults.periods },
  };

  for (const period of PERIODS) {
    const storedPeriod = stored.periods && stored.periods[period];
    if (storedPeriod && typeof storedPeriod === 'object') {
      merged.periods[period] = {
        ...defaults.periods[period],
        ...storedPeriod,
        sections: {
          ...defaults.periods[period].sections,
          ...(storedPeriod.sections || {}),
        },
      };
    }
  }

  if (!['after-frontmatter', 'end'].includes(merged.insertion)) {
    merged.insertion = 'after-frontmatter';
  }
  if (!Number.isInteger(merged.decimals) || merged.decimals < 0 || merged.decimals > 2) {
    merged.decimals = 2;
  }
  merged.weekStart = normalizeWeekStart(merged.weekStart);
  merged.weekendDays = normalizeWeekendDays(merged.weekendDays);
  if (!Number.isInteger(merged.headingLevel) || merged.headingLevel < 1 || merged.headingLevel > 6) {
    merged.headingLevel = 2;
  }

  return merged;
}

module.exports = {
  PERIODS,
  PERIOD_LABELS,
  PERIOD_SHORT_LABELS,
  periodsOn,
  DEFAULT_FORMATS,
  createDefaultSettings,
  mergeSettings,
  sectionDefaults,
};
