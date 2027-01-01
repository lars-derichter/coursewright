const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { pathOf } = require('../../lib/paths/address');
const { inlineAddresses } = require('../../lib/convert/link-target');
const {
  buildRenameMap,
  linkTargets,
  tocTargets,
  relinkFileRef,
  relinkHref,
  relinkMarkdown,
  relinkToc,
} = require('../../lib/convert/relink');
const {
  FOLLOWED,
  MEDIA,
  PICTURED,
  SENT,
} = require('../../lib/convert/html-addresses');

describe('buildRenameMap', () => {
  it('maps a renamed path and leaves the rest as they were', () => {
    const { lookup, reverse } = buildRenameMap([
      [{ from: '01-intro/02-setup.md', to: '01-intro/02-install.md' }],
    ]);
    assert.equal(lookup('01-intro/02-setup.md'), '01-intro/02-install.md');
    assert.equal(reverse('01-intro/02-install.md'), '01-intro/02-setup.md');
    assert.equal(lookup('01-intro/01-welcome.md'), '01-intro/01-welcome.md');
  });

  it('expands a folder rename to everything under it, on a / boundary', () => {
    const { lookup } = buildRenameMap([
      [{ from: '02-basics', to: '03-basics' }],
    ]);
    assert.equal(lookup('02-basics/01-a.md'), '03-basics/01-a.md');
    assert.equal(lookup('02-basics/_files/x.png'), '03-basics/_files/x.png');
    assert.equal(lookup('02-basics'), '03-basics');
    assert.equal(lookup('02-basics-extra/01-a.md'), '02-basics-extra/01-a.md');
  });

  it('applies the renames in one batch simultaneously: a swap stays a swap', () => {
    const { lookup, reverse } = buildRenameMap([
      [
        { from: '01-m/01-a.md', to: '01-m/02-a.md' },
        { from: '01-m/02-a.md', to: '01-m/01-a.md' },
      ],
    ]);
    assert.equal(lookup('01-m/01-a.md'), '01-m/02-a.md');
    assert.equal(lookup('01-m/02-a.md'), '01-m/01-a.md');
    assert.equal(reverse('01-m/02-a.md'), '01-m/01-a.md');
  });

  it('does not carry a shifted sibling twice when a renumber chains slots', () => {
    // renumberUp lists highest first, but the order must not matter.
    const { lookup } = buildRenameMap([
      [
        { from: '01-m/02-x.md', to: '01-m/03-x.md' },
        { from: '01-m/03-x.md', to: '01-m/04-x.md' },
      ],
    ]);
    assert.equal(lookup('01-m/02-x.md'), '01-m/03-x.md');
    assert.equal(lookup('01-m/03-x.md'), '01-m/04-x.md');
  });

  it('composes movetomodule-item’s three batches in order', () => {
    // Destination 02-dest gets room at 02, 01-src/03-move.md lands there, and
    // the source closes the gap behind it.
    const batches = [
      [
        { from: '02-dest/03-c.md', to: '02-dest/04-c.md' },
        { from: '02-dest/02-b.md', to: '02-dest/03-b.md' },
      ],
      [{ from: '01-src/03-move.md', to: '02-dest/02-move.md' }],
      [
        { from: '01-src/04-d.md', to: '01-src/03-d.md' },
        { from: '01-src/05-e', to: '01-src/04-e' },
      ],
    ];
    const { lookup, reverse } = buildRenameMap(batches);
    assert.equal(lookup('02-dest/02-b.md'), '02-dest/03-b.md');
    assert.equal(lookup('02-dest/03-c.md'), '02-dest/04-c.md');
    assert.equal(lookup('01-src/03-move.md'), '02-dest/02-move.md');
    assert.equal(lookup('01-src/04-d.md'), '01-src/03-d.md');
    assert.equal(lookup('01-src/05-e/01-x.md'), '01-src/04-e/01-x.md');
    assert.equal(reverse('02-dest/02-move.md'), '01-src/03-move.md');
    assert.equal(reverse('01-src/03-d.md'), '01-src/04-d.md');
    assert.equal(reverse('01-src/04-e/01-x.md'), '01-src/05-e/01-x.md');
  });

  it('maps a path renamed in one batch and again in a later one to its final name', () => {
    // A same-module move: the entry is shifted by the first batch, moved by the
    // second, and its new folder renumbered by the third.
    const { lookup, reverse } = buildRenameMap([
      [{ from: '01-m/02-a.md', to: '01-m/03-a.md' }],
      [{ from: '01-m/03-a.md', to: '01-m/05-sub/01-a.md' }],
      [{ from: '01-m/05-sub', to: '01-m/04-sub' }],
    ]);
    assert.equal(lookup('01-m/02-a.md'), '01-m/04-sub/01-a.md');
    assert.equal(reverse('01-m/04-sub/01-a.md'), '01-m/02-a.md');
  });

  it('is empty for no batches, or for batches that rename nothing', () => {
    assert.equal(buildRenameMap([]).isEmpty, true);
    assert.equal(
      buildRenameMap([[{ from: 'a.md', to: 'a.md' }]]).isEmpty,
      true,
    );
    assert.equal(
      buildRenameMap([[{ from: 'a.md', to: 'b.md' }]]).isEmpty,
      false,
    );
  });
});

