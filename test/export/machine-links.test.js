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
      '/plan.pdf',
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
      '~/notes.md',
    ]) {
      assert.equal(isMachinePath(address), false, address);
    }
  });

  it('knows the root of the website for none, which is its home page', () => {
    for (const address of ['/', ' / ', '/#top', '/?page=2', '%2F']) {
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
];
/** The same as a tag. A PDF and a Word document show the text of `<a>` alone. */
const TAGS = [
  '<a class="b" href="/Users/someone/notes.md">notes</a>',
  "<a\n  HREF = 'file:///Users/someone/a.pdf'>notes</a>",
  '<a id="n" name="n" title="T" href="C:\\Users\\someone\\a.pdf">notes</a>',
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
      const inTag = format === 'markdown' ? 'notes' : '<a>notes</a>';
      const tags = TAGS.map((tag) => [tag, inTag]);
      for (const [link, text] of [...LINKS, ...tags]) {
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

  it('takes no end off another link in the markdown, nor an anchor out', () => {
    const machineLinks = [];
    const out = preprocessPlainItem(
      '<a href="/Users/someone/a"><b>one</b></a>, <a href="https://example.org">two</a>, ' +
        '<a id="here"></a>[three](#here) and `<a href="/Users/someone/a">four</a>`',
      item,
      { machineLinks },
    );
    assert.equal(
      out,
      '<b>one</b>, <a href="https://example.org">two</a>, ' +
        '<a id="here"></a>three and `<a href="/Users/someone/a">four</a>`',
    );
    assert.equal(machineLinks.length, 1);
  });

  it('leaves no closing tag behind of a link with a link in it', () => {
    const local = '<a href="/Users/someone/a">';
    const web = '<a href="https://example.org">';
    for (const [text, left] of [
      [`${local}${web}two</a></a>`, `${web}two</a>`],
      [`${local}one ${local}two</a> three</a>`, 'one two three'],
      [`${local}${local}${web}two</a></a></a>`, `${web}two</a>`],
      [`${web}one ${local}two</a> three</a>`, `${web}one two three</a>`],
      [`${local}one <a>two</a></a>`, 'one <a>two</a>'],
      // One of the author's own, which closed nothing before.
      [`${local}one</a> two</a>`, 'one two</a>'],
    ]) {
      assert.equal(preprocessPlainItem(text, item, {}), left);
    }
  });

  it('leaves the address of a player out of the markdown, which keeps its tag', () => {
    const machineLinks = [];
    const out = preprocessPlainItem(
      '<video src="/Users/someone/a.mp4" controls></video>\n\n' +
        "<audio controls><source src='file:///Users/someone/a.mp3'></audio>\n\n" +
        '<iframe src="https://example.org/Users/someone"></iframe>',
      item,
      { machineLinks },
    );
    assert.equal(
      out,
      '<video></video>\n\n<audio controls><source></audio>\n\n' +
        '<iframe src="https://example.org/Users/someone"></iframe>',
    );
    assert.deepEqual(machineLinkLines(machineLinks, new Map()), [
      'Left out the address of a player on the page "course/01-mod/01-page.md": ' +
        '/Users/someone/a.mp4. An address from the root of the website, or of a disk, leads nowhere from a document.',
      'Left out the address of a player on the page "course/01-mod/01-page.md": ' +
        'file:///Users/someone/a.mp3. A path on a computer leads nowhere from a document.',
    ]);
  });

  it('takes every other attribute with such a path out of its tag in the markdown', () => {
    const machineLinks = [];
    const out = preprocessPlainItem(
      [
        '<video controls poster="/Users/someone/a.png" src="https://example.org/a.mp4"></video>',
        '<a href="https://example.org/" ping="https://example.org/p file:///Users/someone/p">web</a>',
        '<embed src=\'/Users/someone/a.pdf\' type="application/pdf">',
        '<object data="C:\\Users\\someone\\a.pdf"></object>',
        '<table background=/Users/someone/b.png><tr><td>cell</td></tr></table>',
        '<div style="color: red; background: url(&quot;/Users/someone/c.png&quot;)">text</div>',
        '<picture><source srcset="/Users/someone/d.png 2x, _files/d.png"></picture>',
        '<blockquote cite="file:///Users/someone/e.html">words</blockquote>',
      ].join('\n\n'),
      item,
      { machineLinks },
    );
    assert.equal(
      out,
      [
        '<video controls src="https://example.org/a.mp4"></video>',
        '<a href="https://example.org/">web</a>',
        '<embed type="application/pdf">',
        '<object></object>',
        '<table><tr><td>cell</td></tr></table>',
        '<div>text</div>',
        '<picture><source></picture>',
        '<blockquote>words</blockquote>',
      ].join('\n\n'),
    );
    const FROM_ROOT =
      'An address from the root of the website, or of a disk, leads nowhere from a document.';
    const ON_COMPUTER = 'A path on a computer leads nowhere from a document.';
    const line = (attribute, address, reason) =>
      `Left out the attribute ${attribute} on the page "course/01-mod/01-page.md": ${address}. ${reason}`;
    assert.deepEqual(machineLinkLines(machineLinks, new Map()), [
      line('`poster` of `<video>`', '/Users/someone/a.png', FROM_ROOT),
      line('`ping` of `<a>`', 'file:///Users/someone/p', ON_COMPUTER),
      line('`src` of `<embed>`', '/Users/someone/a.pdf', FROM_ROOT),
      line('`data` of `<object>`', 'C:\\Users\\someone\\a.pdf', ON_COMPUTER),
      line('`background` of `<table>`', '/Users/someone/b.png', FROM_ROOT),
      line('`style` of `<div>`', '/Users/someone/c.png', FROM_ROOT),
      line('`srcset` of `<source>`', '/Users/someone/d.png', FROM_ROOT),
      line(
        '`cite` of `<blockquote>`',
        'file:///Users/someone/e.html',
        ON_COMPUTER,
      ),
    ]);
  });

  it('leaves such an attribute alone in code, with another address and as text', () => {
    const every = (md) => {
      const found = [];
      const out = unlinkMachinePaths(md, 'a.md', found, undefined, {
        everyTag: true,
      });
      return [out, found.length];
    };
    for (const md of [
      '`<video poster="/Users/someone/a.png">`',
      '    <embed src="/Users/someone/a.pdf">',
      '<!-- <embed src="/Users/someone/a.pdf"> -->',
      '\\<embed src="/Users/someone/a.pdf">',
      '<video poster="_files/a.png" src="https://example.org/Users/a.mp4"></video>',
      '<div style="background: url(_files/c.png)" title="/Users/someone">text</div>',
      '<img alt="C:\\Users\\someone" src="_files/a.png" srcset="_files/a.png 2x">',
      '<a ping="/">home</a>',
    ]) {
      assert.deepEqual(every(md), [md, 0], md);
    }
    // A format that keeps no tag is not asked, and loses nothing by it.
    const kept = '<video poster="/Users/someone/a.png"></video>';
    assert.equal(unlinkMachinePaths(kept, 'a.md'), kept);
  });

  it('leaves a link to the home page of the website alone, in each form', () => {
    // What becomes of it is the rule for a page only the website has.
    for (const md of [
      'To [the start](/) and [the top](/#top).',
      'To <a href="/">the start</a>.',
      'To [the start][home].\n\n[home]: /',
      '<video src="/"></video>',
    ]) {
      const found = [];
      assert.equal(
        unlinkMachinePaths(md, 'a.md', found, { a: 'href', video: 'src' }),
        md,
      );
      assert.deepEqual(found, []);
    }
  });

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
  const ON_COMPUTER =
    'A path on a computer leads nowhere from a document, so the link is plain text.';
  const FROM_ROOT =
    'An address from the root of the website, or of a disk, leads nowhere from a document, so the link is plain text.';

  it('says one line for each address on each page', () => {
    const found = [
      { page: '01-a/01-page.md', address: '/Users/someone/a.md' },
      { page: '01-a/01-page.md', address: '/Users/someone/a.md' },
      { page: '01-a/02-other.md', address: 'file:///a\u001b[2J\u009b' },
    ];
    assert.deepEqual(
      machineLinkLines(found, new Map([['01-a/01-page.md', 'A “Page”\u0007']])),
      [
        `Left out the target of a link on the page "A “Page”": /Users/someone/a.md. ${FROM_ROOT}`,
        // A page nobody gave a title for goes by its file.
        `Left out the target of a link on the page "course/01-a/02-other.md": file:///a[2J. ${ON_COMPUTER}`,
      ],
    );
    assert.deepEqual(machineLinkLines([], new Map()), []);
  });

  it('calls only what a disk alone has a path on a computer', () => {
    const reasonOf = (address) =>
      machineLinkLines([{ page: 'a.md', address }], new Map())[0]
        .split(`${address}. `)
        .pop();
    for (const address of [
      'file:///Users/someone/notes.md',
      'FILE:notes.md',
      'C:\\Users\\someone\\notes.md',
      'c:/Users/someone/notes.md',
      'C:notes.md',
      '\\\\server\\share\\notes.md',
    ]) {
      assert.equal(reasonOf(address), ON_COMPUTER, address);
    }
    // One slash starts a path from the root of a disk and an address from the
    // root of the website alike, a file in `static/` or a route.
    for (const address of [
      '/Users/someone/notes.md',
      '/plan.pdf',
      '/01-intro/02-setup',
    ]) {
      assert.equal(reasonOf(address), FROM_ROOT, address);
    }
  });
});
