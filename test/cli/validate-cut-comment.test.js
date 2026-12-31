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
