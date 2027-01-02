const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('util');

const { DEFAULT_PARSE_FRONT_MATTER } = require('@docusaurus/utils');

const {
  parseFrontmatter,
  replaceBody,
  serializeFrontmatter,
  setFrontmatterKey,
  withTitle,
} = require('../../lib/convert/frontmatter');

/**
 * A text the writer writes comes back as that text, from the reader of the
 * commands and from the website's. Read off a pull: a Canvas page titled
 * `1_e1` was written as `title: 1_e1`, which the commands read back as the
 * number 10, and one titled `1e400` came back as Infinity. `+0o7` went the
 * other way: text to the commands, 7 on the website.
 */

/** What each reader makes of a file. */
const ours = (file) => parseFrontmatter(file).data;
const theSite = async (file) =>
  (await DEFAULT_PARSE_FRONT_MATTER({ fileContent: file })).frontMatter;

/** The lines the writer gives one key. */
function linesOf(value) {
  const lines = serializeFrontmatter({ k: value }, '').split('\n');
  return lines.slice(1, lines.indexOf('---', 1)).join('\n');
}

/**
 * The signs a number is written with in YAML 1.1 and 1.2, with one letter that
 * is in none: a digit no base leaves out, the last one of base 8 and one
 * beyond it, and what stands between digits.
 */
const SIGNS = [...'0178_.eE+-:xob~a'];
const LONGEST = 5;

/** Every text of one to `LONGEST` signs, by what it starts with. */
function* textsByStart() {
  yield SIGNS;
  const pairs = SIGNS.flatMap((a) => SIGNS.map((b) => a + b));
  const starts = [''];
  for (let length = 0; length <= LONGEST - 2; length += 1) {
    const count = starts.length;
    for (let at = 0; at < count; at += 1) {
      const start = starts.shift();
      yield pairs.map((pair) => start + pair);
      if (length < LONGEST - 2) for (const s of SIGNS) starts.push(start + s);
    }
  }
}

/**
 * The texts as the values of a list and as the keys of a mapping. The longest
 * ones, fifteen in sixteen of them all, as values alone: a key is quoted by
 * the rule of a value, which the shorter ones hold, and the run takes half as
 * long.
 */
const pageOf = (texts) => ({
  title: 'Texts',
  values: texts,
  keys: Object.fromEntries(
    texts.filter((text) => text.length < LONGEST).map((text) => [text, 'k']),
  ),
});

describe('the writer: a text comes back as that text', () => {
  it('holds for every text of up to five signs a number is written with', async () => {
    let count = 0;
    const lost = [];
    for (const texts of textsByStart()) {
      count += texts.length;
      const file = serializeFrontmatter(pageOf(texts), 'Text\n');
      let same;
      try {
        same =
          isDeepStrictEqual(ours(file), pageOf(texts)) &&
          isDeepStrictEqual(await theSite(file), pageOf(texts));
      } catch {
        same = false;
      }
      if (same) continue;
      // Which of them, one by one, and by which reader.
      for (const text of texts) {
        const one = serializeFrontmatter(pageOf([text]), 'Text\n');
        const read = async (reader) => {
          try {
            return isDeepStrictEqual(await reader(one), pageOf([text]));
          } catch {
            return false;
          }
        };
        const [commands, site] = [await read(ours), await read(theSite)];
        if (!commands) lost.push(`${text} (the commands)`);
        if (!site) lost.push(`${text} (the website)`);
      }
    }
    let all = 0;
    for (let length = 1; length <= LONGEST; length += 1) {
      all += SIGNS.length ** length;
    }
    assert.equal(count, all);
    assert.deepEqual(
      [lost.length, lost.slice(0, 20)],
      [0, []],
      'texts that came back as something else',
    );
  });

  for (const text of [
    '1_e1',
    '1_E1',
    '+1_e1',
    '-1_0e0',
    '1_.e0',
    '.1_e0',
    '._e0',
    '1e400',
    '1E999',
    '-1e400',
    '1.5e400',
    '+0o7',
    '-0o17',
    '+0o0',
    // A number to the js-yaml 4.1 a website may still have.
    '0_8',
    '0o1_7',
  ]) {
    it(`writes ${text} in single quotes, as a value and as a key`, async () => {
      assert.equal(linesOf(text), `k: '${text}'`);
      const file = serializeFrontmatter(
        { title: text, [text]: [text] },
        'Text\n',
      );
      assert.equal(
        file,
        `---\ntitle: '${text}'\n'${text}':\n  - '${text}'\n---\nText\n`,
      );
      assert.deepEqual(ours(file), { title: text, [text]: [text] });
      assert.deepEqual(await theSite(file), { title: text, [text]: [text] });
    });
  }

  it('leaves a number a number', () => {
    assert.equal(linesOf(10), 'k: 10');
    assert.equal(linesOf(1.5), 'k: 1.5');
    assert.equal(linesOf(-7), 'k: -7');
    assert.equal(linesOf([1, '1_e1']), "k:\n  - 1\n  - '1_e1'");
  });
});

