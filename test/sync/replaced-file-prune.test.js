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
      assert.deepEqual(fileRequests(course), [`GET /api/v1/files/${id}`]);
      assert.equal(course.canvas.file(theirs).bytes.toString(), 'theirs');
      assert.equal(process.exitCode, 0);

      // Until somebody deletes it there, which the next prune takes note of.
      assert.equal(course.state().files[DOCX].canvas_file_id, id);
      course.canvas.dropFile(theirs);
      await course.run(command, { pruneCanvas: true });
      assert.equal(course.state().files[DOCX], undefined);
      assert.match(await course.run('status'), /Nothing to do/);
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
    }
    assert.ok(course.canvas.file(id));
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
