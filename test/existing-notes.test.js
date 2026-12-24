'use strict';

// Finding a period's existing notes (#91, #100). Backfill and refresh for today
// use the notes a period already has, whatever they are called and wherever
// they sit in the period's folder. Driven only through the engine's public
// operations.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.ts');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const NOW = '2026-10-02T10:00:00+03:00';
const HOUR = 3600000;
const BLOCK = '<!-- sp-hours:start -->\nOld hours\n<!-- sp-hours:end -->\n';
const UNCLOSED = '<!-- sp-hours:start -->\n';

/** Week 40 of 2026 starts on Monday 28 September and spans two months. */
const WEEK_40 = ['2026-09-29', '2026-10-01', '2026-10-02'];
const FIRST_DAY_NAME = 'Weekly/2026-09-W40.md';
const OTHER_NAME = 'Weekly/2026-10-W40.md';
const MOVED = 'Weekly/Archive/2026-09-W40.md';

/** Each period's format here, in a folder of its own name. */
const FORMATS = {
  daily: 'YYYY-MM-DD',
  weekly: 'gggg-MM-[W]ww',
  monthly: 'YYYY-MM-DD',
  quarterly: 'YYYY/MM/YYYY-[Q]Q',
  yearly: 'YYYY-MM',
};
const FOLDERS = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' };

/** `periods` set up on 2 October 2026, with weeks starting on Monday. */
function setup(periods, { days = WEEK_40, folders = FOLDERS, ...options } = {}) {
  const calendar = fivePeriodConfig();
  for (const period of Object.keys(calendar)) {
    calendar[period] = {
      enabled: periods.includes(period),
      folder: folders[period],
      format: FORMATS[period],
    };
  }
  const snapshot = JSON.stringify({
    generatedAt: NOW,
    sourceBackup: 'backup.json',
    days: Object.fromEntries(days.map((day) => [day, { Writing: HOUR }])),
  });
  const fixture = createEnv({ calendar, weekStart: 1, now: NOW, snapshot, ...options });
  const lists = [];
  const { list } = fixture.env.vault;
  fixture.env.vault.list = (prefix) => {
    lists.push(prefix);
    return list(prefix);
  };
  return { ...fixture, lists, engine: createEngine(fixture.env) };
}

/** A note of each period containing 2 October, none of them at its first-day path. */
const ELSEWHERE = {
  daily: 'Daily/Archive/2026-10-02.md',
  weekly: 'Weekly/2026-10-W40.md',
  monthly: 'Monthly/Old/2026-10-01.md',
  quarterly: 'Quarterly/2026-Q4.md',
  yearly: 'Yearly/Old/2026-01.md',
};

const textIn = (paths) => Object.fromEntries(paths.map((path) => [path, 'Text.\n']));

test('refresh for today finds the notes of all five periods, renamed or moved', async () => {
  const others = ['Daily/2026-10-01.md', 'Weekly/2026-10-W41.md', 'Monthly/2026-09-01.md', 'Weekly/plan.md'];
  const { engine, lists, readFile, writtenPaths } = setup(Object.keys(FORMATS), {
    files: textIn([...Object.values(ELSEWHERE), ...others]),
  });

  const outcome = await engine.refreshToday();

  assert.deepEqual(outcome.results.map((note) => note.path), Object.values(ELSEWHERE));
  assert.equal(outcome.refreshed, 5);
  assert.equal(outcome.failed, 0);
  assert.deepEqual(writtenPaths(), Object.values(ELSEWHERE));
  assert.match(readFile(ELSEWHERE.weekly), /\*\*Total: 3\.00 h\*\*/);
  assert.deepEqual(lists, Object.values(FOLDERS), 'each folder is listed once');
});

test('both refreshes update both notes of one week', async () => {
  for (const operation of ['refreshToday', 'refreshAll']) {
    const { engine, store } = setup(['weekly'], { files: textIn([FIRST_DAY_NAME, OTHER_NAME]) });

    const outcome = await engine[operation]();

    assert.equal(outcome.refreshed, 2, operation);
    assert.deepEqual([...store.keys()], [FIRST_DAY_NAME, OTHER_NAME], operation);
    for (const text of store.values()) {
      assert.match(text, /Text\.\n/, operation);
      assert.match(text, /\*\*Total: 3\.00 h\*\*/, operation);
    }
  }
});

test('refresh for today still creates nothing', async () => {
  const { engine, writes } = setup(Object.keys(FORMATS), { files: textIn(['Daily/2026-10-01.md']) });
  const outcome = await engine.refreshToday();
  assert.equal(outcome.reason, 'nothing-to-refresh');
  assert.deepEqual(writes, []);
});

/**
 * Plans and runs a backfill of `periods`, checks that it writes what the plan
 * promised and that a second backfill only skips, and returns what was
 * planned and which notes were written.
 */
