const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { scanCourse } = require('../../lib/convert/course-scanner');
const { _validateModules: validateModules } = require('../../cli/validate');
const { tempDir } = require('../helpers/temp-dir');

/**
 * A comment in a block of HTML ends where an empty line ends the block, and the
 * website, Canvas and an export show what its author wrote below that line, a
 * solution for one. `validate` says so, and says of every other comment without
 * a `-->` what it hides. It says nothing of a comment that is closed and hidden
 * whole.
 */

const PAGE = '01-a/01-one.md';
const HEAD = '---\ntitle: One\n---\n\n';
/** The lines of the file before its body. */
const ABOVE = 4;

/** What is said of a `<!--` that the website shows as text. */
const AS_TEXT =
  'the `<!--` here starts no comment, so it is shown to students with what ' +
  'is behind it. A comment behind other text on its line has to close in ' +
  'its paragraph, and in a table in its cell: write the `-->` before the ' +
  'next empty line, or start the comment on a line of its own. For the ' +
  'characters themselves, write `\\<!--`.';

/** The warnings of a course with one page, by default in a course on Canvas. */
function warnings(body, { onCanvas = true, page = PAGE, config = '' } = {}) {
  const dir = tempDir('cw-cut-comment-');
  const files = {
    'course.config.yml': `title: Test\n${config}`,
    [`course/${page}`]: `${HEAD}${body}\n`,
  };
  if (onCanvas) files['.canvas-sync.json'] = '{}';
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const courseDir = path.join(dir, 'course');
  const found = validateModules(scanCourse(courseDir), courseDir, dir);
  assert.deepEqual(found.errors, []);
  return found.warnings;
}

const lines = (...all) => all.join('\n');
const AT_EMPTY_LINE =
  'the comment that starts here ends at the empty line below it, because it ' +
  'stands in a block of HTML. What is below the empty line is shown to ' +
  'students. Leave no empty line in a comment between two tags, or put the ' +
  'comment outside the tags.';

describe('a comment that an empty line ends in a block of HTML', () => {
  const SOLUTION = lines(
    '<div>',
    '<!-- solution',
    '',
    '42',
    '',
    '-->',
    '</div>',
  );

  for (const onCanvas of [true, false]) {
    it(`is a warning in a course ${onCanvas ? 'with' : 'without'} Canvas`, () => {
      assert.deepEqual(warnings(SOLUTION, { onCanvas }), [
        `${PAGE}:${ABOVE + 2}: ${AT_EMPTY_LINE}`,
      ]);
    });
  }

  for (const [what, line, body] of [
    ['on the line of the tag', 1, '<div><!-- a\n\n42 -->\n</div>'],
    ['below text of the page', 4, `Text.\n\n${SOLUTION}`],
    [
      'in a <details> block',
      3,
      lines(
        '<details>',
        '<summary>Solution</summary>',
        '<!-- later',
        '',
        '42 -->',
        '</details>',
      ),
    ],
    ['in a list item', 2, '- <div>\n  <!-- a\n\n  42 -->\n  </div>'],
    ['in a quote', 2, '> <div>\n> <!-- a\n>\n> 42 -->\n> </div>'],
    ['with code below the line', 2, '<div>\n<!-- a\n\n    42\n\n-->\n</div>'],
    ['that nothing closes', 2, '<div>\n<!-- a\n\n42\n\n</div>'],
    ['behind one that is closed', 2, '<div>\n<!-- a --> <!-- b\n\n42 -->'],
    ['with Windows line endings', 2, SOLUTION.replaceAll('\n', '\r\n')],
  ]) {
    it(`is one ${what}`, () => {
      assert.deepEqual(warnings(body), [
        `${PAGE}:${ABOVE + line}: ${AT_EMPTY_LINE}`,
      ]);
    });
  }

  it('is a warning each time', () => {
    const found = warnings(`${SOLUTION}\n\nText.\n\n${SOLUTION}`);
    assert.deepEqual(
      found.map((message) => message.split(': ')[0]),
      [`${PAGE}:${ABOVE + 2}`, `${PAGE}:${ABOVE + 12}`],
    );
  });

  it('is one on a page read as MDX, which goes to Canvas and in an export', () => {
    const found = warnings(SOLUTION, { config: 'markdown:\n  mdx: true\n' });
    assert.deepEqual(found, [`${PAGE}:${ABOVE + 2}: ${AT_EMPTY_LINE}`]);
  });
});

it('says it of a comment that ends with its list item, before its `-->`', () => {
  const [found, ...more] = warnings('- <!-- a\n\n- 42 -->');
  assert.deepEqual(more, []);
  assert.match(
    found,
    /^01-a\/01-one\.md:5: the comment that starts here ends with the quote, the list item or the tag it is in\. What is below that is shown to students\. Put the comment on lines of its own, outside them\.$/,
  );
});

