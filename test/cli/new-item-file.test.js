const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * `new-item --type file`, which copies a file into a module: the name the copy
 * gets (defect e of the review of phase 6), and the source it takes (defect i).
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

/** A source `new-item` cannot copy, refused while nothing has changed yet. */
describe('new-item --type file: the source', () => {
  const FILES = {
    ...TREE,
    'course/01-intro/_files/plan.pdf': 'bytes',
    'course/02-more/01-three.md': page('Three'),
    'in/folder/x.txt': 'x',
    'in/tabs.mdx': 'x',
    'in/Slides.MDX': 'x',
  };
  const args = (file) => [
    'new-item',
    '-m',
    '1',
    '-t',
    'file',
    '--file',
    file,
    '-p',
    '1',
  ];

  for (const [what, file, message] of [
    ['does not exist', 'in/gone.pdf', /in\/gone\.pdf: there is no such file/],
    ['is a folder', 'in/folder', /in\/folder is a folder/],
    [
      'is an item of the module',
      'course/01-intro/01-one.md',
      /in the course already.*npx coursewright move-item.*movetomodule-item/,
    ],
    [
      'is an item of another module',
      'course/02-more/01-three.md',
      /in the course already.*movetomodule-item/,
    ],
    [
      'is an .mdx page, which is no item',
      'in/tabs.mdx',
      /in\/tabs\.mdx is an \.mdx file, a page of the website only/,
    ],
    [
      'is an .mdx page in capitals, which the copy would make one',
      'in/Slides.MDX',
      /in\/Slides\.MDX is an \.mdx file, a page of the website only/,
    ],
    [
      'is in a _files/ folder',
      'course/01-intro/_files/plan.pdf',
      /in the course already.*file_ref/,
    ],
  ]) {
    it(`is refused when it ${what}`, (t) => {
      cliProject(t, FILES).refuses(args(file), message);
    });
  }

  it('is refused when it is a link into the course', (t) => {
    const project = cliProject(t, FILES);
    const target = path.join(project.dir, 'course/01-intro/01-one.md');
    try {
      fs.symlinkSync(target, path.join(project.dir, 'in/link.md'));
    } catch {
      t.skip('this system makes no symbolic link');
      return;
    }
    project.refuses(args('in/link.md'), /in the course already/);
  });
});
