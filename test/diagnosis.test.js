'use strict';

// The shared diagnosis catalog is the one place reason prose lives. These
// tests pin the parts every surface depends on: the cause and hint per reason,
// the period labels, and the guarantee that an unmapped reason never leaks its
// raw code into user-facing text.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  PERIOD_LABELS,
  RETRY_REPORT,
  UNEXPECTED_FAILURE,
  describeReason,
  noPeriodsReady,
  withConsequence,
  recognitionText,
} = require('../src/diagnosis.js');

test('every period and series has the label a message names it by', () => {
  assert.deepEqual(PERIOD_LABELS, {
    daily: 'Daily',
    secondDaily: 'Second daily',
    weekly: 'Weekly',
    monthly: 'Monthly',
    quarterly: 'Quarterly',
    yearly: 'Yearly',
  });
});

test('period-blocking reasons are parameterised by the period label', () => {
  const cases = [
    [
      'calendar-plus-missing',
      {},
      'Calendar Plus is not installed or enabled',
      'Install and enable Calendar Plus, then reload Obsidian.',
    ],
    [
      'disabled-in-calendar-plus',
      { series: 'weekly' },
      'Weekly is disabled in Calendar Plus',
      'Enable Weekly in Calendar Plus settings.',
    ],
    [
      'empty-folder',
      { series: 'daily' },
      'no Daily folder is set in Calendar Plus',
      'Set the Daily folder in Calendar Plus settings.',
    ],
    [
      'same-folder-as-daily',
      {},
      'Second daily uses the same folder as Daily',
      'Choose a different folder for Second daily in Calendar Plus settings, or turn it off.',
    ],
    [
      'disabled-in-settings',
      { series: 'quarterly' },
      'Quarterly is switched off in Super Productive Time',
      'Turn Quarterly back on in Super Productive Time settings.',
    ],
    [
      'empty-format',
      { series: 'yearly' },
      'no Yearly filename format is set in Calendar Plus',
      'Set a filename format for Yearly in Calendar Plus settings.',
    ],
    [
      'not-configured',
      { period: 'monthly' },
      'Monthly is not configured',
      'Choose a folder for Monthly in Calendar Plus settings.',
    ],
  ];

  for (const [reason, context, cause, hint] of cases) {
    assert.deepEqual(describeReason(reason, context), { cause, hint }, reason);
  }
});

test('an unmapped reason falls back to understandable prose, never the raw code', () => {
  const labelled = describeReason('a-new-reason-from-the-future', { series: 'daily' });
  assert.equal(labelled.cause, 'Daily is not configured as expected');
  assert.equal(
    labelled.hint,
    'Check the period in Calendar Plus settings and in Super Productive Time settings.',
  );
  assert.equal(labelled.cause.includes('a-new-reason-from-the-future'), false);
  assert.equal(labelled.hint.includes('a-new-reason-from-the-future'), false);

  const unlabelled = describeReason('another-unknown-reason');
  assert.equal(unlabelled.cause, 'the period is not configured as expected');
  assert.equal(unlabelled.cause.includes('another-unknown-reason'), false);
});

test('the standard retry and unexpected-failure sentence is the catalog one', () => {
  assert.equal(RETRY_REPORT, 'Try again; if this keeps happening, report this message.');
  assert.equal(UNEXPECTED_FAILURE, RETRY_REPORT);
});

test('the generic no-period guidance and consequence joining match the message contract', () => {
  const generic = noPeriodsReady();
  assert.equal(generic.cause, 'no periodic notes are ready in Calendar Plus');
  assert.equal(
    generic.hint,
    'Enable the periods you use and set their Daily, Weekly, Monthly, Quarterly and Yearly ' +
      'folders in Calendar Plus settings, and check they are on in Super Productive Time settings.',
  );

  assert.equal(
    withConsequence(generic, 'nothing was written'),
    'no periodic notes are ready in Calendar Plus. Enable the periods you use and set their ' +
      'Daily, Weekly, Monthly, Quarterly and Yearly folders in Calendar Plus settings, and check ' +
      'they are on in Super Productive Time settings; nothing was written.',
  );
});

test('recognition text for an unmapped reason stays understandable and code-free', () => {
  const text = recognitionText({ recognized: false, reason: 'future-reason' });
  assert.equal(
    text,
    "this note isn't a periodic note: the period is not configured as expected. Check the " +
      'period in Calendar Plus settings and in Super Productive Time settings; nothing was written.',
  );
  assert.equal(text.includes('future-reason'), false);
});
