'use strict';

// The shared native-digit language fixture and the language the engine takes
// its digits from (ADR-0006, ADR-0009): a scenario runs once per native-digit
// language with `language()` reporting it, and the shared moment locale is
// never touched.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');
const moment = require('moment');

const { createEngine } = require('../src/engine.ts');
const {
  createEnv,
  weeklyOnlyConfig,
  WEEKLY_FOLDER,
  NATIVE_DIGIT_LOCALES,
  underEachNativeDigitLocale,
} = require('./helpers.js');

test('the native-digit languages under test are ar, fa and hi', () => {
  assert.deepEqual(NATIVE_DIGIT_LOCALES, ['ar', 'fa', 'hi']);
});

test('a scenario runs once per native-digit language, with language() reporting it', async () => {
  const seen = [];
  await underEachNativeDigitLocale(
    (language) => ({ built: language, ...createEnv({ language }) }),
    async (fixture, language) => {
      seen.push({ language, built: fixture.built, reported: fixture.env.language(), shared: moment.locale() });
    },
  );
  assert.deepEqual(seen, [
    { language: 'ar', built: 'ar', reported: 'ar', shared: 'en' },
    { language: 'fa', built: 'fa', reported: 'fa', shared: 'en' },
    { language: 'hi', built: 'hi', reported: 'hi', shared: 'en' },
  ]);
});

/** The weekly status row and the recognition of `key` under `language`. */
function weeklyUnder(language, key) {
  const { env } = createEnv({ calendar: weeklyOnlyConfig(), language });
  return createEngine(env).recognizeNote(`${WEEKLY_FOLDER}/${key}.md`);
}

test('period keys take their digits from language(), day keys stay Western', () => {
  const recognition = weeklyUnder('fa', '۲۰۲۶-W۵۱');
  assert.equal(recognition.recognized, true);
  assert.equal(recognition.startDate, '2026-12-13');
  assert.equal(recognition.endDate, '2026-12-19');
  // The same note named in Western digits is not this language's key.
  assert.equal(weeklyUnder('fa', '2026-W51').recognized, false);
});

test('a regional display language uses its base language’s digits', () => {
  // moment has no `ar-xx` locale: the base language `ar` decides.
  assert.equal(weeklyUnder('ar-XX', '٢٠٢٦-W٥١').recognized, true);
});

test('a display language moment does not know falls back to Western digits', () => {
  assert.equal(weeklyUnder('tlh', '2026-W51').recognized, true);
  // An environment without language() at all behaves the same.
  const { env } = createEnv({ calendar: weeklyOnlyConfig() });
  delete env.language;
  assert.equal(createEngine(env).recognizeNote(`${WEEKLY_FOLDER}/2026-W51.md`).recognized, true);
});
