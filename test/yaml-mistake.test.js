const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { locateMistake } = require('../lib/yaml-mistake');

/** The mistake in a block the parser stopped at the given line of (from 0). */
const at = (text, noticed) => locateMistake(text.split('\n'), noticed, 1);

describe('the line of a bracket that does not close', () => {
  it('is the one it stands on, not the one the parser gave up at', () => {
    for (const [value, sign] of [
      ['[a, b', '['],
      ['[a, [b]', '['],
      ['["a]", b', '['],
      ['[a, b # and c]', '['],
      ['{ name: x', '{'],
    ]) {
      const text = `---\ntitle: Intro\ntags: ${value}\npublished: true\n---\n[x](y)]]`;
      for (const noticed of [3, 4]) {
        const { line, advice } = at(text, noticed);
        assert.equal(line, 3, value);
        assert.ok(
          advice.startsWith(
            `The \`${sign}\` in the value of \`tags\` does not close`,
          ),
          advice,
        );
      }
    }
  });

  it('is found when the block has no end either', () => {
    assert.equal(at('---\ntitle: [A\n\nBody\n\nmore', 3).line, 2);
  });

  it('is no line of a list that closes further down', () => {
    const text =
      '---\ntags: [\n  a,\n  "b]", # one ]\n  don\'t\n]\ntitle: A: B\n---\n';
    const { line, advice } = at(text, 6);
    assert.equal(line, 7);
    assert.match(advice, /`title` in quotes/);
  });

  it('is left to the parser for a list with a mistake in it', () => {
    assert.equal(at('---\ntags: [\n  a: 1 b: 2,\n]\n---\n', 2).line, 3);
  });
});
