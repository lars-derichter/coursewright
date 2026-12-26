const { afterEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { updateModuleItem } = require('../../lib/canvas/modules');

/**
 * A file that is an item by itself, without a wrapper, on the receiving end of
 * a pull or a sync. Its bytes are the whole of it, so what comes down is bytes
 * and they go into the file itself: a wrapper written at its name is read as
 * the file's contents by the next run, which sends it to Canvas as the file.
 */

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PUBLISHED = JSON.stringify({ customProps: { published: true } });
const TEXT = '01-start/01-tabs.txt';
const BINARY = '01-start/02-picture.png';
const PAGE = '01-start/03-page.md';
// No text in any encoding: a NUL, and bytes that are no UTF-8.
const PICTURE = Buffer.from([0x89, 0x50, 0x00, 0xff, 0xfe, 0x0d, 0x0a, 0x00]);

const courseOf = (t) =>
  filesCourse(t, {
    '01-start/_category_.json': PUBLISHED,
    [TEXT]: 'a\tb\n',
    [BINARY]: PICTURE,
    [PAGE]: '---\ntitle: Page\npublished: true\n---\n\nText.\n',
  });

const rowOf = (course, itemPath) =>
  Object.values(course.state().modules)[0].items[itemPath];

/** The course as it was pushed: three items and nothing else. */
function assertUntouched(course) {
  assert.deepEqual(course.entries('01-start'), [
    '01-tabs.txt',
    '02-picture.png',
    '03-page.md',
    '_category_.json',
  ]);
  assert.equal(course.read(TEXT), 'a\tb\n');
  assert.deepEqual(
    require('fs').readFileSync(course.path(BINARY)),
    PICTURE,
    'the bytes of the binary',
  );
}

/** A sync state that lost its rows, each way one can. */
const LOSSES = {
  'after its modules are gone from the sync state': (state) => ({
    ...state,
    modules: {},
  }),
  'in a clone without any row, as after `reset-sync-state`': (state) => ({
    ...state,
    modules: {},
    files: {},
    icons: {},
  }),
  'when the rows of the files alone are missing': (state) => {
    const [folder, module] = Object.entries(state.modules)[0];
    const { [TEXT]: _text, [BINARY]: _binary, ...items } = module.items;
    return { ...state, modules: { [folder]: { ...module, items } } };
  },
};

describe('a file without a wrapper that a pull adopts', () => {
  for (const [name, lose] of Object.entries(LOSSES)) {
    it(`stays as it is ${name}`, async (t) => {
      const course = courseOf(t);
      await course.run('push');
      const ids = [rowOf(course, TEXT), rowOf(course, BINARY)].map(
        (row) => row.canvas_id,
      );
      course.setState(lose(course.state()));

      const out = await course.run('pull');
      assert.doesNotMatch(out, /changed-since-read|Could not format/, out);
      assertUntouched(course);
      assert.deepEqual(
        [rowOf(course, TEXT), rowOf(course, BINARY)].map(
          (row) => row.canvas_id,
        ),
        ids,
        'both rows name the files that were on Canvas',
      );

      // And a second run of either kind has nothing to do for them.
      await course.run('pull');
      assertUntouched(course);
      await course.run('push');
      assert.deepEqual(
        course.canvas.writes().map((call) => `${call.method} ${call.url}`),
        [],
      );
      assert.equal(String(course.canvas.file(ids[0]).bytes), 'a\tb\n');
    });
  }

  it('takes the bytes Canvas has into the file itself', async (t) => {
    const course = courseOf(t);
    await course.run('push');
    course.write(TEXT, 'written here, never pushed\n');
    course.setState({ ...course.state(), modules: {} });
    await course.run('pull');
    assert.equal(course.read(TEXT), 'a\tb\n');
    assert.equal(course.has('01-start/_files'), false);
  });
});

describe('a file without a wrapper that was changed in Canvas', () => {
  it('keeps its bytes when its item got another title there', async (t) => {
    const course = courseOf(t);
    await course.run('push');
    const [module] = Object.values(course.state().modules);
    for (const itemPath of [TEXT, BINARY]) {
      await updateModuleItem(
        4242,
        module.canvas_module_id,
        module.items[itemPath].module_item_id,
        { title: `Renamed ${itemPath.slice(-3)}` },
      );
    }

    const out = await course.run('sync');
    assert.doesNotMatch(out, /changed-since-read|Could not format/, out);
    assertUntouched(course);
    // It says that the title stays on Canvas, since no file here can hold it.
    assert.match(out, /01-tabs\.txt.*"Renamed txt"/s, out);

    // The title given in Canvas is not put back, and no wrapper goes up as the
    // file.
    await course.run('sync');
    assert.deepEqual(
      course.canvas.writes().map((call) => `${call.method} ${call.url}`),
      [],
    );
    assert.deepEqual(course.canvas.titles(module.canvas_module_id), [
      'Renamed txt',
      'Renamed png',
      'Page',
    ]);
    assert.equal(
      String(course.canvas.file(rowOf(course, TEXT).canvas_id).bytes),
      'a\tb\n',
    );
  });

  it('gets the bytes of a file that replaced it there', async (t) => {
    const course = courseOf(t);
    await course.run('push');
    for (const [itemPath, bytes] of [
      [TEXT, 'replaced in Canvas\n'],
      [BINARY, Buffer.from([0x00, 0xff, 0x01])],
    ]) {
      const id = rowOf(course, itemPath).canvas_id;
      const old = course.canvas.file(id);
      const now = course.canvas.addFile({
        name: old.name,
        folder: old.folder,
        bytes,
      });
      course.canvas.replaceFile(id, now.id);
      course.canvas.repointFile(id, now.id);
    }

    const out = await course.run('pull');
    assert.doesNotMatch(out, /changed-since-read|Could not format/, out);
    assert.equal(course.read(TEXT), 'replaced in Canvas\n');
    assert.deepEqual(
      require('fs').readFileSync(course.path(BINARY)),
      Buffer.from([0x00, 0xff, 0x01]),
    );
    assert.equal(course.has('01-start/_files'), false);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is left alone while it holds work that git has no copy of', async (t) => {
    const course = courseOf(t);
    await course.run('push');
    const id = rowOf(course, TEXT).canvas_id;
    const old = course.canvas.file(id);
    const now = course.canvas.addFile({
      name: old.name,
      folder: old.folder,
      bytes: 'replaced in Canvas\n',
    });
    course.canvas.replaceFile(id, now.id);
    course.canvas.repointFile(id, now.id);

    const out = await course.run('pull', {
      gitDirty: {
        available: true,
        paths: new Set([TEXT]),
        files: new Set([TEXT]),
        reason: null,
      },
    });
    assert.match(out, /git-dirty/, out);
    assert.equal(course.read(TEXT), 'a\tb\n');
    assert.equal(course.has('01-start/_files'), false);
  });
});
