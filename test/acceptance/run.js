'use strict';

// The acceptance run.
//
// Installs the real `super-productive-time/` folder into a throwaway vault,
// enables it in the vault's community-plugins settings as the only community
// plugin, sets each period's switch, folder and format in its own settings
// tab, and drives the real adapter through every user flow the plugin has. Every expectation is compared against
// `expected.js`, which was computed by hand from the synthetic backup.
//
// Usage:  npm run acceptance [-- --keep]
//
// Safety: the run refuses to start unless its root is a disposable directory
// under the temp workspace, and a recording `fs` refuses any write outside it.

process.env.TZ = process.env.TZ || 'Asia/Riyadh';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const paths = require('./paths.js');
const fixture = require('./fixture.js');
const expected = require('./expected.js');
const { createObsidian, requirePlugin, El } = require('./obsidian-stub.js');
const { createDefaultSettings } = require('../../src/settings.ts');

const REPO = path.join(__dirname, '..', '..');
const PLUGIN_SOURCE = path.join(REPO, 'super-productive-time');
// The snapshot lives in the running plugin's own folder (ADR-0007). The old
// vault location is only ever seeded to prove it is ignored.
const SNAPSHOT_PATH = '.obsidian/plugins/super-productive-time/snapshot.json';
const OLD_VAULT_FOLDER = 'super-productive-time';
const OLD_VAULT_SNAPSHOT = `${OLD_VAULT_FOLDER}/snapshot.json`;
const START = '<!-- sp-hours:start -->';
const END = '<!-- sp-hours:end -->';

const PERIODS = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'];
const KEYS = {
  daily: '2026-12-14',
  weekly: '2026-W51',
  monthly: '2026-12',
  quarterly: '2026-Q4',
  yearly: '2026',
};
const FOLDER = fixture.FOLDERS;

// ---------------------------------------------------------------------------
// Check framework
// ---------------------------------------------------------------------------

const checks = [];
const facts = {};
const contexts = [];
let currentGroup = '';

function group(name) {
  currentGroup = name;
  console.log(`\n${name}`);
}

async function check(name, fn) {
  try {
    await fn();
    checks.push({ group: currentGroup, name, ok: true });
    console.log(`  ✔ ${name}`);
  } catch (error) {
    checks.push({ group: currentGroup, name, ok: false, error });
    const detail = String((error && error.message) || error)
      .split('\n')
      .map((line) => `      ${line}`)
      .join('\n');
    console.log(`  ✘ ${name}\n${detail}`);
  }
}

/** Runs `fn` and returns what it logged with console.error, as [context, message] pairs. */
async function captureErrors(fn) {
  const original = console.error;
  const logged = [];
  console.error = (context, error) => logged.push([context, error && error.message]);
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return logged;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, what = 'the expected outcome', timeout = 4000) {
  const started = Date.now();
  for (;;) {
    if (predicate()) return;
    if (Date.now() - started > timeout) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

/** Fails when user-facing text names one of the stable reason codes. */
function assertNoRawCodes(text, codes, where) {
  for (const code of codes) {
    assert.equal(text.includes(code), false, `${where} leaked the raw code ${code}`);
  }
}

/** Refreshes one note through the real command and waits for its Notice. */
async function refreshActiveNote(ctx, vaultPath) {
  ctx.harness.app.activeFile = ctx.harness.vault.getAbstractFileByPath(vaultPath);
  await ctx.command('refresh-this-note').callback();
  await waitFor(() => ctx.notes().length > 0, 'the refresh Notice');
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function blockOf(body) {
  return `${START}\n${body}\n${END}`;
}

/** The three byte ranges of a note around the hours block. */
function parts(text) {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  assert.notEqual(start, -1, 'the note should contain the start marker');
  assert.notEqual(end, -1, 'the note should contain the end marker');
  return {
    before: text.slice(0, start),
    inside: text.slice(start + START.length, end),
    after: text.slice(end + END.length),
  };
}

/** Where the plugin puts a new block: after frontmatter, or at the end. */
function frontmatterEnd(content) {
  const match = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(content);
  return match ? match[0].length : 0;
}

function expectedInsertion(content, body) {
  const split = frontmatterEnd(content);
  const before = content.slice(0, split);
  const after = content.slice(split);
  const block = blockOf(body);
  return after ? `${before}${block}\n\n${after}` : `${before}${block}\n`;
}

function markdownUnder(vaultRoot, folder) {
  const out = [];
  const walk = (directory, relative) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const nextRelative = relative ? `${relative}/${entry.name}` : entry.name;
      if (nextRelative.startsWith('.obsidian')) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(absolute, nextRelative);
      else if (entry.name.endsWith('.md') && (!folder || nextRelative.startsWith(`${folder}/`))) {
        out.push(nextRelative);
      }
    }
  };
  walk(vaultRoot, '');
  return out.sort();
}

function treeHash(vaultRoot, folders) {
  const hash = crypto.createHash('sha256');
  for (const folder of folders) {
    for (const file of markdownUnder(vaultRoot, folder)) {
      hash.update(file);
      hash.update(fs.readFileSync(path.join(vaultRoot, file)));
    }
  }
  return hash.digest('hex');
}

function copyDirectory(source, destination, gfs) {
  gfs.mkdirSync(destination, { recursive: true });
  for (const entry of gfs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) copyDirectory(from, to, gfs);
    else gfs.writeFileSync(to, gfs.readFileSync(from));
  }
}

function settingsText(element) {
  const texts = [];
  const walk = (node) => {
    if (!node) return;
    if (node.text) texts.push(node.text);
    for (const child of node.children || []) walk(child);
    for (const setting of node.settings || []) {
      texts.push(setting.name);
      if (setting.desc) texts.push(setting.desc);
      for (const component of setting.components || []) {
        if (component.text) texts.push(component.text);
      }
    }
  };
  walk(element);
  return texts;
}

function settingNamed(element, name) {
  return allSettings(element).find((setting) => setting.name === name);
}

function toggleOf(setting) {
  return setting.components.find((component) => component.kind === 'toggle');
}

function buttonOf(setting, text) {
  return setting.components.find((component) => component.kind === 'button' && component.text === text);
}

/** Every setting drawn anywhere under `element`, cards included, in drawing order. */
function allSettings(element) {
  const found = [...(element.settings || [])];
  for (const child of element.children || []) found.push(...allSettings(child));
  return found;
}

/** The settings of the card headed `heading` under `element`. */
function cardSettings(element, heading) {
  const [card] = element.findAll((el) => el.hasClass('setting-group') && el.group && el.group.heading === heading);
  assert.ok(card, `the page has a "${heading}" card`);
  return card.group.listEl.settings;
}

/** The settings tab's page tabs, in order. */
function pageTabs(tab) {
  return tab.containerEl.findAll((el) => el.hasClass('spt-page-tab'));
}

/** The page tab a person would click for `page`. */
function pageTab(tab, page) {
  const button = pageTabs(tab).find((candidate) => candidate.getAttribute('data-spt-page') === page);
  assert.ok(button, `the settings tab has a ${page} page tab`);
  return button;
}

/** The id of the page the tab shows now. */
function currentPage(tab) {
  const selected = pageTabs(tab).filter((button) => button.getAttribute('aria-selected') === 'true');
  assert.equal(selected.length, 1, 'exactly one page tab is selected');
  return selected[0].getAttribute('data-spt-page');
}

/** Opens Settings on the plugin's tab the way Obsidian does, then clicks to `page`. */
async function openSettings(tab, page = 'general') {
  tab.hide();
  tab.display();
  if (page !== 'general') await pageTab(tab, page).dispatch('click');
  return tab;
}

// ---------------------------------------------------------------------------
// The throwaway vault
// ---------------------------------------------------------------------------

/**
 * Builds one vault, installs the plugin the way a person installs it, and loads
 * the real adapter with the Obsidian stub.
 */
async function setup({
  runRoot,
  label,
  desktop = true,
  backup = 'base',
  preNotes = {},
  periods = fixture.periodSettings(),
  weekStart = OWNER_WEEK_START,
  configDir = '.obsidian',
}) {
  const root = path.join(runRoot, label);
  paths.assertDisposableRoot(root);
  const guard = paths.createWriteGuard([root]);
  const gfs = guard.fs;

  const vaultRoot = path.join(root, 'vault');
  const fakeHome = path.join(root, 'fake-home');
  const backupsDir = path.join(fakeHome, '.config', 'superProductivity', 'backups');
  const pluginDir = path.join(vaultRoot, configDir, 'plugins', 'super-productive-time');

  for (const directory of [vaultRoot, path.join(vaultRoot, configDir, 'plugins'), backupsDir]) {
    gfs.mkdirSync(directory, { recursive: true });
  }

  // Install exactly the folder a person would copy out of the repository.
  copyDirectory(PLUGIN_SOURCE, pluginDir, gfs);
  const manifest = JSON.parse(gfs.readFileSync(path.join(pluginDir, 'manifest.json'), 'utf8'));
  manifest.dir = `${configDir}/plugins/super-productive-time`;

  // Enable it the way Obsidian's community-plugins settings does. It is the
  // only community plugin in the vault.
  gfs.writeFileSync(
    path.join(vaultRoot, configDir, 'community-plugins.json'),
    `${JSON.stringify(['super-productive-time'], null, 2)}\n`,
  );

  const write = (vaultPath, text) => {
    const full = path.join(vaultRoot, vaultPath);
    gfs.mkdirSync(path.dirname(full), { recursive: true });
    gfs.writeFileSync(full, text, 'utf8');
  };

  for (const folder of Object.values(FOLDER)) {
    gfs.mkdirSync(path.join(vaultRoot, folder), { recursive: true });
  }
  write(fixture.UNRELATED_NOTE, fixture.UNRELATED_TEXT);
  for (const [vaultPath, text] of Object.entries(preNotes)) write(vaultPath, text);

  // The synthetic Super Productivity backups live in a fake home, so discovery
  // can be exercised without ever scanning the real one.
  const backupObject = fixture.BACKUP_BUILDERS[backup]();
  const backupName = fixture.BACKUP_NAMES[backup];
  gfs.writeFileSync(path.join(backupsDir, backupName), fixture.backupText(backupObject), 'utf8');

  const harness = createObsidian({
    vaultRoot,
    fakeHome,
    desktop,
    configDir,
    fs: gfs,
  });

  globalThis.window = { require: harness.windowRequire };

  const { default: PluginClass } = requirePlugin(pluginDir, harness.module);
  const plugin = new PluginClass(harness.app, manifest);
  await plugin.onload();
  await harness.runLayoutReady();

  // What the plugin loaded with, before the person touches its settings.
  const loaded = {
    settings: JSON.parse(JSON.stringify(plugin.settings)),
    dataJson: fs.existsSync(path.join(pluginDir, 'data.json')),
    notices: harness.notices.slice(),
  };
  if (periods) await configurePeriods(plugin, periods);
  if (periods && weekStart !== null) await configureWeekStart(plugin, weekStart);

  const ctx = {
    label,
    root,
    guard,
    gfs,
    vaultRoot,
    fakeHome,
    backupsDir,
    pluginDir,
    manifest,
    harness,
    plugin,
    desktop,
    read: (vaultPath) => gfs.readFileSync(path.join(vaultRoot, vaultPath), 'utf8'),
    write,
    exists: (vaultPath) => fs.existsSync(path.join(vaultRoot, vaultPath)),
    notes: () => harness.notices.slice(),
    lastNotice: () => harness.notices[harness.notices.length - 1],
    clearNotices: () => harness.notices.splice(0),
    mdFiles: (folder) => markdownUnder(vaultRoot, folder),
    periodPath: (period, key = KEYS[period]) => `${FOLDER[period]}/${key}.md`,
    command: (id) => plugin.commands.find((command) => command.id === id),
    loaded,
    /** The live per-period settings, as the settings tab edits them. */
    periodSettings: () => plugin.settings.periods,
    addBackup(variant) {
      const name = fixture.BACKUP_NAMES[variant];
      const build = fixture.BACKUP_BUILDERS[variant];
      gfs.writeFileSync(path.join(backupsDir, name), fixture.backupText(build()), 'utf8');
      return name;
    },
  };

  contexts.push(ctx);
  return ctx;
}

/**
 * Sets each period's switch, folder and filename format the way a person
 * does: through the controls of the plugin's own settings tab.
 */
async function configurePeriods(plugin, periods) {
  const tab = await openSettings(plugin.settingTabs[0], 'notes');
  for (const [period, config] of Object.entries(periods)) {
    // The folder and format boxes exist only while the period is on, so a
    // person turns it on, fills them in, and turns it off again if needed.
    if (!toggleOf(periodRow(tab, period)).value) await toggleOf(periodRow(tab, period)).change(true);
    const [folder, format] = textsOf(periodRow(tab, period));
    await folder.change(config.folder);
    await format.change(config.format);
    if (!config.enabled) await toggleOf(periodRow(tab, period)).change(false);
  }
}

/** A period's native row in the Notes page's "Where notes live" card. */
function periodRow(tab, period) {
  const row = cardSettings(tab.containerEl, 'Where notes live').find(
    (setting) => setting.name === PERIOD_HEADINGS[period],
  );
  assert.ok(row, `the Notes page has a ${period} row`);
  return row;
}

/** A row's text boxes, in order. */
function textsOf(setting) {
  return setting.components.filter((component) => component.kind === 'text');
}

/** The sections grid's table, or undefined when no period is on. */
function sectionsGrid(tab) {
  return tab.containerEl.findAll((el) => el.hasClass('spt-grid'))[0];
}

/** The grid's column headings after "Section". */
function gridColumns(tab) {
  const grid = sectionsGrid(tab);
  if (!grid) return [];
  return grid.findAll((el) => el.tagName === 'th' && el.getAttribute('scope') === 'col').slice(1).map((el) => el.text);
}

/** The grid checkbox for `section` in `period`'s column, if there is one. */
function gridBox(tab, period, section) {
  const grid = sectionsGrid(tab);
  if (!grid) return undefined;
  return grid.findAll(
    (el) =>
      el.tagName === 'input' &&
      el.getAttribute('data-spt-period') === period &&
      el.getAttribute('data-spt-section') === section,
  )[0];
}

/** Ticks or clears a grid checkbox the way a click does: the box changes, then `change` fires. */
async function setGridBox(tab, period, section, checked) {
  const box = gridBox(tab, period, section);
  assert.ok(box, `the grid has a ${section} box for ${period}`);
  box.checked = checked;
  await box.dispatch('change');
  await sleep(10);
}

/** The grey sample under `section` in the grid. */
function gridSample(tab, section) {
  const grid = sectionsGrid(tab);
  const row = grid.findAll((el) => el.tagName === 'tr').find((tr) =>
    tr.findAll((el) => el.tagName === 'input').some((box) => box.getAttribute('data-spt-section') === section) ||
    false,
  );
  assert.ok(row, `the grid has a ${section} row`);
  const [sample] = row.findAll((el) => el.hasClass('spt-grid-sample'));
  return sample ? sample.text : null;
}

/**
 * The owner-like week start every scenario uses unless it asks otherwise:
 * Sunday. `weekStart: null` keeps a fresh install's Monday.
 */
const OWNER_WEEK_START = 0;

/** The week-start dropdown of the plugin's settings tab. */
function weekStartDropdown(plugin) {
  const tab = plugin.settingTabs[0];
  tab.hide();
  tab.display();
  const setting = allSettings(tab.containerEl).find((candidate) => candidate.name === 'First day of the week');
  assert.ok(setting, 'the settings tab has a "First day of the week" setting');
  return setting.components.find((component) => component.kind === 'dropdown');
}

/** Picks the first day of the week the way a person does: in the settings tab. */
async function configureWeekStart(plugin, weekStart) {
  await weekStartDropdown(plugin).change(String(weekStart));
}

const PERIOD_HEADINGS = {
  daily: 'Daily notes',
  weekly: 'Weekly notes',
  monthly: 'Monthly notes',
  quarterly: 'Quarterly notes',
  yearly: 'Yearly notes',
};

/** Creates a periodic note the way another tool would: journal content, then the create event. */
async function createPeriodNote(ctx, period, key = KEYS[period]) {
  const options = ctx.periodSettings()[period];
  const journalText = fixture.noteContentFor(period, '2026-12-14', options.format);
  const vaultPath = ctx.periodPath(period, key);
  await ctx.harness.vault.create(vaultPath, journalText);
  return { vaultPath, preDecoration: journalText, text: ctx.read(vaultPath) };
}

// ---------------------------------------------------------------------------
// Scenario A — creation
// ---------------------------------------------------------------------------

