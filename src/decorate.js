'use strict';

// The note-level operations: creation and refresh.
//
// Everything here is a no-op with an explanation when it cannot act. No
// function throws; the adapter can call any of these from a vault event.

const { recognizeNote } = require('./periods.js');
const { prepareSnapshot, snapshotInfo, formatAge } = require('./snapshot.js');
const { renderBlock, applyBlock, parseMarkers, detectEol } = require('./render.js');

const NOTICE_PREFIX = 'Super Productive Time: ';

const REASON_TEXT = {
  'calendar-plus-missing': 'Calendar Plus is not installed or enabled',
  'no-configured-period': 'no period is configured in Calendar Plus',
  'not-in-period-folder': 'it is not inside a configured period folder',
  'title-does-not-match-format': 'its title does not match the configured period format',
  'not-a-markdown-note': 'it is not a Markdown note',
};

const SKIPPED_REGION_TEXT = {
  frontmatter: 'inside YAML frontmatter',
  fence: 'inside a fenced code block',
  quote: 'inside a quote',
  indentation: 'indented as code',
  'trailing text': 'with text on the marker line',
};

/** A Notice naming the line and the reason a marker contract was refused. */
function markerNotice(parsed) {
  switch (parsed.reason) {
    case 'ambiguous-markers':
      return `${NOTICE_PREFIX}the hours markers are ambiguous: more than one ${
        parsed.ambiguity === 'multiple-end' ? 'end' : 'start'
      } marker was found (line ${parsed.line}); nothing was written.`;
    case 'missing-end-marker':
      return `${NOTICE_PREFIX}the hours markers are incomplete: the start marker on line ${parsed.line} has no end marker; nothing was written.`;
    case 'missing-start-marker':
      return `${NOTICE_PREFIX}the hours markers are incomplete: the end marker on line ${parsed.line} has no start marker; nothing was written.`;
    case 'reversed-markers':
      return `${NOTICE_PREFIX}the hours markers are out of order: the end marker on line ${parsed.line} comes before the start marker on line ${parsed.starts[0]}; nothing was written.`;
    case 'unclosed-frontmatter':
      return `${NOTICE_PREFIX}the YAML frontmatter starting on line 1 is not closed; nothing was written.`;
    default:
      return `${NOTICE_PREFIX}the hours markers could not be read safely; nothing was written.`;
  }
}

/** Explains the first marker-shaped line that was not a marker, for insertion. */
function skippedText(parsed) {
  const first = parsed.skipped[0];
  if (!first) return '';
  const region = SKIPPED_REGION_TEXT[first.region] || first.region;
  return ` Marker-shaped text on line ${first.line} was ignored (${region}).`;
}

function emptyOutcome(action) {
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

function ageClause(read) {
  return read.snapshot
    ? `snapshot ${formatAge(read.ageMs)}`
    : 'no hours snapshot available';
}

function unchangedNotice(key, read) {
  return `${NOTICE_PREFIX}${key} is already up to date (${ageClause(read)}).`;
}

function changedDuringWriteNotice(key) {
  return `${NOTICE_PREFIX}${key} changed while the hours block was being written; nothing was written.`;
}

function notFoundNotice() {
  return `${NOTICE_PREFIX}the note could not be read; nothing was written.`;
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
      if (action === 'refresh') outcome.notice = notFoundNotice();
      return outcome;
    }

    const markers = parseMarkers(content);

    if (action === 'create') {
      // A note that already contains markers arrived from somewhere else
      // (most likely sync). Leave every byte of it alone.
      if (markers.state === 'complete') {
        outcome.reason = 'already-has-markers';
        return outcome;
      }
    }

    // Ambiguity and malformed markers are fail-closed for every single-note
    // operation: no pair is guessed at, no duplicate is deleted.
    if (markers.state === 'ambiguous' || markers.state === 'malformed') {
      outcome.reason = markers.reason;
      outcome.notice = markerNotice(markers);
      return outcome;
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
    const insertion = settings.insertion || 'after-frontmatter';
    const block = renderBlock(recognition, read.snapshot, settings, {
      moment: env.moment,
      eol: detectEol(content),
    });
    // The outer read decides whether a write is needed at all; a current note
    // is never handed to the atomic operation.
    const applied = applyBlock(content, block, insertion);

    if (applied.markers === 'ambiguous' || applied.markers === 'malformed') {
      outcome.reason = applied.parse.reason;
      outcome.notice = markerNotice(applied.parse);
      return outcome;
    }

    if (!applied.changed) {
      outcome.status = 'unchanged';
      outcome.reason = 'up-to-date';
      outcome.notice = unchangedNotice(recognition.key, read);
      return outcome;
    }

    // The note may have changed since the outer read (sync, another command).
    // Re-parse and re-render from the latest bytes inside the atomic callback,
    // and return them unchanged whenever the block can no longer be written
    // safely. `decision` records what really happened so the outcome can never
    // claim a write the callback did not make.
    let decision = null;
    const latest = await env.vault.process(path, (current) => {
      const latestMarkers = parseMarkers(current);
      if (latestMarkers.state === 'ambiguous' || latestMarkers.state === 'malformed') {
        decision = { kind: 'refused' };
        return current;
      }
      // A create never replaces a block that arrived during the write.
      if (action === 'create' && latestMarkers.state === 'complete') {
        decision = { kind: 'refused' };
        return current;
      }

      const latestBlock = renderBlock(recognition, read.snapshot, settings, {
        moment: env.moment,
        eol: detectEol(current),
      });
      const latestApplied = applyBlock(current, latestBlock, insertion);

      if (latestApplied.markers === 'ambiguous' || latestApplied.markers === 'malformed') {
        decision = { kind: 'refused' };
        return current;
      }
      if (!latestApplied.changed) {
        decision = { kind: 'unchanged' };
        return current;
      }

      decision = {
        kind: 'written',
        markers: latestApplied.markers,
        parse: latestApplied.parse,
      };
      return latestApplied.content;
    });

    if (latest === null) {
      outcome.reason = 'note-not-found';
      outcome.notice = notFoundNotice();
      return outcome;
    }

    if (!decision || decision.kind === 'refused') {
      outcome.reason = 'changed-during-write';
      outcome.notice = changedDuringWriteNotice(recognition.key);
      return outcome;
    }

    if (decision.kind === 'unchanged') {
      outcome.status = 'unchanged';
      outcome.reason = 'up-to-date';
      outcome.notice = unchangedNotice(recognition.key, read);
      return outcome;
    }

    outcome.status = 'written';
    outcome.changed = true;
    const verb = action === 'create' ? 'added hours block to' : 'refreshed hours block in';
    const skipped = decision.markers === 'none' ? skippedText(decision.parse) : '';
    outcome.notice = `${NOTICE_PREFIX}${verb} ${recognition.key} (${ageClause(read)}).${skipped}`;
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
