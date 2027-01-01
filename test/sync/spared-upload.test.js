const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * Canvas opens a file for the same bytes uploaded again, whoever locked it, and
 * the run closes it in the next request. Where the sync state says that Canvas
 * has these very bytes on that file, and Canvas's answer earlier in the run says
 * that the file is what it was then, nothing has to go up and the file is never
 * open. The sequences are those of the live run of part 7b: `p7b-g3-12-push-1`,
 * `p7b-g3-13-sync` and `p7b-g5a-rerun`.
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
const B = '01-start/_files/b.docx';
const wrapper = (ref, published = true) =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/${ref}.docx\n` +
  `published: ${published}\n---\n`;
const page = (text = 'Text') =>
  `---\ntitle: Page\npublished: true\n---\n\n${text} [b](_files/b.docx)\n`;
const tree = (published = true) => ({
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [PAGE]: page(),
  [ITEM]: wrapper('a', published),
  '01-start/_files/a.docx': 'a',
  [B]: 'b',
  '01-start/_files/c.docx': 'c',
});

const rowOf = (course) => course.state().modules['01-start'].items[ITEM];
const shaped = (calls) =>
  calls.map(({ method, url }) => {
    const { pathname } = new URL(url);
    return `${method} ${pathname.replace('/api/v1/courses/4242', '').replace('/api/v1', '')}`;
  });
const written = (course) => shaped(course.canvas.writes());
/** Whether the file is locked after each write from here on. */
function watchLock(course, id) {
  const seen = [];
  const live = global.fetch;
  mock.method(global, 'fetch', async (url, init = {}) => {
    const answer = await live(url, init);
    if ((init.method ?? 'GET') !== 'GET') {
      seen.push(course.canvas.file(id)?.published === false);
    }
    return answer;
  });
  return seen;
}

/** Everything pushed, and the file of the page as somebody left it. */
async function pushed(t, { published = true, locked = true } = {}) {
  const course = filesCourse(t, tree(published));
  await course.run('push');
  const { canvas_file_id: b } = course.state().files[B];
  if (locked) course.canvas.file(b).published = false;
  return { course, b, a: rowOf(course).canvas_id, old: rowOf(course) };
}

describe('a file item that comes to a file with these bytes', () => {
  for (const [command, published] of [
    ['push', true],
    ['sync', true],
    ['push', false],
    ['sync', false],
  ]) {
    it(`sends nothing on a ${command} with \`published: ${published}\``, async (t) => {
      const { course, b, a, old } = await pushed(t, { published });
      course.write(ITEM, wrapper('b', published));
      const locked = watchLock(course, b);
      const out = await course.run(command);
      assert.equal(process.exitCode, 0, out);
      assert.equal(rowOf(course).canvas_id, b);
      const { canvas_module_id: module } = course.state().modules['01-start'];
      // Three requests fewer: `POST /files`, `POST /upload` and the lock.
      assert.deepEqual(written(course), [
        `POST /modules/${module}/items`,
        `DELETE /modules/${module}/items/${old.module_item_id}`,
        `DELETE /files/${a}`,
      ]);
      assert.equal(course.canvas.count('GET', /\/courses\/4242\/files/), 0);
      assert.ok(
        locked.every((each) => each),
        'the file is closed throughout',
      );
      assert.match(
        out,
        published
          ? /Locked on Canvas, and left locked[^]*02-word\.md is on it now/
          : /Locked on Canvas for an unpublished[^]*02-word\.md closes it/,
      );
      await course.run('sync');
      assert.deepEqual(written(course), []);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('sends nothing for an open one either', async (t) => {
    const { course, b } = await pushed(t, { locked: false });
    course.write(ITEM, wrapper('b'));
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 0);
    assert.equal(rowOf(course).canvas_id, b);
    assert.notEqual(course.canvas.file(b).published, false);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('sends nothing after a pull brought the file down', async (t) => {
    const { course, b } = await pushed(t);
    course.setState({ ...course.state(), files: {}, modules: {} });
    course.remove(PAGE);
    course.remove(B);
    await course.run('pull');
    assert.equal(course.state().files[B].canvas_file_id, b);
    const { items } = course.state().modules['01-start'];
    const [item] = Object.entries(items).find(
      ([, row]) => row.canvas_type === 'file',
    );
    course.write(item, wrapper('b'));
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 0);
    assert.equal(course.canvas.file(b).published, false);
  });

  it('sends nothing where another file item sent them', async (t) => {
    // No page here: the row of the other item is what knows the bytes.
    const OTHER = '01-start/03-other.md';
    const course = filesCourse(t, {
      ...tree(),
      [PAGE]: '---\ntitle: Page\npublished: true\n---\n\nText\n',
      [OTHER]: wrapper('b', false).replace('Word', 'Other'),
    });
    await course.run('push');
    const { canvas_id: b } = course.state().modules['01-start'].items[OTHER];
    course.write(ITEM, wrapper('b', false));
    const locked = watchLock(course, b);
    await course.run('push');
    assert.equal(rowOf(course).canvas_id, b);
    assert.equal(course.canvas.uploads.length, 0);
    assert.ok(locked.every((each) => each));
    assert.match(await course.run('status'), /Nothing to do/);
  });
});

