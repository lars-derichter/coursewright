const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLI = path.join(__dirname, '..', '..', 'cli', 'index.js');

/**
 * What an item or module command may touch: an item of a module, and never a
 * name another file already has (C-06 of the engine review).
 */

const page = (title, body = 'Text') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;

const FILES = {
  'course.config.yml': 'title: Test\n',
  'course/index.md': page('Home'),
  'course/01-intro/_category_.json': '{"label":"Intro","position":1}\n',
  'course/01-intro/_files/plan.pdf': 'pdf',
  'course/01-intro/01-welcome.md': page('Welcome', 'One\n\nTwo'),
  'course/01-intro/02-loops.md': page('Loops', 'The body of loops'),
  'course/01-intro/02-arrays.md': page('Arrays', 'The body of arrays'),
  'course/01-intro/03-arrays.md': page('Arrays again', 'The third body'),
  'course/01-intro/04-part/_category_.json': '{"label":"Part","position":4}\n',
  'course/01-intro/04-part/01-inner.md': page('Inner'),
  'course/01-intro/04-other/_category_.json':
    '{"label":"Other","position":4}\n',
  'course/02-more/_category_.json': '{"label":"More","position":2}\n',
  'course/02-extra/_category_.json': '{"label":"Extra","position":2}\n',
  'sources/outside-note.md': page('Outside', 'One\n\nTwo'),
  'sources/02-second.md': page('Second'),
};

function project(t, extra = {}) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cw-contain-')),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries({ ...FILES, ...extra })) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }
  const run = (...args) => {
    const result = spawnSync(process.execPath, [CLI, ...args], {
      cwd: dir,
      env: { ...process.env, CW_PROJECT_ROOT: dir },
      input: '',
      encoding: 'utf8',
      timeout: 30000,
    });
    return { status: result.status, output: result.stdout + result.stderr };
  };
  /** Every file with its content, so nothing written goes unnoticed. */
  const tree = () =>
    Object.fromEntries(
      fs
        .readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(entry.parentPath, entry.name))
        .sort()
        .map((file) => [
          path.relative(dir, file).split(path.sep).join('/'),
          fs.readFileSync(file, 'utf8'),
        ]),
    );
  /** `args` is refused with `message`, and no file is any different. */
  const refuses = (args, message) => {
    const before = tree();
    const { status, output } = run(...args);
    assert.equal(status, 1, output);
    assert.match(output, message);
    assert.doesNotMatch(output, /\n\s+at /);
    assert.deepEqual(tree(), before);
  };
  return { dir, run, tree, refuses };
}

const at = (...parts) => path.join('course', '01-intro', ...parts);

describe('a rename onto a name that is taken', () => {
  it('is refused for a page, with both bodies kept', (t) => {
    project(t).refuses(
      ['rename-item', '--path', at('02-loops.md'), '-n', 'Arrays'],
      /\[rename-item\] Error: 02-arrays\.md already exists in course\/01-intro, so 02-loops\.md cannot take that name\. Choose another name, or renumber one of the two first\./,
    );
  });

  it('is refused for a subsection', (t) => {
    project(t).refuses(
      ['rename-item', '--path', at('04-part'), '-n', 'Other'],
      /04-other already exists in course\/01-intro, so 04-part cannot take that name/,
    );
  });

  it('is refused for a module', (t) => {
    project(t).refuses(
      ['rename-module', '-m', '02-more', '-n', 'Extra'],
      /\[rename-module\] Error: 02-extra already exists in course, so 02-more cannot take that name/,
    );
  });

  it('is refused when the two differ in capitals only', (t) => {
    // One file on a Mac or on Windows and two on Linux: never two names.
    project(t, { 'course/01-intro/05-Lists.md': page('Lists') }).refuses(
      ['rename-item', '--path', at('05-Lists.md'), '-n', 'x/../y'],
      /reads as a path/,
    );
    project(t, {
      'course/01-intro/05-Lists.md': page('Lists'),
      'course/01-intro/05-other.md': page('Other'),
    }).refuses(
      ['rename-item', '--path', at('05-other.md'), '-n', 'Lists'],
      /05-Lists\.md already exists/,
    );
  });

  it('is no obstacle to giving a name its own spelling', (t) => {
    const { run, tree, dir } = project(t, {
      'course/01-intro/05-Lists.md': page('Old'),
      'course/03-Tail/_category_.json': '{"label":"Old","position":3}\n',
    });
    for (const args of [
      ['rename-item', '--path', at('05-Lists.md'), '-n', 'Lists'],
      ['rename-module', '-m', '3', '-n', 'Tail'],
      // The name it has: the title alone changes.
      ['rename-item', '--path', at('02-loops.md'), '-n', 'LOOPS'],
    ]) {
      const { status, output } = run(...args);
      assert.equal(status, 0, output);
    }
    const names = fs.readdirSync(path.join(dir, at()));
    assert.ok(names.includes('05-lists.md'), names.join('\n'));
    assert.ok(!names.includes('05-Lists.md'), names.join('\n'));
    assert.ok(fs.readdirSync(path.join(dir, 'course')).includes('03-tail'));
    assert.match(tree()['course/01-intro/05-lists.md'], /title: Lists/);
    assert.match(tree()['course/01-intro/02-loops.md'], /title: LOOPS/);
  });
});

