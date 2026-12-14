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
    }
  }

  const projects = [...projectMs.entries()]
    .map(([title, ms]) => ({ title, ms }))
    .filter((entry) => entry.ms > 0)
    .sort((a, b) => b.ms - a.ms || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));

  return { totalMs, trackedDays, projects };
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
function renderBody({ periodicity, totals, settings }) {
  const periodSettings = ((settings.periods || {})[periodicity] || {});
  const sections = periodSettings.sections || {};
  const level = Math.min(6, Math.max(1, settings.headingLevel || 2));
  const heading = String(settings.heading || '').trim();

  const chunks = [];
  if (heading) chunks.push(`${'#'.repeat(level)} ${heading}`);

  if (totals.totalMs <= 0) {
    chunks.push('No tracked time.');
    return chunks.join('\n\n');
  }

  if (sections.total !== false) {
    chunks.push(`**Total: ${formatHours(totals.totalMs, decimalsOf(settings))}**`);
  }
  if (sections.daysWorked) {
    chunks.push(`**Days worked: ${totals.trackedDays}**`);
  }
  if (sections.byProject !== false && totals.projects.length > 0) {
    chunks.push(projectTable(totals.projects, totals.totalMs, settings));
  }

  return chunks.join('\n\n');
}

/** The canonical marker-delimited block for a recognition + snapshot. */
function renderBlock(recognition, snapshot, settings) {
  const totals = periodTotals(
    (snapshot && snapshot.days) || {},
    recognition.days,
  );
  const body = renderBody({
    periodicity: recognition.periodicity,
    totals,
    settings,
  });
  return `${MARKERS.start}\n${body}\n${MARKERS.end}`;
}

function frontmatterEnd(content) {
  const match = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(content);
  return match ? match.index + match[0].length : 0;
}

function insertBlock(content, block, insertion = 'after-frontmatter') {
  if (insertion === 'end') {
    const trimmed = content.replace(/\s+$/, '');
    return trimmed.length > 0 ? `${trimmed}\n\n${block}\n` : `${block}\n`;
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
  periodTotals,
  renderBlock,
  insertBlock,
  applyBlock,
};