async function scenarioA(runRoot) {
  group('Scenario A — a new note in each of the five periods');

  const ctx = await setup({ runRoot, label: 'a-creation' });

  await check('the plugin starts from defaults with no data.json written and no startup Notice', () => {
    assert.equal(ctx.loaded.dataJson, false);
    assert.deepEqual(ctx.loaded.settings, createDefaultSettings());
    assert.deepEqual(ctx.loaded.notices, []);
  });

  await check('it runs with no other community plugin installed', () => {
    assert.deepEqual(
      JSON.parse(ctx.read('.obsidian/community-plugins.json')),
      ['super-productive-time'],
    );
    assert.deepEqual(Object.keys(ctx.harness.app.plugins.manifests), ['super-productive-time']);
    assert.deepEqual(Object.keys(ctx.harness.app.plugins.plugins), []);
  });

  await check('the settings tab set every period and saved them to data.json', () => {
    const saved = JSON.parse(ctx.read('.obsidian/plugins/super-productive-time/data.json'));
    for (const [period, config] of Object.entries(fixture.periodSettings())) {
      const { enabled, folder, format } = saved.periods[period];
      assert.deepEqual({ enabled, folder, format }, config, period);
    }
  });

  await check('loading the plugin on desktop refreshes the derived snapshot without creating a note', () => {
    assert.equal(ctx.exists(SNAPSHOT_PATH), true, 'the load-time rebuild must write the snapshot');
    const snapshot = JSON.parse(ctx.read(SNAPSHOT_PATH));
    assert.equal(snapshot.sourceBackup, fixture.BACKUP_NAMES.base);
    assert.equal(Object.keys(snapshot.days).length, 6);
    for (const folder of Object.values(FOLDER)) {
      assert.equal(ctx.mdFiles(folder).length, 0, `${folder} must hold no note yet`);
    }
    assert.deepEqual(ctx.notes(), [], 'a successful load is silent');
    assert.equal(ctx.exists(OLD_VAULT_FOLDER), false, 'the load must not create a vault folder');
  });

  await check('all four commands are registered and the settings tab is constructed', async () => {
    assert.deepEqual(
      ctx.plugin.commands.map((command) => command.id),
      ['refresh-this-note', 'refresh-today', 'refresh-all', 'backfill'],
    );
    assert.deepEqual(
      ctx.plugin.commands.map((command) => command.name),
      [
        'Refresh tracked hours (this note)',
        'Refresh tracked hours (all periods for today)',
        'Refresh all periodic notes',
        'Backfill tracked hours',
      ],
    );
    assert.equal(ctx.plugin.settingTabs.length, 1);

    const tab = ctx.plugin.settingTabs[0];
    const text = await allPagesText(tab);
    for (const expectedText of [
      'Backups directory',
      'Detect',
      'Everything is set up',
      'Heading text',
      'Insertion point',
      'Where notes live',
      'Daily notes',
    ]) {
      assert.ok(text.includes(expectedText), `settings tab should show "${expectedText}"`);
    }
  });

  const created = {};

  for (const period of PERIODS) {
    const expectedPeriod = expected.periodsA[period];

    await check(`the ${period} note (${expectedPeriod.key}) gets the hand-computed block`, async () => {
      const note = await createPeriodNote(ctx, period);
      created[period] = note;

      const body = expectedPeriod.body;
      const outside = parts(note.text);
      assert.equal(outside.inside, `\n${body}\n`, 'the block body must match the hand computation');
      assert.equal(
        note.text,
        expectedInsertion(note.preDecoration, body),
        'the note must be the untouched journal plus the inserted block',
      );
      assert.match(ctx.lastNotice(), /added hours block/);
    });
  }

  await check('each period carries only its own sections', () => {
    const has = (period, needle) => created[period].text.includes(needle);
    assert.equal(has('daily', '**Tracked days:'), false, 'daily has no tracked-days item');
    assert.equal(has('daily', '| Week |'), false);
    assert.equal(has('daily', '| Month |'), false);
    assert.equal(has('weekly', '**Tracked days: 3 / 2**'), true);
    assert.equal(has('weekly', '| Week |'), false);
    assert.equal(has('weekly', '| Month |'), false);
    assert.equal(has('monthly', '**Tracked days: 5 / 14**'), true);
    assert.equal(has('monthly', '| Week |'), true);
    assert.equal(has('monthly', '| Month |'), false);
    assert.equal(has('quarterly', '| Month |'), true);
    assert.equal(has('quarterly', '| Week |'), false);
    assert.equal(has('yearly', '| Month |'), true);
    assert.equal(has('yearly', '| Week |'), false);
    assert.equal(has('yearly', 'Jan'), false, 'the 2027 day must not leak into the 2026 note');
  });

  await check('the journal text outside the block is intact byte for byte', () => {
    const daily = created.daily;
    assert.ok(daily.text.includes(fixture.JOURNAL_LINE));
    const split = frontmatterEnd(daily.preDecoration);
    assert.equal(parts(daily.text).before, daily.preDecoration.slice(0, split));
    assert.equal(parts(daily.text).after, `\n\n${daily.preDecoration.slice(split)}`);
    assert.equal(ctx.read(fixture.UNRELATED_NOTE), fixture.UNRELATED_TEXT);
  });

  await check('the snapshot written by the first render holds the six tracked days', () => {
    assert.equal(ctx.exists(SNAPSHOT_PATH), true);
    const snapshot = JSON.parse(ctx.read(SNAPSHOT_PATH));
    assert.equal(Object.keys(snapshot.days).length, 6);
    assert.equal(snapshot.sourceBackup, fixture.BACKUP_NAMES.base);
    assert.deepEqual(Object.keys(snapshot.days['2026-12-14']).sort(), [
      'Client | Portal',
      'Draw A Box',
      'Inbox',
    ]);
    assert.equal(ctx.exists(OLD_VAULT_FOLDER), false, 'rendering must not create a vault folder');
  });

  await check('the snapshot can be rebuilt on demand through the plugin', async () => {
    const before = JSON.parse(ctx.read(SNAPSHOT_PATH)).sourceBackup;
    ctx.addBackup('moreMonday');
    await ctx.plugin.rebuildSnapshot();

    const after = JSON.parse(ctx.read(SNAPSHOT_PATH));
    assert.notEqual(after.sourceBackup, before);
    assert.equal(after.sourceBackup, fixture.BACKUP_NAMES.moreMonday);
    assert.equal(ctx.exists(OLD_VAULT_FOLDER), false, 'a rebuild must not create a vault folder');
  });

  await check('a rebuild leaves the plugin data.json byte-identical', async () => {
    const dataPath = `${ctx.manifest.dir}/data.json`;
    await ctx.plugin.saveSettings();
    const before = ctx.read(dataPath);
    ctx.addBackup('moreMonday');
    await ctx.plugin.rebuildSnapshot();
    assert.equal(ctx.read(dataPath), before, 'the snapshot never goes into data.json');
    assert.equal(JSON.parse(before).snapshot, undefined);
  });

  facts.scenarioA = Object.fromEntries(
    PERIODS.map((period) => [period, expected.periodsA[period].totalHours]),
  );

  return ctx;
}

// ---------------------------------------------------------------------------
// Scenario B — refresh in place
// ---------------------------------------------------------------------------

async function scenarioB(runRoot) {
  group('Scenario B — refreshing an existing journal note in place');

  const ctx = await setup({ runRoot, label: 'b-refresh' });
  const dailyPath = ctx.periodPath('daily');
  const note = await createPeriodNote(ctx, 'daily');
  const before = parts(note.text);

  ctx.addBackup('moreMonday');
  ctx.clearNotices();

  const app = ctx.harness.app;
  app.activeFile = ctx.harness.vault.getAbstractFileByPath(dailyPath);

  await check('the refresh command reports a refreshed block', async () => {
    await ctx.command('refresh-this-note').callback();
    await waitFor(() => ctx.notes().length > 0, 'the refresh Notice');
    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: refreshed hours block in 2026-12-14 (snapshot just now).',
    );
  });

  let refreshed = null;

  await check('the numbers are current and match the hand computation', () => {
    refreshed = ctx.read(dailyPath);
    assert.equal(
      parts(refreshed).inside,
      `\n${expected.dailyAfterMoreTime.body}\n`,
      'the refreshed block must use the later backup',
    );
  });

  await check('the bytes outside the block are byte-identical', () => {
    const after = parts(refreshed);
    assert.equal(after.before, before.before);
    assert.equal(after.after, before.after);
    assert.ok(refreshed.includes(fixture.JOURNAL_LINE));
  });

  await check('a second refresh is idempotent and reports the note as up to date', async () => {
    ctx.clearNotices();
    await ctx.command('refresh-this-note').callback();
    await waitFor(() => ctx.notes().length > 0, 'the second refresh Notice');
    assert.equal(ctx.read(dailyPath), refreshed, 'a second refresh must change no byte');
    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: 2026-12-14 is already up to date (snapshot just now).',
    );
  });

  facts.scenarioB = {
    totalBefore: expected.daily.totalHours,
    totalAfter: expected.dailyAfterMoreTime.totalHours,
  };
}

// ---------------------------------------------------------------------------
// Scenario C — backfill on a subset
// ---------------------------------------------------------------------------

function staleWeeklyBlock() {
  return [
    '# Week 2026-W51',
    '',
    '<!-- sp-hours:start -->',
    '',
    '**Total: 1.00 h**',
    '',
    '<!-- sp-hours:end -->',
    '',
    'Stale numbers from before the import.',
    '',
  ].join('\n');
}

function markerlessJournal(prelude) {
  return `${prelude}\n`;
}

async function scenarioC(runRoot) {
  group('Scenario C — backfilling a subset of periods');

  const preNotes = {
    [ctx_path('daily', '2026-12-13')]: markerlessJournal(
      '---\ndate: 2026-12-13\n---\n\n# 2026-12-13\n\nA hand-written journal entry from the previous day.',
    ),
    [ctx_path('monthly', '2026-12')]: markerlessJournal(
      '# December\n\nMonth plan written by hand.',
    ),
    [ctx_path('yearly', '2026')]: markerlessJournal('# 2026\n\nYear review written by hand.'),
    [ctx_path('weekly', '2026-W51')]: staleWeeklyBlock(),
  };

  const ctx = await setup({ runRoot, label: 'c-backfill', preNotes });
  const folders = Object.values(FOLDER);

  await check('the plan promises the exact create/modify/skip counts', async () => {
    const plan = await ctx.plugin.engine.planBackfill();
    assert.equal(plan.summary, 'Creates 11 notes, modifies 3 notes');
    assert.deepEqual(plan.totals, { create: 11, modify: 3, skip: 1 });
    facts.scenarioC = { promised: plan.totals, summary: plan.summary };

    const byPeriod = Object.fromEntries(
      plan.rows.map((row) => [row.period, { create: row.create, modify: row.modify, skip: row.skip }]),
    );
    assert.deepEqual(byPeriod, {
      daily: { create: 5, modify: 1, skip: 0 },
      weekly: { create: 2, modify: 0, skip: 1 },
      monthly: { create: 1, modify: 1, skip: 0 },
      quarterly: { create: 2, modify: 0, skip: 0 },
      yearly: { create: 1, modify: 1, skip: 0 },
    });
  });

  let modal = null;

  await check('the real Backfill modal shows the same promise', async () => {
    await ctx.command('backfill').callback();
    await waitFor(() => ctx.harness.app.__modals.length > 0, 'the backfill modal');
    modal = ctx.harness.app.__modals[ctx.harness.app.__modals.length - 1];
    assert.equal(modal.opened, true);
    assert.equal(modal.contentEl.children[1].text, 'Creates 11 notes, modifies 3 notes');

    const dailyRow = settingNamed(modal.contentEl, 'Daily');
    assert.equal(dailyRow.desc, 'Creates 5 notes, modifies 1 note');
    const weeklyRow = settingNamed(modal.contentEl, 'Weekly');
    assert.equal(weeklyRow.desc, 'Creates 2 notes, modifies 0 notes, skips 1 note');
  });

  await check('the Backfill modal advises a vault backup and offers no template choice', () => {
    assert.equal(
      modal.contentEl.children[0].text,
      'Backfill creates and changes periodic notes in bulk. Back up your vault before you run it.',
    );
    for (const setting of modal.contentEl.settings) {
      assert.deepEqual(
        setting.components.filter((component) => component.kind === 'dropdown'),
        [],
        `${setting.name || 'footer'} has no dropdown`,
      );
    }
  });

  await check('the summary follows the toggles, down to zero with every row off', async () => {
    const summary = modal.contentEl.children[1];
    const labels = ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'Yearly'];
    const off = [
      'Creates 6 notes, modifies 2 notes',
      'Creates 4 notes, modifies 2 notes',
      'Creates 3 notes, modifies 1 note',
      'Creates 1 note, modifies 1 note',
      'Creates 0 notes, modifies 0 notes',
    ];
    for (const [index, label] of labels.entries()) {
      await toggleOf(settingNamed(modal.contentEl, label)).change(false);
      assert.equal(summary.text, off[index], `after switching ${label} off`);
    }

    const footer = modal.contentEl.settings[modal.contentEl.settings.length - 1];
    assert.notEqual(buttonOf(footer, 'Backfill').disabled, true, 'Backfill stays enabled');

    for (const label of labels) {
      await toggleOf(settingNamed(modal.contentEl, label)).change(true);
    }
    assert.equal(summary.text, 'Creates 11 notes, modifies 3 notes', 'every row back on');
  });

  await check('confirming a subset writes exactly the promised counts', async () => {
    // Keep only daily and monthly, as a person unchecking the other rows would.
    for (const label of ['Weekly', 'Quarterly', 'Yearly']) {
      const row = settingNamed(modal.contentEl, label);
      await toggleOf(row).change(false);
    }
    assert.equal(modal.contentEl.children[1].text, 'Creates 6 notes, modifies 2 notes');

    const footer = modal.contentEl.settings[modal.contentEl.settings.length - 1];
    ctx.clearNotices();
    await buttonOf(footer, 'Backfill').click();
    await waitFor(() => ctx.notes().some((notice) => notice.includes('backfill created')), 'the backfill Notice');

    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: backfill created 6 notes, modified 2 notes, skipped 0 notes (snapshot just now).',
    );
    facts.scenarioC.executed = { created: 6, modified: 2, skipped: 0 };
  });

  await check('a created daily note contains only the block', () => {
    const text = ctx.read(ctx_path('daily', '2026-12-14'));
    assert.equal(text, `${blockOf(expected.daily.body)}\n`);
  });

  await check('a created monthly note contains only the block', () => {
    const text = ctx.read(ctx_path('monthly', '2027-01'));
    assert.equal(text, `${blockOf(expected.monthlyJanuary2027.body)}\n`);
  });

  await check('an existing note is modified by insertion, keeping its journal byte for byte', () => {
    const text = ctx.read(ctx_path('monthly', '2026-12'));
    const original = markerlessJournal('# December\n\nMonth plan written by hand.');
    assert.equal(
      text,
      expectedInsertion(original, expected.monthly.body),
      'only the block and its separators may be added',
    );
    assert.ok(text.endsWith(original), 'the hand-written text must be untouched');
    assert.ok(text.startsWith(START), 'the block is inserted at the top of a note without frontmatter');
  });

  await check('a note that already had a block is left alone', () => {
    assert.equal(ctx.read(ctx_path('weekly', '2026-W51')), staleWeeklyBlock());
  });

  await check('running the same selection again writes nothing', async () => {
    const before = treeHash(ctx.vaultRoot, folders);
    ctx.clearNotices();
    const result = await ctx.plugin.engine.executeBackfill([
      'daily',
      'monthly',
    ]);
    assert.equal(
      result.notice,
      'Super Productive Time: backfill created 0 notes, modified 0 notes, skipped 8 notes (snapshot just now).',
    );
    assert.equal(treeHash(ctx.vaultRoot, folders), before, 'nothing may be written');
    facts.scenarioC.repeat = { created: 0, modified: 0, skipped: 8 };
  });

  await check('the rest of history fills in, and then a full plan skips everything', async () => {
    const plan = await ctx.plugin.engine.planBackfill();
    assert.deepEqual(plan.totals, { create: 5, modify: 1, skip: 9 });

    const rest = plan.rows
      .filter((row) => row.usable)
      .map((row) => row.period);
    ctx.clearNotices();
    const filled = await ctx.plugin.engine.executeBackfill(rest);
    assert.equal(
      filled.notice,
      'Super Productive Time: backfill created 5 notes, modified 1 note, skipped 9 notes (snapshot just now).',
    );

    const complete = await ctx.plugin.engine.planBackfill();
    assert.equal(complete.summary, 'Creates 0 notes, modifies 0 notes');
    assert.deepEqual(complete.totals, { create: 0, modify: 0, skip: 15 });

    const before = treeHash(ctx.vaultRoot, folders);
    await ctx.plugin.engine.executeBackfill(rest);
    assert.equal(treeHash(ctx.vaultRoot, folders), before, 'a completed backfill writes nothing');
    facts.scenarioC.complete = complete.totals;
  });
}

function ctx_path(period, key) {
  return `${FOLDER[period]}/${key}.md`;
}

// ---------------------------------------------------------------------------
// Scenario D — bulk refresh
// ---------------------------------------------------------------------------

async function scenarioD(runRoot) {
  group('Scenario D — refreshing every periodic note');

  const ctx = await setup({ runRoot, label: 'd-bulk-refresh' });
  const folders = Object.values(FOLDER);

  await check('all fifteen periodic notes exist before the refresh', async () => {
    const plan = await ctx.plugin.engine.planBackfill();
    const selection = plan.rows
      .filter((row) => row.usable)
      .map((row) => row.period);
    const result = await ctx.plugin.engine.executeBackfill(selection);
    assert.equal(result.created, 15);
    assert.equal(ctx.mdFiles().filter((file) => PERIODS.some((p) => file.startsWith(`${FOLDER[p]}/`))).length, 15);
  });

  const dailyPath = ctx.periodPath('daily');
  const dailyBefore = ctx.read(dailyPath);
  const outsideBefore = parts(dailyBefore);
  const countBefore = ctx.mdFiles().length;

  ctx.addBackup('later');

  await check('"refresh all periods for today" reports five notes', async () => {
    ctx.clearNotices();
    await ctx.command('refresh-today').callback();
    await waitFor(() => ctx.notes().length > 0, 'the refresh-today Notice');
    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: refreshed 5 periodic notes for today (snapshot just now).',
    );
    facts.scenarioD = { today: 5 };
  });

  await check('today\'s refresh updates the week, month, quarter and year in place', () => {
    const weekly = ctx.read(ctx.periodPath('weekly'));
    const monthly = ctx.read(ctx.periodPath('monthly'));
    const quarterly = ctx.read(ctx.periodPath('quarterly'));
    const yearly = ctx.read(ctx.periodPath('yearly'));
    assert.ok(weekly.includes(`**Total: ${expected.afterLaterDay.week.totalHours.toFixed(2)} h**`));
    assert.ok(monthly.includes(`**Total: ${expected.afterLaterDay.month.totalHours.toFixed(2)} h**`));
    assert.ok(quarterly.includes(`**Total: ${expected.afterLaterDay.quarter.totalHours.toFixed(2)} h**`));
    assert.ok(yearly.includes(`**Total: ${expected.afterLaterDay.year.totalHours.toFixed(2)} h**`));
    assert.equal(ctx.read(dailyPath), dailyBefore, 'a day without new time is unchanged');
  });

  await check('"refresh all periodic notes" reports fifteen and creates nothing', async () => {
    ctx.clearNotices();
    await ctx.command('refresh-all').callback();
    await waitFor(() => ctx.notes().length > 0, 'the refresh-all Notice');
    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: refreshed 15 periodic notes (snapshot just now).',
    );
    assert.equal(ctx.mdFiles().length, countBefore, 'no note may be created');
    assert.equal(ctx.exists(ctx.periodPath('daily', '2026-12-16')), false, 'no daily note appears');
    facts.scenarioD.all = 15;
  });

  await check('the journal text outside the block is still byte-identical', () => {
    const after = parts(ctx.read(dailyPath));
    assert.equal(after.before, outsideBefore.before);
    assert.equal(after.after, outsideBefore.after);
    assert.equal(ctx.read(fixture.UNRELATED_NOTE), fixture.UNRELATED_TEXT);
  });
}

// ---------------------------------------------------------------------------
// Scenario E — mobile
// ---------------------------------------------------------------------------

