const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { scanCourse } = require('../../lib/convert/course-scanner');
const { _validateModules: validateModules } = require('../../cli/validate');
const { tempDir } = require('../helpers/temp-dir');

/**
 * `![plan]()`: an image with no address, on which the build of the website
 * stops, "Markdown image with empty URL found in source file". Read off builds
 * with Docusaurus 3.10, as is that a link written so, `[plan]()`, passes.
 */

/** What is said of a course with one page, which holds `body`. */
function found(body, page = '01-a/01-one.md') {
  const dir = tempDir('cw-empty-image-');
  const files = {
    'course.config.yml': 'title: Test\n',
    [`course/${page}`]: `---\ntitle: One\n---\n\n${body}\n`,
  };
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const courseDir = path.join(dir, 'course');
  return validateModules(scanCourse(courseDir), courseDir, dir);
}

const message = (image, page = '01-a/01-one.md') =>
  `${page}: the image ${image} has no address, and the website build stops ` +
  'on it. Write the address of its file there, or take the image away.';

describe('an image without an address', () => {
  for (const [what, body, image = '![plan]()'] of [
    ['inline', 'See ![plan]().'],
    ['with spaces for one', 'See ![plan](  ).', '![plan]( )'],
    ['with empty angle brackets', 'See ![plan](<>).', '![plan](<>)'],
    ['with a title alone', 'See ![plan](<> "Plan").', '![plan](<> "Plan")'],
    ['in a quote', '> See ![plan]().'],
    ['in a list item', '- One\n- ![plan]()'],
    ['in a table', '| A |\n| --- |\n| ![plan]() |'],
    ['in a link', '[![plan]()](https://example.org)'],
    ['in a file with Windows line ends', 'Text\r\n\r\n![plan]()\r\n'],
  ]) {
    it(`is one error ${what}`, () => {
      assert.deepEqual(found(body).errors, [message(image)]);
    });
  }

  // With the line of the definition, which is where the address belongs.
  for (const [what, body, image] of [
    ['a reference', 'See ![plan][p].\n\n[p]: <>', '![plan][p]'],
    ['a shortcut reference', 'See ![p].\n\n[p]: <>', '![p]'],
    ['a reference beside one inline', 'See ![p]. ![q](<>)\n\n[p]: <>', '![p]'],
  ]) {
    it(`is one error behind ${what}`, () => {
      assert.ok(
        found(body).errors.includes(message(image, '01-a/01-one.md:7')),
        found(body).errors.join('\n'),
      );
    });
  }

  it('is an error on a page of the website alone', () => {
    const page = '01-a/02-two.mdx';
    assert.deepEqual(found('See ![plan]().', page).errors, [
      message('![plan]()', page),
    ]);
  });

  it('is an error for each one', () => {
    assert.deepEqual(found('![a]() and ![b](<>)').errors, [
      message('![a]()'),
      message('![b](<>)'),
    ]);
  });

  for (const [what, body] of [
    ['in a code span', 'Write `![plan]()`.'],
    ['in a fence', '```md\n![plan]()\n```'],
    ['in an indented block of code', 'Text.\n\n    ![plan]()'],
    ['in a comment', '<!-- ![plan]() -->'],
    ['behind an escaped mark', '\\![plan]\\()'],
    ['for a link, which the build passes', 'See [plan]() and [plan](<>).'],
    ['for an image that has one', 'See ![plan](https://example.org/a.png).'],
  ]) {
    it(`is nothing ${what}`, () => {
      assert.deepEqual(found(body).errors, []);
    });
  }
});
