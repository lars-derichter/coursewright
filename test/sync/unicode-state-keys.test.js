const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { filesCourse } = require('../helpers/files-course');
const { page } = require('../helpers/cli-project');
const { readSyncFile } = require('../../lib/project/sync-file');
const { loadState, saveState } = require('../../lib/sync/state');
const {
  recordRenames,
  syncStateListener,
} = require('../../cli/canvas/sync-renames');
const { getCanvasId, getModuleCanvasId } = require('../../vscode/helpers');

/**
 * The sync state is keyed by path, and a path with an accented letter has two
 * Unicode forms: `é` in one character, as git commits a name on a Mac and a
 * clone has it everywhere, or an `e` with a loose accent behind it, as the
 * Finder writes it. The file and the folder beside it can each have either,
 * and a row is the same row in all four cases.
 */

const ONE = 'caf\u00e9';
const LOOSE = 'cafe\u0301';

/** Every path of a state in the other form. */
const inForm = (state, from, to) =>
  JSON.parse(JSON.stringify(state).split(from).join(to));

const keysOf = (state) => [
  ...Object.keys(state.modules),
  ...Object.values(state.modules).flatMap((module) => [
    ...Object.keys(module.items),
    ...module.item_order,
  ]),
  ...Object.keys(state.files),
];

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

/** A course with an accent in every kind of path the state keys, pushed. */
async function pushed(t, onDisk) {
  const folder = `01-${onDisk}`;
  const course = filesCourse(t, {
    [`${folder}/_category_.json`]: JSON.stringify({
      label: 'Coffee',
      customProps: { published: true },
    }),
    [`${folder}/01-${onDisk}.md`]: page('One', `![i](_files/${onDisk}.png)`),
    [`${folder}/02-plain.md`]: page('Two', 'Text'),
    [`${folder}/_files/${onDisk}.png`]: 'PNG',
  });
  await course.run('push');
  return { course, folder, item: `${folder}/01-${onDisk}.md` };
}

describe('a sync state with its paths in the other Unicode form', () => {
  for (const [name, onDisk, inFile] of [
    ['the folder loose, the file in one character', LOOSE, ONE],
    ['the folder in one character, the file loose', ONE, LOOSE],
  ]) {
    it(`is the state of the same course: ${name}`, async (t) => {
      const { course } = await pushed(t, onDisk);
      const modules = course.canvas.count('POST', /\/modules$/);
      course.setState(inForm(course.state(), ONE, inFile));

      const status = await course.run('status');
      assert.match(status, /Nothing to do/, status);
      const push = await course.run('push');
      assert.match(push, /Canvas already holds everything/, push);
      assert.deepEqual(course.canvas.writes(), []);
      assert.equal(modules, 1);
    });

    it(`updates the page it pushed before: ${name}`, async (t) => {
      const { course, item } = await pushed(t, onDisk);
      const before = course.state();
      const row = Object.values(before.modules)[0].items[item.normalize()];
      course.setState(inForm(before, ONE, inFile));
      course.write(item, page('One', `Changed ![i](_files/${onDisk}.png)`));

      const output = await course.run('push');
      assert.match(output, /Canvas: 1 item updated(?:\n|$)/, output);
      assert.doesNotMatch(output, /created|re-keyed|moved|Orphaned/, output);
      assert.deepEqual(
        course.canvas.writes().map(({ method }) => method),
        ['PUT'],
      );
      assert.match(course.canvas.page(row.page_url).body, /Changed/);
      // One module and its three rows, as before the push.
      const after = course.state();
      assert.equal(keysOf(after).length, keysOf(before).length);
      assert.equal(
        Object.values(after.modules)[0].items[item.normalize()].canvas_id,
        row.canvas_id,
      );
    });
  }

  it('sees no rename where the form alone differs', async (t) => {
    const { course } = await pushed(t, LOOSE);
    for (const command of ['status', 'sync', 'pull']) {
      const output = await course.run(command);
      assert.doesNotMatch(output, /renamed|re-keyed|created|deleted/, output);
    }
  });

  it('writes each path with the letter in one character', async (t) => {
    const { course } = await pushed(t, LOOSE);
    const keys = keysOf(course.state());
    assert.equal(keys.length, 6);
    for (const key of keys) assert.equal(key, key.normalize(), key);
    assert.ok(keys.some((key) => key.includes(ONE)));
  });

  it('has the spelling of the folder while it is in memory', async (t) => {
    const { course, folder, item } = await pushed(t, LOOSE);
    const file = path.join(path.dirname(course.path('.')), '.canvas-sync.json');
    const state = loadState({ file, skipEnvCheck: true });
    assert.deepEqual(Object.keys(state.modules), [folder]);
    assert.ok(state.modules[folder].items[item]);
    assert.ok(state.modules[folder].item_order.includes(item));
    assert.deepEqual(Object.keys(state.files), [
      `${folder}/_files/${LOOSE}.png`,
    ]);
  });

  it('keeps the mark of an upload without an answer the same way', async (t) => {
    // The mark is keyed by the path of the binary, like a row of `files`.
    const { course, folder } = await pushed(t, LOOSE);
    const file = path.join(path.dirname(course.path('.')), '.canvas-sync.json');
    const mark = (form) => ({
      [`01-${form}/_files/${form}.png`]: { name: 'key.png', folder_id: 3 },
    });
    for (const inFile of [ONE, LOOSE]) {
      const raw = { ...course.state(), unanswered_uploads: mark(inFile) };
      fs.writeFileSync(file, JSON.stringify(raw));
      const state = loadState({ file, skipEnvCheck: true });
      assert.deepEqual(state.unanswered_uploads, mark(LOOSE), folder);
      saveState(state, file);
      assert.deepEqual(course.state().unanswered_uploads, mark(ONE));
    }
  });

  it('is read by the export, the website and the extension', async (t) => {
    for (const [onDisk, inFile] of [
      [LOOSE, ONE],
      [ONE, LOOSE],
    ]) {
      const { course, folder, item } = await pushed(t, onDisk);
      const before = course.state();
      const row = Object.values(before.modules)[0].items[item.normalize()];
      course.setState(inForm(before, ONE, inFile));
      const root = path.dirname(course.path('.'));

      const read = readSyncFile(path.join(root, '.canvas-sync.json'));
      assert.equal(read.items.get(item).canvas_id, row.canvas_id);
      assert.ok(read.modules.has(folder));

      assert.equal(getCanvasId(root, course.path(item)), String(row.canvas_id));
      assert.equal(
        getModuleCanvasId(root, folder),
        String(Object.values(before.modules)[0].canvas_module_id),
      );
    }
  });

  it('keeps a path that is in no folder as the file has it', async (t) => {
    const { course, folder } = await pushed(t, ONE);
    const state = course.state();
    const gone = `${folder}/09-${LOOSE}-gone.md`;
    state.modules[folder].items[gone] = { canvas_type: 'page', canvas_id: 7 };
    state.modules[`02-${LOOSE}`] = { items: {}, item_order: [] };
    course.setState(state);
    const loaded = loadState({
      file: path.join(path.dirname(course.path('.')), '.canvas-sync.json'),
      skipEnvCheck: true,
    });
    assert.ok(loaded.modules[folder].items[gone]);
    assert.ok(loaded.modules[`02-${LOOSE}`]);
  });
});

