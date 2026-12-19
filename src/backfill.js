'use strict';

// Backfill: writing history into periodic notes behind a warning.
//
// Planning is derived entirely from the live snapshot and the live Calendar
// Plus configuration. It counts what would happen to every period key that
// carries tracked hours and writes nothing but the refreshed derived snapshot
// on desktop. Execution writes exactly the rows a person selected, never
// rewriting a note that already has a complete hours block.
//
// Template expansion mirrors Calendar Plus (`applyTemplateTokens`, main.js).
// It is deliberately a small copy of the three pure pieces that Calendar Plus
// does not export: the note path, the template text and its tokens.

const { PERIODS } = require('./settings.js');
const periods = require('./periods.js');
const snapshotModule = require('./snapshot.js');
const { DAY_KEY, isPlainObject } = require('./backups.js');
const {
  parseMarkers,
  detectEol,
  renderBlock,
  applyBlock,
  reconcileLatestBlock,
  hasRenderableActivity,
} = require('./render.js');
const { NOTICE_PREFIX } = require('./decorate.js');
const {
  PERIOD_LABELS,
  describeReason,
  causeHint,
  RETRY_REPORT,
  noRenderableActivityToBackfillText,
  nothingSelectedText,
  noBackfillSnapshotText,
  BACKFILL_FAILED_RETRY,
} = require('./diagnosis.js');

const DAYS_OF_WEEK = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

/** `Creates 62 notes, modifies 20 notes` with singular/plural handled. */
function noteCount(count) {
  return `${count} note${count === 1 ? '' : 's'}`;
}

function summaryFor(totals) {
  return `Creates ${noteCount(totals.create)}, modifies ${noteCount(totals.modify)}`;
}

function emptyTotals() {
  return { create: 0, modify: 0, skip: 0 };
}

/**
 * The summary line for a selection: "Creates N notes, modifies M notes"
 * totalled over the selected rows only. `selected` is any iterable of period
 * names; unconfigured rows never count because they can never be written.
 * `plan.summary` is this for the default selection, so the modal's opening
 * text and its live text come from the same function.
 */
function selectionSummary(plan, selected) {
  const chosen = new Set(selected);
  const totals = emptyTotals();
  for (const row of (plan && plan.rows) || []) {
    if (!row.configured || !chosen.has(row.period)) continue;
    totals.create += row.create;
    totals.modify += row.modify;
  }
  return summaryFor(totals);
}

/** The rows the modal selects when it opens: every configured row. */
function defaultSelection(plan) {
  return plan.rows.filter((row) => row.configured).map((row) => row.period);
}

/** The snapshot's tracked days, chronological. Zero days never count. */
function trackedDays(snapshot) {
  const days = snapshot && snapshot.days;
  if (!isPlainObject(days)) return [];

  const result = [];
  for (const day of Object.keys(days)) {
    if (!DAY_KEY.test(day)) continue;
    const projects = days[day];
    if (!projects || typeof projects !== 'object') continue;
    if (snapshotModule.dayTotalMs(projects) > 0) result.push(day);
  }
  return result.sort();
}

/** Every day key the snapshot mentions, in its hours or its activity. */
function candidateDays(snapshot) {
  const days = new Set();
  for (const source of [snapshot && snapshot.days, snapshot && snapshot.activity]) {
    if (!isPlainObject(source)) continue;
    for (const day of Object.keys(source)) {
      if (DAY_KEY.test(day)) days.add(day);
    }
  }
  return [...days].sort();
}

/**
 * The days eligible for one period: the same renderable-activity decision a
 * render makes, asked one day at a time. Tracked-hour days always qualify;
 * focus-only or tasks-only days qualify only when that period shows them.
 */
function eligibleDays(period, days, snapshot, settings) {
  return days.filter((day) => hasRenderableActivity(period, [day], snapshot, settings));
}

/**
 * Groups eligible days by the period key Calendar Plus would put in the
 * filename. Formatting through the same moment instance means the key can
 * never disagree with the note's name.
 */