describe('a file item that comes to a file with other bytes, perhaps', () => {
  it('sends them when the state is of an earlier release', async (t) => {
    const { course, b } = await pushed(t);
    const state = course.state();
    delete state.files[B].canvas_updated_at;
    course.setState(state);
    course.canvas.refuseDownloads();
    course.write(ITEM, wrapper('b'));
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 1);
    assert.equal(rowOf(course).canvas_id, b);
    assert.equal(course.canvas.file(b).published, false);
  });

  it('sends them when somebody uploaded the file again', async (t) => {
    const { course, b } = await pushed(t);
    course.canvas.file(b).modified_at = '2030-01-01T00:00:00Z';
    course.canvas.refuseDownloads();
    course.write(ITEM, wrapper('b'));
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 1);
  });

  it('sends them when a file item replaced the file since', async (t) => {
    // Cut off before the page was pushed, so the row of the page names the new
    // file and has the hash of the old bytes. The author goes back to those.
    const FIRST = '01-start/00-word.md';
    const course = filesCourse(t, { ...tree(), [FIRST]: wrapper('b') });
    await course.run('push');
    const { canvas_file_id: old } = course.state().files[B];
    course.write(B, 'other');
    assert.match(
      await course.die('push', 3, {}, { lost: true }),
      /^PUT .*pages/,
    );
    const row = course.state().files[B];
    assert.notEqual(row.canvas_file_id, old);
    course.write(B, 'b');
    await course.run('push');
    const { canvas_id: id } = course.state().modules['01-start'].items[FIRST];
    assert.equal(course.canvas.file(id).bytes.toString(), 'b');
  });
});

