const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { createModuleItem } = require('../../lib/canvas/modules');
const { renamePath } = require('../../lib/sync/state');

/**
 * One file here that a page embeds and a file item wraps, which is one file on
 * Canvas: the row under `files` and the row of the item name the same id. The
 * tutorial has it, in its export to Word.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DOCX = '01-start/_files/course.docx';
const BEFORE = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';
const AFTER = '01-start/03-more.md';
const LINKING = '01-start/04-overview.md';
const INTRO = '01-start/_category_.json';

const page = (title, ref) =>
  `---\ntitle: ${title}\npublished: true\n---\n\n[The course](${ref}).\n`;
const wrapper = ({
  title = 'Word',
  ref = '_files/course.docx',
  published = true,
} = {}) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\n` +
  `published: ${published}\n---\n`;
const category = (label, position) =>
  `${JSON.stringify({ label, position, customProps: { published: true } }, null, 2)}\n`;

const embedding = page('Basics', '_files/course.docx');
const PAGE_FIRST = {
  [INTRO]: category('Start', 1),
  [BEFORE]: embedding,
  [ITEM]: wrapper(),
  [DOCX]: 'v1',
};
const ITEM_FIRST = {
  [INTRO]: category('Start', 1),
  [ITEM]: wrapper(),
  [AFTER]: embedding,
  [DOCX]: 'v1',
};

/** The rows and the Canvas objects these tests are about. */
function look(course, item = ITEM) {
  const { files, modules } = course.state();
  const { canvas_module_id: moduleId, items } = modules['01-start'];
  return {
    moduleId,
    row: items[item],
    embedded: files[DOCX],
    items: course.canvas.items(moduleId),
    copies: course.canvas
      .fileList()
      .filter((name) => name.endsWith('/course.docx')),
  };
}

/** The writes a run sent to a module's items. */
const itemWrites = (course) =>
  course.canvas
    .writes()
    .filter(({ url }) => /\/modules\/\d+\/items/.test(url))
    .map(({ method, url }) => `${method} ${new URL(url).pathname}`);

/**
 * Every request from now on after which one of the uploads is a file students
 * can open.
 */
function watchForOpenFiles(course) {
  const open = [];
  const inner = global.fetch;
  mock.method(global, 'fetch', async (url, opts = {}) => {
    const response = await inner(url, opts);
    for (const { folder, name, id } of course.canvas.uploads) {
      if (course.canvas.file(id)?.published !== false) {
        open.push(`${opts.method || 'GET'} ${url}: ${folder}/${name}`);
      }
    }
    return response;
  });
  return open;
}

/** The state a release up to 2.0.0-beta.1 left: the file in the module's folder. */
function asOlderRelease(course) {
  const state = course.state();
  course.canvas.moveFile(look(course).row.canvas_id, '01-start');
  for (const embedded of Object.values(state.files)) {
    delete embedded.canvas_folder_id;
  }
  course.setState(state);
}

