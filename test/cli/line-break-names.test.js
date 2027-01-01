const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { answered } = require('../helpers/answered');
const { cliProject, page } = require('../helpers/cli-project');

/**
 * A file and a folder can hold a line break in their name, on every system but
 * Windows. A line of the CLI that quotes such a name shows it as its escape:
 * the logger cannot tell that line break from one of the message, and half a
 * path on a line of its own names nothing. Every name here goes on with `zz`
 * behind the line break, which nothing else in this file does.
 */
const skip = process.platform === 'win32' && 'no such name on Windows';

const A = '01-a\nzz';
const B = '02-b\nzz';
const SUB = '03-sub\nzz';
const ONE = '01-one\nzz.md';
const TWO = '02-two\nzz.md';
const IN = '01-in\nzz.md';
const TARGET = '%0Azz';

const course = {
  [`course/${A}/${ONE}`]: page('One', `![x](_files/pic${TARGET}.png)\n\nMore`),
  [`course/${A}/${TWO}`]: page('Two', `[x](01-one${TARGET}.md)`),
  [`course/${A}/${SUB}/${IN}`]: page('In', 'Hi'),
  [`course/${A}/${SUB}/02-in\nzz.md`]: page('In two', 'Hi'),
  [`course/${A}/_files/pic\nzz.png`]: 'PNG',
  [`course/${B}/${ONE}`]: page(
    'One',
    `[x](../01-a${TARGET}/01-one${TARGET}.md)`,
  ),
  [`course/${B}/02-pdf\nzz.md`]:
    '---\ntitle: Pdf\ncanvas_type: file\nfile_ref: "_files/doc\\nzz.pdf"\n---\n',
  [`course/${B}/_files/doc\nzz.pdf`]: 'PDF',
  'some\nzz.pdf': 'PDF',
};

/** What `course` lacks: a page of the website only, and what cannot be read. */
const odd = {
  'sources/s\nzz.md': 'Hi\n',
  [`course/${A}/05-w\nzz.mdx`]: page('W', '[x](gone.md) Hi'),
  [`course/${A}/07-bad\nzz.md`]: '---\ntitle: "x\n---\n\nHi\n',
  [`course/${A}/loose\nzz.md`]: page('Loose', 'Hi'),
  [`course/${A}/${SUB}/deep\nzz/01-x.md`]: page('X', 'Hi'),
  [`course/${B}/_category_.json`]: '{ nope',
};

/** A glossary, with a page of it in a module. */
const GLOSSARY = {
  'sources/reference-materials/glossary.yml':
    'terms:\n  - term: loop\n    kind: concept\n    lesson: 1\n    definition: again\n',
  [`course/${A}/09-x\nzz-glossary.md`]: page('Glossary', 'Old'),
};

const GITHUB_THEME = fs.readFileSync(
  path.join(__dirname, '..', '..', 'src', 'css', 'themes', 'github.css'),
  'utf8',
);

const at = (...parts) => path.join('course', ...parts);

/** No line of `output` starts in the middle of a name. */
function assertWhole(output) {
  const cut = output.split('\n').filter((line) => /^\s*zz/.test(line));
  assert.deepEqual(cut, [], output);
  assert.ok(output.includes('\\u000a'), `names nothing:\n${output}`);
}

/**
 * The escape is for a line of output alone: no name on disk and nothing in a
 * file has it once the command is done.
 */
function assertNoneWritten(dir) {
  const entries = fs.readdirSync(dir, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    const file = path.join(entry.parentPath, entry.name);
    assert.ok(!entry.name.includes('\\u000a'), file);
    if (!entry.isFile()) continue;
    assert.ok(!fs.readFileSync(file, 'latin1').includes('\\u000a'), file);
  }
}

/** Makes a command take its piped input for a terminal. */
const TTY = path.join(__dirname, '..', 'helpers', 'tty-preload.js');

/** A course whose own settings have a line break in what the wizard shows. */
const SETTINGS = {
  whole: true,
  files: {
    'course.config.yml':
      'title: "Loops\\nzz"\ntagline: "Again\\nzz"\n' +
      'theme: "sources/own\\nzz.css"\nexport:\n  style: "sources/own\\nzz"\n',
    'sources/own\nzz.css': GITHUB_THEME,
    'sources/own\nzz/template.typ': 'x',
    'sources/own\nzz/reference.docx': 'x',
  },
};

