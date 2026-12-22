'use strict';

// Rendering the hours block and putting it into a note.
//
// The block is the only part of a note this plugin may write. It is delimited
// by markers; on refresh everything outside the markers is preserved byte for
// byte.

const { dayTotalMs } = require('./snapshot.js');
const { formatDayKey, formatMonthKey, isPlainObject, positiveCount } = require('./backups.js');
const { sectionDefaults } = require('./settings.js');
const { hasWeekendShare } = require('./weekdays.js');

const MARKERS = {
  start: '<!-- sp-hours:start -->',
  end: '<!-- sp-hours:end -->',
};

const BOM = '\uFEFF';
const MS_PER_HOUR = 60 * 60 * 1000;
// Stats on one grouped line are separated by ASCII space-hyphen-space.
const STAT_SEPARATOR = ' - ';

function escapeTitle(title) {
  return String(title)
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/\|/g, '\\|');
}

function formatHours(durationMs, decimals) {
  return `${(durationMs / MS_PER_HOUR).toFixed(decimals)} h`;
}

function decimalsOf(settings) {
  return Number.isInteger(settings.decimals) && settings.decimals >= 0 && settings.decimals <= 2
    ? settings.decimals
    : 2;
}

// ---------------------------------------------------------------------------
// The strict hours-block locator
// ---------------------------------------------------------------------------
//
// A marker is a contract, not a substring guess. The note is read as lines; an
// optional BOM, a closed YAML frontmatter block and fenced code are skipped,
// and a marker line is accepted only when it is exactly the token at column
// zero after trailing spaces and tabs. Every marker line is counted, so a
// duplicate or a nested pair can never be silently ignored.

/** Splits content into lines, keeping the byte offsets of text and terminators. */
function splitLines(content) {
  const lines = [];
  let cursor = 0;

  while (cursor < content.length) {
    const start = cursor;
    let textEnd = cursor;
    while (textEnd < content.length && content[textEnd] !== '\n' && content[textEnd] !== '\r') {
      textEnd += 1;
    }

    let end = textEnd;
    if (end < content.length) {
      if (content[end] === '\r' && content[end + 1] === '\n') end += 2;
      else end += 1;
    }

    lines.push({ start, textEnd, end, text: content.slice(start, textEnd) });
    cursor = end;
  }

  return lines;
}

function trimTrailingSpace(text) {
  return text.replace(/[ \t]+$/, '');
}

/**
 * The note's dominant line ending among CRLF, LF and lone CR. A tie, a note
 * with no line ending and empty content all use LF.
 */
function detectEol(content) {
  const text = typeof content === 'string' ? content : '';
  let crlf = 0;
  let lf = 0;
  let cr = 0;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\r') {
      if (text[index + 1] === '\n') {
        crlf += 1;
        index += 1;
      } else {
        cr += 1;
      }
    } else if (char === '\n') {
      lf += 1;
    }
  }

  if (crlf > lf && crlf > cr) return '\r\n';
  if (cr > lf && cr > crlf) return '\r';
  return '\n';
}

function endsWithLineTerminator(text) {
  return /(?:\r\n|\n|\r)$/.test(text);
}

function convertEol(text, eol) {
  return text.replace(/\r\n|\r|\n/g, eol);
}

function containsMarkerToken(text) {
  return text.includes(MARKERS.start) || text.includes(MARKERS.end);
}

function stripBom(text) {
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}

function skippedRegion(text) {
  const line = stripBom(text);
  if (/^[ \t]*>/.test(line)) return 'quote';
  if (/^[ \t]+/.test(line)) return 'indentation';
  return 'trailing text';
}

/** A backtick/tilde run of three or more, indented at most three spaces. */
function openingFence(text) {
  const match = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(text);
  if (!match) return null;

  const run = match[2];
  const info = match[3];
  // A backtick fence info string containing a backtick is not a fence.
  if (run[0] === '`' && info.includes('`')) return null;

  return { char: run[0], length: run.length };
}

