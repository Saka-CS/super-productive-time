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

const { createEngine } = require('../src/engine.ts');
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
  });

  const problem = (await engine.setupHealth()).problems.find((item) => item.action?.period === 'weekly');
  assert.equal(problem.text, `Weekly notes are on but none is written: the ${CAUSE} ${HERE}`);
  assert.equal(problem.action.id, 'set-format');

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
