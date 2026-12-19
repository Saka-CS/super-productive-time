'use strict';

// Backfill under a calendar locale with its own digits (ADR-0006). Calendar
// Plus names periodic notes and resolves template date tokens with the shared
// moment in the active locale, so under `ar`, `fa` and `hi` backfill must
// create `٢٠٢٦-W٥١.md`, not `2026-W51.md`, while the snapshot's day keys stay
// Western. Each scenario runs once in English and expects every native-digit
// run to plan the same periods and write the same hours.
//
// Driven only through the engine's public operations. Every clock carries an
// explicit offset and the host timezone is pinned to match.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');
const moment = require('moment');

const { createEngine, SNAPSHOT_PATH, createDefaultSettings } = require('../src/engine.js');
const { createEnv, fivePeriodConfig, underEachNativeDigitLocale } = require('./helpers.js');

const ROOT = '99 - Meta/01 - Periodic Notes';
const NOW = '2026-12-14T10:00:00+03:00';
const HOUR = 3600000;

// Calendar Plus's names for Fri 3 July and Mon 14 December 2026 in each locale.
const KEYS = {
  en: {
    daily: ['2026-07-03', '2026-12-14'],
    weekly: ['2026-W27', '2026-W51'],
    monthly: ['2026-07', '2026-12'],
    quarterly: ['2026-Q3', '2026-Q4'],
    yearly: ['2026'],
  },
  ar: {
    daily: ['٢٠٢٦-٠٧-٠٣', '٢٠٢٦-١٢-١٤'],
    weekly: ['٢٠٢٦-W٢٧', '٢٠٢٦-W٥١'],
    monthly: ['٢٠٢٦-٠٧', '٢٠٢٦-١٢'],
    quarterly: ['٢٠٢٦-Q٣', '٢٠٢٦-Q٤'],
    yearly: ['٢٠٢٦'],
  },
  fa: {
    daily: ['۲۰۲۶-۰۷-۰۳', '۲۰۲۶-۱۲-۱۴'],
    weekly: ['۲۰۲۶-W۲۷', '۲۰۲۶-W۵۱'],
    monthly: ['۲۰۲۶-۰۷', '۲۰۲۶-۱۲'],
    quarterly: ['۲۰۲۶-Q۳', '۲۰۲۶-Q۴'],
    yearly: ['۲۰۲۶'],
  },
  hi: {
    daily: ['२०२६-०७-०३', '२०२६-१२-१४'],
    weekly: ['२०२६-W२७', '२०२६-W५१'],
    monthly: ['२०२६-०७', '२०२६-१२'],
    quarterly: ['२०२६-Q३', '२०२६-Q४'],
    yearly: ['२०२६'],
  },
};

const FOLDERS = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};
const notePath = (period, key) => `${ROOT}/${FOLDERS[period]}/${key}.md`;

function snapshotJson({ days = {}, activity } = {}) {
  const value = {
    generatedAt: '2026-12-14T09:00:00+03:00',
    sourceBackup: '2026-12-14_085500.json',
    days,
  };
  if (activity !== undefined) value.activity = activity;
  return JSON.stringify(value);
}

function fixture({ snapshot, settings, files = {} }) {
  return createEnv({
    now: NOW,
    cp: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings,
    files: { [SNAPSHOT_PATH]: snapshot, ...files },
  });
}

/** The plan reduced to what decides which notes backfill writes. */
function planShape(plan) {
  return {
    rows: plan.rows.map((row) => ({
      period: row.period,
      configured: row.configured,
      create: row.create,
      modify: row.modify,
      skip: row.skip,
    })),
    totals: plan.totals,
    trackedDays: plan.trackedDays,
    notice: plan.notice,
  };
}

/** The written blocks' hours lines, which carry no locale-specific words. */
function totalsLine(content) {
  const match = /\*\*Total: [^*]+\*\*/.exec(content || '');
  return match ? match[0] : null;
}

