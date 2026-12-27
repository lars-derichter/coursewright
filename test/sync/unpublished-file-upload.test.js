const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { fakeResponse } = require('../helpers/canvas-mock');
const { filesCourse } = require('../helpers/files-course');

/**
 * Canvas opens a new upload to students. The file of an unpublished file item is
 * therefore locked in the request after its upload, before a module item is made
 * or changed for it. The module item reads as unpublished by itself then, so it
 * takes no request for that.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DOCX = '01-start/_files/course.docx';
const HANDOUT = '01-start/_files/handout.docx';
const PAGE = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';
/** A page that goes before the file item, and is new when the item is. */
const FIRST = '01-start/00-first.md';

const page = (ref, title = 'Basics') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n[The course](${ref}).\n`;
const wrapper = (published, ref = '_files/course.docx') =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: ${ref}\n` +
  `published: ${published}\n---\n`;
const category = (props) =>
  `${JSON.stringify({ label: 'Start', position: 1, customProps: { published: true, ...props } })}\n`;

const EMPTY = {
  '01-start/_category_.json': category(),
  [PAGE]: '---\ntitle: Basics\npublished: true\n---\n\nText.\n',
};
const ALONE = { ...EMPTY, [ITEM]: wrapper(false), [DOCX]: 'v1' };

const rowOf = (course, item = ITEM) =>
  course.state().modules['01-start'].items[item];
const itemsOf = (course) =>
  course.canvas
    .items(course.state().modules['01-start'].canvas_module_id)
    .filter(({ type }) => type === 'File');
const isOpen = (course, id) => course.canvas.file(id).published !== false;

/** Every write of the last run, in order, with what a PUT on a file said. */
const written = (course) =>
  course.canvas.writes().map(({ method, url, body }) => {
    const path = new URL(url).pathname.replace('/api/v1', '');
    const said = /^\/files\/\d+$/.test(path) && body;
    return `${method} ${path.replace('/courses/4242', '')}${said ? ` ${JSON.stringify(body)}` : ''}`;
  });
const itemsUrl = (course) =>
  `/modules/${course.state().modules['01-start'].canvas_module_id}/items`;
const lock = (id) => `PUT /files/${id} {"locked":true}`;

/**
 * How many requests of the last run went between the upload of a file and its
 * lock, or null when it was not locked: for as long, students can open it.
 */
function requestsUntilLocked(course, id) {
  const calls = course.canvas.requests();
  const at = calls.findIndex(
    ({ method, url, body }) =>
      method === 'PUT' && url.endsWith(`/files/${id}`) && body.locked === true,
  );
  if (at < 0) return null;
  const upload = calls
    .slice(0, at)
    .findLastIndex(({ url }) => new URL(url).pathname.endsWith('/upload'));
  return at - upload - 1;
}

/** The item is unpublished on both sides, and the next run agrees. */
async function closedAndSettled(course, item = ITEM) {
  const {
    canvas_id: id,
    module_item_id: itemId,
    published,
  } = rowOf(course, item);
  assert.ok(!isOpen(course, id), 'students cannot open the file');
  assert.equal(published, false);
  const live = itemsOf(course).find((one) => one.id === itemId);
  assert.equal(live.content_id, id);
  assert.equal(live.published, false);
  assert.equal(process.exitCode, 0);
  assert.match(await course.run('status'), /Nothing to do/);
  await course.run('sync');
  assert.deepEqual(course.canvas.writes(), []);
}

