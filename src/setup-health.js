'use strict';

// Setup health (#69): whether the plugin can do its job, as the read-only view
// model the settings tab's General page draws. It combines the status, the
// backups status and the period status into one headline, the snapshot and
// backups facts, each period's state and every problem with the action that
// fixes it. Reading it never builds a snapshot, saves a detected folder or writes.
//
// Actions are ids the view maps to engine calls or navigation:
//   {id: 'rebuild'}                    rebuild the hours snapshot now
//   {id: 'detect'}                     detect the backups folder
//   {id: 'set-folder', period}         go to Notes, that period's folder box
//   {id: 'set-format', period}         go to Notes, that period's format box
//   {id: 'turn-on'}                    go to Notes to turn a period on
// Rebuild and detect are only offered where the device has a filesystem.

const periods = require('./periods.js');
const snapshotModule = require('./snapshot.js');
const discoverModule = require('./discover.js');
const { PERIOD_LABELS } = require('./settings.ts');
const { describeReason, safeBackupCause } = require('./diagnosis.ts');

const RANK = { ok: 0, warn: 1, error: 2 };

const ACTION_LABELS = {
  rebuild: 'Rebuild',
  detect: 'Detect',
  'set-folder': 'Set folder',
  'set-format': 'Set format',
  'turn-on': 'Turn one on',
};

function action(id, extra = {}) {
  return { id, label: ACTION_LABELS[id], ...extra };
}

/** Whether this device can reach the filesystem: rebuild and detect need it. */
function hasFilesystem(env) {
  try {
    if (typeof env.isDesktop === 'function') return env.isDesktop() === true;
    return typeof env.backups === 'function' && env.backups() !== null;
  } catch {
    return false;
  }
}

/** "Snapshot built 12 minutes ago", from the shared age wording. */
function builtText(ageMs) {
  const age = snapshotModule.formatAge(ageMs);
  if (age === 'age unknown') return 'Snapshot age unknown';
  if (age === 'just now') return 'Snapshot built just now';
  return `Snapshot built ${age.replace(/ old$/, ' ago')}`;
}

function snapshotFacts(env, read) {
  const snapshot = read.snapshot;
  return {
    path: env.snapshotFile.path,
    available: Boolean(snapshot),
    reason: snapshot ? null : read.reason || 'no-snapshot',
    ageMs: snapshot ? read.ageMs : null,
    built: snapshot ? builtText(read.ageMs) : 'No snapshot yet',
    trackedDays: snapshotModule.trackedDayCount(snapshot),
    activityDays: snapshotModule.activityDayCount(snapshot),
  };
}

function periodState(row) {
  const base = { period: row.period, label: PERIOD_LABELS[row.period] };
  if (row.usable) return { ...base, state: 'set-up', kind: 'ok', text: 'Set up' };
  if (row.reason === 'disabled-in-settings')
    return { ...base, state: 'off', kind: 'off', text: 'Off' };
  if (row.reason === 'empty-folder')
    return { ...base, state: 'no-folder', kind: 'warn', text: 'No folder' };
  // On with a folder, but its filename format cannot name a note.
  return { ...base, state: 'bad-format', kind: 'warn', text: 'Check format', reason: row.reason };
}

function periodProblem(entry) {
  if (entry.state === 'no-folder') {
    return {
      kind: 'warn',
      text: `${entry.label} are on but have no folder, so none is written.`,
      action: action('set-folder', { period: entry.period }),
    };
  }
  const { cause, hintHere } = describeReason(entry.reason, { period: entry.period });
  // Set format already says what to do about a missing format; any other
  // cause keeps its fix, said as on the settings tab it is shown on.
  const advice = entry.reason === 'empty-format' ? '' : ` ${hintHere}`;
  return {
    kind: 'warn',
    text: `${entry.label} are on but none is written: ${cause}.${advice}`,
    action: action('set-format', { period: entry.period }),
  };
}

/**
 * The problem a missing snapshot is: a desktop with backups builds it on the
 * next refresh, so it only needs attention; anywhere else nothing is written.
 * Rebuild is offered only where backups were found to build it from.
 */
