const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { serializePage } = require('../../cli/build-glossary');
const {
  parseFrontmatter,
  serializeFrontmatter,
} = require('../../lib/convert/frontmatter');
const { publishedValue } = require('../../lib/project/publish-state');
const { publishedKey, readFrontmatter } = require('../../vscode/helpers');
const { tempDir } = require('../helpers/temp-dir');

/**
 * What the extension reads in a frontmatter block, against what the engine
 * does. The extension ships without dependencies, so it reads YAML by hand
 * (`topLevelScalars` in vscode/helpers.js), and the engine is the test:
 * whatever `parseFrontmatter` makes of a block, the tree has to go by.
 */

const COURSE = path.resolve(__dirname, '../../starter/course');
const page = path.join(tempDir('cw-ext-frontmatter-'), 'page.md');

/** What the extension makes of a page. */
function extensionReads(text) {
  fs.writeFileSync(page, text);
  return {
    ...readFrontmatter(page),
    published: publishedKey(page, 'markdown'),
  };
}

/**
 * What the engine does with it, by key: a type that is empty, zero or false is
 * a page and such a title none (`buildFileItem` in
 * lib/convert/course-scanner.js), and only the two booleans are a publish
 * state. A block it refuses gives a page without a title.
 */
function engineReads(text) {
  let data;
  try {
    ({ data } = parseFrontmatter(text));
  } catch {
    return {
      canvasType: 'page',
      title: null,
      externalUrl: null,
      published: undefined,
    };
  }
  const shown = (value) => (value ? String(value) : null);
  return {
    canvasType: shown(data.canvas_type) ?? 'page',
    title: shown(data.title),
    externalUrl: shown(data.external_url),
    published: publishedValue(data),
  };
}

/** Both answers, in either line ending and behind a byte order mark or not. */
function assertAgreed(text) {
  for (const newline of ['\n', '\r\n']) {
    for (const mark of ['', '\uFEFF']) {
      const file = mark + text.replaceAll('\n', newline);
      assert.deepEqual(
        extensionReads(file),
        engineReads(file),
        JSON.stringify(file),
      );
    }
  }
}

const block = (yaml) => `---\n${yaml}\n---\n\ntitle: Body\n`;

/** The values a writer has to quote, fold or leave alone with care. */
const HARD_VALUES = [
  '📘 Loops',
  'Loops: an introduction',
  'C# and F#',
  'Loops # not a comment',
  '# Loops',
  'She said "hi"',
  "It's 'quoted'",
  `"Both" aren't`,
  '>- folded?',
  '| literal?',
  '- a dash',
  '? a question',
  '@home',
  '`code`',
  '[a, b]',
  '{ a: b }',
  '&anchor',
  '*alias',
  '!tag',
  '%percent',
  'C:\\new\\table',
  'ends in a backslash\\',
  'ends in a space ',
  ' starts with one',
  'two\nlines',
  'three\n\nlines\n',
  '  indented\nlines',
  'a tab\there',
  'a bell \x07',
  'é ñ \u00a0 \u2028',
  '',
  ' ',
  'true',
  'Yes',
  'null',
  '~',
  '123',
  '0x1F',
  '010',
  '1_000',
  '12:30',
  '1.50',
  '.5',
  '1e3',
  '.inf',
  '.nan',
  '2026-09-08',
  // No date to YAML 1.1, so the engine writes these two without quotes.
  '2026-9-8',
  '2026-09-08 12:30:00 sharp',
  'ends in a no-break space\u00a0',
  '\u00a0starts with one',
  '<<',
  '=',
  '...',
  `https://example.test/${'a-very-long-path/'.repeat(20)}?a=1&b=2#part`,
  `${'A very long title '.repeat(20)}: the end`,
  true,
  false,
  null,
  0,
  123,
  -1.5,
  1e21,
];

