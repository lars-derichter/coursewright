const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const path = require('path');

const legacy = require('../../lib/sync/legacy-published-hash');
const { ITEMS, publishCourse } = require('../helpers/publish-course');

/**
 * `lib/sync/legacy-published-hash.js`, which knows the hashes of a release that
 * counted the publish state as content. Upgrade code: this file goes with the
 * module, from 2.2.0 on, and nothing else may depend on it.
 */

const ROOT = path.resolve(__dirname, '../..');

/** Every JavaScript file of the engine. */
function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.name === 'node_modules') return [];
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

describe('the hashes of a release that counted the publish state', () => {
  // Taken with the fingerprint of 2.0.0-beta.1 itself.
  it('are the ones that release recorded', () => {
    const task = {
      item: { title: 'Task', indent: 0 },
      content: {
        name: 'Task',
        description: '<p>Do it.</p>',
        points_possible: 10,
        submission_types: ['none'],
        published: false,
      },
    };
    const talk = {
      item: { title: 'Talk', indent: 0 },
      content: {
        title: 'Talk',
        message: '<p>Say it.</p>',
        discussion_type: 'threaded',
        require_initial_post: false,
        published: true,
      },
    };
    // Recorded with the other state than the one Canvas has by now.
    for (const [type, sources, canvas, markdown] of [
      [
        'assignment',
        task,
        'e2f90ec31f7d08d5a3b25f57c0447fd1662aecc86986166d9e118f4d3d977588',
        'd7924c3eb5762eea329ec502c9d4077f589e033d407a5c7862e3a25279097fbe',
      ],
      [
        'discussion',
        talk,
        'e95671a3c1372fcba51053c65cb7d19b76d4adf3899e0e2706f5e57c800936aa',
        '7eb47175854fc74af895b3b8f28469c9f061225297254281ccdcea976ac66c42',
      ],
    ]) {
      const earlier = legacy.canvas(sources, type);
      assert.ok(earlier.canvas.includes(canvas), type);
      assert.ok(earlier.markdown.includes(markdown), type);
    }
    assert.equal(
      legacy.textHash('---\ntitle: Task\npublished: true\n---\n\nDo it.\n'),
      '29ab405c15344ca5f5b8234437b28d910d925a54d070a2925dc42a260e36548f',
    );
  });

  it('are none for a page, a file, a link or a header', () => {
    for (const type of ['page', 'file', 'external_url', 'sub_header', 'quiz']) {
      assert.deepEqual(legacy.canvas({ item: {}, content: {} }, type), {
        canvas: [],
        markdown: [],
      });
    }
  });
});

