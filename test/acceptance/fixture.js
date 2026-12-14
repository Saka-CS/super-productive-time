'use strict';

// The acceptance fixtures: a synthetic Super Productivity backup and a
// realistic vault layout. Everything here is invented for the acceptance run —
// no byte comes from a real vault or from Super Productivity's real data.
//
// The backup mirrors the shape documented in
// /tmp/opencode/sp-hours-research/NOTES.md §1: `task`, `project`,
// `archiveYoung` and `archiveOld`; a parent whose time is exactly the sum of
// its children; a task with no project; Arabic titles; a title with a pipe; and
// a week that spans a year boundary.

const moment = require('moment');
const { CLOCK, HOURS } = require('./expected.js');

const HOUR_MS = 60 * 60 * 1000;

const INBOX_ID = 'INBOX_PROJECT';
const PARENT_ID = 'task-parent';
const CHILD_DRAW_SUNDAY = 'task-child-draw-sunday';
const CHILD_ARABIC_TUESDAY = 'task-child-arabic-tuesday';

const PROJECTS = {
  'p-draw': 'Draw A Box',
  'p-arabic': 'العمل',
  'p-pipe': 'Client | Portal',
  [INBOX_ID]: 'Inbox',
};

const FOLDERS = {
  daily: '99 - Meta/01 - Periodic Notes/Daily',
  weekly: '99 - Meta/01 - Periodic Notes/Weekly',
  monthly: '99 - Meta/01 - Periodic Notes/Monthly',
  quarterly: '99 - Meta/01 - Periodic Notes/Quarterly',
  yearly: '99 - Meta/01 - Periodic Notes/Yearly',
};

const TEMPLATES = {
  daily: 'Templates/Daily Note.md',
  weekly: 'Templates/Weekly Note.md',
};

/** Calendar Plus options for all five periods, as a real vault configures them. */
function calendarPlusOptions() {
  return {
    shouldConfirmBeforeCreate: false,
    weekStart: 'locale',
    localeOverride: 'system-default',
    daily: {
      enabled: true,
      format: 'YYYY-MM-DD',
      folder: FOLDERS.daily,
      template: TEMPLATES.daily,
    },
    weekly: {
      enabled: true,
      format: 'gggg-[W]ww',
      folder: FOLDERS.weekly,
      template: TEMPLATES.weekly,
    },
    monthly: { enabled: true, format: 'YYYY-MM', folder: FOLDERS.monthly, template: '' },
    quarterly: { enabled: true, format: 'YYYY-[Q]Q', folder: FOLDERS.quarterly, template: '' },
    yearly: { enabled: true, format: 'YYYY', folder: FOLDERS.yearly, template: '' },
    secondDaily: { enabled: false, format: 'YYYY-MM-DD', folder: '', template: '' },
  };
}

function msOf(hours) {
  return Math.round(hours * HOUR_MS);
}

function days(spec) {
  const result = {};
  for (const [day, hours] of Object.entries(spec)) result[day] = msOf(hours);
  return result;
}

function taskEntity(id, { title, projectId, days: spec = {}, subTaskIds = [] }) {
  const timeSpentOnDay = days(spec);
  const entity = {
    id,
    subTaskIds,
    timeSpentOnDay,
    timeSpent: Object.values(timeSpentOnDay).reduce((sum, value) => sum + value, 0),
    timeEstimate: 0,
    isDone: false,
    title,
    tagIds: [],
    created: 1_790_000_000_000,
    attachments: [],
  };
  // A task with no project at all: Super Productivity then attributes the time
  // to the inbox. Deliberately omit the key rather than point it at INBOX.
  if (projectId !== null) entity.projectId = projectId;
  return entity;
}

function entityState(entities) {
  const ids = entities.map((entity) => entity.id);
  const byId = {};
  for (const entity of entities) byId[entity.id] = entity;
  return { ids, entities: byId };
}