describe('the file of an unpublished file item', () => {
  it('is locked before its module item is made', async (t) => {
    for (const command of ['push', 'sync']) {
      const course = filesCourse(t, EMPTY);
      await course.run('push');
      course.write(ITEM, wrapper(false));
      course.write(DOCX, 'v1');
      const out = await course.run(command);

      assert.deepEqual(written(course), [
        'POST /files',
        'POST /upload',
        lock(rowOf(course).canvas_id),
        `POST ${itemsUrl(course)}`,
      ]);
      assert.match(out, /Canvas: 1 item created/);
      assert.doesNotMatch(out, /Locked on Canvas|Unlocked on Canvas|Skipped/);
      await closedAndSettled(course);
    }
  });

  it('is locked before its module item is made without a wrapper', async (t) => {
    const pdf = '01-start/02-solutions.pdf';
    const course = filesCourse(t, EMPTY);
    await course.run('push');
    course.write(pdf, 'solutions');
    course.write(
      '01-start/_category_.json',
      category({ unpublished_files: ['02-solutions.pdf'] }),
    );
    await course.run('push');
    assert.deepEqual(written(course), [
      'POST /files',
      'POST /upload',
      lock(rowOf(course, pdf).canvas_id),
      `POST ${itemsUrl(course)}`,
    ]);
    await closedAndSettled(course, pdf);
  });

  for (const [disk, listed] of [
    ['NFC', 'NFD'],
    ['NFD', 'NFC'],
  ]) {
    it(`is locked when its folder lists it in another Unicode form: ${listed} for ${disk}`, async (t) => {
      const name = '02-th\u00e9.pdf'.normalize(disk);
      const course = filesCourse(t, {
        ...EMPTY,
        '01-start/_category_.json': category({
          unpublished_files: [name.normalize(listed)],
        }),
        [`01-start/${name}`]: 'v1',
      });
      for (const command of ['push', 'sync']) {
        await course.run(command);
        const row = rowOf(course, `01-start/${name}`.normalize());
        assert.equal(isOpen(course, row.canvas_id), false, command);
        assert.equal(row.published, false, command);
      }
    });
  }

  // What an earlier version left: the file went up open, since the list was
  // not taken to name it, and the sync state says it is published.
  it('is closed by the next run when it went up open under a list in another form', async (t) => {
    const name = '02-th\u00e9.pdf';
    const item = `01-start/${name}`;
    const course = filesCourse(t, { ...EMPTY, [item]: 'v1' });
    await course.run('push');
    const id = rowOf(course, item).canvas_id;
    assert.equal(isOpen(course, id), true);
    assert.equal(rowOf(course, item).published, true);

    course.write(
      '01-start/_category_.json',
      category({ unpublished_files: [name.normalize('NFD')] }),
    );
    const planned = await course.run('status');
    assert.match(planned, /\n {2}Canvas: 1 item unpublished\n/);
    assert.deepEqual(course.canvas.writes(), []);

    // One request, to the module item: Canvas locks the file with it.
    await course.run('sync');
    const itemId = rowOf(course, item).module_item_id;
    assert.deepEqual(written(course), [`PUT ${itemsUrl(course)}/${itemId}`]);
    assert.equal(isOpen(course, id), false);
    await closedAndSettled(course, item);
  });

  it('is locked straight after the upload of a page before it', async (t) => {
    // The page and the file item are both new, and the page goes first
    // (`p4f-g1c-push` of the live check).
    for (const command of ['push', 'sync']) {
      const course = filesCourse(t, EMPTY);
      await course.run('push');
      course.write(FIRST, page('_files/course.docx', 'First'));
      course.write(ITEM, wrapper(false));
      course.write(DOCX, 'v1');
      await course.run(command);
      const id = rowOf(course).canvas_id;
      assert.equal(course.state().files[DOCX].canvas_file_id, id);
      assert.deepEqual(written(course), [
        'POST /files',
        'POST /upload',
        lock(id),
        'POST /pages',
        `POST ${itemsUrl(course)}`,
        `POST ${itemsUrl(course)}`,
      ]);
      assert.equal(requestsUntilLocked(course, id), 0);
      await closedAndSettled(course);
    }
  });

  it('is locked by the page for a file item of a later module', async (t) => {
    const course = filesCourse(t, {
      ...ALONE,
      [ITEM]: wrapper(true, '_files/course.docx'),
      '02-next/_category_.json': category({}),
      [PAGE]: page('_files/course.docx'),
    });
    course.remove(ITEM);
    course.write('02-next/01-word.md', wrapper(false, `../${DOCX}`));
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[DOCX];
    assert.equal(requestsUntilLocked(course, id), 0);
    assert.equal(course.canvas.uploads.length, 1);
    assert.ok(!isOpen(course, id));
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is locked by the page when only its row says so', async (t) => {
    // The file went from Canvas, and the run is not for the module of the item.
    const course = filesCourse(t, {
      ...EMPTY,
      [DOCX]: 'v1',
      '02-next/_category_.json': category({}),
      '02-next/01-word.md': wrapper(false, `../${DOCX}`),
    });
    await course.run('push');
    const row = course.state().modules['02-next'].items['02-next/01-word.md'];
    course.canvas.dropFile(row.canvas_id);
    course.write(PAGE, page('_files/course.docx'));
    await course.run('push', { module: '01-start' });
    const { canvas_file_id: id } = course.state().files[DOCX];
    assert.notEqual(id, row.canvas_id);
    assert.equal(requestsUntilLocked(course, id), 0);
    assert.ok(!isOpen(course, id));
  });

  it('is left to its item when that one is to be published', async (t) => {
    // The row still says unpublished; the file here says otherwise by now.
    const course = filesCourse(t, ALONE);
    await course.run('push');
    course.canvas.dropFile(rowOf(course).canvas_id);
    course.canvas.dropItem(rowOf(course).module_item_id);
    course.write(ITEM, wrapper(true));
    course.write(FIRST, page('_files/course.docx', 'First'));
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[DOCX];
    assert.equal(requestsUntilLocked(course, id), null);
    assert.ok(isOpen(course, id));
  });

  it('stays open under a page when somebody opened it in Canvas', async (t) => {
    // What was set in Canvas is for the next sync to weigh, not for an upload.
    const course = filesCourse(t, {
      ...ALONE,
      [FIRST]: page('_files/course.docx', 'First'),
    });
    await course.run('push');
    course.canvas.file(rowOf(course).canvas_id).published = true;
    course.write(DOCX, 'v2');
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[DOCX];
    assert.equal(requestsUntilLocked(course, id), null);
    assert.ok(isOpen(course, id));
  });

  it('is tried again by the item when Canvas refused the page', async (t) => {
    const course = filesCourse(t, EMPTY);
    await course.run('push');
    course.write(FIRST, page('_files/course.docx', 'First'));
    course.write(ITEM, wrapper(false));
    course.write(DOCX, 'v1');
    course.canvas.failNext('PUT', /\/files\/\d+$/);
    const out = await course.run('push');
    assert.match(out, /course\.docx is on Canvas as file \d+, and Canvas/);
    assert.equal(process.exitCode, 1);
    assert.equal(course.canvas.page('first'), undefined);
    assert.ok(!isOpen(course, rowOf(course).canvas_id));

    process.exitCode = 0;
    await course.run('push');
    await closedAndSettled(course);
  });

  it('is locked first when the binary has another name', async (t) => {
    const course = filesCourse(t, ALONE);
    await course.run('push');
    const before = rowOf(course);
    course.remove(DOCX);
    course.write(HANDOUT, 'v1');
    course.write(ITEM, wrapper(false, '_files/handout.docx'));
    await course.run('push');
    assert.notEqual(rowOf(course).canvas_id, before.canvas_id);
    assert.deepEqual(written(course), [
      'POST /files',
      'POST /upload',
      lock(rowOf(course).canvas_id),
      `POST ${itemsUrl(course)}`,
      `DELETE ${itemsUrl(course)}/${before.module_item_id}`,
      `DELETE /files/${before.canvas_id}`,
    ]);
    await closedAndSettled(course);
  });

  it('is locked again when it is one a page shows and somebody locked', async (t) => {
    // The file the item leaves is the one Canvas is asked for, so nothing read
    // the lock of the one it comes to. Under a state that does not prove that
    // Canvas has the bytes.
    const course = filesCourse(t, {
      ...ALONE,
      [PAGE]: page('_files/handout.docx'),
      [HANDOUT]: 'handout',
    });
    await course.run('push');
    const id = course.state().files[HANDOUT].canvas_file_id;
    course.canvas.file(id).published = false;
    course.forgetDates();
    const before = rowOf(course);
    course.write(ITEM, wrapper(false, '_files/handout.docx'));
    await course.run('push');
    assert.equal(rowOf(course).canvas_id, id);
    assert.deepEqual(written(course), [
      'POST /files',
      'POST /upload',
      lock(id),
      `POST ${itemsUrl(course)}`,
      `DELETE ${itemsUrl(course)}/${before.module_item_id}`,
      `DELETE /files/${before.canvas_id}`,
    ]);
    await closedAndSettled(course);
  });

  it('is locked with its new contents when it is unpublished in the same run', async (t) => {
    for (const command of ['push', 'sync']) {
      const course = filesCourse(t, { ...ALONE, [ITEM]: wrapper(true) });
      await course.run('push');
      course.write(ITEM, wrapper(false));
      course.write(DOCX, 'v2, with the solutions');
      const out = await course.run(command);
      assert.deepEqual(written(course), [
        'POST /files',
        'POST /upload',
        lock(rowOf(course).canvas_id),
      ]);
      assert.match(out, /unpublished/);
      await closedAndSettled(course);
    }
  });

  it('gets no module item when Canvas will not lock it', async (t) => {
    const course = filesCourse(t, EMPTY);
    await course.run('push');
    course.write(ITEM, wrapper(false));
    course.write(DOCX, 'v1');
    course.canvas.failNext('PUT', /\/files\/\d+$/);
    const out = await course.run('sync');
    assert.match(out, /course\.docx is on Canvas as file \d+, and Canvas/);
    assert.match(out, /Students can open it/);
    assert.equal(process.exitCode, 1);
    assert.deepEqual(itemsOf(course), []);
    const { canvas_id: id, module_item_id: itemId, published } = rowOf(course);
    assert.equal(itemId, undefined);
    assert.equal(published, true, 'what Canvas has, still to change');

    process.exitCode = 0;
    await course.run('sync');
    assert.equal(rowOf(course).canvas_id, id, 'no second copy');
    assert.match(course.read(ITEM), /^published: false$/m);
    await closedAndSettled(course);
  });

  it('keeps its module item on the old file when Canvas will not lock the new one', async (t) => {
    const course = filesCourse(t, ALONE);
    await course.run('push');
    const before = rowOf(course);
    course.remove(DOCX);
    course.write(HANDOUT, 'v1');
    course.write(ITEM, wrapper(false, '_files/handout.docx'));
    course.canvas.failNext('PUT', /\/files\/\d+$/);
    await course.run('sync');
    assert.equal(process.exitCode, 1);
    assert.deepEqual(
      itemsOf(course).map((one) => [one.id, one.content_id]),
      [[before.module_item_id, before.canvas_id]],
    );

    process.exitCode = 0;
    await course.run('sync');
    assert.match(course.read(ITEM), /^published: false$/m);
    await closedAndSettled(course);
  });
});

