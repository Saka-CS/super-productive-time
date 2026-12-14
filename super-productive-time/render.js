'use strict';

// Rendering the hours block and putting it into a note.
//
// The block is the only part of a note this plugin may write. It is delimited
// by markers; on refresh everything outside the markers is preserved byte for
// byte.

const MARKERS = {
  start: '<!-- sp-hours:start -->',
  end: '<!-- sp-hours:end -->',
};

const MS_PER_HOUR = 60 * 60 * 1000;

function escapeTitle(title) {
  return String(title)
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/\|/g, '\\|');
}

function formatHours(ms, decimals) {
  return `${(ms / MS_PER_HOUR).toFixed(decimals)} h`;
}

function decimalsOf(settings) {
  return Number.isInteger(settings.decimals) && settings.decimals >= 0 && settings.decimals <= 2
    ? settings.decimals
    : 2;
}

function markerState(content) {
  const start = content.indexOf(MARKERS.start);
  const end = content.indexOf(MARKERS.end);
  if (start === -1 && end === -1) return { state: 'none' };
  if (start === -1 || end === -1 || end < start) return { state: 'malformed' };
  return { state: 'complete', start, end: end + MARKERS.end.length };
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
    let dayMs = 0;
    for (const [title, value] of Object.entries(projects)) {
      const ms = Number(value);
      if (!Number.isFinite(ms) || ms <= 0) continue;
      projectMs.set(title, (projectMs.get(title) || 0) + ms);
      dayMs += ms;
    }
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
// settings file is edited by hand: a daily note never grows a by-week table.
const APPLICABLE_SECTIONS = {
  daily: ['total', 'daysWorked', 'byProject'],
  weekly: ['total', 'daysWorked', 'byProject'],
  monthly: ['total', 'daysWorked', 'byProject', 'byWeek'],
  quarterly: ['total', 'daysWorked', 'byProject', 'byMonth'],
  yearly: ['total', 'daysWorked', 'byProject', 'byMonth'],
};

/** The sections this period's shape can carry, in block order. */
function applicableSections(periodicity) {
  return (APPLICABLE_SECTIONS[periodicity] || []).slice();
}

function sectionEnabled(periodicity, sections, name) {
  if (!(APPLICABLE_SECTIONS[periodicity] || []).includes(name)) return false;
  const value = sections[name];
  if (name === 'daysWorked' || name === 'byWeek' || name === 'byMonth') {
    return value === true;
  }
  return value !== false;
}

function dayRangeMs(trackedByDay, start, end) {
  let ms = 0;
  const cursor = start.clone();
  while (cursor.isSameOrBefore(end, 'day')) {
    ms += trackedByDay.get(cursor.format('YYYY-MM-DD')) || 0;
    cursor.add(1, 'day');
  }
  return ms;
}

/**
 * Sunday-start (or whatever the calendar's week start is) spans of the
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
    const ms = dayRangeMs(trackedByDay, start, end);
    if (ms > 0 || showZeroRows) {
      rows.push({ label: `${start.format('MMM')} ${start.date()}–${end.date()}`, ms });
    }
    cursor.add(1, 'week');
  }

  return rows;
}

/** Short month names of the period, in order, omitting empty months unless zero rows are on. */
function monthRows(moment, periodDays, trackedByDay, showZeroRows) {
  if (!moment || periodDays.length === 0) return [];
  const byMonth = new Map();
  for (const [day, ms] of trackedByDay) {
    const month = day.slice(0, 7);
    byMonth.set(month, (byMonth.get(month) || 0) + ms);
  }

  const first = moment(periodDays[0], 'YYYY-MM-DD', true);
  const last = moment(periodDays[periodDays.length - 1], 'YYYY-MM-DD', true);
  const cursor = first.clone().startOf('month');
  const rows = [];

  while (cursor.isSameOrBefore(last, 'month')) {
    const ms = byMonth.get(cursor.format('YYYY-MM')) || 0;
    if (ms > 0 || showZeroRows) rows.push({ label: cursor.format('MMM'), ms });
    cursor.add(1, 'month');
  }

  return rows;
}

function rowTable(labelHeading, rows, settings) {
  const header = `| ${labelHeading} | Hours |\n| :--- | ---: |`;
  const body = rows.map(
    (row) => `| ${escapeTitle(row.label)} | ${formatHours(row.ms, decimalsOf(settings))} |`,
  );
  return [header, ...body].join('\n');
}

function projectTable(projects, totalMs, settings) {
  const showShare = settings.showShare !== false;
  const header = showShare
    ? '| Project | Hours | Share |\n| :--- | ---: | ---: |'
    : '| Project | Hours |\n| :--- | ---: |';

  const rows = projects.map((entry) => {
    const cells = [`| ${escapeTitle(entry.title)} | ${formatHours(entry.ms, decimalsOf(settings))} |`];
    if (showShare) {
      const share = totalMs > 0 ? Math.round((entry.ms / totalMs) * 100) : 0;
      cells.push(` ${share}% |`);
    }
    return cells.join('');
  });

  return [header, ...rows].join('\n');
}

/** Renders the block body (between, not including, the markers). */
function renderBody({ periodicity, totals, periodDays, settings, moment }) {
  const periodSettings = ((settings.periods || {})[periodicity] || {});
  const sections = periodSettings.sections || {};
  const level = Math.min(6, Math.max(1, settings.headingLevel || 2));
  const heading = String(settings.heading || '').trim();
  const showZeroRows = settings.showZeroRows === true;

  const chunks = [];
  if (heading) chunks.push(`${'#'.repeat(level)} ${heading}`);

  if (totals.totalMs <= 0) {
    chunks.push('No tracked time.');
    return chunks.join('\n\n');
  }

  if (sectionEnabled(periodicity, sections, 'total')) {
    chunks.push(`**Total: ${formatHours(totals.totalMs, decimalsOf(settings))}**`);
  }
  if (sectionEnabled(periodicity, sections, 'daysWorked')) {
    chunks.push(`**Days worked: ${totals.trackedDays}**`);
  }
  if (sectionEnabled(periodicity, sections, 'byProject') && totals.projects.length > 0) {
    chunks.push(projectTable(totals.projects, totals.totalMs, settings));
  }
  if (sectionEnabled(periodicity, sections, 'byWeek')) {
    const rows = weekRows(moment, periodDays, totals.trackedByDay, showZeroRows);
    if (rows.length > 0) chunks.push(rowTable('Week', rows, settings));
  }
  if (sectionEnabled(periodicity, sections, 'byMonth')) {
    const rows = monthRows(moment, periodDays, totals.trackedByDay, showZeroRows);
    if (rows.length > 0) chunks.push(rowTable('Month', rows, settings));
  }

  return chunks.join('\n\n');
}

/** The canonical marker-delimited block for a recognition + snapshot. */
function renderBlock(recognition, snapshot, settings, context = {}) {
  const totals = periodTotals(
    (snapshot && snapshot.days) || {},
    recognition.days,
  );
  const body = renderBody({
    periodicity: recognition.periodicity,
    totals,
    periodDays: recognition.days,
    settings,
    moment: context.moment,
  });
  return `${MARKERS.start}\n${body}\n${MARKERS.end}`;
}

function frontmatterEnd(content) {
  const match = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(content);
  return match ? match.index + match[0].length : 0;
}

function insertBlock(content, block, insertion = 'after-frontmatter') {
  if (insertion === 'end') {
    // Preserve every original byte: append rather than trimming the tail.
    if (content.length === 0) return `${block}\n`;
    const separator = content.endsWith('\n') ? '\n' : '\n\n';
    return `${content}${separator}${block}\n`;
  }

  const split = frontmatterEnd(content);
  let before = content.slice(0, split);
  const after = content.slice(split);
  if (before.length > 0 && !before.endsWith('\n')) before += '\n';

  if (!after) return `${before}${block}\n`;
  return `${before}${block}\n\n${after}`;
}

/**
 * Applies a rendered block to note content.
 * @returns {{content: string, changed: boolean, markers: string}}
 */
function applyBlock(content, block, insertion = 'after-frontmatter') {
  const state = markerState(content);
  if (state.state === 'malformed') {
    return { content, changed: false, markers: 'malformed' };
  }
  if (state.state === 'complete') {
    const next = `${content.slice(0, state.start)}${block}${content.slice(state.end)}`;
    return { content: next, changed: next !== content, markers: 'complete' };
  }
  return { content: insertBlock(content, block, insertion), changed: true, markers: 'none' };
}

module.exports = {
  MARKERS,
  MS_PER_HOUR,
  escapeTitle,
  formatHours,
  markerState,
  APPLICABLE_SECTIONS,
  applicableSections,
  periodTotals,
  renderBlock,
  insertBlock,
  applyBlock,
};
