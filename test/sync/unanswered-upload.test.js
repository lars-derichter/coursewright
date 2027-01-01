const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const path = require('path');
const { setTimeout: sleep } = require('node:timers/promises');

const { applyRenames } = require('../../cli/course-changes');
const { hashText } = require('../../lib/project/hash');
const { filesCourse } = require('../helpers/files-course');
const { attachSyncStateListener } = require('../helpers/sync-state-listener');

attachSyncStateListener();

/**
 * Canvas opens a new upload to students, and the run locks the file in the next
 * request when an unpublished file item here closes it. That request needs the
 * id of the file, which only the answer to the upload gives. When the answer is
 * lost the file is on Canvas, open, and no row knows it: so the state has its
 * place from before the upload (`unanswered_uploads`), and the next run that
 * writes to Canvas looks there and locks what it finds.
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

const page = (text = '') =>
  `---\ntitle: Basics\npublished: true\n---\n\n[The course](_files/course.docx).${text}\n`;
const wrapper = (published) =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/course.docx\n` +
  `published: ${published}\n---\n`;
const category = (label, position) =>
  JSON.stringify({ label, position, customProps: { published: true } });

const TREE = {
  '01-start/_category_.json': category('Start', 1),
  [ITEM]: wrapper(false),
  [DOCX]: 'v1',
  '02-next/_category_.json': category('Next', 2),
  '02-next/01-more.md': '---\ntitle: More\npublished: true\n---\n\nMore.\n',
};

const MARK = {
  name: 'course.docx',
  folder: '01-start/_files',
  sha256: hashText('v1'),
};
const LATE =
  /Locked on Canvas after all[^\n]*\n {2}- 01-start\/_files\/course\.docx \(Canvas file 7000\)/;
const WOULD =
  /Would lock on Canvas after all[^\n]*\n {2}- 01-start\/_files\/course\.docx \(Canvas file 7000\)\n/;

const isOpen = (course, id = 7000) =>
  course.canvas.file(id).published !== false;
const locks = (course) =>
  course.canvas
    .writes()
    .filter(({ method, url }) => method === 'PUT' && FILE_PUT.test(url))
    .map(({ url, body }) => [Number(url.split('/').pop()), body]);
const paths = (course) =>
  course.canvas
    .requests()
    .map(({ method, url }) => `${method} ${new URL(url).pathname}`);

/** A first push whose upload of the binary gets no answer. */
async function lost(t, tree = TREE) {
  const course = filesCourse(t, tree);
  // The two modules, then the grant of the upload, then the upload.
  const { output, upload } = await course.unanswered('push', 4);
  assert.equal(upload, 0, 'the lost answer was that of the upload');
  assert.equal(process.exitCode, 1);
  assert.ok(isOpen(course), 'the upload is there, and open');
  process.exitCode = 0;
  return { course, output };
}