async function scenarioE(runRoot) {
  group('Scenario E — a phone with no filesystem');

  const ctx = await setup({ runRoot, label: 'e-mobile', desktop: false });

  await check('loading the plugin on mobile writes no snapshot and opens no filesystem', () => {
    assert.equal(ctx.harness.fsOpens.includes('fs'), false);
    assert.equal(ctx.exists(SNAPSHOT_PATH), false);
  });

  await check('a new note with no snapshot is left unchanged and says none has arrived', async () => {
    const note = await createPeriodNote(ctx, 'daily', '2026-12-14');
    assert.equal(note.text, note.preDecoration, 'nothing may be added without renderable data');
    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: no hours snapshot has reached this device; nothing was written. ' +
        'Turn on plugin-folder sync on this device and wait for sync, then try again.',
    );
    assert.equal(ctx.exists(SNAPSHOT_PATH), false, 'mobile must not write a snapshot');
  });

  await check('a mobile refresh with an existing block and no snapshot is left unchanged and says none has arrived', async () => {
    const dailyPath = ctx.periodPath('daily', '2026-12-14');
    // A block written by an earlier version, before sync brought a snapshot.
    ctx.write(dailyPath, `${START}\n## Tracked hours\n\nNo tracked time.\n${END}\n\n${ctx.read(dailyPath)}`);
    const before = ctx.read(dailyPath);
    ctx.harness.app.activeFile = ctx.harness.vault.getAbstractFileByPath(dailyPath);
    ctx.clearNotices();
    await ctx.command('refresh-this-note').callback();
    await waitFor(() => ctx.notes().length > 0, 'the mobile no-snapshot Notice');
    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: no hours snapshot has reached this device; nothing was written. ' +
        'Turn on plugin-folder sync on this device and wait for sync, then try again.',
    );
    assert.equal(ctx.read(dailyPath), before, 'the existing block must survive byte for byte');
    assert.equal(ctx.exists(SNAPSHOT_PATH), false, 'mobile must still write no snapshot');
  });

  await check('a snapshot left at the old vault path is never read: mobile reports no snapshot', async () => {
    ctx.seedsOldVaultSnapshot = true;
    ctx.write(
      OLD_VAULT_SNAPSHOT,
      `${JSON.stringify({
        generatedAt: '2026-12-12T08:00:00+03:00',
        sourceBackup: '2026-12-12_080000.json',
        days: { '2026-12-15': { 'Draw A Box': 7200000 } },
      })}\n`,
    );
    const { snapshot: status } = await ctx.plugin.engine.setupHealth();
    assert.equal(status.available, false);
    assert.equal(status.reason, 'no-snapshot');
    assert.equal(status.path, SNAPSHOT_PATH);
    const text = await panelText(ctx.plugin.settingTabs[0]);
    assert.ok(
      text.includes(
        'There is no snapshot yet, so no note gets an hours block. It arrives through plugin-folder sync.',
      ),
    );

    ctx.clearNotices();
    const note = await createPeriodNote(ctx, 'daily', '2026-12-15');
    assert.equal(note.text, note.preDecoration, 'the old vault snapshot must not be rendered');
    assert.equal(ctx.exists(OLD_VAULT_SNAPSHOT), true, 'the old vault snapshot is never deleted');
    ctx.gfs.rmSync(path.join(ctx.vaultRoot, OLD_VAULT_FOLDER), { recursive: true });
    ctx.gfs.rmSync(path.join(ctx.vaultRoot, note.vaultPath));
  });

  await check('with a synced snapshot, mobile renders its numbers and reports the age', async () => {
    ctx.write(
      SNAPSHOT_PATH,
      `${JSON.stringify(
        {
          generatedAt: '2026-12-12T08:00:00+03:00',
          sourceBackup: '2026-12-12_080000.json',
          days: { '2026-12-15': { 'Draw A Box': 7200000 } },
        },
        null,
        2,
      )}\n`,
    );

    ctx.clearNotices();
    const note = await createPeriodNote(ctx, 'daily', '2026-12-15');
    assert.equal(parts(note.text).inside, '\n## Tracked hours\n\n**Total: 2.00 h**\n\n| Project | Hours | Share |\n| :--- | ---: | ---: |\n| Draw A Box | 2.00 h | 100% |\n');
    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: added hours block to 2026-12-15 (snapshot 2 days old).',
    );
    assert.equal(ctx.harness.fsOpens.includes('fs'), false);
  });

  await check('a note that arrives with markers is never rewritten on create', async () => {
    const stale = [
      '---',
      'date: 2026-12-16',
      '---',
      '',
      '<!-- sp-hours:start -->',
      '',
      '**Total: 41.00 h**',
      '',
      '<!-- sp-hours:end -->',
      '',
      'Arrived from sync.',
      '',
    ].join('\n');
    const vaultPath = ctx.periodPath('daily', '2026-12-16');
    const file = await ctx.harness.vault.create(vaultPath, stale);
    assert.ok(file);
    assert.equal(ctx.read(vaultPath), stale, 'every byte must survive');
  });
}

// ---------------------------------------------------------------------------
// Scenario F — a note with two hours blocks is refused
// ---------------------------------------------------------------------------

/**
 * Two complete hours blocks in one note, as a paste or a bad merge leaves
 * them. The second start marker is on line 15; the plugin must name that line
 * rather than choose the first pair.
 */
function duplicateHoursBlocks() {
  return [
    '---',
    'date: 2026-12-14',
    '---',
    '',
    '# 2026-12-14',
    '',
    'A journal line before the blocks.',
    '',
    START,
    '',
    '**Total: 1.00 h**',
    '',
    END,
    '',
    START,
    '',
    '**Total: 99.00 h**',
    '',
    END,
    '',
    'Wrote this line by hand after the blocks.',
    '',
  ].join('\n');
}

const AMBIGUOUS_LINE = 15;

async function scenarioF(runRoot) {
  group('Scenario F — a note with two hours blocks is refused');

  const ctx = await setup({ runRoot, label: 'f-ambiguous' });
  const dailyPath = ctx.periodPath('daily');
  const content = duplicateHoursBlocks();
  const noteFile = path.join(ctx.vaultRoot, dailyPath);

  await check('the note arrives with two complete hours blocks, byte for byte', async () => {
    const file = await ctx.harness.vault.create(dailyPath, content);
    assert.ok(file);
    assert.equal(ctx.read(dailyPath), content, 'creating the note must not rewrite it');
  });

  const app = ctx.harness.app;
  app.activeFile = ctx.harness.vault.getAbstractFileByPath(dailyPath);
  ctx.clearNotices();
  const writesBefore = ctx.guard.writes.filter((written) => written === noteFile).length;

  await check('refresh refuses the duplicate blocks and names the conflicting line', async () => {
    await ctx.command('refresh-this-note').callback();
    await waitFor(() => ctx.notes().length > 0, 'the ambiguity Notice');
    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: the hours markers are ambiguous: more than one start marker was ' +
        `found (line ${AMBIGUOUS_LINE}). Leave one start marker and one end marker, then try ` +
        'again; nothing was written.',
    );
    facts.scenarioF = { line: AMBIGUOUS_LINE };
  });

  await check('the refused note is byte-identical and was never written', () => {
    assert.equal(ctx.read(dailyPath), content, 'a refusal leaves every byte alone');
    assert.equal(
      ctx.guard.writes.filter((written) => written === noteFile).length,
      writesBefore,
      'the note must not be handed to a write',
    );
    assert.equal(content.split(START).length - 1, 2, 'both start markers survive');
    assert.equal(content.split(END).length - 1, 2, 'both end markers survive');
  });
}

// ---------------------------------------------------------------------------
// Scenario G — actionable recognition notices
// ---------------------------------------------------------------------------

/** The triggering vault: Daily on with no folder, every other period off. */
function recognitionPeriods() {
  return {
    daily: { enabled: true, format: 'YYYY-MM-DD', folder: '' },
    weekly: { enabled: false, format: 'gggg-[W]ww', folder: '' },
    monthly: { enabled: false, format: 'YYYY-MM', folder: '' },
    quarterly: { enabled: false, format: 'YYYY-[Q]Q', folder: '' },
    yearly: { enabled: false, format: 'YYYY', folder: '' },
  };
}

/** Puts these switches, folders and formats into the live settings, as the tab would. */
function setPeriods(ctx, periods) {
  for (const [period, config] of Object.entries(periods)) {
    Object.assign(ctx.periodSettings()[period], config);
  }
}

const GENERIC_NOT_READY =
  "Super Productive Time: this note isn't a periodic note because no periodic notes are set " +
  'up. Turn on the periods you use and set their folders and filename formats in Super ' +
  'Productive Time settings; nothing was written.';

async function scenarioG(runRoot) {
  group('Scenario G — actionable recognition notices');

  const triggerPath = `${FOLDER.daily}/2026-12-15.md`;
  const triggerText = '# 2026-12-15\n\nA daily note written by hand.\n';
  const ctx = await setup({
    runRoot,
    label: 'g-recognition',
    periods: recognitionPeriods(),
    preNotes: { [triggerPath]: triggerText },
  });
  ctx.clearNotices();

  await check('the triggering case names the missing Daily folder and writes nothing', async () => {
    await refreshActiveNote(ctx, triggerPath);
    assert.equal(
      ctx.lastNotice(),
      "Super Productive Time: no Daily folder is set. " +
        'Set the Daily folder in Super Productive Time settings; nothing was written.',
    );
    assert.equal(ctx.read(triggerPath), triggerText);
  });

  await check('a period switched off in this plugin points at this plugin settings', async () => {
    setPeriods(ctx, { daily: { enabled: false, folder: FOLDER.daily } });
    await refreshActiveNote(ctx, triggerPath);
    assert.equal(
      ctx.lastNotice(),
      "Super Productive Time: Daily is switched off. " +
        'Turn Daily on in Super Productive Time settings; nothing was written.',
    );
    assert.equal(ctx.read(triggerPath), triggerText);
  });

  await check('a note whose period kind cannot be inferred gets the generic guidance', async () => {
    // Return to a vault where Daily is the only period on and it has no
    // folder, so no period is set up.
    setPeriods(ctx, recognitionPeriods());

    const journalPath = 'Journal/entry.md';
    const journalText = 'A journal entry.\n';
    ctx.write(journalPath, journalText);
    await refreshActiveNote(ctx, journalPath);
    assert.equal(ctx.lastNotice(), GENERIC_NOT_READY);
    assert.equal(ctx.read(journalPath), journalText);
  });

  await check('a basename matching several period kinds falls back to the generic message', async () => {
    const ambiguousPath = 'Journal/2026-12.md';
    const ambiguousText = 'A note.\n';
    ctx.write(ambiguousPath, ambiguousText);
    setPeriods(ctx, { daily: { format: 'YYYY-MM' }, monthly: { format: 'YYYY-MM' } });
    await refreshActiveNote(ctx, ambiguousPath);
    assert.equal(ctx.lastNotice(), GENERIC_NOT_READY);
    assert.equal(ctx.read(ambiguousPath), ambiguousText);
  });

  await check('a note outside the folders names the inferred Daily folder', async () => {
    // Put the settings back the way a configured vault looks, then open a
    // daily-shaped note somewhere outside every period folder.
    setPeriods(ctx, fixture.periodSettings());
    const outsidePath = 'Journal/2026-12-14.md';
    const outsideText = 'Outside every period folder.\n';
    ctx.write(outsidePath, outsideText);
    await refreshActiveNote(ctx, outsidePath);
    assert.equal(
      ctx.lastNotice(),
      "Super Productive Time: this Daily note isn't inside the Daily folder. " +
        'Move it into the Daily folder or change the Daily folder in Super ' +
        'Productive Time settings; nothing was written.',
    );
    assert.equal(ctx.read(outsidePath), outsideText);
  });

  await check('a wrong title in one period folder names that filename format', async () => {
    const nearMissPath = `${FOLDER.daily}/2026-12-14-extra.md`;
    const nearMissText = 'A near miss.\n';
    ctx.write(nearMissPath, nearMissText);
    await refreshActiveNote(ctx, nearMissPath);
    assert.equal(
      ctx.lastNotice(),
      "Super Productive Time: this note's title doesn't match the " +
        'Daily filename format (YYYY-MM-DD). Rename the note to match that format or change the ' +
        'format in Super Productive Time settings; nothing was written.',
    );
    assert.equal(ctx.read(nearMissPath), nearMissText);
  });

  await check('no recognition notice exposes an internal reason code', () => {
    const notices = ctx.notes().join('\n');
    for (const code of [
      'no-usable-period',
      'not-in-period-folder',
      'title-does-not-match-format',
      'not-a-markdown-note',
      'empty-folder',
      'disabled-in-settings',
    ]) {
      assert.equal(notices.includes(code), false, `a Notice leaked the code ${code}`);
    }
    facts.scenarioG = { notices: ctx.notes().length };
  });
}

// ---------------------------------------------------------------------------
// Scenario H — actionable bulk refresh notices
// ---------------------------------------------------------------------------

/** Every period switched off, so nothing is set up. */
function noPeriodsReady() {
  const options = recognitionPeriods();
  for (const entry of Object.values(options)) {
    entry.enabled = false;
    entry.folder = '';
  }
  return options;
}

async function scenarioH(runRoot) {
  group('Scenario H — actionable bulk refresh notices');

  const dailyPath = `${FOLDER.daily}/2026-12-14.md`;
  const dailyText = '# 2026-12-14\n\nA daily note.\n';

  await check('bulk refresh with no periods ready gives the generic guidance and writes nothing', async () => {
    const ctx = await setup({
      runRoot,
      label: 'h-no-periods',
      periods: noPeriodsReady(),
      preNotes: { [dailyPath]: dailyText },
    });
    const before = treeHash(ctx.vaultRoot, Object.values(FOLDER));

    ctx.clearNotices();
    await ctx.command('refresh-all').callback();
    await waitFor(() => ctx.notes().length > 0, 'the no-periods-ready Notice');

    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: no periodic notes are set up. Turn on the periods you use and ' +
        'set their folders and filename formats in Super Productive Time settings; nothing was written.',
    );
    assert.equal(treeHash(ctx.vaultRoot, Object.values(FOLDER)), before);
    assert.equal(ctx.read(dailyPath), dailyText);
  });

  await check('bulk refresh on a fresh install asks for folders and writes nothing', async () => {
    const ctx = await setup({
      runRoot,
      label: 'h-fresh-install',
      periods: null,
      preNotes: { [dailyPath]: dailyText },
    });
    const before = treeHash(ctx.vaultRoot, Object.values(FOLDER));

    ctx.clearNotices();
    await ctx.command('refresh-all').callback();
    await waitFor(() => ctx.notes().length > 0, 'the not-set-up Notice');

    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: no periodic notes are set up. Turn on the periods you use and ' +
        'set their folders and filename formats in Super Productive Time settings; nothing was written.',
    );
    assert.equal(treeHash(ctx.vaultRoot, Object.values(FOLDER)), before);
    assert.equal(ctx.read(dailyPath), dailyText);
  });

  await check('a summary with failed notes keeps their names and says to refresh them individually', async () => {
    const ambiguous = [
      '---',
      'tags: [daily]',
      '---',
      '# 2026-12-14',
      '',
      START,
      'first block',
      START,
      'duplicate start',
      END,
      '',
    ].join('\n');
    const weeklyPath = ctx_path('weekly', '2026-W51');
    const ctx = await setup({
      runRoot,
      label: 'h-bulk-failures',
      preNotes: { [dailyPath]: ambiguous, [weeklyPath]: '# 2026-W51\n\nA weekly note.\n' },
    });

    ctx.clearNotices();
    await ctx.command('refresh-all').callback();
    await waitFor(() => ctx.notes().length > 0, 'the partial-failure Notice');

    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: refreshed 1 periodic note (snapshot just now); 1 note could not ' +
        'be refreshed: 2026-12-14. Refresh those notes individually for details.',
    );
    assert.equal(ctx.read(dailyPath), ambiguous, 'the failed note is left byte-identical');
    assert.ok(ctx.read(weeklyPath).includes(START), 'the healthy note is refreshed');
  });
}

// ---------------------------------------------------------------------------
// Scenario I — actionable marker and snapshot notices
// ---------------------------------------------------------------------------

/**
 * Notes the strict marker contract must refuse. Each one keeps its line
 * numbers and tells the person how to repair it, and never gets written.
 */
const MARKER_CASES = [
  {
    name: 'a duplicate start marker asks for one marker pair',
    key: '2026-12-13',
    text: [
      '# 2026-12-13',
      '',
      START,
      '',
      '**Total: 1.00 h**',
      '',
      END,
      '',
      START,
      '',
      '**Total: 9.00 h**',
      '',
      END,
      '',
    ].join('\n'),
    notice:
      'Super Productive Time: the hours markers are ambiguous: more than one start marker was ' +
      'found (line 9). Leave one start marker and one end marker, then try again; nothing was written.',
  },
  {
    name: 'a start marker without an end marker says where to add one',
    key: '2026-12-12',
    text: ['# 2026-12-12', '', START, 'stale numbers', ''].join('\n'),
    notice:
      'Super Productive Time: the hours markers are incomplete: the start marker on line 3 has ' +
      'no end marker. Add an end marker after it, then try again; nothing was written.',
  },
  {
    name: 'an end marker without a start marker says where to add one',
    key: '2026-12-11',
    text: ['# 2026-12-11', '', END, ''].join('\n'),
    notice:
      'Super Productive Time: the hours markers are incomplete: the end marker on line 3 has ' +
      'no start marker. Add a start marker before it, then try again; nothing was written.',
  },
  {
    name: 'reversed markers keep both line numbers and say which comes first',
    key: '2026-12-10',
    text: ['# 2026-12-10', '', END, '', 'Middle.', '', START, ''].join('\n'),
    notice:
      'Super Productive Time: the hours markers are out of order: the end marker on line 3 ' +
      'comes before the start marker on line 7. Put the start marker before the end marker, ' +
      'then try again; nothing was written.',
  },
  {
    name: 'unclosed frontmatter says to close it with ---',
    key: '2026-12-09',
    text: ['---', 'date: 2026-12-09', '', '# 2026-12-09', ''].join('\n'),
    notice:
      'Super Productive Time: the YAML frontmatter starting on line 1 is not closed. Close it ' +
      'with ---, then try again; nothing was written.',
  },
];

async function scenarioI(runRoot) {
  group('Scenario I — actionable marker and snapshot notices');

  const preNotes = Object.fromEntries(
    MARKER_CASES.map((fixture) => [ctx_path('daily', fixture.key), fixture.text]),
  );
  preNotes[ctx_path('daily', '2026-12-14')] = '# 2026-12-14\n\nA daily note.\n';

  const ctx = await setup({ runRoot, label: 'i-marker-snapshot', preNotes });
  for (const fixture of MARKER_CASES) {
    await check(fixture.name, async () => {
      const vaultPath = ctx_path('daily', fixture.key);
      const noteFile = path.join(ctx.vaultRoot, vaultPath);
      const writesBefore = ctx.guard.writes.filter((written) => written === noteFile).length;

      ctx.clearNotices();
      await refreshActiveNote(ctx, vaultPath);

      assert.equal(ctx.lastNotice(), fixture.notice);
      assert.equal(ctx.read(vaultPath), fixture.text, 'a refusal leaves every byte alone');
      assert.equal(
        ctx.guard.writes.filter((written) => written === noteFile).length,
        writesBefore,
        'a refused note is never written',
      );
    });
  }

  await check('desktop create with no readable backup asks for the folder or Detect', async () => {
    ctx.gfs.rmSync(path.join(ctx.vaultRoot, SNAPSHOT_PATH), { force: true });
    // The folder stays readable, so the plugin has a capability to report on,
    // but no backup inside it parses as Super Productivity data.
    ctx.gfs.writeFileSync(
      path.join(ctx.backupsDir, fixture.BACKUP_NAMES.base),
      '{ not a backup',
      'utf8',
    );
    ctx.clearNotices();

    const note = await createPeriodNote(ctx, 'daily', '2026-12-08');

    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: no readable Super Productivity backup was found; nothing was ' +
        'written. Choose your backup folder in Super Productive Time settings or use Detect, ' +
        'then try again.',
    );
    assert.equal(note.text, note.preDecoration, 'the note was left unchanged');
    assert.equal(ctx.exists(SNAPSHOT_PATH), false, 'no snapshot can be built without a backup');
  });

  await check('desktop refresh with no snapshot gives the same cause and fix', async () => {
    const dailyPath = ctx.periodPath('daily', '2026-12-14');
    const before = ctx.read(dailyPath);

    ctx.clearNotices();
    await refreshActiveNote(ctx, dailyPath);

    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: no readable Super Productivity backup was found; nothing was ' +
        'written. Choose your backup folder in Super Productive Time settings or use Detect, ' +
        'then try again.',
    );
    assert.equal(ctx.read(dailyPath), before, 'the note was left unchanged');
    facts.scenarioI = { markerCases: MARKER_CASES.length };
  });
}

