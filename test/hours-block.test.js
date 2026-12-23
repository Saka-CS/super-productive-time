'use strict';

// The hours block module's write operation, called directly with the fake
// vault. Every race is a change made to the note after the first read and
// before the atomic write reads it again, under both existing-block rules. The
// only things asserted are the note's bytes and the reported result.

const test = require('node:test');
const assert = require('node:assert/strict');

const hoursBlock = require('../src/hours-block.ts');
const { createEnv } = require('./helpers.js');

const NOTE = 'Daily/2026-07-03.md';
const START = '<!-- sp-hours:start -->';
const END = '<!-- sp-hours:end -->';

const render = (eol) => [START, 'new numbers', END].join(eol);
const NEW_BLOCK = `${START}\nnew numbers\n${END}`;

const PLAIN = '# Friday\n';
const STALE = `Intro.\n\n${START}\nstale numbers\n${END}\nTail.\n`;
const CURRENT = `Intro.\n\n${NEW_BLOCK}\nTail.\n`;
// A complete block another device wrote, in a CRLF note.
const SYNCED = `# Synced\r\n\r\n${START}\r\nnewer numbers\r\n${END}\r\nTail.\r\n`;
const AMBIGUOUS = `${START}\nfirst\n${END}\n\n${START}\nsecond\n${END}\n`;
const MALFORMED = `Intro.\n\n${START}\nstale numbers\n`;

const RULES = ['replace', 'keep'];

function makeNote(content) {
  const harness = createEnv({ files: content === null ? {} : { [NOTE]: content } });
  return {
    ...harness,
    note: () => harness.readFile(NOTE),
    write: (existing, options = {}) =>
      hoursBlock.write(harness.env.vault, NOTE, {
        insertion: 'after-frontmatter',
        existing,
        render,
        ...options,
      }),
  };
}

test('the module exposes inspect and write and nothing else', () => {
  assert.deepEqual(Object.keys(hoursBlock).sort(), ['inspect', 'write']);
});

test('a write without a valid existing-block rule throws and touches nothing', async () => {
  for (const existing of [undefined, null, '', true, 'overwrite']) {
    const harness = makeNote(PLAIN);
    await assert.rejects(harness.write(existing), /existing-block rule/);
    assert.equal(harness.note(), PLAIN);
    assert.deepEqual(harness.processes, []);
  }
});

// ---------------------------------------------------------------------------
// The note as first read
// ---------------------------------------------------------------------------

for (const existing of RULES) {
  test(`${existing}: a note without a block gets one at the insertion point`, async () => {
    const top = makeNote(PLAIN);
    assert.equal((await top.write(existing)).status, 'written');
    assert.equal(top.note(), `${NEW_BLOCK}\n\n# Friday\n`);

    const end = makeNote(PLAIN);
    assert.equal((await end.write(existing, { insertion: 'end' })).status, 'written');
    assert.equal(end.note(), `# Friday\n\n${NEW_BLOCK}\n`);
  });

  test(`${existing}: a note that needs no write is never handed to the atomic operation`, async () => {
    for (const [content, status] of [
      [CURRENT, existing === 'keep' ? 'kept' : 'unchanged'],
      [AMBIGUOUS, 'refused'],
      [MALFORMED, 'refused'],
      [null, 'not-found'],
    ]) {
      const harness = makeNote(content);
      assert.equal((await harness.write(existing)).status, status);
      assert.equal(harness.note(), content);
      assert.deepEqual(harness.processes, []);
    }
  });
}

test('replace: a complete block is replaced and everything around it is preserved', async () => {
  const harness = makeNote(STALE);
  assert.equal((await harness.write('replace')).status, 'written');
  assert.equal(harness.note(), CURRENT);
});

test('keep: a complete block is left alone without reaching the atomic operation', async () => {
  const harness = makeNote(STALE);
  assert.equal((await harness.write('keep')).status, 'kept');
  assert.equal(harness.note(), STALE);
  assert.deepEqual(harness.processes, []);
});

test('a written result carries the marker state and the ignored marker-shaped text', async () => {
  const harness = makeNote(`# Friday\n\n> ${START}\n`);

  const result = await harness.write('keep');

  assert.equal(result.status, 'written');
  assert.equal(result.markers.state, 'none');
  assert.deepEqual(result.markers.skipped, [{ line: 3, region: 'quote' }]);
});

test('an unexpected vault error reaches the caller', async () => {
  const harness = makeNote(PLAIN);
  harness.beforeProcess(() => {
    throw new Error('disk full');
  });
  await assert.rejects(harness.write('replace'), /disk full/);
});

for (const existing of RULES) {
  test(`${existing}: a fence left open during the write is refused at the end of the note`, async () => {
    const open = '# Friday\n\n```js\n';
    const harness = makeNote(PLAIN);
    harness.beforeProcess((path, store) => store.set(path, open));

    assert.equal((await harness.write(existing, { insertion: 'end' })).status, 'refused');
    assert.equal(harness.note(), open);
  });
}

// ---------------------------------------------------------------------------
// The note changes between the first read and the atomic write
// ---------------------------------------------------------------------------

const RACES = [
  {
    name: 'a complete block arrives',
    arrives: SYNCED,
    replace: {
      status: 'written',
      note: `# Synced\r\n\r\n${START}\r\nnew numbers\r\n${END}\r\nTail.\r\n`,
    },
    keep: { status: 'kept', note: SYNCED },
  },
  {
    name: 'the note becomes ambiguous',
    arrives: AMBIGUOUS,
    replace: { status: 'refused', note: AMBIGUOUS },
    keep: { status: 'refused', note: AMBIGUOUS },
  },
  {
    name: 'the note becomes malformed',
    arrives: MALFORMED,
    replace: { status: 'refused', note: MALFORMED },
    keep: { status: 'refused', note: MALFORMED },
  },
  {
    name: 'the note becomes current',
    arrives: CURRENT,
    replace: { status: 'unchanged', note: CURRENT },
    keep: { status: 'kept', note: CURRENT },
  },
  {
    name: 'the note vanishes',
    arrives: null,
    replace: { status: 'not-found', note: null },
    keep: { status: 'not-found', note: null },
  },
  {
    name: 'the line ending changes',
    arrives: '# Friday\r\n\r\nChanged by sync.\r\n',
    replace: {
      status: 'written',
      note: `${START}\r\nnew numbers\r\n${END}\r\n\r\n# Friday\r\n\r\nChanged by sync.\r\n`,
    },
    keep: {
      status: 'written',
      note: `${START}\r\nnew numbers\r\n${END}\r\n\r\n# Friday\r\n\r\nChanged by sync.\r\n`,
    },
  },
];

for (const race of RACES) {
  for (const existing of RULES) {
    const expected = race[existing];
    test(`${existing}: ${race.name} during the write, so the result is ${expected.status}`, async () => {
      const harness = makeNote(PLAIN);
      harness.beforeProcess((path, store) => {
        if (race.arrives === null) store.delete(path);
        else store.set(path, race.arrives);
      });

      const result = await harness.write(existing);

      assert.equal(result.status, expected.status);
      assert.equal(harness.note(), expected.note);
      assert.deepEqual(harness.processes, [NOTE]);
      assert.equal(harness.writesTo(NOTE).length, expected.status === 'written' ? 1 : 0);
    });
  }
}