function missingSnapshotProblem(snapshot, filesystem, backupsAvailable) {
  if (snapshot.available) return null;
  const what =
    snapshot.reason === 'no-snapshot'
      ? 'There is no snapshot yet'
      : 'The snapshot file could not be read';
  if (!filesystem) {
    return {
      kind: 'error',
      text: `${what}, so no note gets an hours block. It arrives through plugin-folder sync.`,
      action: null,
    };
  }
  if (backupsAvailable) {
    return {
      kind: 'warn',
      text: `${what}. Rebuild it now, or it is built when a note is refreshed.`,
      action: action('rebuild'),
    };
  }
  // A rebuild reads the backups, so without them it cannot help: the
  // backups problem's Detect is the fix.
  return {
    kind: 'error',
    text: `${what}, so no note gets an hours block.`,
    action: null,
  };
}

/** Why detection found nothing, as safe prose; the usual case reads as one phrase. */
function notFoundCause(backups) {
  const cause = backups ? safeBackupCause(backups, null) : null;
  if (!cause) return '';
  if (cause === 'in the known locations') return ` ${cause}`;
  return ` (${cause})`;
}

/** How the backups line describes a source that cannot be used. */
function backupsMissingDetail(backups) {
  if (backups && backups.directory) return 'Set manually, cannot be used';
  if (backups && backups.reason === 'no-readable-backup')
    return 'No readable backup in the usual places';
  return 'Not in the usual places';
}

async function readBackups(env) {
  try {
    return await discoverModule.backupsStatus(env);
  } catch {
    return null;
  }
}

async function setupHealth(env) {
  const filesystem = hasFilesystem(env);
  const [read, backups] = await Promise.all([
    snapshotModule.readSnapshot(env),
    filesystem ? readBackups(env) : Promise.resolve(null),
  ]);
  const snapshot = snapshotFacts(env, read);
  const periodStates = periods.periodStatus(env).map(periodState);
  const problems = [];

  // Backups: only a desktop reads them. Without them an existing snapshot
  // keeps serving notes but goes stale; with no snapshot either, nothing can
  // be written.
  let backupsFacts;
  if (!filesystem) {
    backupsFacts = {
      kind: 'ok',
      available: false,
      directory: null,
      source: null,
      value: 'Not used on this device',
      detail: 'The snapshot arrives through plugin-folder sync',
    };
  } else if (backups && backups.ok) {
    backupsFacts = {
      kind: 'ok',
      available: true,
      directory: backups.directory,
      source: backups.source,
      value: backups.directory,
      detail: backups.source === 'setting' ? 'Set manually' : 'Detected automatically',
    };
  } else {
    const kind = snapshot.available ? 'warn' : 'error';
    const consequence = snapshot.available
      ? `so the snapshot (${snapshotModule.formatAge(snapshot.ageMs)}) is not refreshed`
      : 'so no snapshot can be built';
    const directory = backups ? backups.directory : null;
    const text = directory
      ? `The backups folder ${directory} could not be used (${safeBackupCause(
          backups,
          'the backups directory could not be used',
        )}), ${consequence}.`
      : `No Super Productivity backups were found${notFoundCause(backups)}, ${consequence}.`;
    backupsFacts = {
      kind,
      available: false,
      directory,
      source: backups ? backups.source : null,
      value: directory || 'Not found',
      detail: backupsMissingDetail(backups),
    };
    problems.push({ kind, text, action: action('detect') });
  }

  const snapshotProblem = missingSnapshotProblem(snapshot, filesystem, backupsFacts.available);
  if (snapshotProblem) problems.push(snapshotProblem);
  snapshot.kind = snapshotProblem ? snapshotProblem.kind : 'ok';

  for (const entry of periodStates.filter((item) => item.kind === 'warn')) {
    problems.push(periodProblem(entry));
  }
  if (periodStates.every((entry) => entry.state === 'off')) {
    problems.push({
      kind: 'warn',
      text: 'No period is turned on, so no note gets an hours block.',
      action: action('turn-on'),
    });
  }

  const kind = problems.reduce(
    (worst, item) => (RANK[item.kind] > RANK[worst] ? item.kind : worst),
    'ok',
  );
  const count = problems.length;
  const headline =
    kind === 'ok'
      ? 'Everything is set up'
      : kind === 'error'
        ? 'Nothing is being written'
        : `${count} ${count === 1 ? 'thing needs' : 'things need'} attention`;

  return {
    kind,
    headline,
    snapshot,
    backups: backupsFacts,
    periods: periodStates,
    problems,
    canRebuild: filesystem,
    canDetect: filesystem,
  };
}

module.exports = { setupHealth };
