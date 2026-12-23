'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Module = require('node:module');
const esbuild = require('esbuild');

const { builtPluginCopy } = require('./helpers.js');

const REPO = path.join(__dirname, '..');
const PLUGIN_DIR = path.join(REPO, 'super-productive-time');
const SOURCE_DIR = path.join(REPO, 'src');
const BUNDLE = path.join(PLUGIN_DIR, 'main.js');

const FILESYSTEM_MODULES = ['fs', 'path', 'os', 'child_process'];
const SOURCE_MODULES = fs.readdirSync(SOURCE_DIR).filter((name) => /\.ts$/.test(name)).sort();
const ENGINE_MODULES = SOURCE_MODULES.filter((name) => name !== 'main.ts');

function read(name) {
  return fs.readFileSync(path.join(SOURCE_DIR, name), 'utf8');
}

/**
 * Every module `source` asks for at run time, through `require`, `import` or
 * `export … from`. `import type` and `export type` are erased before the code
 * runs, so they do not count. A `node:` prefix is dropped.
 */
function requestedModules(source) {
  const pattern =
    /(?:\b(?:require|import)\(\s*|\b(?:import|export)\s+(?!type\s+(?!from\b))[^'"`;()]*?\bfrom\s*|\bimport\s*)(['"`])([^'"`\n]+)\1/g;
  return [...source.matchAll(pattern)].map((match) => match[2].replace(/^node:/, ''));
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
    AbstractInputSuggest: class AbstractInputSuggest {},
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
  // 1.11.0 brings SettingGroup, the native cards the settings pages are built from (#68).
  assert.equal(manifest.minAppVersion, '1.11.0');
  assert.equal(manifest.isDesktopOnly, false);
});

test('the distribution folder holds only the three files the community installer downloads', () => {
  assert.deepEqual(fs.readdirSync(PLUGIN_DIR).sort(), ['main.js', 'manifest.json', 'styles.css']);
});

/** The rules of a plain stylesheet (no nesting, no at-rules but @media): [selectors, body]. */
function cssRules(text) {
  const withoutComments = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(withoutComments))) {
    rules.push({ selectors: match[1].split(',').map((part) => part.trim()), body: match[2] });
  }
  return rules;
}

/** CSS specificity of a simple selector list entry as [ids, classes + pseudo-classes + attributes, elements]. */
function specificity(raw) {
  // :not() and :is() count as their argument; :where() counts nothing.
  const selector = raw.replace(/:where\([^)]*\)/g, '').replace(/:(?:not|is)\(([^)]*)\)/g, ' $1');
  const ids = (selector.match(/#[\w-]+/g) || []).length;
  const classes = (selector.match(/\.[\w-]+|:(?!:)[\w-]+|\[[^\]]*\]/g) || []).length;
  const elements = (selector.replace(/[.#:][\w-]+|\[[^\]]*\]/g, ' ').match(/\b[a-z][\w-]*/gi) || []).length;
  return [ids, classes, elements];
}

const outranks = (a, b) => a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2];

test('styles.css uses theme variables only and scopes every selector to the plugin\'s classes (ADR-0003)', () => {
  const css = fs.readFileSync(path.join(PLUGIN_DIR, 'styles.css'), 'utf8');
  const rules = cssRules(css);
  assert.ok(rules.length > 0);

  for (const { selectors, body } of rules) {
    for (const selector of selectors) {
      assert.match(selector, /\.spt-[\w-]+/, `"${selector}" must be scoped to a plugin class`);
    }
    for (const declaration of body.split(';').map((part) => part.trim()).filter(Boolean)) {
      const [property, ...rest] = declaration.split(':');
      const value = rest.join(':');
      if (/color|background|border|outline|shadow|fill|stroke/.test(property) && !/radius|width|style|collapse/.test(property)) {
        assert.doesNotMatch(value, /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla)\(/i, `${declaration} must use a theme variable`);
        assert.doesNotMatch(
          value.replace(/var\([^)]*\)/g, ''),
          /\b(?:white|black|red|green|blue|gray|grey|yellow|orange|purple)\b/i,
          `${declaration} must use a theme variable`,
        );
      }
    }
  }
});

test('the week strip\'s button rules outrank Obsidian\'s default button rule', () => {
  const css = fs.readFileSync(path.join(PLUGIN_DIR, 'styles.css'), 'utf8');
  const obsidianDefault = specificity('button:not(.clickable-icon)');
  assert.deepEqual(obsidianDefault, [0, 1, 1]);

  const buttonRules = cssRules(css).flatMap(({ selectors, body }) =>
    selectors.filter((selector) => /\bbutton\b|\.spt-week-day\b(?!-)/.test(selector)).map((selector) => ({ selector, body })),
  );
  const cell = buttonRules.find(({ selector, body }) => /background-color/.test(body) && /padding/.test(body));
  assert.ok(cell, 'a rule sets the cells\' background and padding');
  for (const { selector } of buttonRules) {
    assert.ok(outranks(specificity(selector), obsidianDefault), `"${selector}" must outrank button:not(.clickable-icon)`);
  }
  assert.ok(
    buttonRules.some(({ selector, body }) => /:focus-visible/.test(selector) && /outline:\s*\d/.test(body)),
    'every cell has a visible focus ring',
  );
});

test('the adapter sets no inline styles and injects no stylesheet', () => {
  for (const name of SOURCE_MODULES) {
    const source = read(name);
    assert.doesNotMatch(source, /\.style\b|setCssStyles|setCssProps|createEl\(\s*['"]style['"]|insertRule|adoptedStyleSheets/, name);
  }
});

test('the scan sees every way a module can be requested, and skips erased type imports', () => {
  for (const source of [
    "const fs = require('fs');",
    "const fs = require( 'node:fs' );",
    "import fs from 'fs';",
    "import * as fs from 'node:fs';",
    'import { readFileSync } from "fs";',
    "import {\n  readFileSync,\n  type Stats,\n} from 'fs';",
    "import type from 'fs';",
    "import 'fs';",
    "const fs = await import('fs');",
    "export * from 'fs';",
    "export { readFileSync } from 'fs';",
  ]) {
    assert.deepEqual(requestedModules(source), ['fs'], source);
  }
  for (const source of ["import type { Stats } from 'fs';", "export type { Stats } from 'fs';", "const name = 'fs';"]) {
    assert.deepEqual(requestedModules(source), [], source);
  }
});

test('every engine module loads in Node and none reaches for Obsidian or the filesystem', () => {
  // Dynamically list the directory so a new engine file cannot quietly bring
  // in `obsidian`, Node's filesystem modules or `window.require`.
  assert.ok(ENGINE_MODULES.includes('engine.ts'));
  assert.ok(ENGINE_MODULES.includes('render.ts'));
  assert.ok(ENGINE_MODULES.includes('decorate.ts'));
  assert.ok(ENGINE_MODULES.includes('snapshot.ts'));
  assert.ok(ENGINE_MODULES.includes('discover.ts'));

  for (const name of ENGINE_MODULES) {
    const fullPath = path.join(SOURCE_DIR, name);
    const source = read(name);

    const requested = requestedModules(source);
    for (const moduleName of ['obsidian', ...FILESYSTEM_MODULES]) {
      assert.ok(!requested.includes(moduleName), `${name} must not request ${moduleName}`);
    }
    assert.doesNotMatch(source, /window\.require/, name);
    assert.ok(require(fullPath), `${name} should load`);
  }

  const discoverySource = fs.readFileSync(path.join(SOURCE_DIR, 'discover.ts'), 'utf8');
  assert.doesNotMatch(discoverySource, /process\.(platform|env)|os\.homedir\s*\(/);
});

test('render, hours-block, decorate and snapshot never reference a filesystem module', () => {
  for (const name of ['render.ts', 'hours-block.ts', 'decorate.ts', 'snapshot.ts']) {
    const source = read(name);
    assert.doesNotMatch(source, /['"](?:node:)?(?:fs|path|os|child_process)['"]/, name);
    assert.doesNotMatch(source, /window\.require/, name);
    assert.doesNotMatch(source, /Platform\./, name);
  }
});

test('filesystem access is gated by Platform.isDesktopApp in the adapter and the gate is testable', () => {
  const main = read('main.ts');
  assert.match(main, /Platform\.isDesktopApp/, 'the adapter must ask Obsidian about the platform');
  assert.ok(requestedModules(main).includes('./platform.ts'), 'the adapter must use the shared gate');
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

  const { desktopOnly } = require(path.join(SOURCE_DIR, 'platform.ts'));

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
    /(?<![\w$.])(?:require|import)\(\s*['"`]\.{1,2}\//,
    'Obsidian cannot resolve relative requires, so the bundle must not contain any',
  );
  assert.match(bundle, /^module\.exports = /m, 'the bundle needs an entry point');

  // The committed file must be exactly what the build produces; otherwise an
  // edit to src/ would silently ship stale behaviour. The fresh build goes to a
  // temporary folder, so the check never repairs the file it is checking.
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'spt-build-'));
  try {
    const outfile = path.join(directory, 'main.js');
    const build = spawnSync(process.execPath, ['esbuild.config.mjs', 'production', outfile], {
      cwd: REPO,
      encoding: 'utf8',
    });
    assert.equal(build.status, 0, build.stderr);
    assert.ok(
      bundle === fs.readFileSync(outfile, 'utf8'),
      'super-productive-time/main.js is stale; run `npm run build`',
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the committed main.js loads under Obsidian\'s require rules', () => {
  const stub = createObsidianStub();
  const { default: PluginClass } = loadAsObsidian(path.join(builtPluginCopy(), 'main.js'), stub);

  assert.equal(typeof PluginClass, 'function');
  assert.ok(
    PluginClass.prototype instanceof stub.Plugin,
    'the entry point must export the plugin class as its default',
  );
});

test('a multi-file adapter is rejected by the same loader, proving the test discriminates', () => {
  const stub = createObsidianStub();
  // The adapter as the build would leave it without bundling: compiled to
  // CommonJS, with its own modules still requested by relative path. Those are
  // copied next to it, so only the loader's rule can reject them.
  const { code } = esbuild.transformSync(read('main.ts'), { loader: 'ts', format: 'cjs', target: 'es2021' });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'spt-unbundled-'));
  try {
    fs.cpSync(SOURCE_DIR, directory, { recursive: true });
    const adapter = path.join(directory, 'main.js');
    fs.writeFileSync(adapter, code);

    assert.throws(
      () => loadAsObsidian(adapter, stub),
      /Cannot find module '\.\/engine\.ts'/,
      'Obsidian reported this failure for the unbundled plugin, then naming ./engine.js',
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the sections grid rows drop Obsidian\'s divider line, which would add a cell (#74)', () => {
  const css = fs.readFileSync(path.join(PLUGIN_DIR, 'styles.css'), 'utf8');
  const obsidianDivider = specificity('.setting-group .setting-item:not(.setting-item-heading):before');
  const off = cssRules(css)
    .filter(({ body }) => /content:\s*none/.test(body))
    .flatMap(({ selectors }) => selectors.filter((selector) => /\btr\.setting-item::before$/.test(selector)));
  assert.equal(off.length, 1);
  assert.ok(outranks(specificity(off[0]), obsidianDivider), `"${off[0]}" must outrank Obsidian's divider`);
});
