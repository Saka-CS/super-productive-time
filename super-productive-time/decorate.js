'use strict';

// The note-level operations: creation and refresh.
//
// Everything here is a no-op with an explanation when it cannot act. No
// function throws; the adapter can call any of these from a vault event.

const { recognizeNote } = require('./periods.js');
const { buildSnapshot, readSnapshot, formatAge, backupsCapability } = require('./snapshot.js');
const { renderBlock, applyBlock, markerState } = require('./render.js');

const NOTICE_PREFIX = 'Super Productive Time: ';

const REASON_TEXT = {
  'calendar-plus-missing': 'Calendar Plus is not installed or enabled',
  'no-configured-period': 'no period is configured in Calendar Plus',
  'not-in-period-folder': 'it is not inside a configured period folder',
  'title-does-not-match-format': 'its title does not match the configured period format',
  'not-a-markdown-note': 'it is not a Markdown note',
};

function emptyOutcome(action) {
  return {
    action,
    status: 'skipped',
    periodicity: null,
    key: null,
    changed: false,
    snapshot: null,
    reason: null,
    notice: null,
  };
}

function snapshotInfo(read) {
  if (!read.snapshot) return null;
  return {
    generatedAt: read.snapshot.generatedAt,
    sourceBackup: read.snapshot.sourceBackup,
    ageMs: read.ageMs,
  };
}

function ageClause(read) {
  return read.snapshot
    ? `snapshot ${formatAge(read.ageMs)}`
    : 'no hours snapshot available';
}

function reasonText(reason) {
  return REASON_TEXT[reason] || reason || 'unknown reason';
}

/**
 * @param {'create'|'refresh'} action
 * @param {{read: object, capability: object|null, build: object|null}|null} prepared
 *   A bulk operation builds and reads the snapshot once, then passes the same
 *   result here so every note renders from one snapshot instead of one backup
 *   per note.
 */
async function decorateNote(env, path, action, prepared = null) {
  const outcome = emptyOutcome(action);

  try {
    const content = await env.vault.read(path);
    if (typeof content !== 'string') {
      outcome.reason = 'note-not-found';
      if (action === 'refresh') {
        outcome.notice = `${NOTICE_PREFIX}the note could not be read; nothing was written.`;
      }
      return outcome;
    }

    const markers = markerState(content);

    if (action === 'create') {
      // A note that already contains markers arrived from somewhere else
      // (most likely sync). Leave every byte of it alone.
      if (markers.state === 'complete') {
        outcome.reason = 'already-has-markers';
        return outcome;
      }
      if (markers.state === 'malformed') {
        outcome.reason = 'malformed-markers';
        outcome.notice = `${NOTICE_PREFIX}the hours markers in this note are incomplete; nothing was written.`;
        return outcome;
      }
    }

    const recognition = recognizeNote(env, path);
    if (!recognition.recognized) {
      outcome.reason = recognition.reason;
      if (action === 'refresh') {
        outcome.notice = `${NOTICE_PREFIX}this note is not a recognised period note: ${reasonText(
          recognition.reason,
        )}; nothing was written.`;
      }
      return outcome;
    }

    outcome.periodicity = recognition.periodicity;
    outcome.key = recognition.key;

    // Desktop rebuilds before every render; mobile has no capability and uses
    // the snapshot already in the vault. A failed rebuild is not fatal. A bulk
    // operation passes the one prepared snapshot it already built.
    let capability;
    let build = null;
    let read;
    if (prepared && prepared.read) {
      read = prepared.read;
      capability = prepared.capability || null;
      build = prepared.build || null;
    } else {
      capability = backupsCapability(env);
      build = capability ? await buildSnapshot(env, capability) : null;
      read = await readSnapshot(env);
    }
    outcome.snapshot = snapshotInfo(read);

    // On desktop, no readable backup and no snapshot means there is nothing
    // trustworthy to render. Leave the note alone and explain why.
    if (!read.snapshot && capability) {
      outcome.status = 'no-data';
      outcome.reason = (build && build.reason) || read.reason || 'no-snapshot';
      outcome.notice =
        action === 'create'
          ? `${NOTICE_PREFIX}no readable Super Productivity backup was found; the note was left unchanged.`
          : `${NOTICE_PREFIX}no hours snapshot is available; the note was left unchanged.`;
      return outcome;
    }

    if (!read.snapshot && markers.state === 'complete' && action === 'refresh') {
      outcome.status = 'no-data';
      outcome.reason = read.reason || 'no-snapshot';
      outcome.notice = `${NOTICE_PREFIX}no hours snapshot is available; left the existing block in ${recognition.key} unchanged.`;
      return outcome;
    }

    const settings = env.settings();
    const block = renderBlock(recognition, read.snapshot, settings, { moment: env.moment });
    const applied = applyBlock(content, block, settings.insertion || 'after-frontmatter');

    if (applied.markers === 'malformed') {
      outcome.reason = 'malformed-markers';
      if (action === 'refresh') {
        outcome.notice = `${NOTICE_PREFIX}the hours markers in this note are incomplete; nothing was written.`;
      }
      return outcome;
    }

    if (!applied.changed) {
      outcome.status = 'unchanged';
      outcome.reason = 'up-to-date';
      outcome.notice = `${NOTICE_PREFIX}${recognition.key} is already up to date (${ageClause(read)}).`;
      return outcome;
    }

    await env.vault.write(path, applied.content);
    outcome.status = 'written';
    outcome.changed = true;
    const verb = action === 'create' ? 'added hours block to' : 'refreshed hours block in';
    outcome.notice = `${NOTICE_PREFIX}${verb} ${recognition.key} (${ageClause(read)}).`;
    return outcome;
  } catch {
    outcome.status = 'error';
    outcome.reason = 'unexpected-error';
    outcome.notice = `${NOTICE_PREFIX}the hours block could not be written; nothing was changed.`;
    return outcome;
  }
}

module.exports = {
  NOTICE_PREFIX,
  REASON_TEXT,
  decorateNote,
};
