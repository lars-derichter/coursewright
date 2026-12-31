const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { filesCourse } = require('../helpers/files-course');

/**
 * A file item that somebody made in Canvas, on a file the course has already,
 * comes down as a wrapper that names the binary which is here for that file. The
 * bytes of that binary are not the new item's to write: a page that shows it, or
 * another file item, has had it all along, and what the sync state keeps for
 * that one says which side changed since the last sync.
 *
 * Changed here alone, and committed, it was written over with what Canvas still
 * had: the edit was gone without a word, nothing went up, and the report said
 * "1 item updated, 1 item created". An edit that is not committed was spared by
 * the git check, and still is.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DOCX = '01-start/_files/course.docx';
const PAGE = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';
const ITEMS =
  'https://canvas.example.com/api/v1/courses/4242/modules/1000/items';

const CATEGORY = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
};
/** The binary under a page that links to it, or under a file item. */
const HOLDERS = {
  'a page': {
    ...CATEGORY,
    [PAGE]:
      '---\ntitle: Basics\npublished: true\n---\n\nSee [it](_files/course.docx)\n',
    [DOCX]: 'ours',
  },
  'a file item': {
    ...CATEGORY,
    [ITEM]:
      '---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/course.docx\n' +
      'published: true\n---\n',
    [DOCX]: 'ours',
  },
};

/** The file on Canvas that the binary is on now, by what the state says. */
function fileOf(course) {
  const state = course.state();
  const id =
    state.files[DOCX]?.canvas_file_id ??
    state.modules['01-start'].items[ITEM].canvas_id;
  return course.canvas.file(id);
}

/** The wrapper a run wrote for the item somebody made in Canvas. */
const theirs = (course) =>
  course.entries('01-start').find((name) => name.endsWith('-theirs.md'));

/** A course pushed once, and then a file item made in Canvas on its file. */
async function withTheirItem(t, holder, { published = true } = {}) {
  const course = filesCourse(t, HOLDERS[holder]);
  await course.run('push');
  const { id } = fileOf(course);
  const made = await fetch(ITEMS, {
    method: 'POST',
    body: JSON.stringify({
      module_item: { type: 'File', title: 'Theirs', content_id: id },
    }),
  });
  await fetch(`${ITEMS}/${(await made.json()).id}`, {
    method: 'PUT',
    body: JSON.stringify({ module_item: { published } }),
  });
  return { course, id };
}

const KEPT =
  /01-start\/_files\/course\.docx changed here since the last sync and not on Canvas, so it was kept/;
const OVER =
  /01-start\/_files\/course\.docx changed here since the last sync and on Canvas as well, and was written over with the file on Canvas/;