describe('relinkHref', () => {
  const { lookup } = buildRenameMap([
    [{ from: '01-a/02-old.md', to: '01-a/02-new.md' }],
  ]);

  it('leaves external, mailto, fragment-only and site-absolute links alone', () => {
    for (const href of [
      'https://example.com/01-a/02-old.md',
      '//cdn.example.com/x.md',
      'mailto:someone@example.com',
      '#02-old',
      '/01-a/02-old.md',
    ]) {
      assert.equal(relinkHref(href, '01-a', '02-b', lookup), null, href);
    }
  });

  it('keeps a leading ./ and a query', () => {
    assert.equal(
      relinkHref('./02-old.md?x=1#top', '01-a', '01-a', lookup),
      './02-new.md?x=1#top',
    );
  });

  it('decodes for resolution and re-encodes when the original was encoded', () => {
    const map = buildRenameMap([
      [{ from: '01-a/my notes.md', to: '01-a/our notes.md' }],
    ]);
    assert.equal(
      relinkHref('my%20notes.md', '01-a', '01-a', map.lookup),
      'our%20notes.md',
    );
  });

  it('leaves an href that will not decode alone', () => {
    assert.equal(relinkHref('100%.md', '01-a', '02-b', lookup), null);
  });
});

describe('relinkMarkdown', () => {
  it('follows a rename within the same directory', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/02-old.md', to: '01-a/02-new.md' }],
    ]);
    const md = 'See [the old page](02-old.md) and [this](./02-old.md).\n';
    const result = relinkMarkdown(md, '01-a/01-x.md', '01-a/01-x.md', lookup);
    assert.equal(
      result.text,
      'See [the old page](02-new.md) and [this](./02-new.md).\n',
    );
    assert.equal(result.changed, 2);
  });

  it('follows a module rename seen from another module', () => {
    const { lookup } = buildRenameMap([[{ from: '02-b', to: '03-b' }]]);
    const md = '[Next](../02-b/01-start.md) and ![pic](../02-b/_files/p.png)';
    const result = relinkMarkdown(md, '01-a/01-x.md', '01-a/01-x.md', lookup);
    assert.equal(
      result.text,
      '[Next](../03-b/01-start.md) and ![pic](../03-b/_files/p.png)',
    );
  });

  it('leaves links inside a renamed module between its own pages as written', () => {
    const { lookup } = buildRenameMap([[{ from: '02-b', to: '03-b' }]]);
    const md = '[Sibling](./02-y.md) and [up](../01-a/01-x.md)';
    const result = relinkMarkdown(md, '02-b/01-x.md', '03-b/01-x.md', lookup);
    assert.equal(result.changed, 0);
    assert.equal(result.text, md);
  });

  it('follows a nested subsection rename', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/02-sub', to: '01-a/03-sub' }],
    ]);
    const result = relinkMarkdown(
      '[Deep](02-sub/01-page.md)',
      '01-a/01-x.md',
      '01-a/01-x.md',
      lookup,
    );
    assert.equal(result.text, '[Deep](03-sub/01-page.md)');
  });

  it('fixes the moved file’s own outgoing .md and _files/ links', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/03-move.md', to: '02-b/01-move.md' }],
    ]);
    const md = [
      '[Sibling](02-sib.md)',
      '![Image](_files/diagram.png)',
      '[Shared](../_files/syllabus.pdf)',
      '[Self](03-move.md#top)',
      '[External](https://example.com)',
    ].join('\n');
    const result = relinkMarkdown(
      md,
      '01-a/03-move.md',
      '02-b/01-move.md',
      lookup,
    );
    assert.equal(
      result.text,
      [
        '[Sibling](../01-a/02-sib.md)',
        '![Image](../01-a/_files/diagram.png)',
        '[Shared](../_files/syllabus.pdf)',
        '[Self](01-move.md#top)',
        '[External](https://example.com)',
      ].join('\n'),
    );
    assert.equal(result.changed, 3);
  });

  it('keeps fragments, titles and angle brackets', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/02-old.md', to: '01-a/02-new.md' }],
    ]);
    const md = [
      '[A](02-old.md#section-two)',
      '[B](02-old.md "The title")',
      "[C](<02-old.md> 't')",
    ].join('\n');
    const result = relinkMarkdown(md, '01-a/01-x.md', '01-a/01-x.md', lookup);
    assert.equal(
      result.text,
      [
        '[A](02-new.md#section-two)',
        '[B](02-new.md "The title")',
        "[C](<02-new.md> 't')",
      ].join('\n'),
    );
  });

  it('follows .html targets and reference-style definitions', () => {
    const { lookup } = buildRenameMap([[{ from: '02-b', to: '03-b' }]]);
    const md = [
      '[Demo](../02-b/_files/demo.html)',
      '',
      '[ref]: ../02-b/01-start.md#intro',
      '[^1]: ../02-b/01-start.md is a footnote, not a definition',
    ].join('\n');
    const result = relinkMarkdown(md, '01-a/01-x.md', '01-a/01-x.md', lookup);
    assert.equal(
      result.text,
      [
        '[Demo](../03-b/_files/demo.html)',
        '',
        '[ref]: ../03-b/01-start.md#intro',
        '[^1]: ../02-b/01-start.md is a footnote, not a definition',
      ].join('\n'),
    );
  });

  it('relinks both halves of a linked image', () => {
    const { lookup } = buildRenameMap([[{ from: '02-b', to: '03-b' }]]);
    const result = relinkMarkdown(
      '[![Cover](../02-b/_files/c.png)](../02-b/01-start.md)',
      '01-a/01-x.md',
      '01-a/01-x.md',
      lookup,
    );
    assert.equal(
      result.text,
      '[![Cover](../03-b/_files/c.png)](../03-b/01-start.md)',
    );
    assert.equal(result.changed, 2);
  });

  /** What a rename of 02-old.md to 02-new.md makes of a page beside it. */
  const renamed = (md, to = '02-new.md') => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/02-old.md', to: `01-a/${to}` }],
    ]);
    return relinkMarkdown(md, '01-a/01-x.md', '01-a/01-x.md', lookup).text;
  };

  it('follows every form of a link that `validate` reads as one', () => {
    for (const [before, after] of [
      ['[a [b [c]] d](02-old.md)', '[a [b [c]] d](02-new.md)'],
      ['[a \\] b](02-old.md)', '[a \\] b](02-new.md)'],
      ['[a \\[ b](02-old.md)', '[a \\[ b](02-new.md)'],
      ['[see `x](y)` here](02-old.md)', '[see `x](y)` here](02-new.md)'],
      ['[a](02-old.md (T))', '[a](02-new.md (T))'],
      ['[a](\n  02-old.md\n  "T")', '[a](\n  02-new.md\n  "T")'],
      ['[a](02-old.md "say \\"T\\"")', '[a](02-new.md "say \\"T\\"")'],
      ['[a](02\\-old.md)', '[a](02-new.md)'],
      // Of the address no more goes than the path.
      ['[a](02-old.md?b&amp;c#d\\_e)', '[a](02-new.md?b&amp;c#d\\_e)'],
      ['[a](<02-old.md?b&amp;c> "T")', '[a](<02-new.md?b&amp;c> "T")'],
      // The text of a link in a link is text, and so is what it stands in.
      ['[a [b](02-old.md) c](02-old.md)', '[a [b](02-new.md) c](02-old.md)'],
    ]) {
      assert.equal(renamed(before), after);
    }
  });

  it('writes a name with a parenthesis so that it is read as one address', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/week(1).md', to: '01-a/week(2).md' }],
      [{ from: '01-a/_files/b.pdf', to: '01-a/_files/b (1.pdf' }],
      [{ from: '01-a/_files/c.pdf', to: '01-a/_files/c).pdf' }],
      [{ from: '01-a/_files/d.pdf', to: '01-a/_files/d&amp;.pdf' }],
    ]);
    for (const [before, after] of [
      ['[a](week(1).md) b', '[a](week(2).md) b'],
      ['[a](week\\(1\\).md) b', '[a](week(2).md) b'],
      ['[a](week&#40;1&#41;.md#c) b', '[a](week(2).md#c) b'],
      ['[a](<week(1).md>) b', '[a](<week(2).md>) b'],
      ['![a](_files/b.pdf) b', '![a](<_files/b (1.pdf>) b'],
      ['[a](_files/c.pdf) b', '[a](<_files/c).pdf>) b'],
      ['[a](_files/d.pdf) b', '[a](_files/d\\&amp;.pdf) b'],
    ]) {
      const { text } = relinkMarkdown(before, '01-a/x.md', '01-a/x.md', lookup);
      assert.equal(text, after);
    }
  });

  it('reads and writes the address of a definition as that of a link', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/week(1).md', to: '01-a/week 2.md' }],
      [{ from: '01-a/a&b.md', to: '01-a/c.md' }],
      [{ from: '01-a/_files/b.pdf', to: '01-a/_files/b (1.pdf' }],
      [{ from: '01-a/_files/c.pdf', to: '01-a/_files/c).pdf' }],
      [{ from: '01-a/_files/d.pdf', to: '01-a/_files/d&amp;.pdf' }],
      [{ from: '01-a/_files/e f.pdf', to: '01-a/_files/e (f.pdf' }],
    ]);
    for (const [before, after] of [
      // An escape and an entity in the old name are read.
      ['[r]: week\\(1\\).md "T"', '[r]: <week 2.md> "T"'],
      ['[r]: <week\\(1\\).md#c>', '[r]: <week 2.md#c>'],
      ['[r]: a&amp;b.md?d&amp;e', '[r]: c.md?d&amp;e'],
      // And the new one is written so that it is read as one address.
      ['[r]: _files/b.pdf', '[r]: <_files/b (1.pdf>'],
      ['[r]: _files/c.pdf (T)', '[r]: <_files/c).pdf> (T)'],
      ['[r]: _files/d.pdf', '[r]: _files/d\\&amp;.pdf'],
      ['[r]: _files/e%20f.pdf', '[r]: <_files/e%20(f.pdf>'],
    ]) {
      const page = `[a][r]\n\n${before}\n`;
      const { text } = relinkMarkdown(page, '01-a/x.md', '01-a/x.md', lookup);
      assert.equal(text, `[a][r]\n\n${after}\n`);
    }
  });

  it('leaves the address of a definition as typed when it stays the same', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/02-old.md', to: '01-a/02-new.md' }],
    ]);
    for (const address of [
      'a&amp;b.md',
      '<a&amp;b.md#c&amp;d>',
      'a&#38;b.md "T"',
      'a\\&amp;b.md',
      '_files/a&amp;b.png',
      'caf&eacute;.md',
      '_files/a&copy;&#0;b.png',
    ]) {
      const page = `[a][r] ![a][r] [o](02-old.md)\n\n[r]: ${address}\n`;
      const { text } = relinkMarkdown(page, '01-a/x.md', '01-a/x.md', lookup);
      assert.equal(text, page.replace('02-old', '02-new'));
    }
  });

  it('keeps a query as typed where the new name takes angle brackets', () => {
    assert.equal(
      renamed('[a](02-old.md?b&amp;c#d\\_e)', '02 new.md'),
      '[a](<02 new.md?b&amp;c#d\\_e>)',
    );
    // But for one that would end the brackets, which is written out.
    assert.equal(
      renamed('[a](02-old.md#b>c)', '02 new.md'),
      '[a](<02 new.md#b\\>c>)',
    );
    // And a parenthesis of the old name that the fragment closed.
    assert.equal(renamed('[a](02-old.md#(b))'), '[a](02-new.md#(b))');
    const { lookup } = buildRenameMap([
      [{ from: '01-a/w(1.md', to: '01-a/w.md' }],
    ]);
    assert.equal(
      relinkMarkdown('[a](w(1.md#b))', '01-a/x.md', '01-a/x.md', lookup).text,
      '[a](<w.md#b)>)',
    );
  });

  it('leaves what is no link to the website as it is typed', () => {
    const { lookup } = buildRenameMap([]);
    for (const text of [
      '[a](see the note)',
      '[a](02-old.md and more)',
      '\\[a](02-old.md)',
      '[a\\](02-old.md)',
      '[a] (02-old.md)',
    ]) {
      assert.equal(renamed(text), text);
      // Nor when the page goes to another folder, which respells every link.
      const moved = relinkMarkdown(text, '01-a/x.md', '02-b/x.md', lookup);
      assert.equal(moved.text, text);
    }
  });

  it('follows a link whose text Prettier wrapped onto two lines', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/02-old.md', to: '01-a/02-new.md' }],
    ]);
    const result = relinkMarkdown(
      'Read [the long\nlink text](02-old.md).',
      '01-a/01-x.md',
      '01-a/01-x.md',
      lookup,
    );
    assert.equal(result.text, 'Read [the long\nlink text](02-new.md).');
  });

  it('leaves links in fenced and inline code alone', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/02-old.md', to: '01-a/02-new.md' }],
    ]);
    const md = [
      '```markdown',
      '[Example](02-old.md)',
      '```',
      '',
      'Write `[x](02-old.md)` like this: [real](02-old.md).',
    ].join('\n');
    const result = relinkMarkdown(md, '01-a/01-x.md', '01-a/01-x.md', lookup);
    assert.equal(
      result.text,
      [
        '```markdown',
        '[Example](02-old.md)',
        '```',
        '',
        'Write `[x](02-old.md)` like this: [real](02-new.md).',
      ].join('\n'),
    );
    assert.equal(result.changed, 1);
  });

  it('leaves an already-dead link alone when neither end moved', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/02-old.md', to: '01-a/02-new.md' }],
    ]);
    const md = '[Gone](./99-never-existed.md) and [also](../nowhere/x.md)';
    const result = relinkMarkdown(md, '01-a/01-x.md', '01-a/01-x.md', lookup);
    assert.equal(result.changed, 0);
    assert.equal(result.text, md);
  });
});

