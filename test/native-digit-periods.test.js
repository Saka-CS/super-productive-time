'use strict';

// Periodic notes named in native digits (ADR-0006, ADR-0009). Period keys use
// the digits of the display language (`language()`), so under `ar`, `fa` and
// `hi` a weekly note is `٢٠٢٦-W٥١`. The snapshot's day keys are Western digits on
// every device, so every day key period recognition and rendering compute must
// be too. Each scenario renders the same note under `en` first and expects the
// native-digit run to match it.
//
// Driven only through the engine's public operations. Every clock carries an
// explicit offset and the host timezone is pinned to match.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');
const moment = require('moment');

const { createEngine, createDefaultSettings } = require('../src/engine.js');
const {
  createEnv,
  fivePeriodConfig,
  periodicNotePath: notePath,
  underEachNativeDigitLocale,
} = require('./helpers.js');

const HOUR = 3600000;

// The names for Tue 15 December, week 51, December, Q4 and 2026
// (`YYYY-MM-DD`, `gggg-[W]ww`, `YYYY-MM`, `YYYY-[Q]Q`, `YYYY`) in each
// language's own digits.
const NATIVE_KEYS = {
  ar: { daily: '٢٠٢٦-١٢-١٥', weekly: '٢٠٢٦-W٥١', monthly: '٢٠٢٦-١٢', quarterly: '٢٠٢٦-Q٤', yearly: '٢٠٢٦' },
  fa: { daily: '۲۰۲۶-۱۲-۱۵', weekly: '۲۰۲۶-W۵۱', monthly: '۲۰۲۶-۱۲', quarterly: '۲۰۲۶-Q۴', yearly: '۲۰۲۶' },
  hi: { daily: '२०२६-१२-१५', weekly: '२०२६-W५१', monthly: '२०२६-१२', quarterly: '२०२६-Q४', yearly: '२०२६' },
};
const ENGLISH_KEYS = {
  daily: '2026-12-15',
  weekly: '2026-W51',
  monthly: '2026-12',
  quarterly: '2026-Q4',
  yearly: '2026',
};

