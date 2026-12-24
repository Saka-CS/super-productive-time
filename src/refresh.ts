// Bulk refresh: repairing many existing periodic notes in one operation.
//
// Neither operation creates a note. Each one builds the snapshot at most once,
// then hands that same snapshot to the ordinary single-note refresh, so marker
// handling, rendering and insertion keep living in one place.

import {
  usablePeriods,
  recognizeNote,
  normalizePath,
  periodNotePath,
  noteNameOf,
} from './periods.ts';
import type { PeriodEntry } from './periods.ts';
import { readCalendarConfiguration } from './calendar.ts';
import type { CalendarConfiguration } from './calendar.ts';
import { prepareSnapshot, formatAge, snapshotInfo } from './snapshot.ts';
import type { SnapshotInfo, SnapshotRead } from './snapshot.ts';
import { decorateNote, NOTICE_PREFIX } from './decorate.ts';
import type { NoteOutcome } from './decorate.ts';
import {
  noPeriodsReady,
  withConsequence,
  noRenderableActivitySkippedClause,
  logFailure,
} from './diagnosis.ts';
import type { EngineEnv } from './env.ts';

/** What a bulk refresh did to one note. */
interface RefreshedNote extends Pick<NoteOutcome, 'status' | 'reason' | 'changed' | 'notice'> {
  path: string;
  failed: boolean;
}

/** What a bulk refresh did. */
export interface RefreshOutcome {
  action: 'refresh';
  status: 'written' | 'unchanged' | 'skipped' | 'error';
  /** notes processed (written or already up to date) */
  refreshed: number;
  /** notes whose bytes changed */
  written: number;
  /**
   * notes left alone because their period has no renderable activity (no
   * tracked hours and no section turned on to show)
   */
  skipped: number;
  /** notes that could not be refreshed */
  failed: number;
  /** whether any vault file was written */
  changed: boolean;
  snapshot: SnapshotInfo | null;
  reason: 'no-usable-period' | 'some-notes-failed' | 'nothing-to-refresh' | null;
  /** what to tell the person */
  notice: string;
  /** one entry per note */
  results: RefreshedNote[];
}

/** What `summary` turns into an outcome. */
interface RefreshTally {
  /** which notes the refresh covered, in words, after a space; empty for all */
  scope: string;
  read: SnapshotRead;
  total: number;
  results: RefreshedNote[];
  written: number;
  skipped: number;
  failed: number;
  /** what to call the notes that failed */
  failedNames: string[];
}

function plural(count: number, singular: string, many: string): string {
  return count === 1 ? singular : many;
}

/** The outcome when no period is usable: nothing can be refreshed. */
function noPeriodOutcome(): RefreshOutcome {
  return {
    action: 'refresh',
    status: 'skipped',
    refreshed: 0,
    written: 0,
    skipped: 0,
    failed: 0,
    changed: false,
    snapshot: null,
    reason: 'no-usable-period',
    notice: `${NOTICE_PREFIX}${withConsequence(noPeriodsReady(), 'nothing was written')}`,
    results: [],
  };
}


/** Existing notes of the usable periods containing today. Missing ones are not reported. */
async function todayPaths(
  env: EngineEnv,
  calendar: CalendarConfiguration,
  usable: PeriodEntry[],
): Promise<string[]> {
  const today = calendar.now();
  const paths: string[] = [];
  const seen = new Set<string>();

  for (const entry of usable) {
    const path = periodNotePath(entry.period, entry.folder, entry.format, today);
    if (seen.has(path)) continue;
    seen.add(path);

    let exists = false;
    try {
      exists = await env.vault.exists(path);
    } catch {
      exists = false;
    }
    if (exists) paths.push(path);
  }

  return paths;
}

/** Every recognized periodic note under the configured period folders. */
async function allPeriodPaths(
  env: EngineEnv,
  calendar: CalendarConfiguration,
  usable: PeriodEntry[],
): Promise<string[]> {
  const folders = [...new Set(usable.map((entry) => entry.folder))];
  const found = new Set<string>();

  for (const folder of folders) {
    let listed: string[] = [];
    try {
      listed = await env.vault.list(folder);
    } catch {
      listed = [];
    }
    for (const path of listed) {
      if (/\.md$/i.test(path)) found.add(normalizePath(path));
    }
  }

  const paths: string[] = [];
  for (const path of [...found].sort()) {
    try {
      if (recognizeNote(env, path, calendar).recognized) paths.push(path);
    } catch {
      // A path that cannot be recognized is left alone.
    }
  }
  return paths;
}

