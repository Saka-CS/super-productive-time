'use strict';

// The shared diagnosis catalog.
//
// Every user-facing diagnostic sentence is built here so one cause cannot drift
// into different wording on different surfaces. The keys are the stable reason
// codes the engine and the adapter already return; the values are plain
// functions of the period label, because the same cause reads differently for
// Daily, Second daily, Weekly, Monthly, Quarterly and Yearly.
//
// The catalog is internal: it is not exported from the engine and it is not a
// public API. Surfaces ask it for a cause and a hint, then add their own
// consequence (`nothing was written`, `the note was left unchanged`, ...).
//
// A missing mapping must never expose a raw reason code. Every lookup in this
// module therefore falls back to understandable prose for unknown keys.

/** The short label a period or series is named by in a sentence. */
const PERIOD_LABELS = {
  daily: 'Daily',
  secondDaily: 'Second daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

/** The standard closing sentence for an unexpected failure. */
const RETRY_REPORT = 'Try again; if this keeps happening, report this message.';

/** Why no note can be recognised when no period series is ready. */
const NO_PERIODS_READY = 'no periodic notes are ready in Calendar Plus';

/** The generic remediation for a note whose period kind cannot be inferred. */
const CONFIGURE_PERIODS =
  'Enable the periods you use and set their Daily, Weekly, Monthly, Quarterly and Yearly ' +
  'folders in Calendar Plus settings, and check they are on in Super Productive Time settings.';

/** The load-time Notice when Calendar Plus cannot be used at all. */
const STARTUP_MISSING_CALENDAR_PLUS =
  'Calendar Plus is not installed or enabled. Install and enable it, then reload Obsidian; ' +
  "periodic notes won't be updated until then.";

const CHOOSE_BACKUP_FOLDER =
  'Choose your backup folder in Super Productive Time settings or use Detect.';

/**
 * The short cause names used by backup discovery and the settings panel. The
 * no-backups-found row is deliberately short because both surfaces wrap it in
 * their own sentence ("no Super Productivity backups were found (...)" and
 * "Backups: not found (...)").
 *
 * @type {Record<string, string>}
 */
const DISCOVERY_REASON_TEXT = {
  'no-filesystem': 'filesystem access is unavailable on this device',
  'no-candidates': 'no Super Productivity backup location applies to this system',
  'no-backups-found': 'in the known locations',
  'no-backups-found-partial': 'some known folders could not be read',
  'discovery-failed': 'backup detection could not run',
};

const DISCOVERY_REASON_FALLBACK = 'the backup locations could not be checked';

/** The per-candidate failure prose shown in the engine's discovery result. */
const CANDIDATE_REASON_TEXT = {
  'not-found': 'the directory does not exist',
  unreadable: 'the directory could not be read',
  'no-backups': 'the directory holds no JSON backup files',
};

const CANDIDATE_REASON_FALLBACK = 'the directory could not be used';

/** Why a manually configured backups directory cannot be used. */
const BACKUPS_STATUS_REASON_TEXT = {
  unreadable: 'the configured backups directory could not be read',
  'no-backups': 'the configured backups directory holds no JSON backup files',
  'not-found': 'the configured backups directory does not exist',
};

const BACKUPS_STATUS_FALLBACK = 'the configured backups directory could not be used';

/** Every prose value a backup surface may safely display. */
const BACKUP_CAUSE_TEXTS = new Set([
  ...Object.values(DISCOVERY_REASON_TEXT),
  ...Object.values(BACKUPS_STATUS_REASON_TEXT),
]);

const BACKUP_REASON_FALLBACKS = {
  'backups-unreadable': 'the backups directory could not be read',
  'no-readable-backup': 'no readable Super Productivity backup was found',
};

/**
 * Load-time snapshot rebuild failures a person can act on. "No backups" is a
 * normal state and is deliberately absent, so it stays quiet on every start.
 *
 * @type {Record<string, {cause: string, hint: string}>}
 */
const SNAPSHOT_BUILD_FAILURES = {
  'backups-unreadable': {
    cause: 'the backups directory could not be read',
    hint: CHOOSE_BACKUP_FOLDER,
  },
  'no-readable-backup': {
    cause: 'no readable Super Productivity backup was found',
    hint: CHOOSE_BACKUP_FOLDER,
  },
  'snapshot-write-failed': {
    cause: 'the hours snapshot could not be written',
    hint:
      'Check that the plugin folder is writable, then refresh a periodic note; if this keeps ' +
      'happening, report this message.',
  },
  'discovery-failed': {
    cause: 'backup detection could not run',
    hint: 'Enter your backup folder in Super Productive Time settings, then refresh a periodic note.',
  },
};

/** The hint Detect failure adds after naming the detection cause. */
const DETECTION_FAILURE_HINT =
  'Check the backup folder or enter its path in Super Productive Time settings.';

/** Every prose value the Detect failure may safely display. */
const DETECTION_CAUSE_TEXTS = new Set(Object.values(DISCOVERY_REASON_TEXT));

/** How a phone gets the hours snapshot: sync delivers the plugin's folder. */
const TURN_ON_PLUGIN_FOLDER_SYNC = 'turn on plugin-folder sync for this device';

/** The row for a snapshot file that exists but cannot be read or parsed. */
const SNAPSHOT_FILE_UNREADABLE = {
  cause: 'the snapshot file could not be read',
  hint:
    `Refresh a periodic note on desktop to rebuild it; on mobile, ${TURN_ON_PLUGIN_FOLDER_SYNC} ` +
    'and wait for sync.',
};

/** Snapshot rows for the settings panel; the mobile half of a hint matters. */
const SNAPSHOT_UNAVAILABLE = {
  'no-snapshot': {
    cause: 'no snapshot has been written yet',
    hint:
      'Refresh a periodic note on desktop to create a snapshot; on mobile, ' +
      `${TURN_ON_PLUGIN_FOLDER_SYNC}.`,
  },
  'invalid-snapshot': SNAPSHOT_FILE_UNREADABLE,
  'snapshot-unreadable': SNAPSHOT_FILE_UNREADABLE,
};

const SNAPSHOT_UNAVAILABLE_FALLBACK = {
  cause: 'the snapshot is unavailable',
  hint: `Refresh a periodic note on desktop, or on mobile ${TURN_ON_PLUGIN_FOLDER_SYNC} and wait for sync.`,
};

/**
 * The prose a discovery failure carries. Unknown reasons fall back to a
 * generic sentence rather than the stable code.
 *
 * @param {string|null} reason
 * @param {{unreadable?: boolean}} [detail]
 * @returns {string}
 */
function discoveryReasonText(reason, { unreadable = false } = {}) {
  if (reason === 'no-backups-found' && unreadable) {
    return DISCOVERY_REASON_TEXT['no-backups-found-partial'];
  }
  return DISCOVERY_REASON_TEXT[reason] || DISCOVERY_REASON_FALLBACK;
}

/** The prose for one failed discovery candidate. */
function candidateReasonText(reason) {
  return CANDIDATE_REASON_TEXT[reason] || CANDIDATE_REASON_FALLBACK;
}

/** The prose for a manually configured backups directory that cannot be used. */
function backupsStatusReasonText(detail) {
  return BACKUPS_STATUS_REASON_TEXT[detail] || BACKUPS_STATUS_FALLBACK;
}

/**
 * A backup cause that is safe to show. Only catalog prose is accepted from a
 * result; anything else is replaced by catalog prose for the reason, and then
 * by the caller's generic fallback. A raw reason code can never pass through.
 *
 * @param {{reason?: string|null, reasonText?: string|null}|null} result
 * @param {string} fallback
 * @returns {string}
 */
function safeBackupCause(result, fallback) {
  const text = result && result.reasonText;
  if (typeof text === 'string' && BACKUP_CAUSE_TEXTS.has(text)) return text;

  const reason = result && result.reason;
  if (reason && BACKUP_REASON_FALLBACKS[reason]) return BACKUP_REASON_FALLBACKS[reason];
  if (reason && DISCOVERY_REASON_TEXT[reason]) return DISCOVERY_REASON_TEXT[reason];
  return fallback;
}

/** A detection cause that is safe to show; raw codes are never accepted. */
function safeDetectionCause(result) {
  const text = result && result.reasonText;
  if (typeof text === 'string' && DETECTION_CAUSE_TEXTS.has(text)) return text;
  return discoveryReasonText(result && result.reason);
}

/**
 * The Detect failure Notice. The detection cause is kept when the catalog
 * knows it; a missing or unknown cause falls back to understandable text.
 *
 * @param {{reason?: string|null, reasonText?: string|null}|null} result
 * @returns {string}
 */
function detectionFailureText(result) {
  return `no Super Productivity backups were found (${safeDetectionCause(result)}). ${DETECTION_FAILURE_HINT}`;
}

/**
 * The load-time snapshot Notice for a surfaced rebuild failure, or null for a
 * normal or unrecognised state (which must stay silent rather than show a code).
 *
 * @param {string} reason
 * @returns {string|null}
 */
function snapshotBuildFailureText(reason) {
  const parts = SNAPSHOT_BUILD_FAILURES[reason];
  return parts ? causeHint(parts) : null;
}

/**
 * The cause and hint for an unavailable snapshot row in the settings panel.
 *
 * @param {string|null} reason
 * @returns {{cause: string, hint: string}}
 */
function snapshotUnavailableText(reason) {
  return SNAPSHOT_UNAVAILABLE[reason] || SNAPSHOT_UNAVAILABLE_FALLBACK;
}

/**
 * Cause and hint per stable reason code. `label` is the series or kind label
 * already chosen by the caller (for example `Daily` or `Second daily`).
 *
 * @type {Record<string, (context: {label: string}) => {cause: string, hint: string}>}
 */
const REASONS = {
  'calendar-plus-missing': () => ({
    cause: 'Calendar Plus is not installed or enabled',
    hint: 'Install and enable Calendar Plus, then reload Obsidian.',
  }),
  'disabled-in-calendar-plus': ({ label }) => ({
    cause: `${label} is disabled in Calendar Plus`,
    hint: `Enable ${label} in Calendar Plus settings.`,
  }),
  'empty-folder': ({ label }) => ({
    cause: `no ${label} folder is set in Calendar Plus`,
    hint: `Set the ${label} folder in Calendar Plus settings.`,
  }),
  'same-folder-as-daily': () => ({
    cause: 'Second daily uses the same folder as Daily',
    hint: 'Choose a different folder for Second daily in Calendar Plus settings, or turn it off.',
  }),
  'disabled-in-settings': ({ label }) => ({
    cause: `${label} is switched off in Super Productive Time`,
    hint: `Turn ${label} back on in Super Productive Time settings.`,
  }),
  'empty-format': ({ label }) => ({
    cause: `no ${label} filename format is set in Calendar Plus`,
    hint: `Set a filename format for ${label} in Calendar Plus settings.`,
  }),
  'not-configured': ({ label }) => ({
    cause: `${label} is not configured`,
    hint: `Choose a folder for ${label} in Calendar Plus settings.`,
  }),
};

/** The unknown row: a reason with no prose never leaks its raw code. */
function unknownReason({ label }) {
  return {
    cause: `${label} is not configured as expected`,
    hint: 'Check the period in Calendar Plus settings and in Super Productive Time settings.',
  };
}

/**
 * Cause and hint for a reason code. Unknown codes use the generic row.
 *
 * @param {string|null} reason
 * @param {{period?: string, series?: string, label?: string}} [context]
 * @returns {{cause: string, hint: string}}
 */
function describeReason(reason, context = {}) {
  const label =
    context.label ||
    PERIOD_LABELS[context.series] ||
    PERIOD_LABELS[context.period] ||
    'the period';
  const build = REASONS[reason] || unknownReason;
  return build({ label });
}

/** The generic cause and hint for a note whose period kind cannot be inferred. */
function noPeriodsReady() {
  return { cause: NO_PERIODS_READY, hint: CONFIGURE_PERIODS };
}

/** `text` gains a final full stop unless it already ends a sentence. */
function withFullStop(text) {
  const value = String(text);
  return /[.!?]$/.test(value) ? value : `${value}.`;
}

/** `hint` loses its final full stop so it can be joined to a consequence. */
function withoutFullStop(text) {
  return String(text).replace(/\.$/, '');
}

/**
 * Joins a catalog cause and hint into one complete sentence pair. A row with
 * no hint (the cause already says everything a person can act on) is just
 * the cause as a sentence.
 */
function causeHint(parts) {
  if (!parts.hint) return withFullStop(parts.cause);
  return `${parts.cause}. ${withFullStop(parts.hint)}`;
}

/**
 * Joins a cause and hint to a surface-specific consequence, matching the
 * message contract: cause, then fix, then what happened to the vault.
 *
 * @param {{cause: string, hint: string}} parts
 * @param {string} consequence without a final full stop
 */
function withConsequence(parts, consequence) {
  return `${parts.cause}. ${withoutFullStop(parts.hint)}; ${consequence}.`;
}

// Surface paragraphs that repeat a cause and hint on a Notices-and-modal
// surface. They live here with the rest of the prose so they cannot drift.

const NO_READABLE_BACKUP = {
  cause: 'no readable Super Productivity backup was found; the note was left unchanged',
  hint: 'Choose your backup folder in Super Productive Time settings or use Detect, then try again.',
};

const NO_SNAPSHOT_DESKTOP = {
  cause: 'no hours snapshot is available; the note was left unchanged',
  hint:
    'Refresh on desktop after choosing your Super Productivity backup folder, or wait for sync ' +
    'on mobile.',
};

const NO_RENDERABLE_ACTIVITY_TO_BACKFILL = {
  cause: 'there are no tracked hours or enabled activity to backfill',
  hint:
    'Track time in Super Productivity, or turn on Focus sessions or Tasks done for a period ' +
    'that has them, then try again.',
};

/**
 * A period with no renderable activity: no tracked hours and no enabled focus
 * or tasks-done detail with a positive count. The cause names the consequence
 * itself and carries no hint, matching the spec's single-sentence warning.
 */
const NO_RENDERABLE_ACTIVITY = (key, action) => ({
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
const NO_RENDERABLE_ACTIVITY_SKIPPED = (count) => ({
  cause: `skipped ${count} ${count === 1 ? 'note' : 'notes'} with no tracked hours or enabled details`,
  hint: null,
});

const NOTHING_SELECTED = {
  cause: 'nothing was selected; no notes were written',
  hint: 'Select at least one period and try again.',
};

const NO_BACKFILL_SNAPSHOT = {
  cause: 'no hours snapshot is available; nothing was written',
  hint:
    'Refresh on desktop, or turn on plugin-folder sync on this device and wait for sync, ' +
    'then try again.',
};

/**
 * The backfill modal's warning. Backfill creates and changes notes in bulk, so
 * the person is told to back up their vault before confirming.
 */
const BACKFILL_WARNING =
  'Backfill creates and changes periodic notes in bulk. Back up your vault before you run it.';

/** Appended to a backfill result that kept some notes unwritten. */
const BACKFILL_FAILED_RETRY = ' Run the backfill again to retry failed notes.';

function noReadableBackupText() {
  return causeHint(NO_READABLE_BACKUP);
}

function noSnapshotDesktopText() {
  return causeHint(NO_SNAPSHOT_DESKTOP);
}

function noRenderableActivityToBackfillText() {
  return causeHint(NO_RENDERABLE_ACTIVITY_TO_BACKFILL);
}

/**
 * The single-note warning for a period without renderable activity.
 *
 * @param {string} key the period key, e.g. "2026-W51"
 * @param {'create'|'refresh'} action
 */
function noRenderableActivityText(key, action) {
  return causeHint(NO_RENDERABLE_ACTIVITY(key, action));
}

/** The bulk-refresh clause counting notes skipped without renderable activity. */
function noRenderableActivitySkippedClause(count) {
  return NO_RENDERABLE_ACTIVITY_SKIPPED(count).cause;
}

function nothingSelectedText() {
  return causeHint(NOTHING_SELECTED);
}

function noBackfillSnapshotText() {
  return causeHint(NO_BACKFILL_SNAPSHOT);
}

function backfillWarningText() {
  return BACKFILL_WARNING;
}

/**
 * The sentence a person sees when a single note is not recognised. The caller
 * adds the `Super Productive Time: ` prefix.
 *
 * @param {{reason: string|null, diagnostics?: object|null}} recognition
 * @returns {string}
 */
function recognitionText(recognition) {
  const diagnostics = recognition.diagnostics || {};
  const kindLabel = PERIOD_LABELS[diagnostics.period];
  const seriesLabel = PERIOD_LABELS[diagnostics.series];
  const written = 'nothing was written';

  switch (recognition.reason) {
    case 'calendar-plus-missing':
      return `this note isn't a periodic note: ${withConsequence(
        describeReason('calendar-plus-missing'),
        written,
      )}`;

    case 'not-a-markdown-note':
      return (
        "this note isn't a periodic note because it isn't a Markdown (.md) file. " +
        `Open a Markdown note and try again; ${written}.`
      );

    case 'no-configured-period': {
      if (seriesLabel && diagnostics.reason) {
        return `this note isn't a periodic note: ${withConsequence(
          describeReason(diagnostics.reason, { series: diagnostics.series }),
          written,
        )}`;
      }
      return `this note isn't a periodic note because ${withConsequence(
        noPeriodsReady(),
        written,
      )}`;
    }

    case 'not-in-period-folder':
      if (kindLabel) {
        return (
          `this note isn't a periodic note: it isn't inside a configured ${kindLabel} folder. ` +
          `Move it into the ${kindLabel} folder or change the ${kindLabel} folder in ` +
          `Calendar Plus settings; ${written}.`
        );
      }
      return (
        "this note isn't a periodic note: it isn't inside a configured periodic-notes folder. " +
        `Move it into a configured folder or set its folder in Calendar Plus settings; ${written}.`
      );

    case 'title-does-not-match-format':
      if (seriesLabel && diagnostics.format) {
        return (
          `this note isn't a periodic note: its title doesn't match the ${seriesLabel} ` +
          `filename format (${diagnostics.format}). Rename the note to match that format or ` +
          `change the format in Calendar Plus settings; ${written}.`
        );
      }
      return (
        "this note isn't a periodic note: its title doesn't match the configured filename " +
        `format. Rename the note to match the format or change it in Calendar Plus settings; ` +
        `${written}.`
      );

    default:
      return `this note isn't a periodic note: ${withConsequence(
        describeReason(recognition.reason, {
          period: diagnostics.period,
          series: diagnostics.series,
        }),
        written,
      )}`;
  }
}

module.exports = {
  PERIOD_LABELS,
  RETRY_REPORT,
  STARTUP_MISSING_CALENDAR_PLUS,
  discoveryReasonText,
  candidateReasonText,
  backupsStatusReasonText,
  safeBackupCause,
  detectionFailureText,
  snapshotBuildFailureText,
  snapshotUnavailableText,
  describeReason,
  noPeriodsReady,
  withConsequence,
  causeHint,
  withFullStop,
  recognitionText,
  noReadableBackupText,
  noSnapshotDesktopText,
  noRenderableActivityToBackfillText,
  noRenderableActivityText,
  noRenderableActivitySkippedClause,
  nothingSelectedText,
  noBackfillSnapshotText,
  backfillWarningText,
  BACKFILL_FAILED_RETRY,
};
