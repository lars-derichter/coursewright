const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLI = path.join(__dirname, '..', '..', 'cli', 'index.js');
const BAD = '---\npublished: true\ntitle: Test: a colon\n---\n\nText\n';
const page = (title, body = 'Text') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;

/**
 * A page whose frontmatter cannot be read, and what every command does with it
 * (C-02 of the engine review): it is named with its line, and never taken for a
 * page that says nothing about itself.
 */
function project(t, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-unreadable-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tree = {
    'course.config.yml': 'title: Test\n',
    'course/index.md': page('Home'),
    'course/01-a/01-ok.md': page('Fine'),
    'course/01-a/02-bad.md': BAD,
    'course/02-b/01-other.md': page('Other'),
    ...files,
  };
  for (const [name, text] of Object.entries(tree)) {
    if (text === null) continue;
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }
  const run = (...args) => {
    const { CI: _ci, ...env } = process.env;
    const result = spawnSync(process.execPath, [CLI, ...args], {
      cwd: dir,
      env: { ...env, CW_PROJECT_ROOT: dir },
      input: '',
      encoding: 'utf8',
      timeout: 60000,
    });
    return { ...result, output: result.stdout + result.stderr };
  };
  return { dir, run };
}

const NAMED =
  /01-a\/02-bad\.md:3: the frontmatter is not valid YAML \(incomplete explicit mapping pair[^)]*\)\. Put the value of `title` in quotes: `title: "Test: a colon"`\./;

const lines = (output, pattern) =>
  output.split('\n').filter((line) => pattern.test(line));

describe('validate', () => {
  it('names the file, the line and what to do, once', (t) => {
    const { run } = project(t);
    const result = run('validate');
    assert.equal(result.status, 1);
    assert.match(result.stdout, NAMED);
    assert.equal(lines(result.output, /02-bad\.md/).length, 1, result.output);
  });

  it('fails on a page the site reads and a sync does not', (t) => {
    // An .mdx file is a page of the site and nothing to a sync.
    for (const name of [
      'course/index.md',
      'course/01-a/03-x/01-y/deep.md',
      'course/01-a/03-tabs.mdx',
    ]) {
      const { run } = project(t, {
        'course/01-a/02-bad.md': null,
        [name]: BAD,
      });
      const result = run('validate');
      assert.equal(result.status, 1, name);
      assert.ok(
        result.stdout.includes(`${name.slice('course/'.length)}:3: the front`),
        result.output,
      );
    }
  });

  it('fails on a block without a single key', (t) => {
    // The space after the colon is missing, which YAML reads as one text.
    const { run } = project(t, {
      'course/01-a/02-bad.md': '---\ntitle:Loops\n---\n\nText\n',
    });
    const result = run('validate');
    assert.equal(result.status, 1);
    assert.match(result.stdout, /02-bad\.md:2: .*no `key: value` line/);
  });

  it('leaves internal files and an empty block alone', (t) => {
    const { run } = project(t, {
      'course/01-a/02-bad.md': '---\n---\n\nText\n',
      'course/01-a/_draft.md': BAD,
      'course/_notes/03-x.md': BAD,
    });
    assert.equal(run('validate').status, 0);
  });
});

