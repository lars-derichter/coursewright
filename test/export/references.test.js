const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  inlineReferences,
  replaceInlineLinks,
} = require('../../lib/export/references');
const { growth } = require('../helpers/growth');

describe('inlineReferences', () => {
  it('leaves a page without a definition as it is', () => {
    const md =
      'A [^1] and [docs] and [text][docs] and ![pic][p].\n\n- [x] done\n\n[^1]: A note.';
    assert.equal(inlineReferences(md), md);
  });

  it('writes every form of a reference inline, and takes the definitions out', () => {
    assert.equal(
      inlineReferences(
        'A [full text][Docs], a [docs][], a [docs] and an ![image][pic]:\n' +
          'and [text over\ntwo lines][docs].\n\n' +
          '[docs]: https://example.com/docs "Title"\n' +
          '[PIC]: <_files/a b.png>\n\nMore.',
      ),
      'A [full text](https://example.com/docs "Title"), ' +
        'a [docs](https://example.com/docs "Title"), ' +
        'a [docs](https://example.com/docs "Title") and an ![image](<_files/a b.png>):\n' +
        'and [text over\ntwo lines](https://example.com/docs "Title").\n\nMore.',
    );
  });

  it('leaves code, an inline link, an escaped bracket and a task alone', () => {
    const body =
      'See `[docs]`, [docs](https://example.com), \\[docs], \\![docs] and [other][].\n\n' +
      '```\n[docs]\n[docs]: /d\n```\n\n- [x] done\n- [ ] open';
    assert.equal(
      inlineReferences(`${body}\n\n[docs]: /docs\n[x]: https://example.com/x`),
      `${body.replace('\\![docs]', '\\![docs](/docs)')}\n`,
    );
  });

  it('reads brackets, a code span and an image in the text of a reference', () => {
    assert.equal(
      inlineReferences(
        'See [the [inner] text][docs], [the `a]b` page][docs], [`docs`] and ' +
          '[![a [b] c][pic]][docs].\n\n' +
          '[docs]: /d\n[`docs`]: /c\n[pic]: _files/a.png',
      ),
      'See [the [inner] text](/d), [the `a]b` page](/d), [`docs`](/c) and ' +
        '[![a [b] c](_files/a.png)](/d).\n',
    );
  });

  it('writes no link inside another, as markdown has none', () => {
    assert.equal(
      inlineReferences(
        '[the [docs] page][p] and [the [web](/w) page][p]\n\n[docs]: /d\n[p]: /p',
      ),
      '[the [docs](/d) page][p](/p) and [the [web](/w) page][p](/p)\n',
    );
  });

  it('takes the last label of two that belong together', () => {
    assert.equal(
      inlineReferences('[a][b][c]\n\n[a]: /a\n[c]: /c'),
      '[a][b](/c)\n',
    );
  });

  it('reads a definition in a quote, and a label that runs over two of its lines', () => {
    assert.equal(
      inlineReferences('> See [the\n> docs].\n>\n> [the docs]: /d\n\nAfter.'),
      '> See [the\n> docs](/d).\n>\n>\n\nAfter.',
    );
  });

  it('counts the first of two definitions, and one after a heading or a block of code', () => {
    assert.equal(
      inlineReferences(
        '## A [b]\n[b]: /1\n\n```\ncode\n```\n[c]: /2\n[b]: /3\n\n[c]',
      ),
      '## A [b](/1)\n\n```\ncode\n```\n\n[c](/2)',
    );
  });

  it('escapes a bar, which would end the cell of a table', () => {
    assert.equal(
      inlineReferences(
        '| A |\n| - |\n| [b] |\n\n[b]: https://e.org/a|b "c\\|d"',
      ),
      '| A |\n| - |\n| [b](https://e.org/a\\|b "c\\|d") |\n',
    );
  });

  it('takes no line for a definition that markdown does not', () => {
    for (const md of [
      'See [Note].\n\n[Note]: this is important',
      'See [docs].\n\nA line of text\n[docs]: https://example.com/docs',
      'See [docs].\n\n[docs]: https://example.com/a(b',
      'See [docs].\n\n    [docs]: https://example.com/docs',
    ]) {
      assert.equal(inlineReferences(md), md);
    }
  });

  it('takes the title on the line after a definition with it', () => {
    // Left behind, the title printed as a paragraph of its own.
    assert.equal(
      inlineReferences(
        'See [docs] and ![pic].\n\n[docs]: /docs\n  "The docs"\n[pic]: <a b.png>\n\'A (b)\'\n\nOn.',
      ),
      'See [docs](/docs "The docs") and ![pic](<a b.png> \'A (b)\').\n\nOn.',
    );
    assert.equal(
      inlineReferences('> See [docs].\n>\n> [docs]: /docs\n> (The docs)'),
      '> See [docs](/docs (The docs)).\n>\n>',
    );
    // No title: a definition with one already, and a line with more on it.
    assert.equal(
      inlineReferences('[a] [b]\n\n[a]: /a "A"\n"Text"\n\n[b]: /b\n"Text" on.'),
      '[a](/a "A") [b](/b)\n\n"Text"\n\n"Text" on.',
    );
  });

  it('reads no reference and no definition where the website reads none', () => {
    const page = (text) =>
      `${text}\n\nA [docs] link.\n\n[docs]: /docs\n[pic]: a.png`;
    for (const text of [
      // A block of HTML is no markdown up to its first blank line.
      '<div>\n[docs] and ![pic] and [text][docs]\n</div>',
      '<pre>\n[docs]\n</pre>',
      '<table><tr><td>\n[docs]\n</td></tr></table>',
      '> <div>\n> [docs]\n> </div>',
      // Nor is a tag, or an address that is a link by itself.
      'A <span title="[docs]">tag</span> and <https://e.org/[docs]>.',
      // Nor an indented block, which is code.
      'Text.\n\n    [docs] and ![pic]',
    ]) {
      assert.equal(
        inlineReferences(page(text)),
        `${text}\n\nA [docs](/docs) link.\n`,
        text,
      );
    }
    // Which ends with the list item it is in.
    assert.equal(
      inlineReferences(page('- <span>\nSee [docs].\n- <b>\n  [docs]')),
      '- <span>\nSee [docs](/docs).\n- <b>\n  [docs]\n\nA [docs](/docs) link.\n',
    );
    // A comment hides a definition, the blank lines in it as well.
    const hidden = '<!--\n\n[docs]: /hidden\n\n-->\n\nA [docs] link.';
    assert.equal(inlineReferences(hidden), hidden);
    assert.equal(
      inlineReferences(`${hidden}\n\n[docs]: /docs`),
      `${hidden.replace('[docs] link', '[docs](/docs) link')}\n`,
    );
    // After the blank line it is markdown again.
    assert.equal(
      inlineReferences(
        '<details>\n<summary>S</summary>\n\n[docs]\n\n</details>\n\n[docs]: /docs',
      ),
      '<details>\n<summary>S</summary>\n\n[docs](/docs)\n\n</details>\n',
    );
  });

  it('takes a definition whose address, or title, is on a line of its own', () => {
    for (const [md, expected] of [
      ['See [docs].\n\n[docs]:\n  /docs', 'See [docs](/docs).\n'],
      [
        'See [docs].\n\n[docs]:\n<a b.md>\n"The\ndocs"\n\nOn.',
        'See [docs](<a b.md> "The docs").\n\nOn.',
      ],
      ['See [the docs].\n\n[the\ndocs]: /docs', 'See [the docs](/docs).\n'],
      [
        "> See [docs].\n>\n> [docs]:\n> /docs\n> 'T'\n> [b]: /b\n\nOn.",
        "> See [docs](/docs 'T').\n>\n>\n>\n\nOn.",
      ],
      // The first of these is no title, and the second no definition.
      [
        'See [docs].\n\n[docs]:\n/docs\n"Text" on.',
        'See [docs](/docs).\n\n"Text" on.',
      ],
      ['See [docs].\n\n[docs]:\n\n/docs', 'See [docs].\n\n[docs]:\n\n/docs'],
    ]) {
      assert.equal(inlineReferences(md), expected);
    }
  });

  it('takes one that stands in a list, and keeps the marker before it', () => {
    assert.equal(
      inlineReferences(
        '1. See [docs] and [b].\n\n   [docs]: /docs\n\n   On.\n2. [b]: /b\n\nEnd.',
      ),
      '1. See [docs](/docs) and [b](/b).\n\n   On.\n2.\n\nEnd.',
    );
  });

  it('takes one in a quote that runs on without the marker of the quote', () => {
    for (const [md, expected] of [
      [
        '> See [docs].\n\n> [docs]:\n/docs\n\nOn.',
        '> See [docs](/docs).\n\n>\n\nOn.',
      ],
      [
        '> ![Plan][p] and [docs].\n\n> [docs]:\n/docs\n> [p]:\n_files/a.png\n"T"\n\nOn.',
        '> ![Plan](_files/a.png "T") and [docs](/docs).\n\n>\n>\n\nOn.',
      ],
      // A title, or the rest of a label, there.
      [
        '> See [docs].\n\n> [docs]: /docs\n"T"\n\nOn.',
        '> See [docs](/docs "T").\n\n>\n\nOn.',
      ],
      [
        '> See [a] and [b].\n\n> [a]: /a\n"The\nfirst"\n> [b]: /b\n"T"\nOn.',
        '> See [a](/a "The first") and [b](/b "T").\n\n> [//]: # ""\nOn.',
      ],
      [
        '> See [the docs].\n\n> [the\ndocs]: /docs\n\nOn.',
        '> See [the docs](/docs).\n\n>\n\nOn.',
      ],
      // Which is no title when more is on its line, and text of the quote.
      [
        '> See [docs].\n\n> [docs]: /docs\n"T" on.',
        '> See [docs](/docs).\n\n> [//]: # ""\n"T" on.',
      ],
      // A definition does not interrupt a paragraph, in a quote either.
      ['> See [docs]\n> [docs]:\n/docs', '> See [docs]\n> [docs]:\n/docs'],
    ]) {
      assert.equal(inlineReferences(md), expected);
    }
  });

  it('takes a tab in a definition for the space it is', () => {
    for (const [md, expected] of [
      ['See [docs].\n\n[docs]:\t/docs', 'See [docs](/docs).\n'],
      [
        '> See [docs].\n>\n> [docs]: \t<a b.md>\t"T"\t\n\nOn.',
        '> See [docs](<a b.md> "T").\n>\n>\n\nOn.',
      ],
      [
        'See [docs] and ![pic].\n\n[docs]:\t\n\t/docs\t\n\t"T"\t\n[pic]:\ta.png',
        'See [docs](/docs "T") and ![pic](a.png).\n',
      ],
      // Not in front of it: that makes code of the line.
      ['See [docs].\n\n\t[docs]:\t/docs', 'See [docs].\n\n\t[docs]:\t/docs'],
    ]) {
      assert.equal(inlineReferences(md), expected);
    }
  });

  it('takes what stands under a label for its address where it is no fence', () => {
    // Indented by a tab outside the quote, which makes it text there.
    assert.equal(
      inlineReferences('> [a]:\n\t```js\n> text [a]'),
      '>\n> text [a](```js)',
    );
  });

  it('takes no label above a fence for a definition, with the fence as its address', () => {
    // A lead-in that ends in a colon, as `[Example]:` above its code. The
    // fence went with it, and the code printed as text with its links read.
    const md =
      'A [docs].\n\n[Example]:\n```java\nint[] x; // [docs]\n```\n\n[docs]: /docs';
    assert.equal(
      inlineReferences(md),
      'A [docs](/docs).\n\n[Example]:\n```java\nint[] x; // [docs]\n```\n',
    );
  });

  it('keeps the text that runs on under a definition where the website has it', () => {
    // Without the definition the line would stand alone: outside the quote or
    // the list item, or as a block of code for being indented. So a definition
    // nothing refers to stays in its place, and the line is text of the page.
    for (const [md, out] of [
      [
        'A [docs].\n\n[docs]: /docs\n    See [docs].',
        'A [docs](/docs).\n\n[//]: # ""\n    See [docs](/docs).',
      ],
      // The spaces before the definition are not the line's to lose.
      ['  [a]: /a\n    See [a].', '  [//]: # ""\n    See [a](/a).'],
      ['>  [a]: /a\n>     See [a].', '>  [//]: # ""\n>     See [a](/a).'],
      ['> [a]: /a\nruns [a] on', '> [//]: # ""\nruns [a](/a) on'],
      [
        '> [a]:\n> /a\n> "T"\n\truns [a] on',
        '> [//]: # ""\n\truns [a](/a "T") on',
      ],
      [
        '- [a]: /a\nruns [a] on\n- next',
        '- [//]: # ""\nruns [a](/a) on\n- next',
      ],
      // A line that could be the title of the definition is not taken for it.
      ['> [a]: /a "T"\n"Quoted" [a]', '> [//]: # ""\n"Quoted" [a](/a "T")'],
      // A page that uses the label itself, or has it as text.
      ['> [//]: /a\nruns [//] on', '> [///]: # ""\nruns [//](/a) on'],
      ['> [a]: /a\nruns [//] [a] on', '> [///]: # ""\nruns [//] [a](/a) on'],
      // One for definitions that stand one under the other, where the first
      // is: a blank line of the quote between it and the text would end both.
      [
        '> [a]: /a\n> [b]: /b\nruns [a] [b] on\n\nEnd.',
        '> [//]: # ""\nruns [a](/a) [b](/b) on\n\nEnd.',
      ],
      // A quote or a list item that opens under a definition begins a
      // paragraph of its own, and the text runs on in that one.
      [
        '[a]: /a\n> [b]: /b\nruns [a] [b] on',
        '> [//]: # ""\nruns [a](/a) [b](/b) on',
      ],
      [
        '- [a]: /a\n- [b]: /b\nruns [a] [b] on',
        '-\n- [//]: # ""\nruns [a](/a) [b](/b) on',
      ],
      // An indented line under a definition is another one when it reads so.
      [
        '[a]: /a\n    [b]: /b\n    and [a], [b]',
        '[//]: # ""\n    and [a](/a), [b](/b)',
      ],
    ]) {
      assert.equal(inlineReferences(md), out);
    }
    // Indented by four it is no footnote, and `[^1]` is a label like any other.
    assert.equal(
      inlineReferences(
        '[a]: /a\n    [^1]: [a]\n    [b]: /b\n\nSee [a] and [b].',
      ),
      'See [a](/a) and [b](/b).',
    );
    // Behind the last of them the rest is text, whatever a line looks like.
    assert.equal(
      inlineReferences(
        '[a]: /a\n    [^1]: /b\n    on [a]\n    # H\n    [c]: /c\n\n[c]',
      ),
      '[//]: # ""\n    on [a](/a)\n    # H\n    [c]: /c\n\n[c]',
    );
    // The line under it is one again, and what it holds is no definition.
    assert.equal(
      inlineReferences('[a]: /a\n    [b]: /b\n[^1]: [a] [b]\n\nSee.[^1]'),
      '[^1]: [a](/a) [b](/b)\n\nSee.[^1]',
    );
    // Nor is the note itself one, behind a title that runs on outside a quote.
    assert.equal(
      inlineReferences('> [a]: /a\n(T)\n[^1]: [b](/b)\n\nSee.[^1]'),
      '> [//]: # ""\n[^1]: [b](/b)\n\nSee.[^1]',
    );
    assert.equal(
      inlineReferences('[a]: /a\n    [b]: /b\n\nSee [a] and [b].'),
      'See [a](/a) and [b](/b).',
    );
    // Where the line stands as well without it, the definition goes.
    assert.equal(
      inlineReferences(
        '[a]: /a\nruns [a] on\n\n> [b]: /b\n> and [b]\n\n> [c]: /c\n>\n> [c]',
      ),
      'runs [a](/a) on\n\n>\n> and [b](/b)\n\n>\n>\n> [c](/c)',
    );
  });

  it('keeps two quotes apart that only a definition stands between', () => {
    for (const [md, out] of [
      ['> # A\n[a]: /a\n> [b]: /b\n> # B [a]', '> # A\n\n>\n> # B [a](/a)'],
      ['> <pre>\n[a]: /a\n[b]: /b\n> B [a]', '> <pre>\n\n> B [a](/a)'],
      // In a list, and in a quote around the two.
      ['- > # A\n  [a]: /a\n  > B [a]', '- > # A\n\n  > B [a](/a)'],
      ['> > # A\n> [a]: /a\n> > B [a]', '> > # A\n>\n> > B [a](/a)'],
      // No blank line where there was one, or where only one is a quote.
      ['> # A\n\n[a]: /a\n\n> B [a]', '> # A\n\n> B [a](/a)'],
      ['> # A\n[a]: /a\n# B [a]', '> # A\n# B [a](/a)'],
      ['# A\n[a]: /a\n> B [a]', '# A\n> B [a](/a)'],
    ]) {
      assert.equal(inlineReferences(md), out);
    }
  });

  it('takes no line of a list in a quote for a definition, after one without its marker', () => {
    // The second line runs on without the `>`, and the third runs on in that.
    for (const md of [
      '> - text\nmore\n> [a]: /a\n> [b]: /b\n\nSee [a] and [b].',
      '> - > text\nmore\n> [a]: /a\n\nSee [a].',
      '> - [c]: /c\n     [a]:\n> [a]: </a> (T)\n\nSee [a].',
    ]) {
      const { length } = md.split('\n');
      const out = inlineReferences(md).split('\n');
      assert.deepEqual(out.slice(2), md.split('\n').slice(2));
      assert.equal(out.length, length);
    }
    // Under one that is a definition, it is the next.
    assert.equal(
      inlineReferences(
        '> - [c]: /c\n     [a]: /a\n> [b]: /b\n\nSee [a] and [b].',
      ),
      '> -\n>\n\nSee [a](/a) and [b](/b).',
    );
    // An indented one there is no code, and its link is one.
    assert.equal(
      inlineReferences('> - text\nmore\n>     [a]\n\n[a]: /a'),
      '> - text\nmore\n>     [a](/a)\n',
    );
    assert.equal(
      inlineReferences('> text\n>\n[a]: /a\n\n> - text\n>\n[b]: /b\n\n[a] [b]'),
      '> text\n>\n\n> - text\n>\n\n[a](/a) [b](/b)',
    );
    // A tag there is HTML, and the line under it is not.
    assert.equal(
      inlineReferences('> - text\nmore\n> <b>\n> [a]\n\n[a]: /a'),
      '> - text\nmore\n> <b>\n> [a](/a)\n',
    );
    // A line that is no more of the item has ended the list and the quote.
    for (const line of ['  [a]:  ', '[^1]: [a]']) {
      const item = line.startsWith('[^') ? 'text' : '# H';
      assert.equal(
        inlineReferences(`> - ${item}\n${line}\n> [a]: /a\n\n[a]`),
        `> - ${item}\n${line.replace('[a]', '[a](/a)')}\n>\n\n[a](/a)`,
      );
    }
    // Under a blank line of the quote, or under a heading, it is a definition.
    assert.equal(
      inlineReferences(
        '> - text\nmore\n>\n> [a]: /a\n\n> - # H\n> [b]: /b\n\n[a] [b]',
      ),
      '> - text\nmore\n>\n>\n\n> - # H\n>\n\n[a](/a) [b](/b)',
    );
  });

  it('takes no line under a footnote for a definition', () => {
    const md = 'A.[^1] [docs]\n\n[^1]: Word\n[docs]: /docs';
    assert.equal(inlineReferences(md), md);
  });

  it('follows a label before a colon where the page defines it', () => {
    assert.equal(
      inlineReferences('[docs]: see this page\n\n[docs]: /docs'),
      '[docs](/docs): see this page\n',
    );
  });

  it('reads a reference no deeper in brackets than any page has one', () => {
    const deep = (n) => `${'['.repeat(n)}a${']'.repeat(n)}\n\n[a]: /a`;
    assert.equal(inlineReferences(deep(3)), '[[[a](/a)]]\n');
    // 4,000 deep was more than the stack holds, and ended the export.
    assert.equal(
      inlineReferences(deep(20000)),
      `${'['.repeat(20000)}a${']'.repeat(20000)}\n`,
    );
  });
});

