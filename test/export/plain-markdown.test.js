const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  buildPlainMarkdown,
  preprocessPlainItem,
  buildPlainHeader,
  prependTitleHeading,
  stripImages,
  stripHtmlComments,
  unlinkLocalLinks,
} = require('../../lib/export/plain-markdown');
const { definitionsIn } = require('../../lib/export/mask');
const { getLabels } = require('../../lib/config/labels');

/** Build a minimal page item carrying inline markdown. */
function page(relativePath, title, rawMd) {
  return {
    type: 'item',
    canvasType: 'page',
    relativePath,
    file: relativePath.split('/').pop(),
    title,
    rawMd,
    frontmatter: {},
    indent: 0,
  };
}

/** Build a bodyless item (file, external_url, quiz, external_tool). */
function bodyless(canvasType, relativePath, title, frontmatter = {}) {
  return {
    type: 'item',
    canvasType,
    relativePath,
    file: relativePath.split('/').pop(),
    title,
    frontmatter,
    indent: 0,
  };
}

// No test here reaches the filesystem: every page item carries its own rawMd,
// and the bodyless types never read a file.
const ctx = { courseDir: '/course' };

/** Render one item as a single-module export. */
function render(item, meta = {}, context = ctx) {
  return buildPlainMarkdown(
    [{ moduleTitle: 'A', moduleFolder: '01-a', items: [item] }],
    { regime: 'flat', ...meta },
    context,
  );
}

describe('stripImages', () => {
  it('replaces an image by its alt text in italics', () => {
    assert.equal(stripImages('![Diagram](_files/d.png)'), '*Diagram*');
  });

  it('drops an alt-less image without leaving a blank line behind', () => {
    assert.equal(stripImages('Intro\n\n![](d.png)\n\nOutro'), 'Intro\n\nOutro');
  });

  it('replaces an image in the middle of a sentence in place', () => {
    assert.equal(
      stripImages('See ![the map](m.png) for the route.'),
      'See *the map* for the route.',
    );
  });

  it('ignores the title part of an image', () => {
    assert.equal(stripImages('![Alt](d.png "A title")'), '*Alt*');
  });

  it('reads an image as markdown does, brackets and parentheses included', () => {
    for (const [image, text] of [
      // Each of these left the end of the image in the text.
      ['![Alt](a(b).png)', '*Alt*'],
      ['![Alt](d.png (A title))', '*Alt*'],
      ['![Alt](d.png "a (b) c")', '*Alt*'],
      ['![a [b] c](d.png)', '*a [b] c*'],
      ['![Alt](<my picture.png>)', '*Alt*'],
      // An escaped `!` is text, and what follows it a link.
      ['\\![Alt](d.png)', '\\![Alt](d.png)'],
    ]) {
      assert.equal(stripImages(`See ${image} here.`), `See ${text} here.`);
    }
  });

  it('takes the alt of a raw img tag from its alt attribute', () => {
    assert.equal(stripImages('<img src="x.png" alt="Diagram">'), '*Diagram*');
    assert.equal(stripImages("<img src='x.png' alt='Diagram'>"), '*Diagram*');
  });

  it('removes a raw img tag that has no alt', () => {
    assert.equal(
      stripImages('Before\n\n<img src="x.png">\n\nAfter'),
      'Before\n\nAfter',
    );
  });

  it('leaves images inside code untouched', () => {
    const fenced = '```\n![a](d.png)\n```';
    assert.equal(stripImages(fenced), fenced);
    const inline = 'Write `![a](d.png)` for an image.';
    assert.equal(stripImages(inline), inline);
  });

  it('drops all sources, remote ones included', () => {
    const out = stripImages('![Chart](https://example.com/c.png)');
    assert.equal(out, '*Chart*');
  });
});