test('backfill plans and creates the notes Calendar Plus names in native digits', async () => {
  const snapshot = snapshotJson({
    days: {
      '2026-07-03': { 'Draw A Box': HOUR },
      '2026-12-14': { 'Draw A Box': 2 * HOUR },
    },
  });

  const english = fixture({ snapshot });
  const englishEngine = createEngine(english.env);
  const englishPlan = await englishEngine.planBackfill();
  const englishKeys = Object.fromEntries(
    englishPlan.rows.map((row) => [row.period, row.notes.map((note) => note.key)]),
  );
  assert.deepEqual(englishKeys, KEYS.en);
  const englishResult = await englishEngine.executeBackfill(
    englishPlan.rows.map((row) => ({ period: row.period, createMode: 'block-only' })),
  );
  assert.equal(englishResult.created, 9);

  await underEachNativeDigitLocale(
    () => fixture({ snapshot }),
    async ({ env, readFile, writtenPaths }, locale) => {
      const engine = createEngine(env);
      const plan = await engine.planBackfill();
      assert.deepEqual(planShape(plan), planShape(englishPlan), `${locale}: the same plan`);
      const keys = Object.fromEntries(
        plan.rows.map((row) => [row.period, row.notes.map((note) => note.key)]),
      );
      assert.deepEqual(keys, KEYS[locale], `${locale}: keys are Calendar Plus's names`);

      const result = await engine.executeBackfill(
        plan.rows.map((row) => ({ period: row.period, createMode: 'block-only' })),
      );
      assert.equal(result.created, 9, locale);
      assert.equal(result.failed, 0, locale);

      const expectedPaths = Object.entries(KEYS[locale]).flatMap(([period, list]) =>
        list.map((key) => notePath(period, key)),
      );
      assert.deepEqual(
        writtenPaths().filter((path) => path !== SNAPSHOT_PATH).sort(),
        expectedPaths.sort(),
        `${locale}: exactly the native-digit notes are written`,
      );

      for (const [period, list] of Object.entries(KEYS[locale])) {
        list.forEach((key, index) => {
          const englishNote = english.readFile(notePath(period, KEYS.en[period][index]));
          assert.equal(
            totalsLine(readFile(notePath(period, key))),
            totalsLine(englishNote),
            `${locale}: ${period} ${key} carries the English run's hours`,
          );
        });
      }
    },
  );
});

test('the renderable-activity gate and activity-day reporting match the English run', async () => {
  // A focus-only day in July and a tasks-only day in December, plus one tracked day.
  const snapshot = snapshotJson({
    days: { '2026-12-14': { 'Draw A Box': HOUR } },
    activity: {
      '2026-07-03': { focusSessions: 2, tasksDone: 0 },
      '2026-12-14': { focusSessions: 0, tasksDone: 3 },
      '2026-12-10': { focusSessions: 0, tasksDone: 1 },
    },
  });
  const settings = createDefaultSettings();
  settings.periods.weekly.sections.focusSessions = true;
  settings.periods.monthly.sections.tasksDone = true;

  const englishEngine = createEngine(fixture({ snapshot, settings }).env);
  const englishPlan = await englishEngine.planBackfill();
  const englishStatus = await englishEngine.status();
  assert.deepEqual(
    englishPlan.rows.map((row) => [row.period, row.notes.map((note) => note.key)]),
    [
      ['daily', ['2026-12-14']],
      ['weekly', ['2026-W27', '2026-W51']],
      ['monthly', ['2026-12']],
      ['quarterly', ['2026-Q4']],
      ['yearly', ['2026']],
    ],
  );
  assert.equal(englishStatus.activityDays, 3);

  await underEachNativeDigitLocale(
    () => fixture({ snapshot, settings }),
    async ({ env }, locale) => {
      const engine = createEngine(env);
      const plan = await engine.planBackfill();
      assert.deepEqual(planShape(plan), planShape(englishPlan), `${locale}: the same gate`);
      assert.deepEqual(
        plan.rows.map((row) => [row.period, row.notes.map((note) => note.key)]),
        [
          ['daily', [KEYS[locale].daily[1]]],
          ['weekly', KEYS[locale].weekly],
          ['monthly', [KEYS[locale].monthly[1]]],
          ['quarterly', [KEYS[locale].quarterly[1]]],
          ['yearly', KEYS[locale].yearly],
        ],
        locale,
      );
      const status = await engine.status();
      assert.equal(status.trackedDays, englishStatus.trackedDays, locale);
      assert.equal(status.activityDays, englishStatus.activityDays, locale);
    },
  );
});

