'use strict';

// Path safety for the acceptance run.
//
// The acceptance harness installs a real plugin into a real directory on disk.
// That directory must be disposable. This module is the single gate: it refuses
// the person's real Obsidian vault, Super Productivity's data directory, and
// anything outside the temporary workspace, and it hands out a recording `fs`
// that refuses writes outside the run root as they happen.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** The vault a person actually uses. Never written by this repository. */
const REAL_OBSIDIAN_VAULT = path.join(os.homedir(), 'Documents', 'Obsidian');

/** Super Productivity's data directories across install types. Never written. */
const SUPER_PRODUCTIVITY_DATA = [
  path.join(os.homedir(), '.var', 'app', 'com.super_productivity.SuperProductivity'),
  path.join(os.homedir(), '.config', 'superProductivity'),
  path.join(os.homedir(), 'snap', 'super-productivity'),
  path.join(os.homedir(), 'Library', 'Application Support', 'superProductivity'),
];

const FORBIDDEN = [REAL_OBSIDIAN_VAULT, ...SUPER_PRODUCTIVITY_DATA];

/** The disposable workspace. Nothing outside it may be written. */
function tempWorkspace() {
  const override = String(process.env.SPT_ACCEPTANCE_ROOT || '').trim();
  return path.resolve(override || path.join(os.tmpdir(), 'opencode'));
}

function isInsideOrEqual(candidate, root) {
  const target = path.resolve(candidate);
  const base = path.resolve(root);
  return target === base || target.startsWith(`${base}${path.sep}`);
}

/**
 * `path.resolve` for a path that may not exist yet: resolve the nearest
 * existing ancestor through symlinks and re-attach the rest, so a symlinked
 * vault cannot sneak past the prefix check.
 */
function realish(target) {
  const resolved = path.resolve(String(target));
  let current = resolved;
  const rest = [];
  for (;;) {
    try {
      const real = fs.realpathSync(current);
      return rest.length === 0 ? real : path.join(real, ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return resolved;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

function refuses(target, forbidden) {
  return isInsideOrEqual(target, forbidden) || isInsideOrEqual(forbidden, target);
}

/**
 * Validates that `candidate` is a directory the acceptance run may create and
 * write to, and returns its absolute path.
 */
function assertDisposableRoot(candidate) {
  const raw = String(candidate == null ? '' : candidate).trim();
  if (!raw) throw new Error('refusing to use an empty acceptance root');

  const resolved = realish(raw);

  for (const forbidden of FORBIDDEN) {
    if (refuses(resolved, realish(forbidden))) {
      throw new Error(
        `refusing to use ${resolved}: it is inside a real vault or Super Productivity's data (${forbidden})`,
      );
    }
  }

  const workspace = realish(tempWorkspace());
  if (!isInsideOrEqual(resolved, workspace)) {
    throw new Error(
      `refusing to use ${resolved}: the acceptance root must be a disposable path under ${workspace}`,
    );
  }

  return path.resolve(raw);
}

/** Creates a fresh, uniquely named acceptance root under the temp workspace. */
function disposableRoot(label = 'sp-acceptance-vault') {
  const workspace = tempWorkspace();
  fs.mkdirSync(workspace, { recursive: true });
  const root = fs.mkdtempSync(path.join(workspace, `${label}-${process.pid}-`));
  return assertDisposableRoot(root);
}

const WRITE_FUNCTIONS = new Set([
  'writeFileSync',
  'appendFileSync',
  'mkdirSync',
  'rmSync',
  'rmdirSync',
  'unlinkSync',
  'copyFileSync',
  'renameSync',
  'cpSync',
  'truncateSync',
  'writeFile',
  'appendFile',
  'mkdir',
  'copyFile',
  'rename',
  'unlink',
  'rm',
  'truncate',
  'cp',
]);

/**
 * A recording view of `fs` that refuses any write outside `roots`.
 *
 * This is what the plugin's own `window.require('fs')` receives, so the run
 * cannot accidentally write to the machine even through the code under test.
 */
function createWriteGuard(roots) {
  const allowed = roots.map((root) => path.resolve(root));
  const writes = [];

  function assertAllowed(target) {
    const resolved = path.resolve(String(target));
    if (!allowed.some((root) => isInsideOrEqual(resolved, root))) {
      throw new Error(`refusing to write outside the disposable run root: ${resolved}`);
    }
    writes.push(resolved);
    return resolved;
  }

  function wrap(target) {
    return new Proxy(target, {
      get(source, property) {
        const value = source[property];
        if (typeof value !== 'function' || typeof property !== 'string') return value;

        if (!WRITE_FUNCTIONS.has(property)) return value.bind(source);

        return function guardedWrite(...args) {
          const targets =
            property === 'renameSync' ||
            property === 'copyFileSync' ||
            property === 'rename' ||
            property === 'copyFile' ||
            property === 'cp'
              ? [args[0], args[1]]
              : [args[0]];
          for (const entry of targets) {
            if (typeof entry === 'string' || entry instanceof URL) assertAllowed(entry);
          }
          return value.apply(source, args);
        };
      },
    });
  }

  const guarded = wrap(fs);
  // `fs.promises` is a separate object; guard its writes too so a stray
  // asynchronous write cannot escape the run root.
  const promises = wrap(fs.promises);

  return { fs: guarded, promises, writes, assertAllowed };
}

module.exports = {
  REAL_OBSIDIAN_VAULT,
  SUPER_PRODUCTIVITY_DATA,
  FORBIDDEN,
  tempWorkspace,
  isInsideOrEqual,
  assertDisposableRoot,
  disposableRoot,
  createWriteGuard,
};