describe('stripHtmlComments', () => {
  it('removes a single-line comment and the gap it leaves', () => {
    assert.equal(stripHtmlComments('A\n\n<!-- note -->\n\nB'), 'A\n\nB');
    assert.equal(stripHtmlComments('A\n<!-- note -->\nB'), 'A\nB');
  });

  it('removes a multi-line comment without piling up blank lines', () => {
    assert.equal(
      stripHtmlComments('A\n\n<!--\nTODO: draw this\nand that\n-->\n\nB'),
      'A\n\nB',
    );
  });

  it('leaves a comment inside a fence untouched', () => {
    const fenced = '```html\n<!-- keep me -->\n```';
    assert.equal(stripHtmlComments(fenced), fenced);
  });

  it('removes one that a quote, an alert or a list item leaves open', () => {
    // It ends with what it is in, and so does what goes.
    for (const [open, closed] of [
      ['> <!-- note', '> <!-- note -->'],
      ['> A\n>\n> <!-- note\n>\n> more\n\nB', '> A\n>\n> <!-- x -->\n\nB'],
      [
        '> [!TIP]\n> A\n>\n> <!-- note\n> more\n\nB',
        '> [!TIP]\n> A\n>\n> <!-- x -->\n\nB',
      ],
      ['> [!TIP]\n> <!-- note\n\nB', '> [!TIP]\n> <!-- x -->\n\nB'],
      ['- A\n\n  <!-- note\n\n  more\n\n- B', '- A\n\n  <!-- x -->\n\n- B'],
      ['1. A\n   <!-- note\n   more\n2. B', '1. A\n   <!-- x -->\n2. B'],
      ['- <!-- note\nB', '- <!-- x -->\nB'],
      ['- > <!-- note\n  > more\n- B', '- > <!-- x -->\n- B'],
      ['> > <!-- note\n>\n> B', '> > <!-- x -->\n>\n> B'],
      [
        '[^1]: A\n\n    <!-- note\n\nB[^1]',
        '[^1]: A\n\n    <!-- x -->\n\nB[^1]',
      ],
      ['> <!-- one\n\n- <!-- two\n\nB', '> <!-- x -->\n\n- <!-- x -->\n\nB'],
    ]) {
      const left = stripHtmlComments(open);
      assert.equal(left, stripHtmlComments(closed), JSON.stringify(open));
      assert.doesNotMatch(left, /<!--|note|more|one|two/, JSON.stringify(open));
    }
    assert.equal(
      stripHtmlComments('> A\n>\n> <!-- note\n> more\n\n[B](b.md)'),
      '> A\n\n[B](b.md)',
    );
  });

  it('keeps a `<!--` in a line of a quote, which is text', () => {
    for (const text of [
      '> Write <!-- to open a comment.\n> More.',
      '> ```html\n> <!-- note\n> ```\n\nB',
      '- `<!--` opens one\n- B',
    ]) {
      assert.equal(stripHtmlComments(text), text);
    }
    // Nor does it reach for the end of one further on that has none.
    assert.equal(
      stripHtmlComments('Write <!-- here.\n\nB\n\n> <!-- note'),
      'Write <!-- here.\n\nB\n',
    );
  });

  it('takes the marker along of what held a comment and nothing else', () => {
    for (const [text, left] of [
      // `A` and `-` under it would be a heading.
      ['A\n- <!-- x -->\n\nB', 'A\n\nB'],
      ['A\n- <!-- x\n\nB', 'A\n\nB'],
      ['A\n\n- <!-- x -->\n- B', 'A\n\n- B'],
      ['- A\n- <!-- x -->\n- B', '- A\n- B'],
      ['- A\n  - <!-- x\n    y -->\n- B', '- A\n- B'],
      ['- - > <!-- x\n    > y -->\n\nB', 'B'],
      ['- <!-- x -->\n\n  <!-- y -->\n- B', '- B'],
      ['1. A\n2. <!-- x -->\n3. <!-- y -->\n\nB', '1. A\n\nB'],
      ['A\n\n> <!-- x -->\n> <!-- y -->\n\nB', 'A\n\nB'],
      ['> A\n>\n> <!-- x -->\n\nB', '> A\n\nB'],
      ['> <!-- x -->\n>\n> A', '> A'],
      ['> [!TIP]\n> <!-- x -->\n> A\n> <!-- y -->', '> [!TIP]\n>\n> A'],
      ['A\n[^1]: <!-- x\n\nB', 'A\n\nB'],
      ['A\n\n[^1]: <!-- x -->\n[^2]: B', 'A\n\n[^2]: B'],
    ]) {
      assert.equal(stripHtmlComments(text), left, JSON.stringify(text));
    }
  });

  it('leaves an empty line where that would join two texts', () => {
    for (const [text, left] of [
      ['- A\n- <!-- x -->\nB', '- A\n\nB'],
      ['A\n> <!-- x -->\nB', 'A\n\nB'],
      ['> A\n> <!-- x -->\n> B', '> A\n>\n> B'],
      ['> A\n> <!-- x -->\nB', '> A\n\nB'],
      ['> A\n- <!-- x -->\n> - B', '> A\n\n> - B'],
    ]) {
      assert.equal(stripHtmlComments(text), left, JSON.stringify(text));
    }
  });

  it('keeps the marker where something else is in it', () => {
    for (const [text, left] of [
      ['- <!-- x --> A', '- A'],
      ['- A <!-- x -->', '- A'],
      ['- [ ] <!-- x -->\n- B', '- [ ]\n- B'],
      // Behind the marker: an item ends at a second empty line.
      ['- <!-- x -->\n\n  A\n- B', '- A\n- B'],
      ['1. <!-- x\n   y -->\n   - A\n2. B', '1. - A\n2. B'],
      ['> - <!-- x -->\n>\n>   A', '> - A'],
      ['- > <!-- x -->\n  > A', '- >\n  > A'],
      // The `>` ends a tag here and is no quote.
      ['<p\n  id="a"\n><!-- x -->\nA</p>', '<p\n  id="a"\n>\nA</p>'],
    ]) {
      assert.equal(stripHtmlComments(text), left, JSON.stringify(text));
    }
  });

  // docs/limitations.md states these.
  it('keeps an empty item of a numbered list, and a footnote in use', () => {
    for (const [text, left] of [
      ['1. <!-- x -->\n2. A', '1.\n2. A'],
      ['1. A\n2. <!-- x -->\n3. B', '1. A\n2.\n3. B'],
      ['- <!-- x -->\n\n      A', '-\n\n      A'],
      ['A[^a].\n\n[^A]: <!-- x -->', 'A[^a].\n\n[^A]:'],
    ]) {
      assert.equal(stripHtmlComments(text), left, JSON.stringify(text));
    }
  });

  it('takes one out that nothing closes in a footnote right under an item', () => {
    // Marked has the line of the footnote in the item, as more of its text.
    for (const [text, left] of [
      ['A[^1]\n\n- b\n[^1]: <!-- c\n\nD', 'A[^1]\n\n- b\n[^1]:\n\nD'],
      ['A[^1]\n\n- [^1]: <!-- c\n\nD', 'A[^1]\n\n- [^1]:\n\nD'],
      [
        'A[^1]\n\n- b\n[^1]: c <!-- d\n\nE',
        'A[^1]\n\n- b\n[^1]: c <!-- d\n\nE',
      ],
    ]) {
      assert.equal(stripHtmlComments(text), left, JSON.stringify(text));
    }
  });

  it('keeps the text after a `<!--` that opens no comment', () => {
    for (const [text, left] of [
      [
        'Write <!-- here.\n\nB\n\n<!-- x -->\n\nC',
        'Write <!-- here.\n\nB\n\nC',
      ],
      ['# Write <!--\n\nB <!-- x --> C', '# Write <!--\n\nB C'],
      ['# Write <!--\nB --> C', '# Write <!--\nB --> C'],
      ['- Write <!--\n- B --> C', '- Write <!--\n- B --> C'],
      ['> Write <!--\n\nB --> C', '> Write <!--\n\nB --> C'],
      ['> Write <!--\n>\n> B --> C', '> Write <!--\n>\n> B --> C'],
      ['- A <!--\n[^1]: B --> C', '- A <!--\n[^1]: B --> C'],
      [
        '| A <!-- | B --> |\n| --- | --- |\n| <!-- x --> C | D |',
        '| A <!-- | B --> |\n| --- | --- |\n| C | D |',
      ],
      ['A \\<!-- B\n--> C', 'A \\<!-- B\n--> C'],
      ['A `<!--` B --> C <!-- x -->', 'A `<!--` B --> C'],
      ['> - A\n    <!-- B\n\nC', '> - A\n    <!-- B\n\nC'],
    ]) {
      assert.equal(stripHtmlComments(text), left);
    }
  });

  it('takes a comment out of the paragraph it is closed in', () => {
    for (const [text, left] of [
      ['A <!-- x\ny --> B', 'A B'],
      ['> A <!-- x\n> y --> B', '> A B'],
      ['- A <!-- x\n  y --> B', '- A B'],
      ['A <!--> B --> C', 'A B --> C'],
      ['A <!-- x --> B <!-- C', 'A B <!-- C'],
    ]) {
      assert.equal(stripHtmlComments(text), left);
    }
  });

  it('ends one in a block of HTML with the block, as the website does', () => {
    for (const [text, left] of [
      ['<div>\n<!-- x -->\nA\n</div>', '<div>\nA\n</div>'],
      ['<div>\n<!-- x\ny -->\n</div>', '<div>\n</div>'],
      ['<div>\n<!-- x\n\nA\n</div>\n\nB', '<div>\n\nA\n</div>\n\nB'],
      // There it is no comment to a browser either.
      [
        '<style>\n<!-- a { } -->\n</style>\n\nA',
        '<style>\n<!-- a { } -->\n</style>\n\nA',
      ],
    ]) {
      assert.equal(stripHtmlComments(text), left);
    }
  });

  // The website reads a comment with a plugin of Docusaurus's own, which does
  // not end one with the quote or the item it starts in.
  it('takes one out to its end below the quote or the item it starts in', () => {
    for (const [text, left] of [
      ['- A\n  <!-- x\n\ny\n-->\n- B', '- A\n- B'],
      ['> A\n> <!-- x\n\ny -->\n\nB', '> A\n\nB'],
      ['> [!TIP]\n> A\n> <!-- x\ny -->\n\nB', '> [!TIP]\n> A\n\nB'],
      ['- <!-- x\n\ny -->\n\nB', 'B'],
      // Over a line that is in the quote again, and over a rule.
      ['> <!-- x\n\n> y -->\n\nB', 'B'],
      ['> - A\n>   <!-- x\n> y -->\n\nB', '> - A\n\nB'],
      ['- A\n\n  <!-- x\n---\ny -->\n\nB', '- A\n\nB'],
      ['A[^1]\n\n[^1]: B\n\n    <!-- x\n\ny -->\n\nC', 'A[^1]\n\n[^1]: B\n\nC'],
      // A second one on the line of a first starts a block of its own.
      ['<!-- x --> <!-- y\n\nz -->\n\nB', 'B'],
      ['<!-- x --> <!-- y\n\nA', ''],
    ]) {
      assert.equal(stripHtmlComments(text), left, JSON.stringify(text));
    }
  });

  it('ends one with its quote or item at a line that starts another', () => {
    for (const [text, left] of [
      ['- A\n  <!-- x\n> y -->\n\nB', '- A\n> y -->\n\nB'],
      ['> - A\n>   <!-- x\n> - y -->\n\nB', '> - A\n>\n> - y -->\n\nB'],
      ['1. A\n   <!-- x\n\n2. y -->\n\nB', '1. A\n\n2. y -->\n\nB'],
      ['- A\n  <!-- x\n\n[^1]: y -->\n\nB[^1]', '- A\n\n[^1]: y -->\n\nB[^1]'],
      // And with nothing to close it.
      ['- A\n  <!-- x\n\ny\n\nB', '- A\n\ny\n\nB'],
    ]) {
      assert.equal(stripHtmlComments(text), left, JSON.stringify(text));
    }
  });

  it('leaves a `<!--` in the address or the title of a link', () => {
    for (const link of [
      '[A](b.md "<!-- B")',
      "[A](b.md '<!-- B')",
      '[A](b.md (<!-- B))',
      '![A](b.png "<!-- B")',
      '[A](<b c.md> "<!-- B")',
      '[A](b(c).md "\\"<!-- B")',
      '[A](b<!--c)',
      '[![A](a.png "<!-- B")](b.md "<!-- C")',
    ]) {
      for (const text of [
        `${link} D --> E`,
        `- ${link} D --> E`,
        `| ${link} D --> E |\n|---|`,
      ]) {
        assert.equal(stripHtmlComments(text), text);
      }
      const noted = `${link} D <!-- x --> E`;
      assert.equal(stripHtmlComments(noted), `${link} D E`);
    }
  });

  it('takes one out behind the bracket of a link that is none', () => {
    // An old address in a comment before the new one: no link, and to the
    // website a comment in the text.
    for (const [text, left] of [
      ['[A](<!-- old.md --> b.md)', '[A]( b.md)'],
      ['![A](<!-- old.png --> b.png)', '![A]( b.png)'],
      ['[A](<!-- x --!> y --> b.md)', '[A]( b.md)'],
      ['A](<!-- x --> b', 'A]( b'],
      ['[A][r](<!-- x --> b)\n\n[r]: c.md', '[A][r]( b)\n\n[r]: c.md'],
      ['[A [B](c.md) D](<!-- x -->) E', '[A [B](c.md) D]() E'],
    ]) {
      assert.equal(stripHtmlComments(text), left);
    }
    // The address of a link that is whole, as the website has it.
    for (const link of ['[A](<!-- x -->) B', '[A](<!-- x --> "t") B']) {
      assert.equal(stripHtmlComments(link), link);
    }
    // And no tag: what the brackets hold is an address.
    const spaced = 'A](<my file.md> b <!-- x --> c';
    assert.equal(stripHtmlComments(spaced), 'A](<my file.md> b c');
  });

  // docs/limitations.md states these two.
  it('leaves out what the website shows behind a --!> that no --> follows', () => {
    assert.equal(stripHtmlComments('A\n\n<!-- b --!> c\n\nD'), 'A\n');
    assert.equal(stripHtmlComments('> <!-- a --!> b\n\nC'), 'C');
  });

  it('keeps a <!-- four spaces in under one that nothing closes in an item', () => {
    const page = '1. <!-- a\nb\n    <!-- c';
    assert.equal(stripHtmlComments(page), 'b\n    <!-- c');
  });

  it('takes one out where the brackets are no link', () => {
    for (const [text, left] of [
      ['A](b.md "<!-- x") y --> E', 'A](b.md " E'],
      ['\\[A](b.md "<!-- x") y --> E', '\\[A](b.md " E'],
      ['([A](b.md) "<!-- x") y --> E', '([A](b.md) " E'],
      ['[A](b.md "<!-- x) y --> E', '[A](b.md " E'],
      // A link holds no other.
      ['[A [B](c.md) D](b.md "<!-- x") y --> E', '[A [B](c.md) D](b.md " E'],
    ]) {
      assert.equal(stripHtmlComments(text), left);
    }
  });

  // docs/limitations.md states this: the website hides that one line alone.
  it('takes one that nothing closes out to the end of the page', () => {
    assert.equal(stripHtmlComments('> A\n<!-- x\nB\n\nC'), '> A');
    assert.equal(stripHtmlComments('- A\n<!-- x\nB\n\nC'), '- A');
  });

  it('takes one out that begins on a line that runs on from a list item', () => {
    assert.equal(stripHtmlComments('- A\nB <!-- x\ny --> C'), '- A\nB C');
    assert.equal(stripHtmlComments('> - A\nB <!-- x\ny --> C'), '> - A\nB C');
  });

  it('finds them by their look in a page the parser gives up on', () => {
    const lost = '>- y\nx\n  >\n\n';
    // The definition is there: nothing of such a page is read.
    assert.deepEqual(definitionsIn(`${lost}[a]: b`), []);
    assert.equal(
      stripHtmlComments(
        `${lost}<!-- x\n\ny -->\n\nA <!-- B\n\n> C <!-- x\n> y --> D`,
      ),
      `${lost}A <!-- B\n\n> C D`,
    );
  });

  it('removes an inline comment and keeps the text around it', () => {
    assert.equal(stripHtmlComments('Some <!-- note --> text.'), 'Some text.');
  });
});

