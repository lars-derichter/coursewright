const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLI = path.join(__dirname, '..', '..', 'cli', 'index.js');

/**
 * The commands that make a file or a folder name of a title (C-04 of the
 * engine review): an accented letter keeps its base letter, and a title no name
 * can be made of is refused before anything is written.
 */
function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-names-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = {
    'course.config.yml': 'title: Test\n',
    'course/01-intro/_category_.json': '{"label":"Intro","position":1}\n',
    'course/01-intro/01-welcome.md':
      '---\ntitle: Welcome\npublished: true\n---\n\nOne\n\nTwo\n',
    'course/01-intro/02-next.md':
      '---\ntitle: Next\npublished: true\n---\n\nText\n',
    'course/01-intro/03-part/_category_.json':
      '{"label":"Part","position":3}\n',
    'course/02-more/_category_.json': '{"label":"More","position":2}\n',
  };
  for (const [name, text] of Object.entries(files)) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }
  const run = (args, input = '') =>
    spawnSync(process.execPath, [CLI, ...args], {
      cwd: dir,
      env: { ...process.env, CW_PROJECT_ROOT: dir },
      input,
      encoding: 'utf8',
      timeout: 30000,
    });
  const tree = () =>
    fs
      .readdirSync(path.join(dir, 'course'), { recursive: true })
      .map((name) => name.split(path.sep).join('/'))
      .sort();
  return { dir, run, tree };
}

const welcome = path.join('course', '01-intro', '01-welcome.md');
const part = path.join('course', '01-intro', '03-part');

const COMMANDS = [
  {
    name: 'new-item',
    args: (title) => ['new-item', '-m', '1', '-t', 'page', '-n', title],
    makes: '01-intro/04-oefening-een.md',
  },
  {
    name: 'new-item for a subsection',
    args: (title) => ['new-item', '-m', '1', '-t', 'subsection', '-n', title],
    makes: '01-intro/04-oefening-een',
  },
  {
    name: 'new-module',
    args: (title) => ['new-module', '-n', title],
    makes: '03-oefening-een',
  },
  {
    name: 'new-module in between',
    args: (title) => ['new-module', '-n', title, '-p', '1'],
    makes: '01-oefening-een',
  },
  {
    name: 'rename-item',
    args: (title) => ['rename-item', '--path', welcome, '-n', title],
    makes: '01-intro/01-oefening-een.md',
  },
  {
    name: 'rename-item of a subsection',
    args: (title) => ['rename-item', '--path', part, '-n', title],
    makes: '01-intro/03-oefening-een',
  },
  {
    name: 'rename-module',
    args: (title) => ['rename-module', '-m', '2', '-n', title],
    makes: '02-oefening-een',
  },
  {
    name: 'split-item',
    args: (title) => ['split-item', '-f', welcome, '-l', '6', '--title', title],
    makes: '01-intro/02-oefening-een.md',
  },
];

for (const { name, args, makes } of COMMANDS) {
  describe(name, () => {
    it('keeps the base letter of an accented character', (t) => {
      const { run, tree } = project(t);
      const result = run(args('Oefening één'));
      assert.equal(result.status, 0, result.stderr);
      assert.ok(tree().includes(makes), tree().join('\n'));
    });

    it('refuses a title without a letter a name can hold', (t) => {
      const { dir, run, tree } = project(t);
      const before = tree();
      const text = fs.readFileSync(path.join(dir, welcome), 'utf8');
      for (const title of ['数据结构', '🎓']) {
        const result = run(args(title));
        assert.equal(result.status, 1);
        assert.match(result.stderr, new RegExp(`"${title}"`));
        assert.match(result.stderr, /at least one letter from a to z or digit/);
        assert.doesNotMatch(result.stderr, /\n\s+at /, 'no stack trace');
      }
      assert.deepEqual(tree(), before, 'nothing was written');
      assert.equal(fs.readFileSync(path.join(dir, welcome), 'utf8'), text);
    });
  });
}

describe('a backslash in a new name', () => {
  // A name on disk never gets one, whatever the system it is made on.
  it('is no letter of the file or the folder', (t) => {
    const { run, tree } = project(t);
    for (const args of [
      ['new-item', '-m', '1', '-t', 'page', '-n', 'Read\\write'],
      ['rename-item', '--path', welcome, '-n', 'Yes\\no'],
      ['rename-item', '--path', part, '-n', 'In\\out'],
      ['rename-module', '-m', '2', '-n', 'On\\off'],
    ]) {
      const result = run(args);
      assert.equal(result.status, 0, result.stderr);
    }
    const made = tree();
    for (const name of [
      '01-intro/04-read-write.md',
      '01-intro/01-yes-no.md',
      '01-intro/03-in-out',
      '02-on-off',
    ]) {
      assert.ok(made.includes(name), made.join('\n'));
    }
  });

  it('is refused by a rename where the name reads as a path', (t) => {
    const { run, tree } = project(t);
    const before = tree();
    for (const name of ['a\\b.md', '02-more\\next', '..\\next']) {
      const result = run(['rename-item', '--path', welcome, '-n', name]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /reads as a path/);
    }
    assert.deepEqual(tree(), before);
  });
});

describe('a title typed at a prompt', () => {
  it('is asked for again when no name can be made of it', (t) => {
    const { run, tree } = project(t);
    // Its answers come in one piece, of which readline keeps the first line.
    const module = run(['new-module'], '🎓\n');
    assert.match(module.stdout, /at least one letter from a to z or digit/);
    assert.equal(module.status, 1, 'and the end of the input ends the run');
    assert.deepEqual(
      tree().filter((name) => name.startsWith('03')),
      [],
    );
  });
});
