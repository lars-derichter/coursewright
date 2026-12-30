const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A run that ends after the upload of a file item's binary and before its item
 * is recorded: Canvas refused the lock, or the run was cut off. The row named
 * the file and not the bytes, so the next run locked the file and sent the same
 * bytes again, and Canvas opens a file for those: the file of a colleague, who
 * had locked it, was open to students a second time (`p8-g5c-cut-2` and
 * `p8-g5-s2-sync` in the run on a real course of 27 December 2026).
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
const OTHER = '01-start/_files/other.docx';
const FILE_PUT = /\/files\/\d+$/;

const page = (text = 'Text') =>
  `---\ntitle: Basics\npublished: true\n---\n\n${text}\n`;
const wrapper = (published, name = 'course') =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/${name}.docx\n` +
  `published: ${published}\n---\n`;
const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [PAGE]: page(),
};
const WRAPPED = { ...TREE, [ITEM]: wrapper(false), [DOCX]: 'v1' };

const rowOf = (course) => course.state().modules['01-start'].items[ITEM];
const theirs = (course, bytes) =>
  course.canvas.addFile({
    folder: '01-start/_files',
    name: 'course.docx',
    bytes,
    published: false,
  });

/** What is on Canvas from a first push, and what changes before the second. */
const CHANGES = {
  'a new item on a file somebody locked, with the same bytes': [
    TREE,
    (course) => {
      theirs(course, 'v2');
      course.write(DOCX, 'v2');
      course.write(ITEM, wrapper(false));
    },
  ],
  'a new item on a file somebody locked, with other bytes': [
    TREE,
    (course) => {
      theirs(course, 'v1');
      course.write(DOCX, 'v2');
      course.write(ITEM, wrapper(false));
    },
  ],
  'a new published item on a file somebody locked': [
    TREE,
    (course) => {
      theirs(course, 'v2');
      course.write(DOCX, 'v2');
      course.write(ITEM, wrapper(true));
    },
  ],
  'a new item with a new file': [
    TREE,
    (course) => {
      course.write(DOCX, 'v2');
      course.write(ITEM, wrapper(false));
    },
  ],
  'new bytes for an item': [WRAPPED, (course) => course.write(DOCX, 'v2')],
  'new bytes for a published item somebody locked': [
    { ...WRAPPED, [ITEM]: wrapper(true) },
    (course) => {
      course.canvas.file(rowOf(course).canvas_id).published = false;
      course.write(DOCX, 'v2');
    },
  ],
  'another binary for an item': [
    WRAPPED,
    (course) => {
      course.write(OTHER, 'v2');
      course.write(ITEM, wrapper(false, 'other'));
    },
  ],
  'a page that sends the binary of a new item': [
    TREE,
    (course) => {
      course.write(DOCX, 'v2');
      course.write(ITEM, wrapper(false));
      course.write(PAGE, page('[The course](_files/course.docx).'));
    },
  ],
};

/** The same course after the same change, twice if need be. */
async function changed(t, [tree, change]) {
  const course = filesCourse(t, tree);
  await course.run('push');
  assert.equal(process.exitCode, 0);
  change(course);
  return course;
}

/** Everything about the end that a run with a cut before it is to reach too. */
const endOf = (course) => {
  const { canvas_id: id, ...row } = rowOf(course);
  const { bytes, published } = course.canvas.file(id);
  return {
    says: row.published,
    lockFound: row.lock_found === true,
    bytes: bytes.toString(),
    published,
    items: course.canvas
      .items(course.state().modules['01-start'].canvas_module_id)
      .map((item) => [item.title, item.published]),
  };
};

/** The next push sends no bytes, and the file is as a run without a cut left it. */
async function finishes(course, end, what) {
  const landed = course.canvas.uploads.length > 0;
  const out = await course.run('push');
  assert.equal(process.exitCode, 0, `${what}\n${out}`);
  assert.ok(
    course.canvas.uploads.length <= (landed ? 0 : 1),
    `${what}: uploads in the next push`,
  );
  const reached = endOf(course);
  // A lock that was there when this run began may be somebody else's by now, so
  // it counts as that: the file stays closed when the item goes.
  if (what !== 'refused' && reached.lockFound)
    end = { ...end, lockFound: true };
  assert.deepEqual(reached, end, what);
  assert.equal(course.state().pending_locks, undefined, what);
  await course.run('push');
  assert.deepEqual(course.canvas.writes(), [], what);
}

describe('a run that could not lock the file of a colleague again', () => {
  for (const command of ['push', 'sync']) {
    it(`is followed by a ${command} that locks it once and sends nothing`, async (t) => {
      const course = await changed(
        t,
        CHANGES['a new item on a file somebody locked, with the same bytes'],
      );
      // The run reads the list, finds the locked file and would compare the
      // two and send nothing: only where the file cannot be read do the bytes
      // go up, and the lock after them can fail.
      course.canvas.refuseDownloads();
      course.canvas.failNext('PUT', FILE_PUT);
      await course.run('push');
      assert.equal(process.exitCode, 1);
      process.exitCode = 0;
      course.canvas.failNext(null, /./);
      course.canvas.refuseDownloads(false);
      const id = rowOf(course).canvas_id;
      const lock = `PUT /api/v1/files/${id}`;
      const written = () =>
        course.canvas
          .writes()
          .map(({ method, url }) => `${method} ${new URL(url).pathname}`);
      assert.equal(course.canvas.file(id).published, true);

      // What goes to another module and what only reads both leave it known.
      await course.run('status');
      await course.run('pull');
      assert.equal(rowOf(course).next_file, id);
      await course.run(command);
      assert.equal(process.exitCode, 0);
      const { canvas_module_id: module } = course.state().modules['01-start'];
      assert.deepEqual(written(), [
        lock,
        `POST /api/v1/courses/4242/modules/${module}/items`,
      ]);
      assert.equal(course.canvas.file(id).published, false);
      assert.equal(rowOf(course).next_file, undefined);
      assert.equal(rowOf(course).next_sha256, undefined);
    });
  }

  it('is followed by one that sends what changed here since', async (t) => {
    const course = await changed(
      t,
      CHANGES['a new item on a file somebody locked, with the same bytes'],
    );
    course.canvas.refuseDownloads();
    course.canvas.failNext('PUT', FILE_PUT);
    await course.run('push');
    assert.equal(process.exitCode, 1);
    process.exitCode = 0;
    course.canvas.failNext(null, /./);
    course.canvas.refuseDownloads(false);
    course.write(DOCX, 'v3');
    await course.run('push');
    const { bytes, published } = course.canvas.file(rowOf(course).canvas_id);
    assert.equal(bytes.toString(), 'v3');
    assert.equal(published, false);
    assert.deepEqual(
      course.canvas.uploads.map(({ open }) => open),
      [false],
      'locked first, so the other bytes are locked from the start',
    );
  });
});

describe('a push that ends after it sent the binary of a file item', () => {
  for (const [what, change] of Object.entries(CHANGES)) {
    it(`leaves the next one nothing to send: ${what}`, async (t) => {
      const whole = await changed(t, change);
      const out = await whole.run('push');
      assert.equal(process.exitCode, 0, out);
      const end = endOf(whole);

      for (const lost of [false, true]) {
        for (let at = 1; ; at += 1) {
          assert.ok(at < 20);
          const course = await changed(t, change);
          const died = await course.die('push', at, {}, { lost });
          if (died === null) break;
          const how = `${died}, number ${at}${lost ? ', lost' : ''}`;
          await finishes(course, end, how);
        }
      }
    });

    it(`and neither where Canvas refuses the lock: ${what}`, async (t) => {
      const whole = await changed(t, change);
      await whole.run('push');
      const end = endOf(whole);

      const course = await changed(t, change);
      course.canvas.failNext('PUT', FILE_PUT);
      await course.run('push');
      const refused = process.exitCode === 1;
      process.exitCode = 0;
      course.canvas.failNext(null, /./);
      if (refused) await finishes(course, end, 'refused');
    });
  }
});

describe('a page whose new file could not be locked', () => {
  /** A page on the file of an unpublished item, renamed in Canvas since. */
  async function renamedThere(t) {
    const course = filesCourse(t, {
      ...WRAPPED,
      [PAGE]: page('[The course](_files/course.docx).'),
    });
    await course.run('push');
    course.canvas.file(rowOf(course).canvas_id).name = 'handout.docx';
    course.write(DOCX, 'v2');
    return course;
  }

  it('shows it after the next push, wherever the run ended', async (t) => {
    const whole = await renamedThere(t);
    await whole.run('push');
    assert.deepEqual(whole.shown('basics'), ['v2']);
    for (const lost of [false, true]) {
      for (let at = 1; ; at += 1) {
        assert.ok(at < 20);
        const course = await renamedThere(t);
        const died = await course.die('push', at, {}, { lost });
        if (died === null) break;
        await course.run('push');
        const how = `${died}, number ${at}${lost ? ', lost' : ''}`;
        assert.equal(process.exitCode, 0, how);
        assert.deepEqual(course.shown('basics'), ['v2'], how);
        const { canvas_file_id: id } = course.state().files[DOCX];
        assert.equal(course.canvas.file(id).published, false, how);
      }
    }
  });
});
