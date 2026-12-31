const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { scanCourse } = require('../../lib/convert/course-scanner');
const validate = require('../../cli/validate');

const { _validateModules: validateModules, _backslashNameErrors: errorsFor } =
  validate;

describe('validate: a file or a folder with a backslash in its name', () => {
  // No disk is asked, so Windows runs these too.
  it('reports each such name once, with its place under course/', () => {
    const errors = errorsFor([
      '01-week/01-a.md',
      '01-week/02-a\\b.md',
      '01-week/03-sub\\x',
      '01-week/03-sub\\x/01-in.md',
      '01-week/_files/a\\b.png',
    ]);
    assert.deepEqual(
      errors.map((error) => error.split(': ')[0]),
      ['01-week/02-a\\b.md', '01-week/03-sub\\x', '01-week/_files/a\\b.png'],
    );
    for (const error of errors) {
      assert.match(error, /a backslash in the name/);
      assert.match(error, /Rename it/);
    }
  });

  it('says nothing of a name without one', () => {
    assert.deepEqual(errorsFor(['01-week', '01-week/01-a.md']), []);
  });

  describe('on a disk that holds such a name', () => {
    let tmpDir;
    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-backslash-'));
    });
    afterEach(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });
    const write = (relativePath, content) => {
      const target = path.join(tmpDir, relativePath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    };
    const page = '---\ntitle: Page\n---\n\nText.\n';
    // NTFS holds no name with a backslash: there the path below is a folder.
    const skip = process.platform === 'win32';

    it('fails a page, a folder and a binary', { skip }, () => {
      write(
        '01-week/01-a.md',
        '---\ntitle: A\n---\n\n![b](_files/a%5Cb.png)\n',
      );
      write('01-week/02-a\\b.md', page);
      write('01-week/03-sub\\x/01-in.md', page);
      write('01-week/_files/a\\b.png', 'png');
      const { errors } = validateModules(scanCourse(tmpDir), tmpDir, tmpDir);
      assert.deepEqual(
        errors.map((error) => error.split(': ')[0]),
        ['01-week/02-a\\b.md', '01-week/03-sub\\x', '01-week/_files/a\\b.png'],
      );
    });

    it('passes a course without one', () => {
      write('01-week/01-a.md', page);
      const { errors } = validateModules(scanCourse(tmpDir), tmpDir, tmpDir);
      assert.deepEqual(errors, []);
    });
  });
});
