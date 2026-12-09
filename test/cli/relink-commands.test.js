const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { seedPrettierConfig } = require('../helpers/prettier-config');

const CLI = path.resolve(__dirname, '../../cli/index.js');

/**
 * Every command that renames or moves an item ends in `applyRenames`, which
 * follows the renames through the links in the course. These tests run the
 * commands themselves, as child processes in a throwaway project, for the
 * reason `test/cli/move-module.test.js` gives: `COURSE_DIR` is resolved from
 * `process.cwd()` at require time, so calling a command in this process would
 * rename the repository's own course. What is pinned is the text of every
 * linking file afterwards, the course home page and the TOC files included.
 */

const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const page = (title, body) => `---\ntitle: ${title}\n---\n\n${body}\n`;

/**
 * Two modules whose pages link across and within them, a home page that links
 * into both, and a TOC file of each kind. No sync state: a course that has
 * never been pushed is the case the relinker must not depend on.
 */
function project(extra = {}, omit = []) {
  const dir = seedPrettierConfig(
    fs.mkdtempSync(path.join(os.tmpdir(), 'relink-commands-')),
  );
  made.push(dir);
  const files = {
    'package.json': '{ "name": "fixture", "private": true }\n',
    'course/index.md': page(
      'Home',
      'Read [setup](01-intro/02-setup.md), then [start](02-basics/01-start.md).',
    ),
    'course/01-intro/01-welcome.md': page(
      'Welcome',
      'Go to [setup](02-setup.md) and [start](../02-basics/01-start.md).',
    ),
    'course/01-intro/02-setup.md': page(
      'Setup',
      'Back to [welcome](01-welcome.md), on to [start](../02-basics/01-start.md).',
    ),
    'course/02-basics/01-start.md': page(
      'Start',
      'Did you do the [setup](../01-intro/02-setup.md)?',
    ),
    'course/02-basics/02-more.md': page('More', 'See [start](01-start.md).'),
    'exports/toc.md':
      '# Course\n\n- 01-intro/02-setup.md  # Setup\n- 02-basics/01-start.md  # Start\n',
    'sources/study-packs/test-1.toc.md': '- 01-intro/02-setup.md  # Setup\n',
    ...extra,
  };
  for (const rel of omit) delete files[rel];
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
  }
  return dir;
}

function run(dir, args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    env: { ...process.env, CW_PROJECT_ROOT: dir },
    input: '',
    encoding: 'utf8',
    timeout: 30000,
  });
}

const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');

/** The body of a page, the part after its frontmatter, trimmed. */
const body = (dir, rel) =>
  read(dir, rel)
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .trim();

/** A fabricated v4 state that claims no course, so no `.env` is needed. */
function writeState(dir, modules) {
  const state = {
    schema_version: 4,
    canvas_base_url: '',
    course_id: 0,
    last_sync: null,
    modules: {},
    icons: {},
    files: {},
  };
  for (const [folder, items] of Object.entries(modules)) {
    state.modules[folder] = {
      canvas_module_id: 100,
      item_order: Object.keys(items),
      items,
    };
  }
  fs.writeFileSync(
    path.join(dir, '.canvas-sync.json'),
    JSON.stringify(state, null, 2) + '\n',
    'utf8',
  );
}