describe('unlinkLocalLinks', () => {
  it('unlinks every target the pack cannot follow', () => {
    assert.equal(unlinkLocalLinks('[x](./other.md)'), 'x');
    assert.equal(unlinkLocalLinks('[x](#frag)'), 'x');
    assert.equal(unlinkLocalLinks('[x](../_files/a.zip)'), 'x');
    assert.equal(unlinkLocalLinks('[x](/abs/path)'), 'x');
  });

  it('keeps web and mailto links verbatim', () => {
    const input =
      '[a](https://x.com) [b](http://x.com) [c](//x.com) [d](mailto:a@b.com)';
    assert.equal(unlinkLocalLinks(input), input);
  });

  it('unlinks a link written as a tag by the same rule', () => {
    for (const address of [
      '06-secret.md',
      './02-next.md#place',
      '_files/a.zip',
      '../../sources/a.pdf',
      '#place',
      '/welcome',
      'pathname:///a.html',
    ]) {
      assert.equal(
        unlinkLocalLinks(`See <a class="b" href="${address}">*it*</a> and on.`),
        'See *it* and on.',
      );
    }
    // In a block of HTML too, and one that is kept keeps its closing tag.
    assert.equal(
      unlinkLocalLinks(
        '<p>\n<A HREF=secret.md>x</A>, <a href="https://e.org/">web</a>\n</p>',
      ),
      '<p>\nx, <a href="https://e.org/">web</a>\n</p>',
    );
    const kept =
      '<a href="//e.org">a</a> <a href=" https://e.org">b</a> <a href="mailto:a@e.org">c</a> ' +
      '<a id="here"></a> <a href="">d</a> `<a href="secret.md">e</a>`';
    assert.equal(unlinkLocalLinks(kept), kept);
  });

  it('leaves a link inside inline code untouched', () => {
    const input = 'Write `[x](./other.md)` for a cross-link.';
    assert.equal(unlinkLocalLinks(input), input);
  });

  it('reads a link as markdown does, brackets and parentheses included', () => {
    for (const [link, text] of [
      // Each of these stayed a link to a file the pack does not have.
      ['[a [b] c](other.md)', 'a [b] c'],
      ['[an *image*: ![Alt](a.png)](other.md)', 'an *image*: ![Alt](a.png)'],
      ['[x](<my page.md>)', 'x'],
      // And these left the end of their target in the text.
      ['[x](other.md (Title))', 'x'],
      ['[x](other.md "a (b) c")', 'x'],
      ['[x](a(b).md)', 'x'],
    ]) {
      assert.equal(
        unlinkLocalLinks(`See ${link} and on.`),
        `See ${text} and on.`,
      );
    }
    const web = '[a [b] c](https://e.org/a_(b) "T (u)")';
    assert.equal(unlinkLocalLinks(web), web);
  });
});

