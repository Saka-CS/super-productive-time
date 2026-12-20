# 3. The plugin ships a single self-contained `main.js`, plus an optional `styles.css`

Date: 2026-12-14

## Status

Accepted.

## Context

The plugin is written as small CommonJS modules (`engine.js`, `render.js`, `snapshot.js`,
…) so each piece can be tested in Node without Obsidian. `main.js` is the adapter and
imported its siblings with `require('./engine.js')`.

Real Obsidian 1.15.1 refused to load that layout. It discovers `manifest.json`, enables
the plugin, then evaluates `main.js` with **its own** `require`, which resolves
`obsidian` and Node built-ins but never relative paths:

```
Plugin failure: super-productive-time
Error: Cannot find module './engine.js'
```

The acceptance harness had missed this because it loaded `main.js` through Node's real
`Module._load`, where a relative require resolves against the file that made it. That
seam was more permissive than the host it claimed to model, so the suite was green while
the app failed. The community plugin installer also downloads only `main.js`,
`manifest.json` and `styles.css`, so a multi-file plugin could not be distributed even
if manual copies worked.

## Decision

Keep the modules in `src/` at the repository root, and generate
`super-productive-time/main.js` as a single file that inlines them behind a tiny
CommonJS registry. `scripts/build-plugin.js` performs the build; its output is
committed so installing the plugin needs no toolchain. `super-productive-time/` is
the distribution folder and holds `manifest.json`, the generated `main.js` and, when the
settings tab or rendered output needs custom styling, a hand-written `styles.css`. Those are
the three files the community installer downloads, so nothing else is ever shipped.

Styling lives in `styles.css`, not in `main.js`: no inline styles and no stylesheet injected
at runtime. It uses Obsidian's theme variables (`--interactive-accent`,
`--background-modifier-border`, …) rather than fixed colours, so it follows the person's
theme, and its selectors are scoped to the plugin's own classes.

Relative requires inside the bundle are rewritten to the bundle's own `__require`, so
the delivered file contains no relative `require()` at all. The packaging test:

- requires the committed `main.js` with an Obsidian-like loader that rejects relative
  paths, proving the file the app will see actually loads;
- asserts the same loader rejects `src/main.js`, proving the test discriminates;
- compares the committed bundle byte-for-byte with fresh build output, so a stale
  bundle fails the suite.

## Consequences

- Manual and community-store installs both work: `main.js` is self-contained.
- The distribution folder and the source are separate: `super-productive-time/`
  contains only `manifest.json`, `main.js` and, if present, `styles.css`, while `src/` is
  read by tests and the build. Obsidian ignores every other file, and no source files are
  copied into a vault. The tests import the modules directly, so seams stay individually
  testable.
- Contributors must run `npm run build` after changing `src/`; `npm test` fails
  otherwise.
- The adapter can no longer use top-level relative imports. If a module is added, it is
  picked up automatically by the build's directory scan.