/** The base backup: six tracked days in December 2026 and one in January 2027. */
function baseBackup() {
  const children = [
    taskEntity(CHILD_DRAW_SUNDAY, {
      title: 'Sketch a box',
      projectId: 'p-draw',
      days: { '2026-12-13': HOURS.drawOnSunday },
    }),
    taskEntity(CHILD_ARABIC_TUESDAY, {
      title: 'مراجعة',
      projectId: 'p-arabic',
      days: { '2026-12-15': HOURS.arabicOnTuesday },
    }),
  ];

  const parent = taskEntity(PARENT_ID, {
    title: 'Quarterly plan',
    projectId: 'p-draw',
    subTaskIds: [CHILD_DRAW_SUNDAY, CHILD_ARABIC_TUESDAY],
    days: {
      '2026-12-13': HOURS.drawOnSunday,
      '2026-12-15': HOURS.arabicOnTuesday,
    },
  });
  // A legacy nested copy of the children, as one real backup still carried.
  // A reader must ignore it or the same hours are counted twice.
  parent.subTasks = children.map((child) => ({ ...child }));

  const active = [
    parent,
    ...children,
    taskEntity('task-draw-monday', {
      title: 'Draw hands',
      projectId: 'p-draw',
      days: { '2026-12-14': HOURS.drawOnMonday },
    }),
    taskEntity('task-inbox-monday', {
      title: 'Email',
      projectId: null,
      days: { '2026-12-14': HOURS.inboxOnMonday },
    }),
    taskEntity('task-pipe-monday', {
      title: 'Portal review',
      projectId: 'p-pipe',
      days: { '2026-12-14': HOURS.pipeOnMonday },
    }),
    taskEntity('task-arabic-sunday', {
      title: 'قراءة',
      projectId: 'p-arabic',
      days: { '2026-12-13': HOURS.arabicOnSunday },
    }),
  ];

  const young = [
    taskEntity('task-archived-twentieth', {
      title: 'Long session',
      projectId: 'p-draw',
      days: { '2026-12-20': HOURS.drawOnTwentieth },
    }),
    taskEntity('task-archived-new-years-eve', {
      title: 'Inbox triage',
      projectId: INBOX_ID,
      days: { '2026-12-31': HOURS.inboxOnNewYearsEve },
    }),
    // Zero hours must be dropped rather than rendered as a row.
    taskEntity('task-archived-zero', {
      title: 'Abandoned',
      projectId: 'p-draw',
      days: { '2026-12-22': 0 },
    }),
  ];

  const old = [
    taskEntity('task-archived-new-year', {
      title: 'New year planning',
      projectId: 'p-draw',
      days: { '2027-01-01': HOURS.drawOnNewYear },
    }),
  ];

  return {
    task: entityState(active),
    project: entityState(
      Object.entries(PROJECTS).map(([id, title]) => ({ id, title, isArchived: false })),
    ),
    globalConfig: { localBackup: { isEnabled: true, maxBackupFiles: 51 } },
    archiveYoung: {
      task: entityState(young),
      timeTracking: {},
      lastTimeTrackingFlush: 1_790_000_000_000,
      lastFlush: 1_790_000_000_000,
    },
    archiveOld: {
      task: entityState(old),
      timeTracking: {},
      lastTimeTrackingFlush: 1_790_000_000_000,
    },
  };
}

/**
 * The backup after one more day of work, installed as a newer file for the
 * bulk-refresh scenario. The day the daily note covers is untouched, so only
 * the periods that contain the new day may change.
 */
function laterBackup() {
  const backup = baseBackup();

  backup.task.entities['task-draw-sixteenth'] = taskEntity('task-draw-sixteenth', {
    title: 'Later session',
    projectId: 'p-draw',
    days: { '2026-12-16': HOURS.drawOnSixteenth },
  });
  backup.task.ids.push('task-draw-sixteenth');

  return backup;
}

/**
 * The backup after a later session on the same day, installed as a newer file
 * for the in-place refresh scenario. Only the daily note's own day changes.
 */
function moreMondayBackup() {
  const backup = baseBackup();

  backup.task.entities['task-arabic-monday'] = taskEntity('task-arabic-monday', {
    title: 'مراجعة ثانية',
    projectId: 'p-arabic',
    days: { '2026-12-14': HOURS.arabicOnMonday },
  });
  backup.task.ids.push('task-arabic-monday');

  return backup;
}

const BACKUP_NAMES = {
  base: '2026-12-14_084455.json',
  moreMonday: '2026-12-14_093000.json',
  later: '2026-12-14_103000.json',
};

const BACKUP_BUILDERS = {
  base: baseBackup,
  moreMonday: moreMondayBackup,
  later: laterBackup,
};

function backupNames() {
  return Object.values(BACKUP_NAMES);
}