/** A closing run matches the opener's character and is at least as long. */
function closesFence(text, fence) {
  const match = /^( {0,3})(`{3,}|~{3,})[ \t]*$/.exec(text);
  return Boolean(
    match && match[2][0] === fence.char && match[2].length >= fence.length,
  );
}

/**
 * The single frontmatter-closing rule. YAML frontmatter opens on the first
 * line at column zero after an optional BOM and closes only on another `---`
 * line at column zero; `...` is not an Obsidian frontmatter terminator.
 * Returns `{opened, close}` where `close` is the closing line index or -1.
 */
function frontmatterBounds(lines, bom) {
  if (lines.length === 0) return { opened: false, close: -1 };
  if (trimTrailingSpace(lines[0].text.slice(bom)) !== '---') {
    return { opened: false, close: -1 };
  }
  for (let index = 1; index < lines.length; index += 1) {
    if (trimTrailingSpace(lines[index].text) === '---') {
      return { opened: true, close: index };
    }
  }
  return { opened: true, close: -1 };
}

/**
 * Locates the hours block.
 *
 * States are `none`, `complete`, `ambiguous` and `malformed`. Ambiguous means
 * more than one start or end marker; malformed means one side only, reversed
 * order, or unclosed frontmatter. `skipped` records marker-shaped lines that
 * were not accepted, with their 1-based line number and region.
 *
 * @returns {{state: string, reason: string|null, line: number|null,
 *   starts: number[], ends: number[], spanStart: number|null,
 *   spanEnd: number|null, ambiguity: string|null,
 *   skipped: {line: number, region: string}[]}}
 */
function parseMarkers(content) {
  const text = typeof content === 'string' ? content : '';
  const bom = text.startsWith(BOM) ? BOM.length : 0;
  const lines = splitLines(text);
  const skipped = [];
  const starts = [];
  const ends = [];

  const at = (index) => (index === 0 ? lines[index].text.slice(bom) : lines[index].text);

  // One BOM-aware frontmatter rule shared with `frontmatterEnd`: frontmatter
  // opens on the first line at column zero and closes only on another `---`
  // line; `...` is not an Obsidian frontmatter terminator.
  const frontmatter = frontmatterBounds(lines, bom);

  const done = (state, extra = {}) => ({
    state,
    reason: null,
    line: null,
    starts: starts.map((entry) => entry.line),
    ends: ends.map((entry) => entry.line),
    spanStart: null,
    spanEnd: null,
    ambiguity: null,
    skipped,
    ...extra,
  });

  if (frontmatter.opened) {
    if (frontmatter.close === -1) {
      for (let index = 0; index < lines.length; index += 1) {
        if (containsMarkerToken(at(index))) {
          skipped.push({ line: index + 1, region: 'frontmatter' });
        }
      }
      return done('malformed', { reason: 'unclosed-frontmatter', line: 1 });
    }

    for (let index = 0; index <= frontmatter.close; index += 1) {
      if (containsMarkerToken(at(index))) {
        skipped.push({ line: index + 1, region: 'frontmatter' });
      }
    }
  }

  const bodyStart = frontmatter.opened ? frontmatter.close + 1 : 0;
  let fence = null;

  for (let index = bodyStart; index < lines.length; index += 1) {
    const candidate = at(index);

    if (fence) {
      if (closesFence(candidate, fence)) {
        fence = null;
      } else if (containsMarkerToken(candidate)) {
        skipped.push({ line: index + 1, region: 'fence' });
      }
      continue;
    }

    const opened = openingFence(candidate);
    if (opened) {
      // Marker-shaped text on the fence opener line is still inside the fence
      // and must be reported like any other skipped fence line.
      if (containsMarkerToken(candidate)) {
        skipped.push({ line: index + 1, region: 'fence' });
      }
      fence = opened;
      continue;
    }

    const trimmed = trimTrailingSpace(candidate);
    if (trimmed === MARKERS.start) {
      starts.push({ line: index + 1, index });
      continue;
    }
    if (trimmed === MARKERS.end) {
      ends.push({ line: index + 1, index });
      continue;
    }
    if (containsMarkerToken(candidate)) {
      skipped.push({ line: index + 1, region: skippedRegion(candidate) });
    }
  }

  // Count every marker before deciding. A second start or end is never made
  // to look like the only pair.
  if (starts.length > 1 || ends.length > 1) {
    // The first conflicting line is the earlier of the first duplicate start
    // and the first duplicate end, which also covers nesting.
    const secondStart = starts.length > 1 ? starts[1].line : Infinity;
    const secondEnd = ends.length > 1 ? ends[1].line : Infinity;
    const multipleStart = secondStart < secondEnd;
    return done('ambiguous', {
      reason: 'ambiguous-markers',
      line: multipleStart ? secondStart : secondEnd,
      ambiguity: multipleStart ? 'multiple-start' : 'multiple-end',
    });
  }

  if (starts.length === 1 && ends.length === 1) {
    if (starts[0].line < ends[0].line) {
      const startLine = lines[starts[0].index];
      const endLine = lines[ends[0].index];
      // The span starts at the first character after the BOM but otherwise at
      // the start of the marker line, and ends after the end marker's text,
      // consuming its trailing spaces and tabs but not its terminator.
      const spanStart = startLine.start + (starts[0].index === 0 ? bom : 0);
      return done('complete', {
        line: starts[0].line,
        spanStart,
        spanEnd: endLine.textEnd,
      });
    }
    return done('malformed', {
      reason: 'reversed-markers',
      line: ends[0].line,
    });
  }

  if (starts.length === 1) {
    return done('malformed', { reason: 'missing-end-marker', line: starts[0].line });
  }
  if (ends.length === 1) {
    return done('malformed', { reason: 'missing-start-marker', line: ends[0].line });
  }

  return done('none');
}

/**
 * Focus sessions, tasks done and tasks created summed over the period's days,
 * or null when the snapshot predates activity data: unavailable, not zero.
 */
function periodActivity(activity, periodDays) {
  if (!isPlainObject(activity)) return null;
  let focusSessions = 0;
  let tasksDone = 0;
  let tasksCreated = 0;
  for (const day of periodDays) {
    const counts = activity[day];
    if (!isPlainObject(counts)) continue;
    focusSessions += positiveCount(counts.focusSessions);
    tasksDone += positiveCount(counts.tasksDone);
    tasksCreated += positiveCount(counts.tasksCreated);
  }
  return { focusSessions, tasksDone, tasksCreated };
}

/** Totals for one period, taken only from snapshot days inside the period. */
function periodTotals(days, periodDays) {
  const projectMs = new Map();
  const trackedByDay = new Map();
  let totalMs = 0;
  let trackedDays = 0;

  for (const day of periodDays) {
    const projects = days[day];
    if (!projects || typeof projects !== 'object') continue;
    for (const [title, value] of Object.entries(projects)) {
      const entryMs = Number(value);
      if (!Number.isFinite(entryMs) || entryMs <= 0) continue;
      projectMs.set(title, (projectMs.get(title) || 0) + entryMs);
    }
    const dayMs = dayTotalMs(projects);
    if (dayMs > 0) {
      trackedDays += 1;
      totalMs += dayMs;
      trackedByDay.set(day, dayMs);
    }
  }

  const projects = [...projectMs.entries()]
    .map(([title, ms]) => ({ title, ms }))
    .filter((entry) => entry.ms > 0)
    .sort((a, b) => b.ms - a.ms || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));

  return { totalMs, trackedDays, projects, trackedByDay };
}

// A section belongs to exactly one period shape. The settings tab hides
// inapplicable switches, and this table makes the same promise even when a
// settings file is edited by hand: a daily note never grows a week table.
const APPLICABLE_SECTIONS = {
  daily: ['total', 'focusSessions', 'tasksDone', 'tasksCreated', 'projectTable'],
  weekly: [
    'total', 'trackedDays', 'average', 'weekendShare', 'focusSessions', 'tasksDone', 'tasksCreated', 'change',
    'projectTable', 'shareChange',
  ],
  monthly: [
    'total', 'trackedDays', 'average', 'weekendShare', 'focusSessions', 'tasksDone', 'tasksCreated', 'change',
    'projectTable', 'shareChange', 'weekTable', 'weekdayTable',
  ],
  quarterly: [
    'total', 'trackedDays', 'average', 'weekendShare', 'focusSessions', 'tasksDone', 'tasksCreated', 'change',
    'projectTable', 'shareChange', 'monthTable', 'weekdayTable',
  ],
  yearly: [
    'total', 'trackedDays', 'average', 'weekendShare', 'focusSessions', 'tasksDone', 'tasksCreated',
    'projectTable', 'shareChange', 'monthTable', 'weekdayTable',
  ],
};

/**
 * Add-ons: a section that only ever adds to another shown section, keyed by
 * the add-on. Tasks created annotates Tasks done (ADR-0008) and Share change
 * is a column of the project table.
 */
const SECTION_ADD_ONS = { tasksCreated: 'tasksDone', shareChange: 'projectTable' };

/** The sections written as one bold stat each, and those written as a table of their own. */
const STAT_SECTIONS = ['total', 'trackedDays', 'average', 'weekendShare', 'focusSessions', 'tasksDone', 'change'];
const TABLE_SECTIONS = ['projectTable', 'weekTable', 'monthTable', 'weekdayTable'];

/** Where Share change's Δ share column sits in the project table: after Project, Hours and Share. */
const SHARE_CHANGE_COLUMN = 3;

/**
 * Where each of `shown` (sections in block order, as `renderBlockBody` gives
 * them) sits in the rendered block: `stat` is the index-th bold stat,
 * `table` the index-th table, and `column` one column of the index-th table.
 * An add-on lives inside the part it adds to.
 *
 * @returns {Record<string, {kind: 'stat'|'table'|'column', index: number, column?: number}>}
 */
function sectionParts(shown) {
  const parts = {};
  let stats = 0;
  let tables = 0;
  for (const section of shown) {
    if (STAT_SECTIONS.includes(section)) parts[section] = { kind: 'stat', index: stats++ };
    else if (TABLE_SECTIONS.includes(section)) parts[section] = { kind: 'table', index: tables++ };
  }
  if (parts.tasksDone && shown.includes('tasksCreated')) parts.tasksCreated = { ...parts.tasksDone };
  if (parts.projectTable && shown.includes('shareChange')) {
    parts.shareChange = { kind: 'column', index: parts.projectTable.index, column: SHARE_CHANGE_COLUMN };
  }
  return parts;
}

/** The sections this period's shape can carry, in block order. */
function applicableSections(period) {
  return (APPLICABLE_SECTIONS[period] || []).slice();
}

// The sections that default off are strict opt-in.
const STRICT_OPT_IN = Object.entries(sectionDefaults())
  .filter(([, on]) => on === false)
  .map(([name]) => name);

function sectionEnabled(period, sections, name) {
  if (!(APPLICABLE_SECTIONS[period] || []).includes(name)) return false;
  const value = sections[name];
  // Strict opt-in: a missing or older stored preference never switches these on.
  if (STRICT_OPT_IN.includes(name)) {
    return value === true;
  }
  return value !== false;
}

/**
 * Days of the period from its start through today inclusive: the full length
 * once today is on or after the last day, zero for a future period.
 */
function elapsedDays(periodDays, now) {
  const today = formatDayKey(now);
  return periodDays.filter((day) => day <= today).length;
}

/** The matching window as `K / days in the period`, for partial months and quarters. */
function dayCountSuffix({ windowLength, periodLength }) {
  return `${windowLength} / ${periodLength}`;
}

/**
 * The moment unit stepped back to find the previous period, for every period
 * that can be compared with the one before it. Daily notes have none.
 */
const COMPARISON_UNITS = {
  weekly: 'week',
  monthly: 'month',
  quarterly: 'quarter',
  yearly: 'year',
};

/**
 * Everything period-specific about the change item's wording, one descriptor
 * per period that has one: its label (from the previous period's first day) and
 * its partial-period suffix. Daily and yearly have no change item.
 */
const CHANGE_PERIODS = {
  weekly: {
    label: () => 'vs last week',
    suffix: ({ now }) => `As of ${now.format('dddd')}`,
  },
  monthly: {
    label: (previousStart) => `vs ${previousStart.format('MMM')}`,
    suffix: dayCountSuffix,
  },
  quarterly: {
    label: (previousStart) => `vs Q${previousStart.quarter()}`,
    suffix: dayCountSuffix,
  },
};

/** The calendar days of the period immediately before this one, in order. */
function previousPeriodDays(period, periodDays, moment) {
  const unit = COMPARISON_UNITS[period];
  if (!unit || !moment || periodDays.length === 0) return [];
  const first = moment(periodDays[0], 'YYYY-MM-DD', true);
  // Weeks follow the plugin's week start, so step back by length.
  const start =
    unit === 'week' ? first.clone().subtract(7, 'days') : first.clone().subtract(1, unit).startOf(unit);
  const end = unit === 'week' ? first.clone().subtract(1, 'day') : start.clone().endOf(unit);
  const days = [];
  for (const cursor = start.clone(); cursor.isSameOrBefore(end, 'day'); cursor.add(1, 'day')) {
    days.push(formatDayKey(cursor));
  }
  return days;
}

/**
 * The matching windows for comparing a period with the one before it, or null
 * when there is no honest comparison (no elapsed days, no previous period).
 * A completed period compares in full with the full previous period; a
 * partial one compares its first K elapsed days with the previous period's
 * first K days, K capped at the previous period's length.
 */
function matchingWindows({ period, periodDays, moment, now }) {
  if (!now) return null;
  const previousDays = previousPeriodDays(period, periodDays, moment);
  const elapsed = elapsedDays(periodDays, now);
  if (previousDays.length === 0 || elapsed === 0) return null;

  const complete = elapsed >= periodDays.length;
  // K: the matching window length for a partial period.
  const windowLength = Math.min(elapsed, previousDays.length);
  return {
    complete,
    windowLength,
    current: complete ? periodDays : periodDays.slice(0, windowLength),
    previous: complete ? previousDays : previousDays.slice(0, windowLength),
    previousStart: previousDays[0],
  };
}

/** Tracked hours (in ms) and tracked days inside one matching window. */
function windowStats(days, windowDays) {
  let trackedMs = 0;
  let trackedDays = 0;
  for (const day of windowDays) {
    const dayMs = dayTotalMs(days[day]);
    if (dayMs > 0) {
      trackedMs += dayMs;
      trackedDays += 1;
    }
  }
  return { trackedMs, trackedDays };
}

/**
 * Average tracked hours per elapsed day against the previous matching window,
 * or null when there is nothing honest to compare (`windows` null included).
 */
function periodChange({ period, days, windows, periodDays, moment, now }) {
  const descriptor = CHANGE_PERIODS[period];
  if (!descriptor || !windows) return null;

  const current = windowStats(days, windows.current);
  const previous = windowStats(days, windows.previous);
  if (current.trackedDays === 0 || previous.trackedDays === 0) return null;

  const currentAverage = current.trackedMs / MS_PER_HOUR / windows.current.length;
  const previousAverage = previous.trackedMs / MS_PER_HOUR / windows.previous.length;
  if (!Number.isFinite(previousAverage) || previousAverage <= 0) return null;

  const label = descriptor.label(moment(windows.previousStart, 'YYYY-MM-DD', true));
  const suffix = windows.complete
    ? ''
    : descriptor.suffix({ now, windowLength: windows.windowLength, periodLength: periodDays.length });

  const delta = currentAverage - previousAverage;
  // Unrounded: formatChange rounds it against the delta it displays.
  return { label, delta, percent: (delta / previousAverage) * 100, suffix };
}

/**
 * Each project's share change against the previous period, keyed by title, or
 * null when the column is left out: no honest matching windows (`windows`
 * null), or no tracked
 * hours in the displayed period or in the previous matching window. The
 * current share is the displayed one (the project table's Share, over the
 * period's `totals`); the previous share is taken over the previous matching
 * window. Both are rounded before subtracting, so a share change is always the
 * difference of the share shown and the previous window's share. A project
 * absent from the previous window maps to null (`new`). Yearly periods are
 * included, unlike change.
 */
function periodShareChange({ days, totals, windows }) {
  if (!windows) return null;
  const previous = periodTotals(days, windows.previous);
  if (totals.totalMs <= 0 || previous.totalMs <= 0) return null;

  const previousMs = new Map(previous.projects.map((entry) => [entry.title, entry.ms]));
  const currentMs = new Map(totals.projects.map((entry) => [entry.title, entry.ms]));
  return {
    changeOf(title) {
      if (!previousMs.has(title)) return null;
      return (
        sharePercent(currentMs.get(title) || 0, totals.totalMs) -
        sharePercent(previousMs.get(title), previous.totalMs)
      );
    },
  };
}

/** A share change cell: `+N pp`, `−N pp` (true minus sign), `±0 pp`, or `new`. */
function formatShareChange(points) {
  if (points === null) return 'new';
  if (points === 0) return '±0 pp';
  return `${points > 0 ? '+' : '\u2212'}${Math.abs(points)} pp`;
}

/** Rounds a magnitude half away from zero, so -12.5 and +12.5 both move outward. */
function roundHalfAwayFromZero(value, decimals) {
  const scale = 10 ** decimals;
  return (Math.sign(value) * Math.round(Math.abs(value) * scale)) / scale;
}

/** A signed number with an ASCII minus and never a negative zero. */
function signed(value, decimals) {
  const rounded = roundHalfAwayFromZero(value, decimals);
  return `${rounded < 0 ? '-' : '+'}${Math.abs(rounded).toFixed(decimals)}`;
}

/**
 * The change item. Zero is always `+`. The percent is rounded from the
 * unrounded delta, but a delta that displays as zero forces `+0%`, so the
 * delta and the percent can never show opposite signs.
 */
function formatChange(change, decimals) {
  const deltaShowsZero = roundHalfAwayFromZero(change.delta, decimals) === 0;
  const percent = deltaShowsZero ? 0 : change.percent;
  const parts = [
    `${change.label}: ${signed(change.delta, decimals)} h/day`,
    `(${signed(percent, 0)}%)`,
  ];
  if (change.suffix) parts.push(`(${change.suffix})`);
  return `**${parts.join(' ')}**`;
}

/** The weekday (0 = Sunday) of a `YYYY-MM-DD` day key, independent of locale and week start. */
function weekdayOf(dayKey) {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/**
 * Tracked hours (in ms) on weekend days, or null when the weekend is empty or
 * covers the whole week: a 0% or 100% line would say nothing.
 */
function weekendMs(trackedByDay, weekendDays) {
  if (!hasWeekendShare(weekendDays)) return null;
  let total = 0;
  for (const [day, dayMs] of trackedByDay) {
    if (weekendDays.includes(weekdayOf(day))) total += dayMs;
  }
  return total;
}

function dayRangeMs(trackedByDay, start, end) {
  let rangeMs = 0;
  const cursor = start.clone();
  while (cursor.isSameOrBefore(end, 'day')) {
    rangeMs += trackedByDay.get(formatDayKey(cursor)) || 0;
    cursor.add(1, 'day');
  }
  return rangeMs;
}

/**
 * Spans of the period starting on the plugin's week start,
 * period, clipped to the period and labelled by date range rather than week
 * number. Only rows with hours appear unless zero-value rows are enabled.
 */
function weekRows(moment, periodDays, trackedByDay, showZeroRows) {
  if (!moment || periodDays.length === 0) return [];
  const first = moment(periodDays[0], 'YYYY-MM-DD', true);
  const last = moment(periodDays[periodDays.length - 1], 'YYYY-MM-DD', true);
  const cursor = first.clone().startOf('week');
  const rows = [];

  while (cursor.isSameOrBefore(last, 'day')) {
    const weekEnd = cursor.clone().add(6, 'days');
    const start = cursor.isBefore(first, 'day') ? first.clone() : cursor.clone();
    const end = weekEnd.isAfter(last, 'day') ? last.clone() : weekEnd.clone();
    const weekMs = dayRangeMs(trackedByDay, start, end);
    if (weekMs > 0 || showZeroRows) {
      rows.push({ label: `${start.format('MMM')} ${start.date()}–${end.date()}`, ms: weekMs });
    }
    cursor.add(1, 'week');
  }

  return rows;
}

/** Short month names of the period, in order, omitting empty months unless zero rows are on. */
function monthRows(moment, periodDays, trackedByDay, showZeroRows) {
  if (!moment || periodDays.length === 0) return [];
  const msByMonth = new Map();
  for (const [day, dayMs] of trackedByDay) {
    const month = day.slice(0, 7);
    msByMonth.set(month, (msByMonth.get(month) || 0) + dayMs);
  }

  const first = moment(periodDays[0], 'YYYY-MM-DD', true);
  const last = moment(periodDays[periodDays.length - 1], 'YYYY-MM-DD', true);
  const cursor = first.clone().startOf('month');
  const rows = [];

  while (cursor.isSameOrBefore(last, 'month')) {
    const monthMs = msByMonth.get(formatMonthKey(cursor)) || 0;
    if (monthMs > 0 || showZeroRows) rows.push({ label: cursor.format('MMM'), ms: monthMs });
    cursor.add(1, 'month');
  }

  return rows;
}

/**
 * Total tracked hours per weekday in work-week order, starting on the plugin's
 * week start and labelled with the display language's short weekday names.
 * Totals, not averages per occurrence. Empty weekdays only with zero rows on.
 */
function weekdayRows(moment, periodDays, trackedByDay, showZeroRows) {
  if (!moment || periodDays.length === 0) return [];
  const msByWeekday = new Map();
  for (const [day, dayMs] of trackedByDay) {
    const weekday = weekdayOf(day);
    msByWeekday.set(weekday, (msByWeekday.get(weekday) || 0) + dayMs);
  }

  const cursor = moment(periodDays[0], 'YYYY-MM-DD', true).startOf('week');
  const rows = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const weekdayMs = msByWeekday.get(cursor.day()) || 0;
    if (weekdayMs > 0 || showZeroRows) rows.push({ label: cursor.format('ddd'), ms: weekdayMs });
    cursor.add(1, 'day');
  }
  return rows;
}

/** A share of the period total, rounded to a whole percent, as in the project table. */
function sharePercent(ms, totalMs) {
  return totalMs > 0 ? Math.round((ms / totalMs) * 100) : 0;
}

/**
 * A labelled hours table: the label column left-aligned, then Hours, then a
 * Share column when `totalMs` is given and share is shown, then any `extra`
 * columns (`{ heading, cell(row) }`), which only ever follow a shown Share.
 */
function hoursTable(labelHeading, rows, settings, { totalMs = null, extra = [], eol = '\n' } = {}) {
  const showShare = totalMs !== null && settings.showShare !== false;
  const extraColumns = showShare ? extra : [];
  const headings = [
    labelHeading,
    'Hours',
    ...(showShare ? ['Share'] : []),
    ...extraColumns.map((column) => column.heading),
  ];
  const lines = [
    `| ${headings.join(' | ')} |`,
    `| ${headings.map((_, index) => (index === 0 ? ':---' : '---:')).join(' | ')} |`,
    ...rows.map((row) => {
      const cells = [escapeTitle(row.label), formatHours(row.ms, decimalsOf(settings))];
      if (showShare) cells.push(`${sharePercent(row.ms, totalMs)}%`);
      for (const column of extraColumns) cells.push(column.cell(row));
      return `| ${cells.join(' | ')} |`;
    }),
  ];
  return lines.join(eol);
}

function projectTable(projects, totalMs, settings, shareChange, eol = '\n') {
  const rows = projects.map((entry) => ({ label: entry.title, ms: entry.ms }));
  // A share change is never shown without the shares it compares.
  const extra = shareChange
    ? [{ heading: 'Δ share', cell: (row) => formatShareChange(shareChange.changeOf(row.label)) }]
    : [];
  return hoursTable('Project', rows, settings, { totalMs, extra, eol });
}

/** Renders the block body (between, not including, the markers). */
function renderBody({
  period,
  totals,
  activity,
  change,
  shareChange,
  weekendDays,
  periodDays,
  settings,
  moment,
  now,
  eol = '\n',
  shown = [],
}) {
  const periodSettings = ((settings.periods || {})[period] || {});
  const sections = periodSettings.sections || {};
  const level = Math.min(6, Math.max(1, settings.headingLevel || 2));
  const heading = String(settings.heading || '').trim();
  const showZeroRows = settings.showZeroRows === true;

  const chunks = [];
  if (heading) chunks.push(`${'#'.repeat(level)} ${heading}`);

  const decimals = decimalsOf(settings);
  const primary = [];
  if (sectionEnabled(period, sections, 'total')) {
    primary.push(`**Total: ${formatHours(totals.totalMs, decimals)}**`);
    shown.push('total');
  }
  if (sectionEnabled(period, sections, 'trackedDays')) {
    primary.push(`**Tracked days: ${totals.trackedDays} / ${elapsedDays(periodDays, now)}**`);
    shown.push('trackedDays');
  }
  if (sectionEnabled(period, sections, 'average') && totals.trackedDays > 0) {
    primary.push(`**Average: ${formatHours(totals.totalMs / totals.trackedDays, decimals)}**`);
    shown.push('average');
  }
  if (sectionEnabled(period, sections, 'weekendShare') && totals.totalMs > 0) {
    const ms = weekendMs(totals.trackedByDay, weekendDays);
    if (ms !== null) {
      primary.push(`**Weekend: ${formatHours(ms, decimals)} (${sharePercent(ms, totals.totalMs)}%)**`);
      shown.push('weekendShare');
    }
  }
  const secondary = [];
  if (activity && sectionEnabled(period, sections, 'focusSessions') && activity.focusSessions > 0) {
    const sessions = activity.focusSessions;
    secondary.push(`**Focus: ${sessions} session${sessions === 1 ? '' : 's'}**`);
    shown.push('focusSessions');
  }
  if (activity && sectionEnabled(period, sections, 'tasksDone') && activity.tasksDone > 0) {
    // Tasks created only ever annotates a shown Tasks done line (ADR-0008).
    const created =
      sectionEnabled(period, sections, 'tasksCreated') && activity.tasksCreated > 0
        ? ` (${activity.tasksCreated} created)`
        : '';
    secondary.push(`**Tasks done: ${activity.tasksDone}${created}**`);
    shown.push('tasksDone');
    if (created) shown.push('tasksCreated');
  }
  if (change && sectionEnabled(period, sections, 'change')) {
    secondary.push(formatChange(change, decimals));
    shown.push('change');
  }

  // Daily is a single-day view: its stats share one line. Longer periods put
  // activity details on a second, adjacent line.
  const statLines =
    period === 'daily'
      ? [[...primary, ...secondary]]
      : [primary, secondary];
  const stats = statLines
    .filter((line) => line.length > 0)
    .map((line) => line.join(STAT_SEPARATOR));
  if (stats.length > 0) chunks.push(stats.join(eol));
  // Project, week and month tables describe tracked hours; a zero-hour period
  // rendered for its activity details has none to show.
  if (totals.totalMs <= 0) return chunks.join(`${eol}${eol}`);
  if (sectionEnabled(period, sections, 'projectTable') && totals.projects.length > 0) {
    // Without the share column there is no share to compare (hoursTable).
    const projectShareChange =
      sectionEnabled(period, sections, 'shareChange') && settings.showShare !== false ? shareChange : null;
    chunks.push(projectTable(totals.projects, totals.totalMs, settings, projectShareChange, eol));
    shown.push('projectTable');
    if (projectShareChange) shown.push('shareChange');
  }
  if (sectionEnabled(period, sections, 'weekTable')) {
    const rows = weekRows(moment, periodDays, totals.trackedByDay, showZeroRows);
    if (rows.length > 0) {
      chunks.push(hoursTable('Week', rows, settings, { eol }));
      shown.push('weekTable');
    }
  }
  if (sectionEnabled(period, sections, 'monthTable')) {
    const rows = monthRows(moment, periodDays, totals.trackedByDay, showZeroRows);
    if (rows.length > 0) {
      chunks.push(hoursTable('Month', rows, settings, { eol }));
      shown.push('monthTable');
    }
  }
  if (sectionEnabled(period, sections, 'weekdayTable')) {
    const rows = weekdayRows(moment, periodDays, totals.trackedByDay, showZeroRows);
    if (rows.length > 0) {
      chunks.push(hoursTable('Weekday', rows, settings, { totalMs: totals.totalMs, eol }));
      shown.push('weekdayTable');
    }
  }

  return chunks.join(`${eol}${eol}`);
}

/**
 * Renderable activity: the one decision whether a period has anything to show.
 *
 * True when the period has positive tracked hours, or when the snapshot carries
 * activity data and an enabled, applicable focus-sessions or tasks-done section
 * has a positive count over `periodDays`. Tasks created never counts: it only
 * annotates a shown Tasks done line (ADR-0008). Rendering, note decoration, bulk
 * refresh and backfill all ask this, so a period is never written by one
 * surface and skipped by another. `periodDays` may be a single day.
 *
 * @param {string} period daily|weekly|monthly|quarterly|yearly
 * @param {string[]} periodDays local `YYYY-MM-DD` days of the period
 * @param {object|null} snapshot
 * @param {object} settings
 */
function hasRenderableActivity(period, periodDays, snapshot, settings) {
  const totals = periodTotals((snapshot && snapshot.days) || {}, periodDays);
  if (totals.totalMs > 0) return true;
  const activity = periodActivity(snapshot && snapshot.activity, periodDays);
  if (!activity) return false;
  const sections = (((settings || {}).periods || {})[period] || {}).sections || {};
  return (
    (sectionEnabled(period, sections, 'focusSessions') && activity.focusSessions > 0) ||
    (sectionEnabled(period, sections, 'tasksDone') && activity.tasksDone > 0)
  );
}

/**
 * The canonical marker-delimited block for a recognition + snapshot.
 *
 * `context` is required:
 * - `calendar`: the operation's calendar configuration (calendar.js). The
 *   weekend and the private moment (weeks, months, change windows) come from it.
 * - `now`: the operation's clock reading, in the private locale.
 * - `eol`: the note's line ending (LF when absent).
 */
function renderBlock(recognition, snapshot, settings, context) {
  const eol = context.eol || '\n';
  const { body } = renderBlockBody(recognition, snapshot, settings, context);
  return `${MARKERS.start}${eol}${body}${eol}${MARKERS.end}`;
}

/**
 * The block's body without its markers, and the sections it actually shows,
 * in block order. A section switched on can still be missing: a table with no
 * rows, Focus with no sessions. Same `context` as `renderBlock`.
 *
 * `parts` says where each shown section sits in the block (`sectionParts`).
 *
 * @returns {{body: string, sections: string[], parts: object}}
 */
function renderBlockBody(recognition, snapshot, settings, context) {
  const { calendar, now } = context;
  const eol = context.eol || '\n';
  const { moment, weekendDays } = calendar;
  const days = (snapshot && snapshot.days) || {};
  const totals = periodTotals(days, recognition.days);
  const windows = matchingWindows({
    period: recognition.period,
    periodDays: recognition.days,
    moment,
    now,
  });
  const sections = [];
  const body = renderBody({
    period: recognition.period,
    totals,
    activity: periodActivity(snapshot && snapshot.activity, recognition.days),
    change: periodChange({
      period: recognition.period,
      days,
      windows,
      periodDays: recognition.days,
      moment,
      now,
    }),
    shareChange: periodShareChange({ days, totals, windows }),
    weekendDays,
    periodDays: recognition.days,
    settings,
    moment,
    now,
    eol,
    shown: sections,
  });
  return { body, sections, parts: sectionParts(sections) };
}

/** The byte offset after a closed frontmatter, or after the BOM when there is none. */
function frontmatterEnd(content) {
  const bom = content.startsWith(BOM) ? BOM.length : 0;
  const lines = splitLines(content);
  const frontmatter = frontmatterBounds(lines, bom);
  if (!frontmatter.opened || frontmatter.close === -1) return bom;
  return lines[frontmatter.close].end;
}

function insertBlock(content, block, insertion = 'after-frontmatter', eol = detectEol(content)) {
  if (insertion === 'end') {
    // Preserve every original byte: append rather than trimming the tail.
    if (content.length === 0) return `${block}${eol}`;
    if (endsWithLineTerminator(content)) return `${content}${eol}${block}${eol}`;
    return `${content}${eol}${eol}${block}`;
  }

  const split = frontmatterEnd(content);
  let before = content.slice(0, split);
  const after = content.slice(split);
  const bomOnly = before === BOM;
  // A BOM by itself is not a line; never put a newline between it and the block.
  if (before.length > 0 && !bomOnly && !endsWithLineTerminator(before)) before += eol;

  if (after) return `${before}${block}${eol}${eol}${after}`;
  if (content.length === 0) return `${block}${eol}`;
  if (bomOnly) return `${BOM}${block}`;
  if (endsWithLineTerminator(content)) return `${before}${block}${eol}`;
  return `${before}${block}`;
}

/**
 * Applies a rendered block to note content.
 * @returns {{content: string, changed: boolean, markers: string, parse: object}}
 */
function applyBlock(content, block, insertion = 'after-frontmatter') {
  const eol = detectEol(content);
  const alignedBlock = convertEol(block, eol);
  const parsed = parseMarkers(content);

  if (parsed.state === 'ambiguous' || parsed.state === 'malformed') {
    return { content, changed: false, markers: parsed.state, parse: parsed };
  }

  if (parsed.state === 'complete') {
    const next = `${content.slice(0, parsed.spanStart)}${alignedBlock}${content.slice(parsed.spanEnd)}`;
    return { content: next, changed: next !== content, markers: 'complete', parse: parsed };
  }

  return {
    content: insertBlock(content, alignedBlock, insertion, eol),
    changed: true,
    markers: 'none',
    parse: parsed,
  };
}

/**
 * Re-applies a rendered block to the latest note bytes inside an atomic write.
 *
 * Decorate and backfill share this exact decision shape so a change to the
 * marker contract (re-parse, re-render with the latest line ending, replace or
 * insert, refuse or no-op) lives in one place while each caller keeps its own
 * outcome and Notice semantics.
 *
 * @param {string} current latest note content inside the atomic callback
 * @param {object} options
 * @param {(content: string) => string} options.render renders the block for latest content
 * @param {string} options.insertion insertion point for a markerless note
 * @param {boolean} [options.refuseComplete] refuse a complete block that arrived during the write
 * @returns {{content: string, decision: {kind: string, markers?: string, parse?: object}}}
 */
function reconcileLatestBlock(current, { render, insertion, refuseComplete = false }) {
  const markers = parseMarkers(current);
  if (markers.state === 'ambiguous' || markers.state === 'malformed') {
    return { content: current, decision: { kind: 'refused' } };
  }
  // A create never replaces a block that arrived during the write.
  if (refuseComplete && markers.state === 'complete') {
    return { content: current, decision: { kind: 'refused' } };
  }

  const applied = applyBlock(current, render(current), insertion);
  if (!applied.changed) {
    return { content: current, decision: { kind: 'unchanged' } };
  }
  return {
    content: applied.content,
    decision: {
      kind: 'written',
      markers: applied.markers,
      parse: applied.parse,
    },
  };
}

module.exports = {
  MARKERS,
  MS_PER_HOUR,
  escapeTitle,
  formatHours,
  parseMarkers,
  detectEol,
  APPLICABLE_SECTIONS,
  SECTION_ADD_ONS,
  applicableSections,
  periodTotals,
  hasRenderableActivity,
  renderBlock,
  renderBlockBody,
  insertBlock,
  applyBlock,
  reconcileLatestBlock,
};
