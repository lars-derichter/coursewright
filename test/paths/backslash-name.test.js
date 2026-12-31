const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const {
  backslashNameMessage,
  backslashNames,
} = require('../../lib/paths/backslash-name');
const { _backslashNameErrors: errorsFor } = require('../../cli/validate');

/** A disk that holds these names, whatever the one of this system can hold. */
function diskOf(tree, paths, root) {
  const dirs = new Map();
  const add = (at, children) => {
    dirs.set(
      at,
      Object.entries(children).map(([name, inside]) => {
        const isFolder = inside !== null;
        if (isFolder) add(paths.join(at, name), inside);
        return { name, isDirectory: () => isFolder };
      }),
    );
  };
  add(root, tree);
  return { paths, read: (dir) => dirs.get(dir) };
}

const TREE = {
  '.git': { 'a\\b': null },
  '01-week': {
    '01-a.md': null,
    '02-a\\b.md': null,
    '03-sub\\x': { '01-in.md': null },
    _files: { 'a\\b.png': null, 'c.png': null },
  },
};

describe('a name with a backslash under course/', () => {
  for (const [system, root] of [
    ['posix', '/home/someone/course'],
    ['win32', 'C:\\Users\\someone\\course'],
  ]) {
    const paths = path[system];
    it(`is found with its place there, and no folder above it, on ${system}`, () => {
      assert.deepEqual(backslashNames(root, diskOf(TREE, paths, root)), [
        '01-week/02-a\\b.md',
        '01-week/03-sub\\x',
        '01-week/_files/a\\b.png',
      ]);
      const plain = {
        '01-week': { '01-a.md': null, _files: { 'c.png': null } },
      };
      assert.deepEqual(backslashNames(root, diskOf(plain, paths, root)), []);
    });
  }

  it('is refused in the words of `validate`', () => {
    const name = '01-week/02-a\\b.md';
    const [error] = errorsFor([name]);
    assert.equal(
      backslashNameMessage([name]),
      `course/${error}`.replace(/Rename it\.$/, 'Rename it, then run again.'),
    );
  });

  it('is named with the others, up to ten', () => {
    const names = Array.from({ length: 12 }, (_, n) => `01-week/${n}\\a.md`);
    const message = backslashNameMessage(names);
    assert.match(
      message,
      /^course\/01-week\/0\\a\.md, course\/01-week\/1\\a\.md, /,
    );
    assert.match(
      message,
      /course\/01-week\/9\\a\.md and 2 more \(`npx coursewright validate` names them all\): a backslash in the names\./,
    );
    assert.match(message, /Rename them, then run again\.$/);
  });
});
