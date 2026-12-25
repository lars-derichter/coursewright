const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * `merge-items` with a source and a target in two folders, which the Course
 * Manager's "Set as merge source" and "Merge with source" reach from any two
 * rows. The gap is the source's, so its folder is the one to close it in.
 */

const FILES = {
  'course/01-a/01-one.md': page('One', 'From one'),
  'course/01-a/02-two.md': page('Two', '[three](03-three.md)'),
  'course/01-a/03-three.md': page('Three'),
  'course/01-a/04-part/01-in.md': page('In', 'Inside'),
  'course/01-a/04-part/02-also.md': page('Also'),
  // A number left open, which is none of a merge's business.
  'course/02-b/01-first.md': page('First'),
  'course/02-b/03-target.md': page('Target', 'Kept'),
  'course/02-b/05-last.md': page('Last', '[one](../01-a/01-one.md)'),
};

const merge = (source, target) => [
  ...['merge-items', '--yes', '--source', `course/${source}`],
  ...['--target', `course/${target}`],
];

describe('merge-items: a source from another folder', () => {
  it('closes the gap where the source was, and nowhere else', (t) => {
    const { run, names, read } = cliProject(t, FILES);
    const { status, output } = run(
      ...merge('01-a/01-one.md', '02-b/03-target.md'),
    );
    assert.equal(status, 0, output);
    assert.deepEqual(names('course/01-a'), [
      '01-two.md',
      '02-three.md',
      '03-part',
    ]);
    assert.deepEqual(names('course/02-b'), [
      '01-first.md',
      '03-target.md',
      '05-last.md',
    ]);
    assert.match(
      read('course/02-b/03-target.md'),
      /Kept\n\n## One\n\nFrom one/,
    );
    assert.match(
      output,
      /Renumbered remaining items:\n\s+02-two\.md -> 01-two/,
    );
    // A link between two that moved is written for the new names.
    assert.match(read('course/01-a/01-two.md'), /\[three\]\(02-three\.md\)/);
    // One at the source has nothing to lead to, and is named.
    assert.match(
      output,
      /02-b\/05-last\.md: 1 link to 01-a\/01-one\.md, whose content now lives in 02-b\/03-target\.md/,
    );
  });

  it('closes it in a subsection when the source was in one', (t) => {
    const { run, names, read } = cliProject(t, FILES);
    const { status, output } = run(
      ...merge('01-a/04-part/01-in.md', '01-a/02-two.md'),
    );
    assert.equal(status, 0, output);
    assert.deepEqual(names('course/01-a/04-part'), ['01-also.md']);
    assert.deepEqual(names('course/01-a'), [
      '01-one.md',
      '02-two.md',
      '03-three.md',
      '04-part',
    ]);
    assert.match(read('course/01-a/02-two.md'), /## In\n\nInside/);
  });

  it('follows a target whose own folder gets a new number', (t) => {
    const { run, names, read } = cliProject(t, FILES);
    const { status, output } = run(
      ...merge('01-a/01-one.md', '01-a/04-part/02-also.md'),
    );
    assert.equal(status, 0, output);
    assert.deepEqual(names('course/01-a'), [
      '01-two.md',
      '02-three.md',
      '03-part',
    ]);
    assert.deepEqual(names('course/01-a/03-part'), ['01-in.md', '02-also.md']);
    assert.match(read('course/01-a/03-part/02-also.md'), /## One\n\nFrom one/);
    assert.match(
      output,
      /1 link to 01-a\/01-one\.md, whose content now lives in 01-a\/03-part\/02-also\.md/,
    );
  });

  it('refuses before it writes when a name in that folder is kept', (t) => {
    const project = cliProject(t, {
      ...FILES,
      'sources/note.md': page('Note'),
    });
    try {
      fs.symlinkSync(
        path.join(project.dir, 'sources/note.md'),
        path.join(project.dir, 'course/01-a/01-two.md'),
        'file',
      );
    } catch {
      t.skip('symlinks need Developer Mode on Windows');
      return;
    }
    project.refuses(
      merge('01-a/01-one.md', '02-b/03-target.md'),
      /01-a\/01-two\.md is there already and keeps its name/,
    );
  });
});
