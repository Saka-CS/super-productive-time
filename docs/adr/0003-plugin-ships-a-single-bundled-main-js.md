# 3. The plugin ships a single self-contained `main.js`, plus an optional `styles.css`

Date: 2026-12-14

## Status

Accepted.

## Context

The plugin is written as small modules, one concept each, so each piece can be tested in
Node without Obsidian. The adapter, `main`, imports the others.

Obsidian cannot load that layout. It discovers `manifest.json`, enables the plugin, then
evaluates `main.js` with **its own** `require`, which resolves `obsidian` and Node
built-ins but never relative paths. Real Obsidian 1.15.1 reports a multi-file plugin as:

```
Plugin failure: super-productive-time
Error: Cannot find module './engine.js'
```

Node's own loader does resolve relative paths, so a test that loads the adapter through it
does not show this failure. The community plugin installer also downloads only `main.js`,
`manifest.json` and `styles.css`, so a multi-file plugin could not be distributed even if
manual copies worked.

Obsidian recommends TypeScript, and its
[sample plugin](https://github.com/obsidianmd/obsidian-sample-plugin) is the setup that
plugin developers and reviewers expect.

## Decision

Keep the modules in `src/` at the repository root, and build
`super-productive-time/main.js` from them as a single file, the way the sample plugin does:
`npm run build` type checks with `tsc`, then bundles with esbuild. A type error fails the
build before anything is written. `npm run dev` rebuilds on every change.

`tsconfig.json` and `esbuild.config.mjs` are the sample plugin's, except that:

- the bundle is written to the distribution folder and committed, so installing the plugin
  needs no toolchain, and it is not minified, so its diffs stay readable;
- the build takes an optional output path, so the packaging test can build without touching
  the committed file;
- relative imports carry the `.ts` extension, so Node can load the source without a
  compiler. `noEmit` and `allowImportingTsExtensions` permit this, and `erasableSyntaxOnly`
  and `verbatimModuleSyntax` reject syntax Node cannot strip, such as `enum`;
- the Obsidian types are pinned to the manifest's `minAppVersion`, so using a newer API
  fails the type check;
- the `dom.iterable` types, for looping over DOM lists, are added by a reference in
  `settings-frame-view`. It applies to the whole program and leaves the compiler options as
  they are.

esbuild is pinned to an exact version, because another version may write different bytes for
the same source.

`super-productive-time/` is the distribution folder and holds `manifest.json`, the generated
`main.js` and a hand-written `styles.css`. Those are the three files the community installer
downloads, so nothing else is ever shipped.

Styling lives in `styles.css`, not in `main.js`: no inline styles and no stylesheet injected
at runtime. It uses Obsidian's theme variables (`--interactive-accent`,
`--background-modifier-border`, …) rather than fixed colours, so it follows the person's
theme, and its selectors are scoped to the plugin's own classes.

The packaging test:

- requires the committed `main.js` with an Obsidian-like loader that rejects relative
  paths, proving the file the app will see actually loads;
- asserts the same loader rejects the unbundled adapter, proving the test discriminates;
- compares the committed bundle byte-for-byte with a fresh build in a temporary folder, so a
  stale bundle fails the suite.

## Consequences

- Manual and community-store installs both work: `main.js` is self-contained.
- The distribution folder and the source are separate: `src/` is read by tests and the
  build, and no source files are copied into a vault. The tests import the modules directly,
  so seams stay individually testable. Only the adapter, which loads `obsidian`, is tested
  through the built `main.js`.
- `package.json` sets `"type": "module"`, as the sample plugin does, so inside the repository
  Node would read the CommonJS `main.js` as an ES module. The tests load it from a temporary
  copy of the distribution folder; Obsidian is not affected. The tests themselves are
  CommonJS, which `test/package.json` declares.
- Contributors must run `npm run build` after changing `src/`; `npm test` fails
  otherwise. It also fails on the output of `npm run dev`, which carries a source map.
- esbuild follows the adapter's imports, so a new module is bundled as soon as something
  imports it.
