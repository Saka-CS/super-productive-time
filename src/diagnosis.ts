// The shared diagnosis catalog.
//
// Every user-facing diagnostic sentence is built here so one cause cannot drift
// into different wording on different surfaces. The keys are the stable reason
// codes the engine and the adapter already return; the values are plain
// functions of the period and its filename format, because the same cause reads
// differently for Daily, Weekly, Monthly, Quarterly and Yearly.
//
// The catalog is internal: it is not exported from the engine and it is not a
// public API. Surfaces ask it for a cause and a hint, then add their own
// consequence (`nothing was written`, `the note was left unchanged`, ...).
// `logFailure` is here too: it keeps the error those sentences leave out.
//
// A missing mapping must never expose a raw reason code. Every lookup in this
// module therefore falls back to understandable prose for unknown keys.

import type { NoteAction } from './decorate.ts';
// PERIOD_LABELS: the short label a period is named by in a sentence.
import { DEFAULT_FORMATS, PERIOD_SHORT_LABELS as PERIOD_LABELS } from './settings.ts';
import type { Period } from './settings.ts';

/** A cause and what a person can do about it; null when the cause says it all. */
interface CauseHint {
  cause: string;
  hint: string | null;
}

/** A cause that always comes with a hint. */
interface CauseWithHint extends CauseHint {
  hint: string;
}

/** The part of a detection or backups result that names what went wrong. */
interface BackupFailure {
  reason?: string | null;
  reasonText?: string | null;
}

/** The part of a note's recognition that explains a refusal. */
interface RecognitionRefusal {
  reason: string | null;
  diagnostics?: {
    period?: Period;
    reason?: string | null;
    format?: string | null;
    readsPath?: boolean;
  } | null;
}

/** The closing sentence for an unexpected failure that can be repeated. */
export const TRY_AGAIN = 'Try again.';

/**
 * Keeps the error behind a failure message, which the message itself never
 * shows, in the developer console.
 *
 * @param doing what was being done, e.g. "running the backfill"
 */
export function logFailure(doing: string, error: unknown): void {
  console.error(`Super Productive Time: ${doing}`, error);
}

/** Why no note can be recognised when no period is set up. */
const NO_PERIODS_READY = 'no periodic notes are set up';

/** The generic remediation for a note whose period kind cannot be inferred. */
const CONFIGURE_PERIODS =
  'Turn on the periods you use and set their folders and filename formats in ' +
  'Super Productive Time settings.';

const CHOOSE_BACKUP_FOLDER =
  'Choose your backup folder in Super Productive Time settings or use Detect.';

/**
 * The short cause names used by backup discovery and setup health. The
 * no-backups-found row is deliberately short because both surfaces wrap it in
 * their own sentence ("no Super Productivity backups were found (...)" and
 * "Backups: not found (...)").
 */
const DISCOVERY_REASON_TEXT: Record<string, string> = {
  'no-filesystem': 'filesystem access is unavailable on this device',
  'no-candidates': 'no Super Productivity backup location applies to this system',
  'no-backups-found': 'in the known locations',
  'no-backups-found-partial': 'some known folders could not be read',
  'no-readable-backup': 'the known locations hold only unreadable files',
  'discovery-failed': 'backup detection could not run',
};

const DISCOVERY_REASON_FALLBACK = 'the backup locations could not be checked';

/** The per-candidate failure prose shown in the engine's discovery result. */
const CANDIDATE_REASON_TEXT: Record<string, string> = {
  'not-found': 'the directory does not exist',
  unreadable: 'the directory could not be read',
  'no-backups': 'the directory holds no JSON backup files',
  'no-readable-backup': 'none of its JSON files is a readable Super Productivity backup',
};

const CANDIDATE_REASON_FALLBACK = 'the directory could not be used';

/** Why a manually configured backups directory cannot be used. */
const BACKUPS_STATUS_REASON_TEXT: Record<string, string> = {
  unreadable: 'the configured backups directory could not be read',
  'no-backups': 'the configured backups directory holds no JSON backup files',
  'no-readable-backup': 'none of its JSON files is a readable Super Productivity backup',
  'not-found': 'the configured backups directory does not exist',
};

const BACKUPS_STATUS_FALLBACK = 'the configured backups directory could not be used';

