const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * `new-item --type file`, which copies a file into a module: the name the copy
 * gets (defect e of the review of phase 6).
 */

const TREE = {
  'course/01-intro/01-one.md': page('One'),
  'course/01-intro/02-two.md': page('Two'),
};

/** Add a file of this name, from outside the course, to the module. */
function add(t, name, ...args) {
  const project = cliProject(t, { ...TREE, [`in/${name}`]: 'bytes' });
  const file = path.join(project.dir, 'in', name);
  const result = project.run(
    ...['new-item', '--module', '01-intro', '--type', 'file', '--file', file],
    ...args,
  );
  return { ...project, ...result, file };
}

describe('new-item --type file: the name of the copy', () => {
  for (const [name, expected] of [
    ['Has Space.PDF', '03-has-space.pdf'],
    ['Één plan (1).Docx', '03-een-plan-1.docx'],
    ['week_2 - slides.v2.pptx', '03-week-2-slides.v2.pptx'],
    ['Data.tar.gz', '03-data.tar.gz'],
    ['LICENSE', '03-license'],
    ['plan.pdf', '03-plan.pdf'],
    ['Notes.MD', '03-notes.md'],
  ]) {
    it(`is ${expected} for ${name}`, (t) => {
      const { status, output, names, read, file } = add(t, name);
      assert.equal(status, 0, output);
      assert.deepEqual(names('course/01-intro'), [
        '01-one.md',
        '02-two.md',
        expected,
      ]);
      assert.match(output, new RegExp(`Created ${expected} in`));
      assert.equal(read(`course/01-intro/${expected}`), 'bytes');
      assert.ok(fs.existsSync(file), 'the source stays where it was');
    });
  }

  it('keeps the name of a file the author put there', (t) => {
    const { run, names } = cliProject(t, {
      ...TREE,
      'course/01-intro/03-By Hand.PDF': 'mine',
      'New.pdf': 'bytes',
    });
    const file = ['--type', 'file', '--file', 'New.pdf'];
    const { status, output } = run('new-item', '-m', '1', ...file, '-p', '1');
    assert.equal(status, 0, output);
    assert.deepEqual(names('course/01-intro'), [
      '01-new.pdf',
      '02-one.md',
      '03-two.md',
      '04-By Hand.PDF',
    ]);
  });

  it('refuses a name nothing can be made of, before it renumbers', (t) => {
    const { status, output, names } = add(t, 'план.pdf', '--position', '1');
    assert.equal(status, 1, output);
    assert.match(output, /\[new-item\] Error: .*план\.pdf/);
    assert.doesNotMatch(output, /\n\s+at /);
    assert.deepEqual(names('course/01-intro'), ['01-one.md', '02-two.md']);
  });
});
