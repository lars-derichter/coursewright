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
