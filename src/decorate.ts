// The note-level operations: creation and refresh.
//
// Everything here is a no-op with an explanation when it cannot act. No
// function throws; the adapter can call any of these from a vault event.

import { recognizeNote } from './periods.ts';
import type { UnrecognizedNote } from './periods.ts';
import { readCalendarConfiguration } from './calendar.ts';
import type { CalendarConfiguration } from './calendar.ts';
import {
  TRY_AGAIN,
  logFailure,
  recognitionText,
  noReadableBackupText,
  noSnapshotDesktopText,
  noRenderableActivityText,
} from './diagnosis.ts';
import type { EngineEnv } from './env.ts';
import { prepareSnapshot, snapshotInfo, formatAge } from './snapshot.ts';
import type { BuildFailureReason, PreparedSnapshot, SnapshotInfo, SnapshotRead } from './snapshot.ts';
import { renderBlock, hasRenderableActivity } from './render.ts';
import * as hoursBlock from './hours-block.ts';
import type { MarkerReason, NoteMarkers, SkippedRegion } from './hours-block.ts';
import type { Period } from './settings.ts';

/** Which note-level operation runs. */
export type NoteAction = 'create' | 'refresh';

/** Why a note was not written. */
type NoteOutcomeReason =
  | MarkerReason
  | UnrecognizedNote['reason']
  | BuildFailureReason
  | NonNullable<SnapshotRead['reason']>
  | 'note-not-found'
  | 'already-has-markers'
  | 'no-renderable-data'
  | 'changed-during-write'
  | 'up-to-date'
  | 'unexpected-error';

/** What a note-level operation did. */
export interface NoteOutcome {
  action: NoteAction;
  status: 'skipped' | 'no-data' | 'unchanged' | 'written' | 'error';
  /** null until the note is recognised */
  period: Period | null;
  key: string | null;
  changed: boolean;
  snapshot: SnapshotInfo | null;
  /** null when the note was written */
  reason: NoteOutcomeReason | null;
  /** what to tell the person, or null to stay silent */
  notice: string | null;
}

/** What a bulk operation already built once. */
interface SharedWork {
  /**
   * The snapshot, built and read once so every note renders from one snapshot
   * instead of one backup per note.
   */
  prepared?: PreparedSnapshot | null;
  /**
   * The operation's calendar configuration; a single-note operation builds its
   * own.
   */
  calendar?: CalendarConfiguration | null;
}

export const NOTICE_PREFIX = 'Super Productive Time: ';

const SKIPPED_REGION_TEXT: Record<SkippedRegion, string> = {
  frontmatter: 'inside YAML frontmatter',
  fence: 'inside a fenced code block',
  quote: 'inside a quote',
  indentation: 'indented as code',
  'trailing text': 'with text on the marker line',
};

/** A Notice naming the line and the reason a marker contract was refused. */
function markerNotice(parsed: NoteMarkers): string {
  switch (parsed.reason) {
    case 'ambiguous-markers':
      return `${NOTICE_PREFIX}the hours markers are ambiguous: more than one ${
        parsed.ambiguity === 'multiple-end' ? 'end' : 'start'
      } marker was found (line ${parsed.line}). Leave one start marker and one end marker, then try again; nothing was written.`;
    case 'missing-end-marker':
      return `${NOTICE_PREFIX}the hours markers are incomplete: the start marker on line ${parsed.line} has no end marker. Add an end marker after it, then try again; nothing was written.`;
    case 'missing-start-marker':
      return `${NOTICE_PREFIX}the hours markers are incomplete: the end marker on line ${parsed.line} has no start marker. Add a start marker before it, then try again; nothing was written.`;
    case 'reversed-markers':
      return `${NOTICE_PREFIX}the hours markers are out of order: the end marker on line ${parsed.line} comes before the start marker on line ${parsed.starts[0]}. Put the start marker before the end marker, then try again; nothing was written.`;
    case 'unclosed-frontmatter':
      return `${NOTICE_PREFIX}the YAML frontmatter starting on line 1 is not closed. Close it with ---, then try again; nothing was written.`;
    case 'unclosed-fence':
      return `${NOTICE_PREFIX}the code fence opened on line ${parsed.line} is not closed, so everything after it counts as code. Close it, then try again; nothing was written.`;
    default:
      return `${NOTICE_PREFIX}the hours markers could not be read safely. Check the markers and try again; nothing was written.`;
  }
}

/** Explains the first marker-shaped line that was not a marker, for insertion. */
function skippedText(parsed: NoteMarkers): string {
  const first = parsed.skipped[0];
  if (!first) return '';
  const region = SKIPPED_REGION_TEXT[first.region] || first.region;
  return ` Marker-shaped text on line ${first.line} was ignored (${region}).`;
}

function emptyOutcome(action: NoteAction): NoteOutcome {
  return {
    action,
    status: 'skipped',
    period: null,
    key: null,
    changed: false,
    snapshot: null,
    reason: null,
    notice: null,
  };
}

function ageClause(read: SnapshotRead): string {
  return read.snapshot
    ? `snapshot ${formatAge(read.ageMs)}`
    : 'no hours snapshot available';
}

function unchangedNotice(key: string, read: SnapshotRead): string {
  return `${NOTICE_PREFIX}${key} is already up to date (${ageClause(read)}).`;
}

