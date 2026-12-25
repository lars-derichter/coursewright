const { afterEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * `setup` with its answers as flags, which is how the /course-setup skill and
 * every script drive it: a flag is held to what the wizard accepts from the
 * same question, before anything is written.
 */

const REPO = path.resolve(__dirname, '..', '..');
const CLI = path.join(REPO, 'cli', 'index.js');
const CONFIG = 'title: Loops\ntheme: github\nexport:\n  style: generic\n';

let roots = [];
afterEach(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  roots = [];
});

/** Every file of the project with its content. */
function snapshot(root) {
  return Object.fromEntries(
    fs
      .readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .map((file) => [
        path.relative(root, file),
        fs.readFileSync(file, 'utf8'),
      ]),
  );
}

function project() {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'setup-flags-')),
  );
  roots.push(root);
  fs.mkdirSync(path.join(root, 'course', '01-getting-started'), {
    recursive: true,
  });
  fs.writeFileSync(path.join(root, 'course.config.yml'), CONFIG);
  fs.writeFileSync(
    path.join(root, 'course', '01-getting-started', '01-a.md'),
    '---\ntitle: A\n---\n',
  );
  return root;
}

function setup(root, ...args) {
  const result = spawnSync(process.execPath, [CLI, 'setup', ...args], {
    cwd: root,
    env: { ...process.env, CW_PROJECT_ROOT: root },
    encoding: 'utf8',
    input: '',
    timeout: 60000,
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

/** Everything a template or the tutorial flag would change, asked for too. */
const WRITES = [
  '--readme',
  'copy',
  '--course-home',
  'copy',
  '--course-context',
  'copy',
  '--tutorial',
  'remove',
];

const REFUSED = [
  [['--language', 'fr'], /--language takes one of en, nl, not "fr"\./],
  [['--language', ''], /--language takes one of en, nl, not ""\./],
  [['--title', ''], /--title is empty: a course needs a name\./],
  [['--title', '  '], /--title is empty: a course needs a name\./],
  [['--title', 'A\nB'], /--title takes one line of text\./],
  [['--tagline', 'A\nB'], /--tagline takes one line of text\./],
  [['--footer', 'A\r\nB'], /--footer takes one line of text\./],
  [
    ['--theme', 'nope'],
    /--theme: "nope" is not a built-in theme\. The built-in theme is github;/,
  ],
  [
    ['--theme', 'sources/nope.css'],
    /--theme: The theme "sources\/nope\.css" names no file: .*nope\.css does not exist\. The built-in theme is github;/,
  ],
  [['--theme', ''], /--theme is empty\./],
  [
    ['--export-style', 'nope'],
    /--export-style: "nope" is not a built-in export style\. The built-in style is generic;/,
  ],
  [
    ['--export-style', 'sources/nope'],
    /--export-style: The export style "sources\/nope" names no folder/,
  ],
  [['--license', 'MIT'], /--license takes one of CC-BY-4\.0, .*, not "MIT"\./],
  [
    ['--writing-style', 'fr'],
    /--writing-style takes one of en, en-us, nl-be, nl, keep, not "fr"\./,
  ],
  [['--readme', 'yes'], /--readme takes one of copy, keep, not "yes"\./],
  [['--tutorial', 'no'], /--tutorial takes one of keep, remove, not "no"\./],
];

describe('setup with flags', () => {
  for (const [flags, message] of REFUSED) {
    it(`refuses ${JSON.stringify(flags.join(' '))} and writes nothing`, () => {
      const root = project();
      const before = snapshot(root);
      const others = WRITES.filter(
        (word, i) => word !== flags[0] && WRITES[i - 1] !== flags[0],
      );
      const { status, output } = setup(root, '--yes', ...others, ...flags);
      assert.equal(status, 1, output);
      assert.match(output, message);
      assert.match(output, /\[setup\] Error: nothing was written\./);
      assert.doesNotMatch(output, /\n\s+at /);
      assert.deepEqual(snapshot(root), before);
    });
  }

  it('names every wrong flag in one go', () => {
    const { output } = setup(
      project(),
      '--yes',
      '--language',
      'fr',
      '--theme',
      'nope',
      '--export-style',
      'nope',
    );
    for (const flag of ['--language', '--theme', '--export-style']) {
      assert.match(output, new RegExp(`\\n {2}${flag}`));
    }
  });

  it('refuses a theme file without the colours a theme needs', () => {
    const root = project();
    fs.mkdirSync(path.join(root, 'sources'));
    fs.writeFileSync(path.join(root, 'sources', 'mine.css'), ':root {}\n');
    const { status, output } = setup(
      root,
      '--yes',
      '--theme',
      'sources/mine.css',
    );
    assert.equal(status, 1, output);
    assert.match(output, /--theme: .*mine\.css is missing --cw-alert-note-fg/);
  });

  it('takes a theme and a style of the course, and a language in capitals', () => {
    const root = project();
    fs.mkdirSync(path.join(root, 'sources'));
    fs.copyFileSync(
      path.join(REPO, 'src', 'css', 'themes', 'github.css'),
      path.join(root, 'sources', 'mine.css'),
    );
    fs.cpSync(
      path.join(REPO, 'export-styles', 'generic'),
      path.join(root, 'sources', 'style'),
      { recursive: true },
    );
    const { status, output } = setup(
      root,
      '--yes',
      '--language',
      'NL',
      '--theme',
      'sources/mine.css',
      '--export-style',
      'sources/style',
      '--readme',
      'copy',
    );
    assert.equal(status, 0, output);
    const config = fs.readFileSync(
      path.join(root, 'course.config.yml'),
      'utf8',
    );
    assert.match(config, /^language: nl$/m);
    assert.match(config, /^theme: sources\/mine\.css$/m);
    assert.match(config, /^ {2}style: sources\/style$/m);
    assert.ok(fs.existsSync(path.join(root, 'README.md')));
  });

  it('clears a tagline and a notice with an empty text', () => {
    const root = project();
    fs.writeFileSync(
      path.join(root, 'course.config.yml'),
      `${CONFIG}tagline: Old\n`,
    );
    const { status, output } = setup(
      root,
      '--yes',
      '--tagline',
      '',
      '--footer',
      '',
    );
    assert.equal(status, 0, output);
    const config = fs.readFileSync(
      path.join(root, 'course.config.yml'),
      'utf8',
    );
    assert.match(config, /^tagline: ""$/m);
    assert.match(config, /^ {2}text: ""$/m);
  });
});
