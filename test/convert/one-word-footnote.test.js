const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { extractFileReferences } = require('../../lib/convert/link-resolver');
const { markdownToHtml } = require('../../lib/convert/markdown-to-html');
const { markdownTokens } = require('../../lib/convert/markdown-tokens');
const { linkTargets, relinkMarkdown } = require('../../lib/convert/relink');
const { filesShownOn } = require('../../lib/convert/shown-files');
const { linksIn } = require('../../lib/convert/site-links');

/**
 * `[^1]: Note.` is a footnote on the website and in an export. To marked it is
 * the definition of a link to `Note.` with the label `^1`, because the note is
 * one word: the marker went to Canvas as a link to nowhere, without the note.
 */

const PAGE = '01-week/01-page.md';
const html = (md) =>
  markdownToHtml(md, {
    linkResolver: (href) => `/resolved/${href}`,
    fileResolver: (href) => `/uploaded/${href}`,
  });

/** Each a page with a note of one word, and what Canvas gets of the note. */
const NOTES = [
  ['a word', 'Text[^1].\n\n[^1]: Note.', '<p>[^1]: Note.</p>'],
  [
    'a word and a title',
    'T[^1].\n\n[^1]: Note. "b"',
    '[^1]: Note. &quot;b&quot;</p>',
  ],
  ['the name of a file', 'T[^1].\n\n[^1]: plan.pdf', '<p>[^1]: plan.pdf</p>'],
  ['a file of the page', 'T[^1].\n\n[^1]: _files/a.pdf', '[^1]: _files/a.pdf'],
  ['the name of a page', 'T[^1].\n\n[^1]: 02-b.md', '<p>[^1]: 02-b.md</p>'],
  ['no space before it', 'T[^1].\n\n[^1]:Note.', '<p>[^1]:Note.</p>'],
  ['a label with a word', 'T[^why].\n\n[^why]: Note.', '<p>[^why]: Note.</p>'],
  ['a label with a backslash', 'T[^a\\b].\n\n[^a\\b]: Note.', ']: Note.</p>'],
  ['a list item', '- T[^1].\n\n  [^1]: plan.pdf', '<p>[^1]: plan.pdf</p>'],
  ['a quote', '> T[^1].\n>\n> [^1]: plan.pdf', '<p>[^1]: plan.pdf</p>'],
  ['two of them', 'T[^1][^2].\n\n[^1]: One.\n[^2]: Two.', 'One.\n[^2]: Two.'],
  ['an image marker', 'T![^1].\n\n[^1]: a.png', '<p>[^1]: a.png</p>'],
];

describe('a footnote of one word', () => {
  for (const [what, md, note] of NOTES) {
    it(`goes to Canvas as any other: ${what}`, () => {
      const sent = html(md);
      assert.ok(sent.includes(note), sent);
      assert.doesNotMatch(sent, /<a |<img /);
      // The marker as typed, which is what a note of more words has.
      assert.match(sent, /T(?:ext)?!?\[\^[^\]]+\]/);
    });

    it(`is no link and names no file: ${what}`, () => {
      assert.deepEqual(linksIn(md), []);
      assert.deepEqual(filesShownOn(md, PAGE), []);
      assert.deepEqual(extractFileReferences(md, PAGE), []);
      assert.deepEqual(linkTargets(md, null, PAGE), []);
      assert.equal(
        relinkMarkdown(md, PAGE, '02-more/01-page.md', (p) => p).text,
        md,
      );
    });
  }

  it('keeps an address in it as the link it is on the website', () => {
    assert.match(
      html('T[^a].\n\n[^a]: <https://example.com>'),
      /<p>\[\^a\]: <a href="[^"]*https:\/\/example\.com">https:\/\/example\.com<\/a><\/p>/,
    );
    // No space in it, so all of it was the address.
    const md = 'T[^a].\n\n[^a]: [plan](_files/plan.pdf)';
    assert.match(html(md), /\[\^a\]: <a href="[^"]*_files\/plan\.pdf">plan</);
    assert.deepEqual(
      linksIn(md).map(({ address, form }) => [address, form]),
      [['_files/plan.pdf', 'inline']],
    );
  });
});

describe('a definition whose label only looks like that of a footnote', () => {
  // The website reads a link in each, and `^` and the label as its text.
  for (const [label, name] of [
    ['a space', '^my note'],
    ['nothing behind the ^', '^'],
  ]) {
    const md = `T [${name}].\n\n[${name}]: 02-b.md`;

    it(`is that of a link, to Canvas and to the checks: ${label}`, () => {
      assert.match(html(md), /<a href="\/resolved\/02-b\.md">\^/);
      assert.deepEqual(linksIn(md), [
        { address: '02-b.md', image: false, form: 'reference' },
      ]);
    });

    it(`is followed by a rename: ${label}`, () => {
      assert.deepEqual(linkTargets(md, null, PAGE), ['01-week/02-b.md']);
      const lookup = (p) => p.replace('02-b.md', '03-b.md');
      assert.equal(
        relinkMarkdown(md, PAGE, PAGE, lookup).text,
        md.replace('02-b.md', '03-b.md'),
      );
    });
  }

  it('leaves every other definition as marked reads it', () => {
    const [def] = markdownTokens('[r]: 02-b.md "Title"');
    assert.equal(def.type, 'def');
    assert.equal(def.href, '02-b.md');
    assert.match(html('[t][r]\n\n[r]: 02-b.md'), /resolved\/02-b\.md">t</);
  });
});

describe('a footnote right above a line of dashes', () => {
  // On the website the line ends the note and is a rule. To marked the two were
  // a heading, whose text was the note: a title in the outline of the page.
  for (const [what, md, sent] of [
    ['a word', 'T[^1].\n\n[^1]: Note.\n---\n\nAfter.', '<p>[^1]: Note.</p>'],
    [
      'more words',
      'T[^1].\n\n[^1]: A longer note.\n---\n\nAfter.',
      '<p>[^1]: A longer note.</p>',
    ],
    [
      'two lines',
      'T[^1].\n\n[^1]: A note\nthat goes on.\n---\n\nAfter.',
      '<p>[^1]: A note\nthat goes on.</p>',
    ],
  ]) {
    it(`is a note and a rule, and no heading: ${what}`, () => {
      const page = html(md);
      assert.ok(page.includes(`${sent}\n<hr>`), page);
      assert.doesNotMatch(page, /<h\d/);
      assert.deepEqual(
        markdownTokens(md).map((token) => token.type),
        ['paragraph', 'space', 'paragraph', 'hr', 'space', 'paragraph'],
      );
    });
  }

  it('is a note with a line of `=` in it, as on the website', () => {
    const page = html('T[^1].\n\n[^1]: Note.\n===\n\nAfter.');
    assert.ok(page.includes('<p>[^1]: Note.\n===</p>'), page);
    assert.doesNotMatch(page, /<h\d/);
  });

  it('leaves the heading any other text makes with such a line', () => {
    assert.match(html('Title\n---\n\nText.'), /<h2[^>]*>Title<\/h2>/);
    assert.match(html('[a]: b.md\nTitle\n===\n\n[a]'), /<h1[^>]*>Title</);
  });
});
