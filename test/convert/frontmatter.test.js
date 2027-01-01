const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const matter = require('gray-matter');
const { growth } = require('../helpers/growth');
const {
  dropFrontmatterKey,
  insertFrontmatterKey,
  parseFrontmatter,
  replaceFrontmatterKey,
  serializeFrontmatter,
  setFrontmatterKey,
} = require('../../lib/convert/frontmatter');
const { RefusalError } = require('../../lib/errors');

describe('parseFrontmatter', () => {
  it('parses YAML frontmatter and body content', () => {
    const input =
      '---\ntitle: Hello\ncanvas_type: page\n---\n\nBody text here.';
    const { data, content } = parseFrontmatter(input);

    assert.equal(data.title, 'Hello');
    assert.equal(data.canvas_type, 'page');
    assert.match(content.trim(), /^Body text here\.$/);
  });

  it('returns empty data when no frontmatter is present', () => {
    const input = 'Just plain content.';
    const { data, content } = parseFrontmatter(input);

    assert.deepEqual(data, {});
    assert.match(content.trim(), /^Just plain content\.$/);
  });

  it('handles empty input', () => {
    const { data, content } = parseFrontmatter('');
    assert.deepEqual(data, {});
    assert.equal(content, '');
  });

  it('preserves complex frontmatter types', () => {
    const input = [
      '---',
      'title: Test',
      'points_possible: 10',
      'submission_types:',
      '  - online_upload',
      '  - online_text_entry',
      'published: true',
      '---',
      '',
      'Content.',
    ].join('\n');

    const { data } = parseFrontmatter(input);
    assert.equal(data.points_possible, 10);
    assert.deepEqual(data.submission_types, [
      'online_upload',
      'online_text_entry',
    ]);
    assert.equal(data.published, true);
  });
});

describe('parseFrontmatter on a text it has read before', () => {
  it('refuses what does not parse every time', () => {
    const broken = '---\ntitle: "Open\n---\n\nBody\n';
    for (let i = 0; i < 3; i++) {
      assert.throws(() => parseFrontmatter(broken), /double quoted/);
    }
  });

  it('refuses it by name as a refusal when the file is named', () => {
    const broken = '---\ntitle: "Open\n---\n\nBody\n';
    for (let i = 0; i < 2; i++) {
      assert.throws(
        () => parseFrontmatter(broken, 'course/01-a/02-open.md'),
        (err) =>
          err instanceof RefusalError &&
          err.name === 'FrontmatterYamlError' &&
          /^course\/01-a\/02-open\.md:2: the frontmatter is not valid YAML \(unexpected end of the stream within a double quoted scalar\)\. The quotes around the value of `title` do not close/.test(
            err.message,
          ) &&
          !err.message.includes('\n'),
      );
    }
    // Without a name the same message, for a caller that names the file.
    assert.throws(
      () => parseFrontmatter(broken),
      (err) => {
        assert.match(err.message, /^line 2: the frontmatter is not valid/);
        assert.equal(err.describe('a.md'), `a.md:2: ${err.detail}`);
        return true;
      },
    );
  });

  // The line an author has to look at, and what to do there. YAML itself
  // notices an unclosed quote at the end of the block.
  const BLOCKS = [
    ['a colon', 'published: true\ntitle: A: b', 3, 'title: "A: b"'],
    ['a colon at the end', 'title: Read this:', 2, 'title: "Read this:"'],
    ['a quote left open', 'title: "Page\npublished: true', 2, 'do not close'],
    ['a quote inside', "title: 'It's fine'", 2, 'one stands inside'],
    ['an at sign', 'title: @home', 2, 'title: "@home"'],
    ['a star', 'title: *star', 2, 'title: "*star"'],
    ['the same key twice', 'title: A\ntitle: B', 3, 'Correct the block'],
    ['a merge', '<<<<<<< HEAD\ntitle: A\n=======', 2, 'marks of a merge'],
    ['no space', 'title:Loops', 2, 'a space after the colon'],
    ['a list', '- one\n- two', 2, 'no `key: value` line'],
  ];
  for (const [name, block, line, advice] of BLOCKS) {
    for (const [endings, newline, mark] of [
      ['LF', '\n', ''],
      ['CRLF with a byte order mark', '\r\n', '\uFEFF'],
    ]) {
      it(`points at ${name} (${endings})`, () => {
        const text =
          mark + `---\n${block}\n---\n\nBody\n`.replaceAll('\n', newline);
        assert.throws(
          () => parseFrontmatter(text, 'a.md'),
          (err) => {
            assert.ok(err.message.startsWith(`a.md:${line}: `), err.message);
            assert.ok(err.message.includes(advice), err.message);
            assert.ok(!/[\r\n]/.test(err.message));
            return true;
          },
        );
      });
    }
  }

  it('says that a block has no end', () => {
    assert.throws(
      () => parseFrontmatter('---\ntitle: X\n\nSome prose\n\nMore: prose\n'),
      /The block has no closing `---` line/,
    );
  });

  it('gives each caller an object of its own', () => {
    const text = '---\ntitle: Mine\n---\n\nBody\n';
    parseFrontmatter(text).data.title = 'Changed';
    assert.equal(parseFrontmatter(text).data.title, 'Mine');
  });
});