describe('a name written as a path', () => {
  for (const name of [
    '../02-more/renamed',
    './renamed',
    '/tmp/renamed',
    '~/renamed',
    'C:\\renamed',
    '..\\renamed',
    '02-more/renamed',
    'part/renamed.md',
  ]) {
    it(`is refused: ${name}`, (t) => {
      const { refuses } = project(t);
      const message =
        /The name ".*" reads as a path, and a rename changes the name alone\./;
      refuses(
        ['rename-item', '--path', at('01-welcome.md'), '-n', name],
        message,
      );
      refuses(['rename-module', '-m', '1', '-n', name], message);
    });
  }

  it('is not one with a slash between words', (t) => {
    const { run, tree } = project(t);
    const { status, output } = run(
      'rename-item',
      '--path',
      at('01-welcome.md'),
      '-n',
      'TCP/IP and I/O',
    );
    assert.equal(status, 0, output);
    assert.match(
      tree()['course/01-intro/01-tcp-ip-and-i-o.md'],
      /title: TCP\/IP and I\/O/,
    );
  });
});

/** Every command that takes the path of an item, given a path `at`. */
const TAKES_A_PATH = {
  'rename-item': (p) => ['rename-item', '--path', p, '-n', 'Renamed'],
  'move-item': (p) => ['move-item', '--path', p, '--position', '1'],
  'movetomodule-item': (p) => [
    'movetomodule-item',
    '--path',
    p,
    '--to-module',
    '02-more',
  ],
  'delete-item': (p) => ['delete-item', '--path', p, '--yes'],
  'split-item': (p) => ['split-item', '--file', p, '--line', '7'],
  'merge-items, the source': (p) => [
    'merge-items',
    '--source',
    p,
    '--target',
    at('01-welcome.md'),
    '--yes',
  ],
  'merge-items, the target': (p) => [
    'merge-items',
    '--source',
    at('01-welcome.md'),
    '--target',
    p,
    '--yes',
  ],
};

for (const [name, args] of Object.entries(TAKES_A_PATH)) {
  describe(`${name}, given a path`, () => {
    const outside = /is not an item of this course/;

    it('refuses a file outside course/', (t) => {
      const { refuses } = project(t);
      refuses(args(path.join('sources', 'outside-note.md')), outside);
      refuses(
        args(path.join('course', '..', 'sources', '02-second.md')),
        outside,
      );
    });

    it('refuses a file a link leads out of course/ to', (t) => {
      const { dir, refuses } = project(t);
      try {
        fs.symlinkSync(
          path.join(dir, 'sources'),
          path.join(dir, at('05-linked')),
          'junction',
        );
      } catch {
        t.skip('no links here');
        return;
      }
      refuses(args(at('05-linked', '02-second.md')), outside);
    });

    it('refuses what is no item: the home page, a module, an internal file', (t) => {
      const { refuses } = project(t);
      refuses(args(path.join('course', 'index.md')), outside);
      refuses(
        args(path.join('course', '01-intro')),
        /is a module|outside|is not an item/,
      );
      refuses(args(at('_category_.json')), outside);
      refuses(args(at('_files', 'plan.pdf')), outside);
    });
  });
}