describe('a command that needs what the frontmatter says', () => {
  const COMMANDS = [
    ['the site build', ['build']],
    ['the preview', ['preview']],
    ['an export of the course', ['export', '-f', 'md']],
    ['an export of flagged items', ['export', '--flagged', '-f', 'md']],
    ['an export of its module', ['export', '-m', '1', '-f', 'md']],
    ['a TOC of the course', ['export-toc']],
    [
      'a move to another module',
      [
        'movetomodule-item',
        '--path',
        path.join('course', '01-a', '02-bad.md'),
        '--to-module',
        '2',
      ],
    ],
  ];
  for (const [name, args] of COMMANDS) {
    it(`stops with the same message: ${name}`, (t) => {
      const { dir, run } = project(t);
      const result = run(...args);
      assert.equal(result.status, 1, result.output);
      assert.match(result.stderr, NAMED);
      assert.equal(lines(result.output, /02-bad\.md/).length, 1, result.output);
      assert.doesNotMatch(result.output, /\n\s+at /);
      assert.ok(fs.existsSync(path.join(dir, 'course/01-a/02-bad.md')));
      assert.ok(!fs.existsSync(path.join(dir, 'exports')));
    });
  }

  it('leaves the rest of the course out of it', (t) => {
    const { run } = project(t);
    const result = run('export', '-m', '2', '-f', 'md');
    assert.equal(result.status, 0, result.output);
  });

  it('refuses in a course that uses Canvas, rather than read an unpublished page', (t) => {
    const { run } = project(t, {
      '.canvas-sync.json': JSON.stringify({
        schema_version: 4,
        canvas_base_url: 'https://canvas.example.com',
        course_id: 1,
        modules: {
          '01-a': {
            canvas_module_id: 5,
            published: true,
            items: {
              '01-a/02-bad.md': {
                canvas_type: 'page',
                canvas_id: 7,
                published: true,
              },
            },
          },
        },
        files: {},
        icons: {},
      }),
      'course/01-a/_category_.json':
        '{"label":"A","customProps":{"published":true}}\n',
    });
    const result = run('export', '-m', '1', '-f', 'md');
    assert.equal(result.status, 1, result.output);
    assert.match(result.stderr, NAMED);
  });
});

describe('a command that changes the page itself', () => {
  // Defects n and o of the review of phase 6.
  const FILE = path.join('course', '01-a', '02-bad.md');
  const OTHER = path.join('course', '01-a', '01-ok.md');
  const COMMANDS = {
    'rename-item': ['--path', FILE, '--name', 'New'],
    'split-item': ['--file', FILE, '--line', '7'],
    'merge-items': ['--target', FILE, '--source', OTHER, '--yes'],
  };
  const STATED = (command, line) =>
    new RegExp(
      `^\\S* ?\\[${command}\\] Error: course/01-a/02-bad\\.md:${line}: the frontmatter `,
      'm',
    );
  for (const [command, args] of Object.entries(COMMANDS)) {
    it(`names it by its path in the project: ${command}`, (t) => {
      const { dir, run } = project(t);
      const result = run(command, ...args);
      assert.equal(result.status, 1, result.output);
      assert.match(result.stderr, STATED(command, 3));
      assert.match(result.stderr, NAMED);
      assert.doesNotMatch(result.output, /\n\s+at /);
      assert.ok(!result.output.includes(dir), result.output);
      assert.deepEqual(fs.readdirSync(path.join(dir, 'course/01-a')).sort(), [
        '01-ok.md',
        '02-bad.md',
      ]);
      assert.equal(fs.readFileSync(path.join(dir, FILE), 'utf8'), BAD);
    });
  }

  it('names the source of a merge the same way', (t) => {
    const { run } = project(t);
    const result = run(
      ...['merge-items', '--yes', '--target', OTHER, '--source', FILE],
    );
    assert.equal(result.status, 1, result.output);
    assert.match(result.stderr, STATED('merge-items', 3));
  });

  it('names the line of a bracket that does not close, behind a mark too', (t) => {
    const text = '---\ntitle: Intro\ntags: [a, b\n---\n\nText\n';
    for (const form of [text, `\uFEFF${text.replace(/\n/g, '\r\n')}`]) {
      const { run } = project(t, { 'course/01-a/02-bad.md': form });
      const result = run('rename-item', ...COMMANDS['rename-item']);
      assert.match(result.stderr, STATED('rename-item', 3));
      assert.match(result.stderr, /The `\[` in the value of `tags` does not/);
    }
  });
});

describe('publish', () => {
  it('marks the others and says why it could not mark this one', (t) => {
    const { dir, run } = project(t);
    const result = run('unpublish', '--all');
    assert.equal(result.status, 1);
    assert.match(result.stderr, NAMED);
    assert.equal(lines(result.output, /02-bad\.md/).length, 1, result.output);
    assert.match(
      fs.readFileSync(path.join(dir, 'course/01-a/01-ok.md'), 'utf8'),
      /published: false/,
    );
  });
});

describe('search', () => {
  it('finds the text, and says the title was not read', (t) => {
    const { run } = project(t);
    const result = run('search', 'Text');
    assert.equal(result.status, 0);
    assert.match(result.stdout, /course\/01-a\/02-bad\.md/);
    assert.match(result.stderr, NAMED);
  });
});
