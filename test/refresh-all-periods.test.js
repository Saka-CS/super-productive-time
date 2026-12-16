'use strict';

// Bulk refresh: "all periods for today" and "all periodic notes".
//
// Every test drives only the engine's public operations and asserts what a
// person would see in the vault: which notes changed, which were left byte for
// byte alone, whether anything was created, and what the outcome says.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.js');
const {
  WEEKLY_FOLDER,
  MONTHLY_FOLDER,
  createEnv,
  fivePeriodConfig,
  backup,
  task,
} = require('./helpers.js');

const DAILY_FOLDER = '99 - Meta/01 - Periodic Notes/Daily';
const QUARTERLY_FOLDER = '99 - Meta/01 - Periodic Notes/Quarterly';
const YEARLY_FOLDER = '99 - Meta/01 - Periodic Notes/Yearly';

const DAILY_NOTE = `${DAILY_FOLDER}/2026-12-14.md`;
const YESTERDAY_NOTE = `${DAILY_FOLDER}/2026-12-13.md`;
const WEEKLY_NOTE = `${WEEKLY_FOLDER}/2026-W51.md`;
const MONTHLY_NOTE = `${MONTHLY_FOLDER}/2026-12.md`;
const QUARTERLY_NOTE = `${QUARTERLY_FOLDER}/2026-Q4.md`;
const YEARLY_NOTE = `${YEARLY_FOLDER}/2026.md`;

const SNAPSHOT_PATH = 'super-productive-time/snapshot.json';
const NOW = '2026-12-14T10:00:00+03:00';
const HOUR = 60 * 60 * 1000;

const START = '<!-- sp-hours:start -->';
const END = '<!-- sp-hours:end -->';

// One tracked day per period so every period total is distinct:
// day 1.50 h, week 2.50 h, month 4.50 h, quarter 7.50 h, year 11.50 h.
const TRACKED_DAYS = {
  '2026-01-10': 4 * HOUR,
  '2026-10-05': 3 * HOUR,
  '2026-12-01': 2 * HOUR,
  '2026-12-13': 1 * HOUR,
  '2026-12-14': 1.5 * HOUR,
};

function backupWithDays(days = TRACKED_DAYS) {
  return backup({
    projects: { P1: 'Draw A Box' },
    task: [task('leaf', { projectId: 'P1', timeSpentOnDay: days })],
  });
}

function noteWithStaleBlock(tag) {
  return [
    '---',
    `tags: [${tag}]`,
    '---',
    `# ${tag}`,
    '',
    'Intro stays.',
    '',
    START,
    'stale numbers',
    END,
    '',
    'Outro stays.',
    '',
  ].join('\n');
}

function outsideMarkers(content) {
  const start = content.indexOf(START);
  const end = content.indexOf(END) + END.length;
  return { before: content.slice(0, start), after: content.slice(end) };
}

function emptyPeriod(overrides = {}) {
  return { enabled: false, format: '', folder: '', template: '', ...overrides };
}

