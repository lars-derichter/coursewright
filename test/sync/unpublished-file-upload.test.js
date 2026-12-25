const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * Canvas opens a new upload to students. The file of an unpublished file item is
 * therefore locked in the request after its upload, before a module item is made
 * or changed for it. The module item reads as unpublished by itself then, so it
 * takes no request for that.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DOCX = '01-start/_files/course.docx';
const HANDOUT = '01-start/_files/handout.docx';
const PAGE = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';

const page = (ref) =>
  `---\ntitle: Basics\npublished: true\n---\n\n[The course](${ref}).\n`;
const wrapper = (published, ref = '_files/course.docx') =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: ${ref}\n` +
  `published: ${published}\n---\n`;
const category = (props) =>
  `${JSON.stringify({ label: 'Start', position: 1, customProps: { published: true, ...props } })}\n`;

const EMPTY = {
  '01-start/_category_.json': category(),
  [PAGE]: '---\ntitle: Basics\npublished: true\n---\n\nText.\n',
};
const ALONE = { ...EMPTY, [ITEM]: wrapper(false), [DOCX]: 'v1' };

const rowOf = (course, item = ITEM) =>
  course.state().modules['01-start'].items[item];
const itemsOf = (course) =>
  course.canvas
    .items(course.state().modules['01-start'].canvas_module_id)
    .filter(({ type }) => type === 'File');
const isOpen = (course, id) => course.canvas.file(id).published !== false;

/** Every write of the last run, in order, with what a PUT on a file said. */
const written = (course) =>
  course.canvas.writes().map(({ method, url, body }) => {
    const path = new URL(url).pathname.replace('/api/v1', '');
    const said = /^\/files\/\d+$/.test(path) && body;
    return `${method} ${path.replace('/courses/4242', '')}${said ? ` ${JSON.stringify(body)}` : ''}`;
  });
const itemsUrl = (course) =>
  `/modules/${course.state().modules['01-start'].canvas_module_id}/items`;
const lock = (id) => `PUT /files/${id} {"locked":true}`;

/** The item is unpublished on both sides, and the next run agrees. */
async function closedAndSettled(course, item = ITEM) {
  const {
    canvas_id: id,
    module_item_id: itemId,
    published,
  } = rowOf(course, item);
  assert.ok(!isOpen(course, id), 'students cannot open the file');
  assert.equal(published, false);
  const live = itemsOf(course).find((one) => one.id === itemId);
  assert.equal(live.content_id, id);
  assert.equal(live.published, false);
  assert.equal(process.exitCode, 0);
  assert.match(await course.run('status'), /Nothing to do/);
  await course.run('sync');
  assert.deepEqual(course.canvas.writes(), []);
}

describe('the file of an unpublished file item', () => {
  it('is locked before its module item is made', async (t) => {
    for (const command of ['push', 'sync']) {
      const course = filesCourse(t, EMPTY);
      await course.run('push');
      course.write(ITEM, wrapper(false));
      course.write(DOCX, 'v1');
      const out = await course.run(command);

      assert.deepEqual(written(course), [
        'POST /files',
        'POST /upload',
        lock(rowOf(course).canvas_id),
        `POST ${itemsUrl(course)}`,
      ]);
      assert.match(out, /Canvas: 1 item created/);
      assert.doesNotMatch(out, /Locked on Canvas|Unlocked on Canvas|Skipped/);
      await closedAndSettled(course);
    }
  });

  it('is locked before its module item is made without a wrapper', async (t) => {
    const pdf = '01-start/02-solutions.pdf';
    const course = filesCourse(t, EMPTY);
    await course.run('push');
    course.write(pdf, 'solutions');
    course.write(
      '01-start/_category_.json',
      category({ unpublished_files: ['02-solutions.pdf'] }),
    );
    await course.run('push');
    assert.deepEqual(written(course), [
      'POST /files',
      'POST /upload',
      lock(rowOf(course, pdf).canvas_id),
      `POST ${itemsUrl(course)}`,
    ]);
    await closedAndSettled(course, pdf);
  });

  it('is locked when a page before it sent the file already', async (t) => {
    const course = filesCourse(t, {
      ...ALONE,
      [PAGE]: page('_files/course.docx'),
    });
    await course.run('push');
    const { canvas_module_id: moduleId } = course.state().modules['01-start'];
    const id = rowOf(course).canvas_id;
    assert.equal(course.state().files[DOCX].canvas_file_id, id);
    assert.deepEqual(written(course), [
      'POST /modules',
      `PUT /modules/${moduleId}`,
      'POST /files',
      'POST /upload',
      'POST /pages',
      `POST ${itemsUrl(course)}`,
      lock(id),
      `POST ${itemsUrl(course)}`,
    ]);
    await closedAndSettled(course);
  });

  it('is locked first when the binary has another name', async (t) => {
    const course = filesCourse(t, ALONE);
    await course.run('push');
    const before = rowOf(course);
    course.remove(DOCX);
    course.write(HANDOUT, 'v1');
    course.write(ITEM, wrapper(false, '_files/handout.docx'));
    await course.run('push');
    assert.notEqual(rowOf(course).canvas_id, before.canvas_id);
    assert.deepEqual(written(course), [
      'POST /files',
      'POST /upload',
      lock(rowOf(course).canvas_id),
      `POST ${itemsUrl(course)}`,
      `DELETE ${itemsUrl(course)}/${before.module_item_id}`,
      `DELETE /files/${before.canvas_id}`,
    ]);
    await closedAndSettled(course);
  });

  it('is locked again when it is one a page shows and somebody locked', async (t) => {
    // The file the item leaves is the one Canvas is asked for, so nothing read
    // the lock of the one it comes to.
    const course = filesCourse(t, {
      ...ALONE,
      [PAGE]: page('_files/handout.docx'),
      [HANDOUT]: 'handout',
    });
    await course.run('push');
    const id = course.state().files[HANDOUT].canvas_file_id;
    course.canvas.file(id).published = false;
    const before = rowOf(course);
    course.write(ITEM, wrapper(false, '_files/handout.docx'));
    await course.run('push');
    assert.equal(rowOf(course).canvas_id, id);
    assert.deepEqual(written(course), [
      'POST /files',
      'POST /upload',
      lock(id),
      `POST ${itemsUrl(course)}`,
      `DELETE ${itemsUrl(course)}/${before.module_item_id}`,
      `DELETE /files/${before.canvas_id}`,
    ]);
    await closedAndSettled(course);
  });

  it('is locked with its new contents when it is unpublished in the same run', async (t) => {
    for (const command of ['push', 'sync']) {
      const course = filesCourse(t, { ...ALONE, [ITEM]: wrapper(true) });
      await course.run('push');
      course.write(ITEM, wrapper(false));
      course.write(DOCX, 'v2, with the solutions');
      const out = await course.run(command);
      assert.deepEqual(written(course), [
        'POST /files',
        'POST /upload',
        lock(rowOf(course).canvas_id),
      ]);
      assert.match(out, /unpublished/);
      await closedAndSettled(course);
    }
  });

  it('gets no module item when Canvas will not lock it', async (t) => {
    const course = filesCourse(t, EMPTY);
    await course.run('push');
    course.write(ITEM, wrapper(false));
    course.write(DOCX, 'v1');
    course.canvas.failNext('PUT', /\/files\/\d+$/);
    const out = await course.run('sync');
    assert.match(out, /course\.docx is on Canvas as file \d+, and Canvas/);
    assert.match(out, /Students can open it/);
    assert.equal(process.exitCode, 1);
    assert.deepEqual(itemsOf(course), []);
    const { canvas_id: id, module_item_id: itemId, published } = rowOf(course);
    assert.equal(itemId, undefined);
    assert.equal(published, true, 'what Canvas has, still to change');

    process.exitCode = 0;
    await course.run('sync');
    assert.equal(rowOf(course).canvas_id, id, 'no second copy');
    assert.match(course.read(ITEM), /^published: false$/m);
    await closedAndSettled(course);
  });

  it('keeps its module item on the old file when Canvas will not lock the new one', async (t) => {
    const course = filesCourse(t, ALONE);
    await course.run('push');
    const before = rowOf(course);
    course.remove(DOCX);
    course.write(HANDOUT, 'v1');
    course.write(ITEM, wrapper(false, '_files/handout.docx'));
    course.canvas.failNext('PUT', /\/files\/\d+$/);
    await course.run('sync');
    assert.equal(process.exitCode, 1);
    assert.deepEqual(
      itemsOf(course).map((one) => [one.id, one.content_id]),
      [[before.module_item_id, before.canvas_id]],
    );

    process.exitCode = 0;
    await course.run('sync');
    assert.match(course.read(ITEM), /^published: false$/m);
    await closedAndSettled(course);
  });
});

describe('an unpublished file item whose row has no module item', () => {
  /** As after a run that stopped before the module item was made. */
  const placing = async (t, recorded) => {
    const course = filesCourse(t, ALONE);
    await course.run('push');
    const state = course.state();
    const row = state.modules['01-start'].items[ITEM];
    course.canvas.dropItem(row.module_item_id);
    state.modules['01-start'].items[ITEM] = {
      canvas_type: 'file',
      canvas_id: row.canvas_id,
      title: row.title,
      ...(recorded === undefined ? {} : { published: recorded }),
    };
    course.setState(state);
    return { course, id: row.canvas_id };
  };

  it('locks the file made for one that is gone from Canvas', async (t) => {
    for (const command of ['push', 'sync']) {
      for (const recorded of [false, undefined]) {
        const { course, id } = await placing(t, recorded);
        course.canvas.dropFile(id);
        await course.run(command);
        assert.deepEqual(written(course), [
          'POST /files',
          'POST /upload',
          lock(rowOf(course).canvas_id),
          `POST ${itemsUrl(course)}`,
        ]);
        assert.match(course.read(ITEM), /^published: false$/m);
        await closedAndSettled(course);
      }
    }
  });

  it('leaves a file open that was open before', async (t) => {
    // Somebody opened it in Canvas, which is for the next run to weigh.
    for (const recorded of [false, undefined]) {
      const { course, id } = await placing(t, recorded);
      course.canvas.file(id).published = true;
      await course.run('push');
      assert.deepEqual(written(course), [
        'POST /files',
        'POST /upload',
        `POST ${itemsUrl(course)}`,
      ]);
      assert.ok(isOpen(course, id));
      assert.match(course.read(ITEM), /^published: false$/m);
    }
  });
});
