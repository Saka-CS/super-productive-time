'use strict';

// Filename formats that can name the wrong period (#92).
//
// A Weekly, Monthly, Quarterly or Yearly note is read from its title alone. A
// format whose title does not always read back as its own period would show
// another period's hours, so the period counts as not set up. Driven only
// through the engine's public operations.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const { drawNotesPage } = require('../src/notes-page-view.ts');
const { drawSetupHealth } = require('../src/setup-health-view.ts');
const { El, SettingGroup, setIcon } = require('./acceptance/obsidian-stub.js');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

function setup(period, format, { weekStart = 1, ...options } = {}) {
  const calendar = fivePeriodConfig();
  Object.assign(calendar[period], { enabled: true, folder: 'Notes', format });
  const { env } = createEnv({ calendar, weekStart, now: '2024-12-30T10:00:00+03:00', ...options });
  return createEngine(env);
}

const statusOf = (engine, period) => engine.periodStatus().find((row) => row.period === period);

const REFUSED = {
  weekly: [
    'YYYY-[W]ww', 'YY-[W]ww', 'YYYY-MM-[W]ww', '[W]ww', 'gggg/[W]ww', 'YYYY/[W]ww', 'gggg', 'YYYY-MM',
    'YYYYMD', 'DMYYYY',
    'GGGG-[W]WW', 'YYYY-[W]W', 'gggg-[W]ww-E', 'gggg-[W]WW',
  ],
  monthly: ['MM', 'YYYY/MM', 'gggg-MM', 'YYYY', 'MYYYY'],
  quarterly: ['[Q]Q', 'YYYY/[Q]Q', 'gggg-[Q]Q', 'YYYY', 'MYYYY'],
  yearly: ['gggg', 'GGGG', '[Year]'],
};

const ALLOWED = {
  weekly: [
    'gggg-[W]ww', 'gggg-[W]w', 'gg-[W]ww', 'ww-gggg', 'gggg/gggg-[W]ww', 'YYYY/gggg-[W]ww',
    'gggg-MM-[W]ww', 'YYYY-MM-DD', 'gggg-[WEEK]ww', '[GW]gggg-ww',
  ],
  monthly: ['YYYY-MM', 'YYYY/YYYY-MM', 'MM.YYYY', 'MMMM YYYY'],
  quarterly: ['YYYY-[Q]Q', 'YYYY-Q', 'YYYY/YYYY-[Q]Q'],
  yearly: ['YYYY', 'YY', '[Y]YYYY'],
};

for (const period of Object.keys(REFUSED)) {
  test(`a ${period} format that can name the wrong period is not set up`, () => {
    for (const weekStart of [0, 1, 6]) {
      for (const format of REFUSED[period]) {
        const status = statusOf(setup(period, format, { weekStart }), period);
        assert.equal(status.usable, false, `${format}, week start ${weekStart}`);
        assert.equal(status.reason, 'mismatching-format', format);
      }
    }
  });

  test(`a ${period} format that names its own period is set up, in any language`, () => {
    for (const [weekStart, language] of [[0, 'en'], [1, 'ar'], [6, 'fr']]) {
      for (const format of ALLOWED[period]) {
        const status = statusOf(setup(period, format, { weekStart, language }), period);
        assert.equal(status.usable, true, `${format}, week start ${weekStart}, ${language}`);
      }
    }
  });
}

const CAUSE = 'weekly filename format "YYYY-[W]ww" can produce mismatching dates.';
const HERE = 'Use gggg-[W]ww here and in the tool that creates your weekly notes.';
const PAGE = 'docs/filename-formats.md';
const READ_MORE = `https://github.com/Saka-CS/super-productive-time/blob/master/${PAGE}`;
const ELSEWHERE =
  'Use gggg-[W]ww in Super Productive Time settings and in the tool that creates your weekly notes';

