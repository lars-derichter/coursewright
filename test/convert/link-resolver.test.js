const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const {
  buildLinkMap,
  resolveRelativeLink,
  resolveCanvasLink,
  extractFileReferences,
  replaceOutsideCode,
  buildFileMap,
  canvasFileIdsIn,
  canvasItemUrl,
  isForeignHref,
} = require('../../lib/convert/link-resolver');
const { markdownToHtml } = require('../../lib/convert/markdown-to-html');
const { htmlToMarkdown } = require('../../lib/convert/html-to-markdown');

// --- Fixtures ---

const SYNC_DATA = {
  course_id: 42,
  modules: {
    '01-intro': {
      canvas_module_id: 101,
      items: {
        '01-intro/01-welcome.md': {
          canvas_type: 'page',
          canvas_id: 100,
          page_url: 'welcome',
        },
        '01-intro/02-setup.md': {
          canvas_type: 'page',
          canvas_id: 200,
          page_url: 'setup',
        },
        // Deliberately filed under 01-intro while its path says otherwise: the
        // map is built from the row keys, and the module it sits in is not
        // supposed to matter to it.
        '02-advanced/01-deep-dive.md': {
          canvas_type: 'assignment',
          canvas_id: 300,
        },
        '01-intro/03-debate.md': {
          canvas_type: 'discussion',
          canvas_id: 77,
        },
        '01-intro/04-check.md': { canvas_type: 'quiz', canvas_id: 88 },
      },
    },
  },
  files: {
    '01-intro/_files/diagram.png': {
      canvas_file_id: 500,
      canvas_url: 'https://canvas.example.com/courses/42/files/500/preview',
    },
  },
};

// --- buildLinkMap ---

describe('buildLinkMap', () => {
  it('builds forward and reverse maps from sync data', () => {
    const { relativeToCanvas, canvasToRelative } = buildLinkMap(SYNC_DATA);

    // Forward: relative path -> canvas info
    assert.deepEqual(relativeToCanvas.get('01-intro/01-welcome.md'), {
      canvasType: 'page',
      canvasId: 'welcome',
    });
    assert.deepEqual(relativeToCanvas.get('02-advanced/01-deep-dive.md'), {
      canvasType: 'assignment',
      canvasId: 300,
    });

    // Reverse: canvas URL path -> relative path
    assert.equal(
      canvasToRelative.get('/courses/42/pages/welcome'),
      '01-intro/01-welcome.md',
    );
    assert.equal(
      canvasToRelative.get('/courses/42/assignments/300'),
      '02-advanced/01-deep-dive.md',
    );
  });

  it('maps a discussion to a discussion_topics URL', () => {
    const { relativeToCanvas, canvasToRelative } = buildLinkMap(SYNC_DATA);

    assert.deepEqual(relativeToCanvas.get('01-intro/03-debate.md'), {
      canvasType: 'discussion',
      canvasId: 77,
    });
    assert.equal(
      canvasToRelative.get('/courses/42/discussion_topics/77'),
      '01-intro/03-debate.md',
    );
    assert.equal(canvasToRelative.get('/courses/42/pages/77'), undefined);
  });

  it('maps a quiz to a quizzes URL', () => {
    const { relativeToCanvas, canvasToRelative } = buildLinkMap(SYNC_DATA);

    assert.deepEqual(relativeToCanvas.get('01-intro/04-check.md'), {
      canvasType: 'quiz',
      canvasId: 88,
    });
    assert.equal(
      canvasToRelative.get('/courses/42/quizzes/88'),
      '01-intro/04-check.md',
    );
    // The page fallback would collide with a real page whose numeric id is 88.
    assert.equal(canvasToRelative.get('/courses/42/pages/88'), undefined);
  });

  it('skips items without canvas_id', () => {
    const syncData = {
      course_id: 1,
      modules: {
        '01-mod': { items: { '01-mod/file.md': { canvas_type: 'page' } } },
      },
    };
    const { relativeToCanvas } = buildLinkMap(syncData);
    assert.equal(relativeToCanvas.size, 0);
  });

  it('handles empty sync data', () => {
    const { relativeToCanvas, canvasToRelative } = buildLinkMap({
      course_id: 1,
    });
    assert.equal(relativeToCanvas.size, 0);
    assert.equal(canvasToRelative.size, 0);
  });
});

// --- resolveRelativeLink ---

