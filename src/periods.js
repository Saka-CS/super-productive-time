'use strict';

// Period recognition.
//
// Every function here receives the calendar configuration (calendar.js) the
// current operation built; nothing reads its source directly or caches it.
// `env.settings()` supplies the plugin's own per-period switches.
//
// A note is a periodic note only when
//   1. its path sits inside that period's configured folder, and
//   2. its basename round-trips through that period's configured moment format.
// The longest (most specific) matching folder wins.

const { PERIODS, periodSettings } = require('./settings.js');
const { causeHint, describeReason } = require('./diagnosis.js');
const { formatDayKey } = require('./backups.js');
const { SERIES, readCalendarConfiguration } = require('./calendar.js');

const UNIT_BY_SERIES = {
  daily: 'day',
  secondDaily: 'day',
  weekly: 'week',
  monthly: 'month',
  quarterly: 'quarter',
  yearly: 'year',
};

function normalizePath(path) {
  return String(path || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\//, '')
    .replace(/\/$/, '');
}

function normalizeFolder(folder) {
  return normalizePath(folder).replace(/^\/+|\/+$/g, '');
}

/** The five-period kind a series belongs to; the second daily series is daily. */
function periodOfSeries(series) {
  return series === 'secondDaily' ? 'daily' : series;
}

function basenameOf(path) {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf('/');
  return index === -1 ? normalized : normalized.slice(index + 1);
}

function parentOf(path) {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf('/');
  return index === -1 ? '' : normalized.slice(0, index);
}

function isInsideFolder(path, folder) {
  return path.startsWith(`${folder}/`);
}

function removeEscapedCharacters(format) {
  return String(format || '').replace(/\[[^\]]*\]/g, '');
}

/**
 * Calendar Plus parses the last `/` segment of a format, because a filename
 * cannot contain one. Recognition must read the same segment or a format with
 * a slash would name a note the plugin cannot recognise.
 */
function effectiveFormat(format) {
  const value = String(format || '');
  return value.split('/').pop() || value;
}

/**
 * A weekly format that names both a week and a month/day is ambiguous to
 * moment: it silently ignores the week tokens. Calendar Plus re-parses with
 * the month/day tokens stripped, and recognition must do exactly the same or
 * the plugin and Calendar Plus would disagree about which week a note is.
 */
function isAmbiguousWeeklyFormat(format, series) {
  if (series !== 'weekly') return false;
  const clean = removeEscapedCharacters(format);
  return (
    /w{1,2}/i.test(clean) &&
    (/M{1,4}/.test(clean) || /D{1,4}/.test(clean))
  );
}

/**
 * The date a period key names, mirroring Calendar Plus' `getDateFromFilename`.
 * Returns null when the key does not parse.
 */
function parsePeriodKey(moment, key, series, format) {
  const pattern = effectiveFormat(format);
  if (!pattern) return null;

  const parsed = moment(key, pattern, true);
  if (!parsed.isValid()) return null;

  if (isAmbiguousWeeklyFormat(pattern, series)) {
    const stripped = pattern.replace(/M{1,4}/g, '').replace(/D{1,4}/g, '');
    return moment(key, stripped, false);
  }

  return parsed;
}

/**
 * Resolves the calendar configuration into the periods this plugin may
 * decorate. Returns both the usable periods and why the others are not.
 */
function resolvePeriods(calendar, settings) {
  const configured = [];
  const unconfigured = [];
  if (!calendar.available) return { configured, unconfigured };

  const dailyFolder = normalizeFolder((calendar.series.daily || {}).folder);

  for (const series of SERIES) {
    const raw = calendar.series[series];
    const period = periodOfSeries(series);
    const format = raw ? raw.format : '';
    const folder = raw ? normalizeFolder(raw.folder) : '';
    const entry = { series, period, format, folder, enabled: Boolean(raw && raw.enabled) };

    let reason = null;
    if (!raw || !raw.enabled) reason = 'disabled-in-calendar-plus';
    else if (!folder) reason = 'empty-folder';
    else if (series === 'secondDaily' && folder === dailyFolder) {
      reason = 'same-folder-as-daily';
    } else if (!periodSettings(settings, period).enabled) {
      reason = 'disabled-in-settings';
    } else if (!format.trim()) {
      reason = 'empty-format';
    }

    if (reason) unconfigured.push({ ...entry, reason });
    else configured.push(entry);
  }

  return { configured, unconfigured };
}