describe('a comment in a rename', () => {
  const PAGE = '01-a/01-x.md';
  const { lookup } = buildRenameMap([
    [{ from: '01-a/02-b.md', to: '01-a/03-b.md' }],
  ]);

  it('has its links in markdown follow, for when it is put back', () => {
    const body = (name) =>
      `<!-- [a](${name}#c) -->\n\nA <!-- ![b](${name}) --> b.\n\n<!--\n[r]: ${name}\n-->`;
    assert.deepEqual(relinkMarkdown(body('02-b.md'), PAGE, PAGE, lookup), {
      text: body('03-b.md'),
      changed: 3,
    });
  });

  it('keeps what else is in it as it is typed', () => {
    const body =
      '<!-- <a href="02-b.md">b</a> 02-b.md, b(02-b.md), [b](see 02-b.md), `[b](02-b.md)` -->';
    assert.equal(relinkMarkdown(body, PAGE, PAGE, lookup).text, body);
  });

  // By markdown's grammar `a[i](j)` is a link, in a comment as outside one, and
  // `validate` reports it as a file that is not there. Between backticks it is
  // code to both.
  it('respells code that reads as a link when its page moves', () => {
    const body = (j, k) => `<!-- x = a[i](${j}); \`b[i](${k})\` -->`;
    const moved = relinkMarkdown(body('j', 'k'), PAGE, '02-b/01-x.md', lookup);
    assert.deepEqual(moved, { text: body('../01-a/j', 'k'), changed: 1 });
    const stays = relinkMarkdown(body('j', 'k'), PAGE, PAGE, lookup);
    assert.deepEqual(stays, { text: body('j', 'k'), changed: 0 });
  });
});