function groupByKey(moment, days, format) {
  const groups = new Map();
  for (const day of days) {
    const date = moment(day, 'YYYY-MM-DD', true);
    if (!date.isValid()) continue;
    const key = date.format(format);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(day);
  }
  return groups;
}

function notePath(folder, key) {
  return periods.normalizePath(`${periods.normalizeFolder(folder)}/${key}.md`);
}

/**
 * Builds the plan. `write` is false for the read-only plan the modal shows and
 * true for execution, which persists the snapshot once before writing notes.
 * Planning never writes a periodic note, creates a folder or touches the
 * snapshot: cancelling leaves the vault byte-identical.
 */
async function computePlan(env, { write }) {
  const plan = {
    rows: [],
    totals: emptyTotals(),
    summary: '',
    snapshot: null,
    trackedDays: 0,
    notice: null,
  };

  try {
    const prepared = await snapshotModule.prepareSnapshot(env, { write });
    const read = prepared.read;
    plan.snapshot = snapshotModule.snapshotInfo(read);

    const snapshot = read.snapshot;
    plan.trackedDays = trackedDays(snapshot).length;

    // Section switches are per period, so eligibility is too. A period with
    // no eligible day gets no row at all.
    const settings = env.settings();
    const candidates = candidateDays(snapshot);
    const eligibleByPeriod = new Map(
      PERIODS.map((period) => [period, eligibleDays(period, candidates, snapshot, settings)]),
    );
    if (PERIODS.every((period) => eligibleByPeriod.get(period).length === 0)) {
      plan.summary = selectionSummary(plan, defaultSelection(plan));
      plan.notice = `${NOTICE_PREFIX}${noRenderableActivityToBackfillText()}`;
      return plan;
    }

    const cpOptions = env.calendarPlus();
    const statusBySeries = new Map(
      periods.periodStatus(env).map((entry) => [entry.series, entry]),
    );

    for (const period of PERIODS) {
      const days = eligibleByPeriod.get(period);
      if (days.length === 0) continue;

      const status = statusBySeries.get(period);
      const options = cpOptions && cpOptions[period];
      const hasOptions = Boolean(options && typeof options === 'object');
      const configured = Boolean(
        status &&
          status.configured &&
          hasOptions &&
          typeof options.format === 'string' &&
          options.format.trim().length > 0,
      );

      const row = {
        period,
        label: PERIOD_LABELS[period],
        configured,
        reason: null,
        reasonText: null,
        create: 0,
        modify: 0,
        skip: 0,
        createMode: 'block-only',
        templateConfigured: false,
        notes: [],
      };

      if (!configured) {
        row.reason = (status && status.reason) || 'not-configured';

        // The same catalog prose the settings panel uses, so a disabled row
        // here and a status row there can never describe the cause differently.
        row.reasonText = causeHint(describeReason(row.reason, { period }));
        plan.rows.push(row);
        continue;
      }

      const template = typeof options.template === 'string' ? options.template : '';
      row.templateConfigured = template.trim() !== '';
      row.createMode = row.templateConfigured ? 'template' : 'block-only';

      const groups = groupByKey(env.moment, days, options.format);
      for (const key of groups.keys()) {
        const path = notePath(options.folder, key);
        const note = { key, path, state: 'create', reason: null };

        const exists = await env.vault.exists(path);
        if (!exists) {
          row.create += 1;
          row.notes.push(note);
          continue;
        }

        let content = null;
        try {
          content = await env.vault.read(path);
        } catch {
          content = null;
        }

        if (typeof content !== 'string') {
          // An existing note that cannot be read is never treated as absent:
          // creating over it would destroy writing we could not see.
          note.state = 'skip';
          note.reason = 'unreadable';
          row.skip += 1;
          row.notes.push(note);
          continue;
        }

        const markers = parseMarkers(content);
        if (markers.state === 'complete') {
          note.state = 'skip';
          note.reason = 'already-has-markers';
          row.skip += 1;
        } else if (markers.state === 'ambiguous' || markers.state === 'malformed') {
          note.state = 'skip';
          note.reason = markers.reason;
          row.skip += 1;
        } else {
          note.state = 'modify';
          row.modify += 1;
        }
        row.notes.push(note);
      }

      plan.rows.push(row);
    }

    plan.totals = plan.rows.reduce(
      (totals, row) => ({
        create: totals.create + row.create,
        modify: totals.modify + row.modify,
        skip: totals.skip + row.skip,
      }),
      emptyTotals(),
    );
    plan.summary = selectionSummary(plan, defaultSelection(plan));
    return plan;
  } catch {
    plan.rows = [];
    plan.totals = emptyTotals();
    plan.summary = selectionSummary(plan, defaultSelection(plan));
    plan.notice = `${NOTICE_PREFIX}the backfill plan could not be prepared. ${RETRY_REPORT}`;
    return plan;
  }
}