/** What an author types by hand, in every style YAML has for one value. */
const BY_HAND = [
  // Plain, over one line and over more.
  'title: Loops',
  'title:    Loops   ',
  'title : Loops',
  'title:\tLoops',
  "title: It's #1 in C#",
  'title: Loops # the third week',
  'title: a:b http://example.test/#x',
  'title: Loops\n  and more\n\n  after a gap\ncanvas_type: quiz',
  'title:\n  Loops\ncanvas_type: quiz',
  'title: # to do\n  # still\n  Loops\ncanvas_type: quiz',
  'title:\ncanvas_type: quiz',
  'title: # to do',
  '# a comment\n\ntitle: Loops\n\n# canvas_type: quiz\n',
  '  title: Loops\n  canvas_type: quiz',
  '"title": Loops\n\'canvas_type\': quiz',
  // White space that is none to YAML, which knows the space and the tab.
  'title: Loops\u00a0',
  'title: Loops\u00a0# no comment',
  'title: \uFEFF',
  'title: a\u2028b\ncanvas_type: quiz',
  'title: Loops\u00a0:\u00a0an introduction',
  // A text that is nearly a date.
  'title: 2026-9-8',
  'title: 2026-09-08 12:30:00 sharp',
  // The end of the document, which the engine writes below a text that ends
  // in blank lines.
  'title: Loops\n...',
  'title: Loops\n... # the end\n\n# and no more',
  '  title: Loops\n...',
  'title: |+\n  Loops\n\n...',
  // Quoted.
  '"<<": a\ntitle: Loops',
  "title: 'It''s ''quoted'''",
  "title: 'C:\\new' # a comment",
  "title: ''",
  'title: ""',
  'title: "say \\"hi\\"" # a comment',
  'title: "\\U0001F4D8 Caf\\u00e9 \\xe9 \\t\\n\\\\ \\/ \\_ \\N \\L \\e"',
  'title: "one\n  line\n\n  and \\\n  another"',
  "title: 'one\n  line\n\n  and another'",
  'title: "runs on\nat the margin"\ncanvas_type: quiz',
  // Blocks, with each chomping mark and a width.
  ...['>', '|'].flatMap((style) =>
    ['', '-', '+', '2', '2-', '-2', '+1', ' # why'].map(
      (mark) =>
        `title: ${style}${mark}\n\n  Loops\n  and more\n\n    deeper\n  back\n\n\ncanvas_type: quiz`,
    ),
  ),
  'external_url: >-\n  https://example.test/x\ntitle: Platform',
  'external_url: >\n  https://example.test/x\ntitle: Platform',
  'external_url: |-\n  https://example.test/x',
  'title: >-\ncanvas_type: quiz',
  'title: |+\n\n',
  // The values that are no text.
  ...[
    'true True TRUE tRue false yes on ~ null Null nULL',
    '0 7 -7 +7 007 010 08 0b101 0o17 0x1F -0x1f 1_000 1__0 _1 1_',
    '12:30 08:30 1:60 0:30 190:20:30 1:20.5',
    '1.5 1.10 -1.5 +.5 .5 1. 1e3 1E-3 1.5e+3 e3 1_0.5 0.0',
    '.inf -.INF +.Inf .nan .NaN -.nan . .. = <<',
  ]
    .join(' ')
    .split(' ')
    .flatMap((value) => [
      `title: ${value}`,
      `canvas_type: ${value} # why`,
      `external_url: ${value}`,
      `published: ${value}`,
      `published: "${value}"`,
    ]),
  // Beside values that are no single one, and below them.
  'tags: [a, "b]", {title: no}]\ntitle: Loops',
  'tags: [\na,\ntitle: no\n]\ntitle: Loops',
  "tags: [don't, a] # ]\ntitle: Loops",
  'tags:\n- a\n- title: no\ntitle: Loops',
  'tags:\n  - a\n  - title: no\ntitle: Loops',
  'nested:\n  title: no\n\n  # a comment\n  canvas_type: no\ntitle: Loops',
  'description: |\n  title: no\n  canvas_type: no\ntitle: Loops',
  'constructor: a\n__proto__: b\ntitle: Loops',
];

/** What the engine refuses whole, so that no key in it has a value. */
const REFUSED = {
  'a key written twice': 'title: One\ncanvas_type: quiz\ntitle: Two',
  'another key written twice': 'title: One\ntags: [a]\ntags: [b]',
  'a colon and a space in a plain text':
    'title: Loops: an introduction\npublished: false',
  'a line that is no key': 'title: Loops\nand more',
  'a key without a space behind it': 'title:Loops',
  'a list': '- title',
  'text behind a quoted one': 'title: "Loops" and more',
  'a quote that is not closed': 'title: "Loops\ncanvas_type: quiz',
  'an escape there is none of': 'title: "C:\\dir"',
  'an address with a % in front': 'title: %5B',
  'a list that is not closed': 'tags: [a\ntitle: Loops',
  'a text beside its mark': 'title: >- Loops',
  'a key that is further in': 'title: "Loops"\n  canvas_type: quiz',
  'a no-break space behind the colon': 'title:\u00a0Loops\ncanvas_type: quiz',
  'a character that cannot be printed': 'title: Loops\x07',

  'a list on the line of its key': 'title: Loops\ntags: - a',
  'a dash for a value': 'title: Loops\ntags: -',
  'nothing to merge': 'title: Loops\n<<:',
  'a text to merge': '<<: a\ntitle: Loops',
  'a list to merge': 'title: Loops\n<<: [a]',
  'a tab in front of two keys': '\ttitle: Loops\n\tcanvas_type: quiz',
  'a colon for a key': 'title: Loops\n: :',
  'more after the end of the document': 'title: Loops\n...\ncanvas_type: quiz',
  'an end of the document that is further in': '  title: Loops\n  ...',
  'an anchor in front of a key': '&a title: Loops',
  'a tag in front of a key': '!!str title: Loops',
  'an anchor alone below': 'title: Loops\n&a',
  'a tag alone below': 'title: Loops\n!',
  'a brace below': 'title: Loops\n{',
  'a percent sign below': 'title: Loops\n%',
};

