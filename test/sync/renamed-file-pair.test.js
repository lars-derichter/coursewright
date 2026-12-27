const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * Two file items here for one binary are on one Canvas file, and that file has
 * one lock: unpublished wins, for both (`settleSharedFiles` in
 * `lib/sync/plan.js`). Not once somebody renamed the file in Canvas. The binary
 * then goes up under its own name, beside the renamed file, for whichever item
 * sends it, and the item that stays where it is has a file and a lock of its
 * own. Closing it here for the other one left its file open on Canvas, under a
 * wrapper that said `published: false`.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DOCX = '01-start/_files/course.docx';
const FIRST = '01-start/01-first.md';
const SECOND = '01-start/02-second.md';

const wrapper = (title, published) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/course.docx\n` +
  `published: ${published}\n---\n`;
const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [FIRST]: wrapper('First', true),
  [DOCX]: 'v1',
};

const rowOf = (course, item) => course.state().modules['01-start'].items[item];
const saidIn = (course, item) =>
  /^published: (\w+)$/m.exec(course.read(item))[1];

/** What the last command sent to Canvas, in order. */
const written = (course) =>
  course.canvas
    .writes()
    .map((call) => `${call.method} ${new URL(call.url).pathname}`);

/** A published item whose file somebody renamed, and a second one for it. */
async function renamed(t, command) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  const { canvas_id: first } = rowOf(course, FIRST);
  course.canvas.file(first).name = 'renamed.docx';
  course.write(SECOND, wrapper('Second', false));
  const out = await course.run(command);
  return { course, first, out };
}

describe('two file items for one binary whose file was renamed in Canvas', () => {
  for (const command of ['push', 'sync']) {
    it(`are on two files after a ${command}, each with its own lock`, async (t) => {
      const { course, first, out } = await renamed(t, command);
      assert.equal(process.exitCode, 0, out);
      const { canvas_id: second } = rowOf(course, SECOND);
      assert.equal(rowOf(course, FIRST).canvas_id, first);
      assert.notEqual(second, first);
      assert.equal(course.canvas.file(first).published, true);
      assert.equal(course.canvas.file(second).published, false);
      assert.doesNotMatch(out, /Closed with another file item/);

      // Each wrapper says what its file is, and a sync leaves it at that.
      const settled = await course.run('sync');
      assert.deepEqual(course.canvas.writes(), []);
      assert.doesNotMatch(settled, /marked unpublished/);
      assert.equal(saidIn(course, FIRST), 'true');
      assert.equal(rowOf(course, FIRST).published, true);
      assert.equal(saidIn(course, SECOND), 'false');
      assert.equal(course.canvas.file(first).published, true);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  for (const command of ['push', 'sync']) {
    it(`leave the new file open for a published one after a ${command}`, async (t) => {
      // The other way round: the renamed file is closed for its item.
      const course = filesCourse(t, {
        ...TREE,
        [FIRST]: wrapper('First', false),
      });
      await course.run('push');
      const { canvas_id: first } = rowOf(course, FIRST);
      course.canvas.file(first).name = 'renamed.docx';
      course.write(SECOND, wrapper('Second', true));
      const out = await course.run(command);
      const writes = written(course);
      assert.equal(process.exitCode, 0, out);
      const { canvas_id: second } = rowOf(course, SECOND);
      assert.notEqual(second, first);
      assert.equal(course.canvas.file(first).published, false);
      assert.equal(course.canvas.file(second).published, true);
      assert.doesNotMatch(out, /Closed with another file item/);
      // The unpublished item is on the renamed file, which is closed: the new
      // one is open for the item that was published on it, and for no other.
      assert.doesNotMatch(out, /Open on Canvas with an unpublished file item/);
      // Never closed in between: it goes up open, and its item reads as
      // published with it.
      assert.deepEqual(writes, [
        'POST /api/v1/courses/4242/files',
        'POST /upload',
        'POST /api/v1/courses/4242/modules/1000/items',
      ]);
      await course.run('sync');
      assert.deepEqual(course.canvas.writes(), []);
      assert.equal(saidIn(course, FIRST), 'false');
      assert.equal(saidIn(course, SECOND), 'true');
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  for (const command of ['push', 'sync']) {
    it(`leave it open for a published one that goes there in a ${command}`, async (t) => {
      const OTHER = '01-start/_files/other.docx';
      const course = filesCourse(t, {
        ...TREE,
        [FIRST]: wrapper('First', false),
        [SECOND]: wrapper('Second', true).replace('course.docx', 'other.docx'),
        [OTHER]: 'other',
      });
      await course.run('push');
      const { canvas_id: first } = rowOf(course, FIRST);
      course.canvas.file(first).name = 'renamed.docx';
      course.write(SECOND, wrapper('Second', true));
      const out = await course.run(command);
      const locks = course.canvas
        .writes()
        .filter((call) => call.body?.locked === true);
      assert.deepEqual(locks, []);
      assert.equal(process.exitCode, 0, out);
      const { canvas_id: second } = rowOf(course, SECOND);
      assert.notEqual(second, first);
      assert.equal(course.canvas.file(first).published, false);
      assert.equal(course.canvas.file(second).published, true);
      assert.doesNotMatch(out, /Open on Canvas with an unpublished file item/);
      await course.run('sync');
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  it('are still one pair while the file has the name of the binary', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const { canvas_id: first } = rowOf(course, FIRST);
    course.write(SECOND, wrapper('Second', false));
    const out = await course.run('sync');
    assert.equal(rowOf(course, SECOND).canvas_id, first);
    assert.equal(course.canvas.file(first).published, false);
    assert.match(out, /Closed with another file item on the same file/);
    assert.equal(saidIn(course, FIRST), 'false');
  });
});
