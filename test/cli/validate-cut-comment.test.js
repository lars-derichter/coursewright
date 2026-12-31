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
 * solution for one. `validate` says so, and says nothing of a comment that every
 * output hides whole.
 */

const PAGE = '01-a/01-one.md';
const HEAD = '---\ntitle: One\n---\n\n';
/** The lines of the file before its body. */
const ABOVE = 4;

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
    ['one that nothing closes', 'A\n\n<!-- b\n\n42'],
    ['one that nothing closes in a quote', '> A\n>\n> <!-- b\n\nC'],
    ['one in a tag with nothing below it', 'A\n\n<div>\n<!-- b\n\n</div>'],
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
 * A `<!--` behind other text on its line starts a comment only when its `-->`
 * is in the same paragraph, or the same cell of a table. Else the website,
 * Canvas and an export show the `<!--` and all that its author wrote behind it.
 */
describe('a `<!--` that starts no comment', () => {
  const AS_TEXT =
    'the `<!--` here starts no comment, so it is shown to students with what ' +
    'is behind it. A comment behind other text on its line has to close in ' +
    'its paragraph, and in a table in its cell: write the `-->` before the ' +
    'next empty line, or start the comment on a line of its own. For the ' +
    'characters themselves, write `\\<!--`.';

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
