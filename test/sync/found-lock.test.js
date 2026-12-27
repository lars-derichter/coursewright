const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * Whose lock the file of an unpublished file item has. A `sync` writes
 * `published: false` into an item whose file somebody locked in Canvas, and the
 * row then read like that of an item the author unpublished: a run that took
 * the item off opened the file that a colleague had closed (5.14 of the live run
 * of parts 7b and 7c, from reading).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-start/01-page.md';
const ITEM = '01-start/02-word.md';
const OTHER = '01-start/03-other.md';
const FIRST = '01-start/_files/a.docx';
const SECOND = '01-start/_files/b.docx';
const page = (ref) =>
  `---\ntitle: Page\npublished: true\n---\n\n[x](_files/${ref}.docx)\n`;
const wrapper = (ref, published, title = 'Word') =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${ref}.docx\n` +
  `published: ${published}\n---\n`;
const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [PAGE]: page('b'),
  [ITEM]: wrapper('a', true),
  [FIRST]: 'a',
  [SECOND]: 'b',
};

const rowOf = (course, item = ITEM) =>
  course.state().modules['01-start'].items[item];
const isOpen = (course, id) => course.canvas.file(id).published !== false;
const unlocks = (course) =>
  course.canvas.writes().filter(({ body }) => body?.locked === false);

/** What takes the item off its file. */
const REMOVALS = [
  ['is pruned', (course, item) => course.remove(item)],
  [
    'goes to another file',
    (course, item) => {
      course.write('01-start/_files/c.docx', 'c');
      course.write(item, wrapper('c', false));
    },
  ],
  [
    'was deleted in Canvas',
    (course, item) => {
      course.canvas.dropItem(rowOf(course, item).module_item_id);
      course.remove(item);
    },
  ],
];

async function staysClosed(course, id, take, item = ITEM) {
  take(course, item);
  const out = await course.run('push', { pruneCanvas: true });
  assert.deepEqual(unlocks(course), []);
  assert.ok(!isOpen(course, id));
  assert.match(out, /Locked on Canvas before this run, and left locked/);
  assert.match(out, new RegExp(`\\(Canvas file ${id}\\)`));
  assert.equal(process.exitCode, 0);
}

describe('a file somebody locked in Canvas under a file item a sync unpublished', () => {
  for (const [how, take] of REMOVALS) {
    it(`stays locked when the item came to it and ${how}`, async (t) => {
      const course = filesCourse(t, TREE);
      await course.run('push');
      const { canvas_file_id: id } = course.state().files[SECOND];
      course.canvas.file(id).published = false;
      course.write(ITEM, wrapper('b', true));
      await course.run('sync');
      assert.match(course.read(ITEM), /published: false/);
      assert.equal(rowOf(course).canvas_id, id);
      assert.equal(rowOf(course).lock_found, true);
      await course.run('sync');
      assert.deepEqual(course.canvas.writes(), []);
      assert.equal(rowOf(course).lock_found, true);
      await staysClosed(course, id, take);
    });

    it(`stays locked when the item was on it and ${how}`, async (t) => {
      const course = filesCourse(t, { ...TREE, [PAGE]: page('a') });
      await course.run('push');
      const { canvas_id: id } = rowOf(course);
      course.canvas.file(id).published = false;
      await course.run('pull');
      assert.match(course.read(ITEM), /published: false/);
      assert.equal(rowOf(course).lock_found, true);
      await staysClosed(course, id, take);
    });

    it(`stays locked when an unpublished item came to it and ${how}`, async (t) => {
      const course = filesCourse(t, TREE);
      await course.run('push');
      const { canvas_file_id: id } = course.state().files[SECOND];
      course.canvas.file(id).published = false;
      course.write(OTHER, wrapper('b', false));
      await course.run('push');
      assert.equal(rowOf(course, OTHER).published, false);
      assert.equal(rowOf(course, OTHER).lock_found, true);
      await staysClosed(course, id, take, OTHER);
    });
  }

  it('stays locked when a published item comes to it as that one goes', async (t) => {
    const course = filesCourse(t, { ...TREE, [OTHER]: wrapper('b', true) });
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[SECOND];
    course.canvas.file(id).published = false;
    await course.run('sync');
    assert.equal(rowOf(course, OTHER).lock_found, true);
    course.remove(OTHER);
    course.write(ITEM, wrapper('b', true));
    const out = await course.run('push', { pruneCanvas: true });
    assert.ok(!isOpen(course, id));
    assert.match(out, /left locked/);
  });
});

describe('a file that an unpublished file item closed itself', () => {
  const opens = async (course, id, take, item = ITEM) => {
    assert.equal(rowOf(course, item).lock_found, undefined);
    take(course, item);
    const out = await course.run('push', { pruneCanvas: true });
    assert.equal(unlocks(course).length, 1);
    assert.ok(isOpen(course, id));
    assert.match(out, /Unlocked on Canvas/);
  };
  for (const [how, take] of REMOVALS) {
    it(`is opened when it was unpublished here and ${how}`, async (t) => {
      const course = filesCourse(t, { ...TREE, [PAGE]: page('a') });
      await course.run('push');
      const { canvas_id: id } = rowOf(course);
      course.write(ITEM, wrapper('a', false));
      await course.run('push');
      await opens(course, id, take);
    });

    it(`is opened when it was made unpublished and ${how}`, async (t) => {
      const course = filesCourse(t, { ...TREE, [OTHER]: wrapper('b', false) });
      await course.run('push');
      const { canvas_id: id } = rowOf(course, OTHER);
      await opens(course, id, take, OTHER);
    });
  }

  it('is opened again after the item was published here and unpublished', async (t) => {
    // The author's word went over the lock that was found.
    const course = filesCourse(t, { ...TREE, [PAGE]: page('a') });
    await course.run('push');
    const { canvas_id: id } = rowOf(course);
    course.canvas.file(id).published = false;
    await course.run('sync');
    course.write(ITEM, wrapper('a', true));
    await course.run('push');
    assert.ok(isOpen(course, id));
    assert.equal(rowOf(course).lock_found, undefined);
    course.write(ITEM, wrapper('a', false));
    await course.run('push');
    await opens(course, id, REMOVALS[0][1]);
  });

  it('is opened under a state that says nothing of the lock', async (t) => {
    // As one from an earlier release, which plans as it did.
    const course = filesCourse(t, { ...TREE, [PAGE]: page('a') });
    await course.run('push');
    const { canvas_id: id } = rowOf(course);
    course.canvas.file(id).published = false;
    await course.run('sync');
    const state = course.state();
    delete state.modules['01-start'].items[ITEM].lock_found;
    course.setState(state);
    await opens(course, id, REMOVALS[0][1]);
  });
});
