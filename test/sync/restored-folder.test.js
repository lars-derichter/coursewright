const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { createModuleItem } = require('../../lib/canvas/modules');
const { filesCourse } = require('../helpers/files-course');

/**
 * A subfolder deleted here, whose header stayed on Canvas with an item under it
 * that this side never had. The item is written into a subfolder, which had
 * another number than the one deleted, no `_category_.json` and no row: the
 * next run read a rename, a header to publish and a new order out of it.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const link = (title) =>
  `---\ntitle: ${title}\ncanvas_type: external_url\npublished: true\nexternal_url: https://example.com/${title}\n---\n`;
const folder = (label) =>
  JSON.stringify({ label, customProps: { published: true } });

/** `01-week/`, synced, with an item in Canvas under "Theory" that is new. */
async function addedUnderTheory(t) {
  const course = filesCourse(t, {
    '01-week/_category_.json': folder('Week'),
    '01-week/01-intro.md': link('Intro'),
    '01-week/03-theory/_category_.json': folder('Theory'),
    '01-week/03-theory/01-a.md': link('A'),
    '01-week/04-wrap.md': link('Wrap'),
    '02-more/01-b.md': link('B'),
  });
  await course.run('push');
  const module = course.state().modules['01-week'];
  await createModuleItem(4242, module.canvas_module_id, {
    title: 'New',
    type: 'ExternalUrl',
    externalUrl: 'https://example.com/New',
    position: 4,
    indent: 1,
  });
  const idOf = (itemPath) => module.items[itemPath].module_item_id;
  return { course, moduleId: module.canvas_module_id, idOf };
}

const sent = (course) =>
  course.canvas.writes().map(({ method, url }) => `${method} ${url}`);

/** The run after it finds nothing to write on either side. */
async function settles(course, name, options) {
  const before = course.entries('01-week');
  const state = JSON.stringify(course.state().modules);
  await course.run(name, options);
  assert.deepEqual(sent(course), []);
  assert.deepEqual(course.entries('01-week'), before);
  assert.equal(JSON.stringify(course.state().modules), state);
}

describe('a subfolder deleted here that Canvas has a new item under', () => {
  for (const name of ['sync', 'pull']) {
    it(`comes back in a ${name} where it was, without what was in it`, async (t) => {
      const { course } = await addedUnderTheory(t);
      course.remove('01-week/03-theory');
      await course.run(name);

      assert.deepEqual(course.entries('01-week'), [
        '01-intro.md',
        '03-theory',
        '04-wrap.md',
        '_category_.json',
      ]);
      const inside = course.entries('01-week/03-theory');
      assert.equal(inside.length, 2);
      assert.match(inside[0], /-new\.md$/);
      assert.match(
        course.read('01-week/03-theory/_category_.json'),
        /"label": "Theory"/,
      );
      assert.deepEqual(sent(course), []);
      await settles(course, name);
    });
  }

  it('keeps its header in a prune, which takes only the item deleted here', async (t) => {
    const { course, moduleId, idOf } = await addedUnderTheory(t);
    const gone = idOf('01-week/03-theory/01-a.md');
    course.remove('01-week/03-theory');
    await course.run('sync', { pruneCanvas: true });

    assert.deepEqual(sent(course), [
      `DELETE https://canvas.example.com/api/v1/courses/4242/modules/${moduleId}/items/${gone}`,
    ]);
    assert.deepEqual(course.canvas.titles(moduleId), [
      'Intro',
      'Theory',
      'New',
      'Wrap',
    ]);
    await settles(course, 'sync', { pruneCanvas: true });
  });

  it('comes back when the whole module was deleted here', async (t) => {
    const { course } = await addedUnderTheory(t);
    course.remove('01-week');
    await course.run('sync');

    assert.equal(course.has('01-week/03-theory/_category_.json'), true);
    await settles(course, 'sync');
  });

  it('stays away in a push, which writes nothing here', async (t) => {
    const { course } = await addedUnderTheory(t);
    course.remove('01-week/03-theory');
    await course.run('push');

    assert.equal(course.has('01-week/03-theory'), false);
  });
});