describe('parseFrontmatter on a block of many lines', () => {
  it('takes its time by the length of a run of blank lines', () => {
    for (const page of [
      (n) => `---\ntitle: a\n${'\n'.repeat(n)}b: [\n---\n`,
      (n) => `---\ntitle: a\n${'\n'.repeat(n)}b: 1\n---\n`,
      (n) => `---\r\ntitle: a\r\n${'\r\n'.repeat(n / 2)}b: 1\r\n---\r\n`,
    ]) {
      const ratio = growth((text) => {
        try {
          parseFrontmatter(text);
        } catch (err) {
          assert.equal(err.name, 'FrontmatterYamlError');
        }
      }, page);
      assert.ok(
        ratio < 5,
        `${ratio.toFixed(1)} times the time for each character of ${page}`,
      );
    }
  });

  it('splits a file as gray-matter does, whose parser it hands the block', () => {
    const answer = (read) => {
      try {
        const { data, content } = read();
        return { data, content };
      } catch (err) {
        const { reason, mark } = err.cause ?? err;
        return { reason, line: mark.line };
      }
    };
    for (const text of [
      '',
      'Body\n---\na: 1\n---\n',
      '---',
      '---\n',
      '---\n---',
      '---\n---\nBody',
      '---\n\n \t\n---\n\nBody\n',
      '--- \na: 1\n--- \nBody\n',
      '----\na: 1\n----\n',
      '---\na: 1\n----\nBody\n',
      '---\na: 1\n---Body\n',
      '---\na: 1\n\n\n# c\n',
      '---\n# only\n\n  # comments\n---\nBody\n',
      '---\n#\n---\nBody\n',
      '---\n\t# after a tab\n---\nBody\n',
      '---\n\u00a0# after a hard space\n---\nBody\n',
      '---\n\u00a0\n---\nBody\n',
      '---\nnull\n---\nBody\n',
      '---\nfalse\n---\nBody\n',
      '---\na: |\n  one\n\n  # two\n---\n\n\nBody\n',
      '---\r\na: 1\r\n---\r\n\r\nBody\r\n',
      '\uFEFF---\na: 1\n---\nBody\n',
      '\uFEFFBody\n',
      '---\na: [1\n---\nBody\n',
      '---\n\n\na: b: c\n',
    ]) {
      assert.deepEqual(
        answer(() => parseFrontmatter(text)),
        answer(() => matter(text, {})),
        JSON.stringify(text),
      );
    }
  });
});

