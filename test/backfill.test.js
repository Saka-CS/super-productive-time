'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');

const { createEngine, createDefaultSettings } = require('../src/engine.ts');
const {
  createEnv,
  fivePeriodConfig,
  weeklyOnlyConfig,
  backup,
  task,
} = require('./helpers.js');

const ROOT = '99 - Meta/01 - Periodic Notes';
const DAILY_NOTE = `${ROOT}/Daily/2026-07-03.md`;
const DAILY_TODAY = `${ROOT}/Daily/2026-12-14.md`;
const WEEKLY_NOTE = `${ROOT}/Weekly/2026-W51.md`;
const MONTHLY_JULY = `${ROOT}/Monthly/2026-07.md`;
const MONTHLY_DECEMBER = `${ROOT}/Monthly/2026-12.md`;
const QUARTERLY_Q3 = `${ROOT}/Quarterly/2026-Q3.md`;
const QUARTERLY_Q4 = `${ROOT}/Quarterly/2026-Q4.md`;
const YEARLY_2026 = `${ROOT}/Yearly/2026.md`;

const NOW = '2026-12-14T10:00:00+03:00';

/** Two tracked days in different months and quarters (and weeks). */
function twoDaySnapshot() {
  return JSON.stringify({
    generatedAt: '2026-12-14T09:00:00+03:00',
    sourceBackup: '2026-12-14_085500.json',
    days: {
      '2026-07-03': { 'Draw A Box': 3600000 },
      '2026-12-14': { 'Draw A Box': 7200000 },
    },
  });
}

function oneDaySnapshot(day = '2026-12-14', hoursMs = 7200000) {
  return JSON.stringify({
    generatedAt: '2026-12-14T09:00:00+03:00',
    sourceBackup: '2026-12-14_085500.json',
    days: { [day]: { 'Draw A Box': hoursMs } },
  });
}

function block(body) {
  return `<!-- sp-hours:start -->\n## Tracked hours\n\n${body}\n<!-- sp-hours:end -->`;
}

const DAILY_BODY = `**Total: 1.00 h**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 1.00 h | 100% |`;

const WEEKLY_BODY = `**Total: 2.00 h** - **Tracked days: 1 / 2**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 2.00 h | 100% |`;

const MONTHLY_BODY = `**Total: 2.00 h** - **Tracked days: 1 / 14**

| Project | Hours | Share |
| :--- | ---: | ---: |
| Draw A Box | 2.00 h | 100% |

| Week | Hours |
| :--- | ---: |
| Dec 13–19 | 2.00 h |`;

function selectionFrom(plan, only = null) {
  return plan.rows
    .filter((row) => row.usable && (!only || only.includes(row.period)))
    .map((row) => row.period);
}

test('the plan counts missing notes, marker-less notes and existing blocks per period', async () => {
  const { env, writes, createdFolders } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    snapshot: twoDaySnapshot(),
    files: {
      [DAILY_TODAY]: '# Monday\n',
      [WEEKLY_NOTE]: `${block(WEEKLY_BODY)}\n`,
      [MONTHLY_JULY]: 'July journal.\n',
    },
  });

  const plan = await createEngine(env).planBackfill();

  assert.deepEqual(
    plan.rows.map((row) => row.period),
    ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'],
  );

  const byPeriod = new Map(plan.rows.map((row) => [row.period, row]));
  assert.deepEqual(
    { create: byPeriod.get('daily').create, modify: byPeriod.get('daily').modify, skip: byPeriod.get('daily').skip },
    { create: 1, modify: 1, skip: 0 },
  );
  assert.deepEqual(
    { create: byPeriod.get('weekly').create, modify: byPeriod.get('weekly').modify, skip: byPeriod.get('weekly').skip },
    { create: 1, modify: 0, skip: 1 },
  );
  assert.deepEqual(
    { create: byPeriod.get('monthly').create, modify: byPeriod.get('monthly').modify, skip: byPeriod.get('monthly').skip },
    { create: 1, modify: 1, skip: 0 },
  );
  assert.deepEqual(
    { create: byPeriod.get('quarterly').create, modify: byPeriod.get('quarterly').modify },
    { create: 2, modify: 0 },
  );
  assert.deepEqual(
    { create: byPeriod.get('yearly').create, modify: byPeriod.get('yearly').modify },
    { create: 1, modify: 0 },
  );

  assert.deepEqual(plan.totals, { create: 6, modify: 2, skip: 1 });
  assert.equal(plan.summary, 'Creates 6 notes, modifies 2 notes');
  assert.equal(plan.trackedDays, 2);

  // planning writes no periodic note and creates no folder
  assert.deepEqual(writes, []);
  assert.equal(createdFolders.size, 0);
});