describe('a page on a file that a pull took from Canvas', () => {
  /**
   * The file of the page and an item on it, replaced in Canvas and pulled. With
   * `behind`, the row of the page is as a pull of an earlier version left it: on
   * the file and the bytes there were.
   */
  async function replaced(t, command, published, { behind = false } = {}) {
    const course = filesCourse(t, {
      ...tree(),
      [ITEM]: wrapper('b', published),
    });
    await course.run('push');
    const before = course.state().files[B];
    const { canvas_file_id: id } = before;
    const old = course.canvas.file(id);
    const now = course.canvas.addFile({
      name: old.name,
      folder: old.folder,
      bytes: 'replaced',
      published: old.published,
    });
    course.canvas.replaceFile(id, now.id);
    course.canvas.repointFile(id, now.id);
    await course.run(command);
    assert.equal(course.read(B), 'replaced');
    assert.deepEqual(written(course), []);
    if (behind) {
      const state = course.state();
      state.files[B] = before;
      course.setState(state);
    }
    return { course, id, now };
  }

  for (const [command, next, published] of [
    ['pull', 'sync', false],
    ['pull', 'push', false],
    ['sync', 'sync', false],
    ['pull', 'sync', true],
  ]) {
    it(`sends nothing on a ${next} after a ${command}, with \`published: ${published}\``, async (t) => {
      const { course, now } = await replaced(t, command, published);
      await course.run(next);
      assert.equal(process.exitCode, 0);
      // Canvas had the page name the replacement when it came.
      assert.deepEqual(written(course), []);
      assert.deepEqual(course.shown('page'), ['replaced']);
      assert.equal(course.state().files[B].canvas_file_id, now.id);
      assert.match(await course.run('status'), /Nothing to do/);
    });

    it(`sends the page alone on a ${next} after a ${command}, with \`published: ${published}\` and its row behind`, async (t) => {
      const { course, now } = await replaced(t, command, published, {
        behind: true,
      });
      const locked = watchLock(course, now.id);
      await course.run(next);
      assert.equal(process.exitCode, 0);
      assert.equal(written(course).length, 1);
      assert.match(written(course)[0], /^PUT \/pages\//);
      assert.deepEqual(course.shown('page'), ['replaced']);
      assert.ok(locked.every((each) => each === !published));
      assert.equal(course.state().files[B].canvas_file_id, now.id);
      await course.run('sync');
      assert.deepEqual(written(course), []);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('sends the bytes when they changed here since', async (t) => {
    const { course, now } = await replaced(t, 'pull', false);
    course.write(B, 'changed');
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 1);
    const { canvas_file_id: id } = course.state().files[B];
    assert.notEqual(id, now.id);
    assert.equal(rowOf(course).canvas_id, id);
    assert.equal(course.canvas.file(id).published, false);
    assert.deepEqual(course.shown('page'), ['changed']);
  });

  it('sends them when somebody uploaded the file once more', async (t) => {
    const { course, now } = await replaced(t, 'pull', false, { behind: true });
    course.canvas.file(now.id).modified_at = '2030-01-01T00:00:00Z';
    course.canvas.refuseDownloads();
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 1);
    assert.equal(course.canvas.file(now.id).published, false);
  });
});

describe('a page whose file was renamed in Canvas', () => {
  const FIRST = '01-start/00-word.md';
  for (const command of ['push', 'sync']) {
    it(`takes the bytes an unpublished item sent before it, in a ${command}`, async (t) => {
      const course = filesCourse(t, {
        ...tree(),
        [FIRST]: wrapper('a', false),
      });
      await course.run('push');
      const { canvas_file_id: old } = course.state().files[B];
      course.canvas.file(old).name = 'renamed.docx';
      course.write(B, 'new');
      course.write(FIRST, wrapper('b', false));
      const out = await course.run(command);
      assert.equal(process.exitCode, 0, out);
      assert.equal(course.canvas.uploads.length, 1);
      const { canvas_file_id: id } = course.state().files[B];
      assert.notEqual(id, old);
      assert.equal(
        course.state().modules['01-start'].items[FIRST].canvas_id,
        id,
      );
      assert.equal(course.canvas.file(id).published, false);
      assert.deepEqual(course.shown('page'), ['new']);
      await course.run('sync');
      assert.deepEqual(written(course), []);
      assert.match(course.read(FIRST), /published: false/);
    });
  }
});

describe('a run after one that was cut off on its way to a new file', () => {
  /** A push to `c` that died as it recorded the new module item. */
  async function cutOff(t, published) {
    const course = filesCourse(t, tree(published));
    await course.run('push');
    const old = rowOf(course);
    course.write(ITEM, wrapper('c', published));
    // `POST /files`, `POST /upload`, the lock of an unpublished one, the item.
    const died = await course.die('push', published ? 3 : 4);
    assert.match(died, /^POST .*\/items$/);
    const next = rowOf(course).next_file;
    assert.ok(course.canvas.file(next));
    return { course, old, next };
  }

  for (const published of [false, true]) {
    it(`sends no bytes again for \`published: ${published}\``, async (t) => {
      const { course, old, next } = await cutOff(t, published);
      const locked = watchLock(course, next);
      const out = await course.run('push');
      assert.equal(process.exitCode, 0, out);
      const { canvas_module_id: module } = course.state().modules['01-start'];
      assert.deepEqual(written(course), [
        `DELETE /modules/${module}/items/${old.module_item_id}`,
        `DELETE /files/${old.canvas_id}`,
      ]);
      assert.ok(locked.every((each) => each === !published));
      const row = rowOf(course);
      assert.equal(row.canvas_id, next);
      assert.equal(row.published, published);
      assert.equal(row.next_file, undefined);
      assert.equal(row.next_sha256, undefined);
      await course.run('sync');
      assert.deepEqual(written(course), []);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('closes the file when somebody opened it in between', async (t) => {
    const { course, next } = await cutOff(t, false);
    course.canvas.file(next).published = true;
    await course.run('push');
    assert.equal(rowOf(course).canvas_id, next);
    assert.equal(course.canvas.file(next).published, false);
  });

  it('sends the bytes when they changed in between', async (t) => {
    const { course, next } = await cutOff(t, false);
    course.write('01-start/_files/c.docx', 'changed');
    await course.run('push');
    const { canvas_id: now } = rowOf(course);
    assert.notEqual(now, next);
    assert.equal(course.canvas.file(now).bytes.toString(), 'changed');
    assert.equal(course.canvas.file(now).published, false);
    assert.equal(rowOf(course).next_sha256, undefined);
  });
});
