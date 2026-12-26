const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLI = path.resolve(__dirname, '../../cli/index.js');

/**
 * `npx coursewright publish` and `unpublish`: they set the publish key of what
 * they are given, in the files and nowhere else. Run as child processes, for
 * the reason `test/cli/move-module.test.js` gives.
 */

const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const TREE = {
  'index.md': '---\ntitle: Home\n---\n\nHome.\n',
  '01-intro/_category_.json': '{ "label": "Intro", "position": 1 }\n',
  '01-intro/_files/image.png': 'image',
  '01-intro/01-page.md': '---\r\ntitle: Page\r\n---\r\n\r\nPage.\r\n',
  '01-intro/02-task.md':
    '---\ntitle: Task\ncanvas_type: assignment\npublished: false\n---\n\nTask.\n',
  '01-intro/03-solution.zip': 'solution',
  '01-intro/04-part/_category_.json': '{ "label": "Part", "position": 4 }\n',
  '01-intro/04-part/01-inside.md': '---\ntitle: Inside\n---\n\nInside.\n',
  '01-intro/04-part/deep/01-lost.md': '---\ntitle: Lost\n---\n',
  '02-more/_category_.json': '{ "label": "More", "position": 2 }\n',
  '02-more/01-other.md': '---\ntitle: Other\n---\n\nOther.\n',
};

const ROWS = {
  '01-intro/01-page.md': { canvas_type: 'page', canvas_id: 1 },
  '01-intro/02-task.md': { canvas_type: 'assignment', canvas_id: 2 },
};

/** A sync state that records a publish state for its rows, or for none. */
const syncState = (published) => ({
  schema_version: 4,
  canvas_base_url: 'https://canvas.example.com',
  course_id: 42,
  modules: {
    '01-intro': {
      canvas_module_id: 9,
      published,
      item_order: Object.keys(ROWS),
      items: Object.fromEntries(
        Object.entries(ROWS).map(([key, row]) => [key, { ...row, published }]),
      ),
    },
  },
  icons: {},
  files: {},
});