test('a single note is phrased in the singular in the summary', async () => {
  const { env } = createEnv({
    now: NOW,
    calendar: weeklyOnlyConfig(),
    backups: null,
    snapshot: oneDaySnapshot(),
  });

  const plan = await createEngine(env).planBackfill();

  assert.equal(plan.summary, 'Creates 1 note, modifies 0 notes');
});

test('unconfigured periods are present but disabled with a reason and write nothing', async () => {
  const { env, readFile, writes } = createEnv({
    now: NOW,
    calendar: weeklyOnlyConfig(),
    backups: null,
    snapshot: twoDaySnapshot(),
  });
  const engine = createEngine(env);

  const plan = await engine.planBackfill();
  const daily = plan.rows.find((row) => row.period === 'daily');
  assert.equal(daily.usable, false);
  assert.equal(daily.label, 'Daily');
  assert.equal(daily.reason, 'disabled-in-settings');
  assert.equal(daily.create, 0);
  assert.equal(daily.modify, 0);

  // Even a selection that names an unconfigured period cannot write it.
  const result = await engine.executeBackfill(
    plan.rows.map((row) => row.period),
  );

  assert.equal(result.created, 2);
  assert.equal(readFile(DAILY_NOTE), null);
  assert.equal(readFile(MONTHLY_DECEMBER), null);
  assert.equal(readFile(YEARLY_2026), null);
  assert.equal(writes.filter((write) => write.path !== `${ROOT}/Weekly/2026-W27.md` && write.path !== WEEKLY_NOTE).length, 0);
});

test('disabled backfill rows use the shared cause and hint for every reason', async () => {
  const cases = [
    {
      name: 'missing folder',
      period: 'weekly',
      reason: 'empty-folder',
      calendar: () => {
        const config = fivePeriodConfig();
        config.weekly.folder = '';
        return config;
      },
      text:
        'no Weekly folder is set. ' +
        'Set the Weekly folder in Super Productive Time settings.',
    },
    {
      name: 'switched off',
      period: 'monthly',
      reason: 'disabled-in-settings',
      calendar: () => {
        const config = fivePeriodConfig();
        config.monthly.enabled = false;
        return config;
      },
      text: 'Monthly is switched off. Turn Monthly on in Super Productive Time settings.',
    },
    {
      name: 'missing filename format',
      period: 'monthly',
      reason: 'empty-format',
      calendar: () => {
        const config = fivePeriodConfig();
        config.monthly.format = '';
        return config;
      },
      text:
        'no Monthly filename format is set. ' +
        'Set a filename format for Monthly in Super Productive Time settings.',
    },
  ];

  for (const item of cases) {
    const { env } = createEnv({
      now: NOW,
      calendar: item.calendar(),
      backups: null,
      settings: createDefaultSettings(),
      snapshot: twoDaySnapshot(),
    });

    const plan = await createEngine(env).planBackfill();
    const row = plan.rows.find((candidate) => candidate.period === item.period);

    assert.equal(row.usable, false, item.name);
    assert.equal(row.reason, item.reason, item.name);
    assert.equal(row.reasonText, item.text, item.name);
    assert.equal(row.reasonText.includes(item.reason), false, `${item.name} leaked a reason code`);
  }
});

/**
 * Runs `scenario` with an engine whose planning gets `override`'s exports in
 * place of the period module's own. An ES module's exports cannot be assigned
 * and its imports are fixed once it loads, so a fresh copy of the engine and of
 * the backfill module is loaded with its period import redirected.
 */
