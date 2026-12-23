'use strict';

// Project titles are plain text: whatever a title contains, the note's raw text
// must make Obsidian show it as typed. This escaping was checked in Obsidian
// 1.16.2, in reading view and Live Preview; these tests pin the raw text only.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createEngine } = require('../src/engine.ts');
const { WEEKLY_FOLDER, createEnv, weeklyOnlyConfig } = require('./helpers.js');

const WEEKLY_NOTE = `${WEEKLY_FOLDER}/2026-W51.md`;

/** The project row a refresh writes for one project with an hour tracked. */
async function projectRow(title) {
  const { env, readFile } = createEnv({
    now: '2026-12-14T10:00:00+03:00',
    calendar: weeklyOnlyConfig(),
    snapshot: JSON.stringify({
      generatedAt: '2026-12-14T08:00:00+03:00',
      sourceBackup: '2026-12-14_080000.json',
      days: { '2026-12-14': { [title]: 3600000 } },
    }),
    files: { [WEEKLY_NOTE]: '# Week 51\n' },
  });
  await createEngine(env).refreshNote(WEEKLY_NOTE);
  const rows = readFile(WEEKLY_NOTE).split('\n').filter((line) => line.startsWith('| '));
  assert.equal(rows.length, 3, 'a heading, a separator and one project row');
  return rows[2];
}

/** One test per title; `cases` maps a title to the cell its row must hold. */
function writesCells(name, cases) {
  test(name, async (t) => {
    for (const [title, cell] of cases) {
      await t.test(title, async () => {
        assert.equal(await projectRow(title), `| ${cell} | 1.00 h | 100% |`);
      });
    }
  });
}

writesCells('markup in a project title is written as text', [
  ['*Draft*', '\\*Draft\\*'],
  ['__proto__', '\\_\\_proto\\_\\_'],
  ['~~old~~', '\\~\\~old\\~\\~'],
  ['==hot==', '\\=\\=hot\\=\\='],
  ['`code`', '\\`code\\`'],
  ['$x$', '\\$x\\$'],
  ['%%hid%%', '\\%\\%hid\\%\\%'],
  ['[[Target]]', '\\[\\[Target\\]\\]'],
  ['![[Target]]', '!\\[\\[Target\\]\\]'],
  ['[^1]', '\\[\\^1\\]'],
  ['x ^blk', 'x \\^blk'],
  ['Fix #bug', 'Fix \\#bug'],
  ['&copy; x', '\\&copy; x'],
  ['List<String>', 'List\\<String\\>'],
  ['</table>x', '\\</table\\>x'],
  ['Read | Write', 'Read \\| Write'],
  ['a\\|b', 'a\\\\\\|b'],
  ['C:\\work', 'C:\\\\work'],
]);

writesCells('an address in a project title is not turned into a link', [
  ['http://e.com', 'http\\://e.com'],
  ['www.e.com', 'www\\.e.com'],
  ['WWW.E.COM', 'WWW\\.E.COM'],
  // Obsidian links "www." in the middle of a word too.
  ['x1www.e.com', 'x1www\\.e.com'],
  ['me@e.com', 'me\\@e.com'],
  ['![p](http://e.com/a.png)', '!\\[p\\](http\\://e.com/a.png)'],
]);

writesCells('ordinary punctuation in a project title stays unescaped', [
  ['Client-work', 'Client-work'],
  ['v1.2 - (beta)', 'v1.2 - (beta)'],
  ['Client: Site', 'Client: Site'],
  ['9:30 call, "daily"', '9:30 call, "daily"'],
  ["it's done @ home!", "it's done @ home!"],
]);