/** Every prose value a backup surface may safely display. */
const BACKUP_CAUSE_TEXTS = new Set([
  ...Object.values(DISCOVERY_REASON_TEXT),
  ...Object.values(BACKUPS_STATUS_REASON_TEXT),
]);

const BACKUP_REASON_FALLBACKS: Record<string, string> = {
  'backups-unreadable': 'the backups directory could not be read',
  'no-readable-backup': 'no readable Super Productivity backup was found',
};

/** Why the snapshot could not be built, shared by the load-time and note Notices. */
const BUILD_FAILURE_CAUSES = {
  'backups-unreadable': 'the backups directory could not be read',
  'no-readable-backup': 'no readable Super Productivity backup was found',
  'snapshot-write-failed': 'the hours snapshot could not be written',
  'discovery-failed': 'backup detection could not run',
};

/**
 * Load-time snapshot rebuild failures a person can act on. "No backups" is a
 * normal state and is deliberately absent, so it stays quiet on every start.
 */
const SNAPSHOT_BUILD_FAILURES: Record<string, CauseWithHint> = {
  'backups-unreadable': {
    cause: BUILD_FAILURE_CAUSES['backups-unreadable'],
    hint: CHOOSE_BACKUP_FOLDER,
  },
  'no-readable-backup': {
    cause: BUILD_FAILURE_CAUSES['no-readable-backup'],
    hint: CHOOSE_BACKUP_FOLDER,
  },
  'snapshot-write-failed': {
    cause: BUILD_FAILURE_CAUSES['snapshot-write-failed'],
    hint: 'Check that the plugin folder is writable, then refresh a periodic note.',
  },
  'discovery-failed': {
    cause: BUILD_FAILURE_CAUSES['discovery-failed'],
    hint: 'Enter your backup folder in Super Productive Time settings, then refresh a periodic note.',
  },
};

/** The hint Detect failure adds after naming the detection cause. */
const DETECTION_FAILURE_HINT =
  'Check the backup folder or enter its path in Super Productive Time settings.';

/** Every prose value the Detect failure may safely display. */
const DETECTION_CAUSE_TEXTS = new Set(Object.values(DISCOVERY_REASON_TEXT));

/**
 * The prose a discovery failure carries. Unknown reasons fall back to a
 * generic sentence rather than the stable code.
 */
export function discoveryReasonText(
  reason: string | null | undefined,
  { unreadable = false }: { unreadable?: boolean } = {},
): string {
  if (reason === 'no-backups-found' && unreadable) {
    return DISCOVERY_REASON_TEXT['no-backups-found-partial']!;
  }
  return (reason && DISCOVERY_REASON_TEXT[reason]) || DISCOVERY_REASON_FALLBACK;
}

/** The prose for one failed discovery candidate. */
export function candidateReasonText(reason: string): string {
  return CANDIDATE_REASON_TEXT[reason] || CANDIDATE_REASON_FALLBACK;
}

/** The prose for a manually configured backups directory that cannot be used. */
export function backupsStatusReasonText(detail: string | null): string {
  return (detail && BACKUPS_STATUS_REASON_TEXT[detail]) || BACKUPS_STATUS_FALLBACK;
}

/**
 * A backup cause that is safe to show. Only catalog prose is accepted from a
 * result; anything else is replaced by catalog prose for the reason, and then
 * by the caller's generic fallback. A raw reason code can never pass through.
 */
export function safeBackupCause<F extends string | null>(result: BackupFailure | null, fallback: F): string | F {
  const text = result && result.reasonText;
  if (typeof text === 'string' && BACKUP_CAUSE_TEXTS.has(text)) return text;

  const reason = result && result.reason;
  if (reason && BACKUP_REASON_FALLBACKS[reason]) return BACKUP_REASON_FALLBACKS[reason];
  if (reason && DISCOVERY_REASON_TEXT[reason]) return DISCOVERY_REASON_TEXT[reason];
  return fallback;
}

/** A detection cause that is safe to show; raw codes are never accepted. */
function safeDetectionCause(result: BackupFailure | null): string {
  const text = result && result.reasonText;
  if (typeof text === 'string' && DETECTION_CAUSE_TEXTS.has(text)) return text;
  return discoveryReasonText(result && result.reason);
}