describe('preprocessPlainItem', () => {
  it('closes the fence a page leaves open, so that the next page is not in it', () => {
    assert.equal(
      preprocessPlainItem('Run this:\n\n```bash\nnpm start\n', {}, {}),
      'Run this:\n\n```bash\nnpm start\n```',
    );
    assert.equal(
      preprocessPlainItem('<pre>\nnpm start\n', {}, {}),
      '<pre>\nnpm start\n</pre>',
    );
  });

  it('leaves out a comment that the page leaves open at its end', () => {
    // To the website such a comment runs to the end of the page, so nobody
    // sees what is in it. It stayed in the pack whole, with `-->` added.
    assert.equal(
      preprocessPlainItem(
        'Shown.\n\n<!-- TODO: rewrite\n\n## A draft\n\nNot for students.\n',
        {},
        {},
      ),
      'Shown.',
    );
    // In a line of text it is no comment: the website prints it as written.
    assert.equal(
      preprocessPlainItem('Write <!-- to open a comment.\n', {}, {}),
      'Write <!-- to open a comment.',
    );
    // In a block of code it is the example.
    assert.equal(
      preprocessPlainItem('```html\n<!-- open\n```\n\nAfter.\n', {}, {}),
      '```html\n<!-- open\n```\n\nAfter.',
    );
  });

  it('reads a reference-style image or link as an inline one', () => {
    assert.equal(
      preprocessPlainItem(
        '![Alt][pic], ![Web][w] and [the page][p], [p], [docs] and [a][mail].\n\n' +
          '[pic]: _files/a.png\n[w]: https://e.org/a.png\n[p]: 01-page.md "Title"\n' +
          '[docs]: <https://e.org/docs> "Docs"\n[mail]: mailto:a@e.org\n\nEnd.\n',
        {},
        {},
      ),
      '*Alt*, *Web* and the page, p, [docs](<https://e.org/docs> "Docs") and ' +
        '[a](mailto:a@e.org).\n\nEnd.',
    );
  });

  it('refuses an item whose frontmatter does not parse, by its name', () => {
    assert.throws(
      () =>
        preprocessPlainItem(
          '---\ntitle: "Open\n---\n\nBody.\n',
          { relativePath: '01-a/02-open.md' },
          {},
        ),
      (err) =>
        err.name === 'FrontmatterYamlError' &&
        /^course\/01-a\/02-open\.md:2: the frontmatter is not valid YAML \(unexpected end of the stream[^\n]*\)\. /.test(
          err.message,
        ),
    );
  });

  const item = page('01-a/01-one.md', 'One');

  it('takes the tags off a link to what only the website has a page for', (t) => {
    const courseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-plain-'));
    t.after(() => fs.rmSync(courseDir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(courseDir, '01-a'));
    fs.mkdirSync(path.join(courseDir, 'extra'));
    fs.writeFileSync(path.join(courseDir, 'index.md'), 'Home.\n');
    // As a PDF and a Word export do (`rewriteCrossLinks`).
    assert.equal(
      preprocessPlainItem(
        '<a href="/">home</a>, <a href="../">up</a>, ' +
          '<A class="b" HREF=../extra/>**extra**</A >, ' +
          '<a href="02-tabs.mdx">tabs</a> and <a href="../index.md">index</a>.\n',
        item,
        { courseDir },
      ),
      'home, up, **extra**, tabs and index.',
    );
    const kept =
      '<a href="https://example.org/">web</a>, <a id="here"></a> ' +
      'and `<a href="/">code</a>`.';
    assert.equal(preprocessPlainItem(`${kept}\n`, item, { courseDir }), kept);
  });

  it('strips the frontmatter', () => {
    const out = preprocessPlainItem(
      '---\ntitle: One\ncanvas_type: page\n---\n\nBody.\n',
      item,
      ctx,
    );
    assert.equal(out, 'Body.');
    assert.doesNotMatch(out, /canvas_type/);
  });

  it('keeps a GFM alert verbatim, quote markers and all', () => {
    const out = preprocessPlainItem('> [!NOTE]\n>\n> Mind this.\n', item, ctx);
    assert.equal(out, '> [!NOTE]\n>\n> Mind this.');
    assert.doesNotMatch(out, /:::/);
  });

  it('shifts headings by ctx.headingShift', () => {
    const out = preprocessPlainItem('# One\n\n## Sub\n', item, {
      ...ctx,
      headingShift: 1,
    });
    assert.equal(out, '## One\n\n### Sub');
  });

  it('runs comments before images and images before links', () => {
    const out = preprocessPlainItem(
      '<!-- ![Hidden](h.png) -->\n\n[![Chart](c.png)](./other.md)\n',
      item,
      ctx,
    );
    assert.equal(out, '*Chart*');
  });
});

describe('buildPlainHeader', () => {
  it('returns nothing without a title', () => {
    assert.equal(buildPlainHeader({}), '');
    assert.equal(buildPlainHeader({ course: 'C', date: '2026-01-01' }), '');
  });

  it('emits the title alone when nothing else is set', () => {
    assert.equal(buildPlainHeader({ title: 'T' }), '# T');
  });

  it('joins subtitle and course into one italic line', () => {
    assert.equal(
      buildPlainHeader({ title: 'T', subtitle: 'Sub', course: 'Course' }),
      '# T\n\n*Sub · Course*',
    );
  });

  it('emits only the part that is set', () => {
    assert.equal(
      buildPlainHeader({ title: 'T', course: 'Course' }),
      '# T\n\n*Course*',
    );
    assert.equal(
      buildPlainHeader({ title: 'T', subtitle: 'Sub' }),
      '# T\n\n*Sub*',
    );
  });

  it('adds the date on its own line when set', () => {
    assert.equal(
      buildPlainHeader({ title: 'T', date: '2026-08-29' }),
      '# T\n\n2026-08-29',
    );
  });
});

describe('prependTitleHeading', () => {
  it('heads the body with the title at the requested level', () => {
    const out = prependTitleHeading('Just body', page('m/p.md', 'Title'), 2);
    assert.equal(out, '## Title\n\nJust body');
  });

  it('keeps the indentation of a page that opens with an indented code block', () => {
    const body = preprocessPlainItem(
      '---\ntitle: T\n---\n\n    $ ls\n\nText.\n',
      page('m/p.md', 'Title'),
      {},
    );
    assert.equal(body, '    $ ls\n\nText.');
    assert.equal(
      prependTitleHeading(`\n${body}\n`, page('m/p.md', 'Title'), 2),
      '## Title\n\n    $ ls\n\nText.',
    );
  });

  it('leaves what the website prints as typed as it is', () => {
    const typed = '[go](01-first.md) ![b](_files/a.png) [p]';
    const body = (text) =>
      preprocessPlainItem(
        `---\ntitle: T\n---\n\n${text}\n\n${typed}\n\n[p]: 01-first.md\n`,
        page('m/p.md', 'Title'),
        {},
      );
    for (const text of [
      `<div>\n${typed}\n</div>`,
      `A.\n\n    ${typed}`,
      `> \`\`\`\n> ${typed}\n> \`\`\``,
      `- \`\`\`\n  ${typed}\n  \`\`\``,
    ]) {
      assert.equal(body(text), `${text}\n\ngo *b* p`);
    }
  });

  it('uses the frontmatter title even when the body opens with a heading', () => {
    const out = prependTitleHeading(
      '# Other\n\nBody',
      page('m/p.md', 'Title'),
      1,
    );
    assert.equal(out, '# Title\n\n# Other\n\nBody');
  });

  it('keeps an emoji in the title intact', () => {
    const out = prependTitleHeading('Body', page('m/p.md', '📘 Alerts'), 1);
    assert.equal(out, '# 📘 Alerts\n\nBody');
  });

  it('yields the heading alone for an empty body', () => {
    const out = prependTitleHeading('\n\n', page('m/p.md', 'Title'), 1);
    assert.equal(out, '# Title');
  });
});

describe('buildPlainMarkdown', () => {
  const groupA = {
    moduleTitle: 'Module A',
    moduleFolder: '01-a',
    items: [page('01-a/01-one.md', 'One', 'Body one.')],
  };

  it('gives a footnote that two pages both define a label of its own in each', () => {
    const groups = [
      {
        moduleTitle: 'Module A',
        moduleFolder: '01-a',
        items: [
          page(
            '01-a/01-one.md',
            'One',
            'First.[^1] And.[^own]\n\n[^1]: Note of one.\n[^own]: Only here.',
          ),
          page(
            '01-a/02-two.md',
            'Two',
            'Second.[^1]\n\n```\n[^1]: code\n```\n\n[^1]: Note of two.',
          ),
          page('01-a/03-three.md', 'Three', 'No note of its own [^1].'),
        ],
      },
    ];
    // Joined into one file, the second `[^1]` named the note of the first page.
    assert.equal(
      buildPlainMarkdown(groups, { regime: 'flat' }, {}),
      '# One\n\nFirst.[^01-a/01-one.md:1] And.[^own]\n\n' +
        '[^01-a/01-one.md:1]: Note of one.\n[^own]: Only here.\n\n' +
        '# Two\n\nSecond.[^01-a/02-two.md:1]\n\n```\n[^1]: code\n```\n\n' +
        '[^01-a/02-two.md:1]: Note of two.\n\n' +
        '# Three\n\nNo note of its own [^1].\n',
    );
    // A label only one page defines stays as the author wrote it.
    const alone = [{ ...groups[0], items: groups[0].items.slice(0, 1) }];
    assert.match(
      buildPlainMarkdown(alone, { regime: 'flat' }, {}),
      /First\.\[\^1\] And\.\[\^own\]/,
    );
  });

  it('flat regime: items are H1, no module heading, no header', () => {
    const md = buildPlainMarkdown([groupA], { regime: 'flat' }, ctx);
    assert.equal(md, '# One\n\nBody one.\n');
  });

  it('course regime: module is H1, item is H2, body shifted +1', () => {
    const md = buildPlainMarkdown(
      [
        {
          moduleTitle: 'Module A',
          moduleFolder: '01-a',
          items: [page('01-a/01-one.md', 'One', '## Sub\n\nBody.')],
        },
      ],
      { regime: 'course' },
      ctx,
    );
    assert.match(md, /^# Module A$/m);
    assert.match(md, /^## One$/m);
    assert.match(md, /^### Sub$/m);
  });

  it('bare regime: body untouched, header only when the caller titles it', () => {
    const md = buildPlainMarkdown(
      [groupA],
      { regime: 'bare', title: 'Ignored' },
      ctx,
    );
    assert.equal(md, '# Ignored\n\n# One\n\nBody one.\n');
  });

  it('leads with the header when the export has a title', () => {
    const md = buildPlainMarkdown(
      [groupA],
      { regime: 'flat', title: 'My Course', course: 'C', date: '2026-08-29' },
      ctx,
    );
    assert.match(md, /^# My Course\n\n\*C\*\n\n2026-08-29\n\n# One/);
  });

  it('nests subheader children one level deeper', () => {
    const groups = [
      {
        moduleTitle: 'A',
        moduleFolder: '01-a',
        items: [
          {
            type: 'subheader',
            folderName: '02-sub',
            title: 'Sub Section',
            items: [
              {
                ...page('01-a/02-sub/01-c.md', 'Child', 'c.'),
                indent: 1,
              },
            ],
          },
        ],
      },
    ];
    const md = buildPlainMarkdown(groups, { regime: 'course' }, ctx);
    assert.match(md, /^## Sub Section$/m); // subheader at item level (H2)
    assert.match(md, /^### Child$/m); // child one deeper (H3)
  });

  it('renders a file item as its attachment label plus the basename', () => {
    for (const [ref, name] of [
      ['_files/workflow.svg', 'workflow.svg'],
      ['_files\\workflow.svg', 'workflow.svg'],
      [2024, '2024'],
    ]) {
      const md = render(
        bodyless('file', '01-a/03-diagram.md', 'Diagram', { file_ref: ref }),
        { lang: 'en' },
      );
      assert.equal(md, `# Diagram\n\nAttachment: ${name}\n`);
    }
  });

  it('falls back to the item file when there is no file_ref', () => {
    const md = render(bodyless('file', '01-a/03-diagram.md', 'Diagram'));
    assert.match(md, /^Attachment: 03-diagram\.md$/m);
  });

  it('renders an external_url item as a bare URL line', () => {
    const md = render(
      bodyless('external_url', '01-a/02-link.md', 'A Link', {
        external_url: 'https://example.com',
      }),
    );
    assert.equal(md, '# A Link\n\nhttps://example.com\n');
  });

  it('leaves out an external_url that is no web address', () => {
    const md = render(
      bodyless('external_url', '01-a/02-link.md', 'A Link', {
        external_url: 'javascript:alert(1)',
      }),
    );
    assert.equal(md, '# A Link\n');
  });

  it('renders an external_url item without a URL as the heading alone', () => {
    const md = render(
      bodyless('external_url', '01-a/02-link.md', 'A Link', {
        external_url: '   ',
      }),
    );
    assert.equal(md, '# A Link\n');
  });

  it('renders quiz and external tool items as the reference notice', () => {
    const notice = getLabels('en').reference.notice;
    for (const type of ['quiz', 'external_tool']) {
      const md = render(bodyless(type, `01-a/04-${type}.md`, 'Ref'));
      assert.equal(md, `# Ref\n\n*${notice}*\n`);
    }
  });

  it('follows the document language', () => {
    const md = render(bodyless('quiz', '01-a/05-test.md', 'Test'), {
      lang: 'nl',
    });
    assert.match(md, new RegExp(getLabels('nl').reference.notice.slice(0, 40)));
  });

  it('prefers labels supplied by the caller over the language', () => {
    const md = render(
      bodyless('quiz', '01-a/05-test.md', 'Test'),
      { lang: 'nl' },
      { ...ctx, labels: { reference: { notice: 'Staat in Canvas.' } } },
    );
    assert.equal(md, '# Test\n\n*Staat in Canvas.*\n');
  });
});

// One page carrying every construct the plain flavour has to answer for. The
// point is the whole document: nothing pandoc-only survives into a file a
// student hands to a chatbot.
describe('buildPlainMarkdown: the plain contract', () => {
  const body = [
    '<!-- TODO: replace the placeholder -->',
    '',
    '> [!NOTE]',
    '> Read this first.',
    '',
    '![The workflow](_files/workflow.png)',
    '',
    'See [the next page](02-next.md), grab [the starter](_files/start.zip),',
    'and read [the docs](https://example.com/docs).',
  ].join('\n');

  const md = buildPlainMarkdown(
    [
      {
        moduleTitle: 'Module A',
        moduleFolder: '01-a',
        items: [page('01-a/01-one.md', 'One', body)],
      },
    ],
    { regime: 'course', title: 'My Course', lang: 'en' },
    ctx,
  );

  it('emits no pandoc-only syntax, no anchors, no YAML and no comments', () => {
    assert.doesNotMatch(md, /:::|\{#|^---|\/course\/|<!--/m);
  });

  it('keeps the alert as a GFM blockquote', () => {
    assert.match(md, /> \[!NOTE\]/);
    assert.match(md, /> Read this first\./);
  });

  it('keeps the web link and unlinks the local ones', () => {
    assert.match(md, /\[the docs\]\(https:\/\/example\.com\/docs\)/);
    assert.match(md, /See the next page, grab the starter,/);
    assert.doesNotMatch(md, /start\.zip/);
    assert.doesNotMatch(md, /02-next\.md/);
  });

  it('reduces the image to its alt text', () => {
    assert.match(md, /^\*The workflow\*$/m);
    assert.doesNotMatch(md, /workflow\.png/);
  });
});