describe('the writer: every other value is written as it was', () => {
  for (const [value, lines] of [
    ['Week 1', 'k: Week 1'],
    ['1.2.3', 'k: 1.2.3'],
    ['1.2.3.4', 'k: 1.2.3.4'],
    ['127.0.0.1', 'k: 127.0.0.1'],
    ['2024-intro', 'k: 2024-intro'],
    ['1st', 'k: 1st'],
    ['3D', 'k: 3D'],
    ['3.14abc', 'k: 3.14abc'],
    ['v1_e1', 'k: v1_e1'],
    ['1e5x', 'k: 1e5x'],
    ['1e', 'k: 1e'],
    ['1e+', 'k: 1e+'],
    ['e1', 'k: e1'],
    ['_1', 'k: _1'],
    ['+', 'k: +'],
    ['.', 'k: .'],
    ['0b', 'k: 0b'],
    ['0x', 'k: 0x'],
    ['0o', 'k: 0o'],
    ['1,5', 'k: 1,5'],
    ['1/2', 'k: 1/2'],
    ["it's", "k: it's"],
    ['٣', 'k: ٣'],
    ['1:30', "k: '1:30'"],
    ['12:30:45', "k: '12:30:45'"],
    ['010', "k: '010'"],
    ['10', "k: '10'"],
    ['1.5', "k: '1.5'"],
    ['1.', "k: '1.'"],
    ['.5', "k: '.5'"],
    ['+1', "k: '+1'"],
    ['-1', "k: '-1'"],
    ['-', "k: '-'"],
    ['1e5', "k: '1e5'"],
    ['0x1F', "k: '0x1F'"],
    ['0b1', "k: '0b1'"],
    ['0o17', "k: '0o17'"],
    ['1_000', "k: '1_000'"],
    ['+.inf', "k: '+.inf'"],
    ['.NaN', "k: '.NaN'"],
    ['~', "k: '~'"],
    ['null', "k: 'null'"],
    ['yes', "k: 'yes'"],
    ['', "k: ''"],
    ['2024-01-01', "k: '2024-01-01'"],
    ['a: b', "k: 'a: b'"],
    ['#x', "k: '#x'"],
    [true, 'k: true'],
    [null, 'k: null'],
    [1e21, 'k: 1.e+21'],
    [new Date('2024-01-02T03:04:05Z'), 'k: 2024-01-02T03:04:05.000Z'],
    [{ a: { b: 'c' } }, 'k:\n  a:\n    b: c'],
    ['two\nlines\n', 'k: |\n  two\n  lines'],
  ]) {
    it(`${JSON.stringify(value)}`, () => {
      assert.equal(linesOf(value), lines);
    });
  }
});

describe('the writer: a value already in a file keeps its bytes', () => {
  // Written before this rule, or by hand: another key changes, the body
  // changes, and these lines stay as they are.
  const block = '---\ntitle: 1_e1 # ten\nweight: +0o7\nnote: 1e400\n---\n';
  const text = `${block}\nText\n`;

  it('when a command sets another key', () => {
    assert.equal(
      setFrontmatterKey(text, 'published', false),
      '---\ntitle: 1_e1 # ten\nweight: +0o7\nnote: 1e400\npublished: false\n---\n\nText\n',
    );
    assert.equal(
      setFrontmatterKey(text, 'weight', 3),
      '---\ntitle: 1_e1 # ten\nweight: 3\nnote: 1e400\n---\n\nText\n',
    );
  });

  it('when a command gives the page another title', () => {
    assert.equal(
      withTitle(text, 'Week 1'),
      '---\ntitle: Week 1\nweight: +0o7\nnote: 1e400\n---\n\nText\n',
    );
  });

  it('when a command gives the page another body', () => {
    assert.equal(replaceBody(text, '\nOther\n'), `${block}\nOther\n`);
  });

  it('and the title a command sets is one both readers read', async () => {
    const titled = withTitle(text, '1_e1');
    assert.equal(
      titled,
      "---\ntitle: '1_e1'\nweight: +0o7\nnote: 1e400\n---\n\nText\n",
    );
    assert.equal(ours(titled).title, '1_e1');
    assert.equal((await theSite(titled)).title, '1_e1');
  });
});
