'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN_DIR = path.join(__dirname, '..', 'super-productive-time');

test('the plugin manifest declares the agreed identity and packaging', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(PLUGIN_DIR, 'manifest.json'), 'utf8'),
  );

  assert.equal(manifest.id, 'super-productive-time');
  assert.equal(manifest.name, 'Super Productive Time');
  assert.equal(manifest.version, '1.0.0');
  assert.equal(manifest.minAppVersion, '1.8.7');
  assert.equal(manifest.isDesktopOnly, false);
  assert.equal(fs.existsSync(path.join(PLUGIN_DIR, 'styles.css')), false);
});

test('every engine module loads in Node and none reaches for Obsidian or the filesystem', () => {
  const engineFiles = [
    'engine.js',
    'periods.js',
    'backups.js',
    'discover.js',
    'snapshot.js',
    'render.js',
    'decorate.js',
    'refresh.js',
    'settings.js',
  ];

  for (const name of engineFiles) {
    const fullPath = path.join(PLUGIN_DIR, name);
    const source = fs.readFileSync(fullPath, 'utf8');
    assert.doesNotMatch(source, /require\(\s*['"]obsidian['"]\s*\)/, name);
    assert.doesNotMatch(source, /require\(\s*['"]fs['"]\s*\)/, name);
    assert.doesNotMatch(source, /window\.require/, name);
    assert.ok(require(fullPath), `${name} should load`);
  }

  const discoverySource = fs.readFileSync(path.join(PLUGIN_DIR, 'discover.js'), 'utf8');
  assert.doesNotMatch(discoverySource, /process\.(platform|env)|os\.homedir\s*\(/);
});
