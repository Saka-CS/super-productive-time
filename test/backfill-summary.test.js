'use strict';

// The backfill summary is a pure function of the plan and the selection, so
// the modal's live text and `plan.summary` can never disagree.

const test = require('node:test');
const assert = require('node:assert/strict');

const { selectionSummary, defaultSelection } = require('../src/engine.js');

function row(period, create, modify, { configured = true, skip = 0 } = {}) {
  return { period, configured, create, modify, skip };
}

const PLAN = {
  rows: [
    row('daily', 5, 1),
    row('weekly', 2, 0, { skip: 1 }),
    row('monthly', 1, 1),
    row('quarterly', 0, 0, { configured: false }),
  ],
};

test('a subset totals only the selected rows', () => {
  assert.equal(selectionSummary(PLAN, ['daily', 'monthly']), 'Creates 6 notes, modifies 2 notes');
});

test('every row selected totals the whole plan', () => {
  assert.equal(
    selectionSummary(PLAN, ['daily', 'weekly', 'monthly']),
    'Creates 8 notes, modifies 2 notes',
  );
});

test('nothing selected reads as zero notes', () => {
  assert.equal(selectionSummary(PLAN, []), 'Creates 0 notes, modifies 0 notes');
});

test('one note is singular, others plural', () => {
  assert.equal(
    selectionSummary({ rows: [row('yearly', 1, 1)] }, ['yearly']),
    'Creates 1 note, modifies 1 note',
  );
  assert.equal(
    selectionSummary({ rows: [row('yearly', 2, 0)] }, ['yearly']),
    'Creates 2 notes, modifies 0 notes',
  );
});

test('an unconfigured row never counts, even if named', () => {
  const plan = { rows: [row('daily', 3, 0), row('weekly', 4, 4, { configured: false })] };
  assert.equal(selectionSummary(plan, ['daily', 'weekly']), 'Creates 3 notes, modifies 0 notes');
});

test('the selection may be any iterable of periods, such as a Set', () => {
  assert.equal(selectionSummary(PLAN, new Set(['weekly'])), 'Creates 2 notes, modifies 0 notes');
});

test('the default selection is every configured row, in plan order', () => {
  assert.deepEqual(defaultSelection(PLAN), ['daily', 'weekly', 'monthly']);
});