describe('commands that rename update the links', () => {
  it('rename-item: every link at the item, the home page and TOCs included', () => {
    const dir = project();
    const before = read(dir, 'course/02-basics/02-more.md');

    const result = run(dir, [
      'rename-item',
      '--path',
      path.join('course', '01-intro', '02-setup.md'),
      '--name',
      'Install',
    ]);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      body(dir, 'course/index.md'),
      'Read [setup](01-intro/02-install.md), then [start](02-basics/01-start.md).',
    );
    assert.equal(
      body(dir, 'course/01-intro/01-welcome.md'),
      'Go to [setup](02-install.md) and [start](../02-basics/01-start.md).',
    );
    assert.equal(
      body(dir, 'course/02-basics/01-start.md'),
      'Did you do the [setup](../01-intro/02-install.md)?',
    );
    // The renamed file stayed in its folder, so its own links still hold.
    assert.equal(
      body(dir, 'course/01-intro/02-install.md'),
      'Back to [welcome](01-welcome.md), on to [start](../02-basics/01-start.md).',
    );
    assert.equal(
      read(dir, 'exports/toc.md'),
      '# Course\n\n- 01-intro/02-install.md  # Setup\n- 02-basics/01-start.md  # Start\n',
    );
    assert.equal(
      read(dir, 'sources/study-packs/test-1.toc.md'),
      '- 01-intro/02-install.md  # Setup\n',
    );
    // A file with nothing to change is left byte for byte.
    assert.equal(read(dir, 'course/02-basics/02-more.md'), before);
    // The output lists every file it rewrote.
    for (const file of [
      'course/index.md',
      'course/01-intro/01-welcome.md',
      'course/02-basics/01-start.md',
      'exports/toc.md',
      'sources/study-packs/test-1.toc.md',
    ]) {
      assert.match(result.stdout, new RegExp(`\\[relink\\] ${file}: 1 link`));
    }
  });

  it('relinks a course that has no sync state, and writes none', () => {
    const dir = project();

    const result = run(dir, [
      'rename-item',
      '--path',
      path.join('course', '02-basics', '01-start.md'),
      '--name',
      'Begin',
    ]);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.existsSync(path.join(dir, '.canvas-sync.json')), false);
    assert.match(body(dir, 'course/index.md'), /\(02-basics\/01-begin\.md\)/);
    assert.equal(
      body(dir, 'course/02-basics/02-more.md'),
      'See [start](01-begin.md).',
    );
  });

  it('carries the rename into the sync state and the links in one run', () => {
    const dir = project();
    writeState(dir, {
      '01-intro': {
        '01-intro/01-welcome.md': { canvas_type: 'page', canvas_id: 1 },
        '01-intro/02-setup.md': { canvas_type: 'page', canvas_id: 2 },
      },
    });

    const result = run(dir, [
      'rename-item',
      '--path',
      path.join('course', '01-intro', '02-setup.md'),
      '--name',
      'Install',
    ]);

    assert.equal(result.status, 0, result.stderr);
    const items = JSON.parse(read(dir, '.canvas-sync.json')).modules['01-intro']
      .items;
    assert.equal(items['01-intro/02-install.md'].canvas_id, 2);
    assert.equal(items['01-intro/02-setup.md'], undefined);
    assert.match(body(dir, 'course/index.md'), /\(01-intro\/02-install\.md\)/);
  });

  it('rename-module: links into the module, its own internal links untouched', () => {
    const dir = project();
    const more = read(dir, 'course/02-basics/02-more.md');

    const result = run(dir, [
      'rename-module',
      '--module',
      '02-basics',
      '--name',
      'Fundamentals',
    ]);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      body(dir, 'course/index.md'),
      'Read [setup](01-intro/02-setup.md), then [start](02-fundamentals/01-start.md).',
    );
    assert.equal(
      body(dir, 'course/01-intro/01-welcome.md'),
      'Go to [setup](02-setup.md) and [start](../02-fundamentals/01-start.md).',
    );
    assert.equal(
      body(dir, 'course/01-intro/02-setup.md'),
      'Back to [welcome](01-welcome.md), on to [start](../02-fundamentals/01-start.md).',
    );
    // A link between two pages of the renamed module reads the same, so the
    // file is not touched.
    assert.equal(read(dir, 'course/02-fundamentals/02-more.md'), more);
    assert.equal(
      read(dir, 'exports/toc.md'),
      '# Course\n\n- 01-intro/02-setup.md  # Setup\n- 02-fundamentals/01-start.md  # Start\n',
    );
  });

  it('move-module: both renumbered modules, in and out', () => {
    const dir = project();

    const result = run(dir, [
      'move-module',
      '--module',
      '02-basics',
      '--position',
      '1',
    ]);

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'course')).sort(), [
      '01-basics',
      '02-intro',
      'index.md',
    ]);
    assert.equal(
      body(dir, 'course/index.md'),
      'Read [setup](02-intro/02-setup.md), then [start](01-basics/01-start.md).',
    );
    assert.equal(
      body(dir, 'course/02-intro/01-welcome.md'),
      'Go to [setup](02-setup.md) and [start](../01-basics/01-start.md).',
    );
    assert.equal(
      body(dir, 'course/01-basics/01-start.md'),
      'Did you do the [setup](../02-intro/02-setup.md)?',
    );
    assert.equal(
      read(dir, 'exports/toc.md'),
      '# Course\n\n- 02-intro/02-setup.md  # Setup\n- 01-basics/01-start.md  # Start\n',
    );
    assert.equal(
      read(dir, 'sources/study-packs/test-1.toc.md'),
      '- 02-intro/02-setup.md  # Setup\n',
    );
  });

  it('movetomodule-item: the moved page’s own links and the renumbered siblings', () => {
    const dir = project();

    const result = run(dir, [
      'movetomodule-item',
      '--path',
      path.join('course', '01-intro', '02-setup.md'),
      '--to-module',
      '02-basics',
      '--position',
      '1',
    ]);

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'course', '02-basics')), [
      '01-setup.md',
      '02-start.md',
      '03-more.md',
    ]);
    // The moved page: its outgoing links respelt from its new folder, the one
    // at a sibling the move renumbered followed as well.
    assert.equal(
      body(dir, 'course/02-basics/01-setup.md'),
      'Back to [welcome](../01-intro/01-welcome.md), on to [start](02-start.md).',
    );
    assert.equal(
      body(dir, 'course/index.md'),
      'Read [setup](02-basics/01-setup.md), then [start](02-basics/02-start.md).',
    );
    assert.equal(
      body(dir, 'course/01-intro/01-welcome.md'),
      'Go to [setup](../02-basics/01-setup.md) and [start](../02-basics/02-start.md).',
    );
    assert.equal(
      body(dir, 'course/02-basics/02-start.md'),
      'Did you do the [setup](01-setup.md)?',
    );
    assert.equal(
      body(dir, 'course/02-basics/03-more.md'),
      'See [start](02-start.md).',
    );
    assert.equal(
      read(dir, 'exports/toc.md'),
      '# Course\n\n- 02-basics/01-setup.md  # Setup\n- 02-basics/02-start.md  # Start\n',
    );
  });
  it('split-item: the new second half’s links follow the renumber it caused', () => {
    // The second half is written from memory after the renumber, so its link
    // to 02-setup.md is only right if the relink runs once it is on disk.
    const dir = project({
      'course/01-intro/01-welcome.md': page(
        'Welcome',
        'First part.\n\nGo to [setup](02-setup.md).',
      ),
    });

    const result = run(dir, [
      'split-item',
      '--file',
      path.join('course', '01-intro', '01-welcome.md'),
      '--line',
      '5',
      '--title',
      'Next',
    ]);

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'course', '01-intro')), [
      '01-welcome.md',
      '02-next.md',
      '03-setup.md',
    ]);
    assert.equal(
      body(dir, 'course/01-intro/02-next.md'),
      'Go to [setup](03-setup.md).',
    );
    assert.match(body(dir, 'course/index.md'), /\(01-intro\/03-setup\.md\)/);
  });
});