/**
 * Per command the runs that quote a name: the arguments, and `answers` to what
 * it asks, the folder it runs in and more files. `whole` is a course with no
 * page that cannot be read, which stops an export, and `tty` a run that takes
 * its input for a terminal.
 */
const RUNS = {
  'new-item': [
    [['-m', B, '-t', 'page', '-n', 'New', '-p', '1']],
    [['-m', A, '-s', 'none\nzz', '-t', 'page', '-n', 'New']],
    [['-m', 'none\nzz', '-t', 'page', '-n', 'New']],
    [['-m', B, '-t', 'file', '--file', 'none\nzz.pdf']],
    [['-m', B, '-t', 'file', '--file', `course/${B}/_files/doc\nzz.pdf`]],
    [['-m', B, '-t', 'x\nzz', '-n', 'New']],
    [['-m', B, '-t', 'assignment', '-n', 'New', '--points', 'x\nzz']],
    [[], { answers: ['1', '1', 'page', 'New', '1'] }],
    [[], { answers: ['page', 'New', '1'], cwd: at(B) }],
  ],
  'new-module': [[['-n', 'New', '-p', '1']], [[], { answers: ['New', '1'] }]],
  'rename-item': [
    [['--path', at(A, ONE), '-n', 'New']],
    [['--path', at(A), '-n', 'New']],
    [['--path', at('none\nzz'), '-n', 'New']],
    [['--path', at(A, '05-w\nzz.mdx'), '-n', 'New']],
    [['--path', at(A, '06-l\nzz.md'), '-n', 'New']],
    [['--path', 'some\nzz.pdf', '-n', 'New']],
    [['--path', at(A, '07-bad\nzz.md'), '-n', 'New']],
    [['--path', at(A, ONE), '-n', '../a\nzz']],
    [[], { answers: ['1', '0', '1', 'New'] }],
  ],
  'rename-module': [
    [['-m', '1', '-n', 'New']],
    [['-m', 'none\nzz', '-n', 'New']],
    [[], { answers: ['1', 'New'] }],
  ],
  'move-item': [
    [['--path', at(A, ONE), '-p', '2']],
    [['--path', at(A, 'loose\nzz.md'), '-p', '2']],
    [[], { answers: ['1', '0', '1', '2'] }],
  ],
  'move-module': [[['-m', '1', '-p', '2']], [[], { answers: ['1', '2'] }]],
  'movetomodule-item': [
    [['--path', at(A, ONE), '--to-module', B, '-p', '1']],
    [['--path', at(A, ONE), '--to-module', B, '--to-subsection', 'none\nzz']],
    [['--path', at(A, SUB), '--to-module', A, '--to-subsection', SUB]],
    [
      ['--path', at(B, '02-pdf\nzz.md'), '--to-module', A],
      { files: { [`course/${A}/_files/doc\nzz.pdf`]: 'other' } },
    ],
    [[], { answers: ['1', '0', '1', '2', '1'] }],
  ],
  'merge-items': [
    [['-s', at(A, ONE), '-t', at(A, TWO), '-y']],
    [[], { answers: ['1', '0', '1', '2', 'y'] }],
  ],
  'split-item': [
    [['-f', at(A, ONE), '-l', '7', '--title', 'Rest']],
    [[], { answers: ['1', '0', '1', '1', 'Rest'] }],
    // The title of the page is offered for the new file, in the question.
    [
      [],
      {
        answers: ['1', '0', '1', '1', 'Other'],
        files: {
          [`course/${A}/${ONE}`]: '---\ntitle: "One\\nzz"\n---\n\nHi\n\nMore\n',
        },
      },
    ],
  ],
  'delete-item': [
    [['--path', at(A, ONE), '-y']],
    [[], { answers: ['1', '0', '3', 'y'] }],
  ],
  'delete-module': [[['-m', '1', '-y']], [[], { answers: ['1', 'y'] }]],
  publish: [
    [[at('none\nzz')], { whole: true }],
    [['some\nzz.pdf'], { whole: true }],
    [[at(A, '05-w\nzz.mdx')]],
    [[at(A, '06-l\nzz.md')]],
    [[at(A), at(B, ONE)]],
  ],
  unpublish: [[['--all']]],
  validate: [[[]]],
  'check-links': [[[]]],
  check: [[[]]],
  search: [[['Hi', '--sources']], [['x\nzz'], { whole: true }]],
  'export-toc': [
    [['-o', 'toc\nzz.md'], { whole: true }],
    [['-o', 'some\nzz.pdf'], { whole: true }],
    [['-m', 'none\nzz'], { whole: true }],
    [[]],
  ],
  export: [
    [['-f', 'md', '-o', 'out\nzz.md', '-m', '1'], { whole: true }],
    [
      ['-f', 'md', '-o', 'out\nzz.md', '-m', '2'],
      {
        whole: true,
        files: {
          [`course/${B}/03-off\nzz.md`]:
            '---\ntitle: "Off\\nzz"\npublished: false\n---\n\nHi\n',
        },
      },
    ],
    [['-f', 'md', '-m', '1']],
    [['-f', 'md', at('none\nzz')], { whole: true }],
    [['-f', 'md', 'some\nzz.pdf'], { whole: true }],
    [['-f', 'md', at(A, SUB)], { whole: true }],
    [['-f', 'md', at(A, '05-w\nzz.mdx')]],
    [['-f', 'md', at(A, '06-l\nzz.md')]],
    [['-f', 'md', '-m', 'none\nzz'], { whole: true }],
    [['-f', 'md', '-m', '1', at(A, ONE)], { whole: true }],
    [['-f', 'md', '--toc', 'none\nzz.md'], { whole: true }],
    [['-f', 'x\nzz'], { whole: true }],
  ],
  setup: [
    [['-y'], SETTINGS],
    [['-y', '--language', 'x\nzz'], { whole: true }],
    [['-y', '--theme', 'none\nzz.css'], { whole: true }],
    [['-y', '--export-style', 'none\nzz'], { whole: true }],
    // Enter keeps each setting as it is, which the question shows.
    [
      ['--no-canvas', '--readme', 'keep', '--course-home', 'keep'].concat([
        ...['--course-context', 'keep', '--writing-style', 'keep'],
      ]),
      { ...SETTINGS, tty: true, answers: ['', '', '', '', '', '', ''] },
    ],
  ],
  'build-glossary': [
    [['-g', 'none\nzz.yml'], { whole: true }],
    [[], { whole: true, files: GLOSSARY }],
    [['--check'], { whole: true, files: GLOSSARY }],
    [['-m', 'none\nzz'], { whole: true, files: GLOSSARY }],
  ],
};

