const { describe, it, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');
const { visible, visibleLines } = require('../../lib/visible-text');

/**
 * A character that sets the direction of text turns what comes behind it round
 * on the screen, so `02-\u202egnp.md` reads as a name the file does not have.
 * A name shows it as an escape, like a line break. One in Arabic or Hebrew
 * letters needs none of them and stays as it is.
 */
const CONTROLS = {
  'an embedding, an override and what ends one': [
    ...['\u202a', '\u202b', '\u202c', '\u202d', '\u202e'],
  ],
  'an isolate and what ends one': ['\u2066', '\u2067', '\u2068', '\u2069'],
  'a mark': ['\u200e', '\u200f', '\u061c'],
};
const ALL = Object.values(CONTROLS).flat();
const RAW = new RegExp(`[${ALL.join('')}]`);

const NAMES = ['01-مقدمة.md', '02-מבוא.md', 'שלום, world'];

const escapeOf = (character) =>
  `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

describe('a text-direction control in a name', () => {
  for (const [what, characters] of Object.entries(CONTROLS)) {
    it(`is an escape: ${what}`, () => {
      for (const character of characters) {
        const shown = `02-${escapeOf(character)}gnp.md`;
        assert.equal(visible(`02-${character}gnp.md`), shown);
        assert.equal(
          visibleLines(`a\n\t02-${character}gnp.md`),
          `a\n\t${shown}`,
        );
      }
    });
  }

  it('is no letter: a name in a script from right to left stays', () => {
    for (const name of NAMES) {
      assert.equal(visible(name), name);
      assert.equal(visibleLines(name), name);
    }
  });

  const TWO = '02-\u202egnp\u2069.md';
  const SHOWN = '02-\\u202egnp\\u2069.md';

  it('is an escape in what the commands say, and itself on disk', (t) => {
    const { run, names } = cliProject(t, {
      'course/01-a/01-مقدمة.md': page('One', '[x](gone.md)'),
      [`course/01-a/${TWO}`]: page('Two', '[x](gone.md) Findme'),
    });
    for (const args of [
      ['validate'],
      ['check-links'],
      ['search', 'Findme'],
      ['move-item', '--path', `course/01-a/${TWO}`, '-p', '1'],
    ]) {
      const { output } = run(...args);
      assert.ok(output.includes(SHOWN), `${args[0]}\n${output}`);
      assert.doesNotMatch(output, RAW, args[0]);
      if (args[0] !== 'search') assert.match(output, /0[12]-مقدمة\.md/);
    }
    assert.deepEqual(names('course/01-a'), [
      '01-\u202egnp\u2069.md',
      '02-مقدمة.md',
    ]);
  });

  it('is an escape in what a sync says, and itself on Canvas', async (t) => {
    const course = filesCourse(t, {
      [`01-a\u200f/${TWO}`]: page('"Two\u202e"', 'Hi'),
    });
    let sent = [];
    for (const command of ['status', 'push', 'status']) {
      const output = await course.run(command);
      assert.doesNotMatch(output, RAW, output);
      if (command === 'push') sent = course.canvas.writes();
    }
    course.remove(`01-a\u200f/${TWO}`);
    const output = await course.run('status');
    assert.ok(output.includes(`01-a\\u200f/${SHOWN}`), output);
    assert.doesNotMatch(output, RAW);

    const titles = sent.map(({ body }) => body?.wiki_page?.title);
    assert.ok(titles.includes('Two\u202e'), JSON.stringify(sent));
    const { modules } = course.state();
    assert.ok(Object.hasOwn(modules['01-a\u200f'].items, `01-a\u200f/${TWO}`));
    assert.doesNotMatch(JSON.stringify([sent, modules]), /\\\\u20/);
  });
});
