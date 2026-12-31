const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * The same bytes uploaded over a locked file open it, and the run locks it in
 * the next request. When Canvas refuses that one the file is open, and nothing
 * but the sync state can say so: `pending_locks` has it from before the upload
 * until the file is locked, or until the author publishes it.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DOCX = '01-start/_files/course.docx';
const BASICS = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';
const FILE_PUT = /\/files\/\d+$/;

const page = (text) =>
  `---\ntitle: Basics\npublished: true\n---\n\n[The course](_files/course.docx).${text}\n`;
const wrapper = (published) =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/course.docx\n` +
  `published: ${published}\n---\n`;
const category = (label, position) =>
  JSON.stringify({ label, position, customProps: { published: true } });

const TREE = {
  '01-start/_category_.json': category('Start', 1),
  [BASICS]: page(''),
  [DOCX]: 'v1',
  '02-next/_category_.json': category('Next', 2),
  '02-next/01-more.md': '---\ntitle: More\npublished: true\n---\n\nMore.\n',
};

const LATE =
  /Locked on Canvas after all[^\n]*\n {2}- 01-start\/_files\/course\.docx/;
const WOULD =
  /Would lock on Canvas after all[^\n]*\n {2}- 01-start\/_files\/course\.docx/;

/** What a preview says of the time until a run locks the file. */
const OPEN_NOW =
  /students can open it now\. The run would lock it; until then, lock it in the Files area/;

const fileId = (course) => course.state().files[DOCX].canvas_file_id;
const isOpen = (course, id = fileId(course)) =>
  course.canvas.file(id).published !== false;
const locks = (course) =>
  course.canvas
    .writes()
    .filter(({ method, url }) => method === 'PUT' && FILE_PUT.test(url))
    .map(({ url, body }) => [Number(url.split('/').pop()), body]);

/**
 * A file somebody locked, whose row the state lost, so that the next push sends
 * the same bytes, as Canvas does not give the file to compare them; and Canvas
 * refuses to lock it again.
 */
async function refused(t, tree = TREE) {
  const course = filesCourse(t, tree);
  await course.run('push');
  course.canvas.refuseDownloads();
  const id = fileId(course);
  course.canvas.file(id).published = false;
  const state = course.state();
  delete state.files[DOCX];
  course.setState(state);
  course.write(BASICS, page(' Changed.'));
  course.canvas.failNext('PUT', FILE_PUT);
  const out = await course.run('push');
  assert.equal(process.exitCode, 1);
  assert.ok(isOpen(course, id), 'the upload opened it');
  process.exitCode = 0;
  return { course, id, out };
}

describe('a lock that Canvas refused after an upload', () => {
  for (const command of ['push', 'sync']) {
    it(`is set by the next ${command}, which says so`, async (t) => {
      const { course, id, out } = await refused(t);
      assert.match(out, /The next `push` or `sync` locks it/);

      const dry = await course.run(command, { dryRun: true });
      assert.deepEqual(course.canvas.writes(), []);
      assert.match(dry, WOULD);
      assert.match(dry, OPEN_NOW);

      const again = await course.run(command);
      assert.deepEqual(locks(course), [[id, { locked: true }]]);
      assert.ok(!isOpen(course, id));
      assert.match(again, LATE);
      assert.doesNotMatch(again, /students can open/);
      assert.equal(process.exitCode, 0);
      assert.equal(course.state().pending_locks, undefined);

      const after = await course.run(command);
      assert.deepEqual(course.canvas.writes(), []);
      assert.doesNotMatch(after, /Locked on Canvas/);
    });
  }

  it('is set by a push for another module alone', async (t) => {
    const { course, id } = await refused(t);
    assert.match(await course.run('push', { module: '02-next' }), LATE);
    assert.ok(!isOpen(course, id));
  });

  it('is announced by a status and left by a pull', async (t) => {
    const { course, id } = await refused(t);
    const status = await course.run('status');
    assert.match(status, WOULD);
    assert.match(status, OPEN_NOW);
    await course.run('pull');
    assert.deepEqual(course.canvas.writes(), []);
    assert.ok(isOpen(course, id));
    assert.match(await course.run('push'), LATE);
  });

  it('is tried again when Canvas refuses a second time', async (t) => {
    const { course, id } = await refused(t);
    course.canvas.failNext('PUT', FILE_PUT);
    const out = await course.run('push');
    assert.equal(process.exitCode, 1);
    assert.match(
      out,
      /course\.docx is open on Canvas as file \d+\. An earlier run was to lock/,
    );
    assert.doesNotMatch(out, /Locked on Canvas after all/);

    process.exitCode = 0;
    assert.match(await course.run('push'), LATE);
    assert.ok(!isOpen(course, id));
  });

  it('is set after an upload in the run that was refused it again', async (t) => {
    const { course } = await refused(t);
    course.write(DOCX, 'v2');
    course.canvas.failNext('PUT', FILE_PUT);
    await course.run('push');
    assert.equal(process.exitCode, 1);
    assert.deepEqual(course.shown('basics'), ['v2']);
    assert.ok(!isOpen(course), 'its new contents are not open either');
    assert.equal(course.state().pending_locks, undefined);
  });

  it('is over when somebody locked the file in the meantime', async (t) => {
    const { course, id } = await refused(t);
    course.canvas.file(id).published = false;
    const out = await course.run('push');
    assert.deepEqual(locks(course), []);
    assert.doesNotMatch(out, /Locked on Canvas after all/);
    assert.equal(course.state().pending_locks, undefined);
  });

  it('is over when the file is gone', async (t) => {
    const { course, id } = await refused(t);
    course.canvas.dropFile(id);
    await course.run('push');
    assert.equal(course.state().pending_locks, undefined);
    assert.equal(process.exitCode, 0);
  });

  it('is over when the author publishes a file item on the file', async (t) => {
    const { course, id } = await refused(t);
    course.write(ITEM, wrapper(true));
    const out = await course.run('push');
    assert.ok(isOpen(course, id));
    assert.doesNotMatch(out, /Locked on Canvas after all/);
    assert.equal(course.state().pending_locks, undefined);
    await course.run('push');
    assert.ok(isOpen(course, id));
  });

  it('is set for an unpublished file item in the same run', async (t) => {
    const { course, id } = await refused(t);
    course.write(ITEM, wrapper(false));
    await course.run('push');
    assert.ok(!isOpen(course, id));
    assert.equal(course.state().pending_locks, undefined);
  });
});

describe('a lock that is set for an earlier run and taken off again', () => {
  const FIRST = '01-start/_files/first.docx';
  const MOVED = '01-start/00-moved.md';
  const moved = (ref, published) =>
    wrapper(published).replace('course', ref).replace('Word', 'Moved');
  const onlyText = page('').replace(/\[.*/, 'x');

  /** An unpublished item on a file that is open, and still to be locked. */
  async function open(t, { basics = onlyText, before = false } = {}) {
    const course = filesCourse(t, {
      ...TREE,
      [BASICS]: basics,
      [FIRST]: 'first',
      [MOVED]: moved('first', before),
      [ITEM]: wrapper(false),
    });
    await course.run('push');
    const { canvas_id: id } = course.state().modules['01-start'].items[ITEM];
    course.canvas.file(id).published = true;
    course.setState({
      ...course.state(),
      pending_locks: { [id]: 'course.docx' },
    });
    // Its file here is gone, so nothing says which binary the file was for.
    course.remove(ITEM);
    return { course, id };
  }

  for (const [what, before] of [
    ['published in the same edit', false],
    ['published as it was', true],
  ]) {
    it(`is not named when a moved item opens the file, ${what}`, async (t) => {
      const { course, id } = await open(t, { before });
      course.write(MOVED, moved('course', true));
      const out = await course.run('push', { pruneCanvas: true });
      assert.ok(isOpen(course, id));
      assert.doesNotMatch(out, /Locked on Canvas after all|This run locked/);
      assert.equal(course.state().pending_locks, undefined);
      assert.equal(process.exitCode, 0);
    });

    it(`stays set while its item is on Canvas, for one ${what}`, async (t) => {
      const { course, id } = await open(t, { before });
      course.write(MOVED, moved('course', true));
      const out = await course.run('push');
      assert.ok(!isOpen(course, id));
      assert.match(
        out,
        /00-moved\.md is on it now, and [^\n]*02-word\.md closes it/,
      );
      assert.equal(course.state().pending_locks, undefined);
      assert.equal(process.exitCode, 0);
    });
  }

  it('is not named when the file has new contents by then', async (t) => {
    const { course, id } = await open(t);
    course.write(MOVED, moved('course', true));
    course.write(DOCX, 'v2');
    const out = await course.run('push', { pruneCanvas: true });
    const { canvas_id: now } = course.state().modules['01-start'].items[MOVED];
    assert.notEqual(now, id);
    assert.ok(isOpen(course, now));
    assert.doesNotMatch(out, /Locked on Canvas after all|This run locked/);
  });

  it('is not named when the run unlocks the file for a page', async (t) => {
    const { course, id } = await open(t, { basics: page('') });
    const out = await course.run('push', { pruneCanvas: true });
    assert.ok(isOpen(course, id));
    assert.match(out, /Unlocked on Canvas/);
    assert.doesNotMatch(out, /Locked on Canvas after all|This run locked/);
  });

  it('is named when the file stays locked', async (t) => {
    const { course, id } = await open(t);
    const out = await course.run('push');
    assert.ok(!isOpen(course, id));
    assert.match(out, /Locked on Canvas after all/);
  });
});

describe('the lock of an unpublished file item that Canvas refused', () => {
  it('is over when the author publishes a new file item on the file', async (t) => {
    // No page links the binary, so only the row of the item names the file.
    const course = filesCourse(t, {
      ...TREE,
      [BASICS]: page('').replace(/\[.*/, 'x'),
      [ITEM]: wrapper(false),
    });
    await course.run('push');
    const row = course.state().modules['01-start'].items[ITEM];
    const id = row.canvas_id;
    // Somebody deleted its module item, so nothing on Canvas is on the file.
    course.canvas.dropItem(row.module_item_id);
    course.canvas.file(id).published = true;
    course.setState({
      ...course.state(),
      pending_locks: { [id]: 'course.docx' },
    });
    course.write(
      '02-next/02-word.md',
      wrapper(true).replace('_files', '../01-start/_files'),
    );

    const out = await course.run('push');
    assert.ok(isOpen(course, id));
    assert.equal(course.state().pending_locks, undefined);
    assert.doesNotMatch(out, /Locked on Canvas after all/);
    // The run opened it, for the new item.
    assert.doesNotMatch(out, /Open on Canvas with an unpublished file item/);
    assert.equal(process.exitCode, 0);
  });

  it('is set by a push for another module alone', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      [BASICS]: page('').replace(/\[.*/, 'x'),
    });
    await course.run('push');
    course.write(ITEM, wrapper(false));
    course.canvas.failNext('PUT', FILE_PUT);
    await course.run('push');
    const { canvas_id: id } = course.state().modules['01-start'].items[ITEM];
    assert.ok(isOpen(course, id));
    assert.match(await course.run('push', { module: '02-next' }), LATE);
    assert.ok(!isOpen(course, id));

    await course.run('push');
    assert.ok(!isOpen(course, id));
    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
  });
});

describe('the mark of a lock to set again', () => {
  it('is in the sync state before the upload, and gone after it', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const id = fileId(course);
    course.canvas.file(id).published = false;
    const state = course.state();
    delete state.files[DOCX];
    course.setState(state);
    course.write(BASICS, page(' Changed.'));
    course.canvas.refuseDownloads();
    let during;
    course.canvas.onUpload(() => {
      during = course.state().pending_locks;
    });
    await course.run('push');
    assert.deepEqual(during, { [id]: 'course.docx' });
    assert.equal(course.state().pending_locks, undefined);
    assert.ok(!isOpen(course, id));
  });

  it('goes when the upload failed and the file is still locked', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const id = fileId(course);
    course.canvas.file(id).published = false;
    course.write(DOCX, 'v2');
    course.canvas.failNext('POST', /\/upload\?/);
    await course.run('push');
    assert.equal(process.exitCode, 1);
    assert.equal(course.state().pending_locks, undefined);
  });

  it('is not made for a file that is open', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write(DOCX, 'v2');
    let during;
    course.canvas.onUpload(() => {
      during = course.state();
    });
    await course.run('push');
    assert.ok(during);
    assert.equal(during.pending_locks, undefined);
  });

  it('is refused in the sync state when it is no list of files', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    for (const bad of [[], { 'not-an-id': 'x' }, { 7000: 5 }]) {
      course.setState({ ...course.state(), pending_locks: bad });
      const out = await course.run('push').catch((err) => err.message);
      assert.match(out, /pending_locks/);
      const state = course.state();
      delete state.pending_locks;
      course.setState(state);
    }
  });
});
