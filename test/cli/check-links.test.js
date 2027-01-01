const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  extractLinks,
  classify,
  splitFragment,
  cleanTarget,
  decodeLinkPath,
  collectRoot,
  checkLinks,
} = require('../../cli/check-links');
const { _clearCache } = require('../../lib/config/course-config');

describe('extractLinks', () => {
  it('finds inline links and images with 1-based line numbers', () => {
    const md =
      'intro\n[see here](./02-overview.md) and\n![alt](_files/foo.png)\n';
    const links = extractLinks(md);
    assert.deepEqual(links, [
      { target: './02-overview.md', line: 2 },
      { target: '_files/foo.png', line: 3 },
    ]);
  });

  it('finds those written as HTML, and no route of the website', () => {
    const md =
      '<a href="./02-two.md#a">two</a> <img src="_files/a.png">\n\n' +
      '<a href="../other-page">route</a> `<a href="gone.md">`\n';
    assert.deepEqual(extractLinks(md), [
      { target: './02-two.md#a', line: 1 },
      { target: '_files/a.png', line: 1 },
    ]);
  });

  it('finds what a player and a picture name, as validate does', () => {
    const md =
      '<video src="clip.mp4#t=1" poster="still.png">\n' +
      '<source src="clip.webm"><track src="en.vtt"></video>\n' +
      '<picture><source srcset="wide.png 2x, wider.png 3x">\n' +
      '<img src="small.png"></picture> <audio src="talk.mp3"></audio>\n' +
      '<audio src="https://example.org/a.mp3"></audio> `<video src="x.mp4">`\n' +
      '<iframe src="frame.html"></iframe>\n';
    assert.deepEqual(extractLinks(md), [
      { target: 'still.png', line: 1 },
      { target: 'clip.mp4#t=1', line: 1 },
      { target: 'clip.webm', line: 2 },
      { target: 'en.vtt', line: 2 },
      { target: 'wide.png', line: 3 },
      { target: 'wider.png', line: 3 },
      { target: 'small.png', line: 4 },
      { target: 'talk.mp3', line: 4 },
      { target: 'https://example.org/a.mp3', line: 5 },
    ]);
  });

  it('ignores links inside fenced code blocks', () => {
    const md = 'a\n```\n[not a link](./nope.md)\n```\n[real](./yes.md)\n';
    const links = extractLinks(md);
    assert.deepEqual(links, [{ target: './yes.md', line: 5 }]);
  });

  it('ignores links inside inline code spans', () => {
    const md = 'see `[code](./nope.md)` but [real](./yes.md)\n';
    const links = extractLinks(md);
    assert.deepEqual(links, [{ target: './yes.md', line: 1 }]);
  });

  it('strips a link title and angle brackets from the target', () => {
    const md = '[a](./x.md "title")\n[b](<./y.md>)\n';
    const links = extractLinks(md);
    assert.deepEqual(links, [
      { target: './x.md', line: 1 },
      { target: './y.md', line: 2 },
    ]);
  });

  it('keeps the parentheses of a target, and reads an entity in it', () => {
    const md =
      '![a](_files/a(1).png) [b](<_files/b (1).pdf> "T")\n[c](c&amp;d.md) [e]() [f](f.md';
    assert.deepEqual(extractLinks(md), [
      { target: '_files/a(1).png', line: 1 },
      { target: '_files/b (1).pdf', line: 1 },
      { target: 'c&d.md', line: 2 },
    ]);
  });

  it('finds the target behind a text with brackets or an image in it', () => {
    const md = '[see [1] here](_files/a.pdf)\n[![a](_files/a.png)](02-b.md)';
    assert.deepEqual(extractLinks(md), [
      { target: '_files/a.pdf', line: 1 },
      { target: '_files/a.png', line: 2 },
      { target: '02-b.md', line: 2 },
    ]);
  });

  it('reads a page whole, as validate does, and no line by itself', () => {
    // A text over two lines is one link to the website and to `validate`.
    // Line by line there was none, so a missing file passed here.
    assert.deepEqual(
      extractLinks(
        'intro\n[the plan\nof the week](gone.md) and\n[next](02-b.md)',
      ),
      [
        { target: 'gone.md', line: 2 },
        { target: '02-b.md', line: 4 },
      ],
    );
    // A tag over two lines, and an address on the line under its text.
    assert.deepEqual(
      extractLinks(
        '<img\n  alt="A plan"\n  src="_files/gone.png">\n\n[a](\n02-b.md)',
      ),
      [
        { target: '_files/gone.png', line: 1 },
        { target: '02-b.md', line: 5 },
      ],
    );
    // What is code to `validate` is code here: a fence closes with as many
    // signs as opened it, and two backticks open a span that holds one.
    assert.deepEqual(
      extractLinks(
        '````md\n```\n[a](in-code.md)\n```\n[b](in-code.md)\n````\n' +
          '`` a ` [c](in-code.md) `` [d](02-b.md)\r\n[e](03-c.md)',
      ),
      [
        { target: '02-b.md', line: 7 },
        { target: '03-c.md', line: 8 },
      ],
    );
  });
});

