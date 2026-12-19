'use strict';

// Plugin settings and their defaults.
//
// Ticket 01 consumes only the display defaults below. The shape is the shape
// ticket 03's settings tab will edit, so new keys should be added here and read
// through `settings()` on the injected environment.

/** The five period kinds, in Calendar Plus order. */
const PERIODS = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'];

/** The heading each period's settings group and backfill row uses. */
const PERIOD_LABELS = {
  daily: 'Daily notes',
  weekly: 'Weekly notes',
  monthly: 'Monthly notes',
  quarterly: 'Quarterly notes',
  yearly: 'Yearly notes',
};

/** Every section's base default; the ones defaulting off are strict opt-in. */
function sectionDefaults() {
  return {
    total: true,
    // Tracked days. `daysWorked` is a deliberate stored-key compatibility
    // exception to the glossary: renaming it would orphan saved settings.
    daysWorked: false,
    average: false,
    weekendShare: false,
    focusSessions: false,
    tasksDone: false,
    tasksCreated: false,
    change: false,
    byProject: true,
    shareShift: false,
    byWeek: false,
    byMonth: false,
    byWeekday: false,
  };
}

function periodDefaults(overrides = {}) {
  return {
    ...overrides,
    enabled: overrides.enabled !== false,
    sections: { ...sectionDefaults(), ...(overrides.sections || {}) },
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

    // Per period
    periods: {
      daily: periodDefaults({
        sections: { total: true, byProject: true },
      }),
      weekly: periodDefaults({
        sections: { total: true, daysWorked: true, byProject: true },
      }),
      monthly: periodDefaults({
        sections: { total: true, daysWorked: true, byProject: true, byWeek: true },
      }),
      quarterly: periodDefaults({
        sections: { total: true, daysWorked: true, byProject: true, byMonth: true },
      }),
      yearly: periodDefaults({
        sections: { total: true, daysWorked: true, byProject: true, byMonth: true },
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
  if (!Number.isInteger(merged.headingLevel) || merged.headingLevel < 1 || merged.headingLevel > 6) {
    merged.headingLevel = 2;
  }

  return merged;
}

function periodSettings(settings, period) {
  const periods = (settings && settings.periods) || {};
  const value = periods[period] || periods.daily || {};
  return {
    enabled: value.enabled !== false,
    sections: value.sections || {},
  };
}

module.exports = {
  PERIODS,
  PERIOD_LABELS,
  createDefaultSettings,
  mergeSettings,
  periodSettings,
  sectionDefaults,
};
