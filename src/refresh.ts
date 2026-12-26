// Bulk refresh: repairing many existing periodic notes in one operation.
//
// Neither operation creates a note. Each one runs the ordinary single-note
// refresh on every note, so marker handling, rendering and insertion keep
// living in one place, and all of them share the operation's one snapshot.

import { PERIODS } from './settings.ts';
import { usablePeriods, keyOrTitleOf } from './periods.ts';
import { formatDayKey } from './backups.ts';
import { formatAge, snapshotInfo } from './snapshot.ts';
import type { MissingSnapshotReason, SnapshotInfo } from './snapshot.ts';
import { decorateNote, NOTICE_PREFIX } from './decorate.ts';
import type { NoteOutcome } from './decorate.ts';
import {
  noPeriodsReady,
  withConsequence,
  noRenderableActivitySkippedClause,
  logFailure,
} from './diagnosis.ts';
import type { Operation } from './operation.ts';

/** What a bulk refresh did to one note. */
interface RefreshedNote extends Pick<NoteOutcome, 'status' | 'reason' | 'changed' | 'notice'> {
  path: string;
  failed: boolean;
}

/** What a bulk refresh did. */
export interface RefreshOutcome {
  action: 'refresh';
  status: 'written' | 'unchanged' | 'skipped' | 'no-data' | 'error';
  /** notes processed (written or already up to date) */
  refreshed: number;
  /** notes whose bytes changed */
  written: number;
  /**
   * notes left alone because their period has no renderable activity
   * (nothing to show in the sections turned on)
   */
  skipped: number;
  /** notes that could not be refreshed */
  failed: number;
  /** whether any vault file was written */
  changed: boolean;
  snapshot: SnapshotInfo | null;
  reason:
    | 'no-usable-period'
    | MissingSnapshotReason
    | 'some-notes-failed'
    | 'nothing-to-refresh'
    | null;
  /** what to tell the person */
  notice: string;
  /** one entry per note */
  results: RefreshedNote[];
}

/** What `summary` turns into an outcome. */
interface RefreshTally {
  /** which notes the refresh covered, in words, after a space; empty for all */
  scope: string;
  ageMs: number | null;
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

/** The outcome of a refresh that stopped before touching any note. */
function stoppedOutcome(
  stopped: Pick<RefreshOutcome, 'status' | 'reason' | 'notice'>,
): RefreshOutcome {
  return {
    action: 'refresh',
    refreshed: 0,
    written: 0,
    skipped: 0,
    failed: 0,
    changed: false,
    snapshot: null,
    results: [],
    ...stopped,
  };
}

/** The outcome when no period is usable: nothing can be refreshed. */
function noPeriodOutcome(): RefreshOutcome {
  return stoppedOutcome({
    status: 'skipped',
    reason: 'no-usable-period',
    notice: `${NOTICE_PREFIX}${withConsequence(noPeriodsReady(), 'nothing was written')}`,
  });
}

/** Existing notes of the usable periods containing today, in period order. Missing ones are not reported. */
async function todayPaths(operation: Operation): Promise<string[]> {
  const today = formatDayKey(operation.now);
  const notes = (await operation.findNotes({ skipUnlistable: true })).filter((note) =>
    note.days.includes(today),
  );
  return PERIODS.flatMap((period) =>
    notes.filter((note) => note.period === period).map((note) => note.path),
  );
}

function summary({
  scope,
  ageMs,
  total,
  results,
  written,
  skipped,
  failed,
  failedNames,
}: RefreshTally): Omit<RefreshOutcome, 'action' | 'snapshot'> {
  const refreshed = total - skipped - failed;
  let notice = `${NOTICE_PREFIX}refreshed ${refreshed} ${plural(
    refreshed,
    'periodic note',
    'periodic notes',
  )}${scope} (snapshot ${formatAge(ageMs)})`;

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
  operation: Operation,
  paths: string[],
  scope: string,
): Promise<RefreshOutcome> {
  const prepared = await operation.snapshot();
  if (prepared.missing) {
    return stoppedOutcome({
      status: 'no-data',
      reason: prepared.missing.reason,
      notice: `${NOTICE_PREFIX}${prepared.missing.text}`,
    });
  }

  const results: RefreshedNote[] = [];
  let written = 0;
  let skipped = 0;
  let failed = 0;

  for (const path of paths) {
    try {
      const outcome = await decorateNote(operation, path, 'refresh');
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
    ageMs: prepared.ageMs,
    total: paths.length,
    results,
    written,
    skipped,
    failed,
    failedNames: results
      .filter((result) => result.failed)
      .map((result) => keyOrTitleOf(operation, result.path)),
  });

  return {
    action: 'refresh',
    ...outcome,
    snapshot: snapshotInfo(prepared),
  };
}

/** Refreshes the existing notes of the five periods that contain today. */
export async function refreshToday(operation: Operation): Promise<RefreshOutcome> {
  if (usablePeriods(operation.calendar).length === 0) return noPeriodOutcome();

  return refreshPaths(operation, await todayPaths(operation), ' for today');
}

/** Refreshes every recognized periodic note that already exists. */
export async function refreshAll(operation: Operation): Promise<RefreshOutcome> {
  if (usablePeriods(operation.calendar).length === 0) return noPeriodOutcome();

  const notes = await operation.findNotes({ skipUnlistable: true });
  return refreshPaths(operation, notes.map((note) => note.path), '');
}