describe('a comment the website hides whole', () => {
  for (const [what, body] of [
    ['a block of its own', 'A\n\n<!-- b -->\n\nC'],
    ['one over empty lines', 'A\n\n<!-- b\n\n42\n\n-->\n\nC'],
    [
      'one over empty lines between two tags',
      '<div>\n\n<!-- b\n\n42\n-->\n\n</div>',
    ],
    ['one over lines in a tag', '<div>\n<!-- b\n42\n-->\n</div>'],
    [
      'one in a <pre>, which no empty line ends',
      '<pre>\n<!-- b\n\n42 -->\n</pre>',
    ],
    ['one in a sentence', 'A <!-- b --> c.'],
    ['two on a line', '<!-- a --> <!-- b -->\n\nC'],
    ['one in a list item', '- A\n\n  <!-- b\n\n  42 -->\n\n- C'],
    ['one in a quote', '> A\n>\n> <!-- b\n>\n> 42 -->\n\nC'],
    ['one that closes below its quote', '> <!-- b\n\n42 -->\n\nC'],
    ['one in a cell', '| A |\n| --- |\n| b <!-- c --> |'],
    ['one with a --!> in it', 'A\n\n<!-- b --!> c\n\n42 -->\n\nD'],
  ]) {
    it(`has no warning: ${what}`, () => assert.deepEqual(warnings(body), []));
  }

  for (const [what, body] of [
    ['a fence', '```html\n<div>\n<!-- a\n\n42 -->\n</div>\n```'],
    ['an indented block', 'A\n\n    <div>\n    <!-- a\n\n    42 -->'],
    ['a code span', 'Write `<div><!-- a` and `-->`.'],
  ]) {
    it(`has no warning in ${what}`, () => {
      assert.deepEqual(warnings(body), []);
    });
  }

  it('has none on an .mdx page, which is read as MDX and never exported', () => {
    const found = warnings('<div>\n<!-- a\n\n42 -->\n</div>', {
      page: '01-a/02-two.mdx',
    });
    assert.ok(
      found.every((message) => !message.includes('comment')),
      found[0],
    );
  });
});

/**
 * A comment without a `-->` hides the rest of the page, or of the quote, the
 * list item or the footnote it is in, in every output. The website's parser says
 * which (Docusaurus 3.10).
 */