// The same on every system: no path of the disk is in it.
describe('a backslash in a rename', () => {
  const PAGE = '01-a/01-x.md';
  const follow = (body, from, to) =>
    relinkMarkdown(body, PAGE, PAGE, buildRenameMap([[{ from, to }]]).lookup)
      .text;

  for (const [from, to] of [
    ['02-a\\b.md', '03-a\\b.md'],
    ['02-b.md', '02-a\\-(b.md'],
    ['02-a\\[b', '03-a\\[b\\'],
  ]) {
    it(`is a letter of a name, from ${from} to ${to}`, () => {
      const typed = from.replace(/\\/g, '\\\\');
      const escaped = from.replace(/\\/g, '%5C');
      const body = `[a](${typed}) [b](<${typed}#c>) [d](${escaped})`;
      const text = follow(body, `01-a/${from}`, `01-a/${to}`);
      const read = [...inlineAddresses(text, text)].map((a) => pathOf(a.dest));
      assert.deepEqual(read, [to, to, to], text);
    });
  }

  it('is no slash in an address, so a dead link stays the one it is', () => {
    const body = '[a](..\\02-b\\01-c.md) <a href="..\\02-b\\01-c.md">c</a>';
    assert.equal(follow(body, '02-b', '03-b'), body);
    assert.deepEqual(linkTargets('[a](_files\\a.png)', null, PAGE), [
      '01-a/_files\\a.png',
    ]);
  });

  for (const [typed, renamed, moved] of [
    ['_files\\a.pdf', '_files\\b.pdf', '..\\01-a\\_files\\a.pdf'],
    ['.\\_files\\a.pdf', '.\\_files\\b.pdf', '..\\01-a\\_files\\a.pdf'],
    ['..\\01-a/_files\\a.pdf', '_files/b.pdf', '../01-a/_files/a.pdf'],
  ]) {
    it(`parts folders in file_ref: ${typed}, and stays as typed`, () => {
      const follow = (from, to, page) =>
        relinkFileRef(
          { file_ref: typed },
          PAGE,
          page,
          buildRenameMap([[{ from, to }]]).lookup,
        );
      const file = '01-a/_files/a.pdf';
      assert.equal(follow(file, '01-a/_files/b.pdf', PAGE), renamed);
      assert.equal(follow(PAGE, '02-b/01-x.md', '02-b/01-x.md'), moved);
      assert.equal(follow('02-c', '03-c', PAGE), null);
    });
  }
});

