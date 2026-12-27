const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A page, an assignment or a discussion that is gone from Canvas and that a push
 * makes again. The new object has no module item: Canvas takes the old one away
 * with the object it was on (27 December 2026, `p8-g6a-items-at-once-api`). The
 * row kept naming that item, so the next runs called the file an orphan and
 * `--prune-local` deleted it.
 *
 * It happens to an object that goes while the run is under way, and to one
 * whose module item Canvas goes on listing, which nobody has recorded.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const TWO = '01-week/02-two.md';
const item = (type, title, body = title) =>
  `---\ntitle: ${title}\ncanvas_type: ${type}\npublished: true\n---\n\n${body}.\n`;
const KINDS = {
  page: 'pages',
  assignment: 'assignments',
  discussion: 'discussion_topics',
};

const rowOf = (course) => course.state().modules['01-week'].items[TWO];
const itemsOf = (course) =>
  course.canvas.items(course.state().modules['01-week'].canvas_module_id);
/** What the module shows, and what each item is on. */
const shown = (course) =>
  itemsOf(course).map((at) => [at.title, at.page_url ?? at.content_id]);
const pathsOf = (writes) =>
  writes.map(({ method, url }) => `${method} ${new URL(url).pathname}`);

/** Three items, synced, the second of this type and edited here since. */
async function edited(t, type) {
  const course = filesCourse(t, {
    '01-week/_category_.json': JSON.stringify({
      label: 'Week',
      customProps: { published: true },
    }),
    '01-week/01-one.md': item('page', 'One'),
    [TWO]: item(type, 'Two'),
    '01-week/03-three.md': item('page', 'Three'),
  });
  await course.run('push');
  course.write(TWO, item(type, 'Two', 'More'));
  return course;
}

/** Delete the object in Canvas, now. */
function drop(course, type, options) {
  const { page_url: url, canvas_id: id } = rowOf(course);
  if (type === 'page') course.canvas.dropPage(url, options);
  if (type === 'assignment') course.canvas.dropAssignment(id, options);
  if (type === 'discussion') course.canvas.dropDiscussion(id, options);
}

/** Do something in Canvas right before the run sends its first write. */
function beforeFirstWrite(change) {
  const live = global.fetch;
  global.fetch = (url, init = {}) => {
    if ((init.method ?? 'GET') !== 'GET') {
      global.fetch = live;
      change();
    }
    return live(url, init);
  };
}

/** The item is on what the row names, in its old place, and stays there. */
async function isSettled(course, type) {
  const { canvas_id: id, page_url: url, module_item_id: at } = rowOf(course);
  assert.deepEqual(shown(course), [
    ['One', 'one'],
    ['Two', type === 'page' ? url : id],
    ['Three', 'three'],
  ]);
  assert.equal(itemsOf(course)[1].id, at);
  assert.equal(itemsOf(course)[1].published, true);
  if (type === 'page') assert.ok(course.canvas.page(url));
  assert.equal(rowOf(course).left_item, undefined);

  course.canvas.reset();
  assert.match(await course.run('status'), /Nothing to do/);
  await course.run('sync', { pruneLocal: true });
  assert.deepEqual(course.canvas.writes(), []);
  assert.equal(course.read(TWO), item(type, 'Two', 'More'));
}

for (const [type, kind] of Object.entries(KINDS)) {
  describe(`${type}: one that is gone and made again`, () => {
    it('gets a module item in the place of the one Canvas took along', async (t) => {
      const course = await edited(t, type);
      const was = rowOf(course);
      course.canvas.reset();
      beforeFirstWrite(() => drop(course, type));
      const output = await course.run('push');
      assert.equal(process.exitCode, 0, output);

      const module = '/api/v1/courses/4242/modules/1000/items';
      assert.deepEqual(pathsOf(course.canvas.writes()), [
        `PUT /api/v1/courses/4242/${kind}/${was.canvas_id}`,
        `POST /api/v1/courses/4242/${kind}`,
        `POST ${module}`,
      ]);
      await isSettled(course, type);
      if (type === 'page') assert.equal(rowOf(course).page_url, 'two-2');
    });

    it('takes the place of an item Canvas still lists', async (t) => {
      const course = await edited(t, type);
      const was = rowOf(course);
      drop(course, type, { leavesItem: true });
      // An assignment goes once its list was read.
      if (type === 'assignment') await course.run('status');
      course.canvas.reset();
      const output = await course.run('sync');
      assert.equal(process.exitCode, 0, output);

      const module = '/api/v1/courses/4242/modules/1000/items';
      assert.deepEqual(pathsOf(course.canvas.writes()), [
        `PUT /api/v1/courses/4242/${kind}/${was.canvas_id}`,
        `POST /api/v1/courses/4242/${kind}`,
        `POST ${module}`,
        `DELETE ${module}/${was.module_item_id}`,
      ]);
      await isSettled(course, type);
    });

    for (const lost of [true, false]) {
      for (const at of [3, 4]) {
        const when = lost ? 'before' : 'after';
        it(`is finished by the run after one cut ${when} write ${at}`, async (t) => {
          const course = await edited(t, type);
          drop(course, type, { leavesItem: true });
          if (type === 'assignment') await course.run('status');
          assert.ok(await course.die('push', at, {}, { lost }));
          const made = rowOf(course).canvas_id;

          const output = await course.run('push');
          assert.equal(process.exitCode, 0, output);
          assert.equal(rowOf(course).canvas_id, made, 'no second object');
          await isSettled(course, type);
        });
      }
    }
  });
}
