const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  isMachinePath,
  machineLinkLines,
  unlinkMachinePaths,
} = require('../../lib/export/machine-links');
const { preprocessPlainItem } = require('../../lib/export/plain-markdown');
const { preprocessItem } = require('../../lib/export/preprocess');

describe('isMachinePath', () => {
  it('knows a path of any system and a `file:` address', () => {
    for (const address of [
      '/Users/someone/notes.md',
      ' /Users/someone/notes.md',
      '%2FUsers/someone/notes.md',
      '/',
      'file:///Users/someone/notes.md',
      'FILE:notes.md',
      'C:\\Users\\someone\\notes.md',
      'c:/Users/someone/notes.md',
      'C:notes.md',
      '\\\\server\\share\\notes.md',
      '%5C%5Cserver%5Cshare',
    ]) {
      assert.equal(isMachinePath(address), true, address);
    }
  });

  it('knows a file of the course, a place in a page and an address with a scheme for none', () => {
    for (const address of [
      '',
      '#',
      '#/Users/someone',
      '02-next.md',
      './_files/plan.pdf',
      '../02-mod/01-page.md',
      '_files/plan.pdf#/Users/someone',
      '//example.org/a',
      'https://example.org/Users/someone',
      'mailto:someone@example.org',
      'tel:+3214',
      'pathname:///demo.html',
      '@site/static/plan.pdf',
    ]) {
      assert.equal(isMachinePath(address), false, address);
    }
  });
});

/** One link in each form a page can write it in, and what stays of each. */
const LINKS = [
  ['[notes](/Users/someone/notes.md)', 'notes'],
  ['[*the* notes](</Users/some one/notes.pdf> "T")', '*the* notes'],
  ['[notes](file:///Users/someone/notes.md)', 'notes'],
  ['[notes](C:\\\\Users\\\\someone\\\\notes.pdf)', 'notes'],
  ['[notes][r]', 'notes'],
  ['[r][]', 'r'],
  ['[r]', 'r'],
  [
    '<file:///Users/someone/my_notes.pdf>',
    'file:///Users/someone/my_notes.pdf',
  ],
  ['<a class="b" href="/Users/someone/notes.md">notes</a>', '<a>notes</a>'],
  ["<a\n  HREF = 'file:///Users/someone/a.pdf'>notes</a>", '<a>notes</a>'],
];
const DEFINITION = '\n\n[r]: /Users/someone/notes.md "T"';

/** Links and texts that look like one, none of which this rule changes. */
const KEPT = [
  '[web](https://example.org/Users/someone)',
  '<https://example.org/Users/someone>',
  '[mail](mailto:someone@example.org)',
  '<a href="https://example.org">web</a>',
  '`[code](/Users/someone/notes.md)`',
  '`<file:///Users/someone/notes.md>`',
];

describe('a link to a path of the machine', () => {
  const item = { relativePath: '01-mod/01-page.md' };
  const ctx = { includedPaths: new Set(), anchorFor: (page) => page };
  const formats = {
    'PDF and Word': preprocessItem,
    markdown: preprocessPlainItem,
  };

  for (const [format, preprocess] of Object.entries(formats)) {
    it(`is its text in ${format}, whatever form it is written in`, () => {
      for (const [link, text] of LINKS) {
        const machineLinks = [];
        const out = preprocess(`See ${link} here.${DEFINITION}`, item, {
          ...ctx,
          machineLinks,
        });
        assert.equal(out.replaceAll('\\_', '_'), `See ${text} here.`, link);
        assert.equal(machineLinks.length, 1, link);
        assert.equal(machineLinks[0].page, item.relativePath);
        assert.match(machineLinks[0].address, /^(?:\/|file:\/\/\/|C:\\)Users/);
      }
    });

    it(`leaves every other link and all code alone in ${format}`, () => {
      const machineLinks = [];
      const md = KEPT.join(' and ');
      const out = preprocess(md, item, { ...ctx, machineLinks });
      assert.equal(out, md);
      assert.deepEqual(machineLinks, []);
    });
  }

  it('leaves an address in angle brackets alone where it is a tag or text', () => {
    for (const md of [
      '<div>\n<file:///Users/someone/a>\n</div>',
      '\\<file:///Users/someone/a>',
      '    <file:///Users/someone/a>',
    ]) {
      assert.equal(unlinkMachinePaths(md, 'a.md'), md);
    }
  });
});

describe('machineLinkLines', () => {
  it('says one line for each address on each page', () => {
    const found = [
      { page: '01-a/01-page.md', address: '/Users/someone/a.md' },
      { page: '01-a/01-page.md', address: '/Users/someone/a.md' },
      { page: '01-a/02-other.md', address: 'file:///a\u001b[2J\u009b' },
    ];
    const reason =
      'A path from the root of a disk or of the website leads nowhere from a document, so the link is plain text.';
    assert.deepEqual(
      machineLinkLines(found, new Map([['01-a/01-page.md', 'A “Page”\u0007']])),
      [
        `Left out the target of a link on the page "A “Page”": /Users/someone/a.md. ${reason}`,
        // A page nobody gave a title for goes by its file.
        `Left out the target of a link on the page "course/01-a/02-other.md": file:///a[2J. ${reason}`,
      ],
    );
    assert.deepEqual(machineLinkLines([], new Map()), []);
  });
});
