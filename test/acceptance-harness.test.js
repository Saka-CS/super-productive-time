'use strict';

// Guards for the acceptance harness itself.
//
// The harness installs the plugin into a throwaway vault and drives it with a
// small Obsidian stub. These tests keep the two things a person cannot check by
// eye honest: that the harness can never be pointed at a real vault or Super
// Productivity's data, and that the hand-written expected numbers really do
// match the synthetic backup they claim to describe.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { assertDisposableRoot, disposableRoot, REAL_OBSIDIAN_VAULT } = require('./acceptance/paths.js');
const fixture = require('./acceptance/fixture.js');
const expected = require('./acceptance/expected.js');

const REPO = path.join(__dirname, '..');

test('the path guard refuses every real vault and Super Productivity data directory', () => {
  const forbidden = [
    '/home/saka/Documents/Obsidian',
    '/home/saka/Documents/Obsidian/99 - Meta',
    '/home/saka/.var/app/com.super_productivity.SuperProductivity/config/superProductivity/backups',
    '/home/saka/.config/superProductivity/backups',
    '/home/saka/.local/share/Obsidian',
  ];
  for (const target of forbidden) {
    assert.throws(() => assertDisposableRoot(target), /refus/i, target);
  }
});

test('the path guard accepts only disposable roots under the temp workspace', () => {
  assert.throws(() => assertDisposableRoot('/home/saka/Documents/random-vault'), /disposable|temp/i);
  assert.throws(() => assertDisposableRoot(path.join(REPO, 'test')), /disposable|temp/i);

  const root = disposableRoot();
  try {
    assert.equal(assertDisposableRoot(root), path.resolve(root));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  assert.notEqual(REAL_OBSIDIAN_VAULT, '');
});

test('the synthetic backup has the shape Super Productivity writes', () => {
  const backup = fixture.baseBackup();

  assert.ok(backup.task && Array.isArray(backup.task.ids) && backup.task.entities);
  assert.ok(backup.project.entities.INBOX_PROJECT);
  assert.ok(backup.archiveYoung && backup.archiveYoung.task);
  assert.ok(backup.archiveOld && backup.archiveOld.task);

  const leafHours = fixture.leafHoursByDay(backup);
  assert.equal(Object.keys(leafHours).length, 6, 'six tracked days, one of them in 2027');

  // A parent's recorded time is exactly the sum of its children's; the harness
  // relies on that to prove only leaf tasks are counted.
  const parent = backup.task.entities[fixture.PARENT_ID];
  assert.ok(parent.subTaskIds.length > 1);
  const childrenTotal = parent.subTaskIds.reduce(
    (sum, id) => sum + backup.task.entities[id].timeSpent,
    0,
  );
  assert.equal(parent.timeSpent, childrenTotal);
  assert.ok(parent.timeSpent > 0);

  // The fixture carries the awkward titles the renderer must survive.
  const projectTitles = Object.values(backup.project.entities).map((project) => project.title);
  assert.ok(projectTitles.some((title) => /[\u0600-\u06ff]/.test(title)), 'an Arabic title');
  assert.ok(projectTitles.some((title) => title.includes('|')), 'a title with a pipe');

  // A task with no project at all falls back to Inbox.
  assert.ok(
    Object.values(leafHours).some((day) => Object.keys(day).includes('Inbox')),
    'inbox time from a project-less task',
  );

  // A week that spans the year boundary belongs to its week-year.
  assert.ok(leafHours['2026-12-31'] && leafHours['2027-01-01']);
});

test('a backup filename from the fixture is an automatic Super Productivity backup', () => {
  const names = fixture.backupNames();
  assert.ok(names.length >= 1);
  for (const name of names) {
    assert.match(name, /^\d{4}-\d{2}-\d{2}_\d{6}\.json$/);
  }
});

test('the hand-computed period totals agree with the synthetic backup', () => {
  const days = fixture.leafHoursByDay(fixture.baseBackup());
  const ms = (hours) => Math.round(hours * 3600000);

  const projectSum = (day) =>
    Object.values(days[day]).reduce((sum, value) => sum + value, 0);

  // The daily note's total is one day of the backup.
  assert.equal(projectSum('2026-12-14'), ms(expected.daily.totalHours));

  // The weekly note's total is the days of its week and nothing else.
  const weekTotal = expected.weekly.days.reduce((sum, day) => sum + projectSum(day), 0);
  assert.equal(weekTotal, ms(expected.weekly.totalHours));
  assert.equal(expected.weekly.trackedDays, expected.weekly.days.length);

  // The month catches every tracked day of December 2026, and the quarter too.
  const decemberDays = Object.keys(days).filter((day) => day.startsWith('2026-12-'));
  const decemberTotal = decemberDays.reduce((sum, day) => sum + projectSum(day), 0);
  assert.equal(decemberTotal, ms(expected.monthly.totalHours));
  assert.equal(expected.monthly.totalHours, expected.quarterly.totalHours);
  assert.equal(expected.quarterly.totalHours, expected.yearly.totalHours);

  // The January day is in the next year and must not leak into the 2026 note.
  assert.equal(days['2027-01-01'] !== undefined, true);
  assert.equal(
    decemberTotal + projectSum('2027-01-01'),
    ms(expected.yearly.totalHours) + ms(1),
  );

  // Every per-project row adds up to its period total.
  for (const period of ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']) {
    const share = expected[period];
    const rows = share.projects.reduce((sum, project) => sum + project.hours, 0);
    assert.equal(
      Math.round(rows * 100) / 100,
      share.totalHours,
      `${period} project rows must add up to the period total`,
    );
  }
});

test('the activity backup carries every activity shape the acceptance run needs', () => {
  const backup = fixture.activityBackup();
  const days = fixture.activityByDay(backup);
  const hours = fixture.leafHoursByDay(backup);

  // Focus-only, completion-only and both-activity days.
  const focusOnly = Object.keys(days).filter((day) => days[day].focusSessions > 0 && days[day].tasksDone === 0);
  const doneOnly = Object.keys(days).filter((day) => days[day].focusSessions === 0 && days[day].tasksDone > 0);
  const both = Object.keys(days).filter((day) => days[day].focusSessions > 0 && days[day].tasksDone > 0);
  assert.ok(focusOnly.some((day) => !hours[day]), 'a focus-only day with no tracked hours');
  assert.ok(doneOnly.some((day) => !hours[day]), 'a completion-only day with no tracked hours');
  assert.ok(both.some((day) => hours[day]), 'a both-activity day that also has tracked hours');

  // A won't-do record and a task id present in two stores are both in the backup.
  const records = [
    ...Object.values(backup.task.entities),
    ...Object.values(backup.archiveYoung.task.entities),
    ...Object.values(backup.archiveOld.task.entities),
  ];
  assert.ok(records.some((task) => task.isDone && task.wontDoOn === task.doneOn), "a won't-do record");
  const ids = records.map((task) => task.id);
  assert.ok(ids.length > new Set(ids).size, 'a task id repeated across stores');

  // The independent reader agrees with the hand-computed activity sibling.
  assert.deepEqual(days, expected.activity.snapshotActivity);
  assert.equal(Object.keys(hours).length, expected.activity.trackedDays);
  // Activity days leave out created-only days: created counts alone are never activity.
  const activeDays = Object.keys(days).filter((day) => days[day].focusSessions > 0 || days[day].tasksDone > 0);
  assert.equal(new Set([...Object.keys(hours), ...activeDays]).size, expected.activity.activityDays);
  assert.ok(
    Object.keys(days).some((day) => days[day].tasksCreated > 0 && !activeDays.includes(day) && !hours[day]),
    'a created-only day with no tracked hours',
  );
});

test('the expected markdown is written by hand, not derived from the renderer', () => {
  const source = fs.readFileSync(path.join(__dirname, 'acceptance', 'expected.js'), 'utf8');
  assert.doesNotMatch(source, /require\(['"]\.\.\/\.\.\/super-productive-time/);
  assert.doesNotMatch(source, /renderBlock|formatHours|periodTotals/);
});

test('the acceptance command and its record exist', () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  assert.equal(packageJson.scripts.acceptance, 'node test/acceptance/run.js');
  assert.ok(fs.existsSync(path.join(REPO, 'test', 'acceptance', 'run.js')));
  assert.ok(fs.existsSync(path.join(REPO, 'docs', 'acceptance.md')));
});

test('the README documents every command the adapter registers', () => {
  const main = fs.readFileSync(
    path.join(REPO, 'super-productive-time', 'main.js'),
    'utf8',
  );
  const readme = fs.readFileSync(path.join(REPO, 'README.md'), 'utf8');

  const commands = [...main.matchAll(/addCommand\(\{[\s\S]*?name:\s*'([^']+)'/g)].map(
    (match) => match[1],
  );
  assert.equal(commands.length >= 4, true);
  for (const name of commands) {
    assert.ok(readme.includes(name), `README must document the command "${name}"`);
  }

  const settings = new Set(
    [...main.matchAll(/setName\('([^']+)'\)/g)].map((match) => match[1]),
  );
  for (const label of settings) {
    assert.ok(readme.includes(label), `README must document the setting "${label}"`);
  }

  for (const claim of [
    'Calendar Plus',
    '.obsidian/plugins/super-productive-time/snapshot.json',
    'Installed community plugins',
    'Remotely Save',
    'iCloud',
    'Syncthing',
    'config folder',
    'uninstall',
    '<!-- sp-hours:start -->',
    '<!-- sp-hours:end -->',
    'mobile',
    'Windows',
    'macOS',
    'unverified',
  ]) {
    assert.ok(
      readme.toLowerCase().includes(claim.toLowerCase()),
      `README must mention "${claim}"`,
    );
  }

  // The snapshot is plugin data, never a vault file: every mention of
  // `super-productive-time/snapshot.json` must sit under a plugins folder.
  for (const match of readme.matchAll(/super-productive-time\/snapshot\.json/g)) {
    const before = readme.slice(Math.max(0, match.index - 'plugins/'.length), match.index);
    assert.equal(before, 'plugins/', 'README must not describe the snapshot as a vault path');
  }
  assert.match(readme, /^## Sync/m, 'README must have a sync section');
});