describe('relinkFileRef', () => {
  it('follows a renamed binary', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/_files/old.pdf', to: '01-a/_files/new.pdf' }],
    ]);
    assert.equal(
      relinkFileRef(
        { canvas_type: 'file', file_ref: '_files/old.pdf' },
        '01-a/02-wrapper.md',
        '01-a/02-wrapper.md',
        lookup,
      ),
      '_files/new.pdf',
    );
  });

  it('follows a moved wrapper back to the binary it left behind', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/02-wrapper.md', to: '02-b/01-wrapper.md' }],
    ]);
    assert.equal(
      relinkFileRef(
        { file_ref: '_files/syllabus.pdf' },
        '01-a/02-wrapper.md',
        '02-b/01-wrapper.md',
        lookup,
      ),
      '../01-a/_files/syllabus.pdf',
    );
  });

  it('returns null when nothing changes or there is no string file_ref', () => {
    const { lookup } = buildRenameMap([[{ from: '02-b', to: '03-b' }]]);
    assert.equal(
      relinkFileRef(
        { file_ref: '_files/x.pdf' },
        '01-a/x.md',
        '01-a/x.md',
        lookup,
      ),
      null,
    );
    assert.equal(
      relinkFileRef({ file_ref: 2024 }, 'a.md', 'b/a.md', lookup),
      null,
    );
    assert.equal(relinkFileRef({}, 'a.md', 'b/a.md', lookup), null);
  });
});

