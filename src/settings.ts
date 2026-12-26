// Plugin settings and their defaults.
//
// The settings tab edits this shape in place and the engine copies
// it through `settings()` on the injected environment when an operation starts,
// so a change applies on the next one. Each period's switch, folder and filename format live here
// (ADR-0009): no other plugin is read.

import {
  DEFAULT_WEEK_START,
  DEFAULT_WEEKEND_DAYS,
  normalizeWeekStart,
  normalizeWeekendDays,
} from './weekdays.ts';
import { SECTION_KEYS, sectionDefaults } from './sections.ts';
import type { SectionKey } from './sections.ts';

export { sectionDefaults };

/** The five period kinds, shortest first. */
export const PERIODS = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'] as const;

export type Period = (typeof PERIODS)[number];

/** Where a new hours block goes in a note that has none. */
export type Insertion = 'after-frontmatter' | 'end';

/** One period's switch, folder, filename format and section switches. */
export interface PeriodSettings {
  enabled: boolean;
  folder: string;
  format: string;
  sections: Record<SectionKey, boolean>;
}

/**
 * The plugin's settings, as `createDefaultSettings` explains them. Every value
 * has its type here because `mergeSettings` repairs damaged saved values on
 * load, so no reader needs to check them.
 */
export interface PluginSettings {
  backupsDir: string;
  heading: string;
  headingLevel: number;
  decimals: number;
  showShare: boolean;
  showZeroRows: boolean;
  insertion: Insertion;
  weekStart: number;
  weekendDays: number[];
  periods: Record<Period, PeriodSettings>;
}

/** The heading each period's settings group and backfill row uses. */
export const PERIOD_LABELS: Record<Period, string> = {
  daily: 'Daily notes',
  weekly: 'Weekly notes',
  monthly: 'Monthly notes',
  quarterly: 'Quarterly notes',
  yearly: 'Yearly notes',
};

/** The short name a period goes by: in a sentence, a grid column, a chip or a switch. */
export const PERIOD_SHORT_LABELS: Record<Period, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

/** The periods that are on, in period order. */
export function periodsOn(settings: PluginSettings): Period[] {
  return PERIODS.filter((period) => settings.periods[period].enabled);
}

/** The filename format a fresh install fills in for each period. */
export const DEFAULT_FORMATS = {
  daily: 'YYYY-MM-DD',
  weekly: 'gggg-[W]ww',
  monthly: 'YYYY-MM',
  quarterly: 'YYYY-[Q]Q',
  yearly: 'YYYY',
} satisfies Record<Period, string>;

/**
 * One period's defaults. Every folder starts empty, so nothing is written
 * until the person chooses where that period's notes live.
 */
function periodDefaults(
  period: Period,
  { enabled, sections }: { enabled: boolean; sections: Partial<Record<SectionKey, boolean>> },
): PeriodSettings {
  return {
    enabled,
    folder: '',
    format: DEFAULT_FORMATS[period],
    sections: { ...sectionDefaults(), ...sections },
  };
}

export function createDefaultSettings(): PluginSettings {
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

/** Whether `value` is an object, arrays included. */
function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function isInteger(value: unknown): value is number {
  return Number.isInteger(value);
}

/** `value` when it is text, `fallback` otherwise. */
function textOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/** `value` when it is a switch's `true` or `false`, `fallback` otherwise. */
function switchOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * One period's section switches: a missing one has the period's default, a
 * damaged one the section's base default.
 */
function mergeSections(defaults: PeriodSettings['sections'], stored: unknown): PeriodSettings['sections'] {
  const saved: Record<string, unknown> = { ...defaults, ...Object(stored) };
  const sections = sectionDefaults();
  for (const key of SECTION_KEYS) sections[key] = switchOr(saved[key], sections[key]);
  // Any other saved key is kept, as it is at every level.
  return { ...saved, ...sections };
}

/**
 * Deep-merges a persisted data.json over the defaults. This is the only place
 * saved settings are checked: a missing value gets its default and a damaged
 * one is repaired, so every setting has its type afterwards.
 */
export function mergeSettings(stored: unknown = {}): PluginSettings {
  const defaults = createDefaultSettings();
  if (!isObject(stored)) return defaults;

  const periods: Record<Period, PeriodSettings> = { ...defaults.periods };
  const merged: Record<keyof PluginSettings, unknown> = {
    ...defaults,
    ...stored,
    periods,
  };

  for (const period of PERIODS) {
    const storedPeriod = isObject(stored.periods) ? stored.periods[period] : undefined;
    if (isObject(storedPeriod)) {
      const saved: Record<string, unknown> = { ...defaults.periods[period], ...storedPeriod };
      periods[period] = {
        ...saved,
        // Off and empty, not the defaults: a damaged switch never turns a period
        // on, and an empty format is reported rather than guessed.
        enabled: saved.enabled === true,
        folder: textOr(saved.folder, ''),
        format: textOr(saved.format, ''),
        sections: mergeSections(defaults.periods[period].sections, storedPeriod.sections),
      };
    }
  }

  if (merged.insertion !== 'after-frontmatter' && merged.insertion !== 'end') {
    merged.insertion = 'after-frontmatter';
  }
  if (!isInteger(merged.decimals) || merged.decimals < 0 || merged.decimals > 2) {
    merged.decimals = 2;
  }
  merged.weekStart = normalizeWeekStart(merged.weekStart);
  merged.weekendDays = normalizeWeekendDays(merged.weekendDays);
  if (!isInteger(merged.headingLevel) || merged.headingLevel < 1 || merged.headingLevel > 6) {
    merged.headingLevel = 2;
  }

  merged.backupsDir = textOr(merged.backupsDir, defaults.backupsDir);
  merged.heading = textOr(merged.heading, defaults.heading);
  merged.showShare = switchOr(merged.showShare, defaults.showShare);
  merged.showZeroRows = switchOr(merged.showZeroRows, defaults.showZeroRows);

  // Every field has been checked above, which the compiler cannot see.
  return merged as PluginSettings;
}
