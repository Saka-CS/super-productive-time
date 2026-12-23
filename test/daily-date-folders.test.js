'use strict';

// Daily notes whose filename format spreads the date over folders (#96), such
// as `YYYY/MM/DD`. As in Obsidian's core Daily notes, the date is read from the
// note's whole path below the Daily folder. The other periods read the title only.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const { createEnv, fivePeriodConfig, underEachNativeDigitLocale } = require('./helpers.js');

const NOW = '2026-12-14T10:00:00+03:00';
const HOUR = 3600000;
const PREFIX = 'Super Productive Time: ';
const NOT_FULL =
  'the Daily filename format does not name a full date (year, month and day). ' +
  'Put the year, month and day in the Daily filename format in Super Productive Time settings';

/** Only Daily set up, in the folder `Daily`, unless `daily` says otherwise. */
function dailyConfig(format, daily = {}) {
  const calendar = fivePeriodConfig();
  for (const config of Object.values(calendar)) config.enabled = false;
  calendar.daily = { enabled: true, folder: 'Daily', format, ...daily };
  return calendar;
}

function snapshotOf(days) {
  return JSON.stringify({ generatedAt: NOW, sourceBackup: 'backup.json', days });
}

function setup(format, { daily, ...options } = {}) {
  const fixture = createEnv({ now: NOW, calendar: dailyConfig(format, daily), ...options });
  return { ...fixture, engine: createEngine(fixture.env) };
}

/** The day `note` (below the Daily folder) is read as, or null. */
function dayOf(format, note, options) {
  const result = setup(format, options).engine.recognizeNote(`Daily/${note}.md`);
  if (!result.recognized) return null;
  assert.equal(result.period, 'daily');
  assert.deepEqual(result.days, [result.startDate]);
  return result.startDate;
}

async function refreshNotice(format, path, options = {}) {
  const { engine, writes } = setup(format, { files: { [path]: 'Text.\n' }, ...options });
  const outcome = await engine.refreshNote(path);
  assert.deepEqual(writes, []);
  return outcome.notice;
}

test('a daily note is read from its date folders, or from a title that is a full date', () => {
  const cases = [
    ['2025/03-04', 'YYYY/MM-DD', '2025-03-04'],
    ['03-04', 'YYYY/MM-DD', null],
    ['2025-03-04', 'YYYY/MM/YYYY-MM-DD', '2025-03-04'],
    ['2024/01/2025-03-04', 'YYYY/MM/YYYY-MM-DD', '2025-03-04'],
    ['Archive/2025-03-04', 'YYYY-MM-DD', '2025-03-04'],
    ['2025/03/04', 'YYYY/MM/DD', '2025-03-04'],
    ['Archive/2025/03/04', 'YYYY/MM/DD', null],
    ['2025/03-04', 'YYYY//MM-DD', '2025-03-04'],
    ['2025/03-04', '/YYYY/MM-DD', '2025-03-04'],
    ['2025/03-March/04', 'YYYY/MM-MMMM/DD', '2025-03-04'],
    ['2025/03-march/04', 'YYYY/MM-MMMM/DD', null],
    ['2025/3/4', 'YYYY/MM/DD', null],
    ['2025/02/30', 'YYYY/MM/DD', null],
    ['03/04/2025', 'L', '2025-03-04'],
    ['Journal/2025-03-04', '[Journal/]YYYY-MM-DD', '2025-03-04'],
    ['2025/03/04', 'YYYY/MM/DD/', '2025-03-04'],
  ];
  for (const [note, format, day] of cases) {
    assert.equal(dayOf(format, note), day, `${note} with ${format}`);
  }
});

test("date folders are read in the display language's digits", async () => {
  await underEachNativeDigitLocale(
    (language) => setup('YYYY/MM/DD', { language, files: {}, snapshot: snapshotOf({ '2025-03-04': { Old: HOUR } }) }),
    async ({ engine, writtenPaths }, language) => {
      const result = await engine.executeBackfill(['daily']);
      assert.equal(result.created, 1, language);
      const recognition = engine.recognizeNote(writtenPaths()[0]);
      assert.equal(recognition.startDate, '2025-03-04', language);
    },
  );
});