/**
 * The Detect failure Notice. The detection cause is kept when the catalog
 * knows it; a missing or unknown cause falls back to understandable text.
 */
export function detectionFailureText(result: BackupFailure | null): string {
  return `no Super Productivity backups were found (${safeDetectionCause(result)}). ${DETECTION_FAILURE_HINT}`;
}

/**
 * The load-time snapshot Notice for a surfaced rebuild failure, or null for a
 * normal or unrecognised state (which must stay silent rather than show a code).
 */
export function snapshotBuildFailureText(reason: string | null): string | null {
  const parts = reason && SNAPSHOT_BUILD_FAILURES[reason];
  return parts ? causeHint(parts) : null;
}

/** The page that explains `mismatching-format` (#98). Released versions link to it: do not move it. */
const FILENAME_FORMATS_PAGE =
  'https://github.com/Saka-CS/super-productive-time/blob/master/docs/filename-formats.md';

/** Where every fix below is made, when said outside the settings tab. */
const IN_SETTINGS = 'in Super Productive Time settings';

interface ReasonContext {
  label: string;
  period?: Period;
  format?: string | null;
}

interface ReasonParts {
  cause: string;
  fix: string;
  /** a second place the same fix must be made, outside this plugin */
  alsoIn?: string;
  /** the address of a page that explains the cause further */
  readMore?: string;
}

/**
 * Cause and fix per stable reason code. `label` is the period label already
 * chosen by the caller (for example `Daily` or `Weekly`). The fix is said
 * without where it is made; `describeReason` adds that for every surface but
 * the settings tab itself.
 */
const REASONS: Record<string, (context: ReasonContext) => ReasonParts> = {
  'disabled-in-settings': ({ label }) => ({
    cause: `${label} is switched off`,
    fix: `Turn ${label} on`,
  }),
  'empty-folder': ({ label }) => ({
    cause: `no ${label} folder is set`,
    fix: `Set the ${label} folder`,
  }),
  'empty-format': ({ label }) => ({
    cause: `no ${label} filename format is set`,
    fix: `Set a filename format for ${label}`,
  }),
  'mismatching-format': ({ label, period, format }) => ({
    cause: `the ${label.toLowerCase()} filename format${format ? ` "${format}"` : ''} can produce mismatching dates`,
    fix: period ? `Use ${DEFAULT_FORMATS[period]}` : 'Change the filename format',
    alsoIn: `in the tool that creates your ${label.toLowerCase()} notes`,
    readMore: FILENAME_FORMATS_PAGE,
  }),
  'partial-date-format': ({ label }) => ({
    cause: `the ${label} filename format does not name a full date (year, month and day)`,
    fix: `Put the year, month and day in the ${label} filename format`,
  }),
};

/** The unknown row: a reason with no prose never leaks its raw code. */
function unknownReason({ label }: ReasonContext): ReasonParts {
  return {
    cause: `${label} is not configured as expected`,
    fix: 'Check the period',
  };
}

/**
 * Cause and hint for a reason code. Unknown codes use the generic row.
 * `cause` runs on inside a sentence and `causeSentence` stands alone; `hint`
 * says where the fix is made and `hintHere` is the same fix said on the
 * settings tab, where that goes without saying. `readMore` is the page that
 * explains the cause further, which only the settings tab links to.
 */
export function describeReason(
  reason: string | null,
  context: Partial<ReasonContext> = {},
): CauseWithHint & { causeSentence: string; hintHere: string; readMore?: string } {
  const label =
    context.label ||
    (context.period && PERIOD_LABELS[context.period]) ||
    'the period';
  const build = (reason && REASONS[reason]) || unknownReason;
  const { cause, fix, alsoIn, readMore } = build({ ...context, label });
  return {
    cause,
    causeSentence: `${cause.charAt(0).toUpperCase()}${cause.slice(1)}.`,
    hint: `${fix} ${IN_SETTINGS}${alsoIn ? ` and ${alsoIn}` : ''}.`,
    hintHere: `${fix}${alsoIn ? ` here and ${alsoIn}` : ''}.`,
    ...(readMore ? { readMore } : {}),
  };
}

