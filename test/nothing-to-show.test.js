'use strict';

// What a note would get is decided once: an hours block, or nothing to show.
// Refresh, create, backfill and the note preview must all give the same answer
// for the same period. Driven only through the engine's public operations.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const { createEnv, fivePeriodConfig } = require('./helpers.js');

const NOW = '2026-12-14T10:00:00+03:00';
const HOUR = 60 * 60 * 1000;
const DAILY = '99 - Meta/01 - Periodic Notes/Daily/2026-12-14.md';
const WEEKLY = '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md';
const TODAY_TRACKED = { '2026-12-14': { Thesis: 2 * HOUR } };

/** Settings with only the named sections on, for every period. */
function withOnly(...names) {
  const settings = createDefaultSettings();
  for (const { sections } of Object.values(settings.periods)) {
    for (const name of Object.keys(sections)) sections[name] = names.includes(name);
  }
  return settings;
}

function env({ settings, days = TODAY_TRACKED, activity = {}, files = {} }) {
  return createEnv({
    now: NOW,
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    settings,
    snapshot: JSON.stringify({
      generatedAt: '2026-12-14T09:00:00+03:00',
      sourceBackup: '2026-12-14_085500.json',
      days,
      activity,
    }),
    files,
  });
}

test('refresh writes no heading-only block for a day with hours when no section would show them', async () => {
  for (const settings of [withOnly(), withOnly('focusSessions')]) {
    const { env: e, readFile } = env({ settings, files: { [DAILY]: 'My day\n' } });

    const outcome = await createEngine(e).refreshNote(DAILY);

    assert.equal(outcome.status, 'skipped');
    assert.equal(outcome.reason, 'no-renderable-data');
    assert.equal(
      outcome.notice,
      'Super Productive Time: 2026-12-14 has nothing to show in the sections turned on; left the note unchanged.',
    );
    assert.equal(readFile(DAILY), 'My day\n');
  }
});

test('refresh leaves an existing block unchanged once every section is off', async () => {
  const note = '<!-- sp-hours:start -->\n## Tracked hours\n\n**Total: 6.50 h**\n<!-- sp-hours:end -->\n';
  const { env: e, readFile } = env({ settings: withOnly(), files: { [DAILY]: note } });

  assert.equal((await createEngine(e).refreshNote(DAILY)).status, 'skipped');
  assert.equal(readFile(DAILY), note);
});

/** The block a note holds, without its markers, or null without one. */
function blockIn(text) {
  const match = /<!-- sp-hours:start -->\n([\s\S]*?)\n<!-- sp-hours:end -->/.exec(text);
  return match ? match[1] : null;
}

test('the preview has no block and says why, while keeping the note name', async () => {
  const cases = [
    [withOnly(), TODAY_TRACKED, 'no-section-on'],
    [withOnly('focusSessions'), TODAY_TRACKED, 'sections-empty'],
    [withOnly('total', 'trackedDays'), { '2026-01-10': { Thesis: HOUR } }, 'sections-empty'],
  ];
  for (const [settings, days, nothing] of cases) {
    const { env: e } = env({ settings, days });
    const preview = await createEngine(e).notePreview('daily', 'soFar');

    assert.equal(preview.available, true);
    assert.equal(preview.nothing, nothing);
    assert.equal(preview.markdown, '');
    assert.deepEqual(preview.sections, []);
    assert.equal(preview.title, '2026-12-14');
    assert.equal(preview.path, DAILY);
  }
});

test('an add-on left on without the section it adds to does not count as turned on', async () => {
  for (const name of ['tasksCreated', 'shareChange']) {
    const { env: e } = env({ settings: withOnly(name) });
    const preview = await createEngine(e).notePreview('weekly', 'example');

    assert.equal(preview.nothing, 'no-section-on', name);
  }
});

test('a cleared last section is still previewed while it is struck out', async () => {
  const { env: e } = env({ settings: withOnly() });
  const preview = await createEngine(e).notePreview('daily', 'soFar', { stillOn: 'total' });

  assert.equal(preview.nothing, null);
  assert.equal(preview.markdown, '## Tracked hours\n\n**Total: 2.00 h**');
});

test('backfill plans no note for a period whose sections would show nothing', async () => {
  for (const settings of [withOnly(), withOnly('focusSessions')]) {
    const { env: e } = env({ settings });
    const plan = await createEngine(e).planBackfill();

    assert.deepEqual(plan.rows, []);
    assert.equal(
      plan.notice,
      'Super Productive Time: there is nothing to backfill in the sections turned on. ' +
        'Track time in Super Productivity, or turn on more sections, then try again.',
    );
  }
});

test('backfill judges a whole period: Change alone plans only the week it can compare', async () => {
  // Weeks start on Sunday: 6 December opens the week before the one of the 14th.
  const { env: e } = env({
    settings: withOnly('change'),
    days: { '2026-12-07': { Thesis: HOUR }, '2026-12-14': { Thesis: 2 * HOUR } },
  });
  const plan = await createEngine(e).planBackfill();

  assert.deepEqual(
    plan.rows.map((row) => [row.period, row.notes.map((note) => note.name)]),
    [['weekly', ['2026-W51']]],
  );
});

test('refresh, backfill and the preview give a period the same block, or all give none', async () => {
  const activity = { '2026-12-14': { focusSessions: 0, tasksDone: 2, tasksCreated: 1 } };
  const january = { '2026-01-10': { Thesis: HOUR } };
  const cases = [
    { sections: ['total', 'projectTable'], days: TODAY_TRACKED, shows: true },
    { sections: ['total', 'tasksDone'], days: january, activity, shows: true },
    { sections: ['change'], days: { '2026-12-07': { Thesis: HOUR }, ...TODAY_TRACKED }, shows: true },
    { sections: ['total', 'projectTable'], days: january, activity, shows: false },
    { sections: ['tasksCreated'], days: january, activity, shows: false },
    { sections: ['focusSessions'], days: TODAY_TRACKED, activity, shows: false },
    { sections: [], days: TODAY_TRACKED, activity, shows: false },
  ];
  for (const { sections, shows, ...snapshot } of cases) {
    const settings = withOnly(...sections);
    const label = sections.join('+') || 'none';

    const refreshed = env({ settings, ...snapshot, files: { [WEEKLY]: '' } });
    await createEngine(refreshed.env).refreshNote(WEEKLY);

    const backfilled = env({ settings, ...snapshot });
    await createEngine(backfilled.env).executeBackfill(['weekly']);

    const preview = await createEngine(env({ settings, ...snapshot }).env).notePreview('weekly', 'soFar');

    assert.equal(preview.nothing === null, shows, label);
    const expected = shows ? preview.markdown : null;
    assert.equal(blockIn(refreshed.readFile(WEEKLY)), expected, `refresh: ${label}`);
    assert.equal(blockIn(backfilled.readFile(WEEKLY) ?? ''), expected, `backfill: ${label}`);
  }
});