test('the other periods still read the title only', () => {
  const calendar = dailyConfig('YYYY/MM/DD');
  calendar.monthly = { enabled: true, folder: 'Monthly', format: 'YYYY/YYYY-MM' };
  const engine = createEngine(createEnv({ now: NOW, calendar }).env);

  const result = engine.recognizeNote('Monthly/2024/2025-03.md');

  assert.equal(result.period, 'monthly');
  assert.equal(result.key, '2025-03');
  assert.equal(result.startDate, '2025-03-01');
});

test('backfill and refresh keep the same day of two years apart (#94)', async () => {
  const { engine, readFile } = setup('YYYY/MM-DD', {
    snapshot: snapshotOf({ '2025-03-04': { OLD: HOUR }, '2026-03-04': { NEW: 2 * HOUR } }),
  });
  const holds = (path, project, hours) => {
    const content = readFile(path);
    assert.match(content, new RegExp(`\\| ${project} \\| ${hours} h \\|`), path);
    assert.doesNotMatch(content, project === 'OLD' ? /NEW/ : /OLD/, path);
  };

  const result = await engine.executeBackfill(['daily']);

  assert.equal(result.created, 2);
  assert.equal(result.failed, 0);
  for (const act of [async () => {}, (path) => engine.refreshNote(path)]) {
    await act('Daily/2025/03-04.md');
    await act('Daily/2026/03-04.md');
    holds('Daily/2025/03-04.md', 'OLD', '1.00');
    holds('Daily/2026/03-04.md', 'NEW', '2.00');
  }
});

test('a Daily format without a full date counts as not set up, everywhere it is shown', async () => {
  for (const format of ['MM-DD', 'DD', 'YYYY/DD', 'YYYY-MM', 'YYYY', 'gggg-[W]ww', '[Daily]', 'YYYY/ww/dddd']) {
    const { engine } = setup(format, { snapshot: snapshotOf({ '2025-03-04': { Old: HOUR } }) });

    const status = engine.periodStatus().find((entry) => entry.period === 'daily');
    assert.equal(status.usable, false, format);
    assert.equal(status.reasonText, `${NOT_FULL}.`, format);

    assert.deepEqual(
      engine.periodRow('daily'),
      {
        line: 'The Daily filename format does not name a full date (year, month and day).',
        warn: true,
        folderWarn: false,
      },
      format,
    );

    const row = (await engine.planBackfill()).rows.find((entry) => entry.period === 'daily');
    assert.equal(row.usable, false, format);
    assert.equal(row.reasonText, `${NOT_FULL}.`, format);
    assert.equal(row.create, 0, format);
  }
});

test('a Daily format that names a full date is set up, however it is written', () => {
  const formats = [
    'YYYY-MM-DD',
    'DD.MM.YY',
    'YYYYMMDD',
    'D MMMM YYYY',
    'dddd, MMMM Do YYYY',
    'YYYY/MM-MMMM/YYYY-MM-DD-dddd',
    'YYYY/DDDD',
    'gggg/[W]ww/YYYY-MM-DD',
    'YYYY/MM/DD',
    'gggg/ww/dddd',
    'L',
  ];
  for (const format of formats) {
    assert.equal(setup(format).engine.periodStatus()[0].usable, true, format);
  }
});

test('backfill reads back every note it names, whatever slashes the format writes', async () => {
  const cases = [
    ['L', 'Daily/03/04/2025.md'],
    ['[Journal/]YYYY-MM-DD', 'Daily/Journal/2025-03-04.md'],
    ['YYYY/MM/DD/', 'Daily/2025/03/04.md'],
  ];
  for (const [format, path] of cases) {
    const { engine, writtenPaths } = setup(format, {
      snapshot: snapshotOf({ '2025-03-04': { Old: HOUR } }),
    });
    const result = await engine.executeBackfill(['daily']);
    assert.equal(result.failed, 0, format);
    assert.deepEqual(writtenPaths(), [path], format);
  }
});

