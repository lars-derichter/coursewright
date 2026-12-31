const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * A file whose name holds a backslash, which macOS and Linux allow. No command
 * gives one such a name, and one that has it is renamed and moved like any
 * other: the backslash is a letter of it, on the disk and in a link.
 */
const skip = process.platform === 'win32' && 'no such name on Windows';

const FILE = '02-a\\b.md';
const ITEM = `course/01-a/${FILE}`;
const course = {
  'course/01-a/01-one.md': page('One', '[a](02-a%5Cb.md) [b](02-a\\b.md)'),
  [ITEM]: page('Two', '[one](01-one.md)'),
  'course/01-a/03-three.md': page('Three', '[a](02-a%5Cb.md)'),
  'course/02-b/01-x.md': page('X', 'Hi'),
};

describe('an item with a backslash in its name', { skip }, () => {
  /** Run a command on the course, and read a page and what the links lead to. */
  const after = (t, ...args) => {
    const { read, run } = cliProject(t, course);
    const { status, output } = run(...args);
    assert.equal(status, 0, output);
    const links = run('check-links');
    assert.equal(links.status, 0, links.output);
    return { read, output };
  };

  it('has the links to it follow when it is moved', (t) => {
    const { read } = after(t, 'move-item', '--path', ITEM, '-p', '3');
    const first = read('course/01-a/01-one.md');
    assert.match(first, /\[a\]\(03-a%5Cb\.md\) \[b\]\(03-a\\b\.md\)/);
  });

  it('has its own links follow into another module', (t) => {
    const args = ['--path', ITEM, '--to-module', '02-b'];
    const { read } = after(t, 'movetomodule-item', ...args);
    const moved = read(`course/02-b/${FILE}`);
    assert.match(moved, /\[one\]\(\.\.\/01-a\/01-one\.md\)/);
  });

  it('has them follow when it gets another name', (t) => {
    const args = ['--path', ITEM, '-n', 'Fresh'];
    const { read } = after(t, 'rename-item', ...args);
    assert.match(read('course/01-a/01-one.md'), /\(02-fresh\.md\)/);
    assert.match(read('course/01-a/02-fresh.md'), /\[one\]\(01-one\.md\)/);
  });

  it('does not stop the rename of another one', (t) => {
    const args = ['--path', 'course/01-a/01-one.md', '-n', 'First'];
    const { read } = after(t, 'rename-item', ...args);
    assert.match(read(ITEM), /\[one\]\(01-first\.md\)/);
  });

  it('is named by the pages that link to it when it is deleted', (t) => {
    const { run } = cliProject(t, course);
    const { output } = run('delete-item', '--path', ITEM, '--yes');
    assert.match(output, /01-one\.md: 2 links to .*which was deleted/);
  });
});

// On every system: a backslash in an address is a letter of a name there.
describe('a link with a backslash between its folders', () => {
  it('is a broken link to validate, which says what to write', (t) => {
    const { run } = cliProject(t, {
      'course/index.md': page('Home', 'Home.'),
      'course/01-a/01-one.md': page('One', '[x](..\\02-b\\01-x.md)'),
      'course/02-b/01-x.md': page('X', 'Hi'),
    });
    const { status, output } = run('validate');
    assert.equal(status, 1, output);
    assert.match(
      output,
      /01-one\.md: broken link to "\.\.\\02-b\\01-x\.md" .*write \/ between folders/,
    );
  });
});
