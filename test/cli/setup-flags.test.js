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

/** What `setup` with these answers makes of a config of the author's. */
function configAfter(root, source, ...args) {
  const file = path.join(root, 'course.config.yml');
  fs.writeFileSync(file, source);
  const result = setup(root, '--yes', '--no-canvas', ...args);
  return { ...result, config: fs.readFileSync(file, 'utf8') };
}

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

describe('setup and the rest of course.config.yml', () => {
  for (const [name, eol] of [
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ]) {
    it(`changes the one key it is given and no other line (${name})`, () => {
      const source = [
        "title: 'Loops'  # quoted my way",
        'footer: { credit: false }',
        '',
      ].join(eol);
      const { status, output, config } = configAfter(
        project(),
        source,
        '--tagline',
        'Year 1',
      );
      assert.equal(status, 0, output);
      assert.equal(config, `${source}${eol}tagline: Year 1${eol}`);
    });

    it(`says already matched, and writes nothing, for the values there are (${name})`, () => {
      const source = `title: "Loops"${eol}`;
      const { status, output, config } = configAfter(
        project(),
        source,
        '--title',
        'Loops',
      );
      assert.equal(status, 0);
      assert.match(output, /already matched/);
      assert.equal(config, source);
    });
  }

  // One line is all `setup` edits. A value written another way is the
  // author's to change, and half an edit is a config nothing can read.
  for (const [name, source, args] of [
    [
      'a block written on one line',
      'title: Loops\nexport: { style: generic }\n',
      ['--export-style', 'sources/my-style'],
    ],
    [
      'a value over several lines',
      'title: >\n  Loops\n  and more\n',
      ['--title', 'Arrays'],
    ],
  ]) {
    it(`names the key and leaves the file alone for ${name}`, () => {
      const root = project();
      fs.cpSync(
        path.join(REPO, 'export-styles', 'generic'),
        path.join(root, 'sources', 'my-style'),
        { recursive: true },
      );
      const { status, output, config } = configAfter(root, source, ...args);
      assert.equal(status, 1);
      assert.equal(config, source);
      assert.match(output, /course\.config\.yml/);
      assert.match(output, args[0] === '--title' ? /title/ : /export\.style/);
      assert.doesNotMatch(output, /\n\s+at /);
    });
  }
});

/**
 * Every answer is settled before the first file is written (defect k of the
 * review of phase 6): a run that cannot finish leaves the project as it was.
 */
describe('setup --yes writes everything or nothing', () => {
  /** `setup --yes` with everything there is to write, which is refused. */
  function refuses(root, message, ...args) {
    const before = snapshot(root);
    const { status, output } = setup(root, '--yes', ...WRITES, ...args);
    assert.equal(status, 1, output);
    assert.match(output, message);
    assert.doesNotMatch(output, /Wrote|Removed|\n\s+at /);
    assert.deepEqual(snapshot(root), before);
  }

  it('for a config that cannot take an answer', () => {
    const root = project();
    fs.writeFileSync(
      path.join(root, 'course.config.yml'),
      'title: Loops\nfooter: { credit: false }\n',
    );
    refuses(root, /footer\.text: Mine/, '--footer', 'Mine');
  });

  it('for a folder where a file has to go', () => {
    const root = project();
    fs.mkdirSync(path.join(root, 'context', 'course-context.md'), {
      recursive: true,
    });
    refuses(root, /nothing was written[^]*course-context\.md is a folder/);
  });

  it('for a file or a folder it may not write', (t) => {
    if (process.platform === 'win32' || process.getuid() === 0) {
      t.skip('needs file permissions that hold');
      return;
    }
    const root = project();
    const config = path.join(root, 'course.config.yml');
    const course = path.join(root, 'course');
    fs.chmodSync(config, 0o444);
    fs.chmodSync(course, 0o555);
    try {
      refuses(
        root,
        /course\/index\.md[^]*course\.config\.yml[^]*01-getting-started/,
        ...['--title', 'X'],
      );
    } finally {
      fs.chmodSync(course, 0o755);
    }
  });

  it('and does write everything when it can', () => {
    const root = project();
    const { status, output } = setup(root, '--yes', ...WRITES, '--title', 'X');
    assert.equal(status, 0, output);
    for (const file of ['README.md', 'course/index.md']) {
      assert.ok(fs.existsSync(path.join(root, file)), file);
    }
    assert.ok(!fs.existsSync(path.join(root, 'course', '01-getting-started')));
  });
});

describe('setup and the picture of the landing page', () => {
  const SHIPPED = path.join(__dirname, '..', '..', 'starter', 'course');
  const PICTURE = '_files/buymeacoffee.svg';

  /** A course with the landing page of `starter/`, its picture and a page. */
  function fresh(body = '') {
    const root = project();
    const course = path.join(root, 'course');
    fs.mkdirSync(path.join(course, '_files'));
    for (const file of ['index.md', PICTURE]) {
      fs.copyFileSync(path.join(SHIPPED, file), path.join(course, file));
    }
    fs.writeFileSync(
      path.join(course, '01-getting-started', '01-a.md'),
      `---\ntitle: A\n---\n\n${body}\n`,
    );
    return { root, course };
  }
  const copied = (root) => {
    const flags = ['--no-canvas', '--course-home', 'copy'];
    const { status, output } = setup(root, '--yes', ...flags);
    assert.equal(status, 0, output);
    return output;
  };

  it('takes it away with the page', () => {
    const { root, course } = fresh();
    assert.match(copied(root), /Removed course\/_files\/buymeacoffee\.svg/);
    assert.equal(fs.existsSync(path.join(course, '_files')), false);
  });

  it('leaves it to another page that shows it', () => {
    const { root, course } = fresh(`![](../${PICTURE})`);
    assert.doesNotMatch(copied(root), /Removed/);
    assert.equal(fs.existsSync(path.join(course, PICTURE)), true);
  });

  it('leaves one the author changed, and what else is in the folder', () => {
    const { root, course } = fresh();
    fs.writeFileSync(path.join(course, PICTURE), '<svg/>');
    assert.doesNotMatch(copied(root), /Removed/);
    assert.equal(fs.readFileSync(path.join(course, PICTURE), 'utf8'), '<svg/>');

    const other = fresh();
    fs.writeFileSync(path.join(other.course, '_files', 'own.png'), 'own');
    copied(other.root);
    assert.deepEqual(fs.readdirSync(path.join(other.course, '_files')), [
      'own.png',
    ]);
  });
});