/**
 * The read-only plan for the backfill modal.
 *
 * One row per period that has tracked hours. Rows carry
 * `{period, label, configured, reason, reasonText, create, modify, skip,
 * createMode, templateConfigured, notes}`; `notes` is the per-key detail used
 * by execution. Unconfigured periods appear with zero counts and a
 * human-readable reason; they can never be selected.
 *
 * @returns {Promise<{rows: object[], totals: object, summary: string,
 *   snapshot: object|null, trackedDays: number, notice: string|null}>}
 */
function planBackfill(env) {
  return computePlan(env, { write: false });
}

function daysOfWeek(moment) {
  const dow = moment.localeData().firstDayOfWeek();
  return [...DAYS_OF_WEEK.slice(dow), ...DAYS_OF_WEEK.slice(0, dow)];
}

function dayOfWeekValue(moment, name) {
  return daysOfWeek(moment).indexOf(String(name).toLowerCase());
}

/**
 * Calendar Plus' template tokens, for the period being created. The same
 * token set: {{date}}, {{title}}, {{time}}, {{date±N unit}},
 * {{date±N unit:FORMAT}}, {{yesterday}}, {{tomorrow}} (daily), and
 * {{monday:FORMAT}}…{{sunday:FORMAT}} (weekly).
 */
function applyTemplateTokens(contents, period, date, format, moment, now) {
  const filename = date.format(format);
  let result = String(contents);

  result = result.replace(
    /{{\s*(date|time)\s*(([+-]\d+)([yqmwdhs]))?\s*(:.+?)?}}/gi,
    (_match, which, calc, timeDelta, unit, momentFormat) => {
      // A bare {{time}} is the clock, not the period date; leave it for the
      // plain replacement below. Calendar Plus documents this token as
      // moment().format("HH:mm").
      if (String(which).toLowerCase() === 'time' && !calc && !momentFormat) {
        return _match;
      }
      const currentDate = date.clone().set({
        hour: now.hour(),
        minute: now.minute(),
        second: now.second(),
      });
      if (calc && timeDelta && unit) {
        currentDate.add(parseInt(timeDelta, 10), unit);
      }
      if (momentFormat) {
        return currentDate.format(momentFormat.substring(1).trim());
      }
      return currentDate.format(format);
    },
  );

  result = result.replace(/{{\s*date\s*}}/gi, filename);
  result = result.replace(/{{\s*time\s*}}/gi, now.format('HH:mm'));
  result = result.replace(/{{\s*title\s*}}/gi, filename);

  if (period === 'daily') {
    result = result.replace(
      /{{\s*yesterday\s*}}/gi,
      date.clone().subtract(1, 'day').format(format),
    );
    result = result.replace(
      /{{\s*tomorrow\s*}}/gi,
      date.clone().add(1, 'day').format(format),
    );
  }

  if (period === 'weekly') {
    result = result.replace(
      /{{\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\s*:(.*?)}}/gi,
      (_match, dayOfWeek, momentFormat) =>
        date.clone().weekday(dayOfWeekValue(moment, dayOfWeek)).format(momentFormat.trim()),
    );
  }

  return result;
}

