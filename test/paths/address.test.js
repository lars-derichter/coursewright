const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { checkLinks } = require('../../cli/check-links');
const { extractFileReferences } = require('../../lib/convert/link-resolver');
const { backslashNote, diskPathOf } = require('../../lib/paths/address');
const { siteAddressProblem } = require('../../lib/paths/site-address');
const { tempDir } = require('../helpers/temp-dir');

/**
 * A backslash in an address is a letter of a name to the machine that builds
 * the website, `_files%5Ca.png`, and a separator to Windows, which opened
 * `_files/a.png` for it. So `validate` passed there on a page whose image the
 * website does not have.
 */

/** Run something with the separator of Windows, whatever this system has. */
function onWindows(run) {
  const { sep } = path;
  path.sep = '\\';
  try {
    return run();
  } finally {
    path.sep = sep;
  }
}

const FOLDER = 'C:\\course\\01-mod';
const THERE = path.win32.resolve(FOLDER, '_files/a.png');

describe('a backslash in an address', () => {
  it('opens a folder on Windows, and no longer does in an address', () => {
    assert.equal(path.win32.resolve(FOLDER, '_files\\a.png'), THERE);
    for (const address of ['_files\\a.png', '_files%5Ca.png?x#y']) {
      const file = diskPathOf(address, '\\');
      assert.equal(file, '_files%5Ca.png');
      assert.notEqual(path.win32.resolve(FOLDER, file), THERE);
      // Elsewhere it is a letter as it stands, in the name of a file too.
      assert.equal(diskPathOf(address, '/'), '_files\\a.png');
    }
    assert.equal(diskPathOf('_files/a%20b.png', '\\'), '_files/a b.png');
  });

  it('is none for a push and for `validate`', () => {
    const refs = onWindows(() =>
      extractFileReferences(
        '![a](_files\\a.png) [b](_files/b.pdf) <img src="_files\\c.png">',
        '01-mod/01-a.md',
      ),
    );
    assert.deepEqual(refs, [
      '01-mod/_files%5Ca.png',
      '01-mod/_files/b.pdf',
      '01-mod/_files%5Cc.png',
    ]);
  });

  it('is none for `check-links`, which says what to write', () => {
    const root = tempDir('cw-backslash-');
    fs.mkdirSync(path.join(root, 'course', '_files'), { recursive: true });
    fs.writeFileSync(path.join(root, 'course', '_files', 'a.png'), 'a');
    fs.writeFileSync(
      path.join(root, 'course', 'a.md'),
      '![a](_files\\a.png) ![b](_files/a.png) ![c](_files/c.png)\n',
    );
    const { broken } = checkLinks({ root, roots: ['course'] });
    assert.deepEqual(
      broken.map(({ target }) => target),
      ['_files\\a.png', '_files/c.png'],
    );
    assert.ok(broken[0].reason.endsWith(backslashNote('\\')), broken[0].reason);
    assert.doesNotMatch(broken[1].reason, /backslash/);
  });

  it('is none in an address from the root of the website', () => {
    const projectDir = tempDir('cw-backslash-');
    const courseDir = path.join(projectDir, 'course');
    fs.mkdirSync(courseDir);
    fs.mkdirSync(path.join(projectDir, 'static', 'img'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'static', 'img', 'a.png'), 'a');
    const problem = (address) =>
      siteAddressProblem(address, { image: true, courseDir, projectDir });
    assert.equal(problem('/img/a.png'), null);
    // The name as the address has it, on every system, and what to write.
    const note = backslashNote('\\');
    const link = (address) =>
      siteAddressProblem(address, { courseDir, projectDir });
    for (const [address, said, ask] of [
      ['/img\\a.png', 'static/ has no img\\a.png', problem],
      ['/img%5Ca.png', 'static/ has no img\\a.png', problem],
      ['/01-mod\\a.md', 'course/ has no page 01-mod\\a.md', link],
      [
        '@site/course/x\\a.pdf',
        'there is no course/x\\a.pdf in the project',
        link,
      ],
    ]) {
      for (const message of [ask(address), onWindows(() => ask(address))]) {
        assert.ok(message.includes(said), message);
        assert.ok(message.includes(note), message);
      }
    }
    assert.doesNotMatch(problem('/img/b.png'), /backslash/);
  });
});