describe('commands that remove warn about the links left behind', () => {
  it('delete-item lists every linking file and rewrites none of them', () => {
    const dir = project();
    const welcome = read(dir, 'course/01-intro/01-welcome.md');

    const result = run(dir, [
      'delete-item',
      '--path',
      path.join('course', '01-intro', '02-setup.md'),
      '--yes',
    ]);

    assert.equal(result.status, 0, result.stderr);
    for (const file of [
      'course/index.md',
      'course/01-intro/01-welcome.md',
      'course/02-basics/01-start.md',
      'exports/toc.md',
      'sources/study-packs/test-1.toc.md',
    ]) {
      assert.match(
        result.stderr,
        new RegExp(
          `\\[delete-item\\] ${file}: 1 link to 01-intro/02-setup\\.md, which was deleted`,
        ),
      );
    }
    assert.doesNotMatch(result.stderr, /02-more\.md/);
    assert.equal(read(dir, 'course/01-intro/01-welcome.md'), welcome);
    assert.match(read(dir, 'exports/toc.md'), /- 01-intro\/02-setup\.md/);
  });

  it('delete-item tells a link at the deleted file from one at the sibling renumbered onto its name', () => {
    // 03-alerts.md slides onto 02-alerts.md. Afterwards both links read
    // `02-alerts.md`; only the one written to the deleted file is reported.
    const dir = project(
      {
        'course/01-intro/02-alerts.md': page('Old alerts', 'Old.'),
        'course/01-intro/03-alerts.md': page('New alerts', 'New.'),
        'course/01-intro/04-links.md': page(
          'Links',
          'See [old](02-alerts.md) and [new](03-alerts.md).',
        ),
      },
      ['course/01-intro/02-setup.md'],
    );

    const result = run(dir, [
      'delete-item',
      '--path',
      path.join('course', '01-intro', '02-alerts.md'),
      '--yes',
    ]);

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'course', '01-intro')), [
      '01-welcome.md',
      '02-alerts.md',
      '03-links.md',
    ]);
    assert.match(
      result.stderr,
      /\[delete-item\] course\/01-intro\/03-links\.md: 1 link to 01-intro\/02-alerts\.md, which was deleted/,
    );
    assert.equal(
      body(dir, 'course/01-intro/03-links.md'),
      'See [old](02-alerts.md) and [new](02-alerts.md).',
    );
  });

  it('delete-module warns about links into the folder and relinks the renumbered one', () => {
    const dir = project();

    const result = run(dir, ['delete-module', '--module', '01-intro', '--yes']);

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stderr,
      /\[delete-module\] course\/index\.md: 1 link to 01-intro, which was deleted/,
    );
    // Reported under the name the renumber gave it.
    assert.match(
      result.stderr,
      /\[delete-module\] course\/01-basics\/01-start\.md: 1 link to 01-intro, which was deleted/,
    );
    assert.match(result.stderr, /\[delete-module\] exports\/toc\.md: 1 link/);
    assert.equal(
      body(dir, 'course/index.md'),
      'Read [setup](01-intro/02-setup.md), then [start](01-basics/01-start.md).',
    );
  });

  it('merge-items names the file the content now lives in', () => {
    const dir = project();

    const result = run(dir, [
      'merge-items',
      '--source',
      path.join('course', '01-intro', '02-setup.md'),
      '--target',
      path.join('course', '01-intro', '01-welcome.md'),
      '--yes',
    ]);

    assert.equal(result.status, 0, result.stderr);
    for (const file of [
      'course/index.md',
      'course/01-intro/01-welcome.md',
      'course/02-basics/01-start.md',
      'exports/toc.md',
    ]) {
      assert.match(
        result.stderr,
        new RegExp(
          `\\[merge-items\\] ${file}: 1 link to 01-intro/02-setup\\.md, ` +
            'whose content now lives in 01-intro/01-welcome\\.md',
        ),
      );
    }
    assert.match(body(dir, 'course/index.md'), /\(01-intro\/02-setup\.md\)/);
  });
});
