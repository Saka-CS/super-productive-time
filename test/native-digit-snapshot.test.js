'use strict';

// The snapshot is the same whatever language built it (ADR-0006): rebuilding
// under a native-digit display language writes Western-digit `activity` keys
// and `generatedAt`, exactly as an English device would. Obsidian switches the
// shared moment locale to its display language, so these scenarios also run
// with the shared locale switched (see `asObsidianInLanguage`): the engine must
// not depend on it either way.
//
// Driven only through the engine's public operations. The host timezone is
// pinned to UTC+03:00 so completion timestamps convert to the same local days
// on every machine.

process.env.TZ = 'Etc/GMT-3';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const {
  createEnv,
  fivePeriodConfig,
  backup,
  task,
  entityState,
  underEachNativeDigitLocale,
} = require('./helpers.js');
const moment = require('moment');

/**
 * Runs `scenario` once per native-digit language, with `language()` reporting
 * it and the shared moment locale switched to it, as Obsidian itself does for
 * its display language. The shared locale always returns to `en`.
 */
async function asObsidianInLanguage(build, scenario) {
  await underEachNativeDigitLocale(build, async (fixture, language) => {
    try {
      moment.locale(language);
      await scenario(fixture, language);
    } finally {
      moment.locale('en');
    }
  });
}

const BACKUP_NAME = '2026-12-14_100000.json';
const NOW = '2026-12-14T10:00:00+03:00';

const at = (iso) => Date.parse(iso);

// Hours on the 13th; focus sessions on the 13th and 16th; tasks done on the
// 13th and (by local time) the 15th.
const BACKUP = {
  ...backup({
    projects: { P1: 'Draw A Box' },
    task: [
      task('tracked', { projectId: 'P1', timeSpentOnDay: { '2026-12-13': 3600000 } }),
      // 22:30 UTC on the 14th is 01:30 on the 15th at UTC+03:00.
      task('lateUtc', { isDone: true, doneOn: at('2026-12-14T22:30:00Z') }),
      task('doneC', { isDone: true, doneOn: at('2026-12-13T09:00:00Z') }),
    ],
  }),
  metric: entityState([
    { id: '2026-12-13', focusSessions: [1500000, 1500000] },
    { id: '2026-12-16', focusSessions: [1500000] },
  ]),
};

// Hand-written: the document an English device writes for BACKUP at NOW.
const ENGLISH_SNAPSHOT = `{
  "generatedAt": "2026-12-14T10:00:00+03:00",
  "sourceBackup": "2026-12-14_100000.json",
  "days": {
    "2026-12-13": {
      "Draw A Box": 3600000
    }
  },
  "activity": {
    "2026-12-13": {
      "focusSessions": 2,
      "tasksDone": 1,
      "tasksCreated": 0
    },
    "2026-12-15": {
      "focusSessions": 0,
      "tasksDone": 1,
      "tasksCreated": 0
    },
    "2026-12-16": {
      "focusSessions": 1,
      "tasksDone": 0,
      "tasksCreated": 0
    }
  }
}
`;

test('an English device writes the reference snapshot', async () => {
  const { env, snapshotText } = createEnv({ now: NOW, backups: { [BACKUP_NAME]: BACKUP } });
  const result = await createEngine(env).rebuildSnapshot();
  assert.equal(result.ok, true);
  assert.equal(snapshotText(), ENGLISH_SNAPSHOT);
});

test('rebuilding under each native-digit locale writes the same snapshot an English device would', async () => {
  await asObsidianInLanguage(
    (language) => createEnv({ now: NOW, language, backups: { [BACKUP_NAME]: BACKUP } }),
    async ({ env, snapshotText }, locale) => {
      const result = await createEngine(env).rebuildSnapshot();
      assert.equal(result.ok, true, locale);
      assert.equal(snapshotText(), ENGLISH_SNAPSHOT, locale);
    },
  );
});

// Notes are named and rendered on an English device here: recognising
// native-digit note names belongs to ticket #32.
const NOTES = {
  daily: '99 - Meta/01 - Periodic Notes/Daily/2026-12-15.md',
  weekly: '99 - Meta/01 - Periodic Notes/Weekly/2026-W51.md',
};

function withActivity() {
  const settings = createDefaultSettings();
  for (const period of ['daily', 'weekly']) {
    settings.periods[period].sections.focusSessions = true;
    settings.periods[period].sections.tasksDone = true;
  }
  return settings;
}

