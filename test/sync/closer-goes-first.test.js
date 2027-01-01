const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * Two file items are for one binary, both unpublished. One is published here
 * and the other deleted, and a push with `--prune-canvas` sends both. With the
 * publish first, Canvas opened the file with the item that was to go still on
 * it, which students then saw for 1.5 seconds (`p9-g1-p1-push`, seq 131 and
 * 133). The item goes first now.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const KEPT = '01-start/01-kept.md';
const GOES = '02-more/01-goes.md';
const DOCX = '01-start/_files/key.docx';
const wrapper = (title, ref, published) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\npublished: ${published}\n---\n`;
const category = (label, position) =>
  JSON.stringify({ label, position, customProps: { published: true } });

const TREE = {
  '01-start/_category_.json': category('Start', 1),
  [KEPT]: wrapper('Kept', '_files/key.docx', false),
  [DOCX]: 'key',
  '02-more/_category_.json': category('More', 2),
  [GOES]: wrapper('Goes', '../01-start/_files/key.docx', false),
  '02-more/02-last.md': '---\ntitle: Last\npublished: true\n---\n\nLast.\n',
};

const PRUNE = { pruneCanvas: true };
const rowOf = (course, itemPath) =>
  course.state().modules[itemPath.split('/')[0]].items[itemPath];
const sent = (course) =>
  course.canvas
    .writes()
    .map(
      ({ method, url }) =>
        `${method} ${new URL(url).pathname.replace(/^.*\/(items|files)\//, '$1/')}`,
    );

async function changed(t) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  const kept = rowOf(course, KEPT);
  const goes = rowOf(course, GOES);
  course.write(KEPT, wrapper('Kept', '_files/key.docx', true));
  course.remove(GOES);
  return { course, kept, goes };
}

describe('the item that closed a file and the one that opens it', () => {
  for (const command of ['push', 'sync']) {
    it(`go in that order in a ${command}`, async (t) => {
      const { course, kept, goes } = await changed(t);
      await course.run(command, PRUNE);
      assert.deepEqual(sent(course), [
        `DELETE items/${goes.module_item_id}`,
        `PUT items/${kept.module_item_id}`,
      ]);
      assert.notEqual(course.canvas.file(kept.canvas_id).published, false);
      assert.equal(process.exitCode, 0);

      await course.run(command, PRUNE);
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  it('leave the file closed when the run is cut between the two, and the next run opens it', async (t) => {
    const { course, kept } = await changed(t);
    await course.die('push', 1, PRUNE);
    assert.equal(course.canvas.file(kept.canvas_id).published, false);

    await course.run('push');
    assert.ok(sent(course).includes(`PUT items/${kept.module_item_id}`));
    assert.notEqual(course.canvas.file(kept.canvas_id).published, false);
    await course.run('push', PRUNE);
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('open the file when Canvas refuses the delete, as the item here says', async (t) => {
    const { course, kept, goes } = await changed(t);
    course.canvas.failNext(
      'DELETE',
      new RegExp(`/items/${goes.module_item_id}$`),
    );
    await course.run('push', PRUNE);
    assert.equal(process.exitCode, 1);
    assert.notEqual(course.canvas.file(kept.canvas_id).published, false);
  });
});
