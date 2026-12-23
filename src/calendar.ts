// The calendar configuration: every period's switch, folder and filename
// format, the weekend days, and the operation's private dates (week start and
// language).
//
// `readCalendarConfiguration` is the only place that turns the plugin's
// settings into this configuration. Every operation (recognition, status,
// refresh, rendering, backfill) builds it once at its start and hands the same
// object down; nothing caches it across operations, so a change in the
// settings tab takes effect on the next one.

import type moment from 'moment';
import { isPlainObject } from './backups.ts';
import type { EngineEnv, MomentLibrary } from './env.ts';
import { PERIODS } from './settings.ts';
import type { Period } from './settings.ts';
import { normalizeWeekStart, normalizeWeekendDays } from './weekdays.ts';

/** One period's switch, folder and filename format, checked; `PeriodSettings` holds them as saved. */
interface PeriodConfiguration {
  enabled: boolean;
  folder: string;
  format: string;
}

/** The operation's dates, both in the plugin's private locale. */
export interface PrivateDates {
  /**
   * moment in the plugin's private locale: every period key, span and week
   * goes through it, never through the shared locale
   */
  moment: (input?: moment.MomentInput, format?: string, strict?: boolean) => moment.Moment;
  /** the clock in the private locale */
  now: () => moment.Moment;
}

export interface CalendarConfiguration extends PrivateDates {
  /** one entry per period kind */
  periods: Record<Period, PeriodConfiguration>;
  /** 0 = Sunday … 6 = Saturday */
  weekendDays: number[];
  /** the first day of the week, 0 = Sunday … 6 = Saturday */
  weekStart: number;
}

/**
 * Obsidian display languages whose moment locale has another name. Everything
 * else is tried as given, then by its base language, then falls back to `en`.
 */
const LANGUAGE_ALIASES: Record<string, string> = { zh: 'zh-cn', no: 'nb' };

/**
 * Whether `name` is a moment locale this moment knows. Asked of a throwaway
 * moment instance, which loads a bundled locale on demand and otherwise keeps
 * another locale; the shared locale is not changed.
 */
function hasLocale(moment: MomentLibrary, name: string): boolean {
  return moment().locale(name).locale() === name;
}

/** The moment locale that carries `language`'s digits and names. */
function baseLocaleOf(moment: MomentLibrary, language: string): string {
  const normalized = String(language || '').toLowerCase().replace(/_/g, '-');
  const candidates = [LANGUAGE_ALIASES[normalized] || normalized];
  const base = normalized.split('-')[0]!;
  if (base !== normalized) candidates.push(LANGUAGE_ALIASES[base] || base);
  return candidates.find((name) => name && hasLocale(moment, name)) || 'en';
}

/**
 * The plugin's own moment locale for a language and week start: `language`'s
 * digits and names, weeks starting on `weekStart`, and week 1 being the week
 * containing 1 January (`doy = 6 + dow`). Defined once per combination.
 *
 * This is the only place the shared locale is read or changed. Moment's
 * `defineLocale` makes the new locale the shared one as a side effect (no
 * public API avoids it), so the shared locale is noted first and restored at
 * once, within this one synchronous call. When the locale already exists the
 * shared locale is not touched at all.
 */
function privateLocale(moment: MomentLibrary, language: string, weekStart: number): string {
  const base = baseLocaleOf(moment, language);
  const name = `x-spt-${base}-${weekStart}`;
  if (!moment.locales().includes(name)) {
    const shared = moment.locale();
    moment.defineLocale(name, { parentLocale: base, week: { dow: weekStart, doy: 6 + weekStart } });
    moment.locale(shared);
  }
  return name;
}

/**
 * The operation's dates: a moment factory and clock in the private locale.
 * `moment(input)` and `moment(input, format, strict)` behave like moment's own
 * but always parse and format with the plugin's week convention and language,
 * whatever the shared locale is.
 */
function privateDates(env: EngineEnv, weekStart: number): PrivateDates {
  const lib = env.moment;
  const language = typeof env.language === 'function' ? env.language() : 'en';
  const locale = privateLocale(lib, language, weekStart);
  const dates: PrivateDates['moment'] = (input, format, strict) =>
    format === undefined ? lib(input).locale(locale) : lib(input, format, locale, strict);
  return { moment: dates, now: () => env.now().clone().locale(locale) };
}

/** One period's switch, folder and format; anything malformed reads as unset. */
function periodOf(raw: unknown): PeriodConfiguration {
  const value = isPlainObject(raw) ? raw : {};
  return {
    enabled: value.enabled === true,
    folder: typeof value.folder === 'string' ? value.folder : '',
    format: typeof value.format === 'string' ? value.format : '',
  };
}

/**
 * Builds the calendar configuration for one operation from the plugin's
 * settings. The settings are checked here as if untyped, because a saved
 * value reaches them unchecked.
 */
export function readCalendarConfiguration(env: EngineEnv): CalendarConfiguration {
  const raw: unknown = env.settings();
  const settings = isPlainObject(raw) ? raw : {};
  const stored = isPlainObject(settings.periods) ? settings.periods : {};
  const periods = {} as Record<Period, PeriodConfiguration>;
  for (const name of PERIODS) periods[name] = periodOf(stored[name]);
  const weekStart = normalizeWeekStart(settings.weekStart);
  const weekendDays = normalizeWeekendDays(settings.weekendDays);
  return { periods, weekendDays, weekStart, ...privateDates(env, weekStart) };
}
