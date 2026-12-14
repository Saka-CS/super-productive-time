'use strict';

// Reading Super Productivity automatic backups and turning them into per-day,
// per-project tracked hours.
//
// Facts this file relies on (see /tmp/opencode/sp-hours-research/NOTES.md):
// - automatic backups are named `YYYY-MM-DD_HHmmss.json` in local time;
// - task stores are `task`, `archiveYoung.task` and `archiveOld.task`;
// - a parent's time is exactly the sum of its children, so only leaves count;
// - `timeSpentOnDay` values are milliseconds keyed by local calendar day;
// - tasks with no/unknown project belong to Inbox.

const BACKUP_FILENAME = /^\d{4}-\d{2}-\d{2}_\d{6}\.json$/;

const INBOX_TITLE = 'Inbox';

function isBackupFilename(name) {
  return BACKUP_FILENAME.test(name);
}

/** Automatic-backup filenames, newest first (the authored timestamp wins). */
function newestFirst(names) {
  return names
    .filter((name) => typeof name === 'string' && isBackupFilename(name))
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

function parseBackup(raw) {
  const text = String(raw).replace(/^\uFEFF/, '');
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('backup root is not an object');
  }
  return parsed;
}

/**
 * Reads backups newest-first until one parses. A corrupt newest file must not
 * make history disappear when the previous backup is intact.
 *
 * @returns {Promise<{name: string, backup: object}|null>}
 */
async function readNewestReadable(capability) {
  const names = newestFirst(await capability.list());
  for (const name of names) {
    try {
      const backup = parseBackup(await capability.read(name));
      return { name, backup };
    } catch {
      // Try the next newest file.
    }
  }
  return null;
}

function projectTitle(projects, projectId) {
  const project = projectId ? projects[projectId] : null;
  const title = project && project.title;
  return typeof title === 'string' && title.length > 0 ? title : INBOX_TITLE;
}

function taskStores(backup) {
  return [
    backup.archiveOld && backup.archiveOld.task,
    backup.archiveYoung && backup.archiveYoung.task,
    backup.task,
  ];
}

/** Deduplicated tasks; later stores (newer data) win on id conflicts. */
function collectTasks(backup) {
  const byId = new Map();
  for (const store of taskStores(backup)) {
    if (!store || typeof store !== 'object' || !store.entities) continue;
    for (const [id, task] of Object.entries(store.entities)) {
      if (task && typeof task === 'object') byId.set(id, task);
    }
  }
  return [...byId.values()];
}

/**
 * Aggregates a parsed backup into `{ "YYYY-MM-DD": { "<project title>": ms } }`.
 * Only leaves count; only positive values are kept.
 */
function aggregate(backup) {
  const projects =
    backup.project && typeof backup.project === 'object' && backup.project.entities
      ? backup.project.entities
      : {};

  const days = {};
  for (const task of collectTasks(backup)) {
    if (Array.isArray(task.subTaskIds) && task.subTaskIds.length > 0) continue;

    const title = projectTitle(projects, task.projectId);
    const perDay = task.timeSpentOnDay;
    if (!perDay || typeof perDay !== 'object') continue;

    for (const [day, value] of Object.entries(perDay)) {
      const ms = Number(value);
      if (!Number.isFinite(ms) || ms <= 0) continue;
      if (!days[day]) days[day] = {};
      days[day][title] = (days[day][title] || 0) + ms;
    }
  }

  // Deterministic output: chronological days, alphabetical project titles.
  const sorted = {};
  for (const day of Object.keys(days).sort()) {
    sorted[day] = {};
    for (const title of Object.keys(days[day]).sort()) {
      if (days[day][title] > 0) sorted[day][title] = days[day][title];
    }
    if (Object.keys(sorted[day]).length === 0) delete sorted[day];
  }
  return sorted;
}

module.exports = {
  BACKUP_FILENAME,
  INBOX_TITLE,
  isBackupFilename,
  newestFirst,
  readNewestReadable,
  collectTasks,
  aggregate,
};