async function readTemplate(env, template) {
  const path = periods.normalizePath(String(template || ''));
  if (!path) return '';
  try {
    const contents = await env.vault.read(path);
    return typeof contents === 'string' ? contents : '';
  } catch {
    return '';
  }
}

/** Creates every missing ancestor folder, root first. Idempotent. */
async function ensureParentFolders(env, path) {
  const segments = periods.normalizePath(path).split('/');
  segments.pop();
  let accumulated = '';
  for (const segment of segments) {
    accumulated = accumulated ? `${accumulated}/${segment}` : segment;
    if (!accumulated) continue;
    await env.vault.createFolder(accumulated);
  }
}

function parseNoteDate(moment, key, series, format, recognition) {
  const parsed = periods.parsePeriodKey(moment, key, series, format);
  if (parsed) return parsed;
  return moment(recognition.startDate, 'YYYY-MM-DD', true);
}

function contentForCreate({
  recognition,
  snapshot,
  settings,
  mode,
  templateContents,
  insertion,
  period,
  date,
  format,
  context,
}) {
  if (mode !== 'template') {
    const block = renderBlock(recognition, snapshot, settings, { ...context, eol: '\n' });
    return `${block}\n`;
  }

  const resolved = applyTemplateTokens(
    templateContents,
    period,
    date,
    format,
    context.moment,
    context.now,
  );
  if (resolved.trim() === '') {
    const block = renderBlock(recognition, snapshot, settings, { ...context, eol: '\n' });
    return `${block}\n`;
  }

  const eol = detectEol(templateContents);
  const block = renderBlock(recognition, snapshot, settings, { ...context, eol });
  return applyBlock(resolved, block, insertion).content;
}

/**
 * Writes the selected rows.
 *
 * @param {Array<{period: string, createMode?: 'template'|'block-only'}>} selection
 * @returns {Promise<{created: number, modified: number, skipped: number,
 *   failed: number, periods: object[], errors: object[], snapshot: object|null,
 *   notice: string}>}
 */
