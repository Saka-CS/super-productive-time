// One operation (glossary: Operation) and the facts it works from.
//
// `openOperation` copies the settings and reads the clock once, so an edit in
// the settings tab, or midnight, reaches the next operation and never the rest
// of this one. Nothing keeps an operation after it ends. The modules that do
// the work receive the operation instead of the environment, so they have no
// live setting or clock to read.

import type moment from 'moment';
import { readCalendarConfiguration } from './calendar.ts';
import type { CalendarConfiguration } from './calendar.ts';
import type { EngineEnv, VaultAdapter } from './env.ts';
import { findPeriodNotes, recognizeNote } from './periods.ts';
import type { ExistingNote, FindOptions, Recognition } from './periods.ts';
import { PERIODS } from './settings.ts';
import type { Period, PeriodSettings, PluginSettings } from './settings.ts';
import { loadSnapshot, prepareSnapshot } from './snapshot.ts';
import type { PreparedSnapshot } from './snapshot.ts';

/**
 * Where an operation's hours snapshot comes from: built and saved, built in
 * memory only, or read from the file as it stands. A build that fails falls
 * back to the file.
 */
export type SnapshotMode = 'build-and-save' | 'build-in-memory' | 'read-file';

/** The facts every hours block of one operation is rendered from, besides the snapshot. */
export interface RenderFacts {
  settings: PluginSettings;
  /** built from the same settings */
  calendar: CalendarConfiguration;
  /** when the operation started, in the private locale */
  now: moment.Moment;
}

export interface Operation extends RenderFacts {
  vault: VaultAdapter;
  /**
   * The operation's hours snapshot, or why there is none. Prepared when first
   * asked for and then kept: a new note that is not a periodic note must not
   * cost a build. Never throws.
   */
  snapshot(): Promise<PreparedSnapshot>;
  /** The period a note belongs to, or why it is not a periodic note. Worked out once per path. */
  recognize(path: string): Recognition;
  /** The existing notes of every usable period, sorted by path (`findPeriodNotes`). */
  findNotes(options?: FindOptions): Promise<ExistingNote[]>;
}

/** A copy no edit in the settings tab can reach: the tab changes the live object in place. */
function copyOf(settings: PluginSettings): PluginSettings {
  const periods = {} as Record<Period, PeriodSettings>;
  for (const period of PERIODS) {
    const live = settings.periods[period];
    periods[period] = { ...live, sections: { ...live.sections } };
  }
  return { ...settings, weekendDays: settings.weekendDays.slice(), periods };
}

/** Starts an operation. */
export function openOperation(env: EngineEnv, mode: SnapshotMode): Operation {
  const settings = copyOf(env.settings());
  const startedAt = env.now().clone();
  // What the calendar configuration and the snapshot build read, the backups
  // folder included, is fixed as well.
  const fixed: EngineEnv = { ...env, settings: () => settings, now: () => startedAt.clone() };
  const calendar = readCalendarConfiguration(fixed);

  let prepared: Promise<PreparedSnapshot> | null = null;
  const recognitions = new Map<string, Recognition>();

  const operation: Operation = {
    vault: env.vault,
    settings,
    calendar,
    now: calendar.moment(startedAt),
    snapshot() {
      prepared ??=
        mode === 'read-file'
          ? loadSnapshot(fixed)
          : prepareSnapshot(fixed, { write: mode === 'build-and-save' });
      return prepared;
    },
    recognize(path) {
      let recognition = recognitions.get(path);
      if (!recognition) {
        recognition = recognizeNote(fixed, path, calendar);
        recognitions.set(path, recognition);
      }
      return recognition;
    },
    findNotes: (options) => findPeriodNotes(operation, options),
  };
  return operation;
}