test('all periods for today refreshes each existing daily, weekly, monthly, quarterly and yearly note', async () => {
  const paths = {
    daily: DAILY_NOTE,
    weekly: WEEKLY_NOTE,
    monthly: MONTHLY_NOTE,
    quarterly: QUARTERLY_NOTE,
    yearly: YEARLY_NOTE,
  };
  const originals = Object.fromEntries(
    Object.entries(paths).map(([kind, path]) => [path, noteWithStaleBlock(kind)]),
  );
  const { env, readFile, writesTo, writes } = createEnv({
    now: NOW,
    cp: fivePeriodConfig({ withQuarterly: true }),
    backups: { '2026-12-14_095500.json': backupWithDays() },
    files: originals,
  });

  const outcome = await createEngine(env).refreshToday();

  assert.equal(outcome.refreshed, 5);
  assert.equal(outcome.changed, true);
  assert.equal(outcome.snapshot.generatedAt, NOW);
  assert.equal(outcome.snapshot.sourceBackup, '2026-12-14_095500.json');
  assert.equal(outcome.snapshot.ageMs, 0);
  assert.equal(
    outcome.notice,
    'Super Productive Time: refreshed 5 periodic notes for today (snapshot just now).',
  );

  const totals = {
    daily: '1.50 h',
    weekly: '2.50 h',
    monthly: '4.50 h',
    quarterly: '7.50 h',
    yearly: '11.50 h',
  };
  for (const [kind, path] of Object.entries(paths)) {
    const content = readFile(path);
    assert.ok(content.includes(`**Total: ${totals[kind]}**`), `${kind} total`);
    assert.deepEqual(outsideMarkers(content), outsideMarkers(originals[path]), kind);
  }

  const noteWrites = writes.map((write) => write.path).filter((path) => path.endsWith('.md'));
  assert.deepEqual(noteWrites.sort(), Object.values(paths).sort());
  assert.equal(writesTo(SNAPSHOT_PATH).length, 1);
});

test('all periods for today creates nothing for periods that have no note', async () => {
  const { env, readFile, writes } = createEnv({
    now: NOW,
    cp: fivePeriodConfig({ withQuarterly: true }),
    backups: { '2026-12-14_095500.json': backupWithDays() },
    files: { [DAILY_NOTE]: noteWithStaleBlock('daily') },
  });

  const outcome = await createEngine(env).refreshToday();

  assert.equal(outcome.refreshed, 1);
  assert.match(outcome.notice, /refreshed 1 periodic note for today/);
  assert.deepEqual(
    writes.map((write) => write.path).filter((path) => path.endsWith('.md')),
    [DAILY_NOTE],
  );
  for (const path of [WEEKLY_NOTE, MONTHLY_NOTE, QUARTERLY_NOTE, YEARLY_NOTE]) {
    assert.equal(readFile(path), null, path);
  }
});

test('refresh all periodic notes refreshes every recognized note and leaves unrelated and near-miss notes alone', async () => {
  const nearMissWeek = `${WEEKLY_FOLDER}/2026-W99.md`;
  const notAPeriodNote = `${WEEKLY_FOLDER}/notes.md`;
  const unrelated = 'Journal/2026-12-14.md';
  const unrelatedContent = 'Keep this exactly as it is.\n';

  const { env, readFile, store, writes } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: { '2026-12-14_095500.json': backupWithDays() },
    files: {
      [YESTERDAY_NOTE]: noteWithStaleBlock('yesterday'),
      [WEEKLY_NOTE]: noteWithStaleBlock('week'),
      [MONTHLY_NOTE]: noteWithStaleBlock('month'),
      [YEARLY_NOTE]: noteWithStaleBlock('year'),
      [nearMissWeek]: 'Near miss.\n',
      [notAPeriodNote]: 'A meeting note.\n',
      [unrelated]: unrelatedContent,
    },
  });
  const mdBefore = [...store.keys()].filter((path) => path.endsWith('.md')).sort();

  const outcome = await createEngine(env).refreshAll();

  assert.equal(outcome.refreshed, 4);
  assert.equal(outcome.changed, true);
  assert.match(outcome.notice, /refreshed 4 periodic notes/);
  assert.match(outcome.notice, /snapshot just now/);

  assert.ok(readFile(YESTERDAY_NOTE).includes('**Total: 1.00 h**'));
  assert.ok(readFile(WEEKLY_NOTE).includes('**Total: 2.50 h**'));
  assert.ok(readFile(MONTHLY_NOTE).includes('**Total: 4.50 h**'));
  assert.ok(readFile(YEARLY_NOTE).includes('**Total: 11.50 h**'));

  assert.equal(readFile(nearMissWeek), 'Near miss.\n');
  assert.equal(readFile(notAPeriodNote), 'A meeting note.\n');
  assert.equal(readFile(unrelated), unrelatedContent);

  const mdWrites = writes.map((write) => write.path).filter((path) => path.endsWith('.md'));
  assert.deepEqual(
    mdWrites.sort(),
    [YESTERDAY_NOTE, WEEKLY_NOTE, MONTHLY_NOTE, YEARLY_NOTE].sort(),
  );
  assert.deepEqual([...store.keys()].filter((path) => path.endsWith('.md')).sort(), mdBefore);
});

