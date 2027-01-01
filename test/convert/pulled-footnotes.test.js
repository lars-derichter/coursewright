const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { formatMarkdown } = require('../../lib/convert/format-markdown');
const { htmlToMarkdown } = require('../../lib/convert/html-to-markdown');
const { markdownToHtml } = require('../../lib/convert/markdown-to-html');

/**
 * What a pull writes for a footnote (`lib/convert/pulled-footnotes.js`). A push
 * sends the marker and the note as the text they are typed as, and a pull put a
 * backslash before every bracket of that text: `Text\[^1\].`. The website and
 * the exports then showed the brackets, and the note was a paragraph.
 */

/** As Canvas's editor saves a page: a newline in a paragraph is a space. */
const resaved = (html) => html.replace(/([^>])\n(?=[^<])/g, '$1 ');
/** What a pull writes into a file, with the formatter it ends in. */
const asWritten = (html) =>
  formatMarkdown(path.join(__dirname, 'page.md'), htmlToMarkdown(html));
const lines = (...all) => all.join('\n');

describe('a footnote comes back from Canvas as it was typed', () => {
  for (const [what, md] of [
    ['a note of more words', 'Text[^1].\n\n[^1]: A longer note.'],
    ['a note of one word', 'Text[^1].\n\n[^1]: Note.'],
    ['a note that is an address', 'T[^1].\n\n[^1]: 02-plan.md'],
    [
      'a note with a link in it',
      'T[^1].\n\n[^1]: See [the plan](02-plan.md) and _more_.',
    ],
    ['a note above a line of dashes', 'T[^1].\n\n[^1]: Note.\n\n---\n\nAfter.'],
    ['a label with a word', 'T[^why].\n\n[^why]: A longer note.'],
    ['a label with an underscore', 'T[^a_b].\n\n[^a_b]: A longer note.'],
    ['a marker in another case', 'T[^Why].\n\n[^why]: A longer note.'],
    ['two markers, one note', 'T[^1] and[^1].\n\n[^1]: A longer note.'],
    ['two markers side by side', 'T[^1][^2].\n\n[^1]: One a.\n\n[^2]: Two b.'],
    ['a marker right behind a !', 'Yes![^1]\n\n[^1]: A longer note.'],
    ['a marker in bold', 'T **so[^1]** on.\n\n[^1]: A longer note.'],
    ['a marker in a heading', '## Title[^1]\n\nT.\n\n[^1]: A longer note.'],
    ['a marker in a link', '[so[^1]](https://e.org)\n\n[^1]: A longer note.'],
    [
      'a marker in a cell',
      '| a[^1] | b   |\n| ----- | --- |\n| c     | d   |\n\n[^1]: A longer note.',
    ],
    ['a marker in a note', 'T[^1].\n\n[^1]: One[^2].\n\n[^2]: Two words.'],
    ['a note above its marker', '[^1]: A longer note.\n\nT[^1].'],
    ['a note in a list item', '- T[^1].\n\n  [^1]: A longer note.'],
    ['a note in a quote', '> T[^1].\n>\n> [^1]: A longer note.'],
    ['a note in an alert', '> [!NOTE]\n>\n> T[^1].\n>\n> [^1]: A longer note.'],
  ]) {
    it(what, async () => {
      const html = markdownToHtml(md);
      for (const stored of [html, resaved(html)]) {
        const pulled = await asWritten(stored);
        assert.equal(pulled, `${md}\n`);
        assert.equal(markdownToHtml(pulled), html);
      }
    });
  }

  it('two notes on two lines, which the editor puts on one', () => {
    const md = 'T[^1][^2].\n\n[^1]: One a.\n[^2]: Two b.';
    const html = markdownToHtml(md);
    assert.match(html, /<p>\[\^1\]: One a\.\n\[\^2\]: Two b\.<\/p>/);
    assert.equal(htmlToMarkdown(html), md);
    assert.equal(htmlToMarkdown(resaved(html)), md);
  });

  it('a note on the line below a text or a `<br>`', () => {
    for (const [html, md] of [
      ['<p>T[^1].\n[^1]: Two words.</p>', 'T[^1].\n[^1]: Two words.'],
      ['<p>T[^1].<br>[^1]: Two words.</p>', 'T[^1].  \n[^1]: Two words.'],
    ]) {
      assert.equal(htmlToMarkdown(html), md);
    }
  });
});