describe('resolveRelativeLink', () => {
  const { relativeToCanvas } = buildLinkMap(SYNC_DATA);

  it('resolves a relative .md link to a Canvas page URL', () => {
    const result = resolveRelativeLink(
      './02-setup.md',
      '01-intro/01-welcome.md',
      relativeToCanvas,
      42,
    );
    assert.equal(result.resolved, '/courses/42/pages/setup');
    assert.equal(result.wasInternal, false);
  });

  it('resolves a cross-module link to a Canvas assignment URL', () => {
    const result = resolveRelativeLink(
      '../02-advanced/01-deep-dive.md',
      '01-intro/01-welcome.md',
      relativeToCanvas,
      42,
    );
    assert.equal(result.resolved, '/courses/42/assignments/300');
  });

  it('resolves a link to a discussion to a discussion_topics URL', () => {
    const result = resolveRelativeLink(
      './03-debate.md',
      '01-intro/01-welcome.md',
      relativeToCanvas,
      42,
    );
    assert.equal(result.resolved, '/courses/42/discussion_topics/77');
    assert.equal(result.wasInternal, false);
  });

  it('preserves fragment identifiers on discussion links', () => {
    const result = resolveRelativeLink(
      './03-debate.md#rules',
      '01-intro/01-welcome.md',
      relativeToCanvas,
      42,
    );
    assert.equal(result.resolved, '/courses/42/discussion_topics/77#rules');
  });

  it('preserves fragment identifiers', () => {
    const result = resolveRelativeLink(
      './02-setup.md#installation',
      '01-intro/01-welcome.md',
      relativeToCanvas,
      42,
    );
    assert.equal(result.resolved, '/courses/42/pages/setup#installation');
  });

  it('skips external URLs', () => {
    const result = resolveRelativeLink(
      'https://example.com/page.md',
      '01-intro/01-welcome.md',
      relativeToCanvas,
      42,
    );
    assert.equal(result.resolved, null);
    assert.equal(result.wasInternal, false);
  });

  it('skips fragment-only links', () => {
    const result = resolveRelativeLink(
      '#section',
      '01-intro/01-welcome.md',
      relativeToCanvas,
      42,
    );
    assert.equal(result.resolved, null);
    assert.equal(result.wasInternal, false);
  });

  it('skips non-.md links', () => {
    const result = resolveRelativeLink(
      './image.png',
      '01-intro/01-welcome.md',
      relativeToCanvas,
      42,
    );
    assert.equal(result.resolved, null);
    assert.equal(result.wasInternal, false);
  });

  it('returns wasInternal=true for unresolvable .md links', () => {
    const result = resolveRelativeLink(
      './nonexistent.md',
      '01-intro/01-welcome.md',
      relativeToCanvas,
      42,
    );
    assert.equal(result.resolved, null);
    assert.equal(result.wasInternal, true);
  });

  it('handles empty href', () => {
    const result = resolveRelativeLink(
      '',
      '01-intro/01-welcome.md',
      relativeToCanvas,
      42,
    );
    assert.equal(result.resolved, null);
    assert.equal(result.wasInternal, false);
  });
});

// --- resolveCanvasLink ---

describe('resolveCanvasLink', () => {
  const { canvasToRelative } = buildLinkMap(SYNC_DATA);

  it('resolves a Canvas page URL to a relative markdown path', () => {
    const result = resolveCanvasLink(
      '/courses/42/pages/welcome',
      '01-intro/02-setup.md',
      canvasToRelative,
    );
    assert.equal(result, './01-welcome.md');
  });

  it('resolves a Canvas assignment URL', () => {
    const result = resolveCanvasLink(
      '/courses/42/assignments/300',
      '01-intro/01-welcome.md',
      canvasToRelative,
    );
    assert.equal(result, '../02-advanced/01-deep-dive.md');
  });

  it('resolves a Canvas discussion URL', () => {
    const result = resolveCanvasLink(
      '/courses/42/discussion_topics/77',
      '01-intro/01-welcome.md',
      canvasToRelative,
    );
    assert.equal(result, './03-debate.md');
  });

  it('resolves a Canvas quiz URL', () => {
    const result = resolveCanvasLink(
      '/courses/42/quizzes/88',
      '01-intro/01-welcome.md',
      canvasToRelative,
    );
    assert.equal(result, './04-check.md');
  });

  it('resolves an absolute Canvas discussion URL with a fragment', () => {
    const result = resolveCanvasLink(
      'https://canvas.example.com/courses/42/discussion_topics/77#rules',
      '02-advanced/01-deep-dive.md',
      canvasToRelative,
    );
    assert.equal(result, '../01-intro/03-debate.md#rules');
  });

  it('preserves fragment identifiers', () => {
    const result = resolveCanvasLink(
      '/courses/42/pages/welcome#section',
      '01-intro/02-setup.md',
      canvasToRelative,
    );
    assert.equal(result, './01-welcome.md#section');
  });

  it('handles absolute Canvas URLs with domain', () => {
    const result = resolveCanvasLink(
      'https://canvas.example.com/courses/42/pages/welcome',
      '01-intro/02-setup.md',
      canvasToRelative,
    );
    assert.equal(result, './01-welcome.md');
  });

  it('returns null for non-Canvas links', () => {
    assert.equal(
      resolveCanvasLink(
        '/other/path',
        '01-intro/01-welcome.md',
        canvasToRelative,
      ),
      null,
    );
    assert.equal(
      resolveCanvasLink(
        'https://example.com',
        '01-intro/01-welcome.md',
        canvasToRelative,
      ),
      null,
    );
  });

  it('returns null for empty href', () => {
    assert.equal(
      resolveCanvasLink('', '01-intro/01-welcome.md', canvasToRelative),
      null,
    );
  });

  it('returns null for unknown Canvas URLs', () => {
    const result = resolveCanvasLink(
      '/courses/42/pages/nonexistent',
      '01-intro/01-welcome.md',
      canvasToRelative,
    );
    assert.equal(result, null);
  });
});