for (const holder of Object.keys(HOLDERS)) {
  describe(`a binary of ${holder}, edited here, under a new item from Canvas`, () => {
    for (const published of [true, false]) {
      it(`goes up in a sync, their item ${published ? 'open' : 'closed'}`, async (t) => {
        const { course } = await withTheirItem(t, holder, { published });
        course.write(DOCX, 'edited');
        const out = await course.run('sync');

        assert.equal(course.read(DOCX), 'edited', 'the edit is still here');
        assert.equal(fileOf(course).bytes.toString(), 'edited', 'and went up');
        assert.match(course.read(`01-start/${theirs(course)}`), /course\.docx/);
        assert.match(out, KEPT);
        // The lock is what their item says, with the new bytes under it.
        assert.equal(fileOf(course).published !== false, published);

        course.canvas.reset();
        const again = await course.run('sync');
        assert.match(again, /Everything is already in sync/);
        assert.deepEqual(course.canvas.writes(), []);
        assert.equal(process.exitCode, 0);
      });
    }

    it('stays in a pull, and the next push sends it', async (t) => {
      const { course } = await withTheirItem(t, holder);
      course.write(DOCX, 'edited');
      const out = await course.run('pull');

      assert.equal(course.read(DOCX), 'edited', 'the edit is still here');
      assert.ok(theirs(course), 'their item has a wrapper');
      assert.match(out, KEPT);
      assert.deepEqual(course.canvas.writes(), []);
      assert.equal(fileOf(course).bytes.toString(), 'ours');

      await course.run('push');
      assert.equal(fileOf(course).bytes.toString(), 'edited');
      assert.match(await course.run('sync'), /Everything is already in sync/);
      assert.equal(course.read(DOCX), 'edited');
      assert.equal(process.exitCode, 0);
    });

    it('is left by a run when the edit is not committed', async (t) => {
      const { course } = await withTheirItem(t, holder);
      course.write(DOCX, 'edited');
      const dirty = {
        available: true,
        paths: new Set([DOCX]),
        files: new Set(),
      };
      const out = await course.run('sync', { gitDirty: dirty });
      assert.equal(course.read(DOCX), 'edited');
      assert.match(out, /course\.docx holds uncommitted work/);
      assert.equal(theirs(course), undefined, 'nothing written for the item');
      assert.equal(process.exitCode, 1);
    });

    it('comes down when it changed on Canvas alone', async (t) => {
      // No upload gives other bytes under one id: this is a sync state that is
      // behind Canvas, as after a state file from another clone.
      const { course } = await withTheirItem(t, holder);
      fileOf(course).bytes = Buffer.from('theirs');
      const out = await course.run('pull');
      assert.equal(course.read(DOCX), 'theirs');
      assert.doesNotMatch(out, KEPT);
      assert.doesNotMatch(out, OVER);
    });
  });
}

describe('a binary that changed here and on Canvas, under a new item from Canvas', () => {
  /** Edited here, and other bytes under the same id on Canvas. */
  async function bothChanged(t) {
    const { course } = await withTheirItem(t, 'a page');
    fileOf(course).bytes = Buffer.from('theirs');
    course.write(DOCX, 'edited');
    return course;
  }

  it('is written over by a pull, which says so', async (t) => {
    const course = await bothChanged(t);
    const out = await course.run('pull');
    assert.equal(course.read(DOCX), 'theirs');
    assert.match(out, OVER);
  });

  it('is written over by a sync that gives a conflict to Canvas', async (t) => {
    const course = await bothChanged(t);
    const out = await course.run('sync', { conflict: 'canvas' });
    assert.equal(course.read(DOCX), 'theirs');
    assert.match(out, OVER);
  });

  it('is kept by a sync that gives a conflict to the side here', async (t) => {
    const course = await bothChanged(t);
    const out = await course.run('sync', { conflict: 'local' });
    assert.equal(course.read(DOCX), 'edited');
    assert.equal(fileOf(course).bytes.toString(), 'edited');
    assert.doesNotMatch(out, OVER);
  });

  it('goes to the newest of the two in a sync', async (t) => {
    // The fake's clock is at 1 September 2026, and the file here is of today.
    const newer = await bothChanged(t);
    await newer.run('sync');
    assert.equal(newer.read(DOCX), 'edited');
    assert.equal(fileOf(newer).bytes.toString(), 'edited');

    const older = await bothChanged(t);
    const longAgo = new Date('2020-01-01T00:00:00Z');
    fs.utimesSync(older.path(DOCX), longAgo, longAgo);
    const out = await older.run('sync');
    assert.equal(older.read(DOCX), 'theirs');
    assert.match(out, OVER);
  });

  it('is left, with the item, by a sync that was to ask', async (t) => {
    const course = await bothChanged(t);
    const out = await course.run('sync', { conflict: 'ask' });
    assert.equal(course.read(DOCX), 'edited');
    assert.equal(theirs(course), undefined, 'nothing written for the item');
    assert.match(
      out,
      /course\.docx changed here since the last sync and on Canvas as well/,
    );
    assert.match(out, /--conflict local/);
    assert.equal(process.exitCode, 1);
  });
});