describe('extractLinks, a link with its address in a definition', () => {
  const HEAD = '---\ntitle: One\n---\n\n';

  for (const [what, md, links] of [
    ['a full reference', '[plan][p]\n\n[p]: 02-plan.md', [['02-plan.md', 7]]],
    ['a collapsed one', '[plan][]\n\n[plan]: 02-plan.md', [['02-plan.md', 7]]],
    ['a shortcut one', '[plan]\n\n[plan]: 02-plan.md', [['02-plan.md', 7]]],
    ['an image', '![A][a]\n\n[a]: _files/a.png', [['_files/a.png', 7]]],
    [
      'each of three with its own',
      '[A][a], [b][] and [c]\n\n[a]: a.md\n[b]: b.md\n[c]: c.md',
      [
        ['a.md', 7],
        ['b.md', 8],
        ['c.md', 9],
      ],
    ],
    [
      'three to one definition, which has the one address',
      '[A][p], [p][] and [p]\n\n[p]: 02-plan.md',
      [['02-plan.md', 7]],
    ],
    [
      'an address in angle brackets below its label',
      '[A][a]\n\n[a]:\n  <my plan.md>\n  "Title"',
      [['my plan.md', 7]],
    ],
    ['one in a quote', '> [A][a]\n>\n> [a]: a.md#top', [['a.md#top', 7]]],
    [
      'an address with a character reference, as what it stands for',
      '[A][a] and [b]\n\n[a]: a&amp;b.md\n[b]: <c&#38;d.md>',
      [
        ['a&b.md', 7],
        ['c&d.md', 8],
      ],
    ],
    [
      'the first of two with one label, as the website',
      '[A][a]\n\n[a]: a.md\n[A]: b.md',
      [['a.md', 7]],
    ],
    [
      'a web address',
      '[A][a]\n\n[a]: https://e.org/x',
      [['https://e.org/x', 7]],
    ],
    [
      'beside a link with its address behind it',
      '[A][a] [B](b.md)\n\n[a]: a.md\n\n[C](c.md)',
      [
        ['b.md', 5],
        ['a.md', 7],
        ['c.md', 9],
      ],
    ],
    ['no definition that nothing uses', 'A\n\n[a]: a.md', []],
    ['no reference without a definition', '[A][a] and [b]', []],
    ['no footnote', 'A[^1]\n\n[^1]: a.md', []],
    ['none in a code span', '`[A][a]`\n\n[a]: a.md', []],
    ['none in a fence', '```\n[A][a]\n\n[a]: a.md\n```', []],
    ['no reference in a comment', '<!-- [A][a] -->\n\n[a]: a.md', []],
    ['none in a comment in a sentence', 'A <!-- [a] -->\n\n[a]: a.md', []],
    ['no definition in a comment', '[A][a]\n\n<!--\n[a]: a.md\n-->', []],
    [
      'none in a comment that runs on below its quote',
      '> <!-- b\n\n[A][a] -->\n\n[a]: a.md',
      [],
    ],
  ]) {
    it(`finds ${what}`, () => {
      const expected = links.map(([target, line]) => ({ target, line }));
      assert.deepEqual(extractLinks(`${HEAD}${md}\n`), expected);
      assert.deepEqual(
        extractLinks(`${HEAD}${md}\n`.replaceAll('\n', '\r\n')),
        expected,
      );
    });
  }

  it('finds none in a page whose frontmatter cannot be read', () => {
    const md = '---\ntitle: "One\n---\n\n[A][a] [b](b.md)\n\n[a]: a.md\n';
    assert.deepEqual(extractLinks(md), [{ target: 'b.md', line: 5 }]);
  });
});