describe('relinkToc', () => {
  it('maps item paths and keeps frontmatter, headings and comments byte for byte', () => {
    const { lookup } = buildRenameMap([
      [{ from: '01-a/02-old.md', to: '01-a/02-new.md' }],
      [{ from: '02-b', to: '03-b' }],
    ]);
    const toc = [
      '---',
      'title: "Pack"',
      'tags:',
      '- 01-a/02-old.md',
      '---',
      '',
      '# Delete the item lines you do not want',
      '',
      '## Intro',
      '',
      '- 01-a/01-welcome.md  # Welcome',
      '- 01-a/02-old.md  # Old page',
      '  -   02-b/01-start.md # indented',
      '',
    ].join('\n');
    const result = relinkToc(toc, lookup);
    assert.equal(
      result.text,
      [
        '---',
        'title: "Pack"',
        'tags:',
        '- 01-a/02-old.md',
        '---',
        '',
        '# Delete the item lines you do not want',
        '',
        '## Intro',
        '',
        '- 01-a/01-welcome.md  # Welcome',
        '- 01-a/02-new.md  # Old page',
        '  -   03-b/01-start.md # indented',
        '',
      ].join('\n'),
    );
    assert.equal(result.changed, 2);
  });

  it('returns the same string when nothing in it moved', () => {
    const { lookup } = buildRenameMap([[{ from: '09-z', to: '10-z' }]]);
    const toc = '- 01-a/01-welcome.md  # Welcome\n';
    assert.deepEqual(relinkToc(toc, lookup), { text: toc, changed: 0 });
  });
});