// ---------------------------------------------------------------------------
// Scenario J — actionable settings status panel
// ---------------------------------------------------------------------------

async function panelText(tab) {
  await openSettings(tab);
  await sleep(25);
  return settingsText(tab.containerEl);
}

/** The text of one settings page, freshly opened. */
async function pageText(tab, page) {
  if (page === 'general') return panelText(tab);
  await openSettings(tab, page);
  return settingsText(tab.containerEl);
}

/** The text of all three settings pages. */
async function allPagesText(tab) {
  const texts = [];
  for (const page of ['general', 'notes', 'display']) texts.push(...(await pageText(tab, page)));
  return texts;
}

/** The setup health card's problem lines, as shown. */
function healthProblems(tab) {
  return tab.containerEl
    .findAll((el) => el.hasClass('spt-health-problem-text'))
    .map((el) => el.text);
}

/** The setup health card's headline, or null when General shows none. */
function healthHeadline(tab) {
  const [headline] = tab.containerEl.findAll((el) => el.hasClass('spt-health-headline'));
  return headline ? headline.text : null;
}

/** Each period chip's accessible name, in order. */
function healthChips(tab) {
  return tab.containerEl
    .findAll((el) => el.hasClass('spt-health-chip'))
    .map((el) => el.getAttribute('aria-label'));
}

/** The setup health button labelled `label`, beside the problem it fixes. */
function healthButton(tab, label) {
  return tab.containerEl.findAll(
        (el) => el.tagName === 'button' && el.hasClass('spt-health-problem-button') && el.text === label,
      )[0];
}

async function scenarioJ(runRoot) {
  group('Scenario J — the setup health card on General');

  const periods = fixture.periodSettings();
  periods.weekly.folder = '';
  periods.monthly.enabled = false;
  periods.quarterly.enabled = false;
  periods.yearly.format = '';

  const ctx = await setup({ runRoot, label: 'j-setup-health', periods });
  const tab = ctx.plugin.settingTabs[0];

  await check('every problem is listed with the action that fixes it, under one headline', async () => {
    await panelText(tab);
    assert.equal(healthHeadline(tab), '2 things need attention');
    assert.deepEqual(healthProblems(tab), [
      'Weekly notes are on but have no folder, so none is written.',
      'Yearly notes are on but none is written: no Yearly filename format is set.',
    ]);
    assert.ok(healthButton(tab, 'Set folder'), 'Set folder sits beside the folder problem');
    assert.ok(healthButton(tab, 'Set format'), 'Set format sits beside the format problem');
    const badge = pageTab(tab, 'general').findAll((el) => el.hasClass('spt-page-tab-badge'))[0];
    assert.equal(badge.text, '2', "General's tab counts the problems");
  });

  await check('each period shows as set up, off or without a folder', async () => {
    await panelText(tab);
    assert.deepEqual(healthChips(tab), [
      'Daily notes: Set up. Edit.',
      'Weekly notes: No folder. Edit.',
      'Monthly notes: Off. Edit.',
      'Quarterly notes: Off. Edit.',
      'Yearly notes: Check format. Edit.',
    ]);
  });

  await check('Set folder lands on Notes with that period\'s folder box focused', async () => {
    await panelText(tab);
    El.activeElement = null;
    await healthButton(tab, 'Set folder').dispatch('click');
    assert.equal(currentPage(tab), 'notes');
    assert.ok(El.activeElement, 'a control has focus');
    assert.equal(El.activeElement.getAttribute('data-spt-folder'), 'weekly');
  });

  await check('a Check format chip lands on Notes with that period\'s format box focused', async () => {
    await openSettings(tab, 'general');
    await panelText(tab);
    El.activeElement = null;
    const chip = tab.containerEl.findAll(
      (el) => el.hasClass('spt-health-chip') && el.getAttribute('aria-label') === 'Yearly notes: Check format. Edit.',
    )[0];
    await chip.dispatch('click');
    assert.equal(currentPage(tab), 'notes');
    assert.ok(El.activeElement, 'a control has focus');
    assert.equal(El.activeElement.getAttribute('data-spt-format'), 'yearly');
  });

  await check('setting a folder in the tab applies to the next operation without reload', async () => {
    const weeklyPath = `${FOLDER.weekly}/2026-W51.md`;
    ctx.write(weeklyPath, '# Week 51\n');
    await refreshActiveNote(ctx, weeklyPath);
    assert.equal(ctx.read(weeklyPath), '# Week 51\n', 'without a folder the note is left alone');

    await configurePeriods(ctx.plugin, { weekly: fixture.periodSettings().weekly });
    await panelText(tab);
    assert.ok(healthChips(tab).includes('Weekly notes: Set up. Edit.'), 'setup health follows the change');

    await refreshActiveNote(ctx, weeklyPath);
    assert.ok(ctx.read(weeklyPath).includes(START), 'the next refresh writes the block');
  });

  await check('a saved setting change refreshes setup health', async () => {
    await panelText(tab);
    assert.equal(healthHeadline(tab), '1 thing needs attention');
    await openSettings(tab, 'notes');
    const [, yearlyFormat] = textsOf(periodRow(tab, 'yearly'));
    await yearlyFormat.change('YYYY');
    await pageTab(tab, 'general').dispatch('click');
    await waitFor(() => healthHeadline(tab) === 'Everything is set up', 'the refreshed headline');
  });

  await check('the backups line names the folder and how it was found', async () => {
    const text = await panelText(tab);
    assert.ok(text.includes(`${ctx.backupsDir} · Detected automatically`));
  });

  await check('the snapshot line counts tracked days and activity days', async () => {
    ctx.write(
      SNAPSHOT_PATH,
      JSON.stringify({
        generatedAt: '2026-12-14T09:00:00+03:00',
        sourceBackup: '2026-12-14_090000.json',
        days: {
          '2026-12-10': { 'Draw A Box': 3600000 },
          '2026-12-11': { 'Draw A Box': 1800000 },
        },
        activity: {
          '2026-12-11': { focusSessions: 2, tasksDone: 0 },
          '2026-12-12': { focusSessions: 0, tasksDone: 1 },
        },
      }),
    );
    const text = await panelText(tab);
    assert.ok(text.includes('2 tracked days · 3 activity days'), text.join('\n'));
  });

  await check('a missing snapshot is offered Rebuild, and Rebuild builds it', async () => {
    ctx.gfs.rmSync(path.join(ctx.vaultRoot, SNAPSHOT_PATH));
    const text = await panelText(tab);
    assert.ok(text.includes('No snapshot yet'));
    assert.ok(text.includes('0 tracked days · 0 activity days'));
    assert.deepEqual(healthProblems(tab), [
      'There is no snapshot yet. Rebuild it now, or it is built when a note is refreshed.',
    ]);
    ctx.clearNotices();
    await healthButton(tab, 'Rebuild').dispatch('click');
    assert.equal(ctx.exists(SNAPSHOT_PATH), true, 'Rebuild wrote the snapshot');
    assert.equal(ctx.lastNotice(), 'Super Productive Time: rebuilt the hours snapshot.');
    assert.equal(healthHeadline(tab), 'Everything is set up');
  });

  await check('an unreadable snapshot says so', async () => {
    ctx.write(SNAPSHOT_PATH, '{ not json');
    await panelText(tab);
    assert.deepEqual(healthProblems(tab), [
      'The snapshot file could not be read. Rebuild it now, or it is built when a note is refreshed.',
    ]);
  });

  await check('an invalid manual backups directory names it and offers Detect', async () => {
    ctx.plugin.settings.backupsDir = '/definitely/not/a/backups/folder';
    await panelText(tab);
    assert.deepEqual(healthProblems(tab), [
      'The backups folder /definitely/not/a/backups/folder could not be used ' +
        '(the configured backups directory does not exist), so no snapshot can be built.',
      'The snapshot file could not be read, so no note gets an hours block.',
    ]);
    assert.equal(healthHeadline(tab), 'Nothing is being written');
  });

  await check('an unreadable manual backups directory says why', async () => {
    const filePath = path.join(ctx.root, 'not-a-directory');
    ctx.gfs.writeFileSync(filePath, 'x');
    ctx.plugin.settings.backupsDir = filePath;
    await panelText(tab);
    assert.equal(
      healthProblems(tab)[0],
      `The backups folder ${filePath} could not be used ` +
        '(the configured backups directory could not be read), so no snapshot can be built.',
    );
  });

  await check('a manual backups directory without a readable backup says why', async () => {
    const directory = path.join(ctx.root, 'damaged-backups');
    ctx.gfs.mkdirSync(directory, { recursive: true });
    ctx.gfs.writeFileSync(path.join(directory, 'a.json'), 'not json');
    ctx.gfs.writeFileSync(path.join(directory, 'b.json'), '[]');
    ctx.gfs.writeFileSync(path.join(directory, 'c.json'), '{"task":');
    ctx.plugin.settings.backupsDir = directory;
    const text = await panelText(tab);
    assert.ok(text.includes(`${directory} · Set manually, cannot be used`), text.join('\n'));
    assert.equal(
      healthProblems(tab)[0],
      `The backups folder ${directory} could not be used (none of its JSON files is a readable ` +
        'Super Productivity backup), so no snapshot can be built.',
    );
    const badge = pageTab(tab, 'general').findAll((el) => el.hasClass('spt-page-tab-badge'))[0];
    assert.equal(badge.text, String(healthProblems(tab).length), "General's tab counts it");
  });

  await check('Detect fills the Backups field and clears the problem', async () => {
    await panelText(tab);
    ctx.clearNotices();
    await healthButton(tab, 'Detect').dispatch('click');
    assert.equal(ctx.plugin.settings.backupsDir, ctx.backupsDir);
    const field = cardSettings(tab.containerEl, 'Backups')[0].components[0];
    assert.equal(field.value, ctx.backupsDir, 'the Backups field shows the detected folder');
    assert.equal(
      ctx.lastNotice(),
      `Super Productive Time: found Super Productivity backups in ${ctx.backupsDir}.`,
    );
    await waitFor(() => !healthProblems(tab).some((line) => line.startsWith('The backups folder')), 'the backups problem to clear');
  });

  await check('no backups found offers Detect', async () => {
    ctx.plugin.settings.backupsDir = '';
    ctx.gfs.rmSync(path.join(ctx.backupsDir, fixture.BACKUP_NAMES.base));
    await panelText(tab);
    assert.equal(
      healthProblems(tab)[0],
      'No Super Productivity backups were found in the known locations, so no snapshot can be built.',
    );
    assert.ok(healthButton(tab, 'Detect'));
  });

  await check('an unavailable setup health states the failure and logs the error', async () => {
    const original = ctx.plugin.engine.setupHealth;
    ctx.plugin.engine.setupHealth = async () => {
      throw new Error('boom');
    };
    try {
      let text;
      const logged = await captureErrors(async () => {
        text = await panelText(tab);
      });
      assert.ok(text.includes('Setup health is unavailable.'));
      assert.deepEqual(logged[0], ['Super Productive Time: reading setup health', 'boom']);
    } finally {
      ctx.plugin.engine.setupHealth = original;
    }
  });

  await check('the card never exposes a raw reason code', async () => {
    const text = await panelText(tab);
    assertNoRawCodes(
      text,
      [
        'empty-folder',
        'empty-format',
        'disabled-in-settings',
        'no-snapshot',
        'invalid-snapshot',
        'no-backups-found',
        'backups-unreadable',
      ],
      'the panel',
    );
    facts.scenarioJ = { panel: 'no raw reason codes' };
  });

  await check('nothing turned on is a warning that leads to Notes', async () => {
    const off = {};
    for (const period of Object.keys(fixture.periodSettings())) {
      off[period] = { ...fixture.periodSettings()[period], enabled: false };
    }
    await configurePeriods(ctx.plugin, off);
    await panelText(tab);
    assert.ok(healthProblems(tab).includes('No period is turned on, so no note gets an hours block.'));
    await healthButton(tab, 'Turn one on').dispatch('click');
    assert.equal(currentPage(tab), 'notes');
    assert.equal(El.activeElement.getAttribute('data-spt-focus'), 'toggle:daily');
  });

  const mobile = await setup({ runRoot, label: 'j-setup-health-mobile', desktop: false });
  await check('on mobile the snapshot arrives through sync, and Rebuild and Detect are hidden', async () => {
    const mobileTab = mobile.plugin.settingTabs[0];
    const text = await panelText(mobileTab);
    assert.ok(text.includes('Not used on this device · The snapshot arrives through plugin-folder sync'));
    assert.equal(text.includes('Detect'), false, 'no Detect anywhere on General');
    assert.equal(text.includes('Rebuild'), false, 'no Rebuild button');
    assert.equal(
      mobileTab.containerEl.findAll((el) => el.hasClass('spt-health-rebuild')).length,
      0,
      'no Rebuild snapshot icon',
    );
  });
}

// ---------------------------------------------------------------------------
// Scenario K — startup, Detect, and fallback failures
// ---------------------------------------------------------------------------

async function scenarioK(runRoot) {
  group('Scenario K — startup, Detect, and fallback failures');

  await check('starting on a fresh install is quiet and writes no note', async () => {
    const ctx = await setup({ runRoot, label: 'k-startup-fresh-install', periods: null });

    assert.deepEqual(ctx.notes(), []);
    for (const folder of Object.values(FOLDER)) {
      assert.equal(ctx.mdFiles(folder).length, 0, `${folder} must hold no note after startup`);
    }
    facts.scenarioK = { startup: ctx.notes().length };
  });

  const ctx = await setup({ runRoot, label: 'k-failures' });
  const tab = ctx.plugin.settingTabs[0];
  tab.display();
  await sleep(25);

  const rebuildCases = [
    [
      'backups-unreadable',
      'Super Productive Time: the backups directory could not be read. Choose your backup folder ' +
        'in Super Productive Time settings or use Detect.',
    ],
    [
      'no-readable-backup',
      'Super Productive Time: no readable Super Productivity backup was found. Choose your backup ' +
        'folder in Super Productive Time settings or use Detect.',
    ],
    [
      'snapshot-write-failed',
      'Super Productive Time: the hours snapshot could not be written. Check that the plugin ' +
        'folder is writable, then refresh a periodic note.',
    ],
    [
      'discovery-failed',
      'Super Productive Time: backup detection could not run. Enter your backup folder in Super ' +
        'Productive Time settings, then refresh a periodic note.',
    ],
  ];

  for (const [reason, expectedNotice] of rebuildCases) {
    await check(`a load-time ${reason} failure carries its specific hint`, async () => {
      const original = ctx.plugin.rebuildSnapshot;
      ctx.plugin.rebuildSnapshot = async () => ({
        ok: false,
        reason,
        snapshot: null,
        path: SNAPSHOT_PATH,
        ageMs: null,
      });
      ctx.clearNotices();
      await ctx.plugin.rebuildSnapshotOnLoad();
      assert.deepEqual(ctx.notes(), [expectedNotice]);
      ctx.plugin.rebuildSnapshot = original;
    });
  }

  await check('a normal quiet load state and a successful rebuild stay silent', async () => {
    const original = ctx.plugin.rebuildSnapshot;
    ctx.clearNotices();
    ctx.plugin.rebuildSnapshot = async () => ({
      ok: false,
      reason: 'no-backups-found',
      snapshot: null,
      path: SNAPSHOT_PATH,
      ageMs: null,
    });
    await ctx.plugin.rebuildSnapshotOnLoad();
    ctx.plugin.rebuildSnapshot = async () => ({ ok: true, reason: null, snapshot: {}, ageMs: 0 });
    await ctx.plugin.rebuildSnapshotOnLoad();
    ctx.plugin.rebuildSnapshot = original;
    assert.deepEqual(ctx.notes(), []);
  });

  await check('Detect success keeps its notice and saves the found directory', async () => {
    ctx.clearNotices();
    await tab.detectBackups();
    assert.deepEqual(ctx.notes(), [
      `Super Productive Time: found Super Productivity backups in ${ctx.backupsDir}.`,
    ]);
    assert.equal(ctx.plugin.settings.backupsDir, ctx.backupsDir);
  });

  await check('with only unreadable backups, startup, Rebuild and Detect each say so', async () => {
    const saved = ctx.plugin.settings.backupsDir;
    const names = ctx.gfs.readdirSync(ctx.backupsDir);
    for (const name of names) ctx.gfs.writeFileSync(path.join(ctx.backupsDir, name), '{ damaged');
    ctx.plugin.settings.backupsDir = '';
    const noReadable =
      'Super Productive Time: no readable Super Productivity backup was found. Choose your backup ' +
      'folder in Super Productive Time settings or use Detect.';
    ctx.clearNotices();
    await ctx.plugin.rebuildSnapshotOnLoad();
    await tab.rebuildFromSettings();
    await tab.detectBackups();
    assert.deepEqual(ctx.notes(), [
      noReadable,
      noReadable,
      'Super Productive Time: no Super Productivity backups were found (the known locations hold ' +
        'only unreadable files). Check the backup folder or enter its path in Super Productive ' +
        'Time settings.',
    ]);
    assert.equal(ctx.plugin.settings.backupsDir, '', 'Detect saves nothing');
    ctx.plugin.settings.backupsDir = saved;
  });

  await check('Detect failure keeps the cause and points at the backup folder setting', async () => {
    ctx.guard.fs.rmSync(ctx.backupsDir, { recursive: true, force: true });
    ctx.clearNotices();
    await tab.detectBackups();
    assert.deepEqual(ctx.notes(), [
      'Super Productive Time: no Super Productivity backups were found (in the known locations). ' +
        'Check the backup folder or enter its path in Super Productive Time settings.',
    ]);
  });

  await check('startup and Detect notices never expose a raw reason code', () => {
    const notices = contexts
      .filter((context) => context.label.startsWith('k-'))
      .flatMap((context) => context.notes())
      .join('\n');
    assertNoRawCodes(
      notices,
      [
        'backups-unreadable',
        'no-readable-backup',
        'snapshot-write-failed',
        'discovery-failed',
        'no-backups-found',
        'no-filesystem',
        'no-candidates',
      ],
      'startup and Detect notices',
    );
  });

  await check('Detect with an unknown reason falls back to safe prose', async () => {
    const original = ctx.plugin.engine.discoverBackups;
    ctx.plugin.engine.discoverBackups = async () => ({
      ok: false,
      directory: null,
      candidates: [],
      source: 'auto',
      reason: 'future-unknown-reason',
      reasonText: 'future-unknown-reason',
    });
    ctx.clearNotices();
    try {
      await tab.detectBackups();
      assert.deepEqual(ctx.notes(), [
        'Super Productive Time: no Super Productivity backups were found (the backup locations ' +
          'could not be checked). Check the backup folder or enter its path in Super Productive ' +
          'Time settings.',
      ]);
      assert.equal(ctx.lastNotice().includes('future-unknown-reason'), false);
    } finally {
      ctx.plugin.engine.discoverBackups = original;
    }
  });

  await check('refreshing with no Markdown note keeps its unchanged notice', async () => {
    ctx.harness.app.activeFile = null;
    ctx.clearNotices();
    await ctx.command('refresh-this-note').callback();
    assert.deepEqual(ctx.notes(), [
      'Super Productive Time: open a note to refresh its hours block.',
    ]);
  });

  await check('the single-note catch-all says to try again', async () => {
    const original = ctx.plugin.engine.refreshNote;
    ctx.plugin.engine.refreshNote = async () => {
      throw new Error('unexpected');
    };
    ctx.harness.app.activeFile = ctx.harness.vault.getAbstractFileByPath(fixture.UNRELATED_NOTE);
    ctx.clearNotices();
    const logged = await captureErrors(async () => {
      await ctx.command('refresh-this-note').callback();
    });
    ctx.plugin.engine.refreshNote = original;
    assert.deepEqual(logged, [['Super Productive Time: refreshing the hours block', 'unexpected']]);
    assert.deepEqual(ctx.notes(), [
      'Super Productive Time: the hours block could not be refreshed. Try again.',
    ]);
  });

  await check('the bulk catch-all uses periodic-note terminology and says to try again', async () => {
    const original = ctx.plugin.engine.refreshAll;
    ctx.plugin.engine.refreshAll = async () => {
      throw new Error('unexpected');
    };
    ctx.clearNotices();
    const logged = await captureErrors(async () => {
      await ctx.command('refresh-all').callback();
    });
    ctx.plugin.engine.refreshAll = original;
    assert.deepEqual(logged, [['Super Productive Time: refreshing the periodic notes', 'unexpected']]);
    assert.deepEqual(ctx.notes(), [
      'Super Productive Time: the periodic notes could not be refreshed. Try again.',
    ]);
  });

  await check('the backfill plan catch-all says to try again', async () => {
    const original = ctx.plugin.engine.planBackfill;
    ctx.plugin.engine.planBackfill = async () => {
      throw new Error('unexpected');
    };
    ctx.clearNotices();
    const logged = await captureErrors(async () => {
      await ctx.command('backfill').callback();
    });
    ctx.plugin.engine.planBackfill = original;
    assert.deepEqual(logged, [['Super Productive Time: preparing the backfill plan', 'unexpected']]);
    assert.deepEqual(ctx.notes(), [
      'Super Productive Time: the backfill plan could not be prepared. Try again.',
    ]);
  });

  await check('the backfill execution catch-all says to try again', async () => {
    const original = ctx.plugin.engine.executeBackfill;
    ctx.plugin.engine.executeBackfill = async () => {
      throw new Error('unexpected');
    };
    ctx.clearNotices();
    const logged = await captureErrors(async () => {
      await ctx.plugin.runBackfill(['daily']);
    });
    ctx.plugin.engine.executeBackfill = original;
    assert.deepEqual(logged, [['Super Productive Time: running the backfill', 'unexpected']]);
    assert.deepEqual(ctx.notes(), [
      'Super Productive Time: the backfill could not be completed. Try again.',
    ]);
  });

  await check('the new-note catch-all points at the refresh command', async () => {
    const original = ctx.plugin.engine.onNoteCreated;
    ctx.plugin.engine.onNoteCreated = async () => {
      throw new Error('unexpected');
    };
    ctx.clearNotices();
    const logged = await captureErrors(async () => {
      await ctx.harness.vault.create(ctx.periodPath('daily', '2026-12-14'), '# 2026-12-14\n');
    });
    ctx.plugin.engine.onNoteCreated = original;
    assert.deepEqual(logged, [['Super Productive Time: decorating a new note', 'unexpected']]);
    assert.deepEqual(ctx.notes(), [
      'Super Productive Time: the new note could not be decorated. Run "Refresh tracked hours ' +
        '(this note)" to try again.',
    ]);
  });

  await check('a Rebuild that throws says to try again and logs the error', async () => {
    const original = ctx.plugin.engine.rebuildSnapshot;
    ctx.plugin.engine.rebuildSnapshot = async () => {
      throw new Error('unexpected');
    };
    ctx.clearNotices();
    const logged = await captureErrors(async () => {
      await tab.rebuildFromSettings();
    });
    ctx.plugin.engine.rebuildSnapshot = original;
    assert.deepEqual(ctx.notes(), [
      'Super Productive Time: the hours snapshot could not be rebuilt. Try again.',
    ]);
    assert.deepEqual(logged, [['Super Productive Time: rebuilding the hours snapshot', 'unexpected']]);
  });

  await check('the settings save catch-all states the failure', async () => {
    const original = ctx.plugin.saveData;
    ctx.plugin.saveData = async () => {
      throw new Error('unexpected');
    };
    ctx.clearNotices();
    const setting = settingNamed(tab.containerEl, 'Backups directory');
    const text = setting.components.find((component) => component.kind === 'text');
    const logged = await captureErrors(async () => {
      await text.change('/srv/backups');
    });
    ctx.plugin.saveData = original;
    assert.deepEqual(logged, [['Super Productive Time: saving the settings', 'unexpected']]);
    assert.deepEqual(ctx.notes(), [
      'Super Productive Time: the settings could not be saved.',
    ]);
  });

  await check('Detect off desktop keeps its unchanged notice', async () => {
    const mobile = await setup({
      runRoot,
      label: 'k-detect-mobile',
      desktop: false,
    });
    const mobileTab = mobile.plugin.settingTabs[0];
    mobileTab.display();
    await sleep(25);
    mobile.clearNotices();
    await mobileTab.detectBackups();
    assert.deepEqual(mobile.notes(), [
      'Super Productive Time: backup detection is only available on desktop.',
    ]);
  });
}

