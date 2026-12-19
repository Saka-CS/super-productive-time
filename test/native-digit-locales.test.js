'use strict';

// The shared native-digit locale fixture: a scenario runs once under each
// native-digit locale under test, with the calendar's week convention applied
// after the environment is built, and the shared moment always returns to `en`.

const test = require('node:test');
const assert = require('node:assert/strict');
const moment = require('moment');

const { createEnv, NATIVE_DIGIT_LOCALES, underEachNativeDigitLocale } = require('./helpers.js');

test('the native-digit locales under test are ar, fa and hi', () => {
  assert.deepEqual(NATIVE_DIGIT_LOCALES, ['ar', 'fa', 'hi']);
});

test('a scenario runs under each native-digit locale, after its environment is built', async () => {
  const seen = [];
  await underEachNativeDigitLocale(
    (locale) => ({ locale, ...createEnv() }),
    async (fixture, locale) => {
      const year = fixture.env.now().format('YYYY');
      seen.push({ locale, built: fixture.locale, active: moment.locale(), year });
    },
  );
  assert.deepEqual(seen, [
    { locale: 'ar', built: 'ar', active: 'ar', year: '٢٠٢٦' },
    { locale: 'fa', built: 'fa', active: 'fa', year: '۲۰۲۶' },
    { locale: 'hi', built: 'hi', active: 'hi', year: '२०२६' },
  ]);
  assert.equal(moment.locale(), 'en');
});

test('the calendar week convention applies under each locale, Sunday-first by default', async () => {
  const firstDays = [];
  await underEachNativeDigitLocale(
    () => createEnv(),
    async () => {
      firstDays.push(moment.localeData().firstDayOfWeek());
    },
  );
  assert.deepEqual(firstDays, [0, 0, 0]);

  const custom = [];
  await underEachNativeDigitLocale(
    () => createEnv(),
    async () => {
      custom.push([moment.localeData().firstDayOfWeek(), moment.localeData().firstDayOfYear()]);
    },
    { week: { dow: 1, doy: 4 } },
  );
  assert.deepEqual(custom, [
    [1, 4],
    [1, 4],
    [1, 4],
  ]);
});

test('the shared moment returns to en even when a scenario throws', async () => {
  await assert.rejects(
    underEachNativeDigitLocale(
      () => createEnv(),
      async () => {
        throw new Error('boom');
      },
    ),
    /boom/,
  );
  assert.equal(moment.locale(), 'en');
  assert.equal(moment().format('YYYY').length, 4);
  assert.match(moment('2026-12-20').format('YYYY-MM-DD'), /^2026-12-20$/);
});