describe('serializeFrontmatter', () => {
  it('produces a valid frontmatter string', () => {
    const data = { title: 'Hello', canvas_type: 'page' };
    const content = 'Body text.';
    const result = serializeFrontmatter(data, content);

    assert.match(result, /^---\n/);
    assert.match(result, /title: Hello/);
    assert.match(result, /canvas_type: page/);
    assert.match(result, /---\n/);
    assert.match(result, /Body text\./);
  });

  it('round-trips through parse and serialize', () => {
    const original =
      '---\ntitle: Round Trip\ncanvas_type: assignment\n---\n\nSome body.\n';
    const { data, content } = parseFrontmatter(original);
    const serialized = serializeFrontmatter(data, content);
    const reparsed = parseFrontmatter(serialized);

    assert.deepEqual(reparsed.data, data);
    assert.equal(reparsed.content.trim(), content.trim());
  });

  it('handles empty data', () => {
    const result = serializeFrontmatter({}, 'Content only.');
    assert.match(result, /Content only\./);
  });

  it('writes an emoji as itself rather than as a \\U escape', () => {
    // gray-matter bundles a js-yaml 3 of its own, and that dumper walks a
    // string by UTF-16 code unit: each half of an emoji's surrogate pair reads
    // as unprintable, so the whole title is forced into double quotes and comes
    // out as `title: "\U0001F3E5 Afwezig"`. Every parser reads that back, which
    // is why the round-trip test above never caught it. What it costs is the
    // author who opens the file, and the Course Manager tree that shows the
    // escape where the icon should be.
    const result = serializeFrontmatter(
      { title: '\u{1F3E5} Afwezig' },
      'Body.',
    );

    assert.match(result, /title: \u{1F3E5} Afwezig/u);
    assert.ok(!result.includes('\\U'), `escaped the emoji: ${result}`);
  });
});

