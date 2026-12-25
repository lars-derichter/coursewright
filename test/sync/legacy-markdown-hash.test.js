const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  PAGE,
  TASK,
  resave,
  syncedCourse,
} = require('../helpers/resaved-course');

/**
 * `lib/sync/legacy-markdown-hash.js`, which has the first run after an update
 * read every page whose row has no `canvas_markdown_hash`. Upgrade code: this
 * file goes with the module, from 2.2.0 on, and nothing else may depend on it.
 */

const ROOT = path.resolve(__dirname, '../..');
const PAGE_READS = /\/pages\/basics$/;

/** Every JavaScript file of the engine. */
function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(file);
    return entry.name.endsWith('.js') ? [file] : [];
  });
}

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

describe('a course synced by a release that recorded no markdown hash', () => {
  it('reads each page once in its first run and writes nothing to either side', async (t) => {
    const course = syncedCourse(t, { markdownHash: false });
    const had = {
      page: course.row(PAGE),
      task: course.row(TASK),
      files: [course.read(PAGE), course.read(TASK)],
    };

    const printed = await course.run('sync');

    assert.equal(course.canvas.count('GET', PAGE_READS), 1);
    assert.deepEqual(course.canvas.writes(), []);
    assert.deepEqual([course.read(PAGE), course.read(TASK)], had.files);
    assert.match(printed, /nothing to do|in step|in sync/i);

    // The rows gain the one field and keep every other, but for the publish
    // state, which is recorded where Canvas gives one.
    for (const [itemPath, before] of [
      [PAGE, had.page],
      [TASK, had.task],
    ]) {
      const {
        canvas_markdown_hash: added,
        published: _published,
        ...rest
      } = course.row(itemPath);
      assert.match(added, /^[0-9a-f]{64}$/);
      assert.deepEqual(rest, before);
    }

    await course.run('sync');
    assert.equal(course.canvas.count('GET', PAGE_READS), 0);
  });

  it('knows a save in the editor for what it is from the second run on', async (t) => {
    const course = syncedCourse(t, { markdownHash: false });
    await course.run('push');
    course.append(PAGE, '\nAdded here.\n');
    resave(course.canvas);
    const printed = await course.run('sync', { conflict: 'canvas' });
    assert.doesNotMatch(printed, /[Cc]onflict/);
    assert.match(course.canvas.page('basics').body, /Added here/);
  });

  it('leaves a page it cannot read as it was, and tries again', async (t) => {
    const course = syncedCourse(t, { markdownHash: false });
    course.canvas.failPage('basics');
    await course.run('sync');
    assert.equal(process.exitCode, 0);
    assert.equal('canvas_markdown_hash' in course.row(PAGE), false);

    course.canvas.failPage(null);
    await course.run('sync');
    assert.ok(course.row(PAGE).canvas_markdown_hash);
  });

  // None of these records what it read, or not for every page, so reading
  // would cost the same requests again at the next one.
  for (const [name, options] of [
    ['status', {}],
    ['sync', { dryRun: true }],
    ['push', { module: '01-intro' }],
  ]) {
    it(`reads no page for ${name} ${JSON.stringify(options)}`, async (t) => {
      const course = syncedCourse(t, { markdownHash: false });
      await course.run(name, options);
      assert.equal(course.canvas.count('GET', PAGE_READS), 0);
    });
  }

  it('is registered by one line in lib/sync/gather.js and required nowhere else', () => {
    const mentions = ['cli', 'lib', 'src', 'scripts', 'vscode']
      .flatMap((dir) => sources(path.join(ROOT, dir)))
      .filter((file) => !file.includes(`${path.sep}node_modules${path.sep}`))
      .flatMap((file) =>
        fs
          .readFileSync(file, 'utf8')
          .split('\n')
          .filter((line) => line.includes('legacy-markdown-hash'))
          .filter((line) => !/^\s*(\*|\/\/)/.test(line))
          .map(
            (line) =>
              `${path.relative(ROOT, file).split(path.sep).join('/')}: ${line.trim()}`,
          ),
      );
    assert.deepEqual(mentions, [
      "lib/sync/gather.js: REREAD_HOOKS.push(require('./legacy-markdown-hash'));",
    ]);
  });
});