// ---------------------------------------------------------------------------
// Scenario L — actionable backfill warnings and results
// ---------------------------------------------------------------------------

const BACKFILL_LABELS = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

function backfillSnapshot() {
  return `${JSON.stringify(
    {
      generatedAt: '2026-12-14T09:00:00+03:00',
      sourceBackup: '2026-12-14_085500.json',
      days: { '2026-12-14': { 'Draw A Box': 3600000 } },
    },
    null,
    2,
  )}\n`;
}

function lastModal(ctx) {
  return ctx.harness.app.__modals[ctx.harness.app.__modals.length - 1];
}

async function openBackfillModal(ctx) {
  ctx.clearNotices();
  await ctx.command('backfill').callback();
  await waitFor(() => ctx.notes().length > 0 || ctx.harness.app.__modals.length > 0, 'the backfill modal');
  return lastModal(ctx);
}

async function scenarioL(runRoot) {
  group('Scenario L — actionable backfill warnings and results');

  const periods = fixture.periodSettings();
  periods.daily.enabled = false;
  periods.weekly.folder = '';
  periods.monthly.format = '';
  periods.quarterly.enabled = false;

  const ctx = await setup({ runRoot, label: 'l-backfill-disabled', desktop: false, periods });
  ctx.write(SNAPSHOT_PATH, backfillSnapshot());

  await check('a disabled row names the period, cause, fix and consequence', async () => {
    const modal = await openBackfillModal(ctx);

    const expected = {
      Daily:
        'Daily: Daily is switched off. ' +
        'Turn Daily on in Super Productive Time settings. Nothing will be written.',
      Weekly:
        'Weekly: no Weekly folder is set. ' +
        'Set the Weekly folder in Super Productive Time settings. Nothing will be written.',
      Monthly:
        'Monthly: no Monthly filename format is set. ' +
        'Set a filename format for Monthly in Super Productive Time settings. Nothing will be written.',
      Quarterly:
        'Quarterly: Quarterly is switched off. ' +
        'Turn Quarterly on in Super Productive Time settings. Nothing will be written.',
    };

    for (const [label, text] of Object.entries(expected)) {
      const row = settingNamed(modal.contentEl, label);
      assert.ok(row, `${label} should have a row`);
      assert.equal(row.desc, text, label);
      assert.equal(toggleOf(row).disabled, true, `${label} must not be selectable`);
    }

    const yearly = settingNamed(modal.contentEl, 'Yearly');
    assert.equal(yearly.desc, 'Creates 1 note, modifies 0 notes');
    assert.equal(toggleOf(yearly).disabled, false, 'a configured row stays selectable');
    facts.scenarioL = { rows: Object.keys(expected).length };
  });

  await check('disabled rows never expose a raw reason code', async () => {
    const modal = lastModal(ctx);
    const text = settingsText(modal.contentEl);
    assertNoRawCodes(
      text,
      [
        'empty-folder',
        'empty-format',
        'disabled-in-settings',
        'not-configured',
        ],
      'the backfill modal',
    );
  });

  const fresh = await setup({ runRoot, label: 'l-backfill-fresh-install', desktop: false, periods: null });
  fresh.write(SNAPSHOT_PATH, backfillSnapshot());

  await check('on a fresh install every row says what to set up in this plugin settings', async () => {
    const modal = await openBackfillModal(fresh);
    const expected = {
      daily: 'Daily: no Daily folder is set. Set the Daily folder in Super Productive Time settings.',
      weekly: 'Weekly: no Weekly folder is set. Set the Weekly folder in Super Productive Time settings.',
      monthly: 'Monthly: Monthly is switched off. Turn Monthly on in Super Productive Time settings.',
      quarterly: 'Quarterly: Quarterly is switched off. Turn Quarterly on in Super Productive Time settings.',
      yearly: 'Yearly: Yearly is switched off. Turn Yearly on in Super Productive Time settings.',
    };
    for (const [period, label] of Object.entries(BACKFILL_LABELS)) {
      const row = settingNamed(modal.contentEl, label);
      assert.equal(row.desc, `${expected[period]} Nothing will be written.`, label);
      assert.equal(toggleOf(row).disabled, true, label);
    }
  });

  const notices = await setup({ runRoot, label: 'l-backfill-notices', desktop: false });

  await check('backfill with no snapshot says why there is none', async () => {
    notices.clearNotices();
    await notices.command('backfill').callback();
    await waitFor(() => notices.notes().length > 0, 'the missing-snapshot Notice');
    assert.equal(
      notices.lastNotice(),
      'Super Productive Time: no hours snapshot has reached this device; nothing was written. ' +
        'Turn on plugin-folder sync on this device and wait for sync, then try again.',
    );
  });

  await check('backfill with no tracked hours says how to create them', async () => {
    notices.write(
      SNAPSHOT_PATH,
      JSON.stringify({ generatedAt: '2026-12-14T09:00:00+03:00', sourceBackup: null, days: {} }),
    );
    notices.clearNotices();
    await notices.command('backfill').callback();
    await waitFor(() => notices.notes().length > 0, 'the nothing-to-backfill Notice');
    assert.equal(
      notices.lastNotice(),
      'Super Productive Time: there is nothing to backfill in the sections turned on. ' +
        'Track time in Super Productivity, or turn on more sections, then try again.',
    );
  });

  notices.write(SNAPSHOT_PATH, backfillSnapshot());
  const beforeNotices = treeHash(notices.vaultRoot, Object.values(FOLDER));

  await check('backfill with nothing selected says to select a period and writes nothing', async () => {
    const modal = await openBackfillModal(notices);
    for (const period of PERIODS) {
      const row = settingNamed(modal.contentEl, BACKFILL_LABELS[period]);
      assert.ok(row, `${period} should have a row`);
      await toggleOf(row).change(false);
    }

    const footer = modal.contentEl.settings[modal.contentEl.settings.length - 1];
    notices.clearNotices();
    await buttonOf(footer, 'Backfill').click();
    await waitFor(() => notices.notes().length > 0, 'the nothing-selected Notice');

    assert.equal(
      notices.lastNotice(),
      'Super Productive Time: nothing was selected; no notes were written. ' +
        'Select at least one period and try again.',
    );
    assert.equal(
      treeHash(notices.vaultRoot, Object.values(FOLDER)),
      beforeNotices,
      'nothing may be written',
    );
  });

  await check('losing the snapshot before execution says how to make it available again', async () => {
    const modal = await openBackfillModal(notices);
    notices.gfs.rmSync(path.join(notices.vaultRoot, SNAPSHOT_PATH));

    const footer = modal.contentEl.settings[modal.contentEl.settings.length - 1];
    notices.clearNotices();
    await buttonOf(footer, 'Backfill').click();
    await waitFor(() => notices.notes().length > 0, 'the missing-snapshot Notice');

    assert.equal(
      notices.lastNotice(),
      'Super Productive Time: no hours snapshot has reached this device; nothing was written. ' +
        'Turn on plugin-folder sync on this device and wait for sync, then try again.',
    );
    assert.equal(
      treeHash(notices.vaultRoot, Object.values(FOLDER)),
      beforeNotices,
      'nothing may be written',
    );
  });
}

// ---------------------------------------------------------------------------
// Scenario M — activity values
// ---------------------------------------------------------------------------

const ACTIVITY_SECTIONS = ['average', 'focusSessions', 'tasksDone', 'tasksCreated', 'change'];

/** Switches every new section on, plus two the renderer must ignore. */
function enableActivitySections(ctx) {
  for (const period of PERIODS) {
    for (const name of ACTIVITY_SECTIONS) ctx.plugin.settings.periods[period].sections[name] = true;
  }
  // A hand-edited settings file may ask for these; they are inapplicable.
  ctx.plugin.settings.periods.daily.sections.trackedDays = true;
}

function oldNoTrackedTimeNote(key) {
  return `# ${key}\n\n${START}\n## Tracked hours\n\nNo tracked time.\n${END}\n\nJournal kept by hand.\n`;
}

function backfillCreates(plan) {
  return Object.fromEntries(plan.rows.map((row) => [row.period, row.create]));
}

async function scenarioM(runRoot) {
  group('Scenario M — activity values (focus, tasks done, average, change)');

  const blocks = expected.activity.blocks;
  const ctx = await setup({ runRoot, label: 'm-activity', backup: 'activity' });
  facts.scenarioM = {};

  await check('the snapshot gains a sorted activity sibling after the frozen days map', () => {
    const text = ctx.read(SNAPSHOT_PATH);
    const snapshot = JSON.parse(text);
    assert.deepEqual(Object.keys(snapshot), ['generatedAt', 'sourceBackup', 'days', 'activity']);
    assert.equal(snapshot.sourceBackup, fixture.BACKUP_NAMES.activity);
    assert.deepEqual(snapshot.activity, expected.activity.snapshotActivity);
    assert.ok(text.endsWith(expected.activity.snapshotActivityText), 'activity is serialised last, in fixed key order');
    assert.equal(Object.keys(snapshot.days).length, expected.activity.trackedDays);
    // The tracked-hours map keeps its shape: project titles to milliseconds only.
    assert.deepEqual(snapshot.days['2026-12-14'], {
      'Client | Portal': 1800000,
      'Draw A Box': 7200000,
      Inbox: 3600000,
    });
  });

  const dailyPath = ctx.periodPath('daily');
  let dailyBefore = null;

  await check('with default settings tasks done and created are the only activity sections on', async () => {
    const note = await createPeriodNote(ctx, 'daily');
    dailyBefore = note.text;
    assert.equal(parts(note.text).inside, `\n${blocks.dailyDefaults.body}\n`);
    for (const period of PERIODS) {
      const { sections } = ctx.plugin.settings.periods[period];
      for (const name of ['average', 'focusSessions', 'change']) {
        assert.equal(sections[name], false, `${period} ${name} defaults off`);
      }
      for (const name of ['tasksDone', 'tasksCreated']) {
        assert.equal(sections[name], true, `${period} ${name} defaults on`);
      }
    }
  });

  await check('the settings tab shows the renamed and new section labels', async () => {
    const text = await pageText(ctx.plugin.settingTabs[0], 'notes');
    const labels = [
      'Total', 'Tracked days', 'Average', 'Weekend share', 'Focus', 'Tasks done', 'Tasks created',
      'Compared with last period', 'Project table', 'Share change', 'Week table', 'Month table', 'Weekday table',
    ];
    for (const label of labels) {
      assert.ok(text.includes(label), `settings should offer "${label}"`);
    }
    for (const old of ['Days worked', 'Share shift', 'By project', 'By weekday']) {
      assert.equal(text.includes(old), false, `the old label "${old}" is gone`);
    }
  });

  enableActivitySections(ctx);

  await check('the daily note refreshes to one grouped stat line', async () => {
    ctx.clearNotices();
    await refreshActiveNote(ctx, dailyPath);
    const text = ctx.read(dailyPath);
    assert.equal(parts(text).inside, `\n${blocks.daily.body}\n`);
    assert.equal(parts(text).before, parts(dailyBefore).before);
    assert.equal(parts(text).after, parts(dailyBefore).after);
  });

  for (const name of ['weekly', 'weeklyPriorEmpty', 'weeklyFuture', 'monthly', 'monthlyComplete', 'quarterly', 'yearly', 'dailyDoneOnly']) {
    const block = blocks[name];
    await check(`the ${block.period} note ${block.key} gets the hand-computed block`, async () => {
      ctx.clearNotices();
      const note = await createPeriodNote(ctx, block.period, block.key);
      assert.equal(parts(note.text).inside, `\n${block.body}\n`);
      assert.match(ctx.lastNotice(), /added hours block/);
    });
  }

  await check('an old No tracked time block is replaced once activity is renderable', async () => {
    const vaultPath = ctx.periodPath('daily', blocks.dailyFocusOnly.key);
    const original = oldNoTrackedTimeNote(blocks.dailyFocusOnly.key);
    ctx.write(vaultPath, original);
    ctx.clearNotices();
    await refreshActiveNote(ctx, vaultPath);
    const text = ctx.read(vaultPath);
    assert.equal(parts(text).inside, `\n${blocks.dailyFocusOnly.body}\n`);
    assert.equal(parts(text).before, parts(original).before);
    assert.equal(parts(text).after, parts(original).after);
  });

  const emptyDay = ctx.periodPath('daily', '2026-12-10');
  const oldBlockDay = ctx.periodPath('daily', '2026-12-09');
  let emptyText = null;

  await check('creating a note with nothing renderable adds nothing and warns', async () => {
    ctx.clearNotices();
    const note = await createPeriodNote(ctx, 'daily', '2026-12-10');
    emptyText = note.text;
    assert.equal(note.text, note.preDecoration, 'the note must stay byte-identical');
    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: 2026-12-10 has nothing to show in the sections turned on; nothing was added.',
    );
  });

  await check('refreshing an old No tracked time block with nothing renderable leaves it alone', async () => {
    ctx.write(oldBlockDay, oldNoTrackedTimeNote('2026-12-09'));
    ctx.clearNotices();
    await refreshActiveNote(ctx, oldBlockDay);
    assert.equal(ctx.read(oldBlockDay), oldNoTrackedTimeNote('2026-12-09'));
    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: 2026-12-09 has nothing to show in the sections turned on; left the note unchanged.',
    );
  });

  await check('bulk refresh counts notes with nothing renderable as skipped, not failed', async () => {
    const before = treeHash(ctx.vaultRoot, Object.values(FOLDER));
    ctx.clearNotices();
    await ctx.command('refresh-all').callback();
    await waitFor(() => ctx.notes().length > 0, 'the refresh-all Notice');
    // 12 periodic notes: 5 daily, 3 weekly, 2 monthly, 1 quarterly, 1 yearly;
    // 2026-12-10 and 2026-12-09 have nothing to show.
    assert.equal(
      ctx.lastNotice(),
      'Super Productive Time: refreshed 10 periodic notes (snapshot just now); ' +
        'skipped 2 notes with nothing to show in the sections turned on.',
    );
    assert.equal(treeHash(ctx.vaultRoot, Object.values(FOLDER)), before, 'every note was already current');
    assert.equal(ctx.read(emptyDay), emptyText);
    assert.equal(ctx.read(oldBlockDay), oldNoTrackedTimeNote('2026-12-09'));
    facts.scenarioM.bulk = { refreshed: 10, skipped: 2 };
  });

  await check('setup health counts activity days beside tracked days', async () => {
    const text = await panelText(ctx.plugin.settingTabs[0]);
    assert.ok(
      text.includes(
        `${expected.activity.trackedDays} tracked days · ${expected.activity.activityDays} activity days`,
      ),
    );
  });

  await check('a desktop rebuild fills activity into an old snapshot without it', async () => {
    const old = JSON.parse(ctx.read(SNAPSHOT_PATH));
    delete old.activity;
    ctx.write(SNAPSHOT_PATH, `${JSON.stringify(old, null, 2)}\n`);
    await ctx.plugin.rebuildSnapshot();
    assert.deepEqual(JSON.parse(ctx.read(SNAPSHOT_PATH)).activity, expected.activity.snapshotActivity);
  });

  // Backfill: a fresh vault, so every key is a create.
  const fill = await setup({ runRoot, label: 'm-activity-backfill', backup: 'activity' });
  const dailySections = fill.plugin.settings.periods.daily.sections;

  await check('with default settings backfill includes the day with only tasks done', async () => {
    assert.deepEqual(backfillCreates(await fill.plugin.engine.planBackfill()), expected.activity.backfillDefaults);
  });

  await check('backfill stays hours-only while the activity sections are off', async () => {
    for (const period of PERIODS) fill.plugin.settings.periods[period].sections.tasksDone = false;
    assert.deepEqual(backfillCreates(await fill.plugin.engine.planBackfill()), expected.activity.backfillHoursOnly);
  });

  await check('backfill widens per period, only where a matching section is on', async () => {
    dailySections.focusSessions = true;
    assert.deepEqual(backfillCreates(await fill.plugin.engine.planBackfill()), expected.activity.backfillDailyFocusOnly);
    dailySections.tasksDone = true;
    const plan = await fill.plugin.engine.planBackfill();
    assert.deepEqual(backfillCreates(plan), expected.activity.backfillDailyActivityOn);
    facts.scenarioM.backfill = backfillCreates(plan);
  });

  await check('executing the widened daily backfill writes the activity-only notes', async () => {
    const result = await fill.plugin.engine.executeBackfill(['daily']);
    assert.equal(result.created, expected.activity.backfillDailyActivityOn.daily);
    assert.equal(fill.read(fill.periodPath('daily', '2026-12-11')), `${blockOf(blocks.dailyDoneOnly.body)}\n`);
    assert.equal(fill.read(fill.periodPath('daily', '2026-12-12')), `${blockOf(blocks.dailyFocusOnly.body)}\n`);
    assert.equal(fill.exists(fill.periodPath('daily', '2026-12-10')), false, 'no note for a day with nothing to show');
  });

  // Old snapshot on a phone: activity is unavailable, never zero.
  const phone = await setup({ runRoot, label: 'm-activity-old-snapshot', desktop: false });
  enableActivitySections(phone);
  phone.write(
    SNAPSHOT_PATH,
    `${JSON.stringify(
      {
        generatedAt: '2026-12-14T10:00:00+03:00',
        sourceBackup: fixture.BACKUP_NAMES.base,
        days: fixture.leafHoursByDay(fixture.baseBackup()),
      },
      null,
      2,
    )}\n`,
  );

  await check('an old snapshot without activity renders hours and omits activity lines', async () => {
    const note = await createPeriodNote(phone, 'daily');
    assert.equal(parts(note.text).inside, `\n${expected.daily.body}\n`);
  });

  await check('an old snapshot gives a zero-hour day nothing to render', async () => {
    phone.clearNotices();
    const note = await createPeriodNote(phone, 'daily', '2026-12-12');
    assert.equal(note.text, note.preDecoration);
    assert.equal(
      phone.lastNotice(),
      'Super Productive Time: 2026-12-12 has nothing to show in the sections turned on; nothing was added.',
    );
    assert.equal(phone.harness.fsOpens.includes('fs'), false, 'the phone never opens the filesystem');
  });
}