const OPEN =
  /Open on Canvas with an unpublished file item here\n {2}- 01-start\/_files\/course\.docx \(Canvas file \d+\); 01-start\/02-word\.md says `published: false`\n/;

describe('a file that somebody opened under an unpublished file item', () => {
  it('is named as open by the push that uploads it, and not as locked', async (t) => {
    for (const tree of [
      ALONE,
      { ...ALONE, [PAGE]: page('_files/course.docx') },
    ]) {
      const course = filesCourse(t, tree);
      await course.run('push');
      course.canvas.file(rowOf(course).canvas_id).published = true;
      course.write(DOCX, 'v2');
      const out = await course.run('push');
      assert.ok(isOpen(course, rowOf(course).canvas_id));
      assert.match(out, OPEN);
      assert.doesNotMatch(out, /Locked on Canvas/);
      // As a state set in Canvas is reported for every item.
      assert.match(
        out,
        /Left alone[^\n]*\n {2}Locally: 1 item marked published/,
      );
      assert.equal(process.exitCode, 0);
    }
  });

  it('is taken as published by the sync that uploads it', async (t) => {
    const course = filesCourse(t, {
      ...ALONE,
      [PAGE]: page('_files/course.docx'),
    });
    await course.run('push');
    course.canvas.file(rowOf(course).canvas_id).published = true;
    course.write(DOCX, 'v2');
    const out = await course.run('sync');
    assert.match(out, /Locally: 1 item marked published/);
    assert.doesNotMatch(out, /(Open|Locked) on Canvas/);
    assert.match(course.read(ITEM), /^published: true$/m);
  });
});

