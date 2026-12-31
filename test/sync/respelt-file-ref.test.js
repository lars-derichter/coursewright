const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { renamePaths } = require('../../lib/sync/state');

/**
 * A `file_ref` that is spelt anew names the binary it named before: the wrapper
 * moved to another module and the binary stayed, or it moved in or out of a
 * subsection. The text of the wrapper changed, so the next push sends the bytes
 * again, and Canvas keeps the id of a file for the same bytes under the same
 * name in the same folder (measured on 25 December 2026). So nothing is left
 * behind on Canvas, and no other file is replaced.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DOCX = '01-start/_files/course.docx';
const ITEM = '01-start/02-word.md';
const MOVED = '02-next/02-word.md';

const wrapper = (ref, published = true) =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: ${ref}\n` +
  `published: ${published}\n---\n`;
const category = (label, position) =>
  JSON.stringify({ label, position, customProps: { published: true } });

const TREE = {
  '01-start/_category_.json': category('Start', 1),
  '01-start/01-basics.md':
    '---\ntitle: Basics\npublished: true\n---\n\nText.\n',
  [ITEM]: wrapper('_files/course.docx'),
  [DOCX]: 'v1',
  '02-next/_category_.json': category('Next', 2),
  '02-next/01-more.md':
    '---\ntitle: More\npublished: true\n---\n\n[x](_files/course.docx)\n',
  '02-next/_files/course.docx': 'another',
};

const rowOf = (course, itemPath) =>
  course.state().modules[itemPath.split('/')[0]].items[itemPath];
const sent = (course) =>
  course.canvas.uploads.map(
    ({ folder, name, id }) => `${folder}/${name} ${id}`,
  );

/** What `movetomodule-item` does when the binary cannot come along. */
function moveWrapper(course) {
  course.move(ITEM, MOVED);
  course.write(MOVED, wrapper('../01-start/_files/course.docx'));
  const state = course.state();
  renamePaths(state, [{ from: ITEM, to: MOVED }]);
  course.setState(state);
}

describe('a file item whose `file_ref` is spelt anew', () => {
  it('keeps its Canvas file when it moves and the binary stays', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const { canvas_id: id, module_item_id: item } = rowOf(course, ITEM);
    const other = course.state().files['02-next/_files/course.docx'];
    const files = course.canvas.fileList();

    moveWrapper(course);
    const out = await course.run('push');

    assert.equal(process.exitCode, 0, out);
    // The bytes go up again, over the file they are in.
    assert.deepEqual(sent(course), [`01-start/_files/course.docx ${id}`]);
    assert.equal(rowOf(course, MOVED).canvas_id, id);
    assert.equal(rowOf(course, MOVED).module_item_id, item);
    assert.deepEqual(course.canvas.fileList(), files);
    // The file of that name in the folder of the module it came to is as it was.
    const there = course.canvas.file(other.canvas_file_id);
    assert.equal(there.id, other.canvas_file_id);
    assert.equal(there.bytes.toString(), 'another');
    assert.deepEqual(
      course.canvas.writes().filter(({ method }) => method === 'DELETE'),
      [],
    );
  });

  // Why `movetomodule-item` says that the push "may" send the file once more.
  for (const [other, more] of [
    [
      'a page',
      {
        '01-start/03-shows.md':
          '---\ntitle: Shows\npublished: true\n---\n\n[x](_files/course.docx)\n',
      },
    ],
    [
      'another file item',
      { '01-start/03-again.md': wrapper('_files/course.docx') },
    ],
    [
      'nothing else, and the item is unpublished',
      { [ITEM]: wrapper('_files/course.docx', false) },
    ],
  ]) {
    it(`sends no file when it moves and ${other} is on the binary`, async (t) => {
      const course = filesCourse(t, { ...TREE, ...more });
      await course.run('push');
      const { canvas_id: id, module_item_id: item } = rowOf(course, ITEM);
      const isPublished = !more[ITEM];

      course.move(ITEM, MOVED);
      course.write(
        MOVED,
        wrapper('../01-start/_files/course.docx', isPublished),
      );
      const state = course.state();
      renamePaths(state, [{ from: ITEM, to: MOVED }]);
      course.setState(state);
      const out = await course.run('push');

      assert.equal(process.exitCode, 0, out);
      assert.deepEqual(sent(course), []);
      assert.equal(rowOf(course, MOVED).canvas_id, id);
      assert.equal(rowOf(course, MOVED).module_item_id, item);
      assert.equal(course.canvas.file(id).published, isPublished);
    });
  }

  it('keeps its Canvas file when the binary comes along into a subsection', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      [ITEM]: wrapper('_files/hand.docx'),
      '01-start/_files/hand.docx': 'hand',
      '02-next/02-sub/01-first.md':
        '---\ntitle: First\npublished: true\n---\n\nText.\n',
    });
    await course.run('push');
    const { canvas_id: id, module_item_id: item } = rowOf(course, ITEM);
    const files = course.canvas.fileList();

    // What `movetomodule-item` does: the wrapper, its binary and its row.
    const to = '02-next/02-sub/02-word.md';
    course.move('01-start/_files/hand.docx', '02-next/_files/hand.docx');
    course.move(ITEM, to);
    course.write(to, wrapper('../_files/hand.docx'));
    const state = course.state();
    renamePaths(state, [
      { from: ITEM, to },
      { from: '01-start/_files/hand.docx', to: '02-next/_files/hand.docx' },
    ]);
    course.setState(state);
    const out = await course.run('push');

    assert.equal(process.exitCode, 0, out);
    // Over the file it has, which stays in the folder it is in on Canvas.
    assert.deepEqual(sent(course), [`01-start/_files/hand.docx ${id}`]);
    assert.equal(rowOf(course, to).canvas_id, id);
    assert.equal(rowOf(course, to).module_item_id, item);
    assert.deepEqual(course.canvas.fileList(), files);
  });

  it('keeps its Canvas file when only the spelling changes', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const { canvas_id: id, module_item_id: item } = rowOf(course, ITEM);
    const files = course.canvas.fileList();

    course.write(ITEM, wrapper('./_files/course.docx'));
    await course.run('push');

    assert.equal(process.exitCode, 0);
    assert.deepEqual(sent(course), [`01-start/_files/course.docx ${id}`]);
    assert.equal(rowOf(course, ITEM).canvas_id, id);
    assert.equal(rowOf(course, ITEM).module_item_id, item);
    assert.deepEqual(course.canvas.fileList(), files);
  });

  it('is locked again in the request after the upload when unpublished', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      [ITEM]: wrapper('_files/course.docx', false),
    });
    await course.run('push');
    const { canvas_id: id } = rowOf(course, ITEM);

    // Or the run sees that the file has these bytes, and sends none.
    course.canvas.refuseDownloads();
    course.write(ITEM, wrapper('./_files/course.docx', false));
    await course.run('push');

    assert.equal(process.exitCode, 0);
    const calls = course.canvas
      .requests()
      .map(({ method, url }) => `${method} ${new URL(url).pathname}`);
    const up = calls.indexOf('POST /upload');
    assert.equal(calls[up + 1], `PUT /api/v1/files/${id}`);
    assert.equal(course.canvas.file(id).published, false);
    assert.equal(rowOf(course, ITEM).canvas_id, id);
  });
});
