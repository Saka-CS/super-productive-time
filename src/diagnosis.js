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
// A missing mapping must never expose a raw reason code. `describeReason`
// therefore falls back to the unknown row from the spec.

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
const UNEXPECTED_FAILURE = 'Try again; if this keeps happening, report this message.';

/** The same sentence, named for surfaces that simply need a retry hint. */
const RETRY_REPORT = UNEXPECTED_FAILURE;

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
      'Check that the vault is writable, then refresh a periodic note; if this keeps happening, ' +
      'report this message.',
  },
  'discovery-failed': {
    cause: 'backup detection could not run',
    hint: 'Enter your backup folder in Super Productive Time settings, then refresh a periodic note.',
  },
};

/** The hint Detect failure adds after naming the detection cause. */
const DETECTION_FAILURE_HINT =
  'Check the backup folder or enter its path in Super Productive Time settings.';

/**
 * The load-time snapshot Notice for a surfaced rebuild failure, or null for a
 * normal or unrecognised state (which must stay silent rather than show a code).
 *
 * @param {string} reason
 * @returns {string|null}
 */
function snapshotBuildFailureText(reason) {
  const parts = SNAPSHOT_BUILD_FAILURES[reason];
  return parts ? `${parts.cause}. ${parts.hint}` : null;
}

/** A raw reason code that must never reach a person. */
function looksLikeReasonCode(text) {
  return /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(String(text).trim());
}

/**
 * The Detect failure Notice. The detection cause is kept when it is prose; a
 * missing or raw-code cause falls back to understandable text.
 *
 * @param {string|null} cause
 * @returns {string}
 */
function detectionFailureText(cause) {
  const safeCause =
    typeof cause === 'string' && cause.trim() && !looksLikeReasonCode(cause)
      ? cause
      : 'detection could not run';
  return `no Super Productivity backups were found (${safeCause}). ${DETECTION_FAILURE_HINT}`;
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

/** `hint` loses its final full stop so it can be joined to a consequence. */
function withoutFullStop(text) {
  return String(text).replace(/\.$/, '');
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
  UNEXPECTED_FAILURE,
  NO_PERIODS_READY,
  CONFIGURE_PERIODS,
  STARTUP_MISSING_CALENDAR_PLUS,
  SNAPSHOT_BUILD_FAILURES,
  DETECTION_FAILURE_HINT,
  REASONS,
  describeReason,
  noPeriodsReady,
  withConsequence,
  recognitionText,
  snapshotBuildFailureText,
  detectionFailureText,
};