// ---------------------------------------------------------------------------
// Scenario N — the snapshot follows the running plugin's folder
// ---------------------------------------------------------------------------

async function scenarioN(runRoot) {
  group("Scenario N — the snapshot lives in the running plugin's folder");

  const configDir = '.obsidian-mobile';
  const ownSnapshot = `${configDir}/plugins/super-productive-time/snapshot.json`;
  const custom = await setup({ runRoot, label: 'n-config-dir', configDir });

  await check('with a non-default config folder the snapshot is written in that folder', async () => {
    assert.equal(custom.harness.vault.configDir, configDir);
    assert.equal(custom.exists(ownSnapshot), true, `the snapshot must be at ${ownSnapshot}`);
    assert.equal(JSON.parse(custom.read(ownSnapshot)).sourceBackup, fixture.BACKUP_NAMES.base);
    assert.equal(custom.exists('.obsidian'), false, 'nothing may be written under a pinned .obsidian');
    assert.equal(custom.exists(OLD_VAULT_FOLDER), false, 'the load must not create a vault folder');
    assert.equal((await custom.plugin.engine.setupHealth()).snapshot.path, ownSnapshot);
  });

  await check('with a non-default config folder a new note renders from that snapshot', async () => {
    const note = await createPeriodNote(custom, 'daily', KEYS.daily);
    assert.notEqual(note.text, note.preDecoration, 'the note must gain an hours block');
    assert.ok(note.text.includes(START));
    assert.equal(custom.exists('.obsidian'), false);
  });

  // A desktop vault that still holds a snapshot at the old vault path, with
  // numbers no backup contains, so rendering from it would be visible.
  const oldText = `${JSON.stringify({
    generatedAt: '2026-12-19T08:00:00+03:00',
    sourceBackup: '2026-12-19_080000.json',
    days: { [KEYS.daily]: { 'Old Vault Project': 36000000 } },
  })}\n`;
  const legacy = await setup({
    runRoot,
    label: 'n-old-vault-snapshot',
    preNotes: { [OLD_VAULT_SNAPSHOT]: oldText },
  });
  legacy.seedsOldVaultSnapshot = true;

  await check('on desktop a snapshot at the old vault path is never read and the rebuild writes only the plugin folder', async () => {
    assert.equal(JSON.parse(legacy.read(SNAPSHOT_PATH)).sourceBackup, fixture.BACKUP_NAMES.base);

    const note = await createPeriodNote(legacy, 'daily', KEYS.daily);
    assert.ok(note.text.includes(START), 'the note renders from the plugin-folder snapshot');
    assert.equal(note.text.includes('Old Vault Project'), false, 'the old vault snapshot must not be rendered');

    legacy.addBackup('moreMonday');
    await legacy.plugin.rebuildSnapshot();
    assert.equal(JSON.parse(legacy.read(SNAPSHOT_PATH)).sourceBackup, fixture.BACKUP_NAMES.moreMonday);

    assert.equal((await legacy.plugin.engine.setupHealth()).snapshot.path, SNAPSHOT_PATH);

    assert.ok(legacy.harness.vault.reads.includes(SNAPSHOT_PATH), 'the read log sees snapshot reads');
    assert.deepEqual(
      legacy.harness.vault.reads.filter((read) => read.startsWith(`${OLD_VAULT_FOLDER}/`)),
      [],
      'nothing under the old vault folder may be read',
    );
    assert.equal(legacy.read(OLD_VAULT_SNAPSHOT), oldText, 'the old vault snapshot is left byte-identical');
    assert.deepEqual(legacy.gfs.readdirSync(path.join(legacy.vaultRoot, OLD_VAULT_FOLDER)), ['snapshot.json']);
    const snapshotWrites = legacy.guard.writes.filter((written) => written.endsWith('snapshot.json'));
    assert.ok(snapshotWrites.length > 0, 'the rebuild must write a snapshot');
    for (const written of snapshotWrites) {
      if (written === path.join(legacy.vaultRoot, OLD_VAULT_SNAPSHOT)) continue; // the seed itself
      assert.equal(written, path.join(legacy.vaultRoot, SNAPSHOT_PATH));
    }
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Scenario O — the default Monday week start and the plugin's own week convention
// ---------------------------------------------------------------------------

async function scenarioO(runRoot) {
  group('Scenario O — the default Monday week start, independent of the shared locale');

  const ctx = await setup({ runRoot, label: 'o-default-week', weekStart: null });
  const realMoment = require('moment');
  const weeklyKey = '2026-W51';

  await check('a fresh install starts the week on Monday and offers all seven weekdays', () => {
    assert.equal(ctx.loaded.settings.weekStart, 1);
    const dropdown = weekStartDropdown(ctx.plugin);
    assert.equal(dropdown.value, '1');
    assert.deepEqual(
      [...dropdown.options.values()],
      ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    );
  });

  await check('under Monday weeks a new 2026-W51 note covers Mon 14 – Sun 20 December', async () => {
    const recognition = ctx.plugin.engine.recognizeNote(ctx.periodPath('weekly', weeklyKey));
    assert.equal(recognition.startDate, '2026-12-14');
    assert.equal(recognition.endDate, '2026-12-20');
    // 14 Dec 3.5 h + 15 Dec 3 h + 20 Dec 1 h; CLOCK (Monday 14th) is day 1 of the week.
    const { text } = await createPeriodNote(ctx, 'weekly', weeklyKey);
    assert.ok(text.includes('**Total: 7.50 h** - **Tracked days: 3 / 1**'), text);
  });

  await check('another plugin changing the shared moment locale shifts no week', async () => {
    const vaultPath = ctx.periodPath('weekly', weeklyKey);
    const before = ctx.read(vaultPath);
    try {
      realMoment.updateLocale('en', { week: { dow: 0, doy: 6 } });
      realMoment.locale('fr');
      ctx.clearNotices();
      await refreshActiveNote(ctx, vaultPath);
      assert.equal(ctx.read(vaultPath), before);
      assert.equal(realMoment.locale(), 'fr', 'the plugin leaves the shared locale alone');
    } finally {
      realMoment.locale('en');
      realMoment.updateLocale('en', null);
    }
  });

  await check('choosing Sunday in the tab moves the same weekly note to Sun 13 – Sat 19 on the next operation', async () => {
    await configureWeekStart(ctx.plugin, 0);
    const recognition = ctx.plugin.engine.recognizeNote(ctx.periodPath('weekly', weeklyKey));
    assert.equal(recognition.startDate, '2026-12-13');
    assert.equal(recognition.endDate, '2026-12-19');
    await configureWeekStart(ctx.plugin, 1);
  });

  await check('a weekly format with ISO week tokens is reported as not set up, with the format to use instead', async () => {
    await configurePeriods(ctx.plugin, { weekly: { ...fixture.periodSettings().weekly, format: 'GGGG-[W]WW' } });
    const text = [].concat(await panelText(ctx.plugin.settingTabs[0])).join('\n');
    assert.ok(
      text.includes(
        'Weekly notes are on but none is written: the weekly filename format "GGGG-[W]WW" can produce ' +
          'mismatching dates. Use gggg-[W]ww here and in the tool that creates your weekly notes.',
      ),
      text,
    );
  });
}

// ---------------------------------------------------------------------------
// Scenario Q — the settings tab's three pages (#68)
// ---------------------------------------------------------------------------

async function scenarioQ(runRoot) {
  group('Scenario Q — the settings tab as three pages: General, Notes and Display');

  const ctx = await setup({ runRoot, label: 'q-settings-pages' });
  const tab = ctx.plugin.settingTabs[0];
  const names = () => allSettings(tab.containerEl).filter((setting) => !setting.heading).map((setting) => setting.name);

  await check('Settings opens on General, with three page tabs drawn as tabs', async () => {
    await openSettings(tab);
    const tabs = pageTabs(tab);
    assert.deepEqual(tabs.map((button) => button.getAttribute('data-spt-page')), ['general', 'notes', 'display']);
    assert.deepEqual(tabs.map((button) => settingsText(button).join('')), ['General', 'Notes', 'Display']);
    assert.ok(tabs.every((button) => button.tagName === 'button' && button.getAttribute('role') === 'tab'));
    assert.ok(tabs.every((button) => button.findAll((el) => el.getAttribute('data-icon')).length === 1), 'each tab has an icon');
    const [list] = tab.containerEl.findAll((el) => el.getAttribute('role') === 'tablist');
    assert.ok(list && list.hasClass('spt-page-tabs'), 'the tabs sit in one tab list');
    assert.equal(currentPage(tab), 'general');
    assert.deepEqual(tabs.map((button) => button.getAttribute('tabindex')), ['0', '-1', '-1']);
  });

  await check('General holds setup health, then a Backups card and a Weeks card', async () => {
    await openSettings(tab);
    await sleep(25);
    const text = settingsText(tab.containerEl);
    assert.ok(text.includes('Everything is set up'), 'setup health is on General');
    assert.deepEqual(cardSettings(tab.containerEl, 'Backups').map((setting) => setting.name), ['Backups directory']);
    assert.ok(buttonOf(cardSettings(tab.containerEl, 'Backups')[0], 'Detect'), 'Detect sits beside the folder on desktop');
    assert.deepEqual(cardSettings(tab.containerEl, 'Weeks').map((setting) => setting.name), ['First day of the week', 'Weekend']);
    assert.ok(!names().includes('Heading text') && !names().includes('Folder'), 'other pages stay hidden');
  });

  await check('Notes holds a row per period, then the sections grid of the periods that are on', async () => {
    await openSettings(tab, 'notes');
    assert.equal(currentPage(tab), 'notes');
    assert.deepEqual(
      cardSettings(tab.containerEl, 'Where notes live').map((setting) => setting.name),
      Object.values(PERIOD_HEADINGS),
    );
    const on = PERIODS.filter((period) => ctx.plugin.settings.periods[period].enabled);
    for (const period of PERIODS) {
      const kinds = periodRow(tab, period).components.map((component) => component.kind);
      assert.deepEqual(kinds, on.includes(period) ? ['text', 'text', 'toggle'] : ['toggle'], period);
    }
    assert.deepEqual(gridColumns(tab), on.map((period) => period[0].toUpperCase() + period.slice(1)));
    assert.ok(!names().includes('Backups directory') && !names().includes('Heading text'));
  });

  await check('Display holds an Hours block card and a Numbers card, as in the lab', async () => {
    await openSettings(tab, 'display');
    assert.equal(currentPage(tab), 'display');
    assert.deepEqual(cardSettings(tab.containerEl, 'Hours block').map((setting) => setting.name), [
      'Heading text',
      'Heading level',
      'Insertion point',
    ]);
    assert.deepEqual(cardSettings(tab.containerEl, 'Numbers').map((setting) => setting.name), [
      'Decimal places',
      'Show share column',
      'Show zero-value rows',
    ]);
    assert.deepEqual(names(), [
      'Heading text',
      'Heading level',
      'Insertion point',
      'Decimal places',
      'Show share column',
      'Show zero-value rows',
    ]);
  });

  await check('a redraw keeps the current page; opening Settings again shows General', async () => {
    await openSettings(tab, 'display');
    tab.display();
    assert.equal(currentPage(tab), 'display');
    await openSettings(tab);
    assert.equal(currentPage(tab), 'general');
  });

  await check('arrow keys, Home and End move between page tabs and wrap around', async () => {
    await openSettings(tab);
    const press = async (key) => {
      const prevented = await pageTab(tab, currentPage(tab)).dispatch('keydown', { key });
      assert.ok(prevented, `${key} is handled`);
      return currentPage(tab);
    };
    assert.equal(await press('ArrowRight'), 'notes');
    assert.equal(await press('End'), 'display');
    assert.equal(await press('ArrowRight'), 'general');
    assert.equal(await press('ArrowLeft'), 'display');
    assert.equal(await press('Home'), 'general');
    assert.equal(El.activeElement, pageTab(tab, 'general'), 'focus follows the selected tab');
    assert.equal(await pageTab(tab, 'general').dispatch('keydown', { key: 'a' }), false, 'other keys are left alone');
  });

  await check('every setting is still reachable on one of the pages, and works there', async () => {
    const reachable = [];
    for (const page of ['general', 'notes', 'display']) {
      await openSettings(tab, page);
      reachable.push(...names());
    }
    for (const name of [
      'Backups directory',
      'First day of the week',
      'Weekend',
      'Heading text',
      'Heading level',
      'Insertion point',
      'Decimal places',
      'Show share column',
      'Show zero-value rows',
      ...Object.values(PERIOD_HEADINGS),
    ]) {
      assert.ok(reachable.includes(name), `"${name}" is reachable`);
    }

    await openSettings(tab, 'display');
    const decimals = cardSettings(tab.containerEl, 'Numbers')[0].components[0];
    await decimals.change('2');
    assert.equal(ctx.plugin.settings.decimals, 2);
    const level = cardSettings(tab.containerEl, 'Hours block')[1].components[0];
    await level.change('3');
    assert.equal(ctx.plugin.settings.headingLevel, 3);
    assert.equal(currentPage(tab), 'display', 'changing a setting keeps the page');
  });
}

// ---------------------------------------------------------------------------
// Scenario R — the Notes page: period rows and sections grid (#70)
// ---------------------------------------------------------------------------

async function scenarioR(runRoot) {
  group('Scenario R — the Notes page: period rows and the sections grid');

  const ctx = await setup({ runRoot, label: 'r-notes-page' });
  const tab = ctx.plugin.settingTabs[0];
  const settings = ctx.plugin.settings;

  await check("each row that is set up names today's note", async () => {
    await openSettings(tab, 'notes');
    assert.equal(periodRow(tab, 'daily').desc, `Today's note: ${FOLDER.daily}/2026-12-14.md`);
    assert.equal(periodRow(tab, 'yearly').desc, `Today's note: ${FOLDER.yearly}/2026.md`);
  });

  await check('typing in a folder box updates that row, its warning and setup health in place', async () => {
    await openSettings(tab, 'notes');
    const row = periodRow(tab, 'daily');
    const [folder, format] = textsOf(row);
    folder.inputEl.focus();

    await folder.change('');
    assert.equal(periodRow(tab, 'daily'), row, 'the page is not redrawn');
    assert.equal(row.desc, 'Set a folder, or no note is written.');
    assert.ok(row.descEl.hasClass('spt-text-warn') && folder.inputEl.hasClass('spt-input-warn'));
    assert.equal(El.activeElement, folder.inputEl, 'focus stays in the box');

    await format.change('YYYY/MM/DD');
    await folder.change(`${FOLDER.daily}/`);
    assert.equal(periodRow(tab, 'daily'), row);
    assert.equal(row.desc, `Today's note: ${FOLDER.daily}/2026/12/14.md`);
    assert.ok(!row.descEl.hasClass('spt-text-warn') && !folder.inputEl.hasClass('spt-input-warn'));

    await folder.change('');
    const badge = pageTab(tab, 'general').findAll((el) => el.hasClass('spt-page-tab-badge'))[0];
    assert.equal(badge.text, '1', "General's problem count follows while Notes stays open");
    await panelText(tab);
    assert.ok(
      healthChips(tab).includes('Daily notes: No folder. Edit.'),
      'setup health reflects the cleared folder',
    );
    await openSettings(tab, 'notes');
    await textsOf(periodRow(tab, 'daily'))[0].change(FOLDER.daily);
    await textsOf(periodRow(tab, 'daily'))[1].change('YYYY-MM-DD');
  });

  await check('turning a period off removes its boxes and its grid column; turning it on adds them back', async () => {
    await openSettings(tab, 'notes');
    assert.deepEqual(gridColumns(tab), ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'Yearly']);
    await toggleOf(periodRow(tab, 'monthly')).change(false);
    assert.equal(settings.periods.monthly.enabled, false);
    assert.deepEqual(gridColumns(tab), ['Daily', 'Weekly', 'Quarterly', 'Yearly']);
    assert.deepEqual(periodRow(tab, 'monthly').components.map((component) => component.kind), ['toggle']);
    assert.equal(periodRow(tab, 'monthly').desc, 'Off');
    assert.equal(gridBox(tab, 'monthly', 'total'), undefined);

    await toggleOf(periodRow(tab, 'monthly')).change(true);
    assert.deepEqual(gridColumns(tab), ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'Yearly']);
    assert.equal(textsOf(periodRow(tab, 'monthly'))[0].value, FOLDER.monthly, 'the folder is kept');
  });

  await check('with every period off there is no grid', async () => {
    const before = PERIODS.filter((period) => settings.periods[period].enabled);
    await openSettings(tab, 'notes');
    for (const period of before) await toggleOf(periodRow(tab, period)).change(false);
    assert.equal(sectionsGrid(tab), undefined);
    for (const period of before) await toggleOf(periodRow(tab, period)).change(true);
    assert.ok(sectionsGrid(tab));
  });

  await check('the grid offers a box only where the period can have the section, add-ons nested', async () => {
    await openSettings(tab, 'notes');
    assert.equal(gridBox(tab, 'daily', 'trackedDays'), undefined);
    assert.equal(gridBox(tab, 'monthly', 'monthTable'), undefined);
    assert.equal(gridBox(tab, 'yearly', 'change'), undefined);
    assert.ok(gridBox(tab, 'quarterly', 'monthTable'));
    const addOns = sectionsGrid(tab)
      .findAll((el) => el.tagName === 'tr' && el.hasClass('spt-grid-add-on'))
      .map((tr) => tr.findAll((el) => el.hasClass('spt-grid-name'))[0].text);
    assert.deepEqual(addOns, ['Tasks created', 'Share change']);
  });

  await check('ticking a grid box saves the section and the next render shows it', async () => {
    await openSettings(tab, 'notes');
    await setGridBox(tab, 'weekly', 'trackedDays', true);
    assert.equal(settings.periods.weekly.sections.trackedDays, true);
    const vaultPath = ctx.periodPath('weekly');
    await createPeriodNote(ctx, 'weekly');
    await refreshActiveNote(ctx, vaultPath);
    assert.match(ctx.read(vaultPath), /\*\*Tracked days: \d+ \/ \d+\*\*/);
    await setGridBox(tab, 'weekly', 'trackedDays', false);
    assert.equal(settings.periods.weekly.sections.trackedDays, false);
  });

  await check('an add-on box waits for what it adds to', async () => {
    await openSettings(tab, 'notes');
    await setGridBox(tab, 'weekly', 'tasksDone', false);
    const box = gridBox(tab, 'weekly', 'tasksCreated');
    assert.equal(box.disabled, true);
    assert.ok(box.parent.hasClass('spt-grid-off'));
    await setGridBox(tab, 'weekly', 'tasksDone', true);
    assert.equal(box.disabled, false, 'updated in place');
  });

  await check('the sample lines come from the Example and follow decimals and the share column', async () => {
    await openSettings(tab, 'notes');
    assert.equal(gridSample(tab, 'total'), 'Total: 6.50 h');
    assert.equal(gridSample(tab, 'trackedDays'), 'Tracked days: 6 / 7', 'a Sunday-to-Saturday week');
    assert.equal(gridSample(tab, 'projectTable'), '| Project | Hours | Share |\n| Writing | 2.50 h | 38% |');

    await openSettings(tab, 'display');
    await cardSettings(tab.containerEl, 'Numbers')[0].components[0].change('1');
    await toggleOf(cardSettings(tab.containerEl, 'Numbers')[1]).change(false);
    await openSettings(tab, 'notes');
    assert.equal(gridSample(tab, 'total'), 'Total: 6.5 h');
    assert.equal(gridSample(tab, 'projectTable'), '| Project | Hours |\n| Writing | 2.5 h |');
    assert.match(gridSample(tab, 'shareChange'), /^\| Project \| Hours \| Share \| Δ share \|/);
  });

  await check('Share change waits for the share column, with a hint saying so', async () => {
    await openSettings(tab, 'notes');
    await setGridBox(tab, 'weekly', 'projectTable', true);
    const box = gridBox(tab, 'weekly', 'shareChange');
    assert.equal(settings.showShare, false, 'hidden by the check before');
    assert.equal(box.disabled, true);
    assert.equal(box.parent.getAttribute('title'), 'Turn on Show share column first');
    await openSettings(tab, 'display');
    await toggleOf(cardSettings(tab.containerEl, 'Numbers')[1]).change(true);
    await openSettings(tab, 'notes');
    assert.equal(gridBox(tab, 'weekly', 'shareChange').disabled, false);
  });
}

// ---------------------------------------------------------------------------
// Scenario S — the note preview card under the sections grid (#71)
// ---------------------------------------------------------------------------

/** The note preview card's parts, or undefined when there is no card. */
function previewCard(tab) {
  const groupEl = tab.containerEl.findAll((el) => el.hasClass('spt-preview-card'))[0];
  if (!groupEl) return undefined;
  const one = (cls) => groupEl.findAll((el) => el.hasClass(cls))[0];
  const options = (cls) =>
    one(cls).findAll((el) => el.hasClass('spt-switch-option')).map((el) => ({
      key: el.getAttribute('data-spt-option'),
      label: el.text,
      pressed: el.getAttribute('aria-pressed') === 'true',
      el,
    }));
  const page = groupEl.findAll((el) => el.hasClass('spt-preview-page') && !el.hasClass('is-pending'))[0];
  return {
    periods: options('spt-preview-periods'),
    views: options('spt-preview-views'),
    why: settingsText(one('spt-preview-why')).join(''),
    path: page ? page.findAll((el) => el.hasClass('spt-preview-path'))[0].text : null,
    title: page ? page.findAll((el) => el.hasClass('spt-preview-title'))[0].text : null,
    block: page ? settingsText(page.findAll((el) => el.hasClass('spt-preview-block'))[0]).join('\n') : null,
  };
}

/** Waits until the card shows a note matching `predicate`. */
async function previewShows(tab, predicate, what) {
  await waitFor(() => {
    const shown = previewCard(tab);
    return Boolean(shown && shown.title && predicate(shown));
  }, what);
  return previewCard(tab);
}

async function scenarioS(runRoot) {
  group('Scenario S — the note preview card');

  const ctx = await setup({ runRoot, label: 's-note-preview' });
  const tab = ctx.plugin.settingTabs[0];
  const settings = ctx.plugin.settings;

  await check('the card opens on the Example of the first period that is on, rendered as Markdown', async () => {
    await openSettings(tab, 'notes');
    const shown = await previewShows(tab, (card) => card.title === '2025-06-18', 'the Example daily note');
    assert.deepEqual(shown.periods.map((option) => option.label), ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'Yearly']);
    assert.equal(shown.periods.find((option) => option.pressed).key, 'daily');
    assert.equal(shown.views.find((option) => option.pressed).key, 'example');
    assert.equal(shown.path, `${FOLDER.daily}/2025-06-18.md`);
    assert.match(shown.block, /\*\*Total: 6\.50 h\*\*/);
  });

  await check('with an hours snapshot the data switch offers Example, Last and So far, labelled for the period', async () => {
    await openSettings(tab, 'notes');
    let shown = await previewShows(tab, (card) => card.views.length === 3, 'three views');
    assert.deepEqual(shown.views.map((option) => option.label), ['Example', 'Yesterday', 'Today']);
    await shown.views[1].el.dispatch('click');
    shown = await previewShows(tab, (card) => card.title === '2026-12-13', 'yesterday');
    assert.equal(shown.views.find((option) => option.pressed).key, 'last');

    await shown.periods.find((option) => option.key === 'weekly').el.dispatch('click');
    shown = await previewShows(tab, (card) => card.periods.find((option) => option.pressed).key === 'weekly', 'the weekly note');
    assert.deepEqual(shown.views.map((option) => option.label), ['Example', 'Last week', 'This week so far']);
    assert.equal(shown.views.find((option) => option.pressed).key, 'last', 'the view stays picked');
  });

  await check('the picks survive a redraw while Settings stays open and reset when it closes', async () => {
    tab.display();
    let shown = await previewShows(tab, () => true, 'a note');
    assert.equal(shown.periods.find((option) => option.pressed).key, 'weekly');
    await openSettings(tab, 'notes');
    shown = await previewShows(tab, (card) => card.title === '2025-06-18', 'the Example daily note again');
    assert.equal(shown.views.find((option) => option.pressed).key, 'example');
  });

  await check('the period switch lists only periods that are on, and a grid tick redraws the note', async () => {
    await openSettings(tab, 'notes');
    await toggleOf(periodRow(tab, 'monthly')).change(false);
    let shown = await previewShows(tab, () => true, 'a note');
    assert.deepEqual(shown.periods.map((option) => option.key), ['daily', 'weekly', 'quarterly', 'yearly']);
    await toggleOf(periodRow(tab, 'monthly')).change(true);

    await setGridBox(tab, 'daily', 'tasksDone', false);
    await previewShows(tab, (card) => !/Tasks done/.test(card.block), 'the tasks line gone');
    await setGridBox(tab, 'daily', 'tasksDone', true);
    await previewShows(tab, (card) => /Tasks done/.test(card.block), 'the tasks line back');
  });

  await check('a period with nothing turned on says so', async () => {
    const before = { ...settings.periods.daily.sections };
    for (const name of Object.keys(settings.periods.daily.sections)) settings.periods.daily.sections[name] = false;
    await openSettings(tab, 'notes');
    const shown = await previewShows(tab, (card) => card.title === '2025-06-18', 'the daily note');
    assert.equal(shown.block, 'Nothing is turned on, so this note gets no block.');
    Object.assign(settings.periods.daily.sections, before);
  });

  await check('a view with nothing to show says so, and ticking a section there switches to Example', async () => {
    const before = { ...settings.periods.daily.sections };
    for (const name of Object.keys(before)) settings.periods.daily.sections[name] = name === 'focusSessions';
    await openSettings(tab, 'notes');
    let shown = await previewShows(tab, (card) => card.views.length === 3, 'three views');
    await shown.views.find((option) => option.key === 'soFar').el.dispatch('click');
    shown = await previewShows(tab, (card) => card.title === '2026-12-14', 'today');
    assert.equal(shown.block, 'The sections turned on have nothing to show, so this note gets no block.');
    assert.equal(shown.views.length, 3, 'the empty view stays in the data switch');

    await setGridBox(tab, 'daily', 'tasksDone', true);
    shown = await previewShows(tab, (card) => card.title === '2025-06-18', 'the Example fallback');
    assert.equal(shown.views.find((option) => option.pressed).key, 'example');
    assert.match(shown.block, /Tasks done/);

    for (const name of Object.keys(before)) settings.periods.daily.sections[name] = name === 'focusSessions';
    await openSettings(tab, 'notes');
    shown = await previewShows(tab, (card) => card.views.length === 3, 'three views');
    await shown.views.find((option) => option.key === 'soFar').el.dispatch('click');
    await previewShows(tab, (card) => card.title === '2026-12-14', 'today');
    await setGridBox(tab, 'daily', 'focusSessions', false);
    shown = await previewShows(tab, (card) => /^Nothing is turned on/.test(card.block), 'the cleared section gone');
    assert.equal(shown.views.find((option) => option.pressed).key, 'example');
    assert.equal(shown.why, 'Today has no Focus to show, so the preview switched to Example to show it being removed.');
    Object.assign(settings.periods.daily.sections, before);
  });

  await check('with every period off there is no card', async () => {
    const before = PERIODS.filter((period) => settings.periods[period].enabled);
    for (const period of before) settings.periods[period].enabled = false;
    await openSettings(tab, 'notes');
    assert.equal(previewCard(tab), undefined);
    for (const period of before) settings.periods[period].enabled = true;
  });

  const phone = await setup({ runRoot, label: 's-note-preview-mobile', desktop: false });
  await check('without an hours snapshot only Example is offered', async () => {
    const phoneTab = phone.plugin.settingTabs[0];
    await openSettings(phoneTab, 'notes');
    const shown = await previewShows(phoneTab, (card) => card.title === '2025-06-18', 'the Example daily note');
    assert.deepEqual(shown.views.map((option) => option.key), ['example']);
  });
}