function changedDuringWriteNotice(key: string): string {
  return `${NOTICE_PREFIX}${key} changed while the hours block was being written. Refresh it again; nothing was written.`;
}

function notFoundNotice(): string {
  return `${NOTICE_PREFIX}the note could not be read. Check that it still exists and try again; nothing was written.`;
}

export async function decorateNote(
  env: EngineEnv,
  path: string,
  action: NoteAction,
  { prepared = null, calendar = null }: SharedWork = {},
): Promise<NoteOutcome> {
  const outcome = emptyOutcome(action);

  try {
    const calendarConfig = calendar || readCalendarConfiguration(env);

    const content = await env.vault.read(path);
    if (typeof content !== 'string') {
      outcome.reason = 'note-not-found';
      if (action === 'refresh') outcome.notice = notFoundNotice();
      return outcome;
    }

    const settings = env.settings();
    const markers = hoursBlock.inspect(content, settings.insertion);

    if (action === 'create') {
      // A note that already contains markers arrived from somewhere else
      // (most likely sync). Leave every byte of it alone.
      if (markers.state === 'complete') {
        outcome.reason = 'already-has-markers';
        return outcome;
      }
    }

    // Only a periodic note's markers matter: any other note, a new one included,
    // is never told to repair them.
    const recognition = recognizeNote(env, path, calendarConfig);
    if (!recognition.recognized) {
      outcome.reason = recognition.reason;
      if (action === 'refresh') {
        outcome.notice = `${NOTICE_PREFIX}${recognitionText(recognition)}`;
      }
      return outcome;
    }

    // Ambiguity and malformed markers are fail-closed for every single-note
    // operation: no pair is guessed at, no duplicate is deleted.
    if (markers.refused) {
      outcome.reason = markers.reason;
      outcome.notice = markerNotice(markers);
      return outcome;
    }

    outcome.period = recognition.period;
    outcome.key = recognition.key;

    // Desktop rebuilds before every render; mobile has no capability and uses
    // the snapshot already in the vault. A failed rebuild is not fatal. A bulk
    // operation passes the one prepared snapshot it already built.
    const current = prepared && prepared.read ? prepared : await prepareSnapshot(env);
    const { capability, build, read } = current;
    outcome.snapshot = snapshotInfo(read);

    // On desktop, no readable backup and no snapshot means there is nothing
    // trustworthy to render. Leave the note alone and explain why.
    const noReadableBackup = Boolean(build) && build.reason === 'no-readable-backup';
    if (!read.snapshot && (capability || noReadableBackup)) {
      outcome.status = 'no-data';
      outcome.reason = (build && build.reason) || read.reason || 'no-snapshot';
      outcome.notice =
        action === 'create'
          ? `${NOTICE_PREFIX}${noReadableBackupText()}`
          : `${NOTICE_PREFIX}${noSnapshotDesktopText()}`;
      return outcome;
    }

    // Nothing renderable (no tracked hours, no section turned on with a positive
    // count, or no snapshot at all on mobile): write nothing, not even an old
    // `No tracked time.` replacement, and say why.
    if (!hasRenderableActivity(recognition.period, recognition.days, read.snapshot, settings)) {
      outcome.reason = 'no-renderable-data';
      outcome.notice = `${NOTICE_PREFIX}${noRenderableActivityText(recognition.key, action)}`;
      return outcome;
    }

    // The note may have changed since it was read above (sync, another command),
    // so the outcome reports only what the write says happened.
    const result = await hoursBlock.write(env.vault, path, {
      insertion: settings.insertion,
      existing: action === 'create' ? 'keep' : 'replace',
      render: (eol) =>
        renderBlock(recognition, read.snapshot, settings, {
          calendar: calendarConfig,
          now: calendarConfig.now(),
          eol,
        }),
    });

    if (result.status === 'not-found') {
      outcome.reason = 'note-not-found';
      outcome.notice = notFoundNotice();
      return outcome;
    }

    // The block arrived after the note was read: the same silence as a note
    // that had markers from the start.
    if (result.status === 'kept') {
      outcome.reason = 'already-has-markers';
      return outcome;
    }

    if (result.status === 'refused') {
      outcome.reason = 'changed-during-write';
      outcome.notice = changedDuringWriteNotice(recognition.key);
      return outcome;
    }

    if (result.status === 'unchanged') {
      outcome.status = 'unchanged';
      outcome.reason = 'up-to-date';
      outcome.notice = unchangedNotice(recognition.key, read);
      return outcome;
    }

    outcome.status = 'written';
    outcome.changed = true;
    const verb = action === 'create' ? 'added hours block to' : 'refreshed hours block in';
    const skipped = result.markers.state === 'none' ? skippedText(result.markers) : '';
    outcome.notice = `${NOTICE_PREFIX}${verb} ${recognition.key} (${ageClause(read)}).${skipped}`;
    return outcome;
  } catch (error) {
    logFailure('writing the hours block', error);
    outcome.status = 'error';
    outcome.reason = 'unexpected-error';
    outcome.notice = `${NOTICE_PREFIX}the hours block could not be written; nothing was changed. ${TRY_AGAIN}`;
    return outcome;
  }
}
