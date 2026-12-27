const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * Other bytes uploaded in the Files area over a file of the course get an id of
 * their own, and the id the sync state has answers with that file from then on
 * (`p7b-b4-readback-api`). A prune followed the answer and deleted the file
 * somebody had just put there, bytes no run had brought down
 * (`p7b-restore-sync-prune`, requests 25 and 26).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const KEPT = '01-start/01-kept.md';
const SHOWS = '01-start/02-shows.md';
const DOCX = '01-start/_files/plan.docx';
const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [KEPT]: '---\ntitle: Kept\npublished: true\n---\n\nText\n',
  [SHOWS]: '---\ntitle: Shows\npublished: true\n---\n\n[x](_files/plan.docx)\n',
  [DOCX]: 'ours',
};
const WRAPPER =
  '---\ntitle: Plan\ncanvas_type: file\nfile_ref: _files/plan.docx\n' +
  'published: true\n---\n';

/** What the last run asked of files, and sent. */
const fileRequests = (course) =>
  course.canvas
    .requests()
    .map(({ method, url }) => `${method} ${new URL(url).pathname}`)
    .filter((each) => /\/files/.test(each));

/** Upload other bytes over a file in the Files area. */
function replacedInFiles(course, id) {
  const { name, folder } = course.canvas.file(id);
  const file = course.canvas.addFile({ name, folder, bytes: 'theirs' });
  course.canvas.replaceFile(id, file.id);
  course.canvas.repointFile(id, file.id);
  return file.id;
}

const SAID_ONCE =
  'Orphaned on Canvas (left there, as somebody renamed, replaced or locked it)';

/** That no later run lists the file, or asks Canvas for it. */
async function listedNoMore(course, command) {
  assert.equal(course.state().files[DOCX], undefined);
  assert.match(await course.run('status'), /Nothing to do/);
  const again = await course.run(command, { pruneCanvas: true });
  assert.doesNotMatch(again, /plan\.docx/);
  assert.deepEqual(fileRequests(course), []);
}

/** A pushed file whose page is gone here, and what stands in its place. */
async function orphaned(t) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  const { canvas_file_id: id } = course.state().files[DOCX];
  course.remove(SHOWS);
  return { course, id };
}

describe('a prune of an embedded file that somebody replaced in Canvas', () => {
  for (const command of ['push', 'sync']) {
    it(`leaves the file that is there and names it, on a ${command}`, async (t) => {
      const { course, id } = await orphaned(t);
      const theirs = replacedInFiles(course, id);
      const why = new RegExp(
        `_files/plan\\.docx: [^\\n]*: somebody uploaded other bytes over it in ` +
          `Canvas, and those are file ${theirs}, which no run brought here\\. ` +
          'Download it from the Files area of the course to have it here, or ' +
          'delete it there\\)',
      );

      const dry = await course.run(command, {
        pruneCanvas: true,
        dryRun: true,
      });
      assert.match(dry, why);
      assert.doesNotMatch(dry, /file nothing in course|1 file deleted/);
      // What the run itself asks, and only in a preview of a prune.
      assert.deepEqual(fileRequests(course), [`GET /api/v1/files/${id}`]);
      await course.run(command, { dryRun: true });
      assert.deepEqual(fileRequests(course), []);

      const out = await course.run(command, { pruneCanvas: true });
      assert.match(out, why);
      // The list above the question is of what the prune goes for.
      assert.match(
        out,
        /1 embedded file nothing in course\/ points at any more, to remove from Canvas:\n {2}- [^\n]*plan\.docx[^\n]*\n {2}Canvas is asked about each first: one that somebody replaced or renamed there, or that something still uses, is left, and the report says why\./,
      );
      // Once for that list, which says whether it is locked, and once more
      // right before the delete.
      const asked = `GET /api/v1/files/${id}`;
      assert.deepEqual(fileRequests(course), [asked, asked]);
      assert.equal(course.canvas.file(theirs).bytes.toString(), 'theirs');
      assert.equal(process.exitCode, 0);

      // Once: nothing here is about that file any more.
      assert.ok(out.includes(SAID_ONCE), out);
      await listedNoMore(course, command);
      assert.equal(course.canvas.file(theirs).bytes.toString(), 'theirs');
    });
  }

  it('deletes one that this course replaced itself', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const { canvas_file_id: first } = course.state().files[DOCX];
    course.write(DOCX, 'ours, changed');
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[DOCX];
    assert.notEqual(id, first);
    course.remove(SHOWS);
    for (const dryRun of [true, false]) {
      const out = await course.run('push', { pruneCanvas: true, dryRun });
      assert.match(out, /1 file deleted/);
    }
    assert.equal(course.canvas.file(id), undefined);
  });

  it('says in a dry run that a renamed one stays, as the run does', async (t) => {
    const { course, id } = await orphaned(t);
    course.canvas.file(id).name = 'mine.docx';
    for (const dryRun of [true, false]) {
      const out = await course.run('push', { pruneCanvas: true, dryRun });
      assert.match(out, /it is called "mine\.docx" on Canvas now/);
      assert.doesNotMatch(out, /1 file deleted/);
      assert.equal(out.match(/mine\.docx/g).length, 1, 'one line for it');
      assert.equal(out.includes(SAID_ONCE), !dryRun);
    }
    await listedNoMore(course, 'push');
    assert.ok(course.canvas.file(id));
  });

  it('is still listed after a prune that got no yes', async (t) => {
    const { course, id } = await orphaned(t);
    course.canvas.file(id).name = 'mine.docx';
    await course.run('push', { pruneCanvas: true, yes: false });
    process.exitCode = 0;
    assert.equal(course.state().files[DOCX].canvas_file_id, id);
    assert.match(await course.run('status'), /plan\.docx: embedded file/);
  });
});

