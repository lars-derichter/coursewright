const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { scanCourse } = require('../../lib/convert/course-scanner');
const { _validateModules: validateModules } = require('../../cli/validate');
const { tempDir } = require('../helpers/temp-dir');

/**
 * `[plan](<!-- todo -->)`: the website takes the angle brackets of the comment
 * for those around an address, looks for a file named `!-- todo --`, and its
 * build stops. Read off builds with Docusaurus 3.10.
 */

const PAGE = '01-a/01-one.md';

/** What is said of a course with that page and `02-two.md` beside it. */
function found(body, { onCanvas = true, page = PAGE, config = '' } = {}) {
  const dir = tempDir('cw-comment-address-');
  const files = {
    'course.config.yml': `title: Test\n${config}`,
    'course/01-a/02-two.md': '---\ntitle: Two\n---\n\nText.\n',
    [`course/${page}`]: `---\ntitle: One\n---\n\n${body}\n`,
  };
  if (onCanvas) files['.canvas-sync.json'] = '{}';
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const courseDir = path.join(dir, 'course');
  return validateModules(scanCourse(courseDir), courseDir, dir);
}

const errors = (...args) => found(...args).errors;

const message = (comment, what = 'a link', page = PAGE) =>
  `${page}: the address of ${what} is a comment, ${comment}, and the website ` +
  'build stops on it. Write the address where the comment stands, or take the ' +
  'brackets away.';

describe('a link with a comment for an address', () => {
  for (const [what, body, comment = '<!-- todo -->'] of [
    ['inline', '[plan](<!-- todo -->)'],
    ['with a title', '[plan](<!-- todo --> "Plan")'],
    ['in a quote', '> [plan](<!-- todo -->)'],
    ['in a list item', '- [plan](<!-- todo -->)\n- b'],
    ['in a file with Windows line ends', 'Text\r\n[plan](<!-- todo -->)\r\n'],
    ['behind a full reference', '[plan][r]\n\n[r]: <!-- todo -->'],
    ['behind a collapsed reference', '[r][]\n\n[r]: <!-- todo -->'],
    ['behind a shortcut reference', '[r]\n\n[r]: <!-- todo -->'],
    ['that names a page', '[plan](<!-- 03-plan.md -->)', '<!-- 03-plan.md -->'],
    [
      'that names a file, behind a reference',
      '[r]\n\n[r]: <!-- plan.pdf -->',
      '<!-- plan.pdf -->',
    ],
    ['with a % that does not decode', '[a](<!-- 50% -->)', '<!-- 50% -->'],
    ['with a #', '[a](<!-- #12 -->)', '<!-- #12 -->'],
    ['below a comment', '<!-- a\n\nb -->\n\n[plan](<!-- todo -->)'],
  ]) {
    it(`is one error ${what}`, () => {
      assert.deepEqual(errors(body), [message(comment)]);
    });
  }

  it('is one error of an image, and names it so', () => {
    assert.deepEqual(errors('![plan](<!-- todo -->)'), [
      message('<!-- todo -->', 'an image'),
    ]);
  });

  it('is a warning of an image behind a reference, which stops no build', () => {
    const { errors: none, warnings } = found(
      '![plan][r]\n\n[r]: <!-- todo -->',
      { onCanvas: false },
    );
    assert.deepEqual(none, []);
    assert.deepEqual(warnings, [
      `${PAGE}: the address of an image is a comment, <!-- todo -->, and the ` +
        'website shows no image for it. Write the address where the comment ' +
        'stands, or take the brackets away.',
    ]);
  });

  it('is an error for each link', () => {
    assert.deepEqual(
      errors(
        '[a](<!-- one -->) [b](<!-- two -->) [c](<!-- two -->)\n\n' +
          '[d][r] [e][r]\n\n[r]: <!-- three -->',
      ),
      ['one', 'two', 'two', 'three', 'three'].map((word) =>
        message(`<!-- ${word} -->`),
      ),
    );
  });

  it('is an error in a course without Canvas and on a page of the website alone', () => {
    const body = '[plan](<!-- todo -->)';
    assert.deepEqual(errors(body, { onCanvas: false }), [
      message('<!-- todo -->'),
    ]);
    assert.deepEqual(errors(body, { page: '01-a/03-three.mdx' }), [
      message('<!-- todo -->', 'a link', '01-a/03-three.mdx'),
    ]);
  });
});

describe('a comment that is the address of no link', () => {
  for (const [what, body] of [
    ['in a code span', '`[plan](<!-- todo -->)`'],
    ['in a fence', '```md\n[plan](<!-- todo -->)\n\n[r]: <!-- todo -->\n```'],
    ['in an indented block of code', 'Text.\n\n    [plan](<!-- todo -->)'],
    ['in a comment', '<!-- [plan](<!-- todo -->) -->'],
    [
      'in a comment over empty lines',
      '<!--\n\n[plan][r]\n\n[r]: <!-- todo -->',
    ],
    ['behind an escaped bracket', '\\[plan](<!-- todo -->)'],
    ['in a definition nobody uses', 'Text.\n\n[r]: <!-- todo -->'],
    ['behind a link', '[two](02-two.md) <!-- todo -->'],
  ]) {
    it(`says nothing of one ${what}`, () => {
      assert.deepEqual(errors(body), []);
    });
  }

  it('still reports what stands before the address, which makes no link', () => {
    assert.deepEqual(errors('[two](<!-- old.pdf --> 02-two.md)'), [
      `${PAGE}: referenced file not found: 01-a/!-- old.pdf --`,
    ]);
  });
});
