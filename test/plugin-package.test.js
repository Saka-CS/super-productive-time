'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const PLUGIN_DIR = path.join(__dirname, '..', 'super-productive-time');
const SOURCE_DIR = path.join(__dirname, '..', 'src');
const BUNDLE = path.join(PLUGIN_DIR, 'main.js');

const FILESYSTEM_MODULES = ['fs', 'path', 'os', 'child_process'];
const ENGINE_MODULES = fs
  .readdirSync(SOURCE_DIR)
  .filter((name) => name.endsWith('.js') && name !== 'main.js')
  .sort();

function read(name) {
  return fs.readFileSync(path.join(SOURCE_DIR, name), 'utf8');
}

/**
 * A minimal `obsidian` module, enough for the adapter to evaluate. The loader is
 * the point: Obsidian hands plugin code its own `require`, which resolves only
 * `obsidian` and Node built-ins. Relative paths throw, exactly as they do in the
 * app, so a multi-file main.js cannot slip through here again.
 */
function createObsidianStub() {
  return {
    Plugin: class Plugin {},
    PluginSettingTab: class PluginSettingTab {
      constructor(app, plugin) {
        this.app = app;
        this.plugin = plugin;
      }
    },
    Setting: class Setting {},
    Modal: class Modal {},
    Notice: class Notice {},
    TFile: class TFile {},
    TFolder: class TFolder {},
    Platform: { isDesktopApp: true },
    normalizePath: (value) => String(value == null ? '' : value).replace(/^\/+|\/+$/g, ''),
    moment: () => ({}),
  };
}

/** Loads `entry` the way Obsidian does: `obsidian` resolves, relative paths do not. */
function loadAsObsidian(entry, stub) {
  const original = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'obsidian') return stub;
    if (request.startsWith('.')) throw new Error(`Cannot find module '${request}'`);
    return original.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve(entry)];
    return require(entry);
  } finally {
    Module._load = original;
  }
}

test('the plugin manifest declares the agreed identity and packaging', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'manifest.json'), 'utf8'));

  assert.equal(manifest.id, 'super-productive-time');
  assert.equal(manifest.name, 'Super Productive Time');
  assert.equal(manifest.version, '1.0.0');
  assert.equal(manifest.minAppVersion, '1.8.7');
  assert.equal(manifest.isDesktopOnly, false);
  assert.equal(fs.existsSync(path.join(PLUGIN_DIR, 'styles.css')), false);
});

test('every engine module loads in Node and none reaches for Obsidian or the filesystem', () => {
  // Dynamically list the directory so a new engine file cannot quietly bring
  // in `obsidian`, Node's filesystem modules or `window.require`.
  assert.ok(ENGINE_MODULES.includes('engine.js'));
  assert.ok(ENGINE_MODULES.includes('render.js'));
  assert.ok(ENGINE_MODULES.includes('decorate.js'));
  assert.ok(ENGINE_MODULES.includes('snapshot.js'));
  assert.ok(ENGINE_MODULES.includes('discover.js'));

  for (const name of ENGINE_MODULES) {
    const fullPath = path.join(SOURCE_DIR, name);
    const source = read(name);

    assert.doesNotMatch(source, /require\(\s*['"]obsidian['"]\s*\)/, name);
    for (const moduleName of FILESYSTEM_MODULES) {
      assert.doesNotMatch(
        source,
        new RegExp(`require\\(\\s*['"]${moduleName}['"]\\s*\\)`),
        `${name} must not require ${moduleName}`,
      );
    }
    assert.doesNotMatch(source, /window\.require/, name);
    assert.ok(require(fullPath), `${name} should load`);
  }

  const discoverySource = fs.readFileSync(path.join(SOURCE_DIR, 'discover.js'), 'utf8');
  assert.doesNotMatch(discoverySource, /process\.(platform|env)|os\.homedir\s*\(/);
});

test('render, decorate and snapshot never reference a filesystem module', () => {
  for (const name of ['render.js', 'decorate.js', 'snapshot.js']) {
    const source = read(name);
    assert.doesNotMatch(source, /['"](?:node:)?(?:fs|path|os|child_process)['"]/, name);
    assert.doesNotMatch(source, /window\.require/, name);
    assert.doesNotMatch(source, /Platform\./, name);
  }
});

test('filesystem access is gated by Platform.isDesktopApp in the adapter and the gate is testable', () => {
  const main = read('main.js');
  assert.match(main, /Platform\.isDesktopApp/, 'the adapter must ask Obsidian about the platform');
  assert.match(main, /require\('\.\/platform\.js'\)/, 'the adapter must use the shared gate');
  assert.match(main, /desktopOnly\(/, 'the adapter must go through the gate');
  assert.doesNotMatch(main, /backupCapability/, 'the adapter must not resolve a backups capability');
  assert.doesNotMatch(
    main,
    /\n\s*backups:\s*\(\)\s*=>/,
    'the environment supplies discovery, not a pre-bound backups capability',
  );
  assert.ok(
    main.indexOf('Platform.isDesktopApp') < main.indexOf('window.require'),
    'the desktop check must come before any filesystem access',
  );

  const { desktopOnly } = require(path.join(SOURCE_DIR, 'platform.js'));

  let opened = 0;
  const create = () => {
    opened += 1;
    return { kind: 'capability' };
  };

  assert.equal(desktopOnly({ isDesktop: false, create }), null);
  assert.equal(opened, 0, 'mobile must not open the filesystem');

  assert.equal(desktopOnly({ isDesktop: undefined, create }), null);
  assert.equal(opened, 0, 'an unknown platform must not open the filesystem');

  assert.deepEqual(desktopOnly({ isDesktop: true, create }), { kind: 'capability' });
  assert.equal(opened, 1);
});

test('main.js is a self-contained bundle of src/, with no relative requires', () => {
  const bundle = fs.readFileSync(BUNDLE, 'utf8');

  assert.doesNotMatch(
    bundle,
    /(?<![\w$.])require\(\s*['"]\.\//,
    'Obsidian cannot resolve relative requires, so the bundle must not contain any',
  );
  assert.match(bundle, /module\.exports = __require\('main\.js'\)/, 'the bundle needs an entry point');

  // The committed file must be exactly what the build script produces; otherwise
  // an edit to src/ would silently ship stale behaviour.
  const { buildPlugin } = require(path.join(__dirname, '..', 'scripts', 'build-plugin.js'));
  assert.equal(bundle, buildPlugin(), 'super-productive-time/main.js is stale; run `npm run build`');
});

test('the committed main.js loads under Obsidian\'s require rules', () => {
  const stub = createObsidianStub();
  const PluginClass = loadAsObsidian(BUNDLE, stub);

  assert.equal(typeof PluginClass, 'function');
  assert.ok(
    PluginClass.prototype instanceof stub.Plugin,
    'the entry point must export the plugin class itself',
  );
});

test('a multi-file adapter is rejected by the same loader, proving the test discriminates', () => {
  const stub = createObsidianStub();
  const adapter = path.join(SOURCE_DIR, 'main.js');

  assert.throws(
    () => loadAsObsidian(adapter, stub),
    /Cannot find module '\.\/engine\.js'/,
    'this is the exact failure Obsidian reported for the unbundled plugin',
  );
});