async function withPeriodModule(override, scenario) {
  const real = require('../src/periods.ts');
  const realUrl = pathToFileURL(require.resolve('../src/periods.ts')).href;
  const engineUrl = pathToFileURL(require.resolve('../src/engine.ts')).href;
  const copy = '?with-period-module';
  const substituteUrl = `${realUrl}?substitute`;
  const key = '__substitutePeriodModule';
  const names = Object.keys(override(real)).join(', ');

  globalThis[key] = override(real);
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      if (!(context.parentURL || '').endsWith(copy)) return resolved;
      if (specifier === './periods.ts') return { ...resolved, url: substituteUrl, format: 'module' };
      if (specifier === './backfill.ts') return { ...resolved, url: `${resolved.url}${copy}` };
      return resolved;
    },
    load(url, context, nextLoad) {
      if (url !== substituteUrl) return nextLoad(url, context);
      const source =
        `export * from ${JSON.stringify(realUrl)};\n` +
        `export const { ${names} } = globalThis.${key};\n`;
      return { format: 'module', source, shortCircuit: true };
    },
  });
  try {
    await scenario(await import(`${engineUrl}${copy}`));
  } finally {
    hooks.deregister();
    delete globalThis[key];
  }
}

test('an unknown backfill reason falls back to the generic row without the raw code', async () => {
  const unknownDailyReason = ({ periodStatus }) => ({
    periodStatus: (env) =>
      periodStatus(env).map((entry) =>
        entry.period === 'daily'
          ? { ...entry, usable: false, reason: 'future-unknown-reason', reasonText: null }
          : entry,
      ),
  });

  await withPeriodModule(unknownDailyReason, async (engineModule) => {
    const { env } = createEnv({
      now: NOW,
      calendar: fivePeriodConfig(),
      backups: null,
      snapshot: twoDaySnapshot(),
    });

    const plan = await engineModule.createEngine(env).planBackfill();
    const row = plan.rows.find((candidate) => candidate.period === 'daily');

    assert.equal(row.reason, 'future-unknown-reason');
    assert.equal(
      row.reasonText,
      'Daily is not configured as expected. ' +
        'Check the period in Super Productive Time settings.',
    );
    assert.equal(row.reasonText.includes('future-unknown-reason'), false);
  });
});

test('a plan with no tracked hours or enabled activity says how to create them', async () => {
  const { env } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
  });

  const plan = await createEngine(env).planBackfill();

  assert.equal(
    plan.notice,
    'Super Productive Time: there are no tracked hours or enabled activity to backfill. ' +
      'Track time in Super Productivity, or turn on Focus or Tasks done for a period ' +
        'that has them, then try again.',
  );
});

test('an empty selection (a cancelled dialog) writes nothing and says how to proceed', async () => {
  const { env, writes } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: twoDaySnapshot(),
    files: {
      [DAILY_TODAY]: '# Monday\n',
    },
  });

  const result = await createEngine(env).executeBackfill([]);

  assert.equal(result.created, 0);
  assert.equal(result.modified, 0);
  assert.equal(
    result.notice,
    'Super Productive Time: nothing was selected; no notes were written. ' +
      'Select at least one period and try again.',
  );
  assert.deepEqual(writes, []);
});

test('execution that loses the snapshot says how to make it available again', async () => {
  const { env, writes } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
  });

  const result = await createEngine(env).executeBackfill([
    'daily',
  ]);

  assert.equal(result.created, 0);
  assert.equal(result.modified, 0);
  assert.equal(
    result.notice,
    'Super Productive Time: no hours snapshot is available; nothing was written. ' +
      'Refresh on desktop, or turn on plugin-folder sync on this device and wait for sync, ' +
      'then try again.',
  );
  assert.deepEqual(writes, []);
});

test('an unexpected plan failure says to try again and logs the error', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const { env } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: twoDaySnapshot(),
  });
  env.vault.exists = async () => {
    throw new Error('boom');
  };

  const plan = await createEngine(env).planBackfill();

  assert.equal(
    plan.notice,
    'Super Productive Time: the backfill plan could not be prepared. ' +
      'Try again.',
  );
  assert.equal(logged.mock.calls[0].arguments[0], 'Super Productive Time: preparing the backfill plan');
  assert.equal(logged.mock.calls[0].arguments[1].message, 'boom');
});

test('an unexpected execution failure keeps the consequence and logs the error', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const { env } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: twoDaySnapshot(),
  });
  env.settings = () => {
    throw new Error('boom');
  };

  const result = await createEngine(env).executeBackfill([
    'daily',
  ]);

  assert.equal(result.created, 0);
  assert.equal(result.modified, 0);
  assert.equal(
    result.notice,
    'Super Productive Time: the backfill could not be completed; nothing else was written. ' +
      'Try again.',
  );
  assert.equal(logged.mock.calls[0].arguments[0], 'Super Productive Time: running the backfill');
  assert.equal(logged.mock.calls[0].arguments[1].message, 'boom');
});