// The website reads no note behind such a space; docs/limitations.md says so.
it('leaves a note with a non-breaking space before it as it stands', async () => {
  const html = '<p>T[^1].</p>\n<p>&nbsp;[^1]: A longer note.</p>';
  assert.equal(await asWritten(html), 'T[^1].\n\n\u00a0[^1]: A longer note.\n');
});

describe('a page that starts with text outside any element', () => {
  // Turndown reads such a text before it asks about the first element, which is
  // where the page gets its marks. Read without them the marker kept its
  // backslashes, and the note was one nothing refers to: the website hid it.
  const note = '<p>[^1]: A longer note.</p>';

  for (const [what, html, md] of [
    ['a text', `Text[^1].${note}`, 'Text[^1].\n\n[^1]: A longer note.'],
    [
      'a comment and a text',
      `<!-- a --> Text[^1].${note}`,
      'Text[^1].\n\n[^1]: A longer note.',
    ],
    [
      'a text and nothing else',
      'Text[^1]. [^1]: A longer note.',
      'Text\\[^1\\]. \\[^1\\]: A longer note.',
    ],
    [
      'a text behind which a marker would be a link',
      `See [^1](or so).${note}`,
      'See [^1]\\(or so).\n\n[^1]: A longer note.',
    ],
  ]) {
    it(what, () => {
      const pulled = htmlToMarkdown(html);
      assert.equal(pulled, md);
      // What a push of it sends has the note in a paragraph of its own again.
      if (md.includes('\n')) assert.ok(markdownToHtml(pulled).includes(note));
    });
  }

  it('is written like the same page with its text in a paragraph', () => {
    for (const rest of [note, '<ul><li>a</li></ul>', '']) {
      for (const text of ['Text[^1].', ' Text [^1]: so. ', 'A *b* <c> [d]']) {
        assert.equal(
          htmlToMarkdown(`${text}${rest}`),
          htmlToMarkdown(`<p>${text}</p>${rest}`),
        );
      }
    }
  });
});

describe('a bracket that is no footnote stays the text it is', () => {
  for (const [what, html, md] of [
    ['a marker without a note', '<p>T[^1].</p>', 'T\\[^1\\].'],
    [
      'a note nothing refers to, which the website hides',
      '<p>T.</p><p>[^1]: Two words.</p>',
      'T.\n\n\\[^1\\]: Two words.',
    ],
    [
      'two notes that refer to each other alone',
      '<p>T.</p><p>[^1]: See[^2].</p><p>[^2]: See[^1].</p>',
      'T.\n\n\\[^1\\]: See\\[^2\\].\n\n\\[^2\\]: See\\[^1\\].',
    ],
    [
      'a second note with the label, which the website hides',
      '<p>T[^1].</p><p>[^1]: Two words.</p><p>[^1]: And more.</p>',
      'T[^1].\n\n[^1]: Two words.\n\n\\[^1\\]: And more.',
    ],
    [
      'a label with a space',
      '<p>T[^a b].</p><p>[^a b]: Two words.</p>',
      'T\\[^a b\\].\n\n\\[^a b\\]: Two words.',
    ],
    [
      'any other bracket',
      '<p>T[1] and [a](b).</p>',
      'T\\[1\\] and \\[a\\](b).',
    ],
    [
      'one in code',
      '<p><code>[^1]</code></p><pre><code>[^1]: Two.\n</code></pre>',
      '`[^1]`\n\n```\n[^1]: Two.\n```',
    ],
    [
      'a definition in a cell, where a note cannot start',
      '<table><thead><tr><th>T[^1]</th><th>[^1]: Two.</th></tr></thead></table>',
      '| T\\[^1\\] | \\[^1\\]: Two. |\n| --- | --- |',
    ],
  ]) {
    it(what, () => assert.equal(htmlToMarkdown(html).trimEnd(), md));
  }
});