describe('insertFrontmatterKey', () => {
  it('adds the key and leaves every other byte of the block alone', () => {
    // The three things `serializeFrontmatter` destroys on the way through
    // `matter.stringify`, which is why this function exists at all: a YAML
    // comment is dropped, `canvas_type:   assignment` is respaced, and
    // `tags: [ intro , welcome ]` is rewritten as a two-line list.
    const original = [
      '---',
      '# The Canvas type is deliberate: this is graded.',
      'canvas_type:   assignment',
      'tags: [ intro , welcome ]',
      '---',
      '',
      'Body text.',
      '',
    ].join('\n');

    const result = insertFrontmatterKey(original, 'title', 'Welcome');

    assert.equal(
      result,
      [
        '---',
        'title: Welcome',
        '# The Canvas type is deliberate: this is graded.',
        'canvas_type:   assignment',
        'tags: [ intro , welcome ]',
        '---',
        '',
        'Body text.',
        '',
      ].join('\n'),
    );
    // And the block still means what it meant.
    const { data } = parseFrontmatter(result);
    assert.equal(data.canvas_type, 'assignment');
    assert.deepEqual(data.tags, ['intro', 'welcome']);
  });

  it('escapes a value so the parser hands back the string that went in', () => {
    // A title is a filename with its prefix stripped and its hyphens turned
    // into spaces (`displayTitle` in lib/convert/course-scanner.js), so it is
    // not a string anybody sanitised for YAML. Each of these breaks a bare
    // scalar in a different way: `Yes` and `2024` change type, `#` opens a
    // comment, `:` ends the key, padding is eaten, a newline ends the line, and
    // an emoji is the one gray-matter's own dumper would escape.
    const titles = [
      'Welcome',
      'Notes: Part One',
      '#Tag',
      'Yes',
      'Off',
      'Null',
      '2024',
      '1.5',
      '  Padded  ',
      'Quote "Inside"',
      "Apostrophe's",
      '- Dashy',
      '[Bracket]',
      '*Star',
      '&Amp',
      'Tab\tSep',
      'Line\nBreak',
      '---',
      '\u{1F3E5} Afwezig',
      '\u{1F233} Symboolgebruik [Verwijderen als je dit niet doet]',
    ];

    for (const title of titles) {
      const result = insertFrontmatterKey(
        '---\ncanvas_type: page\n---\n\nBody.\n',
        'title',
        title,
      );
      const { data } = parseFrontmatter(result);
      assert.equal(
        data.title,
        title,
        `did not round-trip: ${JSON.stringify(title)}`,
      );
      assert.equal(
        data.canvas_type,
        'page',
        `the escaping swallowed the next key: ${JSON.stringify(title)}`,
      );
    }
  });

  it('gives a file with no frontmatter a block, and the blank line after it', () => {
    assert.equal(
      insertFrontmatterKey('Just a body.\n', 'title', 'Welcome'),
      '---\ntitle: Welcome\n---\n\nJust a body.\n',
    );
  });

  it('gives an empty file the block and nothing after it', () => {
    // The trailing blank line the branch above needs is the one thing Prettier
    // strips from a file that is only frontmatter.
    assert.equal(
      insertFrontmatterKey('', 'title', 'Welcome'),
      '---\ntitle: Welcome\n---\n',
    );
  });

  it('writes the line with the line ending the file already uses', () => {
    assert.equal(
      insertFrontmatterKey(
        '---\r\ncanvas_type: page\r\n---\r\n\r\nBody.\r\n',
        'title',
        'Welcome',
      ),
      '---\r\ntitle: Welcome\r\ncanvas_type: page\r\n---\r\n\r\nBody.\r\n',
    );
  });

  it('refuses an opening fence with no closing one rather than guessing', () => {
    // gray-matter reads this file as YAML all the way to the end, so a key
    // spliced in "after the opening fence" would land in the author's prose.
    assert.equal(
      insertFrontmatterKey('---\n\nBody.\n', 'title', 'Welcome'),
      null,
    );
  });

  it('refuses a block written in one of gray-matter’s other languages', () => {
    assert.equal(
      insertFrontmatterKey(
        '---js\nmodule.exports = { a: 1 };\n---\nBody.\n',
        'title',
        'X',
      ),
      null,
    );
  });

  it('still refuses a string gray-matter has already been asked about', () => {
    // The call order every caller really uses, and the one the two tests above
    // do not reach. `matter()` caches by input string and hands back
    // `Object.assign({}, cached)` on a hit — and `.matter`, unlike everything
    // else on that object, is non-enumerable, so the copy does not have it.
    // A refusal that asked gray-matter whether it saw frontmatter therefore
    // held on the first call for a string and collapsed on every later one,
    // letting a second `---` block be written above the author's and pushing
    // all of their keys into the body.
    for (const text of [
      '---\ncanvas_type: assignment\npoints_possible: 20\n',
      // gray-matter strips the BOM before it looks for the delimiter, so a
      // detection that does not strip it too calls this file frontmatter-free
      // and writes a block above keys that are already there.
      '﻿---\ncanvas_type: assignment\npoints_possible: 20\n',
    ]) {
      const before = parseFrontmatter(text).data;
      assert.equal(
        insertFrontmatterKey(text, 'title', 'Welcome'),
        null,
        `refused only until gray-matter had seen it: ${JSON.stringify(text)}`,
      );
      // And the reading it refuses over is a real one: there are keys here to
      // lose.
      assert.ok(Object.keys(before).length > 0);
    }
    // A `---js` block is never handed to gray-matter at all (C-03): the
    // reading throws, and the insert refuses after it as before.
    const js = '---js\nmodule.exports = { a: 1 };\n---\nBody.\n';
    assert.throws(() => parseFrontmatter(js), /opens with "---js"/);
    assert.equal(insertFrontmatterKey(js, 'title', 'Welcome'), null);
  });

  it('adds a block above a thematic break, which is not frontmatter', () => {
    // Four dashes is where gray-matter stops calling it a delimiter, so there
    // is nothing above to demote and a block is the right thing to add. The
    // rule is mirrored from gray-matter rather than guessed at, so this is the
    // edge that says the mirror is the right shape.
    const result = insertFrontmatterKey('----\nBody.\n', 'title', 'Welcome');
    assert.equal(result, '---\ntitle: Welcome\n---\n\n----\nBody.\n');
    assert.deepEqual(parseFrontmatter(result).data, { title: 'Welcome' });
  });
});