/**
 * Pages whose block was never closed, so that it runs on into the text, which
 * the engine refuses for what the text starts with.
 */
const NEVER_CLOSED = [
  '---\ntitle: Loops\n\n![A picture](picture.png)\n',
  '---\ntitle: Loops\n\n**Read this first.** Then the rest.\n',
  '---\ntitle: Loops\n\n* one\n* two\n',
  '---\ntitle: Loops\n\n{{ a shortcode }}\n',
  '---\ntitle: Loops\n\n&nbsp;\n',
  '---\ntitle: Loops\n\n- one\n- two\n',
  '---\ntitle: Loops\n\n> A quote.\n',
  '---\ntitle: Loops\n\n1. one\n',
];

/** What the engine reads and the extension takes for a key that is not there. */
const NOT_READ = {
  'a list': ['title: [Loops]', 'title'],
  'a list under the key': ['title:\n  - Loops', 'title'],
  'a mapping': ['title: { a: b }', 'title'],
  'a mapping under the key': ['title:\n  a: b', 'title'],
  'a mapping behind a question mark': ['title:\n  ? a\n  : b', 'title'],
  'a list in a block that is further in': ['  title:\n    - Loops', 'title'],
  'a date': ['title: 2026-09-08', 'title'],
  'a moment': ['title: 2026-09-08 12:30:00', 'title'],
  'a moment elsewhere': ['title: 2026-9-8t12:30:00.5 +02:00', 'title'],
};

/**
 * What the engine reads and the extension does not read at all: a block with a
 * line in a form it does not know, where it cannot tell a rare way of writing
 * from a mistake. The page goes by its file name, as one the engine refuses.
 */
const BLOCK_NOT_READ = {
  'an anchor': ['canvas_type: quiz\ntitle: &name Loops', 'canvas_type'],
  'an alias': ['a: &name Loops\ntitle: *name', 'title'],
  'a tag': ['title: !!str 123\ncanvas_type: quiz', 'canvas_type'],
  'a key behind a question mark': ['? title\n: Loops', 'title'],
  'a key that is merged in': ['a: &a { title: Loops }\n<<: *a', 'title'],
  'a key below one that is merged in': ['<<: { a: b }\ntitle: Loops', 'title'],
  'a block in braces': ['{ title: Loops, published: false }', 'title'],

  'a key in brackets': ['title: Loops\n[a]: b', 'title'],
  'a tab in front of a key': ['\ttitle: Loops', 'title'],
  'a tab in front of a list': ['title: Loops\ntags:\n- a\n\t- b', 'title'],
  'a bell in a comment': ['title: Loops # \x07', 'title'],

  // A text between quotes runs on at any indentation, and the CLI reads these
  // two. Its second line is no key.
  'a quoted text in a list that runs on at the margin': [
    'canvas_type: quiz\ntags:\n  - "a\ntitle: x"',
    'canvas_type',
  ],
  'and one below a key': [
    "canvas_type: quiz\nmeta:\n  note: 'one\ntitle: Wrong\n  two'",
    'canvas_type',
  ],
};

/** Quotes inside a value the reader passes over, which end where it ends. */
const QUOTES_PASSED_OVER = [
  'meta:\n  note: "one\n    two"\ntitle: Right',
  "meta:\n  - 'one\n\n    two'\n  - three\ntitle: Right",
  'meta:\n  note: |\n    "Hello\n  more: >-\n    \'Hi\ntitle: "Right"',
  'tags:\n  - don\'t\n  - say "hi\ntitle: "Right"',
  'meta:\n  "a key": "closed" # "\n  other: x\ntitle: "Right"',
];