describe('a comment that nothing closes', () => {
  const PAGE_REST =
    'nothing closes the comment that starts here, so it hides the rest of the ' +
    'page. Write the `-->` where the comment ends.';
  const rest = (holder, { isMoreBelow = true } = {}) =>
    'nothing closes the comment that starts here, so it hides the rest of ' +
    `the ${holder} it is in${isMoreBelow ? ', and what is below that is shown to students' : ''}. ` +
    'Write the `-->` where the comment ends.';

  for (const onCanvas of [true, false]) {
    it(`is a warning in a course ${onCanvas ? 'with' : 'without'} Canvas`, () => {
      assert.deepEqual(warnings('A\n\n<!-- b ->\n\n42', { onCanvas }), [
        `${PAGE}:${ABOVE + 3}: ${PAGE_REST}`,
      ]);
    });
  }

  for (const [what, line, body, message] of [
    ['as the first thing of the page', 1, '<!-- b\n\n42', PAGE_REST],
    ['right under text', 2, 'A\n<!-- b\n\n42', PAGE_REST],
    [
      'behind one that is closed on its line',
      1,
      '<!-- a --> <!-- b\n\n42',
      PAGE_REST,
    ],
    ['with another `<!--` in it', 1, '<!-- a\n\n<!-- b\n\n42', PAGE_REST],
    ['above a list and a quote', 1, '<!-- a\n\n- b\n\n> c', PAGE_REST],
    ['with Windows line endings', 3, 'A\r\n\r\n<!-- b\r\n\r\n42', PAGE_REST],
    [
      'in a quote, above a line without its `>`',
      1,
      '> <!-- solution:\n42 is the answer',
      rest('quote'),
    ],
    [
      'in a quote of more lines',
      3,
      '> A\n>\n> <!-- b\n> c\n\nD',
      rest('quote'),
    ],
    ['right under the text of a quote', 2, '> A\n> <!-- b\n\nC', rest('quote')],
    [
      'in a quote that ends the page',
      1,
      '> <!-- b\n> c',
      rest('quote', { isMoreBelow: false }),
    ],
    ['in a list item', 3, '- A\n\n  <!-- b\n\n  c\n\n- D', rest('list item')],
    [
      'right under the text of an item',
      2,
      '- A\n  <!-- b\n- C',
      rest('list item'),
    ],
    ['in a list in a quote', 1, '> - <!-- b\n\nC', rest('list item')],
    ['in a quote in a list', 1, '- > <!-- b\n\nC', rest('quote')],
    [
      'in a tag with nothing below it',
      4,
      'A\n\n<div>\n<!-- b\n\n</div>',
      rest('block of HTML', { isMoreBelow: false }),
    ],
  ]) {
    it(`is one ${what}`, () => {
      assert.deepEqual(warnings(body), [`${PAGE}:${ABOVE + line}: ${message}`]);
    });
  }

  it('is one in a footnote', () => {
    const body = 'A[^1]\n\n[^1]: N\n\n    <!-- b\n\nC';
    assert.deepEqual(warnings(body, { onCanvas: false }), [
      `${PAGE}:${ABOVE + 5}: ${rest('footnote')}`,
    ]);
  });

  it('is one for each', () => {
    assert.deepEqual(warnings('> <!-- a\n\nB\n\n<!-- c\n\nD'), [
      `${PAGE}:${ABOVE + 1}: ${rest('quote')}`,
      `${PAGE}:${ABOVE + 5}: ${PAGE_REST}`,
    ]);
  });

  // A line under a quote or an item without its `>` or its indent is in there
  // all the same, and so is the next: two such comments in a row are two in
  // the quote, and neither hides the page.
  it('is one for each of two in a row under a quote or an item', () => {
    assert.deepEqual(warnings('> A\n<!-- b\n<!-- c\n\nD'), [
      `${PAGE}:${ABOVE + 2}: ${rest('quote')}`,
      `${PAGE}:${ABOVE + 3}: ${rest('quote')}`,
    ]);
    assert.deepEqual(warnings('- A\n<!-- b ->\n<!-- c ->\n\n  D\n\nE'), [
      `${PAGE}:${ABOVE + 2}: ${rest('list item')}`,
      `${PAGE}:${ABOVE + 3}: ${rest('list item')}`,
    ]);
  });

  it('leaves one between two tags with text below to the line about that', () => {
    assert.deepEqual(warnings('<div>\n<!-- a\n\n42\n\n</div>'), [
      `${PAGE}:${ABOVE + 2}: ${AT_EMPTY_LINE}`,
    ]);
  });

  it('stands beside what is said of the footnote below it', () => {
    const found = warnings('> A[^1]\n> <!-- b\n\n[^1]: Note of more words');
    assert.equal(found.length, 2, found.join('\n'));
    assert.equal(found[0], `${PAGE}:${ABOVE + 2}: ${rest('quote')}`);
    assert.match(
      found[1],
      /^01-a\/01-one\.md:8: footnotes show on the website/,
    );
  });

  it('is one on a page read as MDX, which goes to Canvas and in an export', () => {
    const found = warnings('<!-- b\n\n42', {
      config: 'markdown:\n  mdx: true\n',
    });
    assert.deepEqual(found, [`${PAGE}:${ABOVE + 1}: ${PAGE_REST}`]);
  });

  for (const [what, body] of [
    ['a fence', '```html\n<!-- a\n\n42\n```'],
    ['an indented block', 'A\n\n    <!-- a\n\nB'],
    ['a code span', 'Write `<!--` to start one.'],
    ['a <script>', '<script>\n<!-- a\n</script>\n\nA'],
    ['a comment that is closed', '<!-- a <!-- b\n\n42 -->\n\nC'],
  ]) {
    it(`has no warning in ${what}`, () => {
      assert.deepEqual(warnings(body), []);
    });
  }
});

/**
 * A `<!--` behind other text on its line starts a comment only when its `-->`
 * is in the same paragraph, or the same cell of a table. Else the website,
 * Canvas and an export show the `<!--` and all that its author wrote behind it.
 */