/**
 * Every configured series, in series order, with its configured state. Type
 * inference needs the series that are *not* usable too: a note may match the
 * Daily format while the Daily folder is missing.
 */
function seriesEntries(calendar, settings) {
  if (!calendar.available) return [];
  const { configured, unconfigured } = resolvePeriods(calendar, settings);
  const bySeries = new Map();
  for (const entry of configured) bySeries.set(entry.series, { ...entry, configured: true, reason: null });
  for (const entry of unconfigured) bySeries.set(entry.series, { ...entry, configured: false });
  return SERIES.map((series) => bySeries.get(series)).filter(Boolean);
}

/** Whether a basename round-trips through one series' configured format. */
function matchesFormat(moment, entry, key) {
  if (!entry.format) return false;
  const parsed = parsePeriodKey(moment, key, entry.series, entry.format);
  return Boolean(parsed && parsed.format(effectiveFormat(entry.format)) === key);
}

/**
 * Matches a note's basename against every series' filename format, using the same effective-format and weekly-format rules recognition
 * uses. `secondDaily` collapses into the `daily` period kind.
 *
 * @returns {{key: string, matches: object[], kinds: string[]}}
 */
function inferFromFormat(env, calendar, path) {
  const key = basenameOf(path).replace(/\.md$/i, '');
  const matches = seriesEntries(calendar, env.settings()).filter((entry) =>
    matchesFormat(env.moment, entry, key),
  );
  const kinds = [];
  for (const entry of matches) {
    if (!kinds.includes(entry.period)) kinds.push(entry.period);
  }
  return { key, matches, kinds };
}

/**
 * The one period kind a note's filename format identifies, with the series to
 * blame. Zero or several matching kinds are ambiguous and return null.
 */
function singleInferredSeries(env, calendar, path) {
  const inferred = inferFromFormat(env, calendar, path);
  if (inferred.kinds.length !== 1) return null;

  const kind = inferred.kinds[0];
  const candidates = inferred.matches.filter((entry) => entry.period === kind);
  const chosen = candidates.find((entry) => entry.enabled) || candidates[0];
  return { kind, chosen };
}

/**
 * Diagnosis for a note whose period is not ready. Exactly one matching kind is
 * specific enough to name; zero or several fall back to the generic message.
 * The chosen series is the first enabled one in series order, so a second daily
 * series never masks a working daily series.
 */
function noConfiguredPeriodDiagnostics(env, calendar, path) {
  const match = singleInferredSeries(env, calendar, path);
  if (!match) return null;

  const { kind, chosen } = match;
  return {
    period: kind,
    series: chosen.series,
    format: chosen.format || null,
    reason: chosen.reason || 'not-configured',
  };
}

/** Diagnosis for a note outside every configured folder, when unambiguous. */
function outsideFolderDiagnostics(env, calendar, path) {
  const match = singleInferredSeries(env, calendar, path);
  if (!match) return null;
  return { period: match.kind, series: match.chosen.series };
}

/** Diagnosis for a note inside exactly one series' folder but with a wrong title. */
function titleFormatDiagnostics(candidates) {
  if (candidates.length !== 1) return null;
  const [entry] = candidates;
  if (!entry.format) return null;
  return { period: entry.period, series: entry.series, format: entry.format };
}

/**
 * Adds the status row text to one period series. The reason prose comes from
 * the shared diagnosis catalog, so a status row and a Notice can never describe
 * the same cause differently. The text is the cause followed by its fix; the
 * settings panel prefixes the period label.
 */
function withReasonText(entry) {
  // `enabled` is an internal inference input; the public status row shape is
  // {series, period, configured, reason, reasonText}. Typing inference reads
  // the private entries before they reach here.
  const row = { ...entry };
  delete row.enabled;
  if (!entry.reason) return { ...row, reasonText: null };
  const { cause, hint } = describeReason(entry.reason, {
    series: entry.series,
    period: entry.period,
  });
  return { ...row, reasonText: causeHint({ cause, hint }) };
}