describe('a path typed in other capitals than the file has', () => {
  // The disk opens it on a Mac and on Windows, and finds nothing on Linux.
  const sameFile = (dir) => fs.existsSync(path.join(dir, at('02-LOOPS.md')));

  it('names the file the disk has', (t) => {
    const { dir, run, tree } = project(t);
    if (!sameFile(dir)) return t.skip('names differ in capitals here');
    const { status, output } = run(
      'rename-item',
      '--path',
      path.join('course', '01-INTRO', '02-LOOPS.md'),
      '-n',
      'Loops',
    );
    assert.equal(status, 0, output);
    assert.match(output, /Renamed 02-loops\.md -> 02-loops\.md/);
    assert.ok(tree()['course/01-intro/02-loops.md']);
  });

  it('is no second file to merge', (t) => {
    const { dir, refuses } = project(t);
    if (!sameFile(dir)) return t.skip('names differ in capitals here');
    refuses(
      [
        'merge-items',
        '--source',
        at('02-LOOPS.md'),
        '--target',
        at('02-loops.md'),
        '--yes',
      ],
      /Source and target must be different files/,
    );
  });
});

describe('a path typed in the other Unicode form than the file has', () => {
  // A keyboard writes an accented letter as one character and the Finder as a
  // letter with a loose accent behind it. A Mac opens the file in either form.
  const DISK = 'cafe\u0301';
  const TYPED = 'caf\u00e9';
  const withAccents = {
    [`course/01-intro/05-${DISK}.md`]: page('Coffee'),
    [`course/01-intro/06-${DISK}/_category_.json`]: '{"label":"Coffee"}\n',
  };
  const sameFile = (dir) => fs.existsSync(path.join(dir, at(`05-${TYPED}.md`)));

  it('names the file the disk has', (t) => {
    const { dir, run, tree } = project(t, withAccents);
    if (!sameFile(dir)) return t.skip('the two forms are two names here');
    const { status, output } = run(
      'move-item',
      '--path',
      at(`05-${TYPED}.md`),
      '--position',
      '1',
    );
    assert.equal(status, 0, output);
    assert.ok(tree()[`course/01-intro/01-${DISK}.md`], output);
  });

  it('names the subsection the disk has', (t) => {
    const { dir, run, tree } = project(t, withAccents);
    if (!sameFile(dir)) return t.skip('the two forms are two names here');
    const { status, output } = run(
      'movetomodule-item',
      '--path',
      at('01-welcome.md'),
      '--to-module',
      '1',
      '--to-subsection',
      `06-${TYPED}`,
    );
    assert.equal(status, 0, output);
    // The folder got a new number with the rest of the module.
    const moved = Object.keys(tree()).filter((file) =>
      file.endsWith('/01-welcome.md'),
    );
    assert.deepEqual(moved, [`course/01-intro/07-${DISK}/01-welcome.md`]);
  });
});

describe('two items with one number', () => {
  it('move the one that was named, and lose neither', (t) => {
    const { run, tree } = project(t);
    // Third place of six. Both items numbered 02 are renumbered as well, and
    // 03-arrays.md becomes a second 02-arrays.md if one of them is left out.
    const { status, output } = run(
      'move-item',
      '--path',
      at('02-loops.md'),
      '--position',
      '4',
    );
    assert.equal(status, 0, output);
    const files = tree();
    const bodies = Object.entries(files)
      .filter(([name]) => /^course\/01-intro\/\d\d-[^/]+\.md$/.test(name))
      .map(([name, text]) => [
        path.posix.basename(name),
        text.trim().split('\n').at(-1),
      ]);
    assert.deepEqual(bodies, [
      ['01-welcome.md', 'Two'],
      ['02-arrays.md', 'The body of arrays'],
      ['03-arrays.md', 'The third body'],
      ['04-loops.md', 'The body of loops'],
    ]);
  });

  it('move the module that was named', (t) => {
    const { run, tree } = project(t);
    const { status, output } = run('move-module', '-m', '02-more', '-p', '1');
    assert.equal(status, 0, output);
    const labels = Object.entries(tree())
      .filter(([name]) => /^course\/[^/]+\/_category_\.json$/.test(name))
      .map(([name, text]) => `${name.split('/')[1]} ${JSON.parse(text).label}`);
    assert.deepEqual(labels, [
      '01-more More',
      '02-intro Intro',
      '03-extra Extra',
    ]);
  });

  it('are shifted for a move from elsewhere without losing one', (t) => {
    const { refuses } = project(t, {
      'course/03-tail/_category_.json': '{"label":"Tail","position":3}\n',
      'course/03-tail/1-same.md': page('One digit'),
      'course/03-tail/01-same.md': page('Two digits'),
    });
    refuses(
      [
        'movetomodule-item',
        '--path',
        at('01-welcome.md'),
        '--to-module',
        '3',
        '-p',
        '1',
      ],
      /1-same\.md and 01-same\.md|01-same\.md and 1-same\.md/,
    );
  });
});