test('refresh all periodic notes keeps text outside the markers byte-identical and is idempotent', async () => {
  const original = [
    '---',
    'tags: journal',
    '---',
    'Intro stays.',
    '',
    START,
    'stale numbers',
    END,
    '',
    'Outro stays.',
    '',
  ].join('\r\n');
  const { env, readFile, writesTo } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    files: {
      [MONTHLY_NOTE]: original,
      [SNAPSHOT_PATH]: JSON.stringify({
        generatedAt: NOW,
        sourceBackup: '2026-12-14_100000.json',
        days: { '2026-12-14': { 'Draw A Box': 2 * HOUR } },
      }),
    },
  });
  const engine = createEngine(env);

  await engine.refreshAll();
  const afterFirst = readFile(MONTHLY_NOTE);
  const second = await engine.refreshAll();

  assert.deepEqual(outsideMarkers(afterFirst), outsideMarkers(original));
  assert.ok(afterFirst.includes('**Total: 2.00 h**'));
  assert.equal(readFile(MONTHLY_NOTE), afterFirst);
  assert.equal(second.status, 'unchanged');
  assert.equal(second.refreshed, 1);
  assert.equal(writesTo(MONTHLY_NOTE).length, 1);
});

test('all periods for today keeps text outside the markers and a second run changes no byte', async () => {
  const original = noteWithStaleBlock('week');
  const { env, readFile, writesTo } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    files: {
      [WEEKLY_NOTE]: original,
      [SNAPSHOT_PATH]: JSON.stringify({
        generatedAt: NOW,
        sourceBackup: '2026-12-14_100000.json',
        days: { '2026-12-14': { 'Draw A Box': 2 * HOUR } },
      }),
    },
  });
  const engine = createEngine(env);

  await engine.refreshToday();
  const afterFirst = readFile(WEEKLY_NOTE);
  const second = await engine.refreshToday();

  assert.deepEqual(outsideMarkers(afterFirst), outsideMarkers(original));
  assert.ok(afterFirst.includes('**Total: 2.00 h**'));
  assert.equal(readFile(WEEKLY_NOTE), afterFirst);
  assert.equal(second.status, 'unchanged');
  assert.equal(writesTo(WEEKLY_NOTE).length, 1);
});

test('a bulk refresh reports the count and the snapshot age from the injected clock', async () => {
  const generatedAt = '2026-12-14T08:00:00+03:00';
  const snapshot = JSON.stringify({
    generatedAt,
    sourceBackup: '2026-12-14_080000.json',
    days: { '2026-12-14': { 'Draw A Box': 2 * HOUR } },
  });
  const { env, writesTo } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: { [WEEKLY_NOTE]: noteWithStaleBlock('week'), [SNAPSHOT_PATH]: snapshot },
  });

  const outcome = await createEngine(env).refreshAll();

  assert.equal(outcome.refreshed, 1);
  assert.deepEqual(outcome.snapshot, {
    generatedAt,
    sourceBackup: '2026-12-14_080000.json',
    ageMs: 2 * HOUR,
  });
  assert.match(outcome.notice, /refreshed 1 periodic note/);
  assert.match(outcome.notice, /snapshot 2 hours old/);
  assert.deepEqual(writesTo(SNAPSHOT_PATH), []);
});

