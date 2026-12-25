const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * What an item is, is the scanner's answer, and the commands on items and
 * modules ask it (C-37 of the engine review): what a sync and an export pass
 * by keeps its name and its content, and is refused by its path.
 */

const DEEP = 'course/01-a/03-part/02-deep/01-lost.md';
const FILES = {
  'sources/note.md': page('Note', 'One\n\nTwo'),
  'sources/folder/01-in.md': page('In'),
  'course/01-a/01-one.md': page('One', 'One\n\nTwo'),
  'course/01-a/03-part/01-inner.md': page('Inner'),
  [DEEP]: page('Lost', 'One\n\nTwo'),
  'course/01-a/03-part/03-last.md': page('Last'),
  'course/01-a/04-x.md': page('X', 'The page'),
  'course/01-a/_files/pack.md': page('Pack', 'One\n\nTwo'),
  'course/02-b/01-other.md': page('Other'),
  'course/04-y/01-more.md': page('More'),
};

/** The project with links to what is kept in `sources/`; null without links. */
function linked(t, links) {
  const project = cliProject(t, FILES);
  try {
    for (const [name, to] of Object.entries(links)) {
      const link = path.join(project.dir, name);
      const target = path.join(project.dir, to);
      const type = fs.statSync(target).isDirectory() ? 'junction' : 'file';
      fs.symlinkSync(target, link, type);
    }
  } catch {
    t.skip('symlinks need Developer Mode on Windows');
    return null;
  }
  return project;
}

const NOTE = { 'course/01-a/02-note.md': 'sources/note.md' };

describe('what the scanner skips keeps its name', () => {
  it('a link, when the items around it are renumbered', (t) => {
    const project = linked(t, {
      ...NOTE,
      'course/01-a/05-folder': 'sources/folder',
    });
    if (!project) return;
    const { run, names } = project;
    const { status, output } = run(
      ...['delete-item', '--yes', '--path', 'course/01-a/01-one.md'],
    );
    assert.equal(status, 0, output);
    assert.deepEqual(names('course/01-a'), [
      '01-part',
      '02-note.md',
      '02-x.md',
      '05-folder',
      '_files',
    ]);
  });

  it('a folder too deep, when its neighbours are renumbered', (t) => {
    const { run, names } = cliProject(t, FILES);
    const { status, output } = run(
      ...['delete-item', '--yes', '--path'],
      'course/01-a/03-part/01-inner.md',
    );
    assert.equal(status, 0, output);
    assert.deepEqual(names('course/01-a/03-part'), ['01-last.md', '02-deep']);
  });
});