test('the warning names the format and gives the one to use, everywhere it is shown', async () => {
  const path = 'Notes/2024-W01.md';
  const engine = setup('weekly', 'YYYY-[W]ww', {
    files: { [path]: 'Text.\n' },
    snapshot: JSON.stringify({
      generatedAt: '2024-12-30T09:00:00+03:00',
      sourceBackup: 'backup.json',
      days: { '2024-01-02': { Old: 3600000 }, '2024-12-30': { New: 3600000 } },
    }),
  });

  assert.deepEqual(engine.periodRow('weekly'), {
    line: `The ${CAUSE} ${HERE}`,
    warn: true,
    folderWarn: false,
    readMore: READ_MORE,
  });

  const problem = (await engine.setupHealth()).problems.find((item) => item.action?.period === 'weekly');
  assert.equal(problem.text, `Weekly notes are on but none is written: the ${CAUSE} ${HERE}`);
  assert.equal(problem.action.id, 'set-format');
  assert.equal(problem.readMore, READ_MORE);

  assert.equal(statusOf(engine, 'weekly').reasonText, `the ${CAUSE} ${ELSEWHERE}.`);

  const row = (await engine.planBackfill()).rows.find((entry) => entry.period === 'weekly');
  assert.equal(row.usable, false);
  assert.equal(row.reasonText, `the ${CAUSE} ${ELSEWHERE}.`);

  const { notice } = await engine.refreshNote(path);
  assert.equal(notice, `Super Productive Time: the ${CAUSE} ${ELSEWHERE}; nothing was written.`);
});

test('every period is told its own default format', () => {
  const lines = { weekly: 'GGGG-[W]WW', monthly: 'YYYY/MM', quarterly: '[Q]Q', yearly: 'gggg' };
  assert.deepEqual(
    Object.entries(lines).map(([period, format]) => setup(period, format).periodRow(period).line),
    [
      `The weekly filename format "GGGG-[W]WW" can produce mismatching dates. ${HERE}`,
      'The monthly filename format "YYYY/MM" can produce mismatching dates. ' +
        'Use YYYY-MM here and in the tool that creates your monthly notes.',
      'The quarterly filename format "[Q]Q" can produce mismatching dates. ' +
        'Use YYYY-[Q]Q here and in the tool that creates your quarterly notes.',
      'The yearly filename format "gggg" can produce mismatching dates. ' +
        'Use YYYY here and in the tool that creates your yearly notes.',
    ],
  );
});

/** The "Read more" links under `el`, as their text and address. */
const linksIn = (el) =>
  el.findAll((child) => child.tagName === 'a').map((link) => [link.text, link.getAttribute('href')]);

test('the period row links to the page only while its format is refused', async () => {
  const settings = createDefaultSettings();
  Object.assign(settings.periods.weekly, { enabled: true, folder: 'Notes', format: 'YYYY-[W]ww' });
  const { env } = createEnv({ settings, weekStart: null, now: '2024-12-30T10:00:00+03:00' });
  const body = new El();
  drawNotesPage(body, {
    SettingGroup,
    engine: createEngine(env),
    settings,
    persist: async (mutate) => mutate(),
    redraw: () => {},
    suggestFolders: () => {},
  });
  const [card] = body.findAll((el) => el.group && el.group.heading === 'Where notes live');
  const row = card.group.listEl.settings.find((setting) => setting.name === 'Weekly notes');
  const format = row.components.find(
    (component) => component.inputEl && component.inputEl.getAttribute('data-spt-format') === 'weekly',
  );

  assert.equal(row.descEl.text, `The ${CAUSE} ${HERE} `);
  assert.deepEqual(linksIn(row.descEl), [['Read more', READ_MORE]]);

  await format.change('gggg/[W]ww');
  assert.deepEqual(linksIn(row.descEl), [['Read more', READ_MORE]], 'typing never adds a second link');

  await format.change('gggg-[W]ww');
  assert.deepEqual(linksIn(row.descEl), []);
});

test('the setup health problem links to the page and keeps its button', async () => {
  const host = new El();
  drawSetupHealth(host, await setup('weekly', 'YYYY-[W]ww').setupHealth(), { run: () => {}, setIcon });

  const problems = host.findAll((el) => el.hasClass('spt-health-problem'));
  const withLink = problems.filter((el) => linksIn(el).length > 0);
  assert.equal(withLink.length, 1);
  assert.deepEqual(linksIn(withLink[0]), [['Read more', READ_MORE]]);
  assert.deepEqual(withLink[0].findAll((el) => el.tagName === 'button').map((el) => el.text), ['Set format']);
});

test('the page exists where the link points and gives the default formats', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', PAGE), 'utf8');
  for (const period of Object.keys(REFUSED)) {
    assert.ok(page.includes(`| \`${createDefaultSettings().periods[period].format}\` |`), period);
  }
});
