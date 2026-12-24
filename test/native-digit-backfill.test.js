'use strict';

// Backfill under a display language with its own digits (ADR-0006, ADR-0009).
// Period keys use the digits of `language()`, so under `ar`, `fa` and `hi`
// backfill must create `٢٠٢٦-W٥١.md`, not `2026-W51.md`, while the snapshot's
// day keys stay Western. Each scenario runs once in English and expects every native-digit
// run to plan the same periods and write the same hours.
//
// Driven only through the engine's public operations. Every clock carries an
// explicit offset and the host timezone is pinned to match.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const { createEnv, fivePeriodConfig, periodicNotePath: notePath, underEachNativeDigitLocale } = require('./helpers.js');

const NOW = '2026-12-14T10:00:00+03:00';
const HOUR = 3600000;

// The names for Fri 3 July and Mon 14 December 2026 in each locale.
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

function snapshotJson({ days = {}, activity } = {}) {
  const value = {
    generatedAt: '2026-12-14T09:00:00+03:00',
    sourceBackup: '2026-12-14_085500.json',
    days,
  };
  if (activity !== undefined) value.activity = activity;
  return JSON.stringify(value);
}

function fixture({ snapshot, settings, files = {}, language = 'en' }) {
  return createEnv({
    now: NOW,
    language,
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings,
    snapshot,
    files: { ...files },
  });
}

/** The plan reduced to what decides which notes backfill writes. */
function planShape(plan) {
  return {
    rows: plan.rows.map((row) => ({
      period: row.period,
      usable: row.usable,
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

test('backfill plans and creates the notes named in the display language’s digits', async () => {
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
    englishPlan.rows.map((row) => [row.period, row.notes.map((note) => note.name)]),
  );
  assert.deepEqual(englishKeys, KEYS.en);
  const englishResult = await englishEngine.executeBackfill(
    englishPlan.rows.map((row) => row.period),
  );
  assert.equal(englishResult.created, 9);

  await underEachNativeDigitLocale(
    (language) => fixture({ snapshot, language }),
    async ({ env, readFile, writtenPaths }, locale) => {
      const engine = createEngine(env);
      const plan = await engine.planBackfill();
      assert.deepEqual(planShape(plan), planShape(englishPlan), `${locale}: the same plan`);
      const keys = Object.fromEntries(
        plan.rows.map((row) => [row.period, row.notes.map((note) => note.name)]),
      );
      assert.deepEqual(keys, KEYS[locale], `${locale}: keys are in the language's digits`);

      const result = await engine.executeBackfill(
        plan.rows.map((row) => row.period),
      );
      assert.equal(result.created, 9, locale);
      assert.equal(result.failed, 0, locale);

      const expectedPaths = Object.entries(KEYS[locale]).flatMap(([period, list]) =>
        list.map((key) => notePath(period, key)),
      );
      assert.deepEqual(
        writtenPaths().sort(),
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
  for (const period of Object.values(settings.periods)) period.sections.tasksDone = false;
  settings.periods.weekly.sections.focusSessions = true;
  settings.periods.monthly.sections.tasksDone = true;

  const englishEngine = createEngine(fixture({ snapshot, settings }).env);
  const englishPlan = await englishEngine.planBackfill();
  const { snapshot: englishStatus } = await englishEngine.setupHealth();
  assert.deepEqual(
    englishPlan.rows.map((row) => [row.period, row.notes.map((note) => note.name)]),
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
    (language) => fixture({ snapshot, settings, language }),
    async ({ env }, locale) => {
      const engine = createEngine(env);
      const plan = await engine.planBackfill();
      assert.deepEqual(planShape(plan), planShape(englishPlan), `${locale}: the same gate`);
      assert.deepEqual(
        plan.rows.map((row) => [row.period, row.notes.map((note) => note.name)]),
        [
          ['daily', [KEYS[locale].daily[1]]],
          ['weekly', KEYS[locale].weekly],
          ['monthly', [KEYS[locale].monthly[1]]],
          ['quarterly', [KEYS[locale].quarterly[1]]],
          ['yearly', KEYS[locale].yearly],
        ],
        locale,
      );
      const { snapshot: status } = await engine.setupHealth();
      assert.equal(status.trackedDays, englishStatus.trackedDays, locale);
      assert.equal(status.activityDays, englishStatus.activityDays, locale);
    },
  );
});