describe('a new file whose upload got no answer', () => {
  it('is no file of somebody else in the run that finds it', async (t) => {
    const { course } = await lost(t);
    const SOMEBODY = /A file of that name (is|was) on Canvas already/;
    // The previews cannot tell its contents, and say what hangs on them.
    for (const preview of [
      await course.run('status'),
      await course.run('push', { dryRun: true }),
    ]) {
      assert.match(preview, WOULD);
      assert.match(
        preview,
        /already[^\n]*\n[^\n]*, if that file has other contents than here\n/,
      );
    }
    const out = await course.run('push');
    assert.match(out, LATE);
    assert.doesNotMatch(out, SOMEBODY);
  });

  it('is named as one when other contents were there', async (t) => {
    const { course } = await lost(t);
    course.write(DOCX, 'v2, and longer');
    const out = await course.run('push');
    assert.match(out, LATE);
    assert.match(
      out,
      /A file of that name was on Canvas already[^\n]*\n[^\n]*took the place of Canvas file 7000/,
    );
  });

  it('is in the sync state by its place, and the run says so', async (t) => {
    const { course, output } = await lost(t);
    assert.deepEqual(course.state().unanswered_uploads, { [DOCX]: MARK });
    assert.match(
      output,
      /01-start\/_files\/course\.docx went to Canvas for an unpublished file item and no answer came back/,
    );
    assert.match(output, /The next `push` or `sync` looks for it and locks it/);
  });

  for (const command of ['push', 'sync']) {
    it(`is locked by the next ${command} for another module`, async (t) => {
      const { course } = await lost(t);
      const out = await course.run(command, { module: '02-next' });
      assert.equal(process.exitCode, 0);
      assert.ok(!isOpen(course));
      assert.match(out, LATE);
      assert.match(out, /got no answer to the upload/);
      assert.deepEqual(locks(course), [[7000, { locked: true }]]);
      assert.equal(course.state().unanswered_uploads, undefined);
      // The list of the course's files, and the folder: nothing else is asked.
      const asked = paths(course).filter((each) => /files|folders/.test(each));
      assert.deepEqual(asked, [
        'GET /api/v1/courses/4242/files',
        'GET /api/v1/courses/4242/folders/by_path/01-start/_files',
        'PUT /api/v1/files/7000',
      ]);
    });
  }

  it('is locked first by the next push, which then makes the item', async (t) => {
    const { course } = await lost(t);
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.ok(!isOpen(course));
    assert.match(out, LATE);
    assert.equal(course.state().unanswered_uploads, undefined);
    const [first] = course.canvas.writes();
    assert.equal(first.method, 'PUT');
    assert.match(first.url, /\/files\/7000$/);
    // The same bytes would open the file, so the run compares them first.
    assert.equal(course.canvas.count('GET', /\/download\/7000/), 1);
    assert.deepEqual(course.canvas.uploads, []);
    const row = course.state().modules['01-start'].items[ITEM];
    assert.equal(row.canvas_id, 7000);
    assert.equal(row.published, false);
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    assert.match(course.read(ITEM), /published: false/);
  });

  it('is announced by a dry run and by `status`, which write nothing', async (t) => {
    const { course } = await lost(t);
    for (const [command, options] of [
      ['push', { dryRun: true }],
      ['sync', { dryRun: true }],
      ['status', {}],
      ['status', { module: '02-next' }],
    ]) {
      const out = await course.run(command, options);
      assert.match(out, WOULD, command);
      // The danger and what to do about it, as the run that was cut off said.
      assert.match(
        out,
        /The upload had arrived, and students can open it now\. .* until then, lock it in the Files area of the course\./,
        command,
      );
      assert.deepEqual(course.canvas.writes(), [], command);
      assert.deepEqual(course.state().unanswered_uploads, { [DOCX]: MARK });
    }
  });

  it('is announced with a doubt when Canvas would not list the files', async (t) => {
    const { course } = await lost(t);
    course.canvas.failNext('GET', /\/courses\/4242\/files\?/);
    const out = await course.run('push', { dryRun: true });
    assert.match(out, /Would lock .*\n {2}- 01-start\/_files\/course\.docx\n/);
    assert.match(
      out,
      /Whether .*course\.docx is locked on Canvas could not be/,
    );
    assert.match(
      out,
      /If the upload reached Canvas, students can open it now\./,
    );
  });

  it('is left by a pull, which keeps the mark', async (t) => {
    const { course } = await lost(t);
    await course.run('pull');
    assert.deepEqual(course.canvas.writes(), []);
    assert.ok(isOpen(course));
    assert.deepEqual(course.state().unanswered_uploads, { [DOCX]: MARK });
  });

  it('stays open when the author publishes the item first', async (t) => {
    const { course } = await lost(t);
    course.write(ITEM, wrapper(true));
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.ok(isOpen(course));
    assert.doesNotMatch(out, /Locked on Canvas after all/);
    assert.deepEqual(locks(course), []);
    assert.equal(course.state().unanswered_uploads, undefined);
  });

  it('costs a run nothing once somebody locked it by hand', async (t) => {
    const { course } = await lost(t);
    course.canvas.file(7000).published = false;
    const out = await course.run('push', { module: '02-next' });
    assert.equal(process.exitCode, 0);
    assert.doesNotMatch(out, /Locked on Canvas after all/);
    assert.deepEqual(locks(course), []);
    assert.equal(course.state().unanswered_uploads, undefined);
  });

  it('keeps the mark when Canvas refuses the lock, and says so', async (t) => {
    const { course } = await lost(t);
    course.canvas.failNext('PUT', FILE_PUT);
    const out = await course.run('push', { module: '02-next' });
    assert.equal(process.exitCode, 1);
    assert.ok(isOpen(course));
    assert.match(out, /is open on Canvas as file 7000/);
    assert.deepEqual(course.state().unanswered_uploads, { [DOCX]: MARK });
    process.exitCode = 0;
    course.canvas.failNext(null, /./);
    assert.match(await course.run('push', { module: '02-next' }), LATE);
    assert.ok(!isOpen(course));
  });

  it('keeps the mark when Canvas will not list the files', async (t) => {
    const { course } = await lost(t);
    course.canvas.failList('files');
    const out = await course.run('push', { module: '02-next' });
    assert.equal(process.exitCode, 1);
    assert.match(out, /Canvas would not list the files of the course/);
    assert.deepEqual(course.state().unanswered_uploads, { [DOCX]: MARK });
  });
});