describe('classify', () => {
  it('recognises anchors, external, protocol, absolute and relative targets', () => {
    assert.equal(classify('#section'), 'anchor');
    assert.equal(classify('https://example.com'), 'external');
    assert.equal(classify('//example.com'), 'external');
    assert.equal(classify('mailto:x@y.z'), 'mail');
    assert.equal(classify('/games/foo'), 'absolute');
    assert.equal(classify('@site/course/x.md'), 'absolute');
    assert.equal(classify('./x.md'), 'relative');
    assert.equal(classify('../mod/x.md'), 'relative');
  });
});

describe('splitFragment', () => {
  it('separates a path from its anchor', () => {
    assert.deepEqual(splitFragment('foo.md#bar'), {
      filePath: 'foo.md',
      fragment: 'bar',
    });
    assert.deepEqual(splitFragment('foo.md'), {
      filePath: 'foo.md',
      fragment: '',
    });
    assert.deepEqual(splitFragment('#bar'), { filePath: '', fragment: 'bar' });
  });
});

describe('cleanTarget', () => {
  it('drops titles and angle brackets', () => {
    assert.equal(cleanTarget('./x.md "t"'), './x.md');
    assert.equal(cleanTarget('<./x.md>'), './x.md');
    assert.equal(cleanTarget('  ./x.md  '), './x.md');
  });
});

describe('cleanTarget with angle brackets', () => {
  it('keeps the spaces an angle-bracketed destination holds', () => {
    assert.equal(cleanTarget('<my page.md>'), 'my page.md');
    assert.equal(cleanTarget('<my page.md> "Title"'), 'my page.md');
    assert.equal(cleanTarget('<my page.md#part>'), 'my page.md#part');
  });

  it('still ends a bare destination at the title', () => {
    assert.equal(cleanTarget('page.md "Title"'), 'page.md');
  });

  it('takes the escapes out, and leaves any other backslash', () => {
    assert.equal(cleanTarget('my\\_page.md'), 'my_page.md');
    assert.equal(cleanTarget('<my\\_page.md>'), 'my_page.md');
    assert.equal(cleanTarget('..\\..\\page.md'), '....\\page.md');
    assert.equal(cleanTarget('a\\\\b\\c.md'), 'a\\b\\c.md');
  });
});

describe('decodeLinkPath', () => {
  it('decodes %xx escapes and answers null for a malformed one', () => {
    assert.equal(decodeLinkPath('my%20page.md'), 'my page.md');
    assert.equal(decodeLinkPath('50%.md'), null);
  });
});

describe('collectRoot', () => {
  it('accumulates every --root the command line repeats', () => {
    assert.deepEqual(collectRoot('course', []), ['course']);
    assert.deepEqual(collectRoot('docs', ['course']), ['course', 'docs']);
    assert.deepEqual(collectRoot('docs', undefined), ['docs']);
  });
});