describe('the extension reads frontmatter as the engine does', () => {
  it('in every page of the starter', () => {
    const pages = fs
      .readdirSync(COURSE, { recursive: true })
      .filter((name) => name.endsWith('.md'));
    assert.ok(pages.length > 20, `${pages.length} pages`);
    for (const name of pages) {
      assertAgreed(
        fs
          .readFileSync(path.join(COURSE, name), 'utf8')
          .replaceAll('\r\n', '\n'),
      );
    }
  });

  it('in whatever form the engine writes a value', () => {
    for (const value of HARD_VALUES) {
      for (const key of ['title', 'canvas_type', 'external_url', 'published']) {
        const data = { sidebar_position: 2, [key]: value, last: 'x' };
        assertAgreed(serializeFrontmatter(data, 'Body\n'));
        assertAgreed(serializePage(data, 'Body'));
      }
    }
  });

  it('in every style an author types one by hand', () => {
    for (const yaml of BY_HAND) {
      assertAgreed(block(yaml));
      assert.doesNotThrow(() => parseFrontmatter(block(yaml)), yaml);
    }
  });

  it('with the quotes and the folds of a real page taken off', () => {
    // Written out, because the two readers agreeing says nothing of what
    // they agree on.
    assert.deepEqual(
      extensionReads(
        block(
          'title: "\\U0001F4D8 Woordenlijst"\ncanvas_type: "external_url"\nexternal_url: >-\n  https://example.test/x\npublished: false # for now',
        ),
      ),
      {
        canvasType: 'external_url',
        title: '📘 Woordenlijst',
        externalUrl: 'https://example.test/x',
        published: false,
      },
    );
  });

  it('in a block without a closing line, which runs to the end', () => {
    assertAgreed('---\ntitle: Loops\ncanvas_type: assignment\n');
    assertAgreed('---\ntitle: Loops\n\nA page with text in it.\n');
    assertAgreed('---\n');
  });

  it('in a block the engine ends with `...`, below lines it has to keep', () => {
    const text = serializeFrontmatter({ title: 'Loops\n\n' }, 'Body\n');
    assert.match(text, /\n\.\.\.\n---\n/);
    assertAgreed(text);
    assert.equal(extensionReads(text).title, 'Loops\n\n');
  });

  it('and reads nothing in a block the engine refuses', () => {
    for (const [what, yaml] of Object.entries(REFUSED)) {
      assert.throws(() => parseFrontmatter(block(yaml)), undefined, what);
      assertAgreed(block(yaml));
    }
  });

  it('nor in one that was never closed and runs on into the text', () => {
    for (const text of NEVER_CLOSED) {
      assert.throws(() => parseFrontmatter(text), undefined, text);
      assertAgreed(text);
    }
  });

  it('short of these forms, which read as a key that is not there', () => {
    for (const [what, [yaml, key]] of Object.entries(NOT_READ)) {
      const { data } = parseFrontmatter(block(yaml));
      assert.ok(data[key], what);
      assert.deepEqual(
        extensionReads(block(yaml)),
        { canvasType: 'page', title: null, externalUrl: null, published: null },
        what,
      );
    }
  });

  it('nor these blocks, which it does not read at all', () => {
    for (const [what, [yaml, key]] of Object.entries(BLOCK_NOT_READ)) {
      const { data } = parseFrontmatter(block(yaml));
      assert.ok(data[key], what);
      assert.deepEqual(
        extensionReads(block(yaml)),
        {
          canvasType: 'page',
          title: null,
          externalUrl: null,
          published: undefined,
        },
        what,
      );
    }
  });

  it('and reads on past a quoted text inside a value it leaves out', () => {
    for (const yaml of QUOTES_PASSED_OVER) {
      assert.equal(engineReads(block(yaml)).title, 'Right', yaml);
      assertAgreed(block(yaml));
    }
  });

  it('and answers for a page of megabytes without a closing quote', () => {
    // The regular expression engine runs out of stack in such a page, and a
    // tree that throws shows no course at all.
    const text = `---\ntitle: "${'word word\n'.repeat(1500000)}`;
    assert.deepEqual(extensionReads(text), {
      canvasType: 'page',
      title: null,
      externalUrl: null,
      published: undefined,
    });
  });

  it('and a mistake inside a value it does not read, which it cannot see', () => {
    const text = block('title: Loops\ntags: { a: b: c }');
    assert.throws(() => parseFrontmatter(text));
    assert.equal(extensionReads(text).title, 'Loops');
  });
});