async function backfill(periods, options) {
  const fixture = setup(periods, options);
  const { engine, store, writtenPaths, lists } = fixture;
  const before = new Map(store);

  const { totals, rows } = await engine.planBackfill();
  assert.equal(new Set(lists).size, lists.length, 'each folder is listed once');
  const result = await engine.executeBackfill(periods);
  assert.deepEqual(
    { create: result.created, modify: result.modified, skip: result.skipped, failed: result.failed },
    { ...totals, failed: 0 },
  );
  const written = [...writtenPaths()];
  for (const [path, text] of before) {
    assert.ok(store.has(path), `${path} is kept`);
    if (!written.includes(path)) assert.equal(store.get(path), text);
  }

  const second = await engine.executeBackfill(periods);
  assert.deepEqual([second.created, second.modified, second.failed], [0, 0, 0]);
  assert.equal(second.skipped, totals.create + totals.modify + totals.skip);
  assert.deepEqual(writtenPaths(), written);

  const notes = rows.filter((row) => row.usable).flatMap((row) => row.notes);
  return { ...fixture, totals, written, reasons: notes.map((note) => note.reason) };
}

test('backfill uses the notes of all five periods, renamed or moved', async () => {
  const { totals, written, readFile } = await backfill(Object.keys(FORMATS), {
    days: ['2026-10-02'],
    files: textIn(Object.values(ELSEWHERE)),
  });
  assert.deepEqual(totals, { create: 0, modify: 5, skip: 0 });
  assert.deepEqual(written, Object.values(ELSEWHERE));
  for (const path of written) assert.match(readFile(path), /Text\.\n/);
});

test('backfill creates a note at the first-day path only for a period with none', async () => {
  const { totals, written } = await backfill(['weekly'], {
    days: [...WEEK_40, '2026-10-05'],
    files: textIn([OTHER_NAME]),
  });
  assert.deepEqual(totals, { create: 1, modify: 1, skip: 0 });
  assert.deepEqual(written, [OTHER_NAME, 'Weekly/2026-10-W41.md']);
});

test('backfill skips a week when any of its notes has a complete hours block', async () => {
  for (const [withBlock, without] of [[FIRST_DAY_NAME, OTHER_NAME], [OTHER_NAME, FIRST_DAY_NAME]]) {
    for (const text of ['Text.\n', UNCLOSED]) {
      const { totals, reasons, written } = await backfill(['weekly'], {
        files: { [withBlock]: BLOCK, [without]: text },
      });
      assert.deepEqual(totals, { create: 0, modify: 0, skip: 1 });
      assert.deepEqual(reasons, ['already-has-markers']);
      assert.deepEqual(written, []);
    }
  }
});

test('without a block, backfill takes the first-day path, or else the first by path', async () => {
  const cases = [
    [[MOVED, OTHER_NAME, FIRST_DAY_NAME], FIRST_DAY_NAME],
    [['Weekly/2026-11-W40.md', OTHER_NAME, MOVED], OTHER_NAME],
    [[MOVED, 'Weekly/A/2026-11-W40.md'], 'Weekly/A/2026-11-W40.md'],
  ];
  for (const [notes, chosen] of cases) {
    const { totals, written } = await backfill(['weekly'], { files: textIn(notes) });
    assert.deepEqual(totals, { create: 0, modify: 1, skip: 0 });
    assert.deepEqual(written, [chosen]);
  }
});

test('a chosen note that is unreadable or has refused markers is skipped, not passed over', async () => {
  const refused = await backfill(['weekly'], {
    files: { [FIRST_DAY_NAME]: UNCLOSED, [OTHER_NAME]: 'Text.\n' },
  });
  assert.deepEqual(refused.totals, { create: 0, modify: 0, skip: 1 });
  assert.deepEqual(refused.written, []);

  const { engine, env, writes } = setup(['weekly'], { files: textIn([OTHER_NAME, MOVED]) });
  const { read } = env.vault;
  env.vault.read = async (path) => {
    if (path === OTHER_NAME) throw new Error('unreadable');
    return read(path);
  };
  const [row] = (await engine.planBackfill()).rows.filter((entry) => entry.usable);
  assert.deepEqual(row.notes.map((note) => [note.path, note.reason]), [[OTHER_NAME, 'unreadable']]);
  assert.equal((await engine.executeBackfill(['weekly'])).skipped, 1);
  assert.deepEqual(writes, []);
});

test('a first-day path taken by another period\'s note is never overwritten', async () => {
  // Daily and Monthly share a folder and a format, so `2026-10-01` is that day's note.
  const path = 'Notes/2026-10-01.md';
  const folders = { ...FOLDERS, daily: 'Notes', monthly: 'Notes' };
  for (const text of ['Text.\n', `Text.\n${BLOCK}`]) {
    const { engine, store, writes } = setup(['daily', 'monthly'], {
      days: ['2026-10-02'],
      folders,
      files: { [path]: text },
    });
    await engine.executeBackfill(['monthly']);
    assert.match(store.get(path), /Text\.\n/);
    if (text.includes(BLOCK)) assert.deepEqual(writes, []);
  }
});

test('the settings tab and the note preview name the note without searching the vault', async () => {
  const { engine, lists } = setup(['weekly'], { files: textIn([OTHER_NAME]) });
  assert.equal(engine.periodRow('weekly').line, `Today's note: ${FIRST_DAY_NAME}`);
  assert.equal((await engine.notePreview('weekly', 'soFar')).path, FIRST_DAY_NAME);
  assert.deepEqual(lists, []);
});
