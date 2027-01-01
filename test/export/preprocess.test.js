const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PageImages } = require('../../lib/export/page-images');
const {
  alertsToDivs,
  pipeTableLines,
  shiftHeadings,
  rewriteHtmlImages,
  rewriteImagePaths,
  rewriteCrossLinks,
  scopeNotes,
  preprocessItem,
} = require('../../lib/export/preprocess');
const { tempDir } = require('../helpers/temp-dir');

describe('alertsToDivs', () => {
  it('converts each GFM alert kind to a fenced div', () => {
    for (const [marker, cls] of [
      ['NOTE', 'note'],
      ['TIP', 'tip'],
      ['IMPORTANT', 'important'],
      ['WARNING', 'warning'],
      ['CAUTION', 'caution'],
    ]) {
      const out = alertsToDivs(`> [!${marker}]\n>\n> Body text.`);
      assert.match(out, new RegExp(`::: \\{\\.alert \\.${cls}\\}`));
      assert.match(out, /Body text\./);
      assert.match(out, /:::/);
    }
  });

  it('maps [!ATTENTION] to caution and preserves [!CHECK]', () => {
    assert.match(alertsToDivs('> [!ATTENTION]\n> x'), /\.alert \.caution/);
    assert.match(alertsToDivs('> [!CHECK]\n> x'), /\.alert \.check/);
  });

  it('handles inline text on the marker line', () => {
    const out = alertsToDivs('> [!NOTE] This is inline.');
    assert.match(out, /::: \{\.alert \.note\}/);
    assert.match(out, /This is inline\./);
  });

  it('does not convert alerts inside fenced code blocks', () => {
    const input = '```\n> [!NOTE]\n> example\n```';
    assert.equal(alertsToDivs(input), input);
  });

  it('does not convert one in any other code, nor in a block of HTML', () => {
    for (const input of [
      '    > [!NOTE]\n    > example',
      '- ```\n  > [!NOTE]\n  > example\n  ```',
      '<div>\n> [!NOTE]\n> example\n</div>',
    ]) {
      assert.equal(alertsToDivs(input), input);
    }
  });

  it('leaves one whose marker is text of a heading, as the website does', () => {
    for (const input of [
      '> [!NOTE]\n> Title\n> ===',
      '> [!NOTE]\n> Title\n> ---\n> text',
      '> [!NOTE]\n> ---\n>\n> text',
      '> [!NOTE] Title\n> ===',
      '> [!NOTE]\n> One\n> two\n> ===',
      'A\n===\n\n> [!NOTE]\n> Title\n> ===',
    ]) {
      assert.equal(alertsToDivs(input), input);
    }
    // The next one on the page is read by itself.
    assert.equal(
      alertsToDivs('> [!TIP]\n> A\n> ===\n\n> [!NOTE]\n> B'),
      '> [!TIP]\n> A\n> ===\n\n::: {.alert .note}\nB\n:::',
    );
  });

  it('converts one with a heading or a rule of its own in it', () => {
    for (const body of [
      '>\n> Title\n> ===',
      '> text\n>\n> Title\n> ---',
      '>\n> ---\n> text',
      '> - a\n> ---',
      '> ## Title',
      '> | a |\n> |---|\n> | b |',
    ]) {
      const out = alertsToDivs(`> [!NOTE]\n${body}`);
      assert.ok(out.startsWith('::: {.alert .note}\n'), JSON.stringify(body));
    }
    // The line stands outside the quote, so it underlines nothing in it.
    assert.match(alertsToDivs('> [!NOTE]\n> text\n==='), /^::: \{\.alert/);
  });

  it('leaves one whose marker is in the head of a table, as the website does', () => {
    for (const [input, output] of [
      // With a `|` in every line: pandoc sees no table without.
      ['> [!NOTE]\n> |---|', '> | [!NOTE] |\n> |---|'],
      [
        '>\n> [!NOTE] a\n> :--\n> b\n\n> [!TIP]\n> c',
        '>\n> | [!NOTE] a |\n> | :-- |\n> | b |\n\n::: {.alert .tip}\nc\n:::',
      ],
      ['> [!NOTE] | a\n> --|--\n> b | c', '> [!NOTE] | a\n> --|--\n> b | c'],
    ]) {
      assert.equal(alertsToDivs(input), output);
    }
    // Two columns under one head are no table, nor is a line of another quote.
    for (const input of [
      '> [!NOTE]\n> --|--\n> a',
      '> [!NOTE]\n\n> |---|',
      '> [!NOTE]\n> a\n> |---|',
    ]) {
      assert.match(alertsToDivs(input), /^::: \{\.alert/);
    }
  });

  it('leaves a marker that is not the first text of its quote', () => {
    // Text on the website and on Canvas: the quote does not start with it.
    for (const input of [
      '> a\n> [!NOTE]\n> b',
      '> a\n>\n> [!NOTE]\n> b',
      '> ## Title\n> [!NOTE]\n> b',
      'text\n> a\n> [!NOTE]',
    ]) {
      assert.equal(alertsToDivs(input), input);
    }
  });

  it('converts one at the start of a quote that follows something else', () => {
    for (const [before, quote] of [
      ['text', '> [!NOTE]\n> b'],
      ['> a\n', '> [!NOTE]\n> b'],
      ['', '>\n> [!NOTE]\n> b'],
      ['```\n> code\n```', '> [!NOTE]\n> b'],
    ]) {
      const out = alertsToDivs(`${before}\n${quote}`);
      assert.ok(
        out.endsWith('::: {.alert .note}\nb\n:::'),
        JSON.stringify([before, out]),
      );
    }
  });

  // Under the parity bound: an alert on the website, which docs/limitations.md
  // says. No page of a course has one.
  it('leaves an alert in a quote or in a list item a quote', () => {
    for (const input of ['> > [!NOTE]\n> > b', '- > [!NOTE]\n  > b']) {
      assert.equal(alertsToDivs(input), input);
    }
  });

  it('leaves unknown alert kinds untouched', () => {
    const input = '> [!BOGUS]\n> x';
    assert.equal(alertsToDivs(input), input);
  });
});

describe('pipeTableLines', () => {
  // pandoc takes a line without a `|` for text, where the website reads a row.
  it('gives a line of a table a `|` at both ends where it has none', () => {
    for (const [input, output] of [
      ['a\n|---|\n| b |', '| a |\n|---|\n| b |'],
      ['a\n:--\nb', '| a |\n| :-- |\n| b |'],
      [
        '| a | b |\n|---|---|\n| 1 | 2 |\ntext right under it',
        '| a | b |\n|---|---|\n| 1 | 2 |\n| text right under it |',
      ],
      [
        'Text.\n\na\n|---|\nb\n\nMore.',
        'Text.\n\n| a |\n|---|\n| b |\n\nMore.',
      ],
      ['> a\n> |---|\n> b', '> | a |\n> |---|\n> | b |'],
      ['- a\n  |---|\n  b', '- | a |\n  |---|\n  | b |'],
      ['1. a\n   |---|\n   b', '1. | a |\n   |---|\n   | b |'],
      // A `|` the author escaped is a letter of the cell.
      ['| a |\n|---|\nb \\| c', '| a |\n|---|\n| b \\| c |'],
    ]) {
      assert.equal(pipeTableLines(input), output);
    }
  });

  it('leaves a line with a `|` in it, and what is no table', () => {
    for (const input of [
      'a | b\n--|--\n1 | 2',
      '| a |\n|---|\n`x|y`',
      'a\n---',
      '```\na\n|---|\nb\n```',
      '    a\n    |---|',
    ]) {
      assert.equal(pipeTableLines(input), input);
    }
  });

  // Under the parity bound: docs/limitations.md states both.
  it('leaves a table that starts inside a paragraph, which stays text in an export', () => {
    // A table on the website; pandoc starts none inside a paragraph.
    const inParagraph = 'Intro\na\n|---|\n| b |';
    assert.equal(pipeTableLines(inParagraph), inParagraph);
    // No table on the website: the line runs on from the quote.
    const runsOn = '> [!NOTE]\nb\n|---|';
    assert.equal(pipeTableLines(runsOn), runsOn);
  });
});

describe('shiftHeadings', () => {
  it('shifts heading levels by the given amount', () => {
    assert.equal(shiftHeadings('# A\n## B', 1), '## A\n### B');
  });

  it('clamps at level 6', () => {
    assert.equal(shiftHeadings('###### Deep', 2), '###### Deep');
  });

  it('clamps at level 1 for negative shifts', () => {
    assert.equal(shiftHeadings('## A', -5), '# A');
  });

  it('ignores hashes inside fenced code blocks', () => {
    const input = '```\n# not a heading\n```';
    assert.equal(shiftHeadings(input, 1), input);
  });

  it('ignores hashes inside a block of HTML', () => {
    const input = '<pre>\n# a comment\n\n# another\n</pre>';
    assert.equal(shiftHeadings(`${input}\n\n# A`, 1), `${input}\n\n## A`);
  });

  it('shifts a heading whose text is an inline code span', () => {
    assert.equal(shiftHeadings('## `void`', 1), '### `void`');
  });

  it('leaves a heading with no text alone', () => {
    assert.equal(shiftHeadings('## ', 1), '## ');
  });

  it('shifts a heading with a line under it as the same one with hashes', () => {
    for (const [md, shifted] of [
      ['Important\n=====\n\ntext', '## Important\n\ntext'],
      ['Second\n---', '### Second'],
      ['> Title\n> ====\n> text', '> ## Title\n> text'],
      ['- Title\n  ===', '- ## Title'],
      ['[^1]: x\n\n    Title\n    ===', '[^1]: x\n\n    ## Title'],
      // Text on several lines, with a break that shows and one that does not.
      ['One\ntwo  \nthree\\\nfour\n===', '## One two<br>three<br>four'],
      ['`a  \nb\\\nc`\n===', '## `a b\\ c`'],
      // At the end of a line with hashes these would close the heading.
      ['Why #\n===', '## Why \\#'],
    ]) {
      assert.equal(shiftHeadings(md, 1), shifted);
    }
  });

  it('shifts a heading in a quote, a list item and a footnote', () => {
    assert.equal(
      shiftHeadings('> # A\n\n- ## B\n\n   # C\n\n[^1]: # D', 1),
      '> ## A\n\n- ### B\n\n   ## C\n\n[^1]: ## D',
    );
  });

  it('leaves a line of signs that underlines no heading', () => {
    for (const md of [
      '```\nA\n===\n```',
      '    A\n    ===',
      '<pre>\nA\n===\n</pre>',
      'A\n\n---',
      '| a |\n|---|\n| b |',
      // The text runs on from the quote, or from the note, and the line too.
      '> A\n===',
      '[^1]: A\n===',
      '[^1]: A\nB\n---',
      'A\n[^1]: B\n===',
      '> - A\nB\n> C\n> ---',
    ]) {
      assert.equal(shiftHeadings(md, 1), md);
    }
  });

  it('is a no-op when shift is 0', () => {
    const input = '# A\n## B';
    assert.equal(shiftHeadings(input, 0), input);
  });
});

describe('rewriteImagePaths', () => {
  const courseDir = '/course';

  it('leaves the alt text of an image that is an unpublished file', () => {
    const images = new Map();
    const hiddenImages = new Set();
    const out = rewriteImagePaths(
      'See ![the map](../02-more/01-map.png "Map"), ![](../02-more/01-map.png) and ![b](02-b.png).',
      '01-mod/01-page.md',
      courseDir,
      images,
      {
        hidesFile: (file) => file === '02-more/01-map.png',
        hiddenImages,
      },
    );
    assert.equal(out, 'See the map,  and ![b](<course/01-mod/02-b.png>).');
    assert.deepEqual([...images.keys()], ['course/01-mod/02-b.png']);
    assert.deepEqual([...hiddenImages], ['02-more/01-map.png']);
  });

  it('leaves the alt text of an `<img>` that is an unpublished file', () => {
    const images = new Map();
    images.leftOut = [];
    const hiddenImages = new Set();
    const out = rewriteHtmlImages(
      '<img src="../02-more/01-map.png" alt="the map"> and <img src="02-b.png" alt="b">',
      '01-mod/01-page.md',
      courseDir,
      images,
      {
        hidesFile: (file) => file === '02-more/01-map.png',
        hiddenImages,
      },
    );
    assert.equal(
      out,
      '<img alt="the map"> and <img src="course/01-mod/02-b.png" alt="b">',
    );
    assert.deepEqual([...images.keys()], ['course/01-mod/02-b.png']);
    assert.deepEqual([...hiddenImages], ['02-more/01-map.png']);
    // It has a line of its own, and is not one left out for its path.
    assert.deepEqual(images.leftOut, []);
  });

  it('opens no folder for a backslash on Windows, as the website does not', () => {
    // `_files\a.png` is one name to the website, on every system. Windows
    // opens the folder `_files` for it, so an export there printed a picture
    // that the website does not have.
    const { sep } = path;
    path.sep = '\\';
    try {
      const images = new Map();
      const out =
        rewriteImagePaths(
          '![a](_files\\a.png) ![b](_files/b.png)',
          '01-mod/01-page.md',
          courseDir,
          images,
        ) +
        rewriteHtmlImages(
          '<img src="_files\\c.png">',
          '01-mod/01-page.md',
          courseDir,
          images,
        );
      assert.deepEqual(
        [...images.keys()],
        [
          'course/01-mod/_files%5Ca.png',
          'course/01-mod/_files/b.png',
          'course/01-mod/_files%5Cc.png',
        ],
      );
      assert.doesNotMatch(out, /_files\/[ac]\.png/);
    } finally {
      path.sep = sep;
    }
  });

  it('rewrites a relative image path to one from the project', () => {
    const out = rewriteImagePaths(
      '![alt](./_files/img.svg)',
      '01-mod/01-page.md',
      courseDir,
    );
    assert.equal(out, '![alt](<course/01-mod/_files/img.svg>)');
  });

  it('leaves a link behind an escaped exclamation mark as the link it is', () => {
    // `\!` is a `!` in the text, and the brackets after it link a file.
    const link = 'Download \\![the archive](_files/code.zip) here.';
    assert.equal(rewriteImagePaths(link, '01-mod/01-page.md', courseDir), link);
    // Two backslashes are one in the text, and the image is one again.
    assert.equal(
      rewriteImagePaths(
        '\\\\![alt](_files/a.png)',
        '01-mod/01-page.md',
        courseDir,
      ),
      '\\\\![alt](<course/01-mod/_files/a.png>)',
    );
  });

  it('writes nothing of the folder the project is in', () => {
    // What the markdown holds can end up in the document.
    const out = rewriteImagePaths(
      '![alt](_files/img.png)',
      '01-mod/01-page.md',
      '/Users/me/My Course/course',
    );
    assert.equal(out, '![alt](<course/01-mod/_files/img.png>)');
  });

  it('reads an angle-bracketed destination with a space whole', () => {
    const out = rewriteImagePaths(
      '![alt](<_files/my image.png>)',
      '01-mod/01-page.md',
      courseDir,
    );
    assert.equal(out, '![alt](<course/01-mod/_files/my image.png>)');
  });

  it('keeps the title, in each of its three spellings', () => {
    const abs = 'course/01-mod/_files/img.png';
    for (const title of ['"A title"', "'A title'", '(A title)']) {
      assert.equal(
        rewriteImagePaths(
          `![alt](_files/img.png ${title})`,
          '01-mod/01-page.md',
          courseDir,
        ),
        `![alt](<${abs}> "A title")`,
        title,
      );
    }
  });

  it('escapes a quote in the title it writes back', () => {
    const abs = 'course/01-mod/_files/img.png';
    assert.equal(
      rewriteImagePaths(
        `![alt](_files/img.png 'Say "hi"')`,
        '01-mod/01-page.md',
        courseDir,
      ),
      `![alt](<${abs}> "Say \\"hi\\"")`,
    );
  });

  it('keeps balanced parentheses in a bare filename', () => {
    const out = rewriteImagePaths(
      'Before ![alt](_files/diagram(1).png) after.',
      '01-mod/01-page.md',
      courseDir,
    );
    assert.equal(
      out,
      'Before ![alt](<course/01-mod/_files/diagram(1).png>) after.',
    );
  });

  it('decodes a percent escape for the file it points at', () => {
    const out = rewriteImagePaths(
      '![alt](_files/my%20image.png)',
      '01-mod/01-page.md',
      courseDir,
    );
    assert.equal(out, '![alt](<course/01-mod/_files/my image.png>)');
  });

  it('writes a literal percent sign as %25, which pandoc decodes back', () => {
    const out = rewriteImagePaths(
      '![alt](<_files/100%25 done.png>)',
      '01-mod/01-page.md',
      courseDir,
    );
    assert.equal(out, '![alt](<course/01-mod/_files/100%25 done.png>)');
  });

  it('writes a tab as %09, which pandoc would make spaces of', () => {
    for (const written of ['_files/a%09b.png', '<_files/a\tb.png>']) {
      const images = new PageImages();
      assert.equal(
        rewriteImagePaths(
          `![alt](${written})`,
          '01-mod/01-page.md',
          courseDir,
          images,
        ),
        `![alt](<${images.mark}course/01-mod/_files/a%09b.png>)`,
      );
      assert.deepEqual([...images.keys()], ['course/01-mod/_files/a\tb.png']);
    }
  });

  it('keeps the alt text, brackets and all', () => {
    const out = rewriteImagePaths(
      '![a [nested] alt](_files/img.png)',
      '01-mod/01-page.md',
      courseDir,
    );
    assert.equal(out, '![a [nested] alt](<course/01-mod/_files/img.png>)');
  });

  it('rewrites two images on one line independently', () => {
    const a = 'course/01-mod/_files/a.png';
    const b = 'course/01-mod/_files/b.png';
    assert.equal(
      rewriteImagePaths(
        '![a](_files/a.png) and ![b](_files/b.png "B")',
        '01-mod/01-page.md',
        courseDir,
      ),
      `![a](<${a}>) and ![b](<${b}> "B")`,
    );
  });

  it('leaves text that only looks like an image alone', () => {
    const input = '![not closed](_files/a.png and ![x] (y.png)';
    assert.equal(
      rewriteImagePaths(input, '01-mod/01-page.md', courseDir),
      input,
    );
  });

  it('leaves an address with a scheme or a host to the filter', () => {
    const input =
      '![a](https://x/y.png)\n![b](//x/y.png)\n![c](data:image/png;base64,AA==)' +
      '\n![d](http://x/y.png)\n![e](ftp://x/y.png)\n![f](blob:y.png)';
    assert.equal(
      rewriteImagePaths(input, '01-mod/01-page.md', courseDir),
      input,
    );
  });

  it('replaces an image given by an absolute path with its alt text', () => {
    for (const dest of [
      '/abs.png',
      '/course/01-mod/_files/a.png',
      '%2Fabs.png',
      'file:///abs.png',
      'FILE:abs.png',
      '<C:\\\\pics\\\\a.png>',
      'C:/pics/a.png',
      '<\\\\\\\\server\\\\share\\\\a.png>',
      '//?/C:/pics/a.png',
    ]) {
      assert.equal(
        rewriteImagePaths(`See ![b](${dest}).`, '01-mod/01-page.md', courseDir),
        'See b.',
        dest,
      );
    }
  });

  it('collects each local image it writes, and nothing else', () => {
    const images = new Map();
    rewriteImagePaths(
      '![a](_files/a%20b.png) ![b](/b.png) ![c](../../c.png) ![d](https://x/d.png)',
      '01-mod/01-page.md',
      courseDir,
      images,
    );
    assert.deepEqual(
      [...images],
      [
        [
          'course/01-mod/_files/a b.png',
          path.resolve('/course/01-mod/_files/a b.png'),
        ],
      ],
    );
  });

  it('replaces an image with a line break in its path with its alt text', () => {
    // The list of images has a path on each line, so what comes after the
    // break would be an image nobody approved.
    const images = new Map();
    const out = rewriteImagePaths(
      'See ![b](_files/x%0A/etc/secret.png) and ![c](_files/x%0D.png).',
      '01-mod/01-page.md',
      courseDir,
      images,
    );
    assert.equal(out, 'See b and c.');
    assert.equal(images.size, 0);
  });

  it('replaces an image outside course/ with its alt text', () => {
    assert.equal(
      rewriteImagePaths(
        'See ![the plan](../../sources/plan.png) here.',
        '01-mod/01-page.md',
        courseDir,
      ),
      'See the plan here.',
    );
  });

  it('reads an entity in an address or a title as the character it is', () => {
    const images = new PageImages();
    const out = rewriteImagePaths(
      '![a](_files/q&amp;a.png "Q&amp;A &#40;1&#x29;") ![b](_files/b&#46;png) ' +
        // Escaped, the entity is the text of the name.
        '![c](<_files/c\\&amp;d.png>)',
      '01-mod/01-page.md',
      courseDir,
      images,
    );
    assert.deepEqual(
      [...images.keys()],
      [
        'course/01-mod/_files/q&a.png',
        'course/01-mod/_files/b.png',
        'course/01-mod/_files/c&amp;d.png',
      ],
    );
    // And writes none that pandoc would read as one in its turn.
    assert.equal(
      out.replaceAll(images.mark, ''),
      '![a](<course/01-mod/_files/q%26a.png> "Q&amp;A (1)") ' +
        '![b](<course/01-mod/_files/b.png>) ' +
        '![c](<course/01-mod/_files/c%26amp;d.png>)',
    );
  });

  it('notes each image it leaves out, by page and by address as written', () => {
    const images = new PageImages();
    const page = '01-mod/01-page.md';
    rewriteImagePaths(
      '![a](/abs.png) ![b](../../plan.png "T") ![c](<file:///x y.png>) ' +
        '![d](_files/in.png) ![e](https://e.org/a.png) `![f](/code.png)`',
      page,
      courseDir,
      images,
    );
    rewriteHtmlImages(
      '<img src="/tag.png" alt="g"> <img src="_files/in.png"> <img alt="none">',
      page,
      courseDir,
      images,
    );
    assert.deepEqual(images.leftOut, [
      { page, address: '/abs.png' },
      { page, address: '../../plan.png' },
      { page, address: 'file:///x y.png' },
      { page, address: '/tag.png' },
    ]);
  });

  it('does not rewrite images inside code', () => {
    const input = '```\n![a](./_files/img.svg)\n```';
    assert.equal(
      rewriteImagePaths(input, '01-mod/01-page.md', courseDir),
      input,
    );
  });
});

describe('rewriteCrossLinks', () => {
  const anchorFor = (p) =>
    'item-' + p.replace(/[^a-z0-9]+/gi, '-').toLowerCase();

  it('rewrites a link to an included item as an internal anchor', () => {
    const ctx = {
      includedPaths: new Set(['01-mod/02-other.md']),
      anchorFor,
    };
    const out = rewriteCrossLinks(
      '[Other](02-other.md)',
      '01-mod/01-page.md',
      ctx,
    );
    assert.equal(out, `[Other](#${anchorFor('01-mod/02-other.md')})`);
  });

  it('unlinks a link to a folder of the course, which has no page here', (t) => {
    const courseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-folders-'));
    t.after(() => fs.rmSync(courseDir, { recursive: true, force: true }));
    for (const folder of ['01-mod/_files', 'extra']) {
      fs.mkdirSync(path.join(courseDir, folder), { recursive: true });
    }
    fs.writeFileSync(path.join(courseDir, '01-mod', '_files', 'a.pdf'), 'A');
    const ctx = { includedPaths: new Set(), anchorFor, courseDir };
    assert.equal(
      rewriteCrossLinks(
        '[home](../), [up](..), [extra](../extra/#x), [bare](../extra), ' +
          '[here](.) and [own](./ "Title")',
        '01-mod/01-page.md',
        ctx,
      ),
      'home, up, extra, bare, here and own',
    );
    // A file, a folder that is not there and an address from the root of the
    // website that is not its home page are not this rule's: they stay as they
    // are written.
    const kept =
      '[file](_files/a.pdf), [gone](../gone/), ![root](/) and [site](/extra/)';
    assert.equal(rewriteCrossLinks(kept, '01-mod/01-page.md', ctx), kept);
  });

  it('unlinks a file outside the course, on paper or behind a symbolic link', () => {
    const root = tempDir('cw-outside-');
    const courseDir = path.join(root, 'course');
    fs.mkdirSync(path.join(courseDir, '01-mod'), { recursive: true });
    fs.mkdirSync(path.join(root, 'sources'));
    fs.writeFileSync(path.join(root, 'sources', 'key.pdf'), 'Key');
    fs.symlinkSync(
      path.join(root, 'sources'),
      path.join(courseDir, '01-mod', '_files'),
      'junction',
    );
    assert.equal(
      rewriteCrossLinks(
        '[a](../../sources/key.pdf), [b](_files/key.pdf#page=2), ' +
          '[c](../../sources/) and [d](a.zip)',
        '01-mod/01-page.md',
        { includedPaths: new Set(), anchorFor, courseDir },
      ),
      'a, b, c and [d](a.zip)',
    );
  });

  it('unlinks the home page of the website, by its address there', () => {
    const ctx = { includedPaths: new Set(), anchorFor };
    assert.equal(
      rewriteCrossLinks('[home](/) and [top](/#x "T")', '01-mod/01-a.md', ctx),
      'home and top',
    );
  });

  it('unlinks a tag to what only the website has a page for', (t) => {
    const courseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-tags-'));
    t.after(() => fs.rmSync(courseDir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(courseDir, '01-mod'));
    fs.mkdirSync(path.join(courseDir, 'extra'));
    fs.writeFileSync(path.join(courseDir, 'index.md'), '# Home\n');
    const ctx = { includedPaths: new Set(), anchorFor, courseDir };
    assert.equal(
      rewriteCrossLinks(
        '<a href="/">home</a>, <A class="b" HREF=../extra/>**extra**</A >, ' +
          '<a href=\'02-tabs.mdx\' target="_blank">tabs</a>, ' +
          '<a href="../index.md">index</a>',
        '01-mod/01-page.md',
        ctx,
      ),
      'home, **extra**, tabs, index',
    );
    const kept =
      '<a href="https://example.org/">web</a>, <a id="here"></a>, ' +
      '<a href="_files/a.pdf">file</a>, `<a href="/">code</a>`, ' +
      '<!-- <a href="/">note</a> -->';
    assert.equal(rewriteCrossLinks(kept, '01-mod/01-page.md', ctx), kept);
    // A name no disk can hold is no folder: asking for it is an error of the
    // system, and no reason to stop the export.
    const long = `[long](${'x'.repeat(300)})`;
    assert.equal(rewriteCrossLinks(long, '01-mod/01-page.md', ctx), long);
  });

  it('unlinks a link to an excluded item', () => {
    const ctx = { includedPaths: new Set(), anchorFor };
    const out = rewriteCrossLinks('[Gone](99-x.md)', '01-mod/01-page.md', ctx);
    assert.equal(out, 'Gone');
  });

  it('reads a target with a title or in angle brackets', () => {
    const ctx = {
      includedPaths: new Set(['01-mod/02-other.md', '01-mod/03 c.md']),
      anchorFor,
    };
    assert.equal(
      rewriteCrossLinks(
        '[a](02-other.md "Title"), [b](<03 c.md>) and [c](<99-x.md> "Title")',
        '01-mod/01-page.md',
        ctx,
      ),
      '[a](#item-01-mod-02-other-md), [b](#item-01-mod-03-c-md) and c',
    );
  });

  it('reads a title with a parenthesis in it, and one in parentheses', () => {
    const ctx = { includedPaths: new Set(['01-mod/02-other.md']), anchorFor };
    // Each of these left a `)` or half its title in the text.
    for (const target of [
      '02-other.md (Title)',
      '<02-other.md> (Title)',
      '02-other.md "a (b) c"',
      "02-other.md 'a ) b'",
      '02-other.md\n  "On the next line"',
    ]) {
      assert.equal(
        rewriteCrossLinks(
          `See [a](${target}) and on.`,
          '01-mod/01-page.md',
          ctx,
        ),
        'See [a](#item-01-mod-02-other-md) and on.',
        target,
      );
      assert.equal(
        rewriteCrossLinks(
          `See [a](${target.replace('02-other', '99-x')}) and on.`,
          '01-mod/01-page.md',
          ctx,
        ),
        'See a and on.',
        target,
      );
    }
  });

  it('reads an entity in the address as the character it is', () => {
    const ctx = { includedPaths: new Set(['01-mod/02-other.md']), anchorFor };
    assert.equal(
      rewriteCrossLinks(
        '[a](02-other&#46;md) [b](02&#45;other.md "T") [c](02-other&period;md)',
        '01-mod/01-page.md',
        ctx,
      ),
      '[a](#item-01-mod-02-other-md) [b](#item-01-mod-02-other-md) ' +
        '[c](#item-01-mod-02-other-md)',
    );
  });

  it('reads a text with brackets or an image in it', () => {
    const ctx = { includedPaths: new Set(['01-mod/02-other.md']), anchorFor };
    for (const text of [
      'a [b] c',
      '![Alt](<course/01-mod/_files/a.png>)',
      '`]`',
    ]) {
      assert.equal(
        rewriteCrossLinks(`[${text}](02-other.md)`, '01-mod/01-page.md', ctx),
        `[${text}](#item-01-mod-02-other-md)`,
        text,
      );
      assert.equal(
        rewriteCrossLinks(`[${text}](99-x.md)`, '01-mod/01-page.md', ctx),
        text,
      );
    }
    // An image is no link, whatever it shows.
    const image = '![Alt](02-other.md) \\[no link](02-other.md)';
    assert.equal(rewriteCrossLinks(image, '01-mod/01-page.md', ctx), image);
  });

  it('adds a Canvas footnote when the excluded target is synced', () => {
    const ctx = {
      includedPaths: new Set(),
      anchorFor,
      linkMap: new Map([
        ['01-mod/99-x.md', { canvasType: 'page', canvasId: 'x-slug' }],
      ]),
      courseId: 42,
    };
    const out = rewriteCrossLinks('[X](99-x.md)', '01-mod/01-page.md', ctx);
    assert.equal(
      out,
      'X[^online:/courses/42/pages/x-slug]\n\n[^online:/courses/42/pages/x-slug]: Online: /courses/42/pages/x-slug',
    );
  });

  it('footnotes a discussion target with its discussion_topics URL', () => {
    const ctx = {
      includedPaths: new Set(),
      anchorFor,
      linkMap: new Map([
        ['01-mod/99-x.md', { canvasType: 'discussion', canvasId: 77 }],
      ]),
      courseId: 42,
    };
    const out = rewriteCrossLinks('[X](99-x.md)', '01-mod/01-page.md', ctx);
    assert.equal(
      out,
      'X[^online:/courses/42/discussion_topics/77]\n\n[^online:/courses/42/discussion_topics/77]: Online: /courses/42/discussion_topics/77',
    );
  });

  it('footnotes an assignment target with its assignments URL', () => {
    const ctx = {
      includedPaths: new Set(),
      anchorFor,
      linkMap: new Map([
        ['01-mod/99-x.md', { canvasType: 'assignment', canvasId: 300 }],
      ]),
      courseId: 42,
    };
    const out = rewriteCrossLinks('[X](99-x.md)', '01-mod/01-page.md', ctx);
    assert.equal(
      out,
      'X[^online:/courses/42/assignments/300]\n\n[^online:/courses/42/assignments/300]: Online: /courses/42/assignments/300',
    );
  });

  it('uses ctx.onlineLabel as the footnote prefix', () => {
    const ctx = {
      includedPaths: new Set(),
      anchorFor,
      linkMap: new Map([
        ['01-mod/99-x.md', { canvasType: 'page', canvasId: 'x-slug' }],
      ]),
      courseId: 42,
      onlineLabel: 'Zie online:',
    };
    const out = rewriteCrossLinks('[X](99-x.md)', '01-mod/01-page.md', ctx);
    assert.equal(
      out,
      'X[^online:/courses/42/pages/x-slug]\n\n[^online:/courses/42/pages/x-slug]: Zie online: /courses/42/pages/x-slug',
    );
  });

  it('leaves external and non-md links untouched', () => {
    const ctx = { includedPaths: new Set(), anchorFor };
    const input = '[web](https://x.com) and [file](./_files/a.zip)';
    assert.equal(rewriteCrossLinks(input, '01-mod/01-page.md', ctx), input);
  });
});

describe('scopeNotes', () => {
  const scoped = (md) => scopeNotes(md, '01-a/02 open.md');

  it('leaves a page without a note of its own as it is', () => {
    const md = 'A [^1] and [docs].\n\n```\n[^1]: x\n```\n\n[docs]: /d';
    assert.equal(scoped(md), md);
  });

  it('renames a footnote, in the text and at its definition', () => {
    assert.equal(
      scoped(
        'One.[^1] Two.[^Long-Name]\n\n[^1]: First.\n    More.\n\n[^long-name]: Second.',
      ),
      'One.[^01-a/02%20open.md:1] Two.[^01-a/02%20open.md:long-name]\n\n' +
        '[^01-a/02%20open.md:1]: First.\n    More.\n\n' +
        '[^01-a/02%20open.md:long-name]: Second.',
    );
  });

  it('leaves a footnote marker the page does not define', () => {
    assert.equal(
      scoped('One.[^1] Two.[^2] `[^1]`\n\n[^1]: First.'),
      'One.[^01-a/02%20open.md:1] Two.[^2] `[^1]`\n\n[^01-a/02%20open.md:1]: First.',
    );
  });
});

describe('preprocessItem', () => {
  const item = { relativePath: '01-a/02-open.md' };
  const ctx = { courseDir: '/course', includedPaths: new Set() };

  it('closes the fence a page leaves open, so that the next page is not in it', () => {
    // The website shows such a page as its author meant it: the code runs to
    // the end of the page. In one document it ran on over the heading of the
    // next page, up to the first fence there.
    assert.equal(
      preprocessItem('Run this:\n\n```bash\nnpm start\n', item, ctx),
      'Run this:\n\n```bash\nnpm start\n```',
    );
    // In an alert, where the quote ended it, it took the end of the alert in.
    assert.equal(
      preprocessItem(
        '> [!NOTE]\n> Run this:\n>\n> ```bash\n> npm start\n\nText.\n',
        item,
        ctx,
      ),
      '::: {.alert .note}\nRun this:\n\n```bash\nnpm start\n```\n:::\n\nText.',
    );
  });

  it('closes the HTML a page leaves open as well', () => {
    assert.equal(
      preprocessItem('<pre>\nnpm start\n', item, ctx),
      '<pre>\nnpm start\n</pre>',
    );
    assert.equal(
      preprocessItem('> [!NOTE]\n> <!-- a note\n\nText.\n', item, ctx),
      '::: {.alert .note}\n<!-- a note\n-->\n:::\n\nText.',
    );
  });

  it('ends a comment where the website does, below the quote it starts in', () => {
    // An image in the rest of the comment is none of the document.
    assert.equal(
      preprocessItem(
        '> A\n> <!-- note\n\n![x](_files/x.png) more -->\n\nText.\n',
        item,
        ctx,
      ),
      '> A\n> <!-- note\n\nText.',
    );
  });

  it('hands pandoc a table of one column with a `|` in each line', () => {
    assert.equal(
      preprocessItem('Name\n|---|\n| Ada |\nGrace\n', item, ctx),
      '| Name |\n|---|\n| Ada |\n| Grace |',
    );
  });

  it('keeps the note of a link out of the block a page leaves open', () => {
    const linked = {
      ...ctx,
      courseId: 42,
      linkMap: new Map([
        ['01-a/03-b.md', { canvasType: 'page', canvasId: 'b' }],
      ]),
    };
    const url = '/courses/42/pages/b';
    for (const [open, end] of [
      ['```js', '```'],
      ['<pre>', '</pre>'],
    ]) {
      assert.equal(
        preprocessItem(`[b](03-b.md)\n\n${open}\ncode\n`, item, linked),
        `b[^online:${url}]\n\n${open}\ncode\n${end}\n\n[^online:${url}]: Online: ${url}`,
      );
    }
  });

  it('gives the body without its frontmatter', () => {
    assert.equal(
      preprocessItem('---\ntitle: Open\n---\n\nBody.\n', item, ctx),
      'Body.',
    );
  });

  it('keeps the indentation of a page that opens with an indented code block', () => {
    // Trimmed like the blank lines around it, the code became a paragraph.
    assert.equal(
      preprocessItem(
        '---\ntitle: Open\n---\n\n    $ ls -l\n    total 0\n\nText.\n\n',
        item,
        ctx,
      ),
      '    $ ls -l\n    total 0\n\nText.',
    );
  });

  it('follows a reference whose address is on the line after its label', () => {
    const images = new Map();
    assert.equal(
      preprocessItem(
        '[go][r], [out] and ![b][i]\n\n[r]:\n01-first.md\n[out]:\n  99-x.md\n[i]:\n  _files/a.png\n  "T"',
        item,
        {
          ...ctx,
          includedPaths: new Set(['01-a/01-first.md']),
          anchorFor: () => 'sec-first',
          images,
        },
      ),
      '[go](#sec-first), out and ![b](<course/01-a/_files/a.png> "T")',
    );
    assert.deepEqual([...images.keys()], ['course/01-a/_files/a.png']);
  });

  describe('of what the website prints as typed', () => {
    const typed =
      '[go](01-first.md) [out](99-x.md) ![b](_files/a.png) [p] ![pic] [^1] \\~';
    const end = '\n\n[p]: 01-first.md\n[pic]: _files/a.png\n[^1]: A note.';
    const full = {
      ...ctx,
      includedPaths: new Set(['01-a/01-first.md']),
      anchorFor: () => 'sec-first',
      headingShift: 1,
    };
    const run = (md) => preprocessItem(`${md}${end}`, item, full);
    const note = '[^01-a/02-open.md:1]';
    const read =
      '[go](#sec-first) out ![b](<course/01-a/_files/a.png>) [p](#sec-first) ' +
      `![pic](<course/01-a/_files/a.png>) ${note} \\~<!---->`;

    for (const [name, wrap] of Object.entries({
      'a line in a block of HTML': (text) => `<div>\n${text}\n</div>`,
      'a line between its tags': (text) => `<p><b>${text}</b></p>`,
      'the value of an attribute': (text) => `A <i title="${text}">b</i>.`,
      'a comment': (text) => `A <!-- ${text} --> b.`,
      'an indented block': (text) => `A.\n\n    ${text}`,
      'a fence in a quote': (text) => `> \`\`\`\n> ${text}\n> \`\`\``,
      'a fence on the line of a list marker': (text) =>
        `- \`\`\`\n  ${text}\n  \`\`\``,
      'an indented block in a list': (text) => `- A\n\n      ${text}`,
    })) {
      it(`leaves ${name} alone, and reads on after it`, () => {
        assert.equal(
          run(`${wrap(typed)}\n\n${typed}`),
          `${wrap(typed)}\n\n${read}\n\n${note}: A note.`,
        );
      });
    }

    it('reads what stands between two tags in a line of text', () => {
      assert.equal(
        run(`A <span>${typed}</span>.`),
        `A <span>${read}</span>.\n\n${note}: A note.`,
      );
    });
  });

  it('reads an empty item of a list in a list as pandoc does, not as the website', () => {
    // Behind a block of code the website reads `- -` as an item with a hyphen,
    // so the HTML under it goes on to the last line, link and all. In
    // docs/limitations.md; this holds what an export does with it today.
    const page = '\tcode\n- - \n\t</details>\n\ttext\n  | a | [b](02-b.md) |';
    const read = (includedPaths) =>
      preprocessItem(
        page,
        { relativePath: '01-mod/01-a.md' },
        { courseDir: '/x', includedPaths, anchorFor: () => 'sec-b' },
      );
    assert.equal(
      read(new Set(['01-mod/02-b.md'])),
      page.replace('02-b.md', '#sec-b'),
    );
    // And no link to a page that is not in the document.
    assert.equal(read(new Set()), page.replace('[b](02-b.md)', 'b'));
  });

  it('reads some lines without the sign of their quote in a way of its own', () => {
    // Pages only a fuzz wrote, in docs/limitations.md: this holds what an
    // export makes of them today, and that none of them stops it.
    for (const [page, out] of [
      // Code on the website, and a link in the document.
      [
        '> - a\n>     [r]:\n>   >\n  [r]:\n>     [b](02-b.md)',
        '> - a\n>     [r]:\n>   >\n  [r]:\n>     [b](#sec-b)',
      ],
      // A link on the website, and text in the document.
      ['[r]\n>[a]:\n[c]:\n>>[r]:02-b.md', '[r]\n>\n>>[r]:02-b.md'],
      // Text on the website, and definitions to an export, which go.
      ['text\n> -\n[r]: x\n\t[n]: [b](02-b.md)', 'text\n> -'],
      // HTML up to the last line on the website, so the fence is one too many.
      ['> ===\n</pre>\n  </pre>\n```', '> ===\n</pre>\n  </pre>\n```\n```'],
      // As is this one, for the capital.
      ['text\n<Pre>\n~~~', 'text\n<Pre>\n~~~\n~~~'],
      // A link in an item of a list on the website, whose marker stands alone
      // right under a definition that is indented by four and says a label
      // again: the definition is text with the link in the document, and the
      // text of the item has none.
      [
        ' [r]: 02-b.md\n    [r]: 02-b.md\n-\n    [r] text',
        ' [//]: # ""\n    [r](#sec-b): 02-b.md\n-\n    [r] text',
      ],
    ]) {
      const read = preprocessItem(
        page,
        { relativePath: '01-mod/01-a.md' },
        {
          courseDir: '/x',
          includedPaths: new Set(['01-mod/02-b.md']),
          anchorFor: () => 'sec-b',
        },
      );
      assert.equal(read, out);
    }
    // And a line of text that is no heading on the website is one to an
    // export: the address of a label, and a line of a note under an item.
    for (const [page, out] of [
      ['- [l]:\n=\n===', '- [l]:\n## ='],
      ['> - [^n]: x\nplain\n> plain\n>-', '> - [^n]: x\nplain\n> ### plain'],
    ]) {
      assert.equal(shiftHeadings(page, 1), out);
    }
  });

  it('follows a reference to an image and to a page as an inline one', () => {
    const images = new Map();
    const out = preprocessItem(
      '![A][pic], ![pic] and ![Out][out]. [One][p], [p][] and [gone].\n\n' +
        '[pic]: _files/a%20b.png "Title"\n[out]: ../../secret.png\n' +
        '[p]: 01-first.md\n[gone]: 99-x.md\n',
      item,
      {
        courseDir: '/course',
        includedPaths: new Set(['01-a/01-first.md']),
        anchorFor: () => 'sec-first',
        images,
      },
    );
    const a = '(<course/01-a/_files/a b.png> "Title")';
    assert.equal(
      out,
      `![A]${a}, ![pic]${a} and Out. [One](#sec-first), [p](#sec-first) and gone.`,
    );
    assert.deepEqual([...images.keys()], ['course/01-a/_files/a b.png']);
  });

  it('refuses an item whose frontmatter does not parse, by its name', () => {
    assert.throws(
      () => preprocessItem('---\ntitle: "Open\n---\n\nBody.\n', item, ctx),
      (err) =>
        err.name === 'FrontmatterYamlError' &&
        /^course\/01-a\/02-open\.md:2: the frontmatter is not valid YAML \(unexpected end of the stream[^\n]*\)\. /.test(
          err.message,
        ),
    );
    assert.throws(
      () => preprocessItem('---js\n{}\n---\n\nBody.\n', item, ctx),
      (err) =>
        err.name === 'FrontmatterLanguageError' &&
        /^course\/01-a\/02-open\.md: the frontmatter block opens with "---js"/.test(
          err.message,
        ),
    );
  });
});