/** The generic cause and hint for a note whose period kind cannot be inferred. */
export function noPeriodsReady(): CauseWithHint {
  return { cause: NO_PERIODS_READY, hint: CONFIGURE_PERIODS };
}

/** `text` gains a final full stop unless it already ends a sentence. */
export function withFullStop(text: string): string {
  const value = String(text);
  return /[.!?]$/.test(value) ? value : `${value}.`;
}

/** `hint` loses its final full stop so it can be joined to a consequence. */
function withoutFullStop(text: string): string {
  return String(text).replace(/\.$/, '');
}

/**
 * Joins a catalog cause and hint into one complete sentence pair. A row with
 * no hint (the cause already says everything a person can act on) is just
 * the cause as a sentence.
 */
export function causeHint(parts: CauseHint): string {
  if (!parts.hint) return withFullStop(parts.cause);
  return `${parts.cause}. ${withFullStop(parts.hint)}`;
}

/**
 * Joins a cause and hint to a surface-specific consequence, matching the
 * message contract: cause, then fix, then what happened to the vault.
 *
 * @param consequence without a final full stop
 */
export function withConsequence(parts: CauseWithHint, consequence: string): string {
  return `${parts.cause}. ${withoutFullStop(parts.hint)}; ${consequence}.`;
}

// Surface paragraphs that repeat a cause and hint on a Notices-and-modal
// surface. They live here with the rest of the prose so they cannot drift.

const CHOOSE_BACKUP_FOLDER_AND_RETRY =
  'Choose your backup folder in Super Productive Time settings or use Detect, then try again.';

const NO_BACKUPS_FOUND = {
  cause: 'no Super Productivity backups were found; nothing was written',
  hint: CHOOSE_BACKUP_FOLDER_AND_RETRY,
};

const DAMAGED_SNAPSHOT = {
  cause: 'the hours snapshot on this device could not be read; nothing was written',
  hint: 'Rebuild it on desktop and wait for sync, then try again.',
};

/**
 * Why an operation has no hours snapshot to render from. The file's own
 * reasons reach a person only on a phone, which cannot build one.
 */
const MISSING_SNAPSHOT: Record<string, CauseWithHint> = {
  'no-snapshot': {
    cause: 'no hours snapshot has reached this device; nothing was written',
    hint: 'Turn on plugin-folder sync on this device and wait for sync, then try again.',
  },
  'invalid-snapshot': DAMAGED_SNAPSHOT,
  'snapshot-unreadable': DAMAGED_SNAPSHOT,
  'no-candidates': NO_BACKUPS_FOUND,
  'no-backups-found': NO_BACKUPS_FOUND,
  'no-readable-backup': {
    cause: `${BUILD_FAILURE_CAUSES['no-readable-backup']}; nothing was written`,
    hint: CHOOSE_BACKUP_FOLDER_AND_RETRY,
  },
  'backups-unreadable': {
    cause: `${BUILD_FAILURE_CAUSES['backups-unreadable']}; nothing was written`,
    hint: CHOOSE_BACKUP_FOLDER_AND_RETRY,
  },
  'discovery-failed': {
    cause: `${BUILD_FAILURE_CAUSES['discovery-failed']}; nothing was written`,
    hint: 'Enter your backup folder in Super Productive Time settings, then try again.',
  },
  'snapshot-write-failed': {
    cause: `${BUILD_FAILURE_CAUSES['snapshot-write-failed']}; nothing was written to your notes`,
    hint: 'Check that the plugin folder is writable, then try again.',
  },
};

const MISSING_SNAPSHOT_FALLBACK = {
  cause: 'the hours snapshot could not be built; nothing was written',
  hint: TRY_AGAIN,
};

const NO_RENDERABLE_ACTIVITY_TO_BACKFILL = {
  cause: 'there are no tracked hours or enabled activity to backfill',
  hint:
    'Track time in Super Productivity, or turn on Focus or Tasks done for a period ' +
    'that has them, then try again.',
};

/**
 * A period with no renderable activity: no tracked hours and no enabled focus
 * or tasks-done section with a positive count. The cause names the consequence
 * itself and carries no hint, matching the spec's single-sentence warning.
 */
const NO_RENDERABLE_ACTIVITY = (key: string, action: NoteAction): CauseHint => ({
  cause: `${key} has no tracked hours or enabled details; ${
    action === 'create' ? 'nothing was added' : 'left the note unchanged'
  }`,
  hint: null,
});

