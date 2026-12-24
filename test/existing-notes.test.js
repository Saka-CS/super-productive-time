'use strict';

// Finding a period's existing notes (#91, #100). Backfill and refresh for today
// use the notes a period already has, whatever they are called and wherever
// they sit in the period's folder. Driven only through the engine's public
// operations.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.ts');
const { createEnv, fivePeriodConfig, oneHourOn, snapshotOf, underEachNativeDigitLocale } = require('./helpers.js');

const NOW = '2026-10-02T10:00:00+03:00';
const BLOCK = '<!-- sp-hours:start -->\nOld hours\n<!-- sp-hours:end -->\n';
const UNCLOSED = '<!-- sp-hours:start -->\n';

/** Week 40 of 2026 starts on Monday 28 September and spans two months. */
const WEEK_40 = ['2026-09-29', '2026-10-01', '2026-10-02'];
const NOTE_NAME_PATH = 'Weekly/2026-09-W40.md';
const OTHER_NAME_PATH = 'Weekly/2026-10-W40.md';
const MOVED_PATH = 'Weekly/Archive/2026-09-W40.md';

/** Each period's format here, in a folder of its own name. */
const FORMATS = {
  daily: 'YYYY-MM-DD',
  weekly: 'gggg-MM-[W]ww',
  monthly: 'YYYY-MM-DD',
  quarterly: 'YYYY/MM/YYYY-[Q]Q',
  yearly: 'YYYY-MM',
};
const FOLDERS = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' };

/** `periods` set up on 2 October 2026, with weeks starting on Monday, unless `options` say otherwise. */
function setup(periods, { days = WEEK_40, folders = FOLDERS, formats = FORMATS, now = NOW, ...options } = {}) {
  const calendar = fivePeriodConfig();
  for (const period of Object.keys(calendar)) {
    calendar[period] = {
      enabled: periods.includes(period),
      folder: folders[period],
      format: formats[period],
    };
  }
  const snapshot = snapshotOf(oneHourOn(days), now);
  const fixture = createEnv({ calendar, weekStart: 1, now, snapshot, ...options });
  const lists = [];
  const { list } = fixture.env.vault;
  fixture.env.vault.list = (prefix) => {
    lists.push(prefix);
    return list(prefix);
  };
  return { ...fixture, lists, engine: createEngine(fixture.env) };
}

/** Makes listing `folder` fail; every other folder still lists. */
function failToList(env, folder) {
  const { list } = env.vault;
  env.vault.list = async (prefix) => {
    if (prefix === folder) throw new Error('cannot list');
    return list(prefix);
  };
}

/** A note of each period containing 2 October, none of them where its note name puts it. */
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
    const { engine, store } = setup(['weekly'], { files: textIn([NOTE_NAME_PATH, OTHER_NAME_PATH]) });

    const outcome = await engine[operation]();

    assert.equal(outcome.refreshed, 2, operation);
    assert.deepEqual([...store.keys()], [NOTE_NAME_PATH, OTHER_NAME_PATH], operation);
    for (const text of store.values()) {
      assert.match(text, /Text\.\n/, operation);
      assert.match(text, /\*\*Total: 3\.00 h\*\*/, operation);
    }
  }
});