describe('brackets that were typed as text, `\\[^1\\]`', () => {
  // A push sends `\[^1\]` and `[^1]` as the same text, so nothing on Canvas
  // says which of the two was typed. These hold what a pull makes of them, which
  // `docs/markdown.md` states: a footnote wherever the page reads as one.
  for (const [what, html, md] of [
    [
      'are a footnote beside a note with their label',
      '<p>Write [^1] for a marker.</p><p>[^1]: A longer note.</p>',
      'Write [^1] for a marker.\n\n[^1]: A longer note.',
    ],
    [
      'are a footnote in one sentence that has the label twice, once with a colon',
      '<p>Write [^1] for a marker and [^1]: for a note.</p>',
      'Write [^1] for a marker and\n[^1]: for a note.',
    ],
    [
      'are a footnote in a list of patterns that has one twice, once with a colon',
      '<ul><li>[^abc] is not a, b or c</li><li>[^abc]: a class</li></ul>',
      '-   [^abc] is not a, b or c\n-   [^abc]: a class',
    ],
    [
      'stay text with a colon and no second one with the label',
      '<p>Write [^1]: for a note.</p>',
      'Write \\[^1\\]: for a note.',
    ],
    [
      'stay text in a list of patterns with no colon behind one',
      '<ul><li>[^abc] is not a, b or c</li><li>[^a-c] is the same</li></ul>',
      '-   \\[^abc\\] is not a, b or c\n-   \\[^a-c\\] is the same',
    ],
  ]) {
    it(what, () => assert.equal(htmlToMarkdown(html), md));
  }
});

describe('a marker whose next character would make it something else', () => {
  const note = '<p>[^1]: Two words.</p>';

  it('is no link to what stands in parentheses behind it', () => {
    const md = htmlToMarkdown(`<p>T[^1](or so).</p>${note}`);
    assert.equal(md, 'T[^1]\\(or so).\n\n[^1]: Two words.');
    assert.match(markdownToHtml(md), /<p>T\[\^1\]\(or so\)\.<\/p>/);
  });

  it('is no note where a line can be wrapped in front of it', () => {
    const md = htmlToMarkdown(`<p>See [^1]: so.</p>${note}`);
    assert.equal(md, 'See [^1]\\: so.\n\n[^1]: Two words.');
    assert.match(markdownToHtml(md), /<p>See \[\^1\]: so\.<\/p>/);
  });

  it('is left as typed behind a word, `so[^1]:`', () => {
    const md = htmlToMarkdown(`<p>Say so[^1]: this.</p>${note}`);
    assert.equal(md, 'Say so[^1]: this.\n\n[^1]: Two words.');
  });
});

it('leaves a page with one of its own marks in the text as it was', () => {
  for (const mark of ['\u{FDD0}', '\u{FDD3}']) {
    const md = htmlToMarkdown(`<p>T[^1]${mark}.</p><p>[^1]: Two words.</p>`);
    assert.match(md, /^T\\\[\^1\\\]/);
  }
});

it('leaves a table that is kept as HTML as it is', () => {
  const html = lines(
    '<table><tbody><tr><td><ul><li>T[^1]</li></ul></td></tr></tbody></table>',
    '<p>U[^1].</p><p>[^1]: Two words.</p>',
  );
  const md = htmlToMarkdown(html);
  assert.match(md, /<li>T\[\^1\]<\/li>/);
  assert.match(md, /\n\nU\[\^1\]\.\n\n\[\^1\]: Two words\.$/);
});
