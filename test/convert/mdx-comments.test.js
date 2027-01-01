const { before, describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { commentsMdxStopsOn } = require('../../lib/convert/mdx-comments');

/**
 * The comments that stop the build in a page read as MDX. The judge of each form
 * is the MDX loader of Docusaurus with the options the site configuration gives
 * it: what the reader names stops it, on that line, and a page it says nothing
 * of passes.
 */

let compile;

before(async () => {
  const {
    createProcessorUncached,
  } = require('@docusaurus/mdx-loader/lib/processor');
  const {
    DEFAULT_CONFIG,
  } = require('@docusaurus/core/lib/server/configValidation');
  const { process } = await createProcessorUncached({
    format: 'mdx',
    options: {
      siteDir: __dirname,
      staticDirs: [],
      markdownConfig: {
        ...DEFAULT_CONFIG.markdown,
        mdx1Compat: { ...DEFAULT_CONFIG.markdown.mdx1Compat, comments: true },
      },
    },
  });
  compile = (content) =>
    process({
      content,
      filePath: __filename,
      frontMatter: {},
      compilerName: 'client',
    });
});

/** The line the build stops on for a `<!--`, or null when it passes. */
async function stopsOn(page) {
  try {
    await compile(page);
    return null;
  } catch (error) {
    assert.match(error.message, /Unexpected character `!` \(U\+0021\)/);
    return error.line ?? error.cause.line;
  }
}

describe('a comment that stops the build of a page read as MDX', () => {
  for (const [what, page, kind, line = 1] of [
    ['one nothing closes', 'A\n\n<!-- b\n\nC', 'open', 3],
    ['one that ends in a typing error', '<!-- a ->\n\nB', 'open'],
    ['one in a quote', '> A\n>\n> <!-- b\n\nC', 'open', 3],
    ['one in a list item', '- <!-- a\n\nB', 'open'],
    ['one in a footnote', 'A[^1]\n\n[^1]: <!-- b', 'open', 3],
    ['one between two tags', '<div>\n\n<!-- a\n\n</div>', 'open', 3],
    ['one in a <pre>', '<pre>\n<!-- a\n</pre>', 'open', 2],
    ['one indented four spaces', 'A\n\n    <!-- b', 'open', 3],
    ['one right under text', 'A\n<!-- b', 'open', 2],
    ['one behind text', 'A <!-- b', 'inline'],
    ['one that closes in the next paragraph', 'A <!-- b\n\nC -->', 'inline'],
    ['one that closes in the next item', 'A <!-- b\n- C -->', 'inline'],
    ['one that closes below its heading', '# A <!-- b\nC -->', 'inline'],
    ['one in a cell', '| A |\n| --- |\n| <!-- b |\n| c --> |', 'inline', 3],
    ['one over two cells', '| A |\n|---|\n| <!-- b | c --> |', 'inline', 3],
    ['one in the header of a table', '| A <!-- b |\n|---|\n| c |', 'inline'],
    ['one half in the address of a link', '[a](<!-- b)', 'inline'],
    ['one behind the end of a tag', '<div>\nA\n</div> <!-- b -->', 'tag', 3],
    ['one in a cell written in HTML', '<td><!-- a --></td>', 'tag'],
    [
      'one behind an image in HTML',
      '<img src="https://e.org/a.png" /> <!-- b -->',
      'tag',
    ],
    [
      'one behind a tag over two lines',
      '<A\n b="c"> <!-- d -->\n</A>',
      'tag',
      2,
    ],
    ['one behind a tag in a list item', '- <br /> <!-- a -->', 'tag'],
    ['one behind an expression', '{1} <!-- a -->', 'tag'],
    ['one behind a tag behind an expression', '{1}<br /> <!-- a -->', 'tag'],
    ['one nothing closes behind two expressions', '{1}{2} <!-- a', 'inline'],
    [
      'one behind a tag behind a comment',
      '<!-- a --> <br /> <!-- b -->',
      'tag',
    ],
    ['one that closes below a rule', 'A <!-- b\n---\nc -->', 'inline'],
    ['one that closes in a fence', 'A <!-- b\n```\nc -->\n```', 'inline'],
    ['one with nothing in it', '<!-->', 'empty'],
    ['one of four dashes', '<!---->', 'empty'],
    ['one that `--!>` ends', '<!-- a --!> B', 'open'],
  ]) {
    it(`is ${what}`, async () => {
      assert.equal(await stopsOn(page), line);
      const [first] = commentsMdxStopsOn(page);
      assert.deepEqual(first, { line, kind });
      assert.deepEqual(
        commentsMdxStopsOn(page.replaceAll('\n', '\r\n')),
        commentsMdxStopsOn(page),
      );
    });
  }

  it('is each behind text, and the first that nothing closes', () => {
    assert.deepEqual(
      commentsMdxStopsOn('A <!-- b\n\nC <!-- d\n\n<!-- e\n\n<!-- f'),
      [
        { line: 1, kind: 'inline' },
        { line: 3, kind: 'inline' },
        { line: 5, kind: 'open' },
      ],
    );
  });
});

describe('a comment in a page read as MDX that the build passes', () => {
  for (const [what, page] of [
    ['on a line of its own', '<!-- a -->\n\nB'],
    ['with empty lines in it', '<!-- a\n\nb -->\n\nC'],
    ['between two tags with an empty line', '<div>\n<!-- a\n\n42\n-->\n</div>'],
    ['behind text in its paragraph', 'A <!-- b\nc --> D'],
    ['behind a tag with text in it', '<b>A</b> <!-- b -->'],
    ['behind two expressions, which start a paragraph', '{1}{2} <!-- a -->'],
    ['behind a tag behind two expressions', '{1} {2}<br /> <!-- a -->'],
    ['behind two expressions behind a tag', '<br />{1}{2} <!-- a -->'],
    [
      'behind one that ended below an empty line',
      '<!-- a\n\nb --> C <!-- d -->',
    ],
    ['in code behind one that ended so', '<!-- a\n\nb --> C `<!--` D'],
    ['behind another, with an empty line in it', '<!-- a --> <!-- b\n\nc -->'],
    ['behind another in a quote', '> <!-- a --> <!-- b\n>\n> c -->'],
    ['behind another and a backslash', '<!-- a -->\\<!-- b --><!--'],
    ['in a fence under text with a backtick', 'A `b\n```\nc` <!-- d\n```'],
    ['that starts in a quote and closes below it', '> <!-- a\n\nb -->'],
    ['that starts in an item and closes below it', '- <!-- a\n\nb -->\n\nC'],
    ['in a cell', '| A |\n| --- |\n| <!-- b --> |'],
    ['in a heading', '## A <!-- b -->'],
    ['indented four spaces', 'A\n\n    <!-- b -->'],
    ['with another one in it', '<!-- a\n<!-- b -->\n\nC'],
    ['with a fence in it', '<!--\n```\n-->\n\nA <!-- b -->'],
    ['in a code span', 'A `<!-- b` C'],
    ['in a fence', '```html\n<!-- a\n```'],
    ['in a fence in a quote', '> ```html\n> <!-- a\n> ```'],
    ['behind a backslash', 'A \\<!-- b'],
    ['in an expression', "A {/* <!-- */} {'<!--'}"],
    ['in an export', "export const a = '<!--';\n\nB"],
    ['in an attribute', '<A b="<!-- c" />'],
    ['as the address of a link', '[a](<!-- b -->)'],
    ['as the address of a definition', '[a]\n\n[a]: <!-- b -->'],
    ['in the title of a link', '[a](https://e.org "<!-- b")'],
  ]) {
    it(`is one ${what}`, async () => {
      assert.equal(await stopsOn(page), null);
      assert.deepEqual(commentsMdxStopsOn(page), []);
    });
  }
});

/** Forms the reader is silent about, which docs/limitations.md states. */
describe('a comment that stops the build and is not named', () => {
  for (const [what, page] of [
    ['with its `-->` in the next item', '- <!-- a\n- b -->'],
    ['with its `-->` in a quote below its text', 'A <!-- b\n> c -->'],
    ['with its `-->` below a tag under its text', 'A <!-- b\n<div>\nc -->'],
    [
      'with its `-->` below a table under its text',
      'A <!-- b\n| c |\n| - |\nd -->',
    ],
    ['with its `-->` below an expression', 'A <!-- b\n{1}\nc -->'],
    ['with its `-->` below another comment', 'A <!-- b\n<!-- c -->\nd -->'],
  ]) {
    it(`is one ${what}`, async () => {
      assert.equal(await stopsOn(page), 1);
      assert.deepEqual(commentsMdxStopsOn(page), []);
    });
  }
});