describe('replaceFrontmatterKey', () => {
  it('replaces one line and leaves comments and spacing elsewhere alone', () => {
    const original =
      '---\n# a comment\ntitle:   Spaced\nfile_ref: _files/a.pdf # old\ntags: [ a , b ]\n---\n\nBody.\n';
    assert.equal(
      replaceFrontmatterKey(original, 'file_ref', '../_files/b.pdf'),
      '---\n# a comment\ntitle:   Spaced\nfile_ref: ../_files/b.pdf\ntags: [ a , b ]\n---\n\nBody.\n',
    );
  });

  it('escapes the new value the way serializeFrontmatter would', () => {
    const result = replaceFrontmatterKey(
      '---\ntitle: Old\n---\n',
      'title',
      'Yes: a colon',
    );
    assert.equal(parseFrontmatter(result).data.title, 'Yes: a colon');
  });

  it('keeps CRLF line endings', () => {
    assert.equal(
      replaceFrontmatterKey(
        '---\r\nfile_ref: a.pdf\r\n---\r\n',
        'file_ref',
        'b.pdf',
      ),
      '---\r\nfile_ref: b.pdf\r\n---\r\n',
    );
  });

  it('returns null for a missing, repeated or multi-line key, or no block', () => {
    assert.equal(
      replaceFrontmatterKey('---\ntitle: A\n---\n', 'file_ref', 'x'),
      null,
    );
    assert.equal(
      replaceFrontmatterKey(
        '---\nfile_ref: a\nfile_ref: b\n---\n',
        'file_ref',
        'x',
      ),
      null,
    );
    assert.equal(
      replaceFrontmatterKey(
        '---\nfile_ref: >\n  a.pdf\n---\n',
        'file_ref',
        'x',
      ),
      null,
    );
    assert.equal(
      replaceFrontmatterKey(
        '---\nfile_ref:\n  - a.pdf\n---\n',
        'file_ref',
        'x',
      ),
      null,
    );
    assert.equal(replaceFrontmatterKey('Body only.\n', 'file_ref', 'x'), null);
  });
});

describe('setFrontmatterKey', () => {
  const set = (text, value) => setFrontmatterKey(text, 'published', value);

  it('adds the key at the end of the block and touches nothing else', () => {
    const text =
      '---\ntitle:   Task # mine\ntags: [ a , b ]\n---\n\nBody  \n---\nmore\n';
    assert.equal(
      set(text, true),
      '---\ntitle:   Task # mine\ntags: [ a , b ]\npublished: true\n---\n\nBody  \n---\nmore\n',
    );
  });

  it('replaces the line the key has, whatever it says', () => {
    for (const line of [
      'published: false',
      'published:',
      'published:   "no" # for now',
      'published : yes',
    ]) {
      assert.equal(
        set(`---\ntitle: A\n${line}\npoints_possible: 5\n---\nBody\n`, true),
        '---\ntitle: A\npublished: true\npoints_possible: 5\n---\nBody\n',
        line,
      );
    }
  });

  it('keeps CRLF, a byte order mark and a missing final newline', () => {
    assert.equal(
      set('\uFEFF---\r\ntitle: A\r\n---\r\nBody', false),
      '\uFEFF---\r\ntitle: A\r\npublished: false\r\n---\r\nBody',
    );
    assert.equal(
      set('---\r\npublished: true\r\n---\r\n\r\nBody\r\n', false),
      '---\r\npublished: false\r\n---\r\n\r\nBody\r\n',
    );
  });

  it('returns the text as it is when the key says so already', () => {
    const text = '---\npublished: true # yes\n---\nBody\n';
    assert.equal(set(text, true), text);
  });

  it('gives a file without frontmatter a block, and fills an empty one', () => {
    assert.equal(set('Body\n', false), '---\npublished: false\n---\n\nBody\n');
    assert.equal(
      set('---\n---\nBody\n', true),
      '---\npublished: true\n---\nBody\n',
    );
  });

  it('refuses a block it cannot change by one line', () => {
    for (const text of [
      '---\n{ title: A }\n---\nBody\n',
      '---\ntitle: [\n---\nBody\n',
      '---\ntitle: A\n',
      '---\npublished:\n  - 1\n---\nBody\n',
      '---js\n{ title: 1 }\n---\nBody\n',
    ]) {
      assert.equal(set(text, true), null, text);
    }
  });
});