// ---------------------------------------------------------------------------
// Scenario P — the weekend from the plugin's settings, chosen with the week strip
// ---------------------------------------------------------------------------

/** The weekend setting, its strip's cells and its note, freshly drawn by the tab. */
function weekStripView(plugin, { redraw = true } = {}) {
  const tab = plugin.settingTabs[0];
  if (redraw) {
    tab.hide();
    tab.display();
  }
  const setting = allSettings(tab.containerEl).find((candidate) => candidate.name === 'Weekend');
  assert.ok(setting, 'the settings tab has a "Weekend" setting');
  const [strip] = setting.infoEl.findAll((el) => el.hasClass('spt-week-strip'));
  const [note] = setting.infoEl.findAll((el) => el.hasClass('spt-week-strip-note'));
  assert.ok(strip, 'the Weekend setting has a week strip');
  const cells = strip.children;
  return {
    setting,
    strip,
    note,
    cells,
    labels: cells.map((cell) => cell.getAttribute('aria-label')),
    names: cells.map((cell) => cell.children[0].text),
    shape: cells
      .map((cell) => {
        let mark = cell.hasClass('is-weekend') ? 'W' : '.';
        if (cell.hasClass('joins-previous')) mark = `<${mark}`;
        if (cell.hasClass('joins-next')) mark = `${mark}>`;
        return mark;
      })
      .join(' '),
    tabStops: cells.filter((cell) => cell.getAttribute('tabindex') === '0'),
  };
}

const focusedLabel = () => (El.activeElement ? El.activeElement.getAttribute('aria-label') : null);

async function press(cell, key) {
  return cell.dispatch('keydown', { key });
}

async function scenarioT(runRoot) {
  group('Scenario T — folder suggestions in the period folder boxes');

  const ctx = await setup({ runRoot, label: 't-folder-suggestions' });
  for (const folder of ['Archive/Old days', 'Attachments']) {
    ctx.gfs.mkdirSync(path.join(ctx.vaultRoot, folder), { recursive: true });
  }
  const tab = ctx.plugin.settingTabs[0];
  const folderBox = async (period) => {
    await openSettings(tab, 'notes');
    return textsOf(periodRow(tab, period))[0].inputEl;
  };
  const rows = (box) => box.suggest.suggestEl.children;
  const rowText = (row) => row.children.map((part) => part.text).join('');
  const listed = (box) => (box.suggest.isOpen ? rows(box).map(rowText) : []);
  const focusOn = async (box) => {
    box.focus();
    await box.trigger('focus');
  };
  const typeIn = async (box, value) => {
    box.focus();
    box.value = value;
    await box.trigger('input');
  };

  await check('focusing an empty box lists every folder, not the vault root or the config folder', async () => {
    const box = await folderBox('daily');
    box.value = '';
    await focusOn(box);
    const all = listed(box);
    assert.deepEqual(
      [...all].sort(),
      [
        '99 - Meta',
        '99 - Meta/01 - Periodic Notes',
        ...Object.values(FOLDER),
        'Archive',
        'Archive/Old days',
        'Attachments',
        path.posix.dirname(fixture.UNRELATED_NOTE),
      ].sort(),
    );
    const loadOrder = ctx.harness.vault.getAllFolders(false).map((folder) => folder.path);
    assert.deepEqual(all, loadOrder, "in the vault's own order");
  });

  await check('typing narrows the list to matching folders, best first, with the match highlighted', async () => {
    const box = await folderBox('daily');
    await typeIn(box, 'da');
    const all = listed(box);
    assert.deepEqual(all.slice(0, 2).sort(), [FOLDER.daily, 'Archive/Old days'].sort(), 'whole matches lead');
    assert.ok(!all.includes('Attachments'), 'a folder without the letters is gone');
    const lit = rows(box)[0].children.filter((part) => part.hasClass('suggestion-highlight'));
    assert.deepEqual(lit.map((part) => part.text.toLowerCase()), ['da']);
  });

  await check('picking a folder fills the box, saves it, updates the row and closes the list', async () => {
    const box = await folderBox('weekly');
    await typeIn(box, 'old');
    await rows(box)[0].dispatch('click');
    assert.equal(box.value, 'Archive/Old days');
    assert.equal(ctx.periodSettings().weekly.folder, 'Archive/Old days');
    assert.equal(box.suggest.isOpen, false);
    await waitFor(() => periodRow(tab, 'weekly').desc.includes('Archive/Old days/'), 'the row line');
    await waitFor(() => {
      const saved = JSON.parse(ctx.gfs.readFileSync(path.join(ctx.pluginDir, 'data.json'), 'utf8'));
      return saved.periods.weekly.folder === 'Archive/Old days';
    }, 'data.json');
  });

  await check('at most 100 folders are listed', async () => {
    for (let n = 0; n < 101; n += 1) {
      ctx.gfs.mkdirSync(path.join(ctx.vaultRoot, 'Many', String(n)), { recursive: true });
    }
    const box = await folderBox('daily');
    await typeIn(box, 'many');
    assert.equal(listed(box).length, 100);
  });

  await check('only the folder boxes suggest folders', async () => {
    await openSettings(tab, 'notes');
    for (const period of Object.keys(fixture.periodSettings())) {
      const [folder, format] = textsOf(periodRow(tab, period));
      assert.ok(folder.inputEl.suggest, `${period} folder`);
      assert.equal(format.inputEl.suggest, undefined, `${period} format`);
    }
    await pageTab(tab, 'general').dispatch('click');
    const backups = cardSettings(tab.containerEl, 'Backups')[0].components[0];
    assert.equal(backups.inputEl.suggest, undefined);
  });
}