describe('an item command on a path the state has in the other form', () => {
  for (const [name, onDisk, inFile] of [
    ['the folder loose', LOOSE, ONE],
    ['the folder in one character', ONE, LOOSE],
  ]) {
    // The push in `pushed` runs in this process, and the file it uploaded
    // stays open until its blob is collected (`fs.openAsBlob`). Windows renames
    // no folder above an open file.
    const openBelow = {
      skip:
        process.platform === 'win32' && 'a file the push sent is still open',
    };

    it(
      `carries the rows of a renamed module: ${name}`,
      openBelow,
      async (t) => {
        const { course, folder } = await pushed(t, onDisk);
        const root = path.dirname(course.path('.'));
        const file = path.join(root, '.canvas-sync.json');
        const before = course.state();
        const id = Object.values(before.modules)[0].canvas_module_id;
        course.setState(inForm(before, ONE, inFile));

        fs.renameSync(course.path(folder), course.path('01-coffee'));
        const moved = syncStateListener.renamed({
          batches: [
            {
              fromDir: course.path('.'),
              renames: [{ from: folder, to: '01-coffee' }],
            },
          ],
          courseDir: course.path('.'),
          tag: 'rename-module',
          file,
        });
        assert.equal(moved, 1);
        const after = course.state();
        assert.deepEqual(Object.keys(after.modules), ['01-coffee']);
        assert.equal(after.modules['01-coffee'].canvas_module_id, id);
        assert.ok(after.modules['01-coffee'].items['01-coffee/02-plain.md']);
        assert.ok(
          Object.keys(after.files).every((key) => key.startsWith('01-coffee/')),
        );
      },
    );

    it(`carries the row of a renamed item: ${name}`, async (t) => {
      const { course, folder, item } = await pushed(t, onDisk);
      const root = path.dirname(course.path('.'));
      const file = path.join(root, '.canvas-sync.json');
      const before = course.state();
      const row = Object.values(before.modules)[0].items[item.normalize()];
      course.setState(inForm(before, ONE, inFile));

      fs.renameSync(course.path(item), course.path(`${folder}/01-new.md`));
      const moved = recordRenames(
        [
          {
            fromDir: course.path(folder),
            renames: [{ from: path.basename(item), to: '01-new.md' }],
          },
        ],
        { courseDir: course.path('.'), file },
      );
      assert.equal(moved, 1);
      const items = Object.values(course.state().modules)[0].items;
      assert.equal(
        items[`${folder.normalize()}/01-new.md`].canvas_id,
        row.canvas_id,
      );
      assert.equal(Object.keys(items).length, 2);
    });
  }
});