function summary({
  scope,
  read,
  total,
  results,
  written,
  skipped,
  failed,
  failedNames,
}: RefreshTally): Omit<RefreshOutcome, 'action' | 'snapshot'> {
  const refreshed = total - skipped - failed;
  const age = read.snapshot ? `snapshot ${formatAge(read.ageMs)}` : 'no hours snapshot available';
  let notice = `${NOTICE_PREFIX}refreshed ${refreshed} ${plural(
    refreshed,
    'periodic note',
    'periodic notes',
  )}${scope} (${age})`;

  if (skipped > 0) notice += `; ${noRenderableActivitySkippedClause(skipped)}`;

  if (failed > 0) {
    notice += `; ${failed} ${plural(failed, 'note', 'notes')} could not be refreshed`;
    if (failedNames.length > 0) notice += `: ${failedNames.join(', ')}`;
    notice += '. Refresh those notes individually for details.';
  } else {
    notice += '.';
  }

  const status =
    failed > 0
      ? 'error'
      : written > 0
        ? 'written'
        : refreshed > 0
          ? 'unchanged'
          : 'skipped';
  const reason = failed > 0 ? 'some-notes-failed' : total > 0 ? null : 'nothing-to-refresh';

  return {
    status,
    refreshed,
    written,
    skipped,
    failed,
    changed: written > 0,
    reason,
    notice,
    results,
  };
}

async function refreshPaths(
  env: EngineEnv,
  calendar: CalendarConfiguration,
  paths: string[],
  scope: string,
): Promise<RefreshOutcome> {
  const prepared = await prepareSnapshot(env);
  const results: RefreshedNote[] = [];
  let written = 0;
  let skipped = 0;
  let failed = 0;

  for (const path of paths) {
    try {
      const outcome = await decorateNote(env, path, 'refresh', { prepared, calendar });
      // A period with nothing renderable is skipped, not failed: there was
      // simply nothing to write.
      const nothingToShow = outcome.reason === 'no-renderable-data';
      const success =
        outcome.status === 'written' || outcome.status === 'unchanged' || nothingToShow;
      if (outcome.status === 'written') written += 1;
      if (nothingToShow) skipped += 1;
      if (!success) failed += 1;
      results.push({
        path,
        status: outcome.status,
        reason: outcome.reason,
        changed: outcome.changed === true,
        failed: !success,
        notice: outcome.notice,
      });
    } catch (error) {
      // decorateNote already catches, but a bulk refresh must survive anything.
      logFailure('refreshing a periodic note', error);
      failed += 1;
      results.push({
        path,
        status: 'error',
        reason: 'unexpected-error',
        changed: false,
        failed: true,
        notice: null,
      });
    }
  }

  const outcome = summary({
    scope,
    read: prepared.read,
    total: paths.length,
    results,
    written,
    skipped,
    failed,
    failedNames: results
      .filter((result) => result.failed)
      .map((result) => noteNameOf(env, result.path, calendar)),
  });

  return {
    action: 'refresh',
    ...outcome,
    snapshot: snapshotInfo(prepared.read),
  };
}

/** Refreshes the existing notes of the five periods that contain today. */
export async function refreshToday(env: EngineEnv): Promise<RefreshOutcome> {
  const calendar = readCalendarConfiguration(env);
  const usable = usablePeriods(calendar);
  if (usable.length === 0) return noPeriodOutcome();

  let paths: string[];
  try {
    paths = await todayPaths(env, calendar, usable);
  } catch {
    paths = [];
  }

  return refreshPaths(env, calendar, paths, ' for today');
}

/** Refreshes every recognized periodic note that already exists. */
export async function refreshAll(env: EngineEnv): Promise<RefreshOutcome> {
  const calendar = readCalendarConfiguration(env);
  const usable = usablePeriods(calendar);
  if (usable.length === 0) return noPeriodOutcome();

  let paths: string[];
  try {
    paths = await allPeriodPaths(env, calendar, usable);
  } catch {
    paths = [];
  }

  return refreshPaths(env, calendar, paths, '');
}