/** Serialised the way a backup file on disk appears. */
function backupText(backup) {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

/**
 * An independent mini-reader used to cross-check the fixture (and the expected
 * numbers) against the backup text. It applies the documented rule — leaves
 * only, project titles, positive milliseconds — but shares no code with the
 * plugin.
 */
function leafHoursByDay(backup) {
  const projects = (backup.project && backup.project.entities) || {};
  const byId = new Map();
  const stores = [backup.archiveOld && backup.archiveOld.task, backup.archiveYoung && backup.archiveYoung.task, backup.task];
  for (const store of stores) {
    const entities = store && store.entities;
    if (!entities) continue;
    for (const [id, entity] of Object.entries(entities)) byId.set(id, entity);
  }

  const out = {};
  for (const entity of byId.values()) {
    if (Array.isArray(entity.subTaskIds) && entity.subTaskIds.length > 0) continue;
    const project = entity.projectId ? projects[entity.projectId] : null;
    const title = project && project.title ? project.title : 'Inbox';
    for (const [day, value] of Object.entries(entity.timeSpentOnDay || {})) {
      if (!(Number(value) > 0)) continue;
      out[day] = out[day] || {};
      out[day][title] = (out[day][title] || 0) + Number(value);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Templates and journal text
// ---------------------------------------------------------------------------

function dailyTemplateText() {
  return [
    '---',
    'date: {{date}}',
    'tags:',
    '  - journal',
    '---',
    '',
    '# {{date}}',
    '',
    'Morning pages, written the day before {{date}} was yesterday? Not quite: {{yesterday}}.',
    '',
    '## Notes',
    '',
    '- Wrote this line by hand before the plugin touched the file.',
    '',
  ].join('\n');
}

function weeklyTemplateText() {
  return [
    '---',
    'week: {{title}}',
    '---',
    '',
    '# Week {{title}}',
    '',
    'Runs {{monday:YYYY-MM-DD}} to {{sunday:YYYY-MM-DD}}.',
    '',
    '## Review',
    '',
    '',
  ].join('\n');
}

/** Calendar Plus' token expansion, for simulating the notes it creates. */
function resolveTemplate(text, periodicity, date, format) {
  const parsed = moment(date, 'YYYY-MM-DD', true);
  const now = moment(CLOCK);
  let result = String(text);

  result = result.replace(
    /{{\s*(date|time)\s*(([+-]\d+)([yqmwdhs]))?\s*(:.+?)?}}/gi,
    (match, which, calc, delta, unit, momentFormat) => {
      if (String(which).toLowerCase() === 'time' && !calc && !momentFormat) return match;
      const shifted = parsed.clone().set({
        hour: now.hour(),
        minute: now.minute(),
        second: now.second(),
      });
      if (calc && delta && unit) shifted.add(parseInt(delta, 10), unit);
      if (momentFormat) return shifted.format(momentFormat.substring(1).trim());
      return shifted.format(format);
    },
  );

  result = result.replace(/{{\s*date\s*}}/gi, parsed.format(format));
  result = result.replace(/{{\s*time\s*}}/gi, now.format('HH:mm'));
  result = result.replace(/{{\s*title\s*}}/gi, parsed.format(format));

  if (periodicity === 'daily') {
    result = result.replace(/{{\s*yesterday\s*}}/gi, parsed.clone().subtract(1, 'day').format(format));
    result = result.replace(/{{\s*tomorrow\s*}}/gi, parsed.clone().add(1, 'day').format(format));
  }

  if (periodicity === 'weekly') {
    result = result.replace(
      /{{\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\s*:(.*?)}}/gi,
      (match, dayName, momentFormat) => {
        const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
        const dow = moment.localeData().firstDayOfWeek();
        const order = [...weekdays.slice(dow), ...weekdays.slice(0, dow)];
        return parsed.clone().weekday(order.indexOf(dayName.toLowerCase())).format(momentFormat.trim());
      },
    );
  }

  return result;
}

/** The note content Calendar Plus would create for a period, before decoration. */
function noteContentFor(periodicity, date, format) {
  if (periodicity === 'daily') return resolveTemplate(dailyTemplateText(), 'daily', date, format);
  if (periodicity === 'weekly') return resolveTemplate(weeklyTemplateText(), 'weekly', date, format);
  return '';
}

/** A journal line that must never change. */
const JOURNAL_LINE = 'Wrote this line by hand before the plugin touched the file.';

const UNRELATED_NOTE = 'Scratch/ideas.md';
const UNRELATED_TEXT = '# Ideas\n\nNot a period note; leave it alone.\n';

module.exports = {
  HOUR_MS,
  INBOX_ID,
  PARENT_ID,
  PROJECTS,
  FOLDERS,
  TEMPLATES,
  BACKUP_NAMES,
  BACKUP_BUILDERS,
  JOURNAL_LINE,
  UNRELATED_NOTE,
  UNRELATED_TEXT,
  calendarPlusOptions,
  baseBackup,
  laterBackup,
  moreMondayBackup,
  backupNames,
  backupText,
  leafHoursByDay,
  dailyTemplateText,
  weeklyTemplateText,
  resolveTemplate,
  noteContentFor,
};
