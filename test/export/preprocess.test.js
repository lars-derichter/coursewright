const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const {
  alertsToDivs,
  shiftHeadings,
  rewriteImagePaths,
  rewriteCrossLinks,
  scopeLabels,
  preprocessItem,
} = require('../../lib/export/preprocess');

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

  it('leaves unknown alert kinds untouched', () => {
    const input = '> [!BOGUS]\n> x';
    assert.equal(alertsToDivs(input), input);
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

  it('shifts a heading whose text is an inline code span', () => {
    assert.equal(shiftHeadings('## `void`', 1), '### `void`');
  });

  it('leaves a heading with no text alone', () => {
    assert.equal(shiftHeadings('## ', 1), '## ');
  });

  it('is a no-op when shift is 0', () => {
    const input = '# A\n## B';
    assert.equal(shiftHeadings(input, 0), input);
  });
});

describe('rewriteImagePaths', () => {
  const courseDir = '/course';
  // The destination is written with forward slashes on every platform:
  // pandoc reads a backslash in a link destination as an escape.
  const pandocPath = (p) => path.resolve(p).split(path.sep).join('/');

  it('rewrites a relative image path to an absolute path', () => {
    const out = rewriteImagePaths(
      '![alt](./_files/img.svg)',
      '01-mod/01-page.md',
      courseDir,
    );
    assert.equal(
      out,
      `![alt](<${pandocPath('/course/01-mod/_files/img.svg')}>)`,
    );
  });

  it('keeps a project folder with a space in one destination', () => {
    // A bare destination ends at the first space, so pandoc used to read
    // `/Users/me/My` as the path and the rest as a broken title.
    const out = rewriteImagePaths(
      '![alt](_files/img.png)',
      '01-mod/01-page.md',
      '/Users/me/My Course/course',
    );
    assert.equal(
      out,
      `![alt](<${pandocPath('/Users/me/My Course/course/01-mod/_files/img.png')}>)`,
    );
  });

  it('reads an angle-bracketed destination with a space whole', () => {
    const out = rewriteImagePaths(
      '![alt](<_files/my image.png>)',
      '01-mod/01-page.md',
      courseDir,
    );
    assert.equal(
      out,
      `![alt](<${pandocPath('/course/01-mod/_files/my image.png')}>)`,
    );
  });

  it('keeps the title, in each of its three spellings', () => {
    const abs = pandocPath('/course/01-mod/_files/img.png');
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
    const abs = pandocPath('/course/01-mod/_files/img.png');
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
      `Before ![alt](<${pandocPath('/course/01-mod/_files/diagram(1).png')}>) after.`,
    );
  });

  it('decodes a percent escape for the file it points at', () => {
    const out = rewriteImagePaths(
      '![alt](_files/my%20image.png)',
      '01-mod/01-page.md',
      courseDir,
    );
    assert.equal(
      out,
      `![alt](<${pandocPath('/course/01-mod/_files/my image.png')}>)`,
    );
  });

  it('writes a literal percent sign as %25, which pandoc decodes back', () => {
    const out = rewriteImagePaths(
      '![alt](<_files/100%25 done.png>)',
      '01-mod/01-page.md',
      courseDir,
    );
    assert.equal(
      out,
      `![alt](<${pandocPath('/course/01-mod/_files/100%25 done.png')}>)`,
    );
  });

  it('keeps the alt text, brackets and all', () => {
    const out = rewriteImagePaths(
      '![a [nested] alt](_files/img.png)',
      '01-mod/01-page.md',
      courseDir,
    );
    assert.equal(
      out,
      `![a [nested] alt](<${pandocPath('/course/01-mod/_files/img.png')}>)`,
    );
  });

  it('rewrites two images on one line independently', () => {
    const a = pandocPath('/course/01-mod/_files/a.png');
    const b = pandocPath('/course/01-mod/_files/b.png');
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

  it('leaves web addresses and data: urls untouched', () => {
    const input =
      '![a](https://x/y.png)\n![b](//x/y.png)\n![c](data:image/png;base64,AA==)';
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
    const approved = new Set();
    rewriteImagePaths(
      '![a](_files/a%20b.png) ![b](/b.png) ![c](../../c.png) ![d](https://x/d.png)',
      '01-mod/01-page.md',
      courseDir,
      approved,
    );
    assert.deepEqual(
      [...approved],
      [path.resolve('/course/01-mod/_files/a b.png')],
    );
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

  it('unlinks a link to an excluded item', () => {
    const ctx = { includedPaths: new Set(), anchorFor };
    const out = rewriteCrossLinks('[Gone](99-x.md)', '01-mod/01-page.md', ctx);
    assert.equal(out, 'Gone');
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

describe('scopeLabels', () => {
  const scoped = (md) => scopeLabels(md, '01-a/02 open.md');

  it('leaves a page without a definition as it is', () => {
    const md =
      'A [^1] and [docs] and [text][docs] and ![pic][p].\n\n- [x] done';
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
      scoped('One.[^1] Two.[^2]\n\n[^1]: First.'),
      'One.[^01-a/02%20open.md:1] Two.[^2]\n\n[^01-a/02%20open.md:1]: First.',
    );
  });

  it('points every form of a reference at a definition of its own', () => {
    assert.equal(
      scoped(
        'A [full text][Docs], a [docs][], a [docs] and an ![image][pic]:\n' +
          'and [text over\ntwo lines][docs].\n\n' +
          '[docs]: https://example.com/docs "Title"\n' +
          '[PIC]: <_files/a b.png>',
      ),
      'A [full text][01-a/02%20open.md:docs], a [docs][01-a/02%20open.md:docs], ' +
        'a [docs][01-a/02%20open.md:docs] and an ![image][01-a/02%20open.md:pic]:\n' +
        'and [text over\ntwo lines][01-a/02%20open.md:docs].\n\n' +
        '[docs]: https://example.com/docs "Title"\n' +
        '[01-a/02%20open.md:docs]: https://example.com/docs "Title"\n' +
        '[PIC]: <_files/a b.png>\n' +
        '[01-a/02%20open.md:pic]: <_files/a b.png>',
    );
  });

  it('leaves code, an inline link, an escaped bracket and a task alone', () => {
    const body =
      'See `[docs]`, [docs](https://example.com), \\[docs] and [other][].\n\n' +
      '```\n[docs]\n[^1]\n```\n\n- [x] done\n- [ ] open\n\n';
    const definitions =
      '[docs]: https://example.com/docs\n[x]: https://example.com/x';
    assert.equal(
      scoped(body + definitions),
      body +
        '[docs]: https://example.com/docs\n' +
        '[01-a/02%20open.md:docs]: https://example.com/docs\n' +
        '[x]: https://example.com/x\n' +
        '[01-a/02%20open.md:x]: https://example.com/x',
    );
  });

  it('leaves a reference it cannot read to the definition as written', () => {
    // Brackets in the text: the original definition is still there for it.
    const md =
      'See [the [inner] text][docs].\n\n[docs]: https://example.com/docs';
    assert.equal(
      scoped(md),
      `${md}\n[01-a/02%20open.md:docs]: https://example.com/docs`,
    );
  });

  it('keeps a code span in the text of a reference', () => {
    assert.equal(
      scoped(
        'See [the `a]b` page][docs] and [`docs`].\n\n[docs]: /d\n[`docs`]: /c',
      ),
      'See [the `a]b` page][01-a/02%20open.md:docs] and ' +
        '[`docs`][01-a/02%20open.md:`docs`].\n\n' +
        '[docs]: /d\n[01-a/02%20open.md:docs]: /d\n' +
        '[`docs`]: /c\n[01-a/02%20open.md:`docs`]: /c',
    );
  });

  it('leaves a definition in a quote, which it does not read, whole', () => {
    const md =
      '> [docs]: https://example.com/first\n\n[docs]: https://example.com/2';
    assert.equal(
      scoped(md),
      `${md}\n[01-a/02%20open.md:docs]: https://example.com/2`,
    );
  });

  it('takes no line for a definition that markdown does not', () => {
    for (const md of [
      'See [Note].\n\n[Note]: this is important',
      'See [docs].\n\nA line of text\n[docs]: https://example.com/docs',
      'See [docs].\n\n[docs]: https://example.com/a(b',
      'See [docs].\n\n    [docs]: https://example.com/docs',
    ]) {
      assert.equal(scoped(md), md);
    }
  });
});

describe('preprocessItem', () => {
  const item = { relativePath: '01-a/02-open.md' };
  const ctx = { courseDir: '/course', includedPaths: new Set() };

  it('gives the body without its frontmatter', () => {
    assert.equal(
      preprocessItem('---\ntitle: Open\n---\n\nBody.\n', item, ctx),
      'Body.',
    );
  });

  it('refuses an item whose frontmatter does not parse, by its name', () => {
    assert.throws(
      () => preprocessItem('---\ntitle: "Open\n---\n\nBody.\n', item, ctx),
      (err) =>
        err.name === 'FrontmatterYamlError' &&
        /^course\/01-a\/02-open\.md: the frontmatter is not valid YAML \(unexpected end of the stream[^\n]*\)\. /.test(
          err.message,
        ),
    );
    assert.throws(
      () => preprocessItem('---js\n{}\n---\n\nBody.\n', item, ctx),
      (err) =>
        err.name === 'RefusalError' &&
        /^course\/01-a\/02-open\.md: the frontmatter block opens with "---js"/.test(
          err.message,
        ),
    );
  });
});