test('executing writes exactly the planned counts, and a second run only skips', async () => {
  const files = {
    [DAILY_TODAY]: '# Monday\n',
    [WEEKLY_NOTE]: `${block(WEEKLY_BODY)}\n`,
    [MONTHLY_JULY]: 'July journal.\n',
  };
  const { env, readFile, writes } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    snapshot: twoDaySnapshot(),
    files,
  });
  const engine = createEngine(env);

  const plan = await engine.planBackfill();
  const selection = selectionFrom(plan);
  const first = await engine.executeBackfill(selection);

  assert.equal(first.created, plan.totals.create);
  assert.equal(first.modified, plan.totals.modify);
  assert.equal(first.skipped, plan.totals.skip);
  assert.match(first.notice, /created 6 notes, modified 2 notes, skipped 1 note/);
  assert.match(first.notice, /snapshot .* old|snapshot just now/);

  for (const path of [
    DAILY_NOTE,
    `${ROOT}/Weekly/2026-W27.md`,
    MONTHLY_DECEMBER,
    QUARTERLY_Q3,
    QUARTERLY_Q4,
    YEARLY_2026,
  ]) {
    assert.match(readFile(path), /<!-- sp-hours:start -->/, path);
  }
  assert.match(readFile(DAILY_TODAY), /<!-- sp-hours:start -->/);
  assert.match(readFile(MONTHLY_JULY), /<!-- sp-hours:start -->/);
  assert.equal(readFile(WEEKLY_NOTE), `${block(WEEKLY_BODY)}\n`);

  // Months with no tracked hours are never created, even with monthly selected.
  assert.equal(readFile(`${ROOT}/Monthly/2026-08.md`), null);
  assert.equal(readFile(`${ROOT}/Monthly/2026-11.md`), null);

  const beforeSecond = new Map(
    [...writes.map((write) => write.path), ...[DAILY_NOTE, DAILY_TODAY, WEEKLY_NOTE, MONTHLY_JULY]]
      .map((path) => [path, readFile(path)]),
  );
  const writesAfterFirst = writes.length;

  const second = await engine.executeBackfill(selection);

  assert.equal(second.created, 0);
  assert.equal(second.modified, 0);
  assert.equal(second.skipped, 9);
  assert.match(second.notice, /created 0 notes, modified 0 notes, skipped 9 notes/);
  assert.equal(writes.length, writesAfterFirst);

  for (const [path, content] of beforeSecond) {
    assert.equal(readFile(path), content, path);
  }
});

test('an existing note without markers keeps every original byte when the block is inserted', async () => {
  const original = `---\ntags: journal\n---\n# Friday\n\nWrote this after lunch.  \n\nLast line without newline`;
  const { env, readFile } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: JSON.stringify({
      generatedAt: '2026-12-14T09:00:00+03:00',
      sourceBackup: '2026-12-14_085500.json',
      days: { '2026-07-03': { 'Draw A Box': 3600000 } },
    }),
    files: {
      [DAILY_NOTE]: original,
    },
  });

  await createEngine(env).executeBackfill(['daily']);

  const expected =
    '---\ntags: journal\n---\n' + block(DAILY_BODY) + '\n\n# Friday\n\nWrote this after lunch.  \n\nLast line without newline';
  assert.equal(readFile(DAILY_NOTE), expected);
  assert.ok(readFile(DAILY_NOTE).endsWith('# Friday\n\nWrote this after lunch.  \n\nLast line without newline'));
});

test('end insertion appends without trimming original bytes', async () => {
  const original = '# Friday\n\nWrote this after lunch.  \n\n';
  const settings = createDefaultSettings();
  settings.insertion = 'end';
  const { env, readFile } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    settings,
    snapshot: JSON.stringify({
      generatedAt: '2026-12-14T09:00:00+03:00',
      sourceBackup: '2026-12-14_085500.json',
      days: { '2026-07-03': { 'Draw A Box': 3600000 } },
    }),
    files: {
      [DAILY_NOTE]: original,
    },
  });

  await createEngine(env).executeBackfill(['daily']);

  assert.equal(readFile(DAILY_NOTE), `${original}\n${block(DAILY_BODY)}\n`);
});

