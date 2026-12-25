const { describe, it, mock, after, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';

const canvasModules = require('../../../lib/canvas/modules');
const {
  COURSE_ID,
  POLICIES,
  createWorld,
  destroyWorld,
  linkFile,
  runCommand,
  snapshotCanvas,
} = require('../../helpers/sync-fuzz');
const { filesCourse } = require('../../helpers/files-course');
const log = require('../../../cli/logger');

process.env.CANVAS_COURSE_ID = String(COURSE_ID);

const COMMANDS = {
  sync: require('../../../cli/canvas/sync'),
  push: require('../../../cli/canvas/push'),
  pull: require('../../../cli/canvas/pull'),
  status: require('../../../cli/canvas/status'),
};
const CLI = path.join(__dirname, '..', '..', '..', 'cli', 'index.js');
const CLEAN = {
  available: true,
  paths: new Set(),
  files: new Set(),
  reason: null,
};

/**
 * What `sync`, `push`, `pull` and `status` do alike because one runner
 * (`cli/canvas/run.js`) carries all four out: each case here is one situation
 * put to every command it can happen to. What is one command's own is in that
 * command's test.
 */

const TREE = {
  '01-a/01-x.md': linkFile('X', 'x'),
  '02-b/01-y.md': linkFile('Y', 'y'),
};

/** A course synced once, its state on disk the way a command reads it. */
async function syncedCourse(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-run-'));
  const world = createWorld(root, 'course', TREE);
  t.after(() => {
    destroyWorld(world);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const first = await runCommand(world, POLICIES.sync());
  assert.deepEqual(first.outcome.errors, []);
  world.syncFile = path.join(world.dir, '.canvas-sync.json');
  fs.writeFileSync(world.syncFile, JSON.stringify(world.state));
  return world;
}

/** Run a command over a world, and hand back all it printed. */
async function run(name, world, options = {}) {
  const levels = ['log', 'warn', 'error'].map((level) => console[level]);
  for (const sink of levels) sink.mock.resetCalls();
  process.exitCode = 0;
  await COMMANDS[name]({
    courseDir: world.courseDir,
    syncFile: world.syncFile,
    gitDirty: CLEAN,
    interactive: false,
    ...options,
  });
  return levels
    .flatMap((sink) => sink.mock.calls.map((c) => c.arguments.join(' ')))
    .join('\n');
}

const emptyCourseDir = (world) => {
  for (const folder of ['01-a', '02-b']) {
    fs.rmSync(path.join(world.courseDir, folder), { recursive: true });
  }
};

async function emptyCanvas() {
  for (const mod of await snapshotCanvas()) {
    await canvasModules.deleteModule(COURSE_ID, mod.id);
  }
}

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

describe('a side that is empty', () => {
  // The flags are what makes an empty side dangerous, and `yes` is what would
  // let `sync` act on them without a question.
  for (const [name, options] of [
    ['sync', { pruneCanvas: true, yes: true }],
    ['sync', { prune: true, dryRun: true }],
    ['sync', {}],
    ['push', { pruneCanvas: true }],
    ['status', {}],
  ]) {
    it(`stops ${name} ${JSON.stringify(options)} when course/ holds no module`, async (t) => {
      const world = await syncedCourse(t);
      emptyCourseDir(world);
      const said = await run(name, world, options);

      assert.match(said, /No modules found in course\/ directory\./);
      assert.doesNotMatch(said, /Orphaned|to remove from Canvas/);
      assert.equal(process.exitCode, 1);
      assert.deepEqual(
        (await snapshotCanvas()).map((mod) => mod.name),
        ['A', 'B'],
      );
    });
  }

  for (const [name, options] of [
    ['sync', { pruneLocal: true, yes: true }],
    ['sync', {}],
    ['pull', { pruneLocal: true }],
    ['status', {}],
  ]) {
    it(`stops ${name} ${JSON.stringify(options)} when Canvas holds no module`, async (t) => {
      const world = await syncedCourse(t);
      await emptyCanvas();
      const said = await run(name, world, options);

      assert.match(said, /No modules found in Canvas course\./);
      assert.doesNotMatch(said, /Orphaned|to delete here/);
      assert.equal(process.exitCode, 1);
      assert.deepEqual(fs.readdirSync(world.courseDir), ['01-a', '02-b']);
    });
  }

  it('does not stop the first sync of a course, from either side', async (t) => {
    const world = await syncedCourse(t);
    const untracked = { ...world.state, modules: {} };
    fs.writeFileSync(world.syncFile, JSON.stringify(untracked));
    emptyCourseDir(world);
    assert.match(await run('status', world), /Locally: .*2 items created/);
    await run('sync', world);
    assert.equal(fs.readdirSync(world.courseDir).length, 2);

    fs.writeFileSync(world.syncFile, JSON.stringify(untracked));
    await emptyCanvas();
    assert.match(await run('status', world), /Canvas: .*2 items created/);
    await run('sync', world);
    assert.equal((await snapshotCanvas()).length, 2);
  });

  it('lets sync drop what both sides deleted', async (t) => {
    const world = await syncedCourse(t);
    emptyCourseDir(world);
    await emptyCanvas();
    await run('sync', world);
    assert.deepEqual(
      JSON.parse(fs.readFileSync(world.syncFile, 'utf8')).modules,
      {},
    );
  });
});

describe('a prune in a run without a terminal', () => {
  for (const [name, options, gone] of [
    ['sync', { pruneCanvas: true }, 'local'],
    ['push', { pruneCanvas: true }, 'local'],
    ['sync', { pruneLocal: true }, 'canvas'],
    ['pull', { pruneLocal: true }, 'canvas'],
  ]) {
    it(`deletes nothing under ${name} ${JSON.stringify(options)}, and says why`, async (t) => {
      const world = await syncedCourse(t);
      if (gone === 'local') {
        fs.rmSync(path.join(world.courseDir, '02-b'), { recursive: true });
      } else {
        const b = (await snapshotCanvas()).find((mod) => mod.name === 'B');
        await canvasModules.deleteModule(COURSE_ID, b.id);
      }
      const said = await run(name, world, options);

      assert.match(
        said,
        new RegExp(
          `\\[${name}\\] 1 thing would be deleted, and this run cannot ask\\. ` +
            'Nothing was pruned; run it in a terminal',
        ),
      );
      assert.match(said, /the prune needs a yes, and this run could not ask/);
      assert.equal(process.exitCode, 1);
      const still =
        gone === 'local'
          ? (await snapshotCanvas()).length
          : fs.readdirSync(world.courseDir).length;
      assert.equal(still, 2);
    });
  }
});

describe('a run under --quiet that fails on what its report holds', () => {
  const quietly = async (run) => {
    log.configure({ quiet: true });
    try {
      return await run();
    } finally {
      log.configure({ quiet: false });
    }
  };

  it('still names what it skipped, and nothing else of the report', async (t) => {
    const course = filesCourse(t, {
      '01-intro/01-page.md': '---\ntitle: Page\n---\n\nPress Ctrl.\n',
      '01-intro/02-other.md': '---\ntitle: Other\n---\n\nText.\n',
    });
    await course.run('push');
    course.canvas.editPage('page', {
      body: '<p>Press <cite>Ctrl</cite>.</p>',
    });
    course.canvas.editPage('other', { body: '<p>Text, and more.</p>' });

    const said = await quietly(() => course.run('pull'));

    assert.equal(process.exitCode, 1);
    assert.match(
      said,
      /^Skipped\n {2}- 01-intro\/01-page\.md \(would-lose-html\): [^\n]+$/,
    );
    assert.match(course.read('01-intro/02-other.md'), /and more/);
  });

  it('says why a sync refused two modules of one name', async (t) => {
    const world = await syncedCourse(t);
    const state = JSON.parse(fs.readFileSync(world.syncFile, 'utf8'));
    state.modules = {};
    fs.writeFileSync(world.syncFile, JSON.stringify(state));

    const said = await quietly(() => run('sync', world));

    assert.equal(process.exitCode, 1);
    assert.match(said, /Refused\n {2}The sync state links nothing in 01-a/);
    assert.doesNotMatch(said, /Orphaned|Applied/);
  });

  it('prints nothing more for a run that did what it was asked', async (t) => {
    const world = await syncedCourse(t);
    fs.writeFileSync(
      path.join(world.courseDir, '01-a/02-new.md'),
      linkFile('New', 'new'),
    );
    assert.equal(await quietly(() => run('push', world)), '');
    assert.equal(process.exitCode, 0);
  });
});

describe('a prune that was answered or that asks for nothing', () => {
  it('is a run that did what it was asked', async (t) => {
    const world = await syncedCourse(t);
    await run('push', world, { pruneCanvas: true });
    assert.equal(process.exitCode, 0, 'nothing to delete, so no question');
    fs.rmSync(path.join(world.courseDir, '02-b'), { recursive: true });
    await run('push', world, { pruneCanvas: true, dryRun: true });
    assert.equal(process.exitCode, 0, 'a dry run asks nothing');
    await run('sync', world, { pruneCanvas: true, yes: true });
    assert.equal(process.exitCode, 0);
    assert.equal((await snapshotCanvas()).length, 1);
  });
});

describe('a list Canvas will not give', () => {
  const TREE_OF_PAGES = {
    '01-intro/01-page.md': '---\ntitle: Page\n---\n\nText.\n',
  };

  for (const name of Object.keys(COMMANDS)) {
    it(`fails ${name}, although every page could be read on its own`, async (t) => {
      const course = filesCourse(t, TREE_OF_PAGES);
      await course.run('push');
      assert.equal(process.exitCode, 0);
      course.canvas.failList('pages');
      const said = await course.run(name);
      assert.match(
        said,
        /Error: Canvas would not list the pages of the course/,
      );
      assert.equal(process.exitCode, 1);
    });
  }

  it('fails a run that could not check an assignment for grades', async (t) => {
    const course = filesCourse(t, {
      '01-intro/01-task.md':
        '---\ntitle: Task\ncanvas_type: assignment\npoints_possible: 5\n---\n\nDo it.\n',
    });
    await course.run('push');
    assert.equal(process.exitCode, 0);
    course.write(
      '01-intro/01-task.md',
      '---\ntitle: Task\ncanvas_type: assignment\npoints_possible: 9\n---\n\nDo it.\n',
    );
    // The gather reads the list, and the check before the write asks again.
    course.canvas.failList('assignments', { after: 1 });
    const said = await course.run('push');
    assert.match(
      said,
      /could not check the assignments for student submissions/,
    );
    assert.equal(process.exitCode, 1);
  });
});

describe('a write that failed beside one that landed', () => {
  const DIAGRAM = '01-intro/_files/d.png';

  it('fails the run that could not delete a file nothing embeds', async (t) => {
    const course = filesCourse(t, {
      '01-intro/01-page.md': '---\ntitle: Page\n---\n\n![d](_files/d.png)\n',
      [DIAGRAM]: 'd',
    });
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[DIAGRAM];
    course.write('01-intro/01-page.md', '---\ntitle: Page\n---\n\nText.\n');
    course.canvas.failFile('GET', id);
    // The push of the page alone does not touch the file.
    await course.run('push');
    assert.equal(process.exitCode, 0);

    const said = await course.run('sync', { pruneCanvas: true });
    assert.match(
      said,
      /Skipped\n {2}- 01-intro\/_files\/d\.png \(file-unreadable\)/,
    );
    assert.equal(process.exitCode, 1);
    assert.ok(course.state().files[DIAGRAM], 'the next run asks again');
  });

  it('fails the run that left the old file of a renamed one behind', async (t) => {
    const wrapper = (ref) =>
      `---\ntitle: Guide\ncanvas_type: file\nfile_ref: _files/${ref}\n---\n`;
    const course = filesCourse(t, {
      '01-intro/01-guide.md': wrapper('a.pdf'),
      '01-intro/_files/a.pdf': 'a',
    });
    await course.run('push');
    const row = () =>
      course.state().modules['01-intro'].items['01-intro/01-guide.md'];
    const { canvas_id: old } = row();
    course.write('01-intro/_files/b.pdf', 'b');
    course.write('01-intro/01-guide.md', wrapper('b.pdf'));
    course.canvas.failFile('DELETE', old);
    const said = await course.run('push');
    assert.notEqual(row().canvas_id, old, 'the item itself went through');
    assert.match(said, /01-intro\/01-guide\.md \(file-not-deleted\)/);
    assert.equal(process.exitCode, 1);
  });
});

describe('a theme that does not resolve', () => {
  let project;
  before(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-run-theme-'));
    fs.mkdirSync(path.join(project, 'course', '01-a'), { recursive: true });
    fs.writeFileSync(
      path.join(project, 'course', '01-a', '01-x.md'),
      '---\ntitle: X\ncanvas_type: page\n---\n\nText.\n',
    );
  });
  after(() => fs.rmSync(project, { recursive: true, force: true }));

  // Nothing listens on port 9, so a run that got as far as Canvas would fail
  // on the connection instead.
  const spawn = (name) =>
    spawnSync(process.execPath, [CLI, name], {
      cwd: project,
      env: {
        ...process.env,
        CW_PROJECT_ROOT: project,
        CANVAS_API_URL: 'http://127.0.0.1:9',
        CANVAS_COURSE_ID: '4242',
      },
      encoding: 'utf8',
      timeout: 60000,
    });

  for (const name of Object.keys(COMMANDS)) {
    it(`is refused by ${name} in its own words, before Canvas is read`, () => {
      fs.writeFileSync(
        path.join(project, 'course.config.yml'),
        'theme: no-such-theme\n',
      );
      const result = spawn(name);
      assert.equal(result.status, 1, result.stdout);
      assert.match(
        result.stderr,
        /^"no-such-theme" in course\.config\.yml is not a built-in theme\./,
      );
      assert.doesNotMatch(result.stdout, /Reading Canvas course/);
      assert.doesNotMatch(result.stderr, /\n\s+at /);
    });
  }

  it('is refused without a stack trace when it lacks a token', () => {
    fs.writeFileSync(
      path.join(project, 'course.config.yml'),
      'theme: ./thin.css\n',
    );
    fs.writeFileSync(path.join(project, 'thin.css'), ':root {}\n');
    const result = spawn('sync');
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /^Theme thin\.css is missing --cw-alert-/);
    assert.doesNotMatch(result.stderr, /\n\s+at /);
  });
});