test('notices name a note by its path when its title is not a full date', async () => {
  const daySnapshot = snapshotOf({ '2025-03-04': { Old: HOUR } });
  const refreshed = async (format, path, snapshot) => {
    const { engine } = setup(format, { files: { [path]: 'Text.\n' }, snapshot });
    return (await engine.refreshNote(path)).notice;
  };

  assert.match(
    await refreshed('YYYY/MM/DD', 'Daily/2025/03/04.md', daySnapshot),
    /refreshed hours block in 2025\/03\/04 \(/,
  );
  assert.match(
    await refreshed('YYYY/MM/DD', 'Daily/2025/03/04.md', snapshotOf({})),
    /: 2025\/03\/04 has no tracked hours/,
  );
  assert.match(
    await refreshed('YYYY/MM/YYYY-MM-DD', 'Daily/2025/03/2025-03-04.md', daySnapshot),
    /refreshed hours block in 2025-03-04 \(/,
  );
});

test('a bulk refresh names the notes it could not refresh the same way', async () => {
  const cases = [
    ['YYYY/MM/DD', '2025/03/04', '2025/03/04'],
    ['YYYY/MM/YYYY-MM-DD', '2025/03/2025-03-04', '2025-03-04'],
  ];
  for (const [format, note, name] of cases) {
    const { engine } = setup(format, {
      files: { [`Daily/${note}.md`]: '<!-- sp-hours:start -->\n' },
      snapshot: snapshotOf({ '2025-03-04': { Old: HOUR } }),
    });
    const outcome = await engine.refreshAll();
    assert.match(outcome.notice, new RegExp(`1 note could not be refreshed: ${name}\\. Refresh`));
  }
});

test('the note preview keeps the filename as its title', async () => {
  const settings = createDefaultSettings();
  Object.assign(settings.periods.daily, { folder: 'Daily', format: 'YYYY/MM/DD' });
  const engine = createEngine(createEnv({ now: NOW, settings }).env);

  const preview = await engine.notePreview('daily', 'example');

  assert.equal(preview.title, '18');
  assert.equal(preview.path, 'Daily/2025/06/18.md');
});

test('a note outside the Daily folder is told so only when its path reads as a whole date', async () => {
  const outside = /this Daily note isn't inside the Daily folder/;
  const generic = /it isn't inside a configured periodic-notes folder/;

  assert.match(await refreshNotice('YYYY/MM/DD', 'Journal/2025/03/04.md'), outside);
  assert.match(await refreshNotice('YYYY/MM/DD', 'Recipes/04.md'), generic);
  assert.match(await refreshNotice('YYYY/MM/DD', '04.md'), generic);
  assert.match(await refreshNotice('YYYY/MM/YYYY-MM-DD', 'Journal/2025-03-04.md'), outside);
});

test('a note gets the reason Daily is not usable only when its path reads as a whole date', async () => {
  const off = { daily: { enabled: false } };
  const switchedOff = /Daily is switched off/;
  const generic = /no periodic notes are set up/;

  assert.match(await refreshNotice('YYYY/MM/DD', 'Journal/2025/03/04.md', off), switchedOff);
  assert.match(await refreshNotice('YYYY/MM/DD', 'Recipes/04.md', off), generic);
  assert.match(await refreshNotice('L', 'Journal/03/04/2025.md', off), generic, 'a yearly title too');
  assert.match(await refreshNotice('YYYY/MM/YYYY-MM-DD', 'Journal/2025-03-04.md', off), switchedOff);
  assert.equal(
    await refreshNotice('MM-DD', 'Daily/03-04.md'),
    `${PREFIX}${NOT_FULL}; nothing was written.`,
  );
});

test('a mismatch blames the path when the date is spread over folders, and the title otherwise', async () => {
  assert.equal(
    await refreshNotice('YYYY/MM-DD', 'Daily/03-04.md'),
    `${PREFIX}this note's path doesn't match the Daily filename format (YYYY/MM-DD). ` +
      'Move or rename the note to match that format or change the format in Super Productive ' +
      'Time settings; nothing was written.',
  );
  assert.equal(
    await refreshNotice('YYYY/MM/YYYY-MM-DD', 'Daily/meeting.md'),
    `${PREFIX}this note's title doesn't match the Daily filename format (YYYY/MM/YYYY-MM-DD). ` +
      'Rename the note to match that format or change the format in Super Productive ' +
      'Time settings; nothing was written.',
  );
});