describe('an upload that never reached Canvas', () => {
  it('leaves a mark that the next run takes away without a word', async (t) => {
    const course = filesCourse(t, TREE);
    // Dies as it sends the upload, which Canvas never gets.
    await course.die('push', 6, {}, { lost: true });
    assert.deepEqual(course.canvas.fileList(), ['icons/note.svg']);
    assert.deepEqual(course.state().unanswered_uploads, { [DOCX]: MARK });
    const out = await course.run('push', { module: '02-next' });
    assert.equal(process.exitCode, 0);
    assert.doesNotMatch(out, /Locked on Canvas after all/);
    assert.deepEqual(locks(course), []);
    assert.equal(course.state().unanswered_uploads, undefined);
  });
});

describe('the mark of an upload', () => {
  it('is gone once the answer came', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.ok(!isOpen(course));
    assert.equal(course.state().unanswered_uploads, undefined);
  });

  it('is on disk before the upload is sent', async (t) => {
    const course = filesCourse(t, TREE);
    let seen;
    course.canvas.onUpload(() => {
      seen = course.state().unanswered_uploads;
    });
    await course.run('push');
    assert.deepEqual(seen, { [DOCX]: MARK });
  });

  it('is not made for a file that is to be open', async (t) => {
    const course = filesCourse(t, { ...TREE, [ITEM]: wrapper(true) });
    let seen = 'unasked';
    course.canvas.onUpload(() => {
      seen = course.state().unanswered_uploads;
    });
    await course.run('push');
    assert.equal(seen, undefined);
  });

  it('is made by a page that sends the binary of an unpublished item', async (t) => {
    const course = filesCourse(t, { ...TREE, [BASICS]: page() });
    let seen;
    course.canvas.onUpload(() => {
      seen ??= course.state().unanswered_uploads;
    });
    await course.run('push');
    assert.deepEqual(seen, { [DOCX]: MARK });
    assert.equal(process.exitCode, 0);
    assert.ok(!isOpen(course));
    assert.equal(course.state().unanswered_uploads, undefined);
  });

  it('goes when the item sends the file after the page got no answer', async (t) => {
    const course = filesCourse(t, { ...TREE, [BASICS]: page() });
    // The two modules, the grant, the upload: the page comes first.
    const { output, upload } = await course.unanswered('push', 4);
    assert.equal(upload, 0);
    assert.equal(process.exitCode, 1);
    assert.match(output, /01-start\/01-basics\.md: .*no answer came back/);
    // The item sent the same bytes in its own turn, and locked the file.
    assert.ok(!isOpen(course));
    assert.equal(course.state().unanswered_uploads, undefined);
    process.exitCode = 0;
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.doesNotMatch(out, /Locked on Canvas after all/);
    assert.ok(!isOpen(course));
  });

  it('is not made for new bytes over a file that is there', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write(DOCX, 'v2');
    let seen = 'unasked';
    course.canvas.onUpload(() => {
      seen = course.state().unanswered_uploads;
    });
    await course.run('push');
    assert.equal(seen, undefined);
  });
});