describe('checkLinks', () => {
  /** A project root with one module page linking good and bad targets. */
  function makeProject() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-links-'));
    const courseDir = path.join(root, 'course', '01-mod');
    fs.mkdirSync(path.join(courseDir, '_files'), { recursive: true });
    fs.writeFileSync(path.join(courseDir, '02-overview.md'), 'ok\n');
    fs.writeFileSync(path.join(courseDir, '_files', 'foo.png'), 'x');
    fs.writeFileSync(
      path.join(courseDir, '01-index.md'),
      [
        '[good](./02-overview.md)',
        '[good-anchor](./02-overview.md#heading)',
        '[img](_files/foo.png)',
        '[bad](./99-missing.md)',
        '[ext](https://example.com)',
        '[anchor-only](#top)',
      ].join('\n') + '\n',
    );
    return root;
  }

  it('reports only broken relative links, keeping anchors on existing files', () => {
    const root = makeProject();
    try {
      const { broken, filesChecked } = checkLinks({ root, roots: ['course'] });
      assert.equal(filesChecked, 2);
      assert.equal(broken.length, 1);
      assert.equal(broken[0].target, './99-missing.md');
      assert.match(broken[0].file, /01-index\.md$/);
      assert.equal(broken[0].line, 4);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  describe('an address that begins as a comment, `<!-- todo -->`', () => {
    /** What is reported for one page, and the page beside it that is there. */
    function brokenIn(body) {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-links-todo-'));
      try {
        const dir = path.join(root, 'course', '01-mod');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, '02-plan.md'), 'ok\n');
        fs.writeFileSync(
          path.join(dir, '01-index.md'),
          `---\ntitle: One\n---\n\n${body}\n`,
        );
        return checkLinks({ root, roots: ['course'] }).broken.map(
          ({ line, target, reason }) => [line, target, reason],
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
    const REASON =
      'a comment where the address belongs: write the address there, or ' +
      'take the brackets away';

    for (const [what, body, line] of [
      ['behind a link', 'See [the plan](<!-- todo -->).', 5],
      ['behind an image', 'See ![the plan](<!-- todo -->).', 5],
      ['in a definition a link uses', '[A][a]\n\n[a]: <!-- todo -->', 7],
      ['in a definition an image uses', '![A][a]\n\n[a]: <!-- todo -->', 7],
      ['with Windows line endings', 'A\r\n\r\n[b](<!-- todo -->)', 7],
    ]) {
      it(`is reported as one ${what}`, () => {
        assert.deepEqual(brokenIn(body), [[line, '<!-- todo -->', REASON]]);
      });
    }

    for (const [what, body] of [
      ['in a comment', '<!-- [the plan](<!-- todo -->) -->\n\nText.'],
      ['in a code span', 'Write `[the plan](<!-- todo -->)`.'],
      ['in a fence', '```\n[the plan](<!-- todo -->)\n```'],
      ['in a definition nothing uses', 'A\n\n[a]: <!-- todo -->'],
    ]) {
      it(`is nothing ${what}`, () => {
        assert.deepEqual(brokenIn(body), []);
      });
    }

    // Which docs/limitations.md states: in a comment it is no link, and is
    // named only beside the same one outside it.
    it('is reported in a comment as well, beside the same link', () => {
      const body = '<!-- [a](<!-- todo -->) -->\n\n[b](<!-- todo -->)';
      assert.deepEqual(brokenIn(body), [
        [5, '<!-- todo -->', REASON],
        [7, '<!-- todo -->', REASON],
      ]);
    });

    // No link on the website, which shows the brackets as text.
    it('is said to make no link before an address', () => {
      const why = (what) =>
        `a comment before the address, which makes this no ${what}: take the ` +
        'comment out of the parentheses';
      const body =
        '[a](<!-- old.md --> 02-plan.md) ![b](<!-- x(1) --> b.png)\n\n' +
        '`[c](<!-- old.md --> c.md)` <!-- [d](<!-- gone --> d.md)\n\n' +
        '[e](<!-- old.md --> 02-plan.md) [f](<!-- old.md -->)';
      for (const text of [body, body.replaceAll('\n', '\r\n')]) {
        assert.deepEqual(brokenIn(text), [
          [5, '<!-- old.md -->', why('link')],
          [5, '<!-- x(1) -->', why('image')],
          [9, '<!-- old.md -->', why('link')],
          [9, '<!-- old.md -->', REASON],
        ]);
      }
    });

    // The same behind an address, which the website shows as text as well.
    it('is said to make no link behind an address', () => {
      const why = (what) =>
        `a comment behind the address, which makes this no ${what}: take the ` +
        'comment out of the parentheses';
      const body =
        '[a](02-plan.md <!-- old.md -->) ![b](b.png <!-- x(1) -->)\n\n' +
        '`[c](c.md <!-- old.md -->)` <!-- [d](d.md <!-- gone -->\n\n' +
        '[e](02-plan.md<!-- a\nb -->) [f](02-plan.md "Plan" <!-- old.md -->)';
      for (const text of [body, body.replaceAll('\n', '\r\n')]) {
        assert.deepEqual(brokenIn(text), [
          [5, '<!-- old.md -->', why('link')],
          [5, '<!-- x(1) -->', why('image')],
          [9, '<!-- a b -->', why('link')],
          [10, '<!-- old.md -->', why('link')],
        ]);
      }
    });

    // No definition on the website, which shows the line as text.
    it('is said to make no definition in one', () => {
      const why = (label) =>
        `a comment in the definition [${label}], which makes it no ` +
        'definition: take the comment out of the line';
      const body =
        '[a][r] and [b][s]\n\n[r]: <!-- old.md --> 02-plan.md\n' +
        '[s]: 02-plan.md <!-- x(1) -->\n\n' +
        '`[t]: <!-- old.md --> 02-plan.md`\n\n' +
        '[u]: 02-plan.md\n<!-- below -->';
      for (const text of [body, body.replaceAll('\n', '\r\n')]) {
        assert.deepEqual(brokenIn(text), [
          [7, '<!-- old.md -->', why('r')],
          [8, '<!-- x(1) -->', why('s')],
        ]);
      }
    });

    it('leaves a file that is not there what it was', () => {
      assert.deepEqual(brokenIn('[a](gone.md) [b](<!-- todo -->)'), [
        [
          5,
          'gone.md',
          `no such file: ${path.join('course', '01-mod', 'gone.md')}`,
        ],
        [5, '<!-- todo -->', REASON],
      ]);
    });
  });

  it('reports a player and a picture without their file', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-links-play-'));
    try {
      const dir = path.join(root, 'course', '01-mod');
      fs.mkdirSync(path.join(dir, '_files'), { recursive: true });
      fs.writeFileSync(path.join(dir, '_files', 'clip.mp4'), 'x');
      fs.writeFileSync(
        path.join(dir, '01-index.md'),
        [
          '<video src="_files/clip.mp4" poster="_files/gone.png"></video>',
          '<video src="_files/gone.mp4"></video>',
          '<audio><source src="_files/gone.mp3"></audio>',
          '<picture><source srcset="_files/gone-wide.png 2x">',
          '<img src="_files/clip.mp4"></picture>',
          '<video src="/root.mp4"><track src="https://example.org/en.vtt"></video>',
        ].join('\n') + '\n',
      );
      const { broken } = checkLinks({ root, roots: ['course'] });
      assert.deepEqual(
        broken.map((b) => [b.line, b.target]),
        [
          [1, '_files/gone.png'],
          [2, '_files/gone.mp4'],
          [3, '_files/gone.mp3'],
          [4, '_files/gone-wide.png'],
        ],
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('reads spaced, escaped and malformed targets without throwing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-links-odd-'));
    try {
      const dir = path.join(root, 'course', '01-mod');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, '02 two.md'), 'ok\n');
      fs.writeFileSync(
        path.join(dir, '01-index.md'),
        [
          '[spaced](<02 two.md>)',
          '[escaped](02%20two.md "Title")',
          '[spaced-gone](<99 gone.md>)',
          '[malformed](50%.md)',
        ].join('\n') + '\n',
      );
      const { broken } = checkLinks({ root, roots: ['course'] });
      assert.deepEqual(
        broken.map((b) => [b.line, b.target]),
        [
          [3, '99 gone.md'],
          [4, '50%.md'],
        ],
      );
      assert.match(broken[1].reason, /malformed/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('scans course/ alone when the config names no roots', () => {
    const root = makeProject();
    fs.mkdirSync(path.join(root, 'notes'));
    fs.writeFileSync(path.join(root, 'notes', 'a.md'), '[x](./gone.md)\n');
    try {
      _clearCache();
      const { broken, filesChecked } = checkLinks({ root });
      assert.equal(filesChecked, 2);
      assert.deepEqual(
        broken.map((b) => b.target),
        ['./99-missing.md'],
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      _clearCache();
    }
  });

  it('scans the roots checks.links.roots names in course.config.yml', () => {
    const root = makeProject();
    fs.mkdirSync(path.join(root, 'notes'));
    fs.writeFileSync(path.join(root, 'notes', 'a.md'), '[x](./gone.md)\n');
    fs.writeFileSync(
      path.join(root, 'course.config.yml'),
      'checks:\n  links:\n    roots: [course, notes]\n',
    );
    try {
      _clearCache();
      const { broken, filesChecked } = checkLinks({ root });
      assert.equal(filesChecked, 3);
      assert.deepEqual(broken.map((b) => b.target).sort(), [
        './99-missing.md',
        './gone.md',
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      _clearCache();
    }
  });

  it('skips a configured root that does not exist', () => {
    const root = makeProject();
    try {
      const { filesChecked } = checkLinks({ root, roots: ['course', 'nope'] });
      assert.equal(filesChecked, 2);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
