'use strict';

// Bulk refresh: repairing many existing period notes in one operation.
//
// Neither operation creates a note. Each one builds the snapshot at most once,
// then hands that same snapshot to the ordinary single-note refresh, so marker
// handling, rendering and insertion keep living in one place.

const {
  resolvePeriods,
  recognizeNote,
  normalizePath,
  basenameOf,
} = require('./periods.js');
const { buildSnapshot, readSnapshot, formatAge } = require('./snapshot.js');
const { decorateNote, NOTICE_PREFIX } = require('./decorate.js');

/** The five period series "all periods for today" covers. */
const TODAY_SERIES = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'];

const NO_PERIOD_TEXT = {
  'calendar-plus-missing': 'Calendar Plus is not installed or enabled; nothing was written.',
  'no-configured-period': 'no period is configured in Calendar Plus; nothing was written.',
};

function plural(count, singular, many) {
  return count === 1 ? singular : many;
}

function snapshotInfo(read) {
  if (!read.snapshot) return null;
  return {
    generatedAt: read.snapshot.generatedAt,
    sourceBackup: read.snapshot.sourceBackup,
    ageMs: read.ageMs,
  };
}

function noPeriodOutcome(reason) {
  return {
    action: 'refresh',
    status: 'skipped',
    refreshed: 0,
    written: 0,
    failed: 0,
    changed: false,
    snapshot: null,
    reason,
    notice: `${NOTICE_PREFIX}${NO_PERIOD_TEXT[reason]}`,
    results: [],
  };
}

function configuredPeriods(env) {
  const cpOptions = env.calendarPlus();
  if (!cpOptions) return { reason: 'calendar-plus-missing', configured: [] };

  const { configured } = resolvePeriods(cpOptions, env.settings());
  if (configured.length === 0) return { reason: 'no-configured-period', configured: [] };
  return { reason: null, configured };
}

/**
 * Builds the snapshot once on desktop and reads it once on every platform.
 * A failed build or read is not fatal: the notes then report no data.
 */
async function prepareSnapshot(env) {
  let capability = null;
  try {
    capability = typeof env.backups === 'function' ? env.backups() : null;
  } catch {
    capability = null;
  }

  let build = null;
  if (capability) {
    try {
      build = await buildSnapshot(env);
    } catch {
      build = { ok: false, reason: 'snapshot-build-failed', snapshot: null, ageMs: null };
    }
  }

  let read;
  try {
    read = await readSnapshot(env);
  } catch {
    read = { snapshot: null, reason: 'snapshot-unreadable', ageMs: null };
  }

  return { read, capability, build };
}

/** The exact path Calendar Plus would use for this period entry and date. */
function periodNotePath(entry, date) {
  return normalizePath(`${entry.folder}/${date.format(entry.format)}.md`);
}

/** Existing notes among the five periods containing today. Missing ones are not reported. */
async function todayPaths(env, configured) {
  const wanted = configured.filter(
    (entry) => TODAY_SERIES.includes(entry.series) && entry.format,
  );
  if (wanted.length === 0) return null;

  const today = env.now();
  const paths = [];
  const seen = new Set();

  for (const entry of wanted) {
    const path = periodNotePath(entry, today);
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

/** Every recognized period note under the configured period folders. */
async function allPeriodPaths(env, configured) {
  const folders = [...new Set(configured.map((entry) => entry.folder))];
  const found = new Set();

  for (const folder of folders) {
    let listed = [];
    try {
      listed = await env.vault.list(folder);
    } catch {
      listed = [];
    }
    for (const path of listed) {
      if (/\.md$/i.test(path)) found.add(normalizePath(path));
    }
  }

  const paths = [];
  for (const path of [...found].sort()) {
    try {
      if (recognizeNote(env, path).recognized) paths.push(path);
    } catch {
      // A path that cannot be recognized is left alone.
    }
  }
  return paths;
}

function summary({ scope, read, total, results, written, failed }) {
  const refreshed = total - failed;
  const age = read.snapshot ? `snapshot ${formatAge(read.ageMs)}` : 'no hours snapshot available';
  let notice = `${NOTICE_PREFIX}refreshed ${refreshed} ${plural(
    refreshed,
    'period note',
    'period notes',
  )}${scope} (${age})`;

  if (failed > 0) {
    const labels = results
      .filter((result) => result.failed)
      .map((result) => basenameOf(result.path).replace(/\.md$/i, ''));
    notice += `; ${failed} ${plural(failed, 'note', 'notes')} could not be refreshed`;
    if (labels.length > 0) notice += `: ${labels.join(', ')}`;
  }

  notice += '.';

  const status =
    failed > 0 ? 'error' : written > 0 ? 'written' : total > 0 ? 'unchanged' : 'skipped';
  const reason = failed > 0 ? 'some-notes-failed' : total > 0 ? null : 'nothing-to-refresh';

  return {
    status,
    refreshed,
    written,
    failed,
    changed: written > 0,
    reason,
    notice,
    results,
  };
}

async function refreshPaths(env, paths, scope) {
  const prepared = await prepareSnapshot(env);
  const results = [];
  let written = 0;
  let failed = 0;

  for (const path of paths) {
    try {
      const outcome = await decorateNote(env, path, 'refresh', prepared);
      const success = outcome.status === 'written' || outcome.status === 'unchanged';
      if (outcome.status === 'written') written += 1;
      if (!success) failed += 1;
      results.push({
        path,
        status: outcome.status,
        reason: outcome.reason,
        changed: outcome.changed === true,
        failed: !success,
        notice: outcome.notice,
      });
    } catch {
      // decorateNote already catches, but a bulk refresh must survive anything.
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
    failed,
  });

  return {
    action: 'refresh',
    ...outcome,
    snapshot: snapshotInfo(prepared.read),
  };
}

/** Refreshes the existing notes of the five periods that contain today. */
async function refreshToday(env) {
  const { reason, configured } = configuredPeriods(env);
  if (reason) return noPeriodOutcome(reason);

  let paths;
  try {
    paths = await todayPaths(env, configured);
  } catch {
    paths = [];
  }
  if (paths === null) return noPeriodOutcome('no-configured-period');

  return refreshPaths(env, paths, ' for today');
}

/** Refreshes every recognized period note that already exists. */
async function refreshAll(env) {
  const { reason, configured } = configuredPeriods(env);
  if (reason) return noPeriodOutcome(reason);

  let paths;
  try {
    paths = await allPeriodPaths(env, configured);
  } catch {
    paths = [];
  }

  return refreshPaths(env, paths, '');
}

module.exports = {
  TODAY_SERIES,
  refreshToday,
  refreshAll,
};