describe('a prune of a file item whose file is replaced while it runs', () => {
  it('takes the item and leaves the file', async (t) => {
    const course = filesCourse(t, { ...TREE, [SHOWS]: WRAPPER });
    await course.run('push');
    const { canvas_id: id } = course.state().modules['01-start'].items[SHOWS];
    course.remove(SHOWS);
    course.write(KEPT, TREE[KEPT].replace('Text', 'Other text'));
    // The plan is made by the first write, and the prune comes last.
    const live = global.fetch;
    let theirs = null;
    global.fetch = async (url, init = {}) => {
      if (init.method === 'PUT') theirs ??= replacedInFiles(course, id);
      return live(url, init);
    };
    const out = await course.run('push', { pruneCanvas: true });
    global.fetch = live;
    assert.equal(course.canvas.file(theirs)?.bytes.toString(), 'theirs');
    assert.match(
      out,
      new RegExp(
        `02-shows\\.md was left on Canvas: [^\\n]*those are file ${theirs}`,
      ),
    );
    assert.equal(course.canvas.count('DELETE', /\/items\/\d+$/), 1);
  });
});

describe('an embedded file whose file item is gone on both sides', () => {
  const ITEM = '01-start/03-plan.md';
  for (const command of ['push', 'sync']) {
    it(`is listed and deleted by the first prune, a ${command}`, async (t) => {
      const course = filesCourse(t, { ...TREE, [ITEM]: WRAPPER });
      await course.run('push');
      const { canvas_file_id: id } = course.state().files[DOCX];
      const { module_item_id: item } =
        course.state().modules['01-start'].items[ITEM];
      course.canvas.dropItem(item);
      course.remove(ITEM);
      course.remove(SHOWS);
      assert.match(await course.run('status'), /plan\.docx: embedded file/);
      const dry = await course.run(command, {
        pruneCanvas: true,
        dryRun: true,
      });
      const out = await course.run(command, { pruneCanvas: true });
      for (const each of [dry, out]) assert.match(each, /1 file deleted/);
      assert.equal(course.canvas.file(id), undefined);
      assert.equal(process.exitCode, 0);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('goes with a module that is gone on both sides as well', async (t) => {
    const NEXT = '02-next/01-plan.md';
    const course = filesCourse(t, {
      ...TREE,
      '02-next/_category_.json': TREE['01-start/_category_.json'].replace(
        'Start", "position": 1',
        'Next", "position": 2',
      ),
      [NEXT]: WRAPPER.replace('_files/', '../01-start/_files/'),
    });
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[DOCX];
    course.canvas.dropModule(
      course.state().modules['02-next'].canvas_module_id,
    );
    course.remove('02-next');
    course.remove(SHOWS);
    const out = await course.run('push', { pruneCanvas: true });
    assert.match(out, /1 file deleted/);
    assert.equal(course.canvas.file(id), undefined);
    assert.match(await course.run('status'), /Nothing to do/);
  });
});