test('when a folder cannot be listed, both refreshes still cover the others and backfill writes nothing', async () => {
  const daily = 'Daily/2026-10-02.md';
  for (const operation of ['refreshToday', 'refreshAll']) {
    const { engine, env, writtenPaths } = setup(['daily', 'weekly', 'monthly'], {
      files: textIn([daily, OTHER_NAME_PATH, ELSEWHERE.monthly]),
    });
    failToList(env, 'Weekly');
    const outcome = await engine[operation]();
    assert.equal(outcome.refreshed, 2, operation);
    assert.deepEqual(writtenPaths(), [daily, ELSEWHERE.monthly], operation);
  }

  const { engine, env, writes } = setup(['daily', 'weekly'], { files: textIn([OTHER_NAME_PATH]) });
  failToList(env, 'Weekly');
  const plan = await engine.planBackfill();
  assert.deepEqual(plan.rows, []);
  assert.match(plan.notice, /the backfill plan could not be prepared/);
  await engine.executeBackfill(['daily', 'weekly']);
  assert.deepEqual(writes, []);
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
  return { ...fixture, rows, totals, written, reasons: notes.map((note) => note.reason) };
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

test('backfill creates a note, under its note name, only for a period with none', async () => {
  const { totals, written } = await backfill(['weekly'], {
    days: [...WEEK_40, '2026-10-05'],
    files: textIn([OTHER_NAME_PATH]),
  });
  assert.deepEqual(totals, { create: 1, modify: 1, skip: 0 });
  assert.deepEqual(written, [OTHER_NAME_PATH, 'Weekly/2026-10-W41.md']);
});

test('backfill skips a week when any of its notes has a complete hours block', async () => {
  for (const [withBlock, without] of [[NOTE_NAME_PATH, OTHER_NAME_PATH], [OTHER_NAME_PATH, NOTE_NAME_PATH]]) {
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

test('without a block, backfill takes the note under its note name, or else the first by path', async () => {
  const cases = [
    [[MOVED_PATH, OTHER_NAME_PATH, NOTE_NAME_PATH], NOTE_NAME_PATH],
    [['Weekly/2026-11-W40.md', OTHER_NAME_PATH, MOVED_PATH], OTHER_NAME_PATH],
    [[MOVED_PATH, 'Weekly/A/2026-11-W40.md'], 'Weekly/A/2026-11-W40.md'],
  ];
  for (const [notes, chosen] of cases) {
    const { totals, written } = await backfill(['weekly'], { files: textIn(notes) });
    assert.deepEqual(totals, { create: 0, modify: 1, skip: 0 });
    assert.deepEqual(written, [chosen]);
  }
});

test('a chosen note that is unreadable or has refused markers is skipped, not passed over', async () => {
  const refused = await backfill(['weekly'], {
    files: { [NOTE_NAME_PATH]: UNCLOSED, [OTHER_NAME_PATH]: 'Text.\n' },
  });
  assert.deepEqual(refused.totals, { create: 0, modify: 0, skip: 1 });
  assert.deepEqual(refused.written, []);

  const { engine, env, writes } = setup(['weekly'], { files: textIn([OTHER_NAME_PATH, MOVED_PATH]) });
  const { read } = env.vault;
  env.vault.read = async (path) => {
    if (path === OTHER_NAME_PATH) throw new Error('unreadable');
    return read(path);
  };
  const [row] = (await engine.planBackfill()).rows.filter((entry) => entry.usable);
  assert.deepEqual(row.notes.map((note) => [note.path, note.reason]), [[OTHER_NAME_PATH, 'unreadable']]);
  assert.equal((await engine.executeBackfill(['weekly'])).skipped, 1);
  assert.deepEqual(writes, []);
});

test('backfill skips a week when one of its notes cannot be read, unless another has a block', async () => {
  const cases = [
    // [the notes, the unreadable one, what the plan says]
    [{ [NOTE_NAME_PATH]: 'Text.\n', [OTHER_NAME_PATH]: BLOCK }, OTHER_NAME_PATH, [OTHER_NAME_PATH, 'unreadable']],
    [{ [NOTE_NAME_PATH]: UNCLOSED, [OTHER_NAME_PATH]: BLOCK }, OTHER_NAME_PATH, [OTHER_NAME_PATH, 'unreadable']],
    [{ [NOTE_NAME_PATH]: 'Text.\n', [OTHER_NAME_PATH]: BLOCK }, NOTE_NAME_PATH, [OTHER_NAME_PATH, 'already-has-markers']],
    [
      { [NOTE_NAME_PATH]: 'Text.\n', [OTHER_NAME_PATH]: 'Text.\n', [MOVED_PATH]: BLOCK },
      OTHER_NAME_PATH,
      [MOVED_PATH, 'already-has-markers'],
    ],
  ];
  for (const [files, unreadable, planned] of cases) {
    const { engine, env, writes } = setup(['weekly'], { files });
    const { read } = env.vault;
    env.vault.read = async (path) => {
      if (path === unreadable) throw new Error('unreadable');
      return read(path);
    };
    const [row] = (await engine.planBackfill()).rows.filter((entry) => entry.usable);
    assert.deepEqual(row.notes.map((note) => [note.path, note.reason]), [planned]);
    assert.equal((await engine.executeBackfill(['weekly'])).skipped, 1);
    assert.deepEqual(writes, []);
  }
});

test("backfill leaves out a period whose note name gives another period's note", async () => {
  // Daily and Monthly share a folder and a format, so `2026-10-01` is that day's note.
  const path = 'Notes/2026-10-01.md';
  const folders = { ...FOLDERS, daily: 'Notes', monthly: 'Notes' };
  for (const files of [{}, { [path]: 'Text.\n' }, { [path]: `Text.\n${BLOCK}` }]) {
    const options = { days: ['2026-10-02'], folders, files };
    const { engine, store, writes } = setup(['daily', 'monthly'], options);
    const plan = await engine.planBackfill();
    assert.deepEqual(plan.rows.filter((row) => row.usable).map((row) => row.period), ['daily']);
    assert.deepEqual(plan.totals, { create: 1, modify: 0, skip: 0 });

    const result = await engine.executeBackfill(['monthly']);
    assert.deepEqual([result.created, result.modified, result.skipped, result.failed], [0, 0, 0, 0]);
    assert.deepEqual(writes, []);
    assert.deepEqual(Object.fromEntries(store), files, 'every note is byte-identical');

    const both = await backfill(['daily', 'monthly'], options);
    assert.deepEqual(both.written, ['Notes/2026-10-02.md']);
  }
});

test('of five periods sharing a folder, each note is planned for the one period that reads it', async () => {
  const folders = Object.fromEntries(Object.keys(FORMATS).map((period) => [period, 'Notes']));
  const formats = {
    daily: 'YYYY-MM-DD',
    weekly: 'gggg-MM-[W]ww',
    monthly: 'YYYY-MM',
    quarterly: 'YYYY-MM',
    yearly: 'YYYY-MM-DD',
  };
  const { rows, written } = await backfill(Object.keys(FORMATS), {
    days: ['2026-01-02', '2026-10-02'],
    folders,
    formats,
  });
  assert.deepEqual(
    rows.map((row) => [row.period, row.notes.map((note) => note.path)]),
    [
      ['daily', ['Notes/2026-01-02.md', 'Notes/2026-10-02.md']],
      ['weekly', ['Notes/2026-12-W01.md', 'Notes/2026-09-W40.md']],
      ['monthly', ['Notes/2026-01.md', 'Notes/2026-10.md']],
    ],
  );
  assert.equal(written.length, 6);
});

test("a period keeps the notes whose names are its own, and a moved note even when its name is not", async () => {
  // The Monthly folder is inside the Daily one, so it reads the days written into it.
  const nested = {
    folders: { ...FOLDERS, daily: 'Notes', monthly: 'Notes/10' },
    formats: { ...FORMATS, daily: 'MM/YYYY-MM-DD' },
    days: ['2026-09-30', '2026-10-02'],
  };
  const { rows } = await backfill(['daily', 'monthly'], nested);
  assert.deepEqual(
    rows.filter((row) => row.usable).map((row) => [row.period, row.notes.map((note) => note.path)]),
    [
      ['daily', ['Notes/09/2026-09-30.md']],
      ['monthly', ['Notes/10/2026-09-01.md', 'Notes/10/2026-10-01.md']],
    ],
  );

  const moved = 'Notes/2026-10-02.md';
  const { totals, written } = await backfill(['daily', 'monthly'], {
    ...nested,
    days: ['2026-10-02'],
    files: textIn([moved]),
  });
  assert.deepEqual(totals, { create: 1, modify: 1, skip: 0 });
  assert.deepEqual(written, [moved, 'Notes/10/2026-10-01.md']);
});

/** Week 40 of 2026 in each language's own digits: its note name, and another name it is read by. */
const NATIVE_WEEK_40 = {
  ar: ['Weekly/٢٠٢٦-٠٩-W٤٠.md', 'Weekly/Archive/٢٠٢٦-١٠-W٤٠.md'],
  fa: ['Weekly/۲۰۲۶-۰۹-W۴۰.md', 'Weekly/Archive/۲۰۲۶-۱۰-W۴۰.md'],
  hi: ['Weekly/२०२६-०९-W४०.md', 'Weekly/Archive/२०२६-१०-W४०.md'],
};

test('in a language with its own digits, backfill and refresh for today use the note a week has', async () => {
  await underEachNativeDigitLocale(
    (language) => ({ language }),
    async ({ language }) => {
      const [noteNamePath, otherPath] = NATIVE_WEEK_40[language];

      const found = await backfill(['weekly'], { language, files: textIn([otherPath]) });
      assert.deepEqual(found.totals, { create: 0, modify: 1, skip: 0 }, language);
      assert.deepEqual(found.written, [otherPath], language);

      const missing = await backfill(['weekly'], { language });
      assert.deepEqual(missing.totals, { create: 1, modify: 0, skip: 0 }, language);
      assert.deepEqual(missing.written, [noteNamePath], language);

      const { engine, writtenPaths } = setup(['weekly'], { language, files: textIn([otherPath, noteNamePath]) });
      assert.equal((await engine.refreshToday()).refreshed, 2, language);
      assert.deepEqual(writtenPaths().sort(), [otherPath, noteNamePath].sort(), language);
    },
  );
});

test('backfill and refresh for today find the notes of the week the week start gives', async () => {
  // Sunday 1 November 2026 ends week 44 when weeks start on Monday, and begins week 45 when on Sunday.
  const cases = [
    [1, 'Weekly/2026-10-W44.md', 'Weekly/2026-11-W44.md'],
    [0, 'Weekly/2026-11-W45.md', 'Weekly/2026-10-W45.md'],
  ];
  const otherNames = cases.map(([, , otherPath]) => otherPath);
  for (const [weekStart, noteNamePath, otherPath] of cases) {
    const options = { weekStart, now: '2026-11-01T10:00:00+03:00', days: ['2026-11-01'] };

    const found = await backfill(['weekly'], { ...options, files: textIn(otherNames) });
    assert.deepEqual(found.totals, { create: 0, modify: 1, skip: 0 });
    assert.deepEqual(found.written, [otherPath]);

    const missing = await backfill(['weekly'], options);
    assert.deepEqual(missing.totals, { create: 1, modify: 0, skip: 0 });
    assert.deepEqual(missing.written, [noteNamePath]);

    const { engine, writtenPaths } = setup(['weekly'], { ...options, files: textIn(otherNames) });
    assert.equal((await engine.refreshToday()).refreshed, 1);
    assert.deepEqual(writtenPaths(), [otherPath]);
  }
});

test('the settings tab and the note preview name the note without searching the vault', async () => {
  const { engine, lists } = setup(['weekly'], { files: textIn([OTHER_NAME_PATH]) });
  assert.equal(engine.periodRow('weekly').line, `Today's note: ${NOTE_NAME_PATH}`);
  assert.equal((await engine.notePreview('weekly', 'soFar')).path, NOTE_NAME_PATH);
  assert.deepEqual(lists, []);
});