describe('an unpublished file item whose row has no module item', () => {
  /** As after a run that stopped before the module item was made. */
  const placing = async (t, recorded) => {
    const course = filesCourse(t, ALONE);
    await course.run('push');
    const state = course.state();
    const row = state.modules['01-start'].items[ITEM];
    course.canvas.dropItem(row.module_item_id);
    state.modules['01-start'].items[ITEM] = {
      canvas_type: 'file',
      canvas_id: row.canvas_id,
      title: row.title,
      ...(recorded === undefined ? {} : { published: recorded }),
    };
    course.setState(state);
    return { course, id: row.canvas_id };
  };

  it('locks the file made for one that is gone from Canvas', async (t) => {
    for (const command of ['push', 'sync']) {
      for (const recorded of [false, undefined]) {
        const { course, id } = await placing(t, recorded);
        course.canvas.dropFile(id);
        await course.run(command);
        assert.deepEqual(written(course), [
          'POST /files',
          'POST /upload',
          lock(rowOf(course).canvas_id),
          `POST ${itemsUrl(course)}`,
        ]);
        assert.match(course.read(ITEM), /^published: false$/m);
        await closedAndSettled(course);
      }
    }
  });

  it('leaves a file open that was open before, and says so', async (t) => {
    // Somebody opened it in Canvas, which is for the next run to weigh.
    for (const recorded of [false, undefined]) {
      const { course, id } = await placing(t, recorded);
      course.canvas.file(id).published = true;
      const out = await course.run('push');
      assert.match(out, OPEN);
      assert.deepEqual(written(course), [
        'POST /files',
        'POST /upload',
        `POST ${itemsUrl(course)}`,
      ]);
      assert.ok(isOpen(course, id));
      assert.match(course.read(ITEM), /^published: false$/m);
    }
  });

  it('is named in a sync as well, which takes the state in the next run', async (t) => {
    const { course, id } = await placing(t, false);
    course.canvas.file(id).published = true;
    assert.match(await course.run('sync'), OPEN);
    assert.ok(isOpen(course, id));
    const out = await course.run('sync');
    assert.match(out, /Locally: 1 item marked published/);
    assert.doesNotMatch(out, /Open on Canvas/);
    assert.match(course.read(ITEM), /^published: true$/m);
  });

  it('is not named for an item that is gone on Canvas, which no sync writes', async (t) => {
    const course = filesCourse(t, {
      ...ALONE,
      [PAGE]: page('_files/course.docx'),
    });
    await course.run('push');
    const { canvas_id: id, module_item_id: itemId } = rowOf(course);
    course.canvas.dropItem(itemId);
    course.canvas.file(id).published = true;
    course.write(DOCX, 'v2');
    const out = await course.run('push');
    // The row keeps what it recorded until a prune, and nothing acts on it.
    assert.equal(rowOf(course).published, false);
    assert.ok(isOpen(course, rowOf(course).canvas_id));
    assert.doesNotMatch(out, /Open on Canvas|Locked on Canvas/);
    assert.match(out, /02-word\.md changed here, and the Canvas copy is gone/);
    await course.run('sync');
    assert.match(course.read(ITEM), /^published: false$/m);
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('is not named as locked under a page that shows the file', async (t) => {
    const { course, id } = await placing(t, false);
    course.canvas.file(id).published = true;
    course.write(PAGE, page('_files/course.docx'));
    const out = await course.run('push');
    assert.ok(isOpen(course, id));
    assert.match(out, OPEN);
    assert.doesNotMatch(out, /Locked on Canvas/);
  });
});

/**
 * The binary of an unpublished file item gets another name, and the run that
 * sends it is killed. The upload is open to students and the lock is the
 * request after it, so a kill in between leaves an open file that only the
 * next run can close. With no publish state recorded for the pair, that run
 * has nothing but the two sides to go by, and Canvas must not be read as
 * saying that the item is published (S-63 of the engine review).
 *
 * Only the publish state is held here. A kill right after the new module item
 * is made leaves that item on Canvas beside the one the next run makes.
 */
describe('a run killed while it sends a renamed binary of an unpublished file item', () => {
  const SAID = {
    'published: false': 'published: false\n',
    'no publish state': '',
    'published: true': 'published: true\n',
  };
  const item = (said, ref) =>
    `---\ntitle: Word\ncanvas_type: file\nfile_ref: ${ref}\n${said}---\n`;

  /** Unpublished on Canvas, with no publish state in its row, and renamed. */
  async function renamed(t, said) {
    const course = filesCourse(t, ALONE);
    await course.run('push');
    const state = course.state();
    delete state.modules['01-start'].items[ITEM].published;
    course.setState(state);
    course.remove(DOCX);
    course.write(HANDOUT, 'v1');
    course.write(ITEM, item(said, '_files/handout.docx'));
    return course;
  }

  /**
   * Run a command that is killed right after its `nth` write: Canvas gets that
   * request and none after it, and the sync state and the file item are put
   * back as they were when it was sent, which is how a kill leaves them.
   *
   * @returns {{last: string, uploaded: number[]}|null} The request it was
   *   killed after and the files it had sent, or null when the run makes fewer
   *   writes than that.
   */
  async function killedAfter(course, command, nth) {
    const live = global.fetch;
    let writes = 0;
    let left = null;
    global.fetch = async (url, options = {}) => {
      if ((options.method || 'GET') !== 'GET') writes += 1;
      if (writes > nth || (writes === nth && left)) {
        return fakeResponse({ message: 'killed' }, { status: 400 });
      }
      if (writes === nth) {
        left = {
          last: `${options.method} ${new URL(url).pathname}`,
          state: course.state(),
          item: course.read(ITEM),
        };
      }
      return live(url, options);
    };
    try {
      await course.run(command);
    } finally {
      global.fetch = live;
    }
    if (!left) return null;
    course.setState(left.state);
    course.write(ITEM, left.item);
    process.exitCode = 0;
    return {
      last: left.last,
      uploaded: course.canvas.uploads.map(({ id }) => id),
    };
  }

  for (const command of ['push', 'sync']) {
    for (const [name, said] of Object.entries(SAID)) {
      it(`stays unpublished after any write of a ${command}, with ${name} here`, async (t) => {
        const killedAt = [];
        for (let nth = 1; ; nth += 1) {
          const course = await renamed(t, said);
          const killed = await killedAfter(course, command, nth);
          if (!killed) break;
          killedAt.push(killed.last.replace(/\/\d+/g, '/N'));

          await course.run('sync');
          await course.run('sync');
          const where = `killed after ${killed.last}`;
          assert.deepEqual(written(course), [], `${where}: settled`);
          const row = rowOf(course);
          for (const id of [row.canvas_id, ...killed.uploaded]) {
            const open = course.canvas.file(id) && isOpen(course, id);
            assert.ok(!open, `${where}: students cannot open file ${id}`);
          }
          assert.deepEqual(
            itemsOf(course).filter((one) => one.published !== false),
            [],
            `${where}: no file item is published on Canvas`,
          );
          assert.notEqual(row.published, true, where);
          assert.doesNotMatch(course.read(ITEM), /^published: true$/m, where);
          assert.equal(process.exitCode, 0, where);
        }
        assert.deepEqual(killedAt, [
          'POST /api/v1/courses/N/files',
          'POST /upload',
          'PUT /api/v1/files/N',
          'POST /api/v1/courses/N/modules/N/items',
          'DELETE /api/v1/courses/N/modules/N/items/N',
          'DELETE /api/v1/files/N',
        ]);
      });
    }
  }
});