test('with no period configured both bulk refreshes explain why and write nothing', async () => {
  const cp = fivePeriodConfig({ withQuarterly: true });
  for (const entry of Object.values(cp)) entry.enabled = false;
  const { env, writes, readFile } = createEnv({
    now: NOW,
    cp,
    backups: { '2026-12-14_095500.json': backupWithDays() },
    files: { [DAILY_NOTE]: noteWithStaleBlock('daily') },
  });
  const engine = createEngine(env);

  const today = await engine.refreshToday();
  const all = await engine.refreshAll();

  for (const outcome of [today, all]) {
    assert.equal(outcome.status, 'skipped');
    assert.equal(outcome.refreshed, 0);
    assert.equal(outcome.reason, 'no-configured-period');
    assert.equal(
      outcome.notice,
      'Super Productive Time: no periodic notes are ready in Calendar Plus. Enable the periods ' +
        'you use and set their Daily, Weekly, Monthly, Quarterly and Yearly folders in Calendar ' +
        'Plus settings, and check they are on in Super Productive Time settings; nothing was written.',
    );
  }

  assert.deepEqual(writes, []);
  assert.equal(readFile(DAILY_NOTE), noteWithStaleBlock('daily'));
});

test('without Calendar Plus both bulk refreshes explain why and write nothing', async () => {
  const { env, writes } = createEnv({
    now: NOW,
    cp: null,
    backups: { '2026-12-14_095500.json': backupWithDays() },
    files: { [DAILY_NOTE]: noteWithStaleBlock('daily') },
  });
  const engine = createEngine(env);

  for (const outcome of [await engine.refreshToday(), await engine.refreshAll()]) {
    assert.equal(outcome.status, 'skipped');
    assert.equal(outcome.reason, 'calendar-plus-missing');
    assert.equal(
      outcome.notice,
      'Super Productive Time: Calendar Plus is not installed or enabled. Install and enable ' +
        'Calendar Plus, then reload Obsidian; nothing was written.',
    );
  }
  assert.deepEqual(writes, []);
});

test('refreshing a note that is not a periodic note says so clearly and writes nothing', async () => {
  const unrelated = 'Journal/2026-12-14.md';
  const nearMiss = `${WEEKLY_FOLDER}/2026-W99.md`;
  const { env, writes, readFile } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: { '2026-12-14_095500.json': backupWithDays() },
    files: { [unrelated]: 'Journal text.\n', [nearMiss]: 'Near miss.\n' },
  });
  const engine = createEngine(env);

  const outside = await engine.refreshNote(unrelated);
  assert.equal(outside.status, 'skipped');
  assert.equal(outside.reason, 'not-in-period-folder');
  assert.equal(
    outside.notice,
    "Super Productive Time: this note isn't a periodic note: it isn't inside a configured " +
      'Daily folder. Move it into the Daily folder or change the Daily folder in Calendar Plus ' +
      'settings; nothing was written.',
  );

  const title = await engine.refreshNote(nearMiss);
  assert.equal(title.status, 'skipped');
  assert.equal(title.reason, 'title-does-not-match-format');
  assert.equal(
    title.notice,
    "Super Productive Time: this note isn't a periodic note: its title doesn't match the " +
      'Weekly filename format (gggg-[W]ww). Rename the note to match that format or change the ' +
      'format in Calendar Plus settings; nothing was written.',
  );

  assert.deepEqual(writes, []);
  assert.equal(readFile(unrelated), 'Journal text.\n');
  assert.equal(readFile(nearMiss), 'Near miss.\n');
});

