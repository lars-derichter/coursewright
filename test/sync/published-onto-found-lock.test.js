const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * An unpublished file item that has a row, pointed at another binary and set to
 * `published: true` in the same run, where a file that somebody locked is in the
 * place of that binary on Canvas. What the author says with `published: true` is
 * about the file the item was on, so the lock stays, as it does for a new item
 * and for one that was published all along. Beside the table of
 * `lock-table.test.js`, which has no publish in it.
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
const OTHER = '01-start/03-other.md';
const FIRST = '01-start/_files/first.docx';
const DOCX = '01-start/_files/course.docx';

const page = (published = true, text = 'Text') =>
  `---\ntitle: Basics\npublished: ${published}\n---\n\n${text}\n`;
const wrapper = (name, published, title = 'Word') =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${name}.docx\n` +
  `published: ${published}\n---\n`;
const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [PAGE]: page(),
  [ITEM]: wrapper('first', false),
  [FIRST]: 'first',
};

const rowOf = (course, item = ITEM) =>
  course.state().modules['01-start'].items[item];
const fileOf = (course, item = ITEM) =>
  course.canvas.file(rowOf(course, item).canvas_id);
const isOpen = (course, item = ITEM) => fileOf(course, item).published;
/** The requests that open a file, by the file or by an item on it. */
const opening = (course) =>
  course.canvas
    .writes()
    .filter(
      ({ body }) =>
        body?.locked === false || body?.module_item?.published === true,
    );

const LEFT =
  /Locked on Canvas, and left locked with a file item on it\n {2}- 01-start\/_files\/course\.docx \(Canvas file \d+\)[^;\n]*; 01-start\/02-word\.md is on it now/;
const WOULD_LEAVE =
  /Locked on Canvas, and would be left locked with a file item on it\n {2}- 01-start\/_files\/course\.docx \(Canvas file \d+\)[^;\n]*; 01-start\/02-word\.md would be on it/;

/** The course with the lock of somebody else in the place of the binary. */
async function withTheirs(t, bytes) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  const { id } = course.canvas.addFile({
    folder: '01-start/_files',
    name: 'course.docx',
    bytes,
    published: false,
  });
  course.write(DOCX, 'ours');
  course.write(ITEM, wrapper('course', true));
  return { course, id };
}

describe('an item published in the run that takes it to a locked file', () => {
  for (const command of ['push', 'sync']) {
    for (const [what, bytes] of [
      ['other contents', 'theirs'],
      ['the same contents', 'ours'],
    ]) {
      it(`leaves it locked over ${what} in a ${command}`, async (t) => {
        const { course, id } = await withTheirs(t, bytes);
        for (const preview of [
          await course.run(command, { dryRun: true }),
          await course.run('status'),
        ]) {
          assert.match(preview, WOULD_LEAVE);
          assert.doesNotMatch(preview, /\bpublished\n|marked published/);
          assert.deepEqual(course.canvas.writes(), []);
        }

        const out = await course.run(command);
        assert.equal(process.exitCode, 0);
        assert.match(out, LEFT);
        assert.doesNotMatch(out, /\d items? published/);
        assert.equal(isOpen(course), false);
        assert.deepEqual(opening(course), []);
        // Their file, with the contents of here in it, under the id Canvas gives
        // it for them. The file is never open in between.
        assert.equal(rowOf(course).canvas_id === id, bytes === 'ours');
        assert.equal(fileOf(course).bytes.toString(), 'ours');
        assert.deepEqual(
          course.canvas.uploads.filter(({ open }) => open),
          [],
        );
        assert.equal(rowOf(course).published, command === 'push');

        // A sync writes the lock here, and after a push the next one does.
        if (command === 'push') {
          assert.match(await course.run('status'), /marked unpublished/);
          await course.run('sync');
        }
        assert.match(course.read(ITEM), /published: false/);
        assert.equal(rowOf(course).published, false);
        assert.equal(rowOf(course).lock_found, true);
        await course.run('sync');
        assert.deepEqual(course.canvas.writes(), []);

        // It is the file the item is on by now, so the word of the author
        // opens it.
        course.write(ITEM, wrapper('course', true));
        await course.run('push');
        assert.equal(isOpen(course), true);
      });
    }

    it(`says after a ${command} what opens the file, and that works`, async (t) => {
      const { course } = await withTheirs(t, 'theirs');
      const out = await course.run(command);
      assert.match(out, /publish it in the Files area of the course/);
      fileOf(course).published = true;
      await course.run('sync');
      assert.match(course.read(ITEM), /published: true/);
      assert.equal(rowOf(course).published, true);
      assert.equal(isOpen(course), true);
      assert.match(await course.run('status'), /Nothing to do/);
    });

    it(`leaves the locked file of a page locked in a ${command}`, async (t) => {
      const course = filesCourse(t, {
        ...TREE,
        [PAGE]: page(true, 'See [x](_files/course.docx)'),
        [DOCX]: 'ours',
      });
      await course.run('push');
      const { canvas_file_id: id } = course.state().files[DOCX];
      course.canvas.file(id).published = false;
      course.write(ITEM, wrapper('course', true));
      assert.match(await course.run(command, { dryRun: true }), WOULD_LEAVE);
      assert.match(await course.run(command), LEFT);
      assert.equal(rowOf(course).canvas_id, id);
      assert.equal(isOpen(course), false);
    });

    it(`is still made after a ${command} that died on the way`, async (t) => {
      for (let at = 1; ; at += 1) {
        const { course } = await withTheirs(t, 'theirs');
        const died = await course.die(command, at, {});
        if (died === null) break;
        const out = await course.run(command);
        assert.equal(isOpen(course), false, `${at}: ${died}\n${out}`);
        await course.run('sync');
        assert.equal(isOpen(course), false, `${at}: ${died}`);
        await course.run('sync');
        assert.deepEqual(course.canvas.writes(), [], `${at}: ${died}`);
        mock.restoreAll();
      }
    });
  }

  it('publishes the item where nothing is in the way', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write(DOCX, 'ours');
    course.write(ITEM, wrapper('course', true));
    assert.match(
      await course.run('push', { dryRun: true }),
      /1 item published/,
    );
    assert.match(await course.run('push'), /1 item published/);
    assert.equal(isOpen(course), true);
  });

  it('publishes one that stays on a file somebody locked', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write(FIRST, 'new contents');
    course.write(ITEM, wrapper('first', true));
    assert.match(await course.run('push'), /1 item published/);
    assert.equal(isOpen(course), true);
  });

  it('opens the file with an item on it that the author publishes', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      [DOCX]: 'ours',
      [OTHER]: wrapper('course', false, 'Other'),
    });
    await course.run('push');
    course.write(ITEM, wrapper('course', true));
    course.write(OTHER, wrapper('course', true, 'Other'));
    const dry = await course.run('push', { dryRun: true });
    const out = await course.run('push');
    for (const said of [dry, out]) {
      assert.match(said, /2 items published/);
      assert.doesNotMatch(said, /left locked/);
    }
    assert.equal(isOpen(course), true);
    assert.equal(isOpen(course, OTHER), true);
    assert.equal(rowOf(course).published, true);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  for (const [what, bytes] of [
    ['the same', 'ours'],
    ['new', 'edited'],
  ]) {
    it(`opens a file the item that closed it is off, with ${what} contents`, async (t) => {
      const course = filesCourse(t, {
        ...TREE,
        [DOCX]: 'ours',
        [OTHER]: wrapper('course', false, 'Other'),
      });
      await course.run('push');
      course.write(ITEM, wrapper('course', true));
      course.remove(OTHER);
      course.write(DOCX, bytes);
      const options = { pruneCanvas: true };
      const dry = await course.run('push', { ...options, dryRun: true });
      const out = await course.run('push', options);
      for (const said of [dry, out]) {
        assert.match(said, /1 item published/);
        assert.doesNotMatch(said, /left locked/);
      }
      assert.equal(isOpen(course), true);
    });
  }

  it('opens its own file, whose lock an earlier run could not set', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write(DOCX, 'ours');
    course.write(ITEM, wrapper('course', false));
    course.canvas.failNext('PUT', /\/files\/\d+$/);
    await course.run('push');
    course.canvas.failNext(null, /./);
    process.exitCode = 0;
    course.write(ITEM, wrapper('course', true));
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.doesNotMatch(out, /left locked/);
    assert.equal(isOpen(course), true);
    assert.equal(course.state().pending_locks, undefined);
  });
});
