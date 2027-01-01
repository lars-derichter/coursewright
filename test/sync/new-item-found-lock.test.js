const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A new file item that says `published: true`, whose binary goes to a file that
 * somebody put in that place on Canvas and locked. That item says that students
 * may have the file here, not that the lock of a colleague is to go: the file
 * stays locked, and the report names it and says that its contents went over the
 * ones there. A lock that an unpublished file item of the course had set is
 * the course's own, and the new item opens that file.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';
const DOCX = '01-start/_files/course.docx';

const page = (text = 'Text') =>
  `---\ntitle: Basics\npublished: true\n---\n\n${text}\n`;
const wrapper = (published, title = 'Word') =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/course.docx\n` +
  `${published === null ? '' : `published: ${published}\n`}---\n`;
const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [PAGE]: page(),
};

const rowOf = (course, item = ITEM) =>
  course.state().modules['01-start'].items[item];
const fileOf = (course) => course.canvas.file(rowOf(course).canvas_id);
const isOpen = (course) => fileOf(course).published !== false;
const publishing = (course) =>
  course.canvas
    .writes()
    .filter(
      ({ body }) =>
        body?.locked === false || body?.module_item?.published === true,
    );

/** A course on Canvas with a colleague's locked file where the binary goes. */
async function withTheirs(t, bytes, published = true) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  const { id } = course.canvas.addFile({
    folder: '01-start/_files',
    name: 'course.docx',
    bytes,
    published: false,
  });
  course.write(DOCX, 'ours');
  course.write(ITEM, wrapper(published));
  return { course, id };
}

const LEFT =
  /Locked on Canvas, and left locked with a file item on it\n {2}- 01-start\/_files\/course\.docx \(Canvas file \d+\); 01-start\/02-word\.md is on it now/;
const WOULD_LEAVE =
  /Locked on Canvas, and would be left locked with a file item on it\n {2}- 01-start\/_files\/course\.docx \(Canvas file \d+\); 01-start\/02-word\.md would be on it/;

describe('a new published file item on a file somebody locked', () => {
  for (const command of ['push', 'sync']) {
    for (const [what, bytes] of [
      ['other contents', 'theirs'],
      ['the same contents', 'ours'],
    ]) {
      it(`leaves the file locked over ${what} in a ${command}`, async (t) => {
        const { course, id } = await withTheirs(t, bytes);
        for (const preview of [
          await course.run(command, { dryRun: true }),
          await course.run('status'),
        ]) {
          assert.match(preview, WOULD_LEAVE);
        }

        const out = await course.run(command);
        assert.equal(process.exitCode, 0);
        assert.match(out, LEFT);
        assert.ok(!isOpen(course));
        assert.deepEqual(publishing(course), []);
        assert.equal(fileOf(course).bytes.toString(), 'ours');
        assert.equal(rowOf(course).canvas_id === id, bytes === 'ours');
        const says = new RegExp(
          ' is on it now, and the contents here went over it ' +
            `\\(it was Canvas file ${id}\\)\\n`,
        );
        if (bytes === 'ours') assert.doesNotMatch(out, says);
        else assert.match(out, says);

        // As for an item that goes to such a file: a sync writes the lock here,
        // and after a push the next one does.
        if (command === 'push') {
          assert.equal(rowOf(course).published, true);
          assert.match(course.read(ITEM), /published: true/);
          await course.run('sync');
        }
        assert.match(course.read(ITEM), /published: false/);
        assert.equal(rowOf(course).published, false);
        assert.equal(rowOf(course).lock_found, true);
        assert.ok(!isOpen(course));
        await course.run('sync');
        assert.deepEqual(course.canvas.writes(), []);

        // And then the word of the author opens it.
        course.write(ITEM, wrapper(true));
        await course.run('push');
        assert.ok(isOpen(course));
        assert.equal(rowOf(course).lock_found, undefined);
      });
    }
  }

  it('leaves a file locked for an item that does not say', async (t) => {
    const { course } = await withTheirs(t, 'ours', null);
    await course.run('push');
    assert.ok(!isOpen(course));
  });

  it('leaves it locked when the module item is made after a cut', async (t) => {
    const { course } = await withTheirs(t, 'theirs');
    let at = 1;
    while (!/\/items$/.test(await course.die('push', at, {}, { lost: true }))) {
      at += 1;
    }
    assert.equal(rowOf(course).module_item_id, undefined);
    assert.match(await course.run('push'), LEFT);
    assert.ok(!isOpen(course));
  });

  it('opens it with another item the author publishes in that run', async (t) => {
    const { course } = await withTheirs(t, 'theirs');
    await course.run('sync');
    course.write(ITEM, wrapper(true));
    course.write('01-start/03-more.md', wrapper(true, 'More'));
    const out = await course.run('push');
    assert.ok(isOpen(course));
    assert.doesNotMatch(out, /left locked/);
  });
});

describe('a new published file item on a file this course had closed', () => {
  it('opens it when the item that closed it goes', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      [DOCX]: 'ours',
      [ITEM]: wrapper(false),
    });
    await course.run('push');
    assert.ok(!isOpen(course));
    course.remove(ITEM);
    course.write('01-start/03-more.md', wrapper(true, 'More'));
    for (const command of [{ pruneCanvas: true }]) {
      const out = await course.run('push', command);
      assert.doesNotMatch(out, /left locked/);
    }
    const { canvas_id: id } = rowOf(course, '01-start/03-more.md');
    assert.ok(course.canvas.file(id).published !== false);
  });
});