test('a created note contains only the block, even when template files exist in the vault', async () => {
  const { env, readFile } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: twoDaySnapshot(),
    files: {
      'Templates/Daily Note.md': '---\ncreated: {{date}}\n---\n# {{date:dddd}}\n',
      'Templates/Weekly Note.md': '# {{date}}\n\nTemplate text.\n',
    },
  });
  const reads = [];
  const read = env.vault.read;
  env.vault.read = (path) => {
    reads.push(path);
    return read(path);
  };

  const result = await createEngine(env).executeBackfill(['daily', 'weekly', 'monthly']);

  assert.equal(result.created, 6);
  assert.equal(readFile(DAILY_NOTE), `${block(DAILY_BODY)}\n`);
  assert.equal(readFile(WEEKLY_NOTE), `${block(WEEKLY_BODY)}\n`);
  assert.equal(readFile(MONTHLY_DECEMBER), `${block(MONTHLY_BODY)}\n`);
  assert.deepEqual(
    reads.filter((path) => path.startsWith('Templates/')),
    [],
    'no template file is read',
  );
});

test('plan rows carry no template or create-mode choice', async () => {
  const { env } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: null,
    snapshot: twoDaySnapshot(),
  });

  const plan = await createEngine(env).planBackfill();

  assert.ok(plan.rows.length > 0);
  for (const row of plan.rows) {
    assert.deepEqual(
      Object.keys(row).filter((field) => /template|mode/i.test(field)),
      [],
      row.period,
    );
  }
});

test('the backfill warning tells the person to back up their vault first', async () => {
  const { env } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: oneDaySnapshot(),
  });

  const plan = await createEngine(env).planBackfill();

  assert.match(plan.warning, /back up your vault/i);
  assert.match(plan.warning, /before/i);
});

test('creating a note creates every missing parent folder, root first', async () => {
  const { env, createdFolders, readFile } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    folders: [],
    snapshot: oneDaySnapshot(),
  });

  await createEngine(env).executeBackfill([
    'monthly',
  ]);

  assert.ok(createdFolders.has('99 - Meta'));
  assert.ok(createdFolders.has(`${ROOT}`));
  assert.ok(createdFolders.has(`${ROOT}/Monthly`));
  assert.match(readFile(MONTHLY_DECEMBER), /<!-- sp-hours:start -->/);
});

test('planning reads the newest backup into memory without writing anything', async () => {
  const stale = JSON.stringify({
    generatedAt: '2026-12-01T10:00:00+03:00',
    sourceBackup: '2026-12-01_100000.json',
    days: {},
  });
  const freshBackup = backup({
    projects: { P1: 'Draw A Box' },
    task: [
      task('leaf', {
        projectId: 'P1',
        timeSpentOnDay: { '2026-12-14': 3600000 },
      }),
    ],
  });

  const { env, snapshotText, snapshotWrites, writes, createdFolders } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig({ withQuarterly: true }),
    backups: { '2026-12-14_095500.json': freshBackup },
    snapshot: stale,
  });

  const plan = await createEngine(env).planBackfill();

  // The counts come from the newer backup, but a plan (and therefore a cancel)
  // writes nothing at all.
  assert.deepEqual(plan.totals, { create: 5, modify: 0, skip: 0 });
  assert.equal(plan.snapshot.sourceBackup, '2026-12-14_095500.json');
  assert.deepEqual(writes, []);
  assert.equal(createdFolders.size, 0);
  assert.deepEqual(snapshotWrites, []);
  assert.equal(JSON.parse(snapshotText()).sourceBackup, '2026-12-01_100000.json');
});

test('planning and cancelling with no snapshot writes nothing, not even the snapshot', async () => {
  const freshBackup = backup({
    projects: { P1: 'Draw A Box' },
    task: [task('leaf', { projectId: 'P1', timeSpentOnDay: { '2026-12-14': 3600000 } })],
  });
  const { env, writes, createdFolders, snapshotText, snapshotWrites } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: { '2026-12-14_095500.json': freshBackup },
  });

  const plan = await createEngine(env).planBackfill();

  assert.ok(plan.rows.length > 0);
  assert.deepEqual(writes, []);
  assert.equal(createdFolders.size, 0);
  assert.deepEqual(snapshotWrites, []);
  assert.equal(snapshotText(), null);
});