describe('dropFrontmatterKey', () => {
  const drop = (text) => dropFrontmatterKey(text, 'published');

  it('takes out the line of the key and nothing else', () => {
    assert.equal(
      drop(
        '---\r\ntitle:  A # mine\r\npublished: true\r\ntags: [a]\r\n---\r\nB',
      ),
      '---\r\ntitle:  A # mine\r\ntags: [a]\r\n---\r\nB',
    );
  });

  it('undoes setFrontmatterKey, also for a file without frontmatter', () => {
    for (const text of ['Body\n', '---\ntitle: A\n---\n\nBody\n']) {
      assert.equal(drop(setFrontmatterKey(text, 'published', false)), text);
    }
  });

  it('returns a text without the key as it is', () => {
    for (const text of ['Body\n', '---\ntitle: A\n---\npublished: true\n']) {
      assert.equal(drop(text), text);
    }
  });

  it('gives one text for a body without a block, with an empty one and with the key alone', () => {
    for (const newline of ['\n', '\r\n']) {
      for (const text of [
        'Body\n',
        '\nBody\n',
        '\n\nBody\n',
        '---\n---\nBody\n',
        '---\n---\n\nBody\n',
        '\uFEFFBody\n',
        '\uFEFF\nBody\n',
        '\uFEFF---\n---\n\nBody\n',
        '',
        '---\n---\n',
      ].map((each) => each.replaceAll('\n', newline))) {
        const bare = text.replace(/^\uFEFF/, '');
        const dropped = drop(text).replace(/^\uFEFF/, '');
        assert.equal(
          drop(setFrontmatterKey(text, 'published', true)),
          dropped,
          JSON.stringify(text),
        );
        const body = bare.replace(/^---\r?\n---\r?\n/, '');
        assert.equal(dropped, body.replace(/^\r?\n/, ''));
      }
    }
  });

  it('keeps an empty line that a block below it depends on', () => {
    // Without the line the block would be the frontmatter of the file, so a
    // file that loses it has to read as another one.
    const block = '---\ntitle: A\n---\nBody\n';
    assert.equal(drop(`\n${block}`), `\n${block}`);
    assert.equal(drop(block), block);
  });

  it('gives one text for a body that starts with a line, whatever is above it', () => {
    for (const newline of ['\n', '\r\n']) {
      const body = '---\nBody\n'.replaceAll('\n', newline);
      for (const above of ['\n', '---\n---\n', '---\n---\n\n', '\uFEFF\n']) {
        const text = above.replaceAll('\n', newline) + body;
        assert.equal(drop(text), `\n${body}`, JSON.stringify(text));
        for (const published of [true, false]) {
          const said = setFrontmatterKey(text, 'published', published);
          assert.equal(drop(said), `\n${body}`, JSON.stringify(said));
        }
      }
    }
  });
});