describe('what the scanner skips is refused by its path', () => {
  const COMMANDS = [
    ['rename-item', '-n', 'New', '--path'],
    ['move-item', '--position', '1', '--path'],
    ['movetomodule-item', '--to-module', '2', '--path'],
    ['delete-item', '--yes', '--path'],
    ['split-item', '--line', '8', '--file'],
    ['merge-items', '--yes', '--target', 'course/01-a/01-one.md', '--source'],
    ['merge-items', '--yes', '--source', 'course/01-a/01-one.md', '--target'],
    ['publish'],
    ['unpublish'],
  ];
  for (const args of COMMANDS) {
    it(`${args.filter((arg) => /^[a-z]+-i|publ|--[st]/.test(arg)).join(' ')}`, (t) => {
      const project = linked(t, {
        ...NOTE,
        'course/01-a/05-folder': 'sources/folder',
      });
      if (!project) return;
      for (const link of ['02-note.md', '05-folder']) {
        project.refuses(
          [...args, `course/01-a/${link}`],
          /is a link, or behind one, and no item of this course: .* skip a link/,
        );
      }
      for (const deep of [DEEP, path.posix.dirname(DEEP)]) {
        project.refuses(
          [...args, deep],
          /no item of this course: a module takes one level of subfolders/,
        );
      }
      project.refuses([...args, 'course/01-a/_files/pack.md'], /not an item/);
    });
  }

  it('a folder that is no module, to new-item and movetomodule-item', (t) => {
    const project = linked(t, { 'course/03-folder': 'sources/folder' });
    if (!project) return;
    fs.mkdirSync(path.join(project.dir, 'course', '_files'));
    for (const folder of ['_files', '3', '03-folder']) {
      project.refuses(
        ['new-item', '-t', 'page', '-n', 'New', '-m', folder],
        /Module not found/,
      );
      project.refuses(
        [
          ...['movetomodule-item', '--path', 'course/01-a/01-one.md'],
          ...['--to-module', folder],
        ],
        /module not found/,
      );
    }
  });

  it('a folder that is no subsection, to new-item', (t) => {
    const project = linked(t, { 'course/01-a/05-folder': 'sources/folder' });
    if (!project) return;
    for (const folder of [
      '_files',
      '05-folder',
      '../02-b',
      '03-part/02-deep',
    ]) {
      project.refuses(
        [
          ...['new-item', '-m', '1', '-t', 'page', '-n', 'New'],
          ...['--subsection', folder],
        ],
        /Subsection not found: .*01-a has 03-part/,
      );
    }
  });

  it('the folder a command is started in, when it is no module', (t) => {
    const project = cliProject(t, FILES);
    fs.mkdirSync(path.join(project.dir, 'course', '_files'));
    const { output } = project.runWith(
      { cwd: path.join(project.dir, 'course', '_files') },
      'delete-item',
    );
    assert.doesNotMatch(output, /Auto-detected/);
    assert.match(output, /01 - 01-a/);
  });
});

/**
 * The names a renumber gives can be one that something the scanner skips
 * already has. A rename onto a link replaces it, and a page written to a link
 * is written to the file behind it.
 */
describe('a name something the scanner skips has already', () => {
  const X = { 'course/01-a/02-x.md': 'sources/note.md' };
  const TAKEN = /01-a\/02-x\.md is there already and keeps its name/;
  const refused = [
    ['delete-item', '--yes', '--path', 'course/01-a/01-one.md'],
    ['move-item', '--position', '2', '--path', 'course/01-a/04-x.md'],
    [
      ...['merge-items', '--yes', '--source', 'course/01-a/01-one.md'],
      ...['--target', 'course/01-a/04-x.md'],
    ],
    [
      ...['movetomodule-item', '--path', 'course/01-a/01-one.md'],
      ...['--to-module', '2'],
    ],
    ['new-item', '-m', '1', '-t', 'page', '-n', 'X', '-p', '2'],
    [
      ...['split-item', '--file', 'course/01-a/01-one.md', '--line', '7'],
      ...['--title', 'X'],
    ],
    [
      ...['movetomodule-item', '--path', 'course/01-a/04-x.md'],
      ...['--to-module', '1', '--position', '2'],
    ],
  ];
  for (const args of refused) {
    it(`stops ${args[0]} before its first change: ${args.at(-1)}`, (t) => {
      const project = linked(t, X);
      if (project) project.refuses(args, TAKEN);
    });
  }

  it('stops a renumber upwards', (t) => {
    const project = linked(t, { 'course/01-a/05-x.md': 'sources/note.md' });
    project?.refuses(
      ['new-item', '-m', '1', '-t', 'page', '-n', 'New', '-p', '1'],
      /05-x\.md is there already/,
    );
  });

  it('stops the commands on modules', (t) => {
    const project = linked(t, {
      'course/02-y': 'sources/folder',
      'course/05-y': 'sources/folder',
    });
    if (!project) return;
    for (const [args, name] of [
      [['delete-module', '--yes', '-m', '1'], '02-y'],
      [['move-module', '-m', '4', '--position', '2'], '02-y'],
      [['new-module', '-n', 'New', '--position', '1'], '05-y'],
      [['new-module', '-n', 'Y', '--position', '5'], '05-y'],
    ]) {
      project.refuses(args, new RegExp(`${name} is there already`));
    }
  });
});