test('executing persists the snapshot once, before writing notes', async () => {
  const freshBackup = backup({
    projects: { P1: 'Draw A Box' },
    task: [task('leaf', { projectId: 'P1', timeSpentOnDay: { '2026-12-14': 3600000 } })],
  });
  const { env, writes, snapshotWrites } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: { '2026-12-14_095500.json': freshBackup },
  });

  const result = await createEngine(env).executeBackfill([
    'monthly',
  ]);

  assert.equal(result.created, 1);
  assert.equal(snapshotWrites.length, 1);
  assert.ok(writes.length > 0);
  assert.ok(
    writes.every((write) => write.seq > snapshotWrites[0].seq),
    'the snapshot is written before any note',
  );
});

test('an existing note that cannot be read is skipped and never overwritten', async () => {
  const { env, readFile, writesTo } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: oneDaySnapshot(),
    files: {
      [MONTHLY_DECEMBER]: 'private journal that cannot be read',
    },
  });

  const realRead = env.vault.read;
  env.vault.read = async (path) => {
    if (path === MONTHLY_DECEMBER) throw new Error('permission denied');
    return realRead(path);
  };

  const engine = createEngine(env);
  const plan = await engine.planBackfill();
  const monthly = plan.rows.find((row) => row.period === 'monthly');

  assert.equal(monthly.create, 0, 'an unreadable note is not planned as a create');
  assert.equal(monthly.modify, 0);
  assert.equal(monthly.skip, 1);
  assert.equal(monthly.notes[0].state, 'skip');
  assert.equal(monthly.notes[0].reason, 'unreadable');

  const result = await engine.executeBackfill([
    'monthly',
  ]);

  assert.equal(result.created, 0);
  assert.equal(result.modified, 0);
  assert.equal(result.skipped, 1);
  assert.equal(readFile(MONTHLY_DECEMBER), 'private journal that cannot be read');
  assert.deepEqual(writesTo(MONTHLY_DECEMBER), []);
});

test('a create never lands on a path that became occupied during execution', async () => {
  const { env, store, readFile, writesTo } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: oneDaySnapshot(),
  });

  // A synced note arrives after the plan but before the create is written:
  // folder creation is the last step before the write, so hooking it lands the
  // arrival exactly in that window.
  const realCreateFolder = env.vault.createFolder;
  env.vault.createFolder = async (path) => {
    await realCreateFolder(path);
    if (!store.has(MONTHLY_DECEMBER)) {
      store.set(MONTHLY_DECEMBER, 'Arrived by sync.\n');
    }
  };

  const result = await createEngine(env).executeBackfill([
    'monthly',
  ]);

  assert.equal(result.created, 0, 'nothing may be created over an existing note');
  assert.equal(result.skipped, 1);
  assert.equal(readFile(MONTHLY_DECEMBER), 'Arrived by sync.\n');
  assert.deepEqual(writesTo(MONTHLY_DECEMBER), []);
});

test('a write failure is reported per note without aborting the rest', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const { env } = createEnv({
    now: NOW,
    calendar: fivePeriodConfig(),
    backups: null,
    snapshot: twoDaySnapshot(),
  });

  const realWrite = env.vault.write;
  let failedOnce = false;
  env.vault.write = async (path, content) => {
    if (!failedOnce) {
      failedOnce = true;
      throw new Error('disk full');
    }
    return realWrite(path, content);
  };

  const result = await createEngine(env).executeBackfill([
    'monthly',
  ]);

  assert.equal(result.failed, 1);
  assert.equal(result.created, 1);
  assert.equal(result.errors[0].reason, 'write-failed');
  assert.equal(logged.mock.calls[0].arguments[0], 'Super Productive Time: writing a backfill note');
  assert.equal(logged.mock.calls[0].arguments[1].message, 'disk full');
  assert.equal(
    result.notice,
    'Super Productive Time: backfill created 1 note, modified 0 notes, skipped 0 notes ' +
      '(snapshot 1 hour old); 1 note could not be written. ' +
      'Run the backfill again to retry failed notes.',
  );
});