test('disabled periods and periods with an empty folder are never decorated', async () => {
  const cp = {
    daily: {
      enabled: true,
      format: 'YYYY-MM-DD',
      folder: 'Periodic/Daily',
      template: '',
    },
    weekly: {
      enabled: false,
      format: 'gggg-[W]ww',
      folder: 'Periodic/Weekly',
      template: '',
    },
    monthly: { enabled: true, format: 'YYYY-MM', folder: '', template: '' },
    quarterly: emptyPeriod({ format: 'YYYY-[Q]Q' }),
    yearly: emptyPeriod({ format: 'YYYY' }),
    secondDaily: emptyPeriod({ format: 'YYYY-MM-DD' }),
  };
  const daily = 'Periodic/Daily/2026-12-14.md';
  const disabledWeekly = 'Periodic/Weekly/2026-W51.md';
  const unconfiguredMonthly = '2026-12.md';
  const { env, readFile, writes } = createEnv({
    now: NOW,
    cp,
    backups: { '2026-12-14_095500.json': backupWithDays() },
    files: {
      [daily]: noteWithStaleBlock('daily'),
      [disabledWeekly]: 'Weekly note that must stay.\n',
      [unconfiguredMonthly]: 'Monthly note that must stay.\n',
    },
  });

  const outcome = await createEngine(env).refreshAll();

  assert.equal(outcome.refreshed, 1);
  assert.match(outcome.notice, /refreshed 1 periodic note/);
  assert.ok(readFile(daily).includes('**Total: 1.50 h**'));
  assert.equal(readFile(disabledWeekly), 'Weekly note that must stay.\n');
  assert.equal(readFile(unconfiguredMonthly), 'Monthly note that must stay.\n');
  assert.deepEqual(
    writes.map((write) => write.path).filter((path) => path.endsWith('.md')),
    [daily],
  );
});

test('one failing note is reported without aborting the rest of the refresh', async () => {
  const failing = DAILY_NOTE;
  const generatedAt = '2026-12-14T08:00:00+03:00';
  const { env, readFile, writesTo } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: null,
    files: {
      [failing]: noteWithStaleBlock('daily'),
      [MONTHLY_NOTE]: noteWithStaleBlock('month'),
      [WEEKLY_NOTE]: noteWithStaleBlock('week'),
      [SNAPSHOT_PATH]: JSON.stringify({
        generatedAt,
        sourceBackup: '2026-12-14_080000.json',
        days: Object.fromEntries(
          Object.entries(TRACKED_DAYS).map(([day, ms]) => [day, { 'Draw A Box': ms }]),
        ),
      }),
    },
  });

  const write = env.vault.write.bind(env.vault);
  env.vault.write = async (path, content) => {
    if (path === failing) throw new Error('disk full');
    return write(path, content);
  };

  const outcome = await createEngine(env).refreshAll();

  assert.equal(outcome.refreshed, 2);
  assert.equal(outcome.failed, 1);
  assert.equal(outcome.status, 'error');
  assert.equal(
    outcome.notice,
    'Super Productive Time: refreshed 2 periodic notes (snapshot 2 hours old); 1 note could ' +
      'not be refreshed: 2026-12-14. Refresh those notes individually for details.',
  );

  assert.equal(readFile(failing), noteWithStaleBlock('daily'));
  assert.ok(readFile(MONTHLY_NOTE).includes('**Total: 4.50 h**'));
  assert.ok(readFile(WEEKLY_NOTE).includes('**Total: 2.50 h**'));
  assert.equal(writesTo(failing).length, 0);
});

test('a bulk refresh reads the newest backup once for the whole operation', async () => {
  const { env } = createEnv({
    now: NOW,
    cp: fivePeriodConfig(),
    backups: { '2026-12-14_095500.json': backupWithDays() },
    files: {
      [YESTERDAY_NOTE]: noteWithStaleBlock('yesterday'),
      [WEEKLY_NOTE]: noteWithStaleBlock('week'),
      [MONTHLY_NOTE]: noteWithStaleBlock('month'),
    },
  });

  const capability = env.backups();
  let reads = 0;
  env.backups = () => ({
    async list() {
      return capability.list();
    },
    async read(name) {
      reads += 1;
      return capability.read(name);
    },
  });

  await createEngine(env).refreshAll();

  assert.equal(reads, 1);
});
