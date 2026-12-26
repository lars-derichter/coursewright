const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * A symbolic link at a name an item command writes to. A write follows a link
 * to wherever it leads, so nothing is written or moved through one that leaves
 * the course, and a `_category_.json` that is a link is never written at all.
 */

const BEFORE = '{"label":"A","position":1}\n';

/** A folder beside the project, removed with the test. */
function beside(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-beside-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Make a link, or skip the test where this user may not. */
function link(t, target, at, type) {
  try {
    fs.symlinkSync(target, at, type);
    return true;
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip('symlinks need Developer Mode on Windows');
    return false;
  }
}

describe('a _category_.json that is a link, to the item commands', () => {
  for (const [where, contents] of [
    ['a file out of the course', BEFORE],
    ['nowhere', null],
  ]) {
    it(`is written through by none of them: it leads to ${where}`, (t) => {
      const project = cliProject(t, {
        'course/01-a/01-one.md': page('One'),
        'course/02-b/01-two.md': page('Two'),
        'course/02-b/_category_.json': '{"label":"B","position":2}\n',
      });
      const out = beside(t);
      const target = path.join(out, 'category.json');
      if (contents !== null) fs.writeFileSync(target, contents);
      const at = path.join(project.dir, 'course/01-a/_category_.json');
      if (!link(t, target, at, 'file')) return;

      for (const [args, said] of [
        [
          ['unpublish', 'course/01-a'],
          /01-a: _category_\.json is a symbolic link/,
        ],
        [
          ['publish', 'course/01-a'],
          /01-a: _category_\.json is a symbolic link/,
        ],
        [
          ['rename-module', '-m', '01-a', '-n', 'Renamed'],
          /Left \S*_category_\.json as it is: _category_\.json is a symbolic link/,
        ],
        [
          ['new-module', '-n', 'Fresh', '-p', '1'],
          /Left \S*_category_\.json as it is: _category_\.json is a symbolic link/,
        ],
      ]) {
        const { output } = project.run(...args);
        // A renumber changes the position only in a file that is there, so it
        // has nothing to say of a link that leads nowhere.
        if (contents !== null || args[0] !== 'new-module') {
          assert.match(output, said, `${args.join(' ')}\n${output}`);
        }
        if (contents === null) {
          assert.deepEqual(fs.readdirSync(out), [], args.join(' '));
        } else {
          assert.equal(fs.readFileSync(target, 'utf8'), contents);
        }
      }
    });
  }
});

describe('movetomodule-item, to a module whose _files/ is a link', () => {
  it('leaves the binary where it is when the link leaves the course', (t) => {
    const project = cliProject(t, {
      'course/01-a/01-one.md': page('One', '![p](_files/pic.png)'),
      'course/01-a/_files/pic.png': 'PNG',
      'course/02-b/01-two.md': page('Two'),
    });
    const out = beside(t);
    const at = path.join(project.dir, 'course/02-b/_files');
    if (!link(t, out, at, 'dir')) return;

    const { status, output } = project.run(
      'movetomodule-item',
      '--path',
      'course/01-a/01-one.md',
      '--to-module',
      '02-b',
    );
    assert.equal(status, 0, output);
    assert.match(
      output,
      /Could not move 01-a\/_files\/pic\.png along \(02-b\/_files\/pic\.png leads out of course\/ through a symbolic link\); it stays where it is/,
    );
    assert.deepEqual(fs.readdirSync(out), []);
    const course = path.join(project.dir, 'course');
    assert.equal(
      fs.readFileSync(path.join(course, '01-a/_files/pic.png'), 'utf8'),
      'PNG',
    );
    const moved = fs
      .readdirSync(path.join(course, '02-b'))
      .find((name) => name.endsWith('-one.md'));
    assert.match(
      fs.readFileSync(path.join(course, '02-b', moved), 'utf8'),
      /!\[p\]\(\.\.\/01-a\/_files\/pic\.png\)/,
    );
  });
});
