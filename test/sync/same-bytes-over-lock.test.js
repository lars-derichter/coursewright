const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A binary that goes to a file somebody locked on Canvas, with the same bytes in
 * it and nothing here that says so. Canvas opens a file for the same bytes, and
 * the lock came back a request later: `b8.docx` was open for 0.663 s in the run
 * on a real course of 27 December 2026 (`p8-g5-p2-push`). The run knows by then
 * that a locked file is there, from the list it reads before such an upload, so
 * it compares the bytes and sends nothing.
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
const FIRST = '01-start/_files/first.docx';

const page = (text) => `---\ntitle: Basics\npublished: true\n---\n\n${text}\n`;
const LINKING = page('[The course](_files/course.docx).');
const wrapper = (published, name = 'course') =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/${name}.docx\n` +
  `published: ${published}\n---\n`;
const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [PAGE]: page('Text'),
};

const itemRow = (course) => course.state().modules['01-start'].items[ITEM];
const downloads = (course) => course.canvas.count('GET', /\/download\//);
const lists = (course) =>
  course.canvas.count('GET', /\/courses\/4242\/files(?:\?|$)/);
const written = (course) =>
  course.canvas
    .writes()
    .map(
      ({ method, url }) =>
        `${method} ${new URL(url).pathname.replace(/^.*\/4242/, '')}`,
    );

/** A colleague's locked file with `bytes`, where `ours` goes from here. */
async function withTheirs(t, bytes, change, tree = TREE) {
  const course = filesCourse(t, tree);
  await course.run('push');
  const { id } = course.canvas.addFile({
    folder: '01-start/_files',
    name: 'course.docx',
    bytes,
    published: false,
  });
  course.write(DOCX, 'ours');
  change(course);
  return { course, id };
}

/** Whether the file is locked, before each write that Canvas gets. */
function watchLock(course, id) {
  const seen = [];
  const live = global.fetch;
  mock.method(global, 'fetch', async (url, init) => {
    const answer = await live(url, init);
    seen.push(course.canvas.file(id).published === false);
    return answer;
  });
  return seen;
}

const SENDERS = {
  'a page that comes to link it': (course) => course.write(PAGE, LINKING),
  'a new published file item': (course) => course.write(ITEM, wrapper(true)),
};

describe('the bytes of a file that somebody locked on Canvas', () => {
  for (const [what, change] of Object.entries(SENDERS)) {
    for (const command of ['push', 'sync']) {
      it(`do not go up again for ${what} in a ${command}`, async (t) => {
        const { course, id } = await withTheirs(t, 'ours', change);
        const locked = watchLock(course, id);
        const out = await course.run(command);
        assert.equal(process.exitCode, 0, out);
        assert.ok(locked.length > 0 && locked.every(Boolean), 'never open');
        assert.equal(course.canvas.uploads.length, 0);
        assert.deepEqual(
          written(course).filter((each) => /files|upload/.test(each)),
          [],
        );
        assert.equal(downloads(course), 1);
        assert.match(out, /Locked on Canvas, and left locked/);
        assert.match(out, new RegExp(`course\\.docx \\(Canvas file ${id}\\)`));

        await course.run(command);
        assert.equal(downloads(course), 0);
        assert.deepEqual(course.canvas.uploads, []);
      });
    }

    for (const [bytes, asked] of [
      ['them', 1],
      ['theirs', 0],
    ]) {
      it(`go up for ${what} over ${bytes}, compared ${asked} times`, async (t) => {
        const { course, id } = await withTheirs(t, bytes, change);
        const out = await course.run('push');
        assert.equal(process.exitCode, 0, out);
        assert.deepEqual(
          course.canvas.uploads.map(({ open }) => open),
          [false],
        );
        assert.equal(downloads(course), asked);
        assert.equal(course.canvas.file(id).bytes.toString(), 'ours');
        assert.equal(course.canvas.file(id).published, false);
      });
    }

    it(`go up for ${what} when the file cannot be read`, async (t) => {
      const { course, id } = await withTheirs(t, 'ours', change);
      const live = global.fetch;
      mock.method(global, 'fetch', (url, init) =>
        /\/download\//.test(url)
          ? Promise.reject(new TypeError('fetch failed'))
          : live(url, init),
      );
      const out = await course.run('push');
      assert.equal(process.exitCode, 0, out);
      assert.equal(course.canvas.uploads.length, 1);
      assert.equal(course.canvas.file(id).published, false);
    });
  }

  it('do not go up again when the state lost the row of the item', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      [ITEM]: wrapper(true),
      [DOCX]: 'ours',
    });
    await course.run('push');
    const state = course.state();
    const { canvas_id: id } = state.modules['01-start'].items[ITEM];
    course.canvas.file(id).published = false;
    // As after a pull request that took the hashes of another branch.
    Object.assign(state.modules['01-start'].items[ITEM], {
      local_hash: 'other',
      canvas_updated_at: 'other',
    });
    course.setState(state);
    const locked = watchLock(course, id);
    await course.run('push');
    assert.equal(downloads(course), 1);
    assert.deepEqual(course.canvas.uploads, []);
    assert.ok(locked.every(Boolean));
  });

  it('cost a run nothing over an open file', async (t) => {
    const { course, id } = await withTheirs(
      t,
      'ours',
      SENDERS['a page that comes to link it'],
    );
    course.canvas.file(id).published = true;
    await course.run('push');
    assert.equal(downloads(course), 0);
    assert.equal(course.canvas.uploads.length, 1);
  });

  // No window is left for such an item either. It closes its file whatever
  // that was, and asks all the same what is in the place: the same bytes would
  // open a locked file from the upload to the lock after it (decision 60).
  for (const command of ['push', 'sync']) {
    it(`do not go up for a new unpublished file item in a ${command}, which reads the list first`, async (t) => {
      const { course, id } = await withTheirs(t, 'ours', (each) =>
        each.write(ITEM, wrapper(false)),
      );
      const locked = watchLock(course, id);
      const out = await course.run(command);
      assert.equal(process.exitCode, 0, out);
      assert.equal(lists(course), 1);
      assert.equal(downloads(course), 1);
      assert.ok(locked.length > 0 && locked.every(Boolean), 'never open');
      assert.deepEqual(course.canvas.uploads, []);
      assert.deepEqual(
        written(course).filter((each) => /files|upload/.test(each)),
        [],
      );
      const row = course.state().modules['01-start'].items[ITEM];
      assert.equal(row.canvas_id, id);
      assert.equal(row.published, false);
      assert.equal(course.canvas.file(id).published, false);
    });
  }

  it('are looked for by a preview as well, which names the file that is there', async (t) => {
    const { course, id } = await withTheirs(t, 'ours', (each) =>
      each.write(ITEM, wrapper(false)),
    );
    course.write(PAGE, LINKING);
    const line = `  - ${DOCX} (Canvas file ${id}), on ${PAGE}; ${ITEM} `;
    const over = ', and the contents here would go over it if it has others';
    for (const [command, flags, words] of [
      ['push', { dryRun: true }, `closes it${over}`],
      ['status', {}, `closes it${over}`],
      ['push', {}, 'closes it'],
    ]) {
      course.canvas.reset();
      const out = await course.run(command, flags);
      assert.equal(lists(course), 1);
      // The run alone compares the two.
      assert.equal(
        downloads(course),
        flags.dryRun || command === 'status' ? 0 : 1,
      );
      assert.ok(out.split('\n').includes(line + words), out);
    }
    assert.deepEqual(course.canvas.uploads, []);
  });

  it('go up over other bytes for such an item, in a file that is never open', async (t) => {
    const { course, id } = await withTheirs(t, 'theirs', (each) =>
      each.write(ITEM, wrapper(false)),
    );
    const locked = watchLock(course, id);
    const out = await course.run('push');
    assert.equal(process.exitCode, 0, out);
    assert.equal(lists(course), 1);
    assert.deepEqual(
      course.canvas.uploads.map(({ open }) => open),
      [false],
    );
    assert.ok(locked.every(Boolean), 'never open');
  });

  it('are not sent for such an item while Canvas will not list the files', async (t) => {
    // Whether a locked file with these bytes is there cannot be known then.
    const { course, id } = await withTheirs(t, 'ours', (each) =>
      each.write(ITEM, wrapper(false)),
    );
    course.canvas.failList('files');
    const preview = await course.run('push', { dryRun: true });
    assert.match(
      preview,
      /Whether 01-start\/_files\/course\.docx is locked on Canvas could not be asked/,
    );
    const out = await course.run('push');
    assert.equal(process.exitCode, 1);
    assert.match(out, /would not list the files of the\s+course/);
    assert.deepEqual(course.canvas.uploads, []);
    assert.equal(course.canvas.file(id).published, false);
  });

  // One that has a row and goes to another binary has the same window (decision
  // 72), also when somebody opened and renamed the file it leaves.
  const AT_FIRST = {
    ...TREE,
    [ITEM]: wrapper(false, 'first'),
    [FIRST]: 'first',
  };
  const leavesOpened = (course) =>
    Object.assign(course.canvas.file(itemRow(course).canvas_id), {
      name: 'renamed.docx',
      published: true,
    });
  for (const [what, before] of [
    ['an unpublished item that goes to another file', () => {}],
    ['one whose file somebody opened and renamed', leavesOpened],
  ]) {
    const goesThere = (t, bytes) =>
      withTheirs(
        t,
        bytes,
        (course) => {
          before(course);
          course.write(ITEM, wrapper(false));
        },
        AT_FIRST,
      );
    for (const command of ['push', 'sync']) {
      it(`do not go up in a ${command} for ${what}`, async (t) => {
        const { course, id } = await goesThere(t, 'ours');
        await course.run(command, { dryRun: true });
        assert.equal(lists(course), 1);
        assert.equal(downloads(course), 0);
        const locked = watchLock(course, id);
        const out = await course.run(command);
        assert.equal(process.exitCode, 0, out);
        assert.equal(lists(course), 1);
        assert.equal(downloads(course), 1);
        assert.ok(locked.length > 0 && locked.every(Boolean), 'never open');
        assert.deepEqual(course.canvas.uploads, []);
        assert.deepEqual(
          written(course).filter((each) => /^PUT .*files|upload/.test(each)),
          [],
        );
        assert.equal(itemRow(course).canvas_id, id);
        assert.equal(itemRow(course).published, false);
      });
    }

    it(`go up over other bytes for ${what}, in a file that is never open`, async (t) => {
      const { course, id } = await goesThere(t, 'theirs');
      const locked = watchLock(course, id);
      const out = await course.run('push');
      assert.equal(process.exitCode, 0, out);
      assert.equal(lists(course), 1);
      assert.equal(course.canvas.uploads.at(-1).open, false);
      assert.ok(locked.every(Boolean), 'never open');
    });

    it(`are not sent for ${what} while Canvas will not list the files`, async (t) => {
      const { course, id } = await goesThere(t, 'ours');
      const { canvas_id: had } = itemRow(course);
      course.canvas.failList('files');
      const preview = await course.run('push', { dryRun: true });
      assert.match(
        preview,
        /course\.docx is locked on Canvas could not be asked/,
      );
      const out = await course.run('push');
      assert.equal(process.exitCode, 1);
      assert.match(out, /would not list the files of the\s+course/);
      assert.deepEqual(course.canvas.uploads, []);
      assert.equal(itemRow(course).canvas_id, had);
      assert.equal(course.canvas.file(id).published, false);
    });
  }

  it('do not for such an item once the run has read the list', async (t) => {
    // The page asks for the list, for a file of its own.
    const { course, id } = await withTheirs(t, 'ours', (each) => {
      each.write(ITEM, wrapper(false));
      each.write('01-start/_files/new.png', 'new');
      each.write(PAGE, page('![New](_files/new.png)'));
      each.write('01-start/03-later.md', wrapper(true, 'later'));
      each.write('01-start/_files/later.docx', 'later');
      each.move(ITEM, '01-start/04-word.md');
    });
    const locked = watchLock(course, id);
    const out = await course.run('push');
    assert.equal(process.exitCode, 0, out);
    assert.equal(lists(course), 1);
    assert.ok(locked.every(Boolean));
    assert.deepEqual(course.canvas.uploads.map(({ name }) => name).sort(), [
      'later.docx',
      'new.png',
    ]);
  });
});