/**
 * The bulk-refresh clause for notes skipped without renderable activity. It is
 * a clause inside the summary sentence, so it has no hint of its own; the
 * summary's failure guidance is reserved for real failures.
 */
const NO_RENDERABLE_ACTIVITY_SKIPPED = (count: number): CauseHint => ({
  cause: `skipped ${count} ${count === 1 ? 'note' : 'notes'} with no tracked hours or enabled details`,
  hint: null,
});

const NOTHING_SELECTED = {
  cause: 'nothing was selected; no notes were written',
  hint: 'Select at least one period and try again.',
};

/**
 * The backfill modal's warning. Backfill creates and changes notes in bulk, so
 * the person is told to back up their vault before confirming.
 */
export const BACKFILL_WARNING =
  'Backfill creates and changes periodic notes in bulk. Back up your vault before you run it.';

/** Appended to a backfill result that kept some notes unwritten. */
export const BACKFILL_FAILED_RETRY = ' Run the backfill again to retry failed notes.';

/** Why there is no hours snapshot, that nothing was written, and the fix. */
export function missingSnapshotText(reason: string): string {
  return causeHint(MISSING_SNAPSHOT[reason] || MISSING_SNAPSHOT_FALLBACK);
}

export function noRenderableActivityToBackfillText(): string {
  return causeHint(NO_RENDERABLE_ACTIVITY_TO_BACKFILL);
}

/**
 * The single-note warning for a period without renderable activity.
 *
 * @param key the period key, e.g. "2026-W51"
 */
export function noRenderableActivityText(key: string, action: NoteAction): string {
  return causeHint(NO_RENDERABLE_ACTIVITY(key, action));
}

/** The bulk-refresh clause counting notes skipped without renderable activity. */
export function noRenderableActivitySkippedClause(count: number): string {
  return NO_RENDERABLE_ACTIVITY_SKIPPED(count).cause;
}

export function nothingSelectedText(): string {
  return causeHint(NOTHING_SELECTED);
}

/**
 * The sentence a person sees when a single note is not recognised. The caller
 * adds the `Super Productive Time: ` prefix.
 */
export function recognitionText(recognition: RecognitionRefusal): string {
  const diagnostics = recognition.diagnostics || {};
  const label = diagnostics.period && PERIOD_LABELS[diagnostics.period];
  const written = 'nothing was written';

  switch (recognition.reason) {
    case 'not-a-markdown-note':
      return (
        "this note isn't a periodic note because it isn't a Markdown (.md) file. " +
        `Open a Markdown note and try again; ${written}.`
      );

    case 'no-usable-period': {
      if (label && diagnostics.reason) {
        return withConsequence(
          describeReason(diagnostics.reason, {
            period: diagnostics.period,
            format: diagnostics.format,
          }),
          written,
        );
      }
      return `this note isn't a periodic note because ${withConsequence(
        noPeriodsReady(),
        written,
      )}`;
    }

    case 'not-in-period-folder':
      if (label) {
        return (
          `this ${label} note isn't inside the ${label} folder. ` +
          `Move it into the ${label} folder or change the ${label} folder in ` +
          `Super Productive Time settings; ${written}.`
        );
      }
      return (
        "this note isn't a periodic note: it isn't inside a configured periodic-notes folder. " +
        `Move it into a configured folder or set its folder in Super Productive Time settings; ${written}.`
      );

    case 'title-does-not-match-format':
      if (label && diagnostics.format) {
        return (
          `this note's ${diagnostics.readsPath ? 'path' : 'title'} doesn't match the ${label} ` +
          `filename format (${diagnostics.format}). ` +
          `${diagnostics.readsPath ? 'Move or rename' : 'Rename'} the note to match that format or ` +
          `change the format in Super Productive Time settings; ${written}.`
        );
      }
      return (
        "this note isn't a periodic note: its title doesn't match the configured filename " +
        `format. Rename the note to match the format or change it in Super Productive Time settings; ` +
        `${written}.`
      );

    default:
      return `this note isn't a periodic note: ${withConsequence(
        describeReason(recognition.reason, { period: diagnostics.period }),
        written,
      )}`;
  }
}