describe('an upload without an answer whose module a command renames', () => {
  /** The file is on Canvas, open, and then `rename-module` ran. */
  async function renamed(t) {
    const { course } = await lost(t);
    // The fake reads an upload with `arrayBuffer()`, which leaves the file open
    // until the event loop turns once. Windows renames no folder above it.
    await sleep(0);
    course.move('01-start', '01-begin');
    await applyRenames(
      [
        {
          fromDir: course.path(''),
          renames: [{ from: '01-start', to: '01-begin' }],
        },
      ],
      {
        courseDir: course.path(''),
        file: path.join(course.path(''), '..', '.canvas-sync.json'),
      },
    );
    assert.deepEqual(course.state().unanswered_uploads, {
      '01-begin/_files/course.docx': MARK,
    });
    return course;
  }

  /** That the first file is on no list but this one, until a prune takes it. */
  async function listedAndPruned(course) {
    assert.match(
      await course.run('status'),
      /Orphaned on Canvas[^]*Canvas file 7000: "course\.docx", which a file item was on/,
    );
    await course.run('push', { pruneCanvas: true });
    assert.equal(course.canvas.file(7000), undefined);
    assert.match(await course.run('status'), /Nothing to do/);
  }

  it('is locked by the next push, which names the file by its path now', async (t) => {
    const course = await renamed(t);
    const status = await course.run('status');
    assert.match(
      status,
      /- 01-begin\/_files\/course\.docx \(Canvas file 7000\)\n/,
    );
    const out = await course.run('push');
    assert.match(out, /after all[^\n]*\n {2}- 01-begin\/_files\/course\.docx/);
    assert.deepEqual(locks(course), [[7000, { locked: true }]]);
    assert.ok(!isOpen(course));
    assert.equal(course.state().unanswered_uploads, undefined);
    // The item is on that file, as it would be had the answer come.
    assert.equal(course.canvas.uploads.length, 0);
    const row = course.state().modules['01-begin'].items['01-begin/02-word.md'];
    assert.equal(row.canvas_id, 7000);
    assert.equal(row.published, false);
    assert.equal(course.state().left_files, undefined);
    assert.equal(course.canvas.count('GET', /\/download\/7000$/), 1);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is left beside the new one when its bytes are not those that were sent', async (t) => {
    // Somebody put a file there under that name since, for all this run knows.
    const course = await renamed(t);
    course.canvas.file(7000).bytes = Buffer.from('theirs');
    const out = await course.run('push');
    assert.match(out, /- 01-begin\/_files\/course\.docx \(Canvas file 7000\)/);
    assert.ok(!isOpen(course));
    assert.equal(course.canvas.uploads.length, 1);
    assert.equal(course.state().left_files, undefined);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is left beside the new one after a run of an earlier release', async (t) => {
    const course = await renamed(t);
    const state = course.state();
    for (const mark of Object.values(state.unanswered_uploads)) {
      delete mark.sha256;
    }
    course.setState(state);
    await course.run('push');
    assert.ok(!isOpen(course));
    assert.equal(course.canvas.uploads.length, 1);
    assert.equal(course.canvas.count('GET', /\/download\//), 0);
  });

  it('is listed once nothing here is for it, and a prune deletes it', async (t) => {
    const course = await renamed(t);
    course.remove('01-begin/02-word.md');
    course.remove('01-begin/_files');
    const out = await course.run('push');
    assert.match(out, /- 01-begin\/_files\/course\.docx \(Canvas file 7000\)/);
    assert.ok(!isOpen(course));
    await listedAndPruned(course);
  });

  it('keeps its mark when Canvas refuses the lock and the item then goes up', async (t) => {
    // The binary has its key now, and its upload to the new folder a mark too.
    const course = await renamed(t);
    course.canvas.failNext('PUT', FILE_PUT);
    const out = await course.run('push');
    assert.match(out, /is open on Canvas as file 7000/);
    assert.equal(process.exitCode, 1);
    assert.ok(isOpen(course), 'the file that was sent first is open still');
    assert.deepEqual(course.state().unanswered_uploads, {
      '01-start/_files/course.docx': MARK,
    });
    process.exitCode = 0;
    course.canvas.failNext(null, /./);

    const again = await course.run('push');
    assert.match(
      again,
      /after all[^\n]*\n {2}- 01-start\/_files\/course\.docx \(Canvas file 7000\)/,
    );
    assert.ok(!isOpen(course));
    assert.equal(course.state().unanswered_uploads, undefined);
    // The item has a file of its own by now.
    await listedAndPruned(course);
  });

  it('is locked as well when the author publishes the item now', async (t) => {
    // The item goes up to its new folder, beside the file that was sent first.
    const course = await renamed(t);
    course.write('01-begin/02-word.md', wrapper(true));
    await course.run('push');
    const { canvas_id: id } =
      course.state().modules['01-begin'].items['01-begin/02-word.md'];
    assert.notEqual(id, 7000);
    assert.ok(isOpen(course, id));
    await course.run('push');
    assert.ok(!isOpen(course), 'no item is on it');
    assert.ok(isOpen(course, id));
    assert.equal(course.state().unanswered_uploads, undefined);
    await listedAndPruned(course);
    assert.ok(isOpen(course, id));
  });
});