describe('a course synced by such a release', () => {
  const said = (text) => text.replace('\n---\n', '\npublished: true\n---\n');
  /** A course whose files hold the key already, as a pull then wrote it. */
  const early = async (t, options) => {
    const plain = await publishCourse(t);
    const course = await publishCourse(t, {
      tree: {
        [ITEMS.page]: said(plain.read(ITEMS.page)),
        [ITEMS.assignment]: said(plain.read(ITEMS.assignment)),
        [ITEMS.discussion]: said(plain.read(ITEMS.discussion)),
      },
      earlier: true,
      ...options,
    });
    return course;
  };
  const CONTENT = [ITEMS.page, ITEMS.assignment, ITEMS.discussion];

  for (const command of ['sync', 'pull', 'push']) {
    it(`writes no content in its first ${command}, and records the new hashes`, async (t) => {
      const course = await early(t, {
        canvas: { [ITEMS.assignment]: false },
      });
      const before = course.files();
      const rows = CONTENT.map(course.row);
      const output = await course.run(command);
      assert.deepEqual(course.canvas.writes(), []);
      assert.doesNotMatch(output, /[Cc]onflict|Needs a decision/);
      for (const [index, itemPath] of CONTENT.entries()) {
        assert.notEqual(
          course.row(itemPath).local_hash,
          rows[index].local_hash,
        );
        const taken = command !== 'push' && itemPath === ITEMS.assignment;
        assert.equal(
          course.read(itemPath),
          taken
            ? before[itemPath].replace('published: true', 'published: false')
            : before[itemPath],
        );
      }
      for (const index of [1, 2]) {
        const row = course.row(CONTENT[index]);
        assert.notEqual(row.canvas_hash, rows[index].canvas_hash);
        assert.notEqual(
          row.canvas_markdown_hash,
          rows[index].canvas_markdown_hash,
        );
      }

      const state = course.state();
      await course.run(command);
      assert.deepEqual(course.canvas.writes(), []);
      assert.deepEqual(course.state(), state);
    });
  }

  it('knows a file renamed before that run for the one it was', async (t) => {
    const course = await early(t);
    const { canvas_id: id } = course.row(ITEMS.page);
    course.rename(ITEMS.page, '01-intro/01-welcome.md');
    await course.run('push');
    assert.equal(course.row('01-intro/01-welcome.md').canvas_id, id);
    assert.equal(
      course.canvas.writes().filter((call) => call.method === 'POST').length,
      0,
    );
  });

  // Taken with the code before an empty block and an empty first line stopped
  // counting, which was after 2.0.0-beta.1.
  for (const [text, hash] of [
    [
      '\nRead *this*.\n',
      '13553c31e49212b2c0faa351087258f85dec31bc847e864da23697ffe324b1af',
    ],
    [
      '---\n---\n\nRead *this*.\n',
      '0016705ce5fff02b43a7a74807979ff63f9112f17f83f8574cd4150918d1c856',
    ],
    [
      '---\n---\nRead *this*.\n',
      'd543162efddb97467b6fa0d0c5bcb0f4952a676d492bed6358e845649b657b7b',
    ],
  ]) {
    for (const command of ['sync', 'pull', 'push']) {
      it(`writes no content of a file that starts ${JSON.stringify(text.slice(0, 8))} in its first ${command}`, async (t) => {
        const course = await publishCourse(t, {
          tree: { [ITEMS.page]: text },
          earlier: true,
        });
        assert.equal(course.row(ITEMS.page).local_hash, hash);
        const { local_hash: now } = (
          await publishCourse(t, { tree: { [ITEMS.page]: 'Read *this*.\n' } })
        ).row(ITEMS.page);

        const before = await course.run('status');
        assert.doesNotMatch(before, /item (updated|changed)|Needs a decision/);
        await course.run(command);
        assert.deepEqual(course.canvas.writes(), []);
        assert.equal(course.row(ITEMS.page).local_hash, now);
      });
    }
  }

  it('still sees an edit made before that run', async (t) => {
    const course = await early(t);
    course.write(ITEMS.assignment, `${course.read(ITEMS.assignment)}\nMore.\n`);
    await course.run('push');
    const [write, ...rest] = course.canvas.writes();
    assert.match(write.body.assignment.description, /More\./);
    assert.deepEqual(rest, []);
  });
});

it('leaves the first sync and the first pull of the starter to the publish state alone', () => {
  // `test/helpers/first-sync.js` on a state as such a release left it, which
  // is what it does for a real course. `first-sync.test.js` runs it on a state
  // with today's hashes, and needs no upgrade code.
  const { stdout, stderr, status } = spawnSync(
    process.execPath,
    [
      path.join(ROOT, 'test/helpers/first-sync.js'),
      path.join(ROOT, 'starter'),
      '--synthetic',
      '--earlier',
      '--seed',
      '7',
    ],
    { encoding: 'utf8' },
  );
  assert.equal(status, 0, stderr);
  assert.doesNotMatch(stdout, /AND MORE THAN|ON CANVAS CHANGED|made:|removed:/);
  assert.match(stdout, /changed, its publish state alone/);
  for (const name of ['sync', 'pull']) {
    const [, again] = stdout.split(`--- ${name}, once more: what it did ---`);
    assert.match(again, /^\n0 files written/);
    assert.match(
      stdout,
      new RegExp(`${name}: \\d+ markdown items, 0 that do not say`),
    );
  }
});

it('is registered by one line in lib/sync/gather.js and required nowhere else', () => {
  const mentions = ['cli', 'lib', 'src', 'scripts', 'vscode']
    .flatMap((dir) => sources(path.join(ROOT, dir)))
    .flatMap((file) =>
      fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => line.includes('legacy-published-hash'))
        .filter((line) => !/^\s*(\*|\/\/)/.test(line))
        .map(
          (line) =>
            `${path.relative(ROOT, file).split(path.sep).join('/')}: ${line.trim()}`,
        ),
    );
  assert.deepEqual(mentions, [
    "lib/sync/gather.js: EARLIER_HASHES.push(require('./legacy-published-hash'));",
  ]);
});