/** `calendar` is the operation's configuration; a lone status read builds its own. */
function periodStatus(env, calendar = readCalendarConfiguration(env)) {
  if (!calendar.available) {
    return SERIES.map((series) =>
      withReasonText({
        series,
        period: periodOfSeries(series),
        configured: false,
        reason: 'calendar-plus-missing',
      }),
    );
  }

  const { configured, unconfigured } = resolvePeriods(calendar, env.settings());
  const bySeries = new Map();
  for (const entry of configured) bySeries.set(entry.series, { ...entry, configured: true, reason: null });
  for (const entry of unconfigured) bySeries.set(entry.series, { ...entry, configured: false });

  return SERIES.map((series) =>
    withReasonText(
      bySeries.get(series) || {
        series,
        period: periodOfSeries(series),
        configured: false,
        reason: 'not-configured',
      },
    ),
  );
}

function rangeDays(parsed, unit) {
  const start = parsed.clone().startOf(unit);
  const end = parsed.clone().endOf(unit);
  const days = [];
  const cursor = start.clone();
  while (cursor.isSameOrBefore(end, 'day')) {
    days.push(formatDayKey(cursor));
    cursor.add(1, 'day');
  }
  return days;
}

/**
 * Recognises `path` as a periodic note. The result carries the seven (or
 * month/year) day keys, because every later operation aggregates by day.
 * `calendar` is the operation's configuration; a lone recognition builds its own.
 */
function recognizeNote(env, path, calendar = readCalendarConfiguration(env)) {
  const normalized = normalizePath(path);
  if (!calendar.available) {
    return { recognized: false, reason: 'calendar-plus-missing' };
  }

  if (!/\.md$/i.test(normalized)) {
    return { recognized: false, reason: 'not-a-markdown-note' };
  }

  const { configured } = resolvePeriods(calendar, env.settings());
  if (configured.length === 0) {
    const diagnostics = noConfiguredPeriodDiagnostics(env, calendar, normalized);
    return {
      recognized: false,
      reason: 'no-configured-period',
      ...(diagnostics ? { diagnostics } : {}),
    };
  }

  const key = basenameOf(normalized).replace(/\.md$/i, '');
  const candidates = configured
    .filter((entry) => isInsideFolder(normalized, entry.folder))
    .sort((a, b) => b.folder.length - a.folder.length || SERIES.indexOf(a.series) - SERIES.indexOf(b.series));

  if (candidates.length === 0) {
    const diagnostics = outsideFolderDiagnostics(env, calendar, normalized);
    return {
      recognized: false,
      reason: 'not-in-period-folder',
      ...(diagnostics ? { diagnostics } : {}),
    };
  }

  const moment = env.moment;
  for (const entry of candidates) {
    if (!entry.format) continue;
    const parsed = parsePeriodKey(moment, key, entry.series, entry.format);
    if (!parsed || parsed.format(effectiveFormat(entry.format)) !== key) continue;

    const unit = UNIT_BY_SERIES[entry.series];
    const start = parsed.clone().startOf(unit);
    const end = parsed.clone().endOf(unit);
    return {
      recognized: true,
      series: entry.series,
      period: entry.period,
      key,
      format: entry.format,
      folder: entry.folder,
      startDate: formatDayKey(start),
      endDate: formatDayKey(end),
      days: rangeDays(parsed, unit),
    };
  }

  const titleDiagnostics = titleFormatDiagnostics(candidates);
  return {
    recognized: false,
    reason: 'title-does-not-match-format',
    ...(titleDiagnostics ? { diagnostics: titleDiagnostics } : {}),
  };
}

module.exports = {
  SERIES,
  UNIT_BY_SERIES,
  normalizePath,
  normalizeFolder,
  basenameOf,
  parentOf,
  effectiveFormat,
  parsePeriodKey,
  resolvePeriods,
  seriesEntries,
  inferFromFormat,
  periodStatus,
  recognizeNote,
};