function project({ state = syncState(true), tree = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-publish-cli-'));
  made.push(dir);
  fs.writeFileSync(path.join(dir, 'course.config.yml'), 'title: Test\n');
  if (state) {
    fs.writeFileSync(
      path.join(dir, '.canvas-sync.json'),
      JSON.stringify(state),
    );
  }
  for (const [name, text] of Object.entries({ ...TREE, ...tree })) {
    const file = path.join(dir, 'course', name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return dir;
}

function run(dir, args, { cwd = '.' } = {}) {
  const env = { ...process.env, CW_PROJECT_ROOT: dir };
  for (const key of Object.keys(env)) {
    if (key.startsWith('CANVAS_')) delete env[key];
  }
  delete env.INIT_CWD;
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: path.join(dir, cwd),
    env,
    input: '',
    encoding: 'utf8',
    timeout: 30000,
  });
  return { status: result.status, text: result.stdout + result.stderr };
}

/** Every file under `course/`, by its path there. */
function files(dir) {
  const course = path.join(dir, 'course');
  return Object.fromEntries(
    fs
      .readdirSync(course, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .map((file) => [
        path.relative(course, file).split(path.sep).join('/'),
        fs.readFileSync(file, 'utf8'),
      ]),
  );
}

/** What a run changed: the new text of each file that is not as it was. */
function changes(dir, before) {
  const after = files(dir);
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  return Object.fromEntries(
    Object.entries(after).filter(([name, text]) => before[name] !== text),
  );
}

const props = (text) => JSON.parse(text).customProps;

describe('publish and unpublish', () => {
  it('set one line of an item, and leave the rest of the file as it was', () => {
    const dir = project();
    const before = files(dir);
    const { status, text } = run(dir, [
      'publish',
      'course/01-intro/01-page.md',
    ]);
    assert.equal(status, 0, text);
    assert.deepEqual(changes(dir, before), {
      '01-intro/01-page.md':
        '---\r\ntitle: Page\r\npublished: true\r\n---\r\n\r\nPage.\r\n',
    });
    assert.match(text, /01-intro\/01-page\.md/);
    assert.match(text, /npx coursewright sync/);
  });

  it('take an absolute path that leads into the project through a link', () => {
    // How the Course Manager gives one, in a project folder opened by a link.
    const dir = fs.realpathSync(project());
    const links = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-publish-link-'));
    const link = path.join(links, 'course-link');
    try {
      fs.symlinkSync(dir, link, 'junction');
      for (const [root, state] of [
        [dir, 'publish'],
        [link, 'unpublish'],
      ]) {
        const before = files(dir);
        const page = path.join(root, 'course', '01-intro', '01-page.md');
        const { status, text } = run(dir, [state, '--', page]);
        assert.equal(status, 0, text);
        assert.deepEqual(Object.keys(changes(dir, before)), [
          '01-intro/01-page.md',
        ]);
      }
    } finally {
      fs.rmSync(links, { recursive: true, force: true });
    }
  });

  it('take several paths, and say which had the state already', () => {
    const dir = project();
    const before = files(dir);
    const { status, text } = run(dir, [
      'unpublish',
      'course/01-intro/01-page.md',
      'course/01-intro/02-task.md',
    ]);
    assert.equal(status, 0, text);
    assert.deepEqual(Object.keys(changes(dir, before)), [
      '01-intro/01-page.md',
    ]);
    assert.match(text, /1 marked unpublished, 1 already was/);
  });

  it('name a file without a wrapper in the list of its folder', () => {
    const dir = project();
    const zip = ['course/01-intro/03-solution.zip'];
    const before = files(dir);
    assert.equal(run(dir, ['unpublish', ...zip]).status, 0);
    const { '01-intro/_category_.json': category, ...rest } = changes(
      dir,
      before,
    );
    assert.deepEqual(rest, {});
    assert.deepEqual(props(category), {
      unpublished_files: ['03-solution.zip'],
    });
    assert.equal(run(dir, ['publish', ...zip]).status, 0);
    assert.equal(props(files(dir)['01-intro/_category_.json']), undefined);
  });

  it('set the key of a module or a subsection and of nothing in it', () => {
    const dir = project();
    const before = files(dir);
    const { status, text } = run(dir, [
      'publish',
      'course/01-intro',
      'course/01-intro/04-part/',
    ]);
    assert.equal(status, 0, text);
    const changed = changes(dir, before);
    assert.deepEqual(Object.keys(changed).sort(), [
      '01-intro/04-part/_category_.json',
      '01-intro/_category_.json',
    ]);
    for (const category of Object.values(changed)) {
      assert.deepEqual(props(category), { published: true });
    }
  });

  it('take along everything in a folder with --all', () => {
    const dir = project();
    const before = files(dir);
    assert.equal(run(dir, ['unpublish', '--all', 'course/01-intro']).status, 0);
    const changed = changes(dir, before);
    assert.deepEqual(Object.keys(changed).sort(), [
      '01-intro/01-page.md',
      '01-intro/04-part/01-inside.md',
      '01-intro/04-part/_category_.json',
      '01-intro/_category_.json',
    ]);
    assert.deepEqual(props(changed['01-intro/_category_.json']), {
      published: false,
      unpublished_files: ['03-solution.zip'],
    });
  });

  it('mark the whole course with --all and no path', () => {
    const dir = project();
    const before = files(dir);
    const { status, text } = run(dir, ['publish', '--all']);
    assert.equal(status, 0, text);
    assert.deepEqual(Object.keys(changes(dir, before)).sort(), [
      '01-intro/01-page.md',
      '01-intro/02-task.md',
      '01-intro/04-part/01-inside.md',
      '01-intro/04-part/_category_.json',
      '01-intro/_category_.json',
      '02-more/01-other.md',
      '02-more/_category_.json',
    ]);
    assert.match(text, /7 marked published, 1 already was/);
    assert.match(run(dir, ['publish', '--all']).text, /8 already were/);
  });

  it('resolve a path from inside a module folder, and one under course/', () => {
    const dir = project();
    const cwd = 'course/01-intro';
    assert.equal(run(dir, ['publish', '01-page.md'], { cwd }).status, 0);
    assert.equal(run(dir, ['publish', '.'], { cwd }).status, 0);
    assert.equal(run(dir, ['publish', '02-more/01-other.md']).status, 0);
    const after = files(dir);
    assert.match(after['01-intro/01-page.md'], /published: true/);
    assert.match(after['02-more/01-other.md'], /published: true/);
    assert.equal(props(after['01-intro/_category_.json']).published, true);
  });

  it('refuse what is not an item or a module, before they write anything', () => {
    const dir = project();
    const before = files(dir);
    for (const [wrong, why] of [
      ['course/01-intro/_files/image.png', /not an item/],
      ['course/01-intro/_category_.json', /not an item/],
      ['course/01-intro/04-part/deep/01-lost.md', /no item .* one level/],
      ['course/01-intro/04-part/deep', /no item .* one level/],
      ['course/index.md', /not an item/],
      ['course', /--all/],
      ['course.config.yml', /outside course/],
      ['course/01-intro/09-gone.md', /[Nn]ot found/],
    ]) {
      const { status, text } = run(dir, [
        'publish',
        'course/01-intro/01-page.md',
        wrong,
      ]);
      assert.equal(status, 1, wrong);
      assert.match(text, why, wrong);
      assert.doesNotMatch(text, /\n\s+at /);
    }
    const { status, text } = run(dir, ['publish']);
    assert.equal(status, 1);
    assert.match(text, /--all/);
    assert.deepEqual(changes(dir, before), {});
  });

  it('do the rest when one file cannot take the key, and fail', () => {
    const dir = project({
      tree: { '01-intro/01-page.md': '---\ntitle: Page\n\nNo fence.\n' },
    });
    const { status, text } = run(dir, ['publish', '--all', 'course/01-intro']);
    assert.equal(status, 1);
    assert.match(text, /01-intro\/01-page\.md/);
    assert.match(files(dir)['01-intro/02-task.md'], /published: true/);
  });

  it('write no sync state', () => {
    const dir = project();
    const state = fs.readFileSync(path.join(dir, '.canvas-sync.json'), 'utf8');
    run(dir, ['publish', '--all']);
    assert.equal(
      fs.readFileSync(path.join(dir, '.canvas-sync.json'), 'utf8'),
      state,
    );
  });

  it('warn that Canvas has the last word where none was recorded', () => {
    const dir = project({ state: syncState(undefined) });
    const { status, text } = run(dir, [
      'publish',
      'course/01-intro/02-task.md',
    ]);
    assert.equal(status, 0, text);
    assert.match(text, /not taken from Canvas yet/);
    // A new item has nothing on Canvas to take a state from.
    assert.doesNotMatch(
      run(dir, ['publish', 'course/02-more/01-other.md']).text,
      /not taken from Canvas yet/,
    );
  });

  it('say what the key does in a course that does not use Canvas', () => {
    const dir = project({ state: null });
    const { status, text } = run(dir, ['unpublish', 'course/01-intro']);
    assert.equal(status, 0, text);
    assert.match(text, /does not use Canvas/);
    assert.match(text, /a module with everything in it/);
    assert.doesNotMatch(text, /npx coursewright sync/);
  });
});

describe('a path typed otherwise than the disk spells it', () => {
  // A Mac opens `01-INTRO` for `01-intro`, and a name typed with `é` as one
  // character for the one the Finder gave a loose accent. The scan has the
  // names of the disk, and the two forms are two names on Linux.
  const DISK = 'cafe\u0301';
  const TYPED = 'caf\u00e9';
  const tree = {
    [`03-${DISK}/_category_.json`]: '{ "label": "Coffee", "position": 3 }\n',
    [`03-${DISK}/01-${DISK}.md`]: '---\ntitle: Coffee\n---\n\nCoffee.\n',
  };
  const opens = (dir, name) => fs.existsSync(path.join(dir, 'course', name));

  it('marks the item in the other Unicode form', (t) => {
    const dir = project({ tree });
    if (!opens(dir, `03-${TYPED}`)) return t.skip('two names here');
    const before = files(dir);
    const { status, text } = run(dir, [
      'unpublish',
      `course/03-${TYPED}/01-${TYPED}.md`,
    ]);
    assert.equal(status, 0, text);
    assert.deepEqual(changes(dir, before), {
      [`03-${DISK}/01-${DISK}.md`]:
        '---\ntitle: Coffee\npublished: false\n---\n\nCoffee.\n',
    });
  });

  it('marks the module in the other Unicode form', (t) => {
    const dir = project({ tree });
    if (!opens(dir, `03-${TYPED}`)) return t.skip('two names here');
    const before = files(dir);
    const { status, text } = run(dir, ['unpublish', `course/03-${TYPED}`]);
    assert.equal(status, 0, text);
    assert.deepEqual(
      Object.keys(changes(dir, before)),
      [`03-${DISK}/_category_.json`],
      text,
    );
  });

  it('marks the item in other capitals', (t) => {
    const dir = project();
    if (!opens(dir, '01-INTRO')) return t.skip('two names here');
    const before = files(dir);
    const { status, text } = run(dir, [
      'publish',
      'course/01-INTRO/01-Page.md',
    ]);
    assert.equal(status, 0, text);
    assert.deepEqual(Object.keys(changes(dir, before)), [
      '01-intro/01-page.md',
    ]);
  });
});

describe('two file items for one file', () => {
  const wrapper = (title, published, ref = '_files/a.docx') =>
    `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\n` +
    `published: ${published}\n---\n`;
  const ONE = '01-intro/05-one.md';
  const TWO = '02-more/02-two.md';
  const pair = (one, two, options = {}) =>
    project({
      ...options,
      tree: {
        '01-intro/_files/a.docx': 'a',
        [ONE]: wrapper('One', one),
        [TWO]: wrapper('Two', two, '../01-intro/_files/a.docx'),
      },
    });
  const says = (dir, item) => /^published: (.*)$/m.exec(files(dir)[item])[1];

  it('says that a published one leaves the file closed for the other', () => {
    const dir = pair(false, false);
    for (const count of ['1 marked published', '1 already was']) {
      const { status, text } = run(dir, ['publish', ONE]);
      assert.equal(status, 0);
      assert.ok(text.includes(count), text);
      assert.match(
        text,
        /01-intro\/_files\/a\.docx stays closed to students until 02-more\/02-two\.md is published too/,
      );
    }
    assert.equal(says(dir, ONE), 'true');
    assert.equal(says(dir, TWO), 'false', 'the other one is as it was');

    const { text } = run(dir, ['publish', TWO]);
    assert.doesNotMatch(text, /stays closed/);
  });

  it('says nothing when both are published at once', () => {
    const { text } = run(pair(false, false), ['publish', ONE, TWO]);
    assert.match(text, /2 marked published/);
    assert.doesNotMatch(text, /closed/);
  });

  it('says that an unpublished one closes the file for the other', () => {
    const dir = pair(true, true);
    const { status, text } = run(dir, ['unpublish', ONE]);
    assert.equal(status, 0);
    assert.match(
      text,
      /closes 01-intro\/_files\/a\.docx for 02-more\/02-two\.md as well/,
    );
    assert.equal(says(dir, TWO), 'true', 'the other one is as it was');
    assert.doesNotMatch(run(dir, ['unpublish', TWO]).text, /closes/);
  });

  it('counts a file without a wrapper as an item on itself', () => {
    const dir = project({
      tree: {
        [ONE]: wrapper('One', false, '03-solution.zip'),
      },
    });
    const { text } = run(dir, ['publish', '01-intro/03-solution.zip']);
    assert.match(text, /03-solution\.zip stays closed to students until/);
  });

  it('says nothing in a course without Canvas, which has no locks', () => {
    const dir = pair(false, false, { state: null });
    assert.doesNotMatch(run(dir, ['publish', ONE]).text, /stays closed/);
  });
});
