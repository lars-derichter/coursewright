const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * One binary with two holders in two modules, and a run with `-m` for one of
 * them. The bytes go to the file both are on, so the other holder has nothing
 * left to do: the next `status` said that it was in conflict, and exited 1.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DOCX = '01-start/_files/course.docx';
const INSIDE = '01-start/01-here.md';
const OUTSIDE = '02-next/01-there.md';
const category = (label, position) =>
  `{ "label": "${label}", "position": ${position}, "customProps": { "published": true } }\n`;
const page = (ref) =>
  `---\ntitle: Page\npublished: true\n---\n\nSee [the file](${ref}).\n`;
const item = (ref, { published = true, title = 'Word' } = {}) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\npublished: ${published}\n---\n`;
const HOLDERS = {
  'a page': page,
  'a file item': item,
  'an unpublished file item': (ref) => item(ref, { published: false }),
};

/** A synced course with the two holders. */
async function shared(t, inside, outside) {
  const course = filesCourse(t, {
    '01-start/_category_.json': category('Start', 1),
    '02-next/_category_.json': category('Next', 2),
    [DOCX]: 'ours',
    [INSIDE]: HOLDERS[inside]('_files/course.docx'),
    [OUTSIDE]: HOLDERS[outside]('../01-start/_files/course.docx'),
  });
  await course.run('sync');
  return course;
}

/** The id of the one file with this name on Canvas. */
const fileId = (course) => {
  const row = course.state().modules['01-start'].items[INSIDE];
  return course.state().files[DOCX]?.canvas_file_id ?? row.canvas_id;
};

/** The module item of the holder outside, as Canvas has it. */
function outsideOnCanvas(course) {
  const { canvas_module_id: module, items } = course.state().modules['02-next'];
  return course.canvas
    .items(module)
    .find(({ id }) => id === items[OUTSIDE].module_item_id);
}

/** Somebody uploads another version over the file in Canvas. */
function replaceInCanvas(course, bytes) {
  const { id, folder, name, published } = course.canvas.file(fileId(course));
  const by = course.canvas.addFile({ folder, name, bytes, published });
  course.canvas.replaceFile(id, by.id);
  course.canvas.repointFile(id, by.id);
}

/** Neither side has anything to do: `status` says so, and a sync writes nothing. */
async function isSettled(course) {
  const status = await course.run('status');
  assert.equal(process.exitCode, 0, status);
  assert.match(status, /Nothing to do/);
  const sync = await course.run('sync');
  assert.match(sync, /already in sync/);
  assert.deepEqual(course.canvas.writes(), []);
}

describe('a holder of the same binary outside a run with -m', () => {
  for (const command of ['push', 'sync']) {
    for (const inside of ['a page', 'a file item']) {
      for (const outside of Object.keys(HOLDERS)) {
        it(`has nothing left to do after a ${command} for ${inside}: ${outside}`, async (t) => {
          const course = await shared(t, inside, outside);
          const open = course.canvas.file(fileId(course)).published !== false;
          course.write(DOCX, 'edited');
          const out = await course.run(command, { module: '01-start' });
          assert.equal(process.exitCode, 0, out);
          const file = course.canvas.file(fileId(course));
          assert.equal(file.bytes.toString(), 'edited');
          assert.equal(file.published !== false, open, 'its lock stays');
          await isSettled(course);
        });
      }
    }
  }

  for (const command of ['pull', 'sync']) {
    for (const outside of ['a file item', 'an unpublished file item']) {
      it(`has nothing left to do after a ${command} of a file somebody replaced: ${outside}`, async (t) => {
        const course = await shared(t, 'a file item', outside);
        replaceInCanvas(course, 'theirs');
        await course.run(command, { module: '01-start' });
        assert.equal(process.exitCode, 0);
        assert.equal(course.read(DOCX), 'theirs');
        await isSettled(course);
      });
    }
  }

  it('keeps an edit of its own for the next run', async (t) => {
    const course = await shared(t, 'a page', 'a file item');
    course.write(DOCX, 'edited');
    course.write(
      OUTSIDE,
      item('../01-start/_files/course.docx', { title: 'Another title' }),
    );
    await course.run('push', { module: '01-start' });
    assert.equal(outsideOnCanvas(course).title, 'Word');
    await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.equal(outsideOnCanvas(course).title, 'Another title');
    await isSettled(course);
  });

  for (const command of ['push', 'pull']) {
    it(`takes a title it got in Canvas in the sync after a ${command}`, async (t) => {
      const course = await shared(t, 'a file item', 'a file item');
      course.canvas.retitleItem(outsideOnCanvas(course).id, 'Renamed there');
      if (command === 'push') course.write(DOCX, 'edited');
      else replaceInCanvas(course, 'theirs');
      await course.run(command, { module: '01-start' });
      await course.run('sync');
      assert.equal(process.exitCode, 0);
      assert.match(course.read(OUTSIDE), /title: Renamed there/);
      assert.equal(outsideOnCanvas(course).title, 'Renamed there');
      await isSettled(course);
    });
  }
});
