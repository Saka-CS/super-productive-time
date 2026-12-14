'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN_DIR = path.join(__dirname, '..', 'super-productive-time');

const FILESYSTEM_MODULES = ['fs', 'path', 'os', 'child_process'];
const ENGINE_MODULES = fs
  .readdirSync(PLUGIN_DIR)
  .filter((name) => name.endsWith('.js') && name !== 'main.js')
  .sort();

function read(name) {
  return fs.readFileSync(path.join(PLUGIN_DIR, name), 'utf8');
}

test('the plugin manifest declares the agreed identity and packaging', () => {
  const manifest = JSON.parse(read('manifest.json'));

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
    const fullPath = path.join(PLUGIN_DIR, name);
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

  const discoverySource = fs.readFileSync(path.join(PLUGIN_DIR, 'discover.js'), 'utf8');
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
  assert.match(main, /backupsCapability\(/, 'the adapter must go through the gate');
  assert.ok(
    main.indexOf('Platform.isDesktopApp') < main.indexOf('window.require'),
    'the desktop check must come before any filesystem access',
  );

  const { backupsCapability } = require(path.join(PLUGIN_DIR, 'platform.js'));

  let opened = 0;
  const openFilesystem = (directory) => {
    opened += 1;
    return { directory, list: async () => [], read: async () => '' };
  };

  assert.equal(
    backupsCapability({ isDesktop: false, directory: '/home/person/backups', openFilesystem }),
    null,
  );
  assert.equal(opened, 0, 'mobile must not open the filesystem');

  assert.equal(backupsCapability({ isDesktop: true, directory: '   ', openFilesystem }), null);
  assert.equal(opened, 0, 'an empty directory must not open the filesystem');

  const capability = backupsCapability({
    isDesktop: true,
    directory: '  /home/person/backups  ',
    openFilesystem,
  });
  assert.equal(opened, 1);
  assert.equal(capability.directory, '/home/person/backups');
});