describe('a `<!--` that starts no comment', () => {
  for (const onCanvas of [true, false]) {
    it(`is a warning in a course ${onCanvas ? 'with' : 'without'} Canvas`, () => {
      assert.deepEqual(warnings('A <!-- b\n\n42 --> c', { onCanvas }), [
        `${PAGE}:${ABOVE + 1}: ${AS_TEXT}`,
      ]);
    });
  }

  for (const [what, line, body] of [
    ['that nothing closes', 1, 'A <!-- b'],
    [
      'in a cell, with its `-->` in the next',
      3,
      '| a | b |\n| --- | --- |\n| <!-- c | d --> e |',
    ],
    ['in a list item', 2, '- A\n- B <!-- c\n\n  42 -->'],
    ['in a quote', 1, '> A <!-- b\n\n42 -->'],
    ['behind a tag on its line', 1, '<span>A</span> <!-- b\n\n42 -->'],
    ['in a heading', 1, '## A <!-- b\n\n-->'],
    [
      'behind a comment that is closed',
      3,
      'A <!-- b --> c.\n\nD <!-- e\n\nF -->',
    ],
    ['with Windows line endings', 1, 'A <!-- b\r\n\r\n42 --> c'],
  ]) {
    it(`is one ${what}`, () => {
      assert.deepEqual(warnings(body), [`${PAGE}:${ABOVE + line}: ${AS_TEXT}`]);
    });
  }

  it('is one warning for a line with two', () => {
    assert.deepEqual(warnings('A <!-- b <!-- c\n\nD'), [
      `${PAGE}:${ABOVE + 1}: ${AS_TEXT}`,
    ]);
  });

  it('is one on a page read as MDX, which goes to Canvas and in an export', () => {
    const found = warnings('A <!-- b\n\n42 -->', {
      config: 'markdown:\n  mdx: true\n',
    });
    assert.deepEqual(found, [`${PAGE}:${ABOVE + 1}: ${AS_TEXT}`]);
  });

  for (const [what, body] of [
    ['written with a backslash', 'A \\<!-- b\n\n42'],
    ['in a code span', 'Write `<!--` and\n\n`-->`.'],
    ['in a fence', '```\nA <!-- b\n\n42\n```'],
    ['in an indented block', 'A\n\n    B <!-- c\n\nD'],
    ['that closes in its paragraph', 'A <!-- b\nc --> d\n\nE'],
    ['that starts a line under text and runs on', 'A\n<!-- b\n\n42 -->\n\nC'],
    ['in a <script>', '<script>\nvar a = "<!--";\n</script>\n\nA'],
  ]) {
    it(`has no warning: one ${what}`, () => {
      assert.deepEqual(warnings(body), []);
    });
  }

  it('leaves the address of a link to the check of addresses', () => {
    const dir = tempDir('cw-cut-comment-');
    fs.mkdirSync(path.join(dir, 'course', '01-a'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'course.config.yml'), 'title: Test\n');
    fs.writeFileSync(
      path.join(dir, 'course', PAGE),
      `${HEAD}See [the plan](<!-- todo -->) and [more][r].\n\n[r]: <!-- todo -->\n`,
    );
    const courseDir = path.join(dir, 'course');
    const found = validateModules(scanCourse(courseDir), courseDir, dir);
    for (const message of [...found.errors, ...found.warnings]) {
      assert.doesNotMatch(message, /starts no comment/);
    }
    assert.notDeepEqual(found.errors, []);
  });

  it('has none on an .mdx page, which is read as MDX and never exported', () => {
    const found = warnings('A <!-- b\n\n42 -->', { page: '01-a/02-two.mdx' });
    assert.ok(
      found.every((message) => !message.includes('comment')),
      found[0],
    );
  });
});

/** Pages that only a fuzz wrote, which docs/limitations.md states. */
describe('a comment that `validate` misjudges', () => {
  for (const [what, body] of [
    [
      'an indented one that shows, under a comment with text behind it',
      '<!-- a --> b\n    <!-- c\n\nD',
    ],
    [
      'an indented one that shows, under an item in a quote',
      '> - a\n    <!-- b\n\nC',
    ],
    [
      'the rest of one that a `--!>` ends in a block of HTML',
      '<div>\n<!-- a --!>\n\n42 -->\n</div>',
    ],
  ]) {
    it(`says nothing of ${what}`, () => {
      assert.deepEqual(warnings(body), []);
    });
  }

  // The website has the second one in the quote or the item as well, for its
  // own line, and shows the C.
  for (const [what, body] of [
    ['a quote', '> <!-- a\n<!-- b\n\nC'],
    ['a list item', '- <!-- a\n<!-- b\n\nC'],
  ]) {
    it(`says that one hides the page, right below one that opens ${what}`, () => {
      const found = warnings(body);
      assert.equal(found.length, 2, found.join('\n'));
      assert.match(
        found[0],
        /:5: nothing closes .* hides the rest of the (quote|list item) it is in\. /,
      );
      assert.match(
        found[1],
        /:6: nothing closes .* hides the rest of the page\. /,
      );
    });
  }

  it('calls one text that the website hides, in an item with a comment', () => {
    assert.deepEqual(warnings('- <!-- a\n-->\n    <!-- b\n\nC'), [
      `${PAGE}:${ABOVE + 3}: ${AS_TEXT}`,
    ]);
  });
});
