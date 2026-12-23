'use strict';

// Structural guard for ADR-0006: day keys, month keys and the snapshot
// timestamp are formatted only by the helpers in src/backups.js, which switch
// to `en` at format time. Any other source that writes one of those patterns,
// with `.format('YYYY-MM-DD')`, a constant, or anything else, would produce
// native digits under a locale like `ar` and silently break hours lookups.
//
// The other permitted uses are a strict parse of a stored key,
// `moment(key, 'YYYY-MM-DD', true)`, which reads Western digits under any
// locale, and the default filename formats in settings.js: those name period
// keys, which deliberately follow the display language's digits (ADR-0009).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE_DIR = path.join(__dirname, '..', 'src');

/** A string literal holding a date pattern that starts with year then month. */
const KEY_PATTERN_LITERAL = /(['"`])(YYYY[^'"`\n]*MM[^'"`\n]*)\1/g;

// The helper's own formatting: `formatInEn(date, 'YYYY-MM-DD')`.
const HELPER_CALL = /formatInEn\(\s*\w+\s*,\s*$/;
// A strict parse: `moment(day, 'YYYY-MM-DD', true)`.
const STRICT_PARSE_BEFORE = /,\s*$/;
const STRICT_PARSE_AFTER = /^\s*,\s*true\s*\)/;
// Inside the default filename formats: `const DEFAULT_FORMATS = { daily: 'YYYY-MM-DD', ...`.
const DEFAULT_FORMATS_BLOCK = /const DEFAULT_FORMATS = \{[^}]*$/;

/** Blanks comments so documentation of the key shape never counts as code. */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`])\/\/[^\n]*/g, (match, lead) => lead + ' '.repeat(match.length - lead.length));
}

/**
 * Every place in `source` that writes a day-key, month-key or timestamp
 * pattern other than through the helper or a strict parse.
 *
 * @returns {{line: number, text: string}[]}
 */
function violations(source, { isHelperModule }) {
  const code = stripComments(source);
  const found = [];
  for (const match of code.matchAll(KEY_PATTERN_LITERAL)) {
    const before = code.slice(0, match.index);
    const after = code.slice(match.index + match[0].length);
    if (isHelperModule && HELPER_CALL.test(before)) continue;
    if (STRICT_PARSE_BEFORE.test(before) && STRICT_PARSE_AFTER.test(after)) continue;
    if (DEFAULT_FORMATS_BLOCK.test(before)) continue;
    const line = before.split('\n').length;
    found.push({ line, text: source.split('\n')[line - 1].trim() });
  }
  return found;
}

function sourceFiles() {
  return fs
    .readdirSync(SOURCE_DIR)
    .filter((name) => /\.[jt]s$/.test(name))
    .sort();
}

test('the scan rejects formatting a key pattern outside the helper', () => {
  const offenders = [
    "const today = now.format('YYYY-MM-DD');",
    'const month = cursor.format("YYYY-MM");',
    'const stamp = env.now().format(`YYYY-MM-DDTHH:mm:ssZ`);',
    "const DAY_FORMAT = 'YYYY-MM-DD';",
    "const label = date.locale('en').format('YYYY-MM-DD');",
    "moment(day, 'YYYY-MM-DD');",
  ];
  for (const source of offenders) {
    assert.equal(violations(source, { isHelperModule: false }).length, 1, source);
  }
  assert.equal(
    violations("return formatInEn(date, 'YYYY-MM-DD');", { isHelperModule: false }).length,
    1,
    'the helper shape is allowed only in the helper module',
  );
});

test('the scan allows the helper, strict parses and comments', () => {
  const allowed = [
    "return formatInEn(date, 'YYYY-MM-DD');",
    "const first = moment(periodDays[0], 'YYYY-MM-DD', true);",
    '/** A local `YYYY-MM-DD` date. */',
    '// named `YYYY-MM-DD_HHmmss.json`',
    "const DEFAULT_FORMATS = {\n  daily: 'YYYY-MM-DD',\n  monthly: 'YYYY-MM',\n};",
  ];
  for (const source of allowed) {
    assert.deepEqual(violations(source, { isHelperModule: true }), [], source);
  }
});

test('no source file formats a day key, month key or snapshot timestamp outside the helper', () => {
  const files = sourceFiles();
  assert.ok(files.includes('backups.js'), 'the helper module is scanned');

  const report = [];
  for (const name of files) {
    const source = fs.readFileSync(path.join(SOURCE_DIR, name), 'utf8');
    for (const { line, text } of violations(source, { isHelperModule: name === 'backups.js' })) {
      report.push(`src/${name}:${line}: ${text}`);
    }
  }
  assert.deepEqual(
    report,
    [],
    'format day keys with formatDayKey, month keys with formatMonthKey and the ' +
      'snapshot timestamp with formatSnapshotTimestamp (src/backups.js, ADR-0006)',
  );
});

test('the helper module still formats all three patterns itself', () => {
  const code = stripComments(fs.readFileSync(path.join(SOURCE_DIR, 'backups.js'), 'utf8'));
  for (const pattern of ['YYYY-MM-DD', 'YYYY-MM', 'YYYY-MM-DDTHH:mm:ssZ']) {
    assert.ok(code.includes(`formatInEn(date, '${pattern}')`), pattern);
  }
});