/**
 * The commands that name no file of the course, or hand over to Docusaurus,
 * which prints what `preview`, `build` and `serve` show. `migrate` needs a 1.x
 * course (`migrate.test.js`), `new` refuses a project, and those that talk to
 * Canvas a fake of it (`canvas/line-break-names.test.js`).
 */
const ELSEWHERE = [
  ...['help', 'paths', 'skills', 'hooks', 'upgrade', 'migrate', 'new'],
  ...['preview', 'build', 'serve', 'clear'],
];

describe('a line break in the name of a file or a folder', { skip }, () => {
  it('is asked of every command', (t) => {
    const { runWith } = cliProject(t, {});
    // Without Canvas in use, the help shows no command of it but `init`.
    const { output } = runWith({}, '--help');
    const listed = [...output.matchAll(/^ {2}([a-z][a-z-]+)(?= )/gm)].map(
      ([, name]) => name,
    );
    assert.deepEqual(
      listed.filter((name) => name !== 'init').sort(),
      [...Object.keys(RUNS), ...ELSEWHERE].sort(),
    );
  });

  for (const [command, runs] of Object.entries(RUNS)) {
    for (const [args, options = {}] of runs) {
      const { answers, cwd = '.', files, whole, tty } = options;
      const label = [command, ...args, ...(answers ? ['<', ...answers] : [])]
        .map((part) => (/\s/.test(part) ? JSON.stringify(part) : part))
        .join(' ');
      it(`is an escape: ${label}`, async (t) => {
        const { dir } = cliProject(t, {
          ...course,
          ...(whole ? {} : odd),
          ...files,
        });
        if (!whole) fs.symlinkSync(ONE, path.join(dir, at(A, '06-l\nzz.md')));
        const output = await answered(dir, [command, ...args], {
          cwd: path.join(dir, cwd),
          answers,
          preload: tty ? [TTY] : [],
        });
        assertWhole(output);
        assertNoneWritten(dir);
      });
    }
  }
});