async function scenarioP(runRoot) {
  group('Scenario P — the weekend from the plugin\'s settings, chosen with the week strip');

  const ctx = await setup({ runRoot, label: 'p-weekend-strip', weekStart: null });
  const dataJson = () => JSON.parse(ctx.gfs.readFileSync(path.join(ctx.pluginDir, 'data.json'), 'utf8'));

  await check('the plugin ships styles.css next to main.js, installed with it', () => {
    assert.deepEqual(fs.readdirSync(PLUGIN_SOURCE).sort(), ['main.js', 'manifest.json', 'styles.css']);
    assert.ok(ctx.gfs.existsSync(path.join(ctx.pluginDir, 'styles.css')));
  });

  await check('a fresh install\'s weekend is Saturday and Sunday, one block at the end of a Monday week', () => {
    assert.deepEqual(ctx.loaded.settings.weekendDays, [0, 6]);
    const view = weekStripView(ctx.plugin);
    assert.ok(view.setting.settingEl.hasClass('spt-weekend-setting'));
    assert.equal(view.strip.getAttribute('role'), 'group');
    assert.deepEqual(view.labels, ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
    assert.deepEqual(view.names, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    assert.equal(view.shape, '. . . . . W> <W');
    assert.deepEqual(view.cells.map((cell) => cell.getAttribute('aria-pressed')), ['false', 'false', 'false', 'false', 'false', 'true', 'true']);
    assert.ok(view.cells.every((cell) => cell.tagName === 'button' && cell.getAttribute('type') === 'button'));
    assert.ok(view.cells.every((cell) => cell.children[1].hasClass('spt-week-day-mark')), 'every cell has a mark');
    assert.equal(view.setting.desc, 'Saturday and Sunday. Used for the weekend share.');
    assert.equal(view.note.text, '');
  });

  await check('the strip is one Tab stop; arrows, Home and End move the focus and stop at the ends', async () => {
    const view = weekStripView(ctx.plugin);
    assert.equal(view.tabStops.length, 1);
    assert.equal(view.tabStops[0].getAttribute('aria-label'), 'Monday');

    assert.equal(await press(view.cells[0], 'ArrowRight'), true);
    assert.equal(focusedLabel(), 'Tuesday');
    assert.deepEqual(weekStripView(ctx.plugin, { redraw: false }).tabStops.map((cell) => cell.getAttribute('aria-label')), ['Tuesday']);
    await press(view.cells[1], 'End');
    assert.equal(focusedLabel(), 'Sunday');
    await press(view.cells[6], 'ArrowRight');
    assert.equal(focusedLabel(), 'Sunday');
    await press(view.cells[6], 'Home');
    assert.equal(focusedLabel(), 'Monday');
    await press(view.cells[0], 'ArrowLeft');
    assert.equal(focusedLabel(), 'Monday');
    assert.equal(await press(view.cells[0], 'Tab'), false, 'Tab leaves the strip');
    assert.deepEqual(ctx.plugin.settings.weekendDays, [0, 6], 'moving never toggles');
  });

  await check('in a right-to-left layout the arrow keys are mirrored', async () => {
    const view = weekStripView(ctx.plugin);
    const original = globalThis.getComputedStyle;
    globalThis.getComputedStyle = () => ({ direction: 'rtl' });
    try {
      await press(view.cells[2], 'ArrowLeft');
      assert.equal(focusedLabel(), 'Thursday');
      await press(view.cells[3], 'ArrowRight');
      assert.equal(focusedLabel(), 'Wednesday');
    } finally {
      if (original === undefined) delete globalThis.getComputedStyle;
      else globalThis.getComputedStyle = original;
    }
  });

  await check('clicking Friday adds it to the weekend, saved, joined to Saturday and named in the description', async () => {
    await weekStripView(ctx.plugin).cells[4].dispatch('click');
    assert.deepEqual(ctx.plugin.settings.weekendDays, [0, 5, 6]);
    assert.deepEqual(dataJson().weekendDays, [0, 5, 6]);
    const view = weekStripView(ctx.plugin, { redraw: false });
    assert.equal(view.shape, '. . . . W> <W> <W');
    assert.equal(view.setting.desc, 'Friday, Saturday and Sunday. Used for the weekend share.');
    assert.equal(focusedLabel(), 'Friday', 'the focus stays on the toggled day');
  });

  await check('Space and Enter toggle the focused day', async () => {
    let view = weekStripView(ctx.plugin, { redraw: false });
    assert.equal(await press(view.cells[4], ' '), true);
    assert.deepEqual(ctx.plugin.settings.weekendDays, [0, 6]);
    view = weekStripView(ctx.plugin, { redraw: false });
    assert.equal(view.tabStops[0].getAttribute('aria-label'), 'Friday');
    assert.equal(await press(view.cells[0], 'Enter'), true);
    assert.deepEqual(ctx.plugin.settings.weekendDays, [0, 1, 6]);
    assert.equal(focusedLabel(), 'Monday');
    await press(weekStripView(ctx.plugin, { redraw: false }).cells[0], 'Enter');
    assert.deepEqual(dataJson().weekendDays, [0, 6]);
  });

  await check('choosing Sunday as the first day reorders the strip at once: the weekend splits into the two ends', async () => {
    const dropdown = weekStartDropdown(ctx.plugin);
    const tab = ctx.plugin.settingTabs[0];
    await dropdown.change('0');
    const view = weekStripView(ctx.plugin, { redraw: false });
    assert.ok(allSettings(tab.containerEl).includes(view.setting), 'the strip was redrawn in place');
    assert.deepEqual(view.labels, ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
    assert.equal(view.shape, 'W . . . . . W');
    assert.equal(view.setting.desc, 'Sunday and Saturday. Used for the weekend share.');
    await dropdown.change('1');
    assert.deepEqual(weekStripView(ctx.plugin, { redraw: false }).labels[0], 'Monday');
  });

  const weeklyKey = '2026-W51';
  const weekendLine = async () => {
    const vaultPath = ctx.periodPath('weekly', weeklyKey);
    if (!ctx.exists(vaultPath)) await createPeriodNote(ctx, 'weekly', weeklyKey);
    ctx.clearNotices();
    await refreshActiveNote(ctx, vaultPath);
    const match = /\*\*Weekend: [^*]+\*\*/.exec(ctx.read(vaultPath));
    return match ? match[0] : null;
  };

  await check('weekend share follows the strip on the next render', async () => {
    const tab = await openSettings(ctx.plugin.settingTabs[0], 'notes');
    await setGridBox(tab, 'weekly', 'weekendShare', true);

    // Mon 14 Dec 3.5 h, Tue 15 Dec 3 h, Sun 20 Dec 1 h: 7.5 h in W51.
    assert.equal(await weekendLine(), '**Weekend: 1.00 h (13%)**');
    await weekStripView(ctx.plugin).cells[0].dispatch('click');
    assert.equal(await weekendLine(), '**Weekend: 4.50 h (60%)**');
  });

  await check('an empty weekend and all seven days show the inline note and leave weekend share out', async () => {
    const NOTE = 'Notes show no weekend share while the weekend is empty or has all seven days.';
    for (const index of [0, 5, 6]) await weekStripView(ctx.plugin).cells[index].dispatch('click');
    assert.deepEqual(ctx.plugin.settings.weekendDays, []);
    let view = weekStripView(ctx.plugin, { redraw: false });
    assert.equal(view.shape, '. . . . . . .');
    assert.equal(view.setting.desc, 'No weekend days. Used for the weekend share.');
    assert.equal(view.note.text, NOTE);
    assert.equal(await weekendLine(), null);

    for (let index = 0; index < 7; index += 1) await weekStripView(ctx.plugin).cells[index].dispatch('click');
    assert.deepEqual(ctx.plugin.settings.weekendDays, [0, 1, 2, 3, 4, 5, 6]);
    view = weekStripView(ctx.plugin, { redraw: false });
    assert.equal(view.shape, 'W> <W> <W> <W> <W> <W> <W');
    assert.equal(view.setting.desc, 'Every day. Used for the weekend share.');
    assert.equal(view.note.text, NOTE);
    assert.equal(await weekendLine(), null);

    await weekStripView(ctx.plugin).cells[2].dispatch('click');
    assert.equal(weekStripView(ctx.plugin, { redraw: false }).note.text, '');
  });
}

// ---------------------------------------------------------------------------
// U. Import (#48)
// ---------------------------------------------------------------------------

/** The Notes page's import row, or undefined when there is none. */
function importRow(tab) {
  return cardSettings(tab.containerEl, 'Where notes live').find(
    (setting) => setting.name === 'Import settings from',
  );
}

const buttonsOf = (setting) => setting.components.filter((component) => component.kind === 'button');

/** The dialog's changes as [name, description] rows. */
const dialogChanges = (modal) =>
  modal.contentEl.settings.filter((setting) => setting.name).map((setting) => [setting.name, setting.desc]);

/** A button of the open dialog, by its text. */
const dialogButton = (modal, text) =>
  modal.contentEl.settings.flatMap(buttonsOf).find((button) => button.text === text);

async function scenarioU(runRoot) {
  group('Scenario U — import from another tool');

  // A config folder of its own: the adapter must follow it.
  const configDir = '.config-u';
  const source = `${configDir}/daily-notes.json`;
  const saved = '{\n  "folder": "Journal",\n  "format": "DD.MM.YYYY",\n  "template": "Templates/Daily"\n}';
  const ctx = await setup({ runRoot, label: 'u-import', desktop: false, configDir });
  const tab = ctx.plugin.settingTabs[0];
  const dataJson = () => fs.readFileSync(path.join(ctx.pluginDir, 'data.json'), 'utf8');
  const openDialog = async () => {
    const before = ctx.harness.app.__modals.length;
    await buttonsOf(importRow(tab))[0].click();
    await waitFor(() => ctx.harness.app.__modals.length > before, 'the import dialog');
    return lastModal(ctx);
  };

  await check('with nothing saved there is no import row', async () => {
    await openSettings(tab, 'notes');
    await sleep(50);
    assert.equal(importRow(tab), undefined);
  });

  await check('saved Daily notes settings put a row with one button above the periods', async () => {
    // Not in core-plugins.json: a disabled plugin is still a source.
    ctx.write(source, saved);
    await openSettings(tab, 'notes');
    await waitFor(() => importRow(tab), 'the import row');
    assert.equal(cardSettings(tab.containerEl, 'Where notes live')[0], importRow(tab));
    assert.deepEqual(buttonsOf(importRow(tab)).map((button) => button.text), ['Daily notes']);
  });

  await check('the dialog lists each change, and Cancel changes nothing', async () => {
    const before = dataJson();
    const modal = await openDialog();
    assert.equal(modal.titleEl.text, 'Import from Daily notes');
    assert.deepEqual(dialogChanges(modal), [
      ['Daily folder', `${FOLDER.daily} → Journal`],
      ['Daily filename format', 'YYYY-MM-DD → DD.MM.YYYY'],
    ]);
    await dialogButton(modal, 'Cancel').click();
    assert.equal(modal.opened, false);
    assert.equal(dataJson(), before);
    assert.equal(ctx.periodSettings().daily.folder, FOLDER.daily);
  });

  await check('Import saves and redraws the Notes page, leaving the source as it was', async () => {
    const modal = await openDialog();
    await dialogButton(modal, 'Import').click();
    assert.equal(modal.opened, false);
    await waitFor(() => textsOf(periodRow(tab, 'daily'))[0].value === 'Journal', 'the redrawn daily row');
    assert.equal(textsOf(periodRow(tab, 'daily'))[1].value, 'DD.MM.YYYY');
    assert.equal(JSON.parse(dataJson()).periods.daily.folder, 'Journal');
    assert.equal(ctx.read(source), saved);
  });

  await check('a source that matches says so and offers nothing to import', async () => {
    const modal = await openDialog();
    assert.match(settingsText(modal.contentEl).join('\n'), /Your settings already match Daily notes\./);
    assert.equal(dialogButton(modal, 'Import'), undefined);
    assert.ok(dialogButton(modal, 'Cancel'));
  });

  await check('the row goes once the source is gone', async () => {
    ctx.gfs.rmSync(path.join(ctx.vaultRoot, source));
    await openSettings(tab, 'notes');
    await waitFor(() => !importRow(tab), 'the import row to go');
  });

  await check('Calendar Plus is imported from its plugin folder, with week start and weekend', async () => {
    const plus = `${configDir}/plugins/calendar-plus/data.json`;
    const off = { enabled: false, format: '', folder: '', template: '' };
    const saved = JSON.stringify({
      weekStart: 'monday',
      weekendDays: [5, 6],
      daily: { enabled: true, format: 'DD.MM.YYYY', folder: 'Journal', template: '' },
      weekly: off,
    });
    ctx.write(plus, saved);
    await openSettings(tab, 'notes');
    await waitFor(() => importRow(tab), 'the import row');
    assert.deepEqual(buttonsOf(importRow(tab)).map((button) => button.text), ['Calendar Plus']);

    const modal = await openDialog();
    assert.deepEqual(dialogChanges(modal), [
      ['First day of the week', 'Sunday → Monday'],
      ['Weekend', 'Saturday and Sunday → Friday and Saturday'],
    ]);
    await dialogButton(modal, 'Import').click();
    await waitFor(() => JSON.parse(dataJson()).weekStart === 1, 'the saved week start');
    assert.deepEqual(JSON.parse(dataJson()).weekendDays, [5, 6]);
    assert.equal(ctx.read(plus), saved);
  });

  await check('Periodic Notes and Calendar are read from their plugin folders', async () => {
    const sources = {
      [`${configDir}/plugins/periodic-notes/data.json`]: JSON.stringify({
        daily: { enabled: true, format: '', folder: 'Periodic', template: '' },
      }),
      [`${configDir}/plugins/calendar/data.json`]: JSON.stringify({
        weekStart: 'locale',
        showWeeklyNote: true,
        weeklyNoteFolder: 'Weeks',
      }),
    };
    ctx.gfs.rmSync(path.join(ctx.vaultRoot, `${configDir}/plugins/calendar-plus/data.json`));
    for (const [file, text] of Object.entries(sources)) ctx.write(file, text);
    await openSettings(tab, 'notes');
    await waitFor(
      () => importRow(tab) && buttonsOf(importRow(tab))[0].text === 'Periodic Notes',
      'the redrawn import row',
    );
    assert.deepEqual(buttonsOf(importRow(tab)).map((button) => button.text), [
      'Periodic Notes',
      'Calendar',
    ]);
    for (const [file, text] of Object.entries(sources)) assert.equal(ctx.read(file), text);
  });
}

async function main() {
  const keep = process.argv.includes('--keep');
  const runRoot = paths.disposableRoot('sp-acceptance-run');
  const started = new Date();

  console.log('Super Productive Time — acceptance run');
  console.log(`  disposable root: ${runRoot}`);
  console.log(`  node: ${process.version}  platform: ${process.platform}  TZ: ${process.env.TZ}`);
  console.log(`  plugin source: ${PLUGIN_SOURCE}`);

  try {
    await scenarioA(runRoot);
    await scenarioB(runRoot);
    await scenarioC(runRoot);
    await scenarioD(runRoot);
    await scenarioE(runRoot);
    await scenarioF(runRoot);
    await scenarioG(runRoot);
    await scenarioH(runRoot);
    await scenarioI(runRoot);
    await scenarioJ(runRoot);
    await scenarioK(runRoot);
    await scenarioL(runRoot);
    await scenarioM(runRoot);
    await scenarioN(runRoot);
    await scenarioO(runRoot);
    await scenarioP(runRoot);
    await scenarioQ(runRoot);
    await scenarioR(runRoot);
    await scenarioS(runRoot);
    await scenarioT(runRoot);
    await scenarioU(runRoot);
  } catch (error) {
    checks.push({ group: 'harness', name: 'the run itself', ok: false, error });
    console.log(`\n  ✘ the run stopped early: ${error && error.stack ? error.stack : error}`);
  }

  group('Disposable-path guarantee');

  await check('no scenario created a super-productive-time folder in its vault', () => {
    for (const ctx of contexts) {
      if (ctx.seedsOldVaultSnapshot) continue;
      assert.equal(
        ctx.exists(OLD_VAULT_FOLDER),
        false,
        `scenario ${ctx.label} has a ${OLD_VAULT_FOLDER}/ vault folder`,
      );
    }
  });

  await check('every path written by the harness or the plugin is under the run root', () => {
    const all = contexts.flatMap((ctx) => ctx.guard.writes.map((written) => ({ label: ctx.label, written })));
    assert.ok(all.length > 0, 'the run should have written something');
    for (const { label, written } of all) {
      assert.ok(
        paths.isInsideOrEqual(written, runRoot),
        `scenario ${label} wrote outside the disposable root: ${written}`,
      );
    }
    facts.writes = all.length;
    facts.writesByScenario = Object.fromEntries(
      contexts.map((ctx) => [ctx.label, ctx.guard.writes.length]),
    );
  });

  const failed = checks.filter((item) => !item.ok);
  const passed = checks.length - failed.length;

  console.log('\n──────────────────────────────────────────────────────────────');
  console.log(`Run root: ${runRoot}${keep ? ' (kept)' : ''}`);
  console.log(`Checks:   ${passed} passed, ${failed.length} failed, ${checks.length} total`);
  if (facts.scenarioA) {
    console.log(
      `Totals:   daily ${facts.scenarioA.daily} h, weekly ${facts.scenarioA.weekly} h, ` +
        `monthly ${facts.scenarioA.monthly} h, quarterly ${facts.scenarioA.quarterly} h, ` +
        `yearly ${facts.scenarioA.yearly} h`,
    );
  }
  if (facts.scenarioC) {
    console.log(
      `Backfill: promised ${JSON.stringify(facts.scenarioC.promised)}, ` +
        `executed ${JSON.stringify(facts.scenarioC.executed)}, ` +
        `repeat ${JSON.stringify(facts.scenarioC.repeat)}`,
    );
  }
  if (facts.scenarioD) {
    console.log(`Refresh:  today ${facts.scenarioD.today}, all ${facts.scenarioD.all}`);
  }
  if (facts.scenarioF) {
    console.log(`Refusal:  duplicate hours blocks left byte-identical (line ${facts.scenarioF.line})`);
  }
  if (facts.scenarioG) {
    console.log(`Recognition: ${facts.scenarioG.notices} Notices, no raw reason codes`);
  }
  if (facts.scenarioI) {
    console.log(`Repairs:  ${facts.scenarioI.markerCases} marker refusals stay actionable`);
  }
  if (facts.scenarioJ) {
    console.log(`Panel:    ${facts.scenarioJ.panel}`);
  }
  if (facts.scenarioK) {
    console.log(`Startup:  ${facts.scenarioK.startup} startup notice(s) checked`);
  }
  if (facts.scenarioL) {
    console.log(`Backfill warnings: ${facts.scenarioL.rows} disabled rows stay actionable`);
  }
  if (facts.scenarioM && facts.scenarioM.bulk) {
    console.log(
      `Activity: bulk refreshed ${facts.scenarioM.bulk.refreshed}, skipped ${facts.scenarioM.bulk.skipped}; ` +
        `backfill creates ${JSON.stringify(facts.scenarioM.backfill)}`,
    );
  }
  console.log(`Writes:   ${facts.writes || 0} file operations, all inside the run root`);
  console.log(
    `Result:   ${failed.length === 0 ? 'PASS' : 'FAIL'} (${passed}/${checks.length} checks)` +
      ` — ${started.toISOString()}`,
  );
  console.log('──────────────────────────────────────────────────────────────');

  if (failed.length > 0) {
    console.log('\nFailures:');
    for (const item of failed) {
      console.log(`  ✘ ${item.group}: ${item.name}`);
      if (item.error) console.log(`    ${item.error.message}`);
    }
  }

  if (!keep && failed.length === 0) {
    fs.rmSync(runRoot, { recursive: true, force: true });
  } else if (!keep) {
    console.log(`\nThe failing run root was kept for inspection: ${runRoot}`);
  }

  process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