// Calendar Plus's renderings of the daily template's tokens for Fri 3 July
// 2026 at 10:00, in each locale's own digits and words.
const DAILY_TOKENS = {
  ar: {
    date: '٢٠٢٦-٠٧-٠٣',
    weekday: 'الجمعة',
    time: '١٠:٠٠',
    yesterday: '٢٠٢٦-٠٧-٠٢',
    tomorrow: '٢٠٢٦-٠٧-٠٤',
    formatted: 'يوليو ٢',
  },
  fa: {
    date: '۲۰۲۶-۰۷-۰۳',
    weekday: 'جمعه',
    time: '۱۰:۰۰',
    yesterday: '۲۰۲۶-۰۷-۰۲',
    tomorrow: '۲۰۲۶-۰۷-۰۴',
    formatted: 'ژوئیه ۲',
  },
  hi: {
    date: '२०२६-०७-०३',
    weekday: 'शुक्रवार',
    time: '१०:००',
    yesterday: '२०२६-०७-०२',
    tomorrow: '२०२६-०७-०४',
    formatted: 'जुल. २',
  },
};

test('daily template date tokens render as Calendar Plus renders them in the locale', async () => {
  const template = `---
created: {{date}}
---
# {{date:dddd}}

Started {{time}}; yesterday {{yesterday}}; tomorrow {{tomorrow}}; minus {{date-1d}}; formatted {{date-1d:MMM D}}.
`;
  const snapshot = snapshotJson({ days: { '2026-07-03': { 'Draw A Box': HOUR } } });

  await underEachNativeDigitLocale(
    () => fixture({ snapshot, files: { 'Templates/Daily Note.md': template } }),
    async ({ env, readFile }, locale) => {
      const result = await createEngine(env).executeBackfill([
        { period: 'daily', createMode: 'template' },
      ]);
      assert.equal(result.created, 1, locale);

      const t = DAILY_TOKENS[locale];
      const content = readFile(notePath('daily', t.date));
      assert.ok(content, `${locale}: the note is named ${t.date}`);
      assert.ok(content.startsWith(`---\ncreated: ${t.date}\n---\n`), locale);
      assert.ok(
        content.endsWith(
          `# ${t.weekday}\n\nStarted ${t.time}; yesterday ${t.yesterday}; tomorrow ${t.tomorrow}; ` +
            `minus ${t.yesterday}; formatted ${t.formatted}.\n`,
        ),
        locale,
      );
      assert.match(content, /\*\*Total: 1\.00 h\*\*/, locale);
    },
  );
});

// Calendar Plus's renderings of the weekly template's tokens for W51 of 2026
// (Sunday-start: Sun 13 to Sat 19 December) and the week after.
const WEEKLY_TOKENS = {
  ar: { date: '٢٠٢٦-W٥١', monday: '٢٠٢٦-١٢-١٤', sunday: '٢٠٢٦-١٢-١٣', next: '٢٠٢٦-W٥٢' },
  fa: { date: '۲۰۲۶-W۵۱', monday: '۲۰۲۶-۱۲-۱۴', sunday: '۲۰۲۶-۱۲-۱۳', next: '۲۰۲۶-W۵۲' },
  hi: { date: '२०२६-W५१', monday: '२०२६-१२-१४', sunday: '२०२६-१२-१३', next: '२०२६-W५२' },
};

test('weekly template weekday tokens render in the calendar week and the locale', async () => {
  const template = `# {{date}}

Monday {{monday:YYYY-MM-DD}}, Sunday {{sunday:YYYY-MM-DD}}, plus {{date+1w}}, {{sunday:dddd}}.
`;
  const snapshot = snapshotJson({ days: { '2026-12-14': { 'Draw A Box': 2 * HOUR } } });

  await underEachNativeDigitLocale(
    () => fixture({ snapshot, files: { 'Templates/Weekly Note.md': template } }),
    async ({ env, readFile }, locale) => {
      const result = await createEngine(env).executeBackfill([
        { period: 'weekly', createMode: 'template' },
      ]);
      assert.equal(result.created, 1, locale);

      const t = WEEKLY_TOKENS[locale];
      const sundayName = moment('2026-12-13T12:00:00+03:00').format('dddd');
      const content = readFile(notePath('weekly', t.date));
      assert.ok(content, `${locale}: the note is named ${t.date}`);
      assert.ok(
        content.endsWith(
          `# ${t.date}\n\nMonday ${t.monday}, Sunday ${t.sunday}, plus ${t.next}, ${sundayName}.\n`,
        ),
        locale,
      );
      assert.match(content, /\*\*Total: 2\.00 h\*\* - \*\*Tracked days: 1 \/ 2\*\*/, locale);
    },
  );
});
