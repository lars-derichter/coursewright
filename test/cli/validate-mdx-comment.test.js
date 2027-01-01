const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { scanCourse } = require('../../lib/convert/course-scanner');
const { _validateModules: validateModules } = require('../../cli/validate');
const { tempDir } = require('../helpers/temp-dir');

/**
 * What `validate` says of a comment in a page the website reads as MDX: an
 * `.mdx` page, and every page of a course with `markdown.mdx: true`. Which ones
 * stop the build is in test/convert/mdx-comments.test.js.
 */

const MDX = { page: '01-a/02-two.mdx' };
const OPT_IN = { page: '01-a/01-one.md', config: 'markdown:\n  mdx: true\n' };

function found(body, { page, config = '' }) {
  const dir = tempDir('cw-mdx-comment-');
  for (const [name, text] of Object.entries({
    'course.config.yml': `title: Test\n${config}`,
    [`course/${page}`]: `---\ntitle: One\n---\n\n${body}\n`,
  })) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const courseDir = path.join(dir, 'course');
  const { errors, warnings } = validateModules(
    scanCourse(courseDir),
    courseDir,
    dir,
  );
  return {
    errors,
    warnings: warnings.filter((line) => !line.includes('an .mdx file is')),
  };
}

const STOPS =
  ', and the website build stops on it, because it reads this page as MDX. ';

for (const [what, course] of [
  ['an .mdx page', MDX],
  ['a page of a course with markdown.mdx', OPT_IN],
]) {
  describe(`a comment in ${what}`, () => {
    for (const [form, body, line, message] of [
      [
        'that nothing closes',
        'Text.\n\n<!-- to do\n\nMore.',
        7,
        `nothing closes the comment that starts here${STOPS}Write the \`-->\` where the comment ends.`,
      ],
      [
        'that does not close in its paragraph',
        'Text. <!-- to do\n\nmore -->',
        5,
        `the comment that starts here does not close in its paragraph, its heading or its cell${STOPS}Write the \`-->\` there, or start the comment on a line of its own. For the characters themselves, write \`\\<!--\`.`,
      ],
      [
        'behind a tag',
        '<div>\n\nText.\n\n</div> <!-- end -->',
        9,
        `a comment stands on one line with the tag or the \`{…}\` before it${STOPS}Put the comment on a line of its own.`,
      ],
      [
        'with nothing in it',
        '<!---->',
        5,
        `this comment has nothing in it${STOPS}Take it out, or write something between \`<!--\` and \`-->\`.`,
      ],
    ]) {
      it(`is one error ${form}, and no warning`, () => {
        assert.deepEqual(found(body, course), {
          errors: [`${course.page}:${line}: ${message}`],
          warnings: [],
        });
      });
    }

    it('is nothing when it is closed', () => {
      assert.deepEqual(found('<!-- a\n\nb -->\n\nText <!-- c -->.', course), {
        errors: [],
        warnings: [],
      });
    });
  });
}

describe('a comment between two tags with an empty line in it', () => {
  const SOLUTION = '<div>\n<!-- solution\n\n42\n-->\n</div>';

  // The website hides all of it, and Canvas and an export read the page as they
  // do in any course.
  it('is a warning about Canvas and an export in a course with markdown.mdx', () => {
    assert.deepEqual(found(SOLUTION, OPT_IN), {
      errors: [],
      warnings: [
        '01-a/01-one.md:6: on Canvas and in an export the comment that starts ' +
          'here ends at an empty line, or with the block it is in, and what ' +
          'is below that is shown to students. The website reads this page as ' +
          'MDX and hides it up to the `-->`. Leave no empty line in the ' +
          'comment, or put it on lines of its own, outside every tag and quote.',
      ],
    });
  });

  it('is nothing in an .mdx page, which is on the website alone', () => {
    assert.deepEqual(found(SOLUTION, MDX), { errors: [], warnings: [] });
  });
});