async function executeBackfill(env, selection) {
  const result = {
    created: 0,
    modified: 0,
    skipped: 0,
    failed: 0,
    periods: [],
    errors: [],
    snapshot: null,
    notice: '',
  };

  const selected = new Map();
  const requested = Array.isArray(selection)
    ? selection
    : selection && Array.isArray(selection.periods)
      ? selection.periods
      : [];
  for (const item of requested) {
    if (!item || !PERIODS.includes(item.period)) continue;
    const mode =
      item.createMode === 'template' || item.createMode === 'block-only'
        ? item.createMode
        : null;
    selected.set(item.period, mode);
  }

  if (selected.size === 0) {
    result.notice = `${NOTICE_PREFIX}${nothingSelectedText()}`;
    return result;
  }

  try {
    const plan = await computePlan(env, { write: true });
    result.snapshot = plan.snapshot;
    const read = await snapshotModule.readSnapshot(env);
    if (!read.snapshot) {
      result.notice = `${NOTICE_PREFIX}${noBackfillSnapshotText()}`;
      return result;
    }

    const snapshot = read.snapshot;
    const settings = env.settings();
    const insertion = settings.insertion || 'after-frontmatter';
    const cpOptions = env.calendarPlus();
    const now = env.now();
    // One render context for the whole backfill: the live Calendar Plus
    // options read above, never re-read per note.
    const renderContext = { moment: env.moment, calendarPlus: cpOptions };

    for (const row of plan.rows) {
      if (!row.configured || !selected.has(row.period)) continue;

      const options = cpOptions && cpOptions[row.period];
      if (!options || typeof options.format !== 'string' || !options.format) continue;

      const mode = selected.get(row.period) || row.createMode;
      const periodResult = {
        period: row.period,
        created: 0,
        modified: 0,
        skipped: 0,
        failed: 0,
      };
      const templateContents =
        mode === 'template' ? await readTemplate(env, options.template) : '';

      for (const note of row.notes) {
        if (note.state === 'skip') {
          periodResult.skipped += 1;
          result.skipped += 1;
          continue;
        }

        try {
          const recognition = periods.recognizeNote(env, note.path);
          if (!recognition.recognized) {
            periodResult.failed += 1;
            result.failed += 1;
            result.errors.push({ path: note.path, reason: recognition.reason });
            continue;
          }

          if (note.state === 'create') {
            const date = parseNoteDate(
              env.moment,
              note.key,
              row.period,
              options.format,
              recognition,
            );
            const content = contentForCreate({
              recognition,
              snapshot,
              settings,
              mode,
              templateContents,
              insertion,
              period: row.period,
              date,
              format: options.format,
              context: { ...renderContext, now },
            });
            await ensureParentFolders(env, note.path);
            if (await env.vault.exists(note.path)) {
              // The path became occupied after planning; never create over it.
              periodResult.skipped += 1;
              result.skipped += 1;
              continue;
            }
            await env.vault.write(note.path, content);
            periodResult.created += 1;
            result.created += 1;
            continue;
          }

          const content = await env.vault.read(note.path);
          if (typeof content !== 'string') {
            // The note vanished after planning; creating over it would lose
            // writing we could not see, so it is skipped rather than failed.
            periodResult.skipped += 1;
            result.skipped += 1;
            continue;
          }

          const block = renderBlock(recognition, snapshot, settings, {
            ...renderContext,
            now: env.now(),
            eol: detectEol(content),
          });
          // The outer read decides whether this existing note needs a write.
          // applyBlock leaves ambiguous/malformed content unchanged, so the
          // changed check covers both refusal and an already-current note.
          const applied = applyBlock(content, block, insertion);
          if (!applied.changed) {
            periodResult.skipped += 1;
            result.skipped += 1;
            continue;
          }

          // Re-check the note immediately before writing. A refusal or an
          // already-current note counts as skipped, never as modified.
          let decision = null;
          const latest = await env.vault.process(note.path, (current) => {
            const reconciled = reconcileLatestBlock(current, {
              insertion,
              render: (latestContent) =>
                renderBlock(recognition, snapshot, settings, {
                  ...renderContext,
                  now: env.now(),
                  eol: detectEol(latestContent),
                }),
            });
            decision = reconciled.decision;
            return reconciled.content;
          });

          if (latest === null || !decision || decision.kind !== 'written') {
            periodResult.skipped += 1;
            result.skipped += 1;
            continue;
          }

          periodResult.modified += 1;
          result.modified += 1;
        } catch {
          periodResult.failed += 1;
          result.failed += 1;
          result.errors.push({ path: note.path, reason: 'write-failed' });
        }
      }

      result.periods.push(periodResult);
    }
  } catch {
    result.notice =
      `${NOTICE_PREFIX}the backfill could not be completed; nothing else was written. ` +
      RETRY_REPORT;
    return result;
  }

  const counts = `created ${noteCount(result.created)}, modified ${noteCount(
    result.modified,
  )}, skipped ${noteCount(result.skipped)}`;
  const failedClause = result.failed > 0 ? `; ${noteCount(result.failed)} could not be written` : '';
  const age = result.snapshot
    ? `snapshot ${snapshotModule.formatAge(result.snapshot.ageMs)}`
    : 'no hours snapshot available';
  const retry = result.failed > 0 ? BACKFILL_FAILED_RETRY : '';
  result.notice = `${NOTICE_PREFIX}backfill ${counts} (${age})${failedClause}.${retry}`;
  return result;
}

module.exports = {
  planBackfill,
  executeBackfill,
  selectionSummary,
  defaultSelection,
};