describe('linkTargets and tocTargets', () => {
  it('resolves every link a rename would follow, and nothing else', () => {
    const body = [
      'See [a](02-a.md#top), ![img](_files/x.png) and [up](../02-b/01-c.md).',
      '',
      '[ref]: ./03-d.md',
      '',
      '[web](https://example.com), [here](#heading), [root](/abs.md).',
      '',
      '`[code](04-e.md)`',
      '',
      '```',
      '[fenced](05-f.md)',
      '```',
    ].join('\n');
    assert.deepEqual(
      linkTargets(body, { file_ref: '_files/y.zip' }, '01-a/01-x.md'),
      [
        '01-a/02-a.md',
        '01-a/_files/x.png',
        '02-b/01-c.md',
        '01-a/03-d.md',
        '01-a/_files/y.zip',
      ],
    );
  });

  it('reads no file_ref without frontmatter', () => {
    assert.deepEqual(linkTargets('[a](b.md)', null, '01-a/01-x.md'), [
      '01-a/b.md',
    ]);
  });

  it('names each TOC item path, the frontmatter skipped', () => {
    const toc = '---\ntags:\n  - 09-no.md\n---\n\n- 01-a/01-x.md  # X\n';
    assert.deepEqual(tocTargets(toc), ['01-a/01-x.md']);
  });
});

