'use strict';

// Plugin settings and their defaults.
//
// Ticket 01 consumes only the display defaults below. The shape is the shape
// ticket 03's settings tab will edit, so new keys should be added here and read
// through `settings()` on the injected environment.

/** The five period kinds, in Calendar Plus order. */
const PERIODICITIES = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'];

/** Section switches available to each period. */
const SECTIONS = ['total', 'daysWorked', 'byProject', 'byWeek', 'byMonth'];

function periodDefaults(overrides = {}) {
  return {
    ...overrides,
    enabled: overrides.enabled !== false,
    sections: {
      total: true,
      daysWorked: false,
      byProject: true,
      byWeek: false,
      byMonth: false,
      ...(overrides.sections || {}),
    },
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
        sections: { total: true, daysWorked: false, byProject: true },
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

  for (const periodicity of PERIODICITIES) {
    const storedPeriod = stored.periods && stored.periods[periodicity];
    if (storedPeriod && typeof storedPeriod === 'object') {
      merged.periods[periodicity] = {
        ...defaults.periods[periodicity],
        ...storedPeriod,
        sections: {
          ...defaults.periods[periodicity].sections,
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

function periodSettings(settings, periodicity) {
  const periods = (settings && settings.periods) || {};
  const value = periods[periodicity] || periods.daily || {};
  return {
    enabled: value.enabled !== false,
    sections: value.sections || {},
  };
}

module.exports = {
  PERIODICITIES,
  SECTIONS,
  createDefaultSettings,
  mergeSettings,
  periodSettings,
};