describe('replaceInlineLinks', () => {
  const links = (md) => {
    const found = [];
    replaceInlineLinks(md, ({ image, dest }) => {
      found.push(`${image ? '!' : ''}${dest}`);
    });
    return found;
  };

  it('finds each link by the bracket that closes its text', () => {
    assert.deepEqual(links('[[a](/a)'), ['/a']);
    assert.deepEqual(links('[a [b]](/a) [c'), ['/a']);
    assert.deepEqual(links('[a\\](/a) x](/x) \\[c](/c)'), ['/x']);
    // None over a blank line, where the paragraph ends.
    assert.deepEqual(links('[a\n \t\n](/a)'), []);
    assert.deepEqual(links('[a\nb](/a)'), ['/a']);
    // An image, unless a backslash makes its `!` text.
    assert.deepEqual(links('![a](a.png) \\![b](/b) \\\\![c](c.png)'), [
      '!a.png',
      '/b',
      '!c.png',
    ]);
  });

  it('takes parentheses in an address 32 deep, as the website does', () => {
    const nested = (n) => `[a](${'('.repeat(n)}x${')'.repeat(n)})`;
    assert.deepEqual(links(nested(32)), [
      `${'('.repeat(32)}x${')'.repeat(32)}`,
    ]);
    assert.deepEqual(links(nested(33)), []);
  });

  it('takes a time that grows with the length of a page and no faster', () => {
    // Each bracket was followed to the end of its paragraph, each address to
    // the end of the page and each `!` back to the start of it, so a page 16
    // times as long took 16 times the time for each of its characters.
    for (const page of [
      (n) => '['.repeat(n),
      (n) => '[a]('.repeat(n / 4),
      (n) => '![a](b) '.repeat(n / 8),
    ]) {
      const ratio = growth(
        (text) => replaceInlineLinks(text, () => undefined),
        page,
      );
      assert.ok(
        ratio < 5,
        `${ratio.toFixed(1)} times the time for each character of ${page}`,
      );
    }
  });
});
