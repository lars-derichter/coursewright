const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { markdownToHtml } = require('../../lib/convert/markdown-to-html');
const { growth } = require('../helpers/growth');

/**
 * What a browser shows of a page with a comment in it that a push sent, beside
 * what the website shows. The website column is what its own chain made of each
 * page (remark with `@slorber/remark-comment`, which Docusaurus runs, and
 * rehype-raw), read off on 31 December 2026.
 */

const domino = require(
  require.resolve('@mixmark-io/domino', {
    paths: [path.dirname(require.resolve('turndown'))],
  }),
);

const textOf = (html) =>
  domino
    .createDocument(`<!doctype html><body>${html}</body>`)
    .body.textContent.replace(/\s+/g, ' ')
    .trim();

const shown = (md) => textOf(markdownToHtml(md));

describe('what Canvas shows of a page with a comment', () => {
  for (const [what, md, website] of [
    [
      'one in a <div> that an empty line cuts',
      '<div>\n<!-- solution\n\n42\n\n-->\n</div>\n\nAfter.',
      '42 --> After.',
    ],
    [
      'one in a <div> that nothing closes',
      '<div>\n<!-- a\n</div>\n\nAfter.',
      'After.',
    ],
    ['the same without the <div>', '<!-- a\n\n42\n\n-->\n\nAfter.', 'After.'],
    ['a <!-- typed in a sentence', 'A <!-- b\n\nAfter.', 'A <!-- b After.'],
    [
      'a <!-- typed in a sentence, and a --> in the next',
      'A <!-- b\n\nC --> d',
      'A <!-- b C --> d',
    ],
    ['a whole one of three marks', 'A <!--> b\n\nC --> d', 'A b C --> d'],
    ['a block of its own', 'A\n\n<!-- b -->\n\nC', 'A C'],
    ['one in a sentence', 'A <!-- b --> c', 'A c'],
    ['one over two lines of a sentence', 'A <!-- b\nc --> d', 'A d'],
    ['two on a line', 'A <!-- b --> c <!-- d --> e', 'A c e'],
    [
      'a <!-- in the titles of a link and of the image in it',
      '[![A](a.png "<!-- b")](c.md "<!-- d") E --> F',
      'E --> F',
    ],
    ['one with a --!> in it', '<!-- a --!> b -->', ''],
    ['the same in a sentence', 'A <!-- b --!> c --> d', 'A d'],
    ['a --!> above an empty line', '<!-- a --!>\n\nb\n\n-->\n\nC', 'C'],
    ['one in a <div> with a --!>', '<div>\n<!-- a --!> b -->\n</div>', 'b -->'],
    ['one that ends below its quote', '> <!-- a\n\nb -->\n\nAfter.', 'After.'],
    ['one that ends right below it', '> <!-- a\nb -->\n\nAfter.', 'After.'],
    ['text behind such an end', '> <!-- a\n\nb --> c\n\nAfter.', 'c After.'],
    ['one that ends below its item', '- a\n- <!-- b\n\nc -->\n\nD', 'a D'],
    [
      'one that ends below its alert',
      '> [!TIP]\n> <!-- a\n\nb -->\n\nC',
      'Tip C',
    ],
    [
      'one that ends below its footnote',
      'A[^1]\n\n[^1]: <!-- b\n\nc -->\n\nD',
      // On the website as `A1`, with the empty note at the end.
      'A[^1] [^1]: D',
    ],
    [
      'one over an empty line in a footnote',
      'A[^1]\n\n[^1]: <!-- b\n\n    c -->\n\nD',
      'A[^1] [^1]: D',
    ],
    [
      'one that nothing closes in a footnote right under an item',
      'A[^1]\n\n- b\n[^1]: <!-- c\n\nD',
      'A[^1] b [^1]: D',
    ],
    [
      'the same in a footnote that starts an item',
      'A[^1]\n\n- [^1]: <!-- c\n\nD',
      'A[^1] [^1]: D',
    ],
    [
      'the same right under a quote in an item',
      'A[^1]\n\n- >    <!-- b\n[^1]: <!-- c\n\nD',
      'A[^1] [^1]: D',
    ],
    ['one in a <div> on a line', '<div>\n<!-- a -->\n</div>\n\nB', 'B'],
    ['one in a <div> over two lines', '<div>\n<!-- a\nb -->\n</div>\n\nB', 'B'],
    ['one that nothing closes', 'A\n\n<!-- b\n\nc', 'A'],
    ['the same in a quote', '> <!-- a\n\nAfter.', 'After.'],
    ['the same in an item', '- <!-- a\n- b\n\nAfter.', 'b After.'],
    ['the same right under a quote', '> a\n<!-- b\n\nC', 'a C'],
    ['the same right under a list', '- a\n- b\n<!-- c\n\nD', 'a b D'],
    [
      'twice right under a list',
      '- a\n<!-- b\n\nC\n\n- d\n<!-- e\n\nF',
      'a C d F',
    ],
    [
      'the same under a quote that goes on',
      '> a\n<!-- b\n> c\n>\n> d\n\nE',
      'a E',
    ],
    [
      'the same up to a line of the quote without its >',
      '> a\n<!-- b\n> c\nd\n\nE',
      'a d E',
    ],
    [
      'the same under an item that goes on',
      '- a\n<!-- b\n  c\n\n  d\n\nE',
      'a E',
    ],
    ['the same up to the next item', '- a\n<!-- b\n  c\n- d\n\nE', 'a d E'],
    ['the same under an item in a quote', '> - a\n> <!-- b\n>   c\n\nD', 'a D'],
    ['one that begins twice', '<!-- a <!-- b -->\n\nC', 'C'],
    [
      'one behind the bracket of a link that is none',
      '[a](<!-- old.md --> c.md)',
      '[a]( c.md)',
    ],
    ['the same of an image', '![a](<!-- old.png --> c.png)', '![a]( c.png)'],
    ['one that is the address of a link', '[a](<!-- todo -->) c', 'a c'],
    ['the same with a title', '[a](<!-- todo --> "t") c', 'a c'],
    [
      'one that is the address of a definition',
      '[r]: <!-- todo -->\n\nA [r].',
      'A r.',
    ],
    [
      'the same with a title, and a <!-- in it',
      '[r]: <!-- todo --> "<!-- t"\n\nA [r].',
      'A r.',
    ],
    [
      'one behind a link by its label',
      '[a][r](<!-- b --> c)\n\n[r]: d.md',
      'a( c)',
    ],
    ['a <!-- in code', '`<!--` a --> b', '<!-- a --> b'],
    ['a <!-- in a block of code', '```\n<!--\n```\n\nA', '<!-- A'],
    ['a <!-- behind a backslash', '\\<!-- a\n\nb -->', '<!-- a b -->'],
    ['a <!-- behind two of them', '\\\\<!-- a', '\\<!-- a'],
    ['a <!-- in a heading', '# A <!-- b\n\nC', 'A <!-- b C'],
    ['a <!-- in the title of a link', '[a](b.md "<!-- c") d', 'a d'],
    ['line endings of Windows', '> <!-- a\r\n\r\nb -->\r\n\r\nC', 'C'],
  ]) {
    it(`is what the website shows: ${what}`, () => {
      assert.equal(shown(md), website);
      // What hides the rest of the page to a browser, wherever it goes.
      assert.doesNotMatch(
        markdownToHtml(md).replace(/<!--(?:-?>|[\s\S]*?--!?>)/g, ''),
        /<!--/,
      );
    });
  }

  it('hides the rest of the page behind one under a block that is no text', () => {
    // No paragraph is open above it, so it is in no footnote and no quote.
    for (const md of [
      'A[^1]\n\n[^1]: <!-- a -->\n<!-- b\n> c\n\nD',
      '> # A\n<!-- b\n> c\n\nD',
    ]) {
      assert.doesNotMatch(shown(md), /c|D/);
    }
  });

  it('shows the code under one that nothing closes in a quote', () => {
    // The website reads the fence as a line of the quote and hides the line
    // under it as a comment. In `docs/limitations.md`.
    assert.equal(shown('> <!-- a\n\n```\n<!-- b\nc\n```'), '<!-- b c');
  });

  it('prints a <!-- four spaces in under one that nothing closes in an item', () => {
    // The website has that line in the item, where the `<!--` opens one more
    // comment. In `docs/limitations.md`.
    assert.equal(shown('1. <!-- a\nb\n    <!-- c'), 'b <!-- c');
  });

  it('shows what stands behind a --!> that no --> follows', () => {
    // The website's reader of comments wants a `-->`. Without one the block is
    // HTML, where a browser ends the comment at the `--!>`.
    for (const [md, website] of [
      ['<!-- a --!> b\n\nC', 'b C'],
      ['A\n\n<!-- b --!>\n\nC', 'A C'],
      ['<!-- a\n--!>\nb', 'b'],
      ['<!-- a --!> b <!-- c --!> d\n\nE', 'b d E'],
      ['<!-- a --!> b <!-- c\n\nD', 'b'],
      ['> <!-- a --!> b\n\nC', 'b C'],
      ['> <!-- a\n> b --!> c\n\nD', 'c D'],
      ['- <!-- a --!> b\n- c\n\nD', 'b c D'],
      ['> a\n<!-- b --!> c\n\nD', 'a c D'],
      ['- a\n<!-- b --!> c\n\nD', 'a c D'],
      // On the website as `A1`, with `c` in the note at the end.
      ['A[^1]\n\n[^1]: <!-- b --!> c\n\nD', 'A[^1] [^1]: c D'],
    ]) {
      // A paragraph starts a line of its own behind the text of such a block.
      const html = markdownToHtml(md).replace(/<p>/g, ' <p>');
      assert.equal(textOf(html), website, JSON.stringify(md));
      assert.doesNotMatch(html, /--!>/);
    }
  });

  it('reads on behind one that ends below its quote with a tag in it', () => {
    // Marked has the lines behind the comment in the block that the tag opens,
    // which the website never saw.
    for (const [md, website] of [
      ['> <!-- a\n<div>\n-->\n<!-- b\n\nC', ''],
      ['> <!-- a\n<div>\n-->\nx <!-- b\n\nC', 'x <!-- b C'],
      // On the website the note is at the end, with the `-->` in it.
      [
        'A[^1]\n\n> <!-- a\n<div>\n-->\n- > <!-- b\n[^1]: -->\n\nC',
        'A[^1] [^1]: --> C',
      ],
      ['> <!-- a\n\n```\n-->\n> <!-- b\n\nC', 'C'],
    ]) {
      assert.equal(shown(md), website, JSON.stringify(md));
      assert.doesNotMatch(
        markdownToHtml(md).replace(/<!--(?:-?>|[\s\S]*?--!?>)/g, ''),
        /<!--/,
      );
    }
  });

  it('ends each of two that nothing closes in a footnote where it stands', () => {
    // On the website as `A1`, with `b d` in the note at the end. The second
    // is under a line that runs on the note without its indentation, and the
    // `-->` that closes it for Canvas is none of the first.
    const md = 'A[^1]\n\n[^1]: <!-- a\n  b\n   <!-- c\n   d\n\nE';
    assert.equal(shown(md), 'A[^1] [^1]: b d E');
  });

  it('leaves a comment as typed that a browser reads alike', () => {
    for (const comment of [
      '<!-- TODO: a picture -->',
      '<!-- a\n\nb\n\n- c -->',
      '<!---->',
      '<!-- a -- b - c -->',
      '<!-- a --->',
    ]) {
      const html = markdownToHtml(`A\n\n${comment}\n\nB`);
      assert.equal(html, `<p>A</p>\n${comment}<p>B</p>\n`);
    }
  });

  it('takes no longer for each of many comments than for one', () => {
    const page = (length) =>
      'A <!-- b\n\n> <!-- c\n\nd --!> e\n\nf -->\n\n'.repeat(length / 40);
    assert.ok(growth(markdownToHtml, page) < 4);
  });
});

/**
 * A line that starts with a comment is a block of HTML to CommonMark, and so
 * to marked and to pandoc; the website's reader of comments takes the comment
 * out first and reads the rest as markdown. No page has such a line, so it is
 * stated in docs/limitations.md and held here.
 */
describe('text behind a comment that starts its line', () => {
  it('goes to Canvas as typed, where the website formats it', () => {
    assert.equal(
      markdownToHtml('<!-- a --> See **this** [page](02-b.md)'),
      '<!-- a --> See **this** [page](02-b.md)',
    );
    assert.equal(shown('<!-- a --> See **this**'), 'See **this**');
  });

  it('is formatted behind a comment further on in the line', () => {
    assert.equal(shown('See <!-- a --> **this**'), 'See this');
  });
});