/** The snapshot each native-digit locale builds, by locale. */
async function snapshotsBuiltUnderEachLocale() {
  const built = {};
  await asObsidianInLanguage(
    (language) => createEnv({ now: NOW, language, backups: { [BACKUP_NAME]: BACKUP } }),
    async ({ env, snapshotText }, locale) => {
      await createEngine(env).rebuildSnapshot();
      built[locale] = snapshotText();
    },
  );
  return built;
}

/** An English mobile device that received `snapshot` by sync. */
function englishPhoneWith(snapshot) {
  return createEnv({
    now: '2026-12-15T10:00:00+03:00',
    calendar: fivePeriodConfig(),
    backups: null,
    settings: withActivity(),
    snapshot,
    files: { [NOTES.daily]: '', [NOTES.weekly]: '' },
  });
}

async function renderBoth(snapshot) {
  const { env, readFile } = englishPhoneWith(snapshot);
  const engine = createEngine(env);
  const weekly = await engine.refreshNote(NOTES.weekly);
  const daily = await engine.refreshNote(NOTES.daily);
  return { weekly, daily, readFile };
}

// Week 51 runs Sunday 13 to Saturday 19 December; the 15th has no tracked
// hours, only a task done after local midnight.
const WEEKLY_BLOCK = `<!-- sp-hours:start -->
## Tracked hours

**Total: 1.00 h** - **Tracked days: 1 / 3**
**Focus: 3 sessions** - **Tasks done: 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.00 h | 100% |
<!-- sp-hours:end -->
`;

const ZERO_HOUR_DAILY_BLOCK = `<!-- sp-hours:start -->
## Tracked hours

**Total: 0.00 h** - **Tasks done: 1**
<!-- sp-hours:end -->
`;

test('after a rebuild under each native-digit locale, focus sessions and tasks done reach notes, including a zero-hour day', async () => {
  for (const [locale, snapshot] of Object.entries(await snapshotsBuiltUnderEachLocale())) {
    const { weekly, daily, readFile } = await renderBoth(snapshot);
    assert.equal(weekly.status, 'written', locale);
    assert.equal(readFile(NOTES.weekly), WEEKLY_BLOCK, locale);
    assert.equal(daily.status, 'written', locale);
    assert.equal(readFile(NOTES.daily), ZERO_HOUR_DAILY_BLOCK, locale);
  }
});

test('a snapshot built under a native-digit locale renders the same blocks under en as an English-built one', async () => {
  const english = await renderBoth(ENGLISH_SNAPSHOT);
  for (const [locale, snapshot] of Object.entries(await snapshotsBuiltUnderEachLocale())) {
    const native = await renderBoth(snapshot);
    assert.equal(native.readFile(NOTES.weekly), english.readFile(NOTES.weekly), locale);
    assert.equal(native.readFile(NOTES.daily), english.readFile(NOTES.daily), locale);
  }
});

test('the age of a snapshot built under a native-digit locale is reported, under en and under the building locale', async () => {
  for (const [locale, snapshot] of Object.entries(await snapshotsBuiltUnderEachLocale())) {
    const engine = createEngine(englishPhoneWith(snapshot).env);
    assert.equal((await engine.readSnapshot()).snapshot.generatedAt, '2026-12-14T10:00:00+03:00', locale);
    const { snapshot: status } = await engine.setupHealth();
    assert.equal(status.ageMs, 24 * 60 * 60 * 1000, locale);
    assert.equal(status.built, 'Snapshot built 1 day ago', locale);
    assert.equal(status.activityDays, 3, locale);
  }

  await asObsidianInLanguage(
    (language) => createEnv({ now: NOW, language, backups: { [BACKUP_NAME]: BACKUP } }),
    async ({ env }, locale) => {
      const engine = createEngine(env);
      await engine.rebuildSnapshot();
      const { snapshot: status } = await engine.setupHealth();
      assert.equal(status.ageMs, 0, locale);
      assert.equal(status.activityDays, 3, locale);
    },
  );
});

test('day-key validation still rejects native-digit activity keys', async () => {
  const snapshot = JSON.stringify({
    generatedAt: '2026-12-14T10:00:00+03:00',
    sourceBackup: BACKUP_NAME,
    days: { '2026-12-13': { 'Draw A Box': 3600000 } },
    activity: { '٢٠٢٦-١٢-١٥': { focusSessions: 0, tasksDone: 1 } },
  });
  const { daily, readFile } = await renderBoth(snapshot);
  // Only the tracked 13th counts; the native-digit activity day is dropped.
  assert.equal((await createEngine(englishPhoneWith(snapshot).env).setupHealth()).snapshot.activityDays, 1);
  assert.notEqual(daily.status, 'written');
  assert.equal(readFile(NOTES.daily), '');
});