describe('what a rename follows in a player', () => {
  const PAGE = '01-a/01-x.md';
  const TAGS =
    '<video controls src="_files/clip.mp4#t=1" poster="./_files/still.png">\n' +
    '<source src="_files/clip.webm" srcset="_files/a.png 1x, _files/b.png 2x" type="video/webm">\n' +
    '<track kind="captions" srclang="en" src="_files/en.vtt">\n</video>\n' +
    "<audio src='_files/my%20talk.mp3'></audio>";

  it('is each address the website takes a file along for, once', () => {
    const seen = FOLLOWED.flatMap((table) =>
      Object.entries(table).map(([element, own]) => `${element} ${own}`),
    );
    assert.equal(new Set(seen).size, seen.length, seen.join(', '));
    for (const table of [SENT, PICTURED, MEDIA]) {
      for (const [element, own] of Object.entries(table)) {
        assert.ok(seen.includes(`${element} ${own}`), `${element} ${own}`);
      }
    }
  });

  it('respells each from the folder the page moved to, and no other byte', () => {
    const moved = relinkMarkdown(TAGS, PAGE, '02-b/part/01-x.md', (p) => p);
    // The quotes of an address that changes are double ones, as for an image.
    assert.equal(
      moved.text,
      '<video controls src="../../01-a/_files/clip.mp4#t=1" poster="../../01-a/_files/still.png">\n' +
        '<source src="../../01-a/_files/clip.webm" srcset="../../01-a/_files/a.png 1x, ../../01-a/_files/b.png 2x" type="video/webm">\n' +
        '<track kind="captions" srclang="en" src="../../01-a/_files/en.vtt">\n</video>\n' +
        '<audio src="../../01-a/_files/my%20talk.mp3"></audio>',
    );
    assert.equal(moved.changed, 7);
  });

  it('follows the file of each to its new name', () => {
    const lookup = (p) => p.replace('01-a/_files/', '01-a/_files/media/');
    const { text, changed } = relinkMarkdown(TAGS, PAGE, PAGE, lookup);
    assert.equal(changed, 7);
    assert.ok(text.includes('src="_files/media/clip.mp4#t=1"'), text);
    assert.ok(text.includes('poster="./_files/media/still.png"'), text);
    assert.ok(text.includes('src="_files/media/my%20talk.mp3"'), text);
    assert.ok(
      text.includes('srcset="_files/media/a.png 1x, _files/media/b.png 2x"'),
      text,
    );
  });

  it('lists them among the links of the page, and none in code or a frame', () => {
    const body = `${TAGS}\n\n\`<video src="gone.mp4">\`\n\n<iframe src="_files/demo.html"></iframe>`;
    assert.deepEqual(linkTargets(body, null, PAGE), [
      '01-a/_files/a.png',
      '01-a/_files/b.png',
      '01-a/_files/still.png',
      '01-a/_files/clip.mp4',
      '01-a/_files/clip.webm',
      '01-a/_files/en.vtt',
      '01-a/_files/my talk.mp3',
    ]);
  });
});