describe('new bytes for a file a page embeds and a file item wraps', () => {
  for (const [order, tree] of [
    ['the page first', PAGE_FIRST],
    ['the file item first', ITEM_FIRST],
  ]) {
    for (const [folder, settle] of [
      ['01-start/_files', () => {}],
      ['01-start', asOlderRelease],
    ]) {
      it(`go to the one file on Canvas in ${folder}, ${order}`, async (t) => {
        const course = filesCourse(t, tree);
        await course.run('push');
        settle(course);
        const before = look(course);
        assert.equal(before.row.canvas_id, before.embedded.canvas_file_id);

        course.write(DOCX, 'v2');
        await course.run('push');
        const after = look(course);

        assert.equal(process.exitCode, 0);
        assert.deepEqual(after.copies, [`${folder}/course.docx`]);
        assert.equal(course.canvas.uploads.length, 1, 'the bytes go up once');
        assert.deepEqual(itemWrites(course), []);
        assert.equal(after.row.module_item_id, before.row.module_item_id);
        assert.equal(after.row.canvas_id, after.embedded.canvas_file_id);
        assert.equal(
          course.canvas.file(after.row.canvas_id).bytes.toString(),
          'v2',
        );

        await course.run('push');
        assert.deepEqual(course.canvas.writes(), [], 'and the push settles');
        // A second upload would have moved the dates of the file, which reads
        // as a change somebody made to the file item on Canvas.
        assert.match(await course.run('status'), /Nothing to do/);
      });

      it(`are never open in ${folder} while the item is unpublished, ${order}`, async (t) => {
        const course = filesCourse(t, tree);
        await course.run('push');
        settle(course);
        course.write(ITEM, wrapper({ published: false }));
        await course.run('push');
        const before = look(course);
        assert.equal(
          course.canvas.file(before.row.canvas_id).published,
          false,
          'locked, which is how a file is unpublished',
        );

        course.write(DOCX, 'v2');
        const open = watchForOpenFiles(course);
        await course.run('push');
        const after = look(course);

        assert.deepEqual(open, []);
        assert.deepEqual(
          course.canvas.uploads.map((upload) => upload.folder),
          [folder],
        );
        assert.deepEqual(after.copies, [`${folder}/course.docx`]);
        assert.equal(after.row.module_item_id, before.row.module_item_id);
        assert.equal(after.row.published, false);
        assert.equal(course.canvas.file(after.row.canvas_id).published, false);

        await course.run('sync');
        assert.match(course.read(ITEM), /^published: false$/m);
      });
    }

    it(`go up once in a first push, ${order}`, async (t) => {
      const course = filesCourse(t, {
        ...tree,
        [ITEM]: wrapper({ published: false }),
      });
      await course.run('push');
      const { row, embedded, copies } = look(course);

      assert.equal(process.exitCode, 0);
      assert.equal(course.canvas.uploads.length, 1);
      assert.deepEqual(copies, ['01-start/_files/course.docx']);
      assert.equal(row.canvas_id, embedded.canvas_file_id);
      assert.equal(course.canvas.file(row.canvas_id).published, false);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('go to one file in a push that restores a whole module', async (t) => {
    // The shape of the live check: a page that links the wrapper, everything
    // unpublished in Canvas, and then a push of a tree in which every file is
    // another one.
    const overview = page('Overview', '02-word.md');
    const course = filesCourse(t, { ...PAGE_FIRST, [LINKING]: overview });
    await course.run('push');
    asOlderRelease(course);
    const { moduleId } = look(course);
    for (const item of course.canvas.items(moduleId)) {
      course.canvas.publishItem(item.id, false);
    }
    course.canvas.publishModule(moduleId, false);
    await course.run('sync');
    assert.match(course.read(ITEM), /^published: false$/m);
    const before = look(course);

    course.write(INTRO, category('Start', 1));
    course.write(BEFORE, `${embedding}\nAgain.\n`);
    course.write(ITEM, wrapper());
    course.write(LINKING, `${overview}\nAgain.\n`);
    course.write(DOCX, 'v2');
    await course.run('push');
    const after = look(course);

    assert.equal(process.exitCode, 0);
    assert.deepEqual(after.copies, ['01-start/course.docx']);
    assert.equal(after.row.module_item_id, before.row.module_item_id);
    assert.equal(after.row.canvas_id, after.embedded.canvas_file_id);
    assert.ok(after.items.every((item) => item.published));
    assert.equal(course.canvas.file(after.row.canvas_id).published, true);
    assert.deepEqual(course.shown('basics'), ['v2']);
    assert.deepEqual(course.shown('overview'), ['v2']);

    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    assert.equal(course.read(LINKING), `${overview}\nAgain.\n`);
  });
});

/**
 * What the module item is made again for: a file item that goes to another file
 * on Canvas, since the file a module item is on cannot be changed.
 */
describe('a renamed binary that a page embeds and a file item wraps', () => {
  const NEW = '01-start/_files/new.docx';
  for (const [order, tree, embeds] of [
    ['the page first', PAGE_FIRST, BEFORE],
    ['the file item first', ITEM_FIRST, AFTER],
  ]) {
    for (const published of [true, false]) {
      const state = published ? 'published' : 'unpublished';
      it(`goes up once, ${order}, ${state}`, async (t) => {
        const course = filesCourse(t, {
          ...tree,
          [ITEM]: wrapper({ published }),
        });
        await course.run('push');
        course.remove(DOCX);
        course.write(NEW, 'v1');
        course.write(embeds, page('Basics', '_files/new.docx'));
        course.write(ITEM, wrapper({ ref: '_files/new.docx', published }));
        await course.run('push');

        assert.equal(process.exitCode, 0);
        assert.equal(course.canvas.uploads.length, 1, 'the bytes go up once');
        const { row } = look(course);
        assert.equal(course.state().files[NEW].canvas_file_id, row.canvas_id);
        assert.equal(course.canvas.file(row.canvas_id).published, published);
        assert.equal(row.published, published);
        assert.deepEqual(course.shown('basics'), ['v1']);
        await course.run('push');
        assert.deepEqual(course.canvas.writes(), [], 'and the push settles');
      });
    }
  }
});

describe('a module item that is made again', () => {
  const OTHER = '01-start/_files/handout.docx';

  it('is for a file item that wraps another file now, and leaves the page its own', async (t) => {
    const course = filesCourse(t, PAGE_FIRST);
    await course.run('push');
    const before = look(course);

    course.write(OTHER, 'handout');
    course.write(ITEM, wrapper({ ref: '_files/handout.docx' }));
    await course.run('push');
    const after = look(course);

    assert.equal(process.exitCode, 0);
    assert.notEqual(after.row.module_item_id, before.row.module_item_id);
    assert.equal(
      course.canvas.file(after.row.canvas_id).bytes.toString(),
      'handout',
    );
    assert.deepEqual(course.shown('basics'), ['v1']);
    assert.deepEqual(course.canvas.titles(after.moduleId), ['Basics', 'Word']);
  });

  it('is for one of two file items on one Canvas file, once their files differ', async (t) => {
    // Two paths an older release put in one folder under one name.
    const LABS = '01-start/05-labs/01-word.md';
    const LAB_FILE = '01-start/05-labs/_files/course.docx';
    const course = filesCourse(t, {
      [INTRO]: category('Start', 1),
      [ITEM]: wrapper(),
      [DOCX]: 'v1',
      '01-start/05-labs/_category_.json': category('Labs', 5),
      [LABS]: wrapper({ title: 'Lab' }),
      [LAB_FILE]: 'v1',
    });
    await course.run('push');
    const state = course.state();
    const { items } = state.modules['01-start'];
    course.canvas.replaceFile(items[LABS].canvas_id, items[ITEM].canvas_id);
    course.canvas.repointItem(
      items[LABS].module_item_id,
      items[ITEM].canvas_id,
    );
    items[LABS].canvas_id = items[ITEM].canvas_id;
    course.setState(state);

    course.write(LAB_FILE, 'lab');
    await course.run('push');
    const first = look(course).row;
    const lab = look(course, LABS).row;

    assert.equal(first.module_item_id, items[ITEM].module_item_id);
    assert.equal(first.canvas_id, items[ITEM].canvas_id);
    assert.equal(course.canvas.file(first.canvas_id).bytes.toString(), 'v1');
    assert.notEqual(lab.module_item_id, items[LABS].module_item_id);
    assert.equal(course.canvas.file(lab.canvas_id).bytes.toString(), 'lab');
  });

  /** A file item moved to another module, as `movetomodule-item` leaves it. */
  async function movedToNext(t, { file, ref }) {
    const MOVED = '02-next/02-word.md';
    const course = filesCourse(t, {
      [INTRO]: category('Start', 1),
      [BEFORE]: wrapper({ ref: '../_files/course.docx' }),
      [AFTER]: '---\ntitle: More\npublished: true\n---\n\nMore.\n',
      '_files/course.docx': 'v1',
      '02-next/_category_.json': category('Next', 2),
      '02-next/01-page.md': '---\ntitle: Next\npublished: true\n---\n\nNext.\n',
    });
    await course.run('push');
    const state = course.state();
    const before = state.modules['01-start'].items[BEFORE];
    renamePath(state, BEFORE, MOVED);
    course.setState(state);
    course.remove(BEFORE);
    course.write(file, 'v2');
    course.write(MOVED, wrapper({ ref }));

    const out = await course.run('push');
    assert.equal(process.exitCode, 0, out);
    assert.doesNotMatch(out, /is gone from Canvas/);
    const [from, to] = Object.values(course.state().modules).map(
      ({ canvas_module_id: id }) => course.canvas.titles(id),
    );
    assert.deepEqual(from, ['More']);
    assert.deepEqual(to, ['Next', 'Word']);
    const after = course.state().modules['02-next'].items[MOVED];
    assert.equal(course.canvas.file(after.canvas_id).bytes.toString(), 'v2');
    assert.match(await course.run('status'), /Nothing to do/);
    return { before, after };
  }

  it('is not for new bytes of a file item on its way to another module', async (t) => {
    // The update comes before the move, while the item is still in the module
    // it came from. Asked for in the other one, Canvas answers 404.
    const { before, after } = await movedToNext(t, {
      file: '_files/course.docx',
      ref: '../_files/course.docx',
    });
    assert.equal(after.module_item_id, before.module_item_id);
  });

  it('is moved along when the file item also wraps another file', async (t) => {
    const { before, after } = await movedToNext(t, {
      file: '_files/handout.docx',
      ref: '../_files/handout.docx',
    });
    assert.notEqual(after.module_item_id, before.module_item_id);
  });

  it('by hand in Canvas is the one a publish goes to', async (t) => {
    const course = filesCourse(t, {
      ...PAGE_FIRST,
      [ITEM]: wrapper({ published: false }),
    });
    await course.run('push');
    const { moduleId, row } = look(course);
    course.canvas.dropItem(row.module_item_id);
    const made = await createModuleItem(4242, moduleId, {
      title: 'Word',
      type: 'File',
      contentId: row.canvas_id,
    });
    course.canvas.publishItem(made.id, false);

    course.write(ITEM, wrapper());
    const out = await course.run('push');
    assert.equal(process.exitCode, 0, out);
    assert.deepEqual(itemWrites(course), [
      `PUT /api/v1/courses/4242/modules/${moduleId}/items/${made.id}`,
    ]);
    assert.equal(course.canvas.file(row.canvas_id).published, true);
  });

  it('is the one a new order of the module places', async (t) => {
    const course = filesCourse(t, {
      ...PAGE_FIRST,
      [AFTER]: page('More', '01-basics.md'),
    });
    await course.run('push');
    const { moduleId } = look(course);

    course.write(OTHER, 'handout');
    course.write(ITEM, wrapper({ ref: '_files/handout.docx' }));
    // In Canvas the item was dragged to the end, and the push puts it back.
    course.canvas.moveItem(look(course).row.module_item_id, 9);
    const out = await course.run('push', { reorder: true });

    assert.equal(process.exitCode, 0, out);
    assert.doesNotMatch(out, /is gone from Canvas/);
    assert.deepEqual(course.canvas.titles(moduleId), [
      'Basics',
      'Word',
      'More',
    ]);
  });
});

/**
 * A page that stops embedding the file, which leaves the row under `files`
 * with no page behind it while the file item goes on using the file. A pull
 * does that too: it writes a link to the file as a link to the wrapper.
 */
describe('the file once only the file item uses it', () => {
  const ORPHAN = /course\.docx": embedded file|course\.docx: embedded file/;

  async function onlyWrapped(t) {
    const course = filesCourse(t, PAGE_FIRST);
    await course.run('push');
    course.write(BEFORE, page('Basics', '02-word.md'));
    await course.run('push');
    return course;
  }
  const deletes = (course) =>
    course.canvas
      .writes()
      .filter(({ method }) => method === 'DELETE')
      .map(({ url }) => new URL(url).pathname);

  it('is in use, for a status, a dry run and a prune', async (t) => {
    const course = await onlyWrapped(t);
    const { row, embedded } = look(course);

    const status = await course.run('status');
    assert.match(status, /Nothing to do/);
    for (const command of ['push', 'sync']) {
      for (const dryRun of [true, false]) {
        const out = await course.run(command, { pruneCanvas: true, dryRun });
        assert.doesNotMatch(out, ORPHAN);
        assert.doesNotMatch(out, /deleted/);
        assert.deepEqual(course.canvas.writes(), []);
      }
    }
    assert.equal(process.exitCode, 0);
    assert.ok(course.canvas.file(row.canvas_id));
    assert.deepEqual(
      look(course).embedded,
      embedded,
      'the row still says which file on Canvas the one here is',
    );
  });

  it('is replaced in place when the page embeds it again', async (t) => {
    const course = await onlyWrapped(t);
    const { row } = look(course);
    course.write(BEFORE, embedding);
    await course.run('push', { pruneCanvas: true });
    assert.deepEqual(course.canvas.uploads, []);
    assert.deepEqual(course.shown('basics'), ['v1']);
    assert.equal(look(course).row.canvas_id, row.canvas_id);
  });

  it('is in use from the run on that makes the file item', async (t) => {
    // The page lost its link in an earlier run, which left the file with
    // nothing on it. The file item is new, so no row says it is on the file
    // (`p4f-g5-1-push` of the live check).
    for (const command of ['push', 'sync', 'status']) {
      const { [ITEM]: made, ...before } = PAGE_FIRST;
      const course = filesCourse(t, before);
      await course.run('push');
      const id = look(course).embedded.canvas_file_id;
      course.write(BEFORE, '---\ntitle: Basics\npublished: true\n---\n\nHi.\n');
      assert.match(await course.run('push'), ORPHAN, 'nothing is on it');

      course.write(ITEM, made);
      const prune = command === 'status' ? {} : { pruneCanvas: true };
      if (command !== 'status') {
        const dry = await course.run(command, { ...prune, dryRun: true });
        assert.doesNotMatch(dry, /Orphaned on Canvas|file deleted/);
      }
      const out = await course.run(command, prune);
      assert.doesNotMatch(out, /Orphaned on Canvas|file deleted|still uses/);
      assert.deepEqual(deletes(course), []);
      assert.ok(course.canvas.file(id));
      if (command === 'status') continue;
      assert.equal(look(course).row.canvas_id, id);
      assert.equal(process.exitCode, 0);
      assert.match(await course.run('status'), /Nothing to do/);
    }
  });

  it('is not deleted by the run that could not make the file item', async (t) => {
    const { [ITEM]: made, ...before } = PAGE_FIRST;
    const course = filesCourse(t, before);
    await course.run('push');
    const id = look(course).embedded.canvas_file_id;
    course.write(BEFORE, '---\ntitle: Basics\npublished: true\n---\n\nHi.\n');
    await course.run('push');
    course.forgetDates();
    course.write(ITEM, made);
    course.canvas.failNext('POST', /\/courses\/4242\/files$/);
    await course.run('push', { pruneCanvas: true });
    assert.equal(process.exitCode, 1);
    assert.ok(course.canvas.file(id));
  });

  it('is in use from the run on that points a wrapper at it', async (t) => {
    const course = filesCourse(t, {
      ...PAGE_FIRST,
      [ITEM]: wrapper({ ref: '_files/other.docx' }),
      '01-start/_files/other.docx': 'other',
    });
    await course.run('push');
    const id = look(course).embedded.canvas_file_id;
    course.write(BEFORE, '---\ntitle: Basics\npublished: true\n---\n\nHi.\n');
    await course.run('push');
    course.write(ITEM, wrapper());
    const out = await course.run('push', { pruneCanvas: true });
    assert.doesNotMatch(out, /course\.docx/);
    assert.equal(look(course).row.canvas_id, id);
    assert.ok(course.canvas.file(id));
  });

  it('is deleted once when the wrapper goes as well', async (t) => {
    const course = await onlyWrapped(t);
    const { row } = look(course);
    course.write(BEFORE, page('Basics', '03-more.md'));
    course.write(AFTER, '---\ntitle: More\npublished: true\n---\n\nMore.\n');
    course.remove(ITEM);

    const dry = await course.run('push', { pruneCanvas: true, dryRun: true });
    assert.match(dry, /1 item deleted, 1 file deleted/);
    const out = await course.run('sync', { pruneCanvas: true });
    assert.match(out, /1 item deleted, 1 file deleted/);
    assert.deepEqual(
      deletes(course).filter((path) => /\/api\/v1\/files\//.test(path)),
      [`/api/v1/files/${row.canvas_id}`],
    );
    assert.deepEqual(course.state().files, {});
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is deleted when the whole module goes', async (t) => {
    const course = filesCourse(t, {
      ...PAGE_FIRST,
      '02-next/_category_.json': category('Next', 2),
      '02-next/01-page.md': '---\ntitle: Next\npublished: true\n---\n\nNext.\n',
    });
    await course.run('push');
    const { row } = look(course);
    course.remove('01-start');
    const out = await course.run('sync', { pruneCanvas: true });
    assert.match(out, /1 module deleted/);
    assert.match(out, /1 file deleted/);
    assert.equal(course.canvas.file(row.canvas_id), undefined);
    assert.deepEqual(course.state().files, {});
  });

  it('is reported as left there when the delete of the item did not go through', async (t) => {
    const course = await onlyWrapped(t);
    const { row } = look(course);
    course.write(
      BEFORE,
      '---\ntitle: Basics\npublished: true\n---\n\nNo link.\n',
    );
    course.remove(ITEM);
    course.canvas.failNext('DELETE', /\/modules\/\d+\/items\//);
    const out = await course.run('sync', { pruneCanvas: true });

    assert.equal(process.exitCode, 1);
    assert.doesNotMatch(out, /file deleted/);
    assert.match(
      out,
      /course\.docx: embedded file .*left there: the file item 01-start\/02-word\.md still uses it/,
    );
    assert.ok(course.canvas.file(row.canvas_id));

    process.exitCode = 0;
    await course.run('sync', { pruneCanvas: true });
    assert.equal(process.exitCode, 0);
    assert.equal(course.canvas.file(row.canvas_id), undefined);
  });

  it('is deleted once its module is, after a run whose delete of that failed', async (t) => {
    const other = '02-next/01-more.md';
    const course = filesCourse(t, {
      [INTRO]: category('Start', 1),
      [ITEM]: wrapper(),
      [DOCX]: 'v1',
      '02-next/_category_.json': category('Next', 2),
      [other]: page('More', '../01-start/_files/course.docx'),
    });
    await course.run('push');
    const { row } = look(course);
    course.write(other, '---\ntitle: More\npublished: true\n---\n\nNo link.\n');
    course.remove('01-start');
    course.canvas.failNext('DELETE', /\/modules\/\d+$/);
    const out = await course.run('push', { pruneCanvas: true });
    assert.equal(process.exitCode, 1);
    assert.match(
      out,
      /left there: the file item 01-start\/02-word\.md still uses it/,
    );
    assert.ok(course.canvas.file(row.canvas_id));
    assert.ok(course.state().files[DOCX]);

    process.exitCode = 0;
    const next = await course.run('push', { pruneCanvas: true });
    assert.equal(process.exitCode, 0);
    assert.match(next, /1 module deleted, 1 file deleted/);
    assert.equal(course.canvas.file(row.canvas_id), undefined);
    assert.deepEqual(course.state().files, {});
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is an orphan until a prune after a rename, when a page embedded it once', async (t) => {
    const course = await onlyWrapped(t);
    const { row } = look(course);
    course.write(
      BEFORE,
      '---\ntitle: Basics\npublished: true\n---\n\nNo link.\n',
    );
    await course.run('push');
    course.remove(DOCX);
    course.write('01-start/_files/new.docx', 'v1');
    course.write(ITEM, wrapper({ ref: '_files/new.docx' }));
    await course.run('push');
    assert.notEqual(look(course).row.canvas_id, row.canvas_id);
    assert.match(
      await course.run('push'),
      /Orphaned on Canvas[^\n]*\n.*_files\/course\.docx: embedded file/,
    );
    assert.ok(course.canvas.file(row.canvas_id));
    assert.match(
      await course.run('push', { pruneCanvas: true }),
      /1 file deleted/,
    );
    assert.equal(course.canvas.file(row.canvas_id), undefined);
  });

  it('is reported as left there when somebody renamed it on Canvas', async (t) => {
    const course = filesCourse(t, {
      [INTRO]: category('Start', 1),
      [BEFORE]: embedding,
      [DOCX]: 'v1',
    });
    await course.run('push');
    const [{ canvas_file_id: id }] = Object.values(course.state().files);
    course.canvas.file(id).name = 'theirs.docx';
    course.write(
      BEFORE,
      '---\ntitle: Basics\npublished: true\n---\n\nNo link.\n',
    );
    const dry = await course.run('sync', { pruneCanvas: true, dryRun: true });
    assert.doesNotMatch(dry, /file deleted/);
    assert.match(dry, /would be left there: it is called "theirs\.docx"/);
    const out = await course.run('sync', { pruneCanvas: true });
    assert.doesNotMatch(out, /file deleted/);
    assert.match(out, /left there: it is called "theirs\.docx" on Canvas now/);
    assert.ok(course.canvas.file(id));
  });
});

/**
 * Somebody replaced the file in the Files area, or the sync state is one from
 * before an upload. The row names an id that answers with another file, and the
 * module item, which Canvas moved to that file, says that it is the one.
 */
describe('a file whose row names one that was replaced on Canvas', () => {
  /** Replace the file of the item in Canvas, as an upload there does. */
  function replacedInCanvas(course, published) {
    const { row } = look(course);
    const old = course.canvas.file(row.canvas_id);
    const theirs = course.canvas.addFile({
      folder: old.folder,
      name: old.name,
      bytes: 'theirs',
      published,
    });
    course.canvas.replaceFile(old.id, theirs.id);
    course.canvas.repointFile(old.id, theirs.id);
    return theirs.id;
  }
  const filesTouched = (course) =>
    course.canvas
      .writes()
      .map(
        ({ method, url }) =>
          `${method} ${new URL(url).pathname.replace('/api/v1', '')}`,
      );
  const ALONE = {
    [INTRO]: category('Start', 1),
    [ITEM]: wrapper(),
    [DOCX]: 'v1',
  };

  for (const [shape, tree] of [
    ['alone', ALONE],
    ['with a page first', PAGE_FIRST],
    ['with a page after it', ITEM_FIRST],
  ]) {
    for (const [folder, settle] of [
      ['01-start/_files', () => {}],
      ['01-start', asOlderRelease],
    ]) {
      it(`goes up over the new one in ${folder}, ${shape}`, async (t) => {
        const course = filesCourse(t, tree);
        await course.run('push');
        settle(course);
        const before = look(course);
        const theirs = replacedInCanvas(course, true);
        course.write(DOCX, 'v2');
        await course.run('push');
        const after = look(course);

        assert.equal(process.exitCode, 0);
        assert.equal(course.canvas.uploads.length, 1);
        assert.deepEqual(after.copies, [`${folder}/course.docx`]);
        assert.deepEqual(itemWrites(course), []);
        assert.equal(after.row.module_item_id, before.row.module_item_id);
        assert.notEqual(after.row.canvas_id, theirs, 'other bytes, another id');
        const live = after.items.find(({ type }) => type === 'File');
        assert.equal(live.content_id, after.row.canvas_id);
        assert.equal(
          course.canvas.file(after.row.canvas_id).bytes.toString(),
          'v2',
        );
        if (after.embedded) {
          assert.equal(after.embedded.canvas_file_id, after.row.canvas_id);
          assert.deepEqual(course.shown('basics'), ['v2']);
        }
        assert.match(await course.run('status'), /Nothing to do/);
      });
    }
  }

  it('stays locked under an unpublished file item', async (t) => {
    const course = filesCourse(t, {
      ...ALONE,
      [ITEM]: wrapper({ published: false }),
    });
    await course.run('push');
    asOlderRelease(course);
    const theirs = replacedInCanvas(course, false);
    // What somebody uploaded is what is here, so Canvas keeps the id. It does not
    // give the file, or the run would see that and send nothing.
    course.canvas.refuseDownloads();
    course.write(DOCX, 'theirs');
    await course.run('push');
    const { row, copies } = look(course);
    assert.deepEqual(filesTouched(course), [
      'POST /courses/4242/files',
      'POST /upload',
      `PUT /files/${theirs}`,
    ]);
    assert.deepEqual(copies, ['01-start/course.docx']);
    assert.equal(row.canvas_id, theirs);
    assert.equal(row.published, false);
    assert.equal(course.canvas.file(theirs).published, false);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('goes up over it under a sync state from before an upload', async (t) => {
    const course = filesCourse(t, PAGE_FIRST);
    await course.run('push');
    asOlderRelease(course);
    const old = course.state();
    course.write(DOCX, 'v2');
    await course.run('push');
    const before = look(course);
    course.setState(old);
    await course.run('push');
    const after = look(course);
    assert.deepEqual(after.copies, ['01-start/course.docx']);
    assert.equal(after.row.canvas_id, before.row.canvas_id);
    assert.equal(after.embedded.canvas_file_id, before.row.canvas_id);
    assert.equal(after.row.module_item_id, before.row.module_item_id);
    assert.deepEqual(itemWrites(course), []);
    // The page reads as changed on Canvas, by the push the state forgot.
    await course.run('sync');
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('stays when the wrapper names another file, with what somebody put in it', async (t) => {
    const course = filesCourse(t, ALONE);
    await course.run('push');
    asOlderRelease(course);
    const theirs = replacedInCanvas(course, true);
    course.remove(DOCX);
    course.write('01-start/_files/handout.docx', 'handout');
    course.write(ITEM, wrapper({ ref: '_files/handout.docx' }));
    await course.run('push');
    assert.equal(course.canvas.file(theirs).bytes.toString(), 'theirs');
    assert.equal(
      course.canvas.file(look(course).row.canvas_id).bytes.toString(),
      'handout',
    );
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is asked for by its own id when the recorded one is gone', async (t) => {
    const course = filesCourse(t, ALONE);
    await course.run('push');
    asOlderRelease(course);
    const { row } = look(course);
    const state = course.state();
    state.modules['01-start'].items[ITEM].canvas_id = 6999;
    course.setState(state);
    course.write(DOCX, 'v2');
    await course.run('push');
    const after = look(course);
    assert.deepEqual(after.copies, ['01-start/course.docx']);
    assert.equal(after.row.module_item_id, row.module_item_id);
    assert.deepEqual(itemWrites(course), []);
  });
});