/** One project's tracked hours on every day from `from` through `to` inclusive. */
function everyDay(from, to, hours, project = 'Draw A Box') {
  const days = {};
  const cursor = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cursor <= end) {
    days[cursor.toISOString().slice(0, 10)] = { [project]: Math.round(hours * HOUR) };
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

/** Only the days on or before `day`, as a snapshot built that day holds. */
function daysThrough(day, days) {
  return Object.fromEntries(Object.entries(days).filter(([key]) => key <= day));
}

function snapshotJson(days) {
  return JSON.stringify({
    generatedAt: '2026-12-14T08:00:00+03:00',
    sourceBackup: '2026-12-14_080000.json',
    days,
  });
}

function allSections(period) {
  const settings = createDefaultSettings();
  Object.assign(settings.periods[period].sections, {
    total: true,
    trackedDays: true,
    average: true,
    change: true,
    projectTable: true,
    weekTable: period === 'monthly',
    monthTable: period === 'quarterly' || period === 'yearly',
  });
  return settings;
}

function fixture(path, { now, days, settings }, { language = 'en', weekStart } = {}) {
  return createEnv({
    now,
    language,
    ...(weekStart === undefined ? {} : { weekStart }),
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings,
    snapshot: snapshotJson(days),
    files: { [path]: '' },
  });
}

/** Renders the English-named note in `en`: the expected block. */
async function englishRun(period, options, { weekStart } = {}) {
  const path = notePath(period, ENGLISH_KEYS[period]);
  const { env, readFile } = fixture(path, options, { weekStart });
  const outcome = await createEngine(env).refreshNote(path);
  assert.equal(outcome.status, 'written', 'the English run renders');
  return readFile(path);
}

/** Refreshes the native-named note under each locale and expects `expected(locale)`. */
async function expectEachNativeRun(period, options, expected, { weekStart } = {}) {
  await underEachNativeDigitLocale(
    (locale) => fixture(notePath(period, NATIVE_KEYS[locale][period]), options, { language: locale, weekStart }),
    async ({ env, readFile }, locale) => {
      const path = notePath(period, NATIVE_KEYS[locale][period]);
      const outcome = await createEngine(env).refreshNote(path);
      assert.equal(outcome.status, 'written', locale);
      assert.equal(outcome.key, NATIVE_KEYS[locale][period], `${locale}: the period key stays in the language's digits`);
      assert.equal(readFile(path), expected(locale), locale);
    },
  );
}

/** A display word in `locale`, as the block labels it. */
const localized = (locale, iso, pattern) => moment(iso).locale(locale).format(pattern);

// W51: Sun 13 to Sat 19 December. W50 one hour a day; W51 1.5 hours of Draw A
// Box a day, except Mon 14 to Wed 16, which are one hour of Read.
const WEEK_DAYS = {
  ...everyDay('2026-12-06', '2026-12-12', 1),
  ...everyDay('2026-12-13', '2026-12-19', 1.5),
  ...everyDay('2026-12-14', '2026-12-16', 1, 'Read'),
};

test('a completed weekly note named in native digits renders the same block as in English', async () => {
  const options = { now: '2026-12-20T09:00:00+03:00', days: WEEK_DAYS, settings: allSections('weekly') };
  const expected = await englishRun('weekly', options);
  assert.match(expected, /Tracked days: 7 \/ 7/);
  assert.match(expected, /vs last week/);

  await underEachNativeDigitLocale(
    (locale) => ({ locale, ...fixture(notePath('weekly', NATIVE_KEYS[locale].weekly), options, { language: locale }) }),
    async ({ env, readFile }, locale) => {
      const path = notePath('weekly', NATIVE_KEYS[locale].weekly);
      const outcome = await createEngine(env).refreshNote(path);
      assert.equal(outcome.status, 'written', locale);
      assert.equal(outcome.key, NATIVE_KEYS[locale].weekly, `${locale}: the period key stays in the language's digits`);
      assert.equal(readFile(path), expected, locale);
    },
  );
});

test('a partial weekly note in native digits counts elapsed days from today and labels the weekday in the language', async () => {
  // Today is Tuesday 15 December: K = 3 of 7.
  const options = {
    now: '2026-12-15T09:00:00+03:00',
    days: daysThrough('2026-12-15', WEEK_DAYS),
    settings: allSections('weekly'),
  };
  const expected = await englishRun('weekly', options);
  assert.match(expected, /Tracked days: 3 \/ 3/);
  assert.match(expected, /\(As of Tuesday\)/);

  await expectEachNativeRun('weekly', options, (locale) =>
    expected.replace('As of Tuesday', `As of ${localized(locale, '2026-12-15', 'dddd')}`),
  );
});

test('a monthly note in native digits renders its week rows and compares with the previous month', async () => {
  // Today is 10 December: K = 10 of 31. November one hour a day, December two.
  const options = {
    now: '2026-12-10T09:00:00+03:00',
    days: { ...everyDay('2026-11-01', '2026-11-30', 1), ...everyDay('2026-12-01', '2026-12-10', 2) },
    settings: allSections('monthly'),
  };
  const expected = await englishRun('monthly', options);
  assert.match(expected, /\*\*vs Nov: \+1\.00 h\/day \(\+100%\) \(10 \/ 31\)\*\*/);
  assert.match(expected, /\| Dec 1–5 \| 10\.00 h \|\n\| Dec 6–12 \| 10\.00 h \|/);

  await expectEachNativeRun('monthly', options, (locale) =>
    expected
      .replace('vs Nov', `vs ${localized(locale, '2026-11-01', 'MMM')}`)
      .replace(/\| Dec /g, `| ${localized(locale, '2026-12-01', 'MMM')} `),
  );
});

test('a daily note named in native digits renders the same block as in English', async () => {
  // Tuesday 15 December: 1.5 hours of Draw A Box and one of Read; Monday only Read.
  const options = {
    now: '2026-12-15T21:00:00+03:00',
    days: {
      '2026-12-14': { Read: HOUR },
      '2026-12-15': { 'Draw A Box': 1.5 * HOUR, Read: HOUR },
    },
    settings: allSections('daily'),
  };
  const expected = await englishRun('daily', options);
  assert.match(expected, /\*\*Total: 2\.50 h\*\*/);
  assert.match(expected, /\| Draw A Box \| 1\.50 h \| 60% \|\n\| Read \| 1\.00 h \| 40% \|/);

  await expectEachNativeRun('daily', options, () => expected);
});

test('a quarterly note in native digits renders its month rows and compares with the previous quarter', async () => {
  // Today is 10 December: K = 71 of 92. Q3 one hour a day, Q4 two.
  const options = {
    now: '2026-12-10T09:00:00+03:00',
    days: { ...everyDay('2026-07-01', '2026-09-30', 1), ...everyDay('2026-10-01', '2026-12-10', 2) },
    settings: allSections('quarterly'),
  };
  const expected = await englishRun('quarterly', options);
  assert.match(expected, /\*\*Total: 142\.00 h\*\* - \*\*Tracked days: 71 \/ 71\*\*/);
  assert.match(expected, /\*\*vs Q3: \+1\.00 h\/day \(\+100%\) \(71 \/ 92\)\*\*/);
  assert.match(expected, /\| Oct \| 62\.00 h \|\n\| Nov \| 60\.00 h \|\n\| Dec \| 20\.00 h \|/);

  await expectEachNativeRun('quarterly', options, (locale) =>
    expected
      .replace('| Oct |', `| ${localized(locale, '2026-10-01', 'MMM')} |`)
      .replace('| Nov |', `| ${localized(locale, '2026-11-01', 'MMM')} |`)
      .replace('| Dec |', `| ${localized(locale, '2026-12-01', 'MMM')} |`),
  );
});

test('a yearly note in native digits renders its month rows', async () => {
  const settings = createDefaultSettings();
  const options = {
    now: '2026-12-20T09:00:00+03:00',
    days: { ...everyDay('2026-11-28', '2026-11-30', 1), ...everyDay('2026-12-01', '2026-12-02', 2) },
    settings,
  };
  const expected = await englishRun('yearly', options);
  assert.match(expected, /\| Nov \| 3\.00 h \|\n\| Dec \| 4\.00 h \|/);

  await expectEachNativeRun('yearly', options, (locale) =>
    expected
      .replace('| Nov |', `| ${localized(locale, '2026-11-01', 'MMM')} |`)
      .replace('| Dec |', `| ${localized(locale, '2026-12-01', 'MMM')} |`),
  );
});

test('with a Monday week start, native-digit weekly notes keep the same week boundaries', async () => {
  // Monday-start W51 of 2026 runs Mon 14 to Sun 20 December; Sun 13 belongs to W50.
  const weekStart = 1;
  const options = {
    now: '2026-12-21T09:00:00+03:00',
    days: { ...everyDay('2026-12-07', '2026-12-13', 1), ...everyDay('2026-12-14', '2026-12-20', 2) },
    settings: allSections('weekly'),
  };
  const expected = await englishRun('weekly', options, { weekStart });
  assert.match(expected, /\*\*Total: 14\.00 h\*\* - \*\*Tracked days: 7 \/ 7\*\*/);
  assert.match(expected, /vs last week: \+1\.00 h\/day \(\+100%\)/);

  await expectEachNativeRun('weekly', options, () => expected, { weekStart });
});

test('refresh-all, refresh-today and decoration on creation refresh notes named in native digits', async () => {
  const options = {
    now: '2026-12-15T09:00:00+03:00',
    days: daysThrough('2026-12-15', WEEK_DAYS),
    settings: allSections('weekly'),
  };

  await underEachNativeDigitLocale(
    (locale) => ({ locale, ...fixture(notePath('weekly', NATIVE_KEYS[locale].weekly), options, { language: locale }) }),
    async ({ env, readFile, locale }) => {
      const path = notePath('weekly', NATIVE_KEYS[locale].weekly);
      const all = await createEngine(env).refreshAll();
      assert.equal(all.written, 1, `${locale}: refresh-all writes the note`);
      assert.match(readFile(path), /Tracked days: 3 \/ 3/, locale);
    },
  );

  await underEachNativeDigitLocale(
    (locale) => ({ locale, ...fixture(notePath('weekly', NATIVE_KEYS[locale].weekly), options, { language: locale }) }),
    async ({ env, readFile, locale }) => {
      const path = notePath('weekly', NATIVE_KEYS[locale].weekly);
      const today = await createEngine(env).refreshToday();
      assert.equal(today.written, 1, `${locale}: refresh-today finds the note by its native-digit name`);
      assert.match(readFile(path), /Tracked days: 3 \/ 3/, locale);
    },
  );

  await underEachNativeDigitLocale(
    (locale) => ({ locale, ...fixture(notePath('weekly', NATIVE_KEYS[locale].weekly), options, { language: locale }) }),
    async ({ env, readFile, locale }) => {
      const path = notePath('weekly', NATIVE_KEYS[locale].weekly);
      const created = await createEngine(env).onNoteCreated(path);
      assert.equal(created.status, 'written', `${locale}: a new note is decorated`);
      assert.match(readFile(path), /Tracked days: 3 \/ 3/, locale);
    },
  );
});