// --- extractFileReferences ---

describe('extractFileReferences', () => {
  it('extracts image references', () => {
    const md = '![diagram](./_files/diagram.png)';
    const refs = extractFileReferences(md, '01-intro/01-welcome.md');
    assert.deepEqual(refs, ['01-intro/_files/diagram.png']);
  });

  it('extracts link references to non-markdown files', () => {
    const md = '[Download PDF](./_files/guide.pdf)';
    const refs = extractFileReferences(md, '01-intro/01-welcome.md');
    assert.deepEqual(refs, ['01-intro/_files/guide.pdf']);
  });

  it('skips external URLs', () => {
    const md = '![logo](https://example.com/logo.png)';
    const refs = extractFileReferences(md, '01-intro/01-welcome.md');
    assert.deepEqual(refs, []);
  });

  it('reads an angle-bracketed destination whole, as marked does', () => {
    // Split on whitespace, `<my guide.pdf>` became a reference to `<my`, and
    // `<02 next.md>` a missing file rather than a page link.
    const md =
      '[Guide](<_files/my guide.pdf> "Title") and [next](<02 next.md>)';
    const refs = extractFileReferences(md, '01-intro/01-welcome.md');
    assert.deepEqual(refs, ['01-intro/_files/my guide.pdf']);
  });

  it('reads parentheses and an entity in a destination as the website does', () => {
    // `plan(1).pdf` is what a browser calls a second download. The pattern
    // stopped at its first `)`, so `validate` called the file missing and a
    // push uploaded nothing.
    const md =
      '![a](_files/a(1).png) ![b](<_files/b(1).png> "T") ![c](_files/c\\(1\\).png) ' +
      '[d](_files/d&amp;e.pdf) [f](_files/f&#40;1&#41;.pdf) [g](_files/g(1)(2).pdf "(T)")';
    assert.deepEqual(extractFileReferences(md, '01-intro/01-welcome.md'), [
      '01-intro/_files/a(1).png',
      '01-intro/_files/b(1).png',
      '01-intro/_files/c(1).png',
      '01-intro/_files/d&e.pdf',
      '01-intro/_files/f(1).pdf',
      '01-intro/_files/g(1)(2).pdf',
    ]);
    assert.deepEqual(
      extractFileReferences(md, '01-intro/01-welcome.md', { images: true }),
      [
        '01-intro/_files/a(1).png',
        '01-intro/_files/b(1).png',
        '01-intro/_files/c(1).png',
      ],
    );
  });

  it('reads a text with brackets in it, and no image behind an escaped `!`', () => {
    const md =
      '[see [1] here](_files/a.pdf) [![b](_files/b.png)](_files/b.pdf) \\![c](_files/c.zip)';
    assert.deepEqual(extractFileReferences(md, '01-intro/01-welcome.md'), [
      '01-intro/_files/a.pdf',
      '01-intro/_files/b.png',
      '01-intro/_files/b.pdf',
      '01-intro/_files/c.zip',
    ]);
    assert.deepEqual(
      extractFileReferences(md, '01-intro/01-welcome.md', { images: true }),
      ['01-intro/_files/b.png'],
    );
  });

  it('takes the escapes out of a destination, as marked does', () => {
    // A push looks the file up by the address marked gives, so with the
    // backslash in the name here it uploaded nothing and left the link dead.
    const md =
      '![a](_files/my\\_plan\\[1\\].png) [b](<_files/a\\&b.pdf>) ![c](..\\..\\a.png) ![d](_files\\\\e\\f.png)';
    assert.deepEqual(extractFileReferences(md, '01-intro/01-welcome.md'), [
      '01-intro/_files/my_plan[1].png',
      '01-intro/_files/a&b.pdf',
      // A backslash that stays is a letter: Windows gets it as an escape.
      ...['01-intro/....\\a.png', '01-intro/_files\\e\\f.png'].map((ref) =>
        path.sep === '\\' ? ref.replaceAll('\\', '%5C') : ref,
      ),
    ]);
  });

  it('skips .md links', () => {
    const md = '[next](./02-setup.md)';
    const refs = extractFileReferences(md, '01-intro/01-welcome.md');
    assert.deepEqual(refs, []);
  });

  it('deduplicates references', () => {
    const md = '![a](./_files/img.png)\n![b](./_files/img.png)';
    const refs = extractFileReferences(md, '01-intro/01-welcome.md');
    assert.deepEqual(refs, ['01-intro/_files/img.png']);
  });

  it('handles cross-module file references', () => {
    const md = '![diagram](../_shared/diagram.svg)';
    const refs = extractFileReferences(md, '02-module/01-page.md');
    assert.deepEqual(refs, ['_shared/diagram.svg']);
  });

  it('returns only what is shown as an image when asked to', () => {
    const md =
      '![One](./_files/one.png) [Two](./_files/two.pdf)\n\n' +
      '<img src="_files/three.png"> <a href="_files/four.zip">Four</a>';
    const refs = extractFileReferences(md, '01-intro/01-welcome.md', {
      images: true,
    });
    assert.deepEqual(refs, [
      '01-intro/_files/one.png',
      '01-intro/_files/three.png',
    ]);
  });

  it('returns empty array for content without references', () => {
    const refs = extractFileReferences(
      'Just plain text.',
      '01-intro/01-welcome.md',
    );
    assert.deepEqual(refs, []);
  });

  it('ignores link syntax inside inline code spans', () => {
    const md = 'Links look like `[text](url)` in markdown.';
    const refs = extractFileReferences(md, '01-intro/01-welcome.md');
    assert.deepEqual(refs, []);
  });

  it('ignores link syntax inside multi-backtick inline code', () => {
    const md = 'Code: `` `[text](url)` `` here.';
    const refs = extractFileReferences(md, '01-intro/01-welcome.md');
    assert.deepEqual(refs, []);
  });

  it('ignores references inside fenced code blocks', () => {
    const md = '```markdown\n![Alt](./_files/example.svg)\n```';
    const refs = extractFileReferences(md, '01-intro/01-welcome.md');
    assert.deepEqual(refs, []);
  });

  it('still extracts real references alongside code examples', () => {
    const md = [
      'Example syntax: `[text](url)`',
      '',
      '```markdown',
      '![ignored](./_files/ignored.png)',
      '```',
      '',
      '![Real](./_files/real.png)',
    ].join('\n');
    const refs = extractFileReferences(md, '01-intro/01-welcome.md');
    assert.deepEqual(refs, ['01-intro/_files/real.png']);
  });

  describe('a fence that opens on the line of a list marker', () => {
    const refsIn = (lines) =>
      extractFileReferences(lines.join('\n'), '01-intro/01-welcome.md');

    it('ends where it is closed, and the page is read on after it', () => {
      for (const open of [
        '- ```',
        '* ```js',
        '+ ~~~',
        '1. ```',
        '12) ~~~~ sh',
      ]) {
        const indent = ' '.repeat(open.indexOf(open.match(/[`~]/)[0]));
        const close = open.includes('~') ? '~~~~' : '```';
        const refs = refsIn([
          open,
          `${indent}![In](_files/in.png)`,
          `${indent}${close}`,
          '',
          '![After](_files/after.png) and [a file](_files/plan.pdf)',
        ]);
        assert.deepEqual(
          refs,
          ['01-intro/_files/after.png', '01-intro/_files/plan.pdf'],
          open,
        );
      }
    });

    it('ends with its list item when nothing closes it', () => {
      const refs = refsIn([
        '- ```',
        '  ![In](_files/in.png)',
        '',
        '- ![Next](_files/next.png)',
        '',
        '![After](_files/after.png)',
      ]);
      assert.deepEqual(refs, [
        '01-intro/_files/next.png',
        '01-intro/_files/after.png',
      ]);
    });

    it('is none where the backticks are a span of code in the item', () => {
      const refs = refsIn([
        '- ```[no](_files/no.pdf)``` and ![Shown](_files/shown.png)',
        '',
        '![After](_files/after.png)',
      ]);
      assert.deepEqual(refs, [
        '01-intro/_files/shown.png',
        '01-intro/_files/after.png',
      ]);
    });

    it('leaves the fences after it what they are', () => {
      const refs = refsIn([
        '1. ```',
        '   ![One](_files/one.png)',
        '   ```',
        '',
        '```',
        '![Two](_files/two.png)',
        '```',
        '',
        '![After](_files/after.png)',
      ]);
      assert.deepEqual(refs, ['01-intro/_files/after.png']);
    });
  });

  describe('a fence line inside a comment', () => {
    const refsIn = (lines) =>
      extractFileReferences(lines.join('\n'), '01-intro/01-welcome.md');

    it('ends with the comment, and the page is read on after it', () => {
      for (const [open, fence, close] of [
        ['<!--', '```', '-->'],
        ['<!-- an example I took out', '```js', 'const a = 1; -->'],
        ['<!--', '~~~', '-->'],
        ['  <!--', '  ```', '  -->'],
        ['<!--', '- ```', '-->'],
        ['- <!--', '  ```', '  -->'],
        ['1. <!-- old step', '```', '-->'],
        ['> <!--', '```', '-->'],
      ]) {
        const refs = refsIn([
          'Text.',
          '',
          open,
          fence,
          close,
          '',
          '![After](_files/after.png) and [a file](_files/plan.pdf)',
        ]);
        assert.deepEqual(
          refs,
          ['01-intro/_files/after.png', '01-intro/_files/plan.pdf'],
          `${open} ${fence} ${close}`,
        );
      }
    });

    it('opens no fence on the last line of the comment', () => {
      const refs = refsIn([
        '<!--',
        '``` -->',
        '',
        '![After](_files/after.png)',
      ]);
      assert.deepEqual(refs, ['01-intro/_files/after.png']);
    });

    it('keeps a block that is closed in the comment for code', () => {
      const refs = refsIn([
        '<!--',
        '```md',
        '![Example](_files/example.png)',
        '```',
        '![Put aside](_files/aside.png)',
        '-->',
        '',
        '![After](_files/after.png)',
      ]);
      assert.deepEqual(refs, [
        '01-intro/_files/aside.png',
        '01-intro/_files/after.png',
      ]);
    });

    it('leaves a comment in a block of code what it is', () => {
      const refs = refsIn([
        '```html',
        '<!--',
        '```',
        '',
        '![Shown](_files/shown.png)',
        '',
        '```',
        '![Code](_files/code.png) -->',
        '```',
      ]);
      assert.deepEqual(refs, ['01-intro/_files/shown.png']);
    });

    it('reads a comment on where the website ends it at the next item', () => {
      // The website ends the comment with its item there, and shows a block of
      // code: docs/limitations.md says so.
      const refs = refsIn([
        '- <!--',
        '- ```',
        '  ![Code](_files/code.png) -->',
        '  ```',
      ]);
      assert.deepEqual(refs, ['01-intro/_files/code.png']);
    });

    it('leaves a block open in a comment that nothing closes', () => {
      // The website shows nothing after such a comment either.
      const refs = refsIn(['<!--', '```', '', '![After](_files/after.png)']);
      assert.deepEqual(refs, []);
    });
  });
});

// --- replaceOutsideCode ---

describe('canvasFileIdsIn', () => {
  const origin = 'https://canvas.example.com';

  it('finds every address in a run of them, once each', () => {
    assert.deepEqual(
      canvasFileIdsIn(
        '<img srcset="/courses/1/files/7/preview, /files/8/download 2x">' +
          ' /courses/1/files/7 <iframe src="/media_attachments_iframe/9?type=video">',
        { origin },
      ),
      ['7', '8', '9'],
    );
  });

  it('takes no local path or number of another kind for one', () => {
    assert.deepEqual(
      canvasFileIdsIn(
        '![a](_files/7/a.png) [b](../files/01-notes.pdf) /courses/7/pages/7?preview=7',
        { origin },
      ),
      [],
    );
  });

  it('leaves out an address on another site, when it knows its own', () => {
    const text =
      'https://elsewhere.example/files/7 //canvas.example.com/files/8';
    assert.deepEqual(canvasFileIdsIn(text, { origin }), ['8']);
    assert.deepEqual(canvasFileIdsIn(text), ['7', '8']);
  });

  it('takes its own host for its own site, whatever the scheme and the port', () => {
    // Canvas sends an `http:` address on to the same file, so a page that
    // names one that way still shows the file.
    assert.deepEqual(
      canvasFileIdsIn(
        'http://canvas.example.com/courses/1/files/7 ' +
          'https://CANVAS.example.com:443/files/8 ' +
          'http://canvas.example.com:8080/files/9 ' +
          'https://canvas.example.com.elsewhere.example/files/10',
        { origin },
      ),
      ['7', '8', '9'],
    );
  });

  const ids = (text) => canvasFileIdsIn(text, { origin });

  it('finds an address that is percent-encoded whole', () => {
    // As in the address of a viewer that is given the file to show.
    assert.deepEqual(
      ids(
        'https://viewer.example/embed?src=https%3A%2F%2Fcanvas.example.com' +
          '%2Fcourses%2F1%2Ffiles%2F7%2Fdownload%3Fwrap%3D1',
      ),
      ['7'],
    );
    assert.deepEqual(ids('%2Fcourses%2F1%2Ffiles%2F7'), ['7']);
    assert.deepEqual(ids('%252Fcourses%252F1%252Ffiles%252F7'), ['7']);
    assert.deepEqual(ids('%2Fcourses%2F1%2Ffiles%3Fpreview%3D7'), ['7']);
  });

  it('finds an address written with character references', () => {
    assert.deepEqual(ids('&#47;courses&#47;1&#47;files&#47;7'), ['7']);
    assert.deepEqual(ids('&#x2F;courses&#x2f;1&#x2F;files&#x2F;7'), ['7']);
    assert.deepEqual(ids('&sol;courses&sol;1&sol;files&sol;7'), ['7']);
  });

  it('finds an address escaped for JSON', () => {
    assert.deepEqual(
      ids('{"url":"https:\\/\\/canvas.example.com\\/courses\\/1\\/files\\/7"}'),
      ['7'],
    );
    assert.deepEqual(ids('\\u002Fcourses\\u002F1\\u002Ffiles\\u002F7'), ['7']);
  });

  it('finds an address run together with the next', () => {
    assert.deepEqual(
      ids('/courses/1/files/7,https://elsewhere.example/files/9'),
      ['7'],
    );
    assert.deepEqual(
      ids('https://elsewhere.example/files/9,/courses/1/files/7'),
      ['7'],
    );
    assert.deepEqual(
      ids('https://elsewhere.example/files/9;//canvas.example.com/files/7'),
      ['7'],
    );
    assert.deepEqual(ids('/files/7,/files/8'), ['7', '8']);
  });

  it('takes a longer number and another site for what they are in every spelling', () => {
    for (const text of [
      '%2Fcourses%2F1%2Ffiles%2F70',
      '&#47;files&#47;70',
      '\\/files\\/70',
      '/files/70,https://elsewhere.example/files/7',
    ]) {
      assert.deepEqual(ids(text), ['70'], text);
    }
    for (const text of [
      'https%3A%2F%2Felsewhere.example%2Fcourses%2F1%2Ffiles%2F7',
      'https:&#47;&#47;elsewhere.example&#47;files&#47;7',
      'https:\\/\\/elsewhere.example\\/files\\/7',
      'https://elsewhere.example/a%20b/files/7',
      '%2Ffiles%2F7-notes',
    ]) {
      assert.deepEqual(ids(text), [], text);
    }
  });
});

describe('replaceOutsideCode', () => {
  const shout = (md) => replaceOutsideCode(md, /cat/g, () => 'CAT');

  it('replaces a match in ordinary prose', () => {
    assert.equal(shout('one cat, two cats'), 'one CAT, two CATs');
  });

  it('leaves a match inside a fenced block alone', () => {
    assert.equal(shout('```\ncat\n```'), '```\ncat\n```');
  });

  it('leaves a match inside an inline code span alone', () => {
    assert.equal(shout('a `cat` here'), 'a `cat` here');
  });

  it('replaces around code rather than giving up on the line', () => {
    assert.equal(shout('a cat, a `cat`, a cat'), 'a CAT, a `cat`, a CAT');
  });

  it('hands the replacer the real text, not the masked view', () => {
    // The mask is only there to locate a match; what the replacer sees has to
    // be the characters the author wrote, or a fence anywhere in the file
    // would turn every later replacement into spaces.
    const seen = [];
    replaceOutsideCode('`x` then cat', /cat/g, (real) => {
      seen.push(real);
      return real.toUpperCase();
    });
    assert.deepEqual(seen, ['cat']);
  });

  it('resets a regex that was left mid-string', () => {
    const re = /cat/g;
    re.lastIndex = 5;
    assert.equal(
      replaceOutsideCode('cat', re, () => 'CAT'),
      'CAT',
    );
  });
});

// --- buildFileMap ---

describe('buildFileMap', () => {
  it('builds local-to-canvas and canvas-to-local maps', () => {
    const { localToCanvas, canvasToLocal } = buildFileMap(SYNC_DATA);

    assert.deepEqual(localToCanvas.get('01-intro/_files/diagram.png'), {
      canvas_file_id: 500,
      canvas_url: 'https://canvas.example.com/courses/42/files/500/preview',
    });
    assert.equal(
      canvasToLocal.get(
        'https://canvas.example.com/courses/42/files/500/preview',
      ),
      '01-intro/_files/diagram.png',
    );
  });

  it('handles empty files object', () => {
    const { localToCanvas, canvasToLocal } = buildFileMap({ files: {} });
    assert.equal(localToCanvas.size, 0);
    assert.equal(canvasToLocal.size, 0);
  });

  it('handles missing files key', () => {
    const { localToCanvas, canvasToLocal } = buildFileMap({});
    assert.equal(localToCanvas.size, 0);
    assert.equal(canvasToLocal.size, 0);
  });
});

// --- The kinds without a page of their own, and links on another host ---

describe('links to the wrapper kinds', () => {
  const WRAPPERS = {
    course_id: 42,
    modules: {
      '01-intro': {
        items: {
          '01-intro/01-welcome.md': {
            canvas_type: 'page',
            canvas_id: 100,
            page_url: 'welcome',
            module_item_id: 1001,
          },
          '01-intro/02-slides.md': {
            canvas_type: 'file',
            canvas_id: 600,
            module_item_id: 1002,
          },
          '01-intro/03-docs.md': {
            canvas_type: 'external_url',
            canvas_id: 1003,
            module_item_id: 1003,
          },
          '01-intro/04-tool.md': {
            canvas_type: 'external_tool',
            canvas_id: 1004,
            module_item_id: 1004,
          },
          '01-intro/05-check.md': {
            canvas_type: 'quiz',
            canvas_id: 88,
            module_item_id: 1005,
          },
          '01-intro/06-odd.md': { canvas_type: 'mystery', canvas_id: 7 },
        },
      },
    },
    files: {},
  };
  const { relativeToCanvas, canvasToRelative } = buildLinkMap(WRAPPERS);
  const ORIGIN = 'https://canvas.example.com';

  it('addresses each kind the way Canvas does', () => {
    assert.equal(
      canvasItemUrl(42, 'file', 600),
      '/courses/42/files/600/preview',
    );
    assert.equal(
      canvasItemUrl(42, 'external_url', 1003),
      '/courses/42/modules/items/1003',
    );
    assert.equal(
      canvasItemUrl(42, 'external_tool', 1004),
      '/courses/42/modules/items/1004',
    );
    assert.equal(canvasItemUrl(42, 'quiz', 88), '/courses/42/quizzes/88');
  });

  it('gives a kind it does not know no address rather than a page one', () => {
    assert.equal(canvasItemUrl(42, 'mystery', 7), null);
    assert.equal(canvasItemUrl(42, undefined, 7), null);
    assert.equal(canvasItemUrl(42, 'page', null), null);
    assert.equal(canvasToRelative.get('/courses/42/pages/7'), undefined);
    assert.deepEqual(
      resolveRelativeLink(
        '06-odd.md',
        '01-intro/01-welcome.md',
        relativeToCanvas,
        42,
      ),
      { resolved: null, wasInternal: false, unlinkable: 'mystery' },
    );
  });

  it('addresses an external URL by its module item even when canvas_id differs', () => {
    const { relativeToCanvas: forward } = buildLinkMap({
      course_id: 42,
      modules: {
        m: {
          items: {
            'm/01-x.md': {
              canvas_type: 'external_url',
              canvas_id: 5,
              module_item_id: 6,
            },
          },
        },
      },
    });
    assert.deepEqual(forward.get('m/01-x.md'), {
      canvasType: 'external_url',
      canvasId: 6,
    });
  });

  it('maps every row’s module item back to its file too', () => {
    assert.equal(
      canvasToRelative.get('/courses/42/modules/items/1001'),
      '01-intro/01-welcome.md',
    );
    assert.equal(
      canvasToRelative.get('/courses/42/modules/items/1002'),
      '01-intro/02-slides.md',
    );
  });

  for (const [target, text] of [
    ['02-slides.md', 'Slides'],
    ['03-docs.md', 'Docs'],
    ['04-tool.md', 'Tool'],
    ['05-check.md', 'Check'],
  ]) {
    it(`round-trips a link to ${target} through Canvas HTML`, () => {
      const page = '01-intro/01-welcome.md';
      const html = markdownToHtml(
        `---\ntitle: W\n---\n\n[${text}](${target})\n`,
        {
          linkResolver: (href) =>
            resolveRelativeLink(href, page, relativeToCanvas, 42).resolved,
          fileResolver: () => null,
        },
      );
      assert.doesNotMatch(html, /\/pages\/(600|1003|1004|88)\b/);
      const back = htmlToMarkdown(html, {
        linkResolver: (href) =>
          resolveCanvasLink(href, page, canvasToRelative, { origin: ORIGIN }),
        fileResolver: () => null,
      });
      assert.match(
        back,
        new RegExp(`\\[${text}\\]\\(\\./${target.replace('.', '\\.')}\\)`),
      );
    });
  }

  it('resolves a file item from any of its Canvas URL forms', () => {
    for (const href of [
      '/courses/42/files/600',
      '/courses/42/files/600/download?wrap=1',
      'https://canvas.example.com/courses/42/files/600/preview',
    ]) {
      assert.equal(
        resolveCanvasLink(href, '01-intro/01-welcome.md', canvasToRelative, {
          origin: ORIGIN,
        }),
        './02-slides.md',
        href,
      );
    }
  });
});

describe('links on another Canvas host', () => {
  // Two instances, the same path: course 42's page `welcome` exists on both,
  // and only the one on our own instance is the file in this repository.
  const { canvasToRelative } = buildLinkMap(SYNC_DATA);
  const OURS = 'https://canvas.example.com';
  const page = '01-intro/02-setup.md';

  it('resolves a link on our own instance, absolute or relative', () => {
    for (const href of [
      '/courses/42/pages/welcome',
      'https://canvas.example.com/courses/42/pages/welcome',
    ]) {
      assert.equal(
        resolveCanvasLink(href, page, canvasToRelative, { origin: OURS }),
        './01-welcome.md',
      );
    }
  });

  it('leaves the same path on another host alone', () => {
    for (const href of [
      'https://other.example.org/courses/42/pages/welcome',
      '//other.example.org/courses/42/pages/welcome',
      'http://canvas.example.com/courses/42/pages/welcome',
      'https://canvas.example.com:8443/courses/42/pages/welcome',
    ]) {
      assert.equal(
        resolveCanvasLink(href, page, canvasToRelative, { origin: OURS }),
        null,
        href,
      );
    }
  });

  it('judges by path alone when no instance is known, as before', () => {
    assert.equal(
      resolveCanvasLink(
        'https://other.example.org/courses/42/pages/welcome',
        page,
        canvasToRelative,
      ),
      './01-welcome.md',
    );
  });

  it('keeps the foreign link through a pull conversion', () => {
    const href = 'https://other.example.org/courses/42/pages/welcome';
    const md = htmlToMarkdown(`<p><a href="${href}">Theirs</a></p>`, {
      linkResolver: (h) =>
        resolveCanvasLink(h, page, canvasToRelative, { origin: OURS }),
      fileResolver: () => null,
    });
    assert.match(
      md,
      /\[Theirs\]\(https:\/\/other\.example\.org\/courses\/42\/pages\/welcome\)/,
    );
  });

  it('tells a foreign href from one on the instance', () => {
    assert.equal(isForeignHref('/courses/42/pages/x', OURS), false);
    assert.equal(isForeignHref('https://canvas.example.com/x', OURS), false);
    assert.equal(isForeignHref('https://other.example.org/x', OURS), true);
    assert.equal(isForeignHref('//other.example.org/x', OURS), true);
    assert.equal(isForeignHref('https://other.example.org/x', null), false);
  });
});
