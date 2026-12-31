const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { scanCourse } = require('../../lib/convert/course-scanner');
const remarkFileItem = require('../../src/plugins/remark-file-item');
const {
  _fileRefPath: fileRefPath,
  _validateModules: validateModules,
} = require('../../cli/validate');
const { tempDir } = require('../helpers/temp-dir');

/**
 * A `file_ref` typed with a backslash, as a path is written on Windows. It is a
 * path and no address, so the backslash stands between two folders on every
 * system. No file here has one in its name but in the last test, which is
 * skipped on Windows.
 */

const wrapper = (ref) =>
  `---\ntitle: Plan\ncanvas_type: file\nfile_ref: ${ref}\n---\n`;

function check(tree) {
  const dir = tempDir('cw-file-ref-');
  for (const [file, text] of Object.entries(tree)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  return validateModules(scanCourse(dir), dir);
}

const advice = (file, typed, written) =>
  `${file}: file_ref ${typed} has a backslash between its folders. Write ` +
  `${written}: a forward slash is the spelling every system shares.`;

describe('a file_ref with a backslash', () => {
  it('is a path to Windows, macOS and Linux', () => {
    assert.equal(
      fileRefPath('C:\\course\\01-a', '_files\\a.png', path.win32),
      'C:\\course\\01-a\\_files\\a.png',
    );
    assert.equal(
      fileRefPath('/course/01-a', '..\\_files\\a.png', path.posix),
      '/course/_files/a.png',
    );
  });

  it('finds its file, with one warning for each wrapper', () => {
    const { errors, warnings } = check({
      '01-a/_files/a.png': 'one',
      '_files/b.png': 'two',
      '01-a/01-plan.md': wrapper('_files\\a.png'),
      '01-a/02-shared.md': wrapper('..\\_files\\b.png'),
      '01-a/03-slash.md': wrapper('_files/a.png'),
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, [
      advice('01-a/01-plan.md', '_files\\a.png', '_files/a.png'),
      advice('01-a/02-shared.md', '..\\_files\\b.png', '../_files/b.png'),
    ]);
  });

  it('gets the warning on a page that is no item as well', () => {
    const { errors, warnings } = check({
      '_files/a.png': 'one',
      'index.md': wrapper('_files\\a.png'),
      '01-a/01-b.md': '---\ntitle: B\n---\n',
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, [
      advice('index.md', '_files\\a.png', '_files/a.png'),
    ]);
  });

  it('gets the error alone when it names no file, or one outside', () => {
    const { errors, warnings } = check({
      '01-a/01-gone.md': wrapper('_files\\gone.png'),
      '01-a/02-out.md': wrapper('..\\..\\out.png'),
    });
    assert.deepEqual(warnings, []);
    assert.equal(errors.length, 2);
    assert.equal(
      errors[0],
      '01-a/01-gone.md: file_ref not found: _files\\gone.png',
    );
    assert.match(errors[1], /^01-a\/02-out\.md: file_ref .*resolves outside/);
  });

  it('leads the card on the website to the file', () => {
    const dir = tempDir('cw-file-ref-');
    fs.mkdirSync(path.join(dir, 'course', '_files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'course', '_files', 'a.png'), 'one');
    const card = (file_ref) => {
      const tree = { type: 'root', children: [] };
      remarkFileItem({ siteDir: dir, courseDir: path.join(dir, 'course') })(
        tree,
        {
          path: path.join(dir, 'course', 'plan.md'),
          data: {
            frontMatter: { title: 'Plan', canvas_type: 'file', file_ref },
          },
        },
      );
      return tree;
    };
    assert.deepEqual(card('_files\\a.png'), card('_files/a.png'));
    assert.match(JSON.stringify(card('_files\\a.png')), /file-item-embed/);
  });

  it('is a path in a quiz_ref too, from the folder of the project', () => {
    const dir = tempDir('cw-file-ref-');
    const quiz = (ref) =>
      `---\ntitle: Quiz\ncanvas_type: quiz\nquiz_ref: ${ref}\n---\n`;
    for (const [file, text] of Object.entries({
      'evaluations/2627/quiz.zip': 'zip',
      'course/01-a/01-typed.md': quiz('evaluations\\2627\\quiz.zip'),
      'course/01-a/02-slash.md': quiz('evaluations/2627/quiz.zip'),
      'course/01-a/03-gone.md': quiz('evaluations\\2627\\gone.zip'),
    })) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), text);
    }
    const course = path.join(dir, 'course');
    const { errors, warnings } = validateModules(
      scanCourse(course),
      course,
      dir,
    );
    assert.deepEqual(errors, [
      '01-a/03-gone.md: quiz_ref not found: evaluations\\2627\\gone.zip (resolved from the repo root)',
    ]);
    assert.deepEqual(warnings, [
      '01-a/01-typed.md: quiz_ref evaluations\\2627\\quiz.zip has a backslash ' +
        'between its folders. Write evaluations/2627/quiz.zip: a forward ' +
        'slash is the spelling every system shares.',
    ]);
  });

  it(
    'names no file that has the backslash in its name',
    { skip: process.platform === 'win32' && 'no such name on Windows' },
    () => {
      const { errors, warnings } = check({
        '01-a/_files/a\\b.png': 'one',
        '01-a/01-plan.md': wrapper('_files/a\\b.png'),
      });
      assert.deepEqual(warnings, []);
      assert.equal(errors.length, 2);
      assert.equal(
        errors[0],
        '01-a/01-plan.md: file_ref not found: _files/a\\b.png',
      );
      assert.match(errors[1], /^01-a\/_files\/a\\b\.png: a backslash in the/);
    },
  );
});
