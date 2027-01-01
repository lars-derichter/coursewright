const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { lockLines } = require('../helpers/lock-lines');

/**
 * Two file items that trade their binaries in one run, while a page shows one of
 * them. Each file on Canvas is in the way of the other then, and a file that
 * comes to a name that is taken gets one with a number behind it
 * (`clearPlace` in `lib/sync/apply.js`).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const category = (label, position) =>
  `${JSON.stringify({ label, position, customProps: { published: true } })}\n`;
const wrapper = (title, ref, published) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\n` +
  `published: ${published}\n---\n`;

const ONE = '01-start/02-one.md';
const TWO = '02-next/01-two.md';
const OWN = '01-start/_files/own.docx';

/** `folder` has the binary that the page shows. */
async function traded(t, { folder, bytes }) {
  const plan = `${folder}/_files/plan.docx`;
  const from = (module) =>
    module === folder ? '_files/plan.docx' : `../${plan}`;
  const course = filesCourse(t, {
    '01-start/_category_.json': category('Start', 1),
    '02-next/_category_.json': category('Next', 2),
    '01-start/01-basics.md':
      '---\ntitle: Basics\npublished: true\n---\n\n' +
      `[Plan](${from('01-start')})\n`,
    [ONE]: wrapper('One', from('01-start'), false),
    [TWO]: wrapper('Two', `../${OWN}`, false),
    [plan]: 'plan',
    [OWN]: bytes,
  });
  await course.run('push');
  const id = course.state().files[plan].canvas_file_id;
  course.write(ONE, wrapper('One', '_files/own.docx', false));
  course.write(TWO, wrapper('Two', from('02-next'), true));
  return { course, plan, id };
}

const CASES = [
  { folder: '01-start', bytes: 'plan', what: 'the same contents, one folder' },
  { folder: '01-start', bytes: 'own', what: 'other contents, one folder' },
  { folder: '02-next', bytes: 'plan', what: 'the same contents, two folders' },
  { folder: '02-next', bytes: 'own', what: 'other contents, two folders' },
];

describe('two file items that trade their binaries in one run', () => {
  for (const { what, ...how } of CASES) {
    it(`have a preview that says what the run does: ${what}`, async (t) => {
      const { course } = await traded(t, how);
      const previews = [
        await course.run('push', { dryRun: true }),
        await course.run('status'),
      ];
      const out = await course.run('push');
      assert.equal(process.exitCode, 0);
      const numbered = (text) => text.match(/\b[\w-]+-1\.docx\b/g);
      for (const preview of previews) {
        assert.deepEqual(numbered(preview), numbered(out));
        assert.deepEqual(lockLines(preview), lockLines(out));
      }
    });
  }

  for (const { what, ...how } of CASES) {
    it(`leave the file of the page its name: ${what}`, async (t) => {
      const { course, plan, id } = await traded(t, how);
      const out = await course.run('push');
      assert.equal(process.exitCode, 0);
      assert.equal(course.state().files[plan].canvas_file_id, id);
      const file = course.canvas.file(id);
      assert.equal(`${file.folder}/${file.name}`, plan);
      // The item that comes to it is on that file, and not on a second one.
      const { items } = course.state().modules['02-next'];
      assert.equal(items[TWO].canvas_id, id);
      assert.equal(file.published, true);
      assert.deepEqual(lockLines(out), [
        `opened ${plan} 01-start/01-basics.md ${TWO}`,
      ]);
      assert.deepEqual(
        course.canvas.fileList().filter((name) => name.endsWith('.docx')),
        [plan, OWN].sort(),
      );
      await course.run('push');
      assert.deepEqual(course.canvas.writes(), []);
    });
  }
});

/**
 * A file item goes to a binary that a page shows, and another one, which is
 * first in its turn, to the binary it leaves. That moves the file of the former
 * beside that of the page, which nobody has asked Canvas for by then.
 */
describe('a file that is moved beside the file of a page', () => {
  const PLAN = '01-start/_files/plan.docx';
  for (const bytes of ['plan', 'own']) {
    const what = bytes === 'plan' ? 'the same' : 'other';
    it(`is not taken for it in a preview: ${what} contents`, async (t) => {
      const course = filesCourse(t, {
        '01-start/_category_.json': category('Start', 1),
        '02-next/_category_.json': category('Next', 2),
        '01-start/01-basics.md':
          '---\ntitle: Basics\npublished: true\n---\n\n' +
          '[Plan](_files/plan.docx)\n',
        [ONE]: wrapper('One', '_files/other.docx', false),
        [TWO]: wrapper('Two', `../${OWN}`, false),
        [PLAN]: 'plan',
        '01-start/_files/other.docx': 'other',
        [OWN]: bytes,
      });
      await course.run('push');
      const id = course.state().files[PLAN].canvas_file_id;
      course.write(ONE, wrapper('One', '_files/own.docx', false));
      course.write(TWO, wrapper('Two', `../${PLAN}`, true));
      const previews = [
        await course.run('push', { dryRun: true }),
        await course.run('status'),
      ];
      const out = await course.run('push');
      assert.equal(process.exitCode, 0);
      const { items } = course.state().modules['02-next'];
      assert.equal(items[TWO].canvas_id, id);
      // The file of the page was open, so nothing is opened for the item.
      assert.deepEqual(lockLines(out), []);
      // It made place under the name plan-1.docx, and the run deleted it once
      // no item was on it: no line says where a file went that is not there.
      assert.deepEqual(
        course.canvas.fileList().filter((name) => name.endsWith('.docx')),
        [PLAN, OWN].sort(),
      );
      assert.doesNotMatch(out, /plan-1\.docx/);
      for (const preview of previews) {
        assert.deepEqual(lockLines(preview), []);
        assert.doesNotMatch(preview, /plan-1\.docx/);
      }
    });
  }
});

/**
 * The same where no page shows either. Each item leaves the file that the other
 * one comes to, so the first of them makes place under a number (`tb-1.docx`)
 * and gets a new file: once its old one is on no item, nothing knows it.
 */
describe('two file items that trade their binaries, with no page on them', () => {
  const T1 = '01-start/08-t1.md';
  const T2 = '01-start/09-t2.md';
  const TA = '01-start/_files/ta.docx';
  const TB = '01-start/_files/tb.docx';
  const documents = (course) =>
    course.canvas
      .fileList()
      .filter((name) => name.endsWith('.docx'))
      .sort();

  async function pushed(t, one, two) {
    const course = filesCourse(t, {
      '01-start/_category_.json': category('Start', 1),
      [T1]: wrapper('T1', '_files/ta.docx', one),
      [T2]: wrapper('T2', '_files/tb.docx', two),
      [TA]: 'the first',
      [TB]: 'second',
    });
    await course.run('push');
    course.write(T1, wrapper('T1', '_files/tb.docx', one));
    course.write(T2, wrapper('T2', '_files/ta.docx', two));
    return course;
  }

  const bytesOf = (course, itemPath) => {
    const row = course.state().modules['01-start'].items[itemPath];
    return String(course.canvas.file(row.canvas_id).bytes);
  };

  async function isSettled(course) {
    assert.deepEqual(documents(course), [TA, TB]);
    assert.equal(course.state().left_files, undefined);
    assert.equal(bytesOf(course, T1), 'second');
    assert.equal(bytesOf(course, T2), 'the first');
    const after = await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    assert.match(after, /Everything is already in sync/);
  }

  for (const one of [true, false]) {
    for (const two of [true, false]) {
      it(`leave no third file: published ${one} and ${two}`, async (t) => {
        const course = await pushed(t, one, two);
        const previews = [
          await course.run('sync', { dryRun: true }),
          await course.run('status'),
        ];
        const out = await course.run('sync');
        assert.equal(process.exitCode, 0);
        assert.match(
          out,
          /- 01-start\/_files\/ta\.docx: went from the name tb\.docx to ta\.docx there/,
        );
        for (const preview of previews) {
          assert.match(
            preview,
            /- 01-start\/_files\/ta\.docx: would go from the name tb\.docx to ta\.docx there/,
          );
        }
        for (const text of [...previews, out]) {
          assert.doesNotMatch(text, /tb-1\.docx/);
        }
        await isSettled(course);
      });
    }
  }

  // Both moves, the first upload in its two requests, the new module item, the
  // delete of the old one and of the file, the second upload. Before the upload
  // is recorded nothing says that the name was this course's to give, so the
  // file could be anybody's: it is named and stays.
  for (let at = 1; at <= 9; at += 1) {
    it(`are followed by a run that leaves none or names it: cut at write ${at}`, async (t) => {
      const course = await pushed(t, true, true);
      const old = course.state().modules['01-start'].items[T1].canvas_id;
      assert.notEqual(await course.die('sync', at), null);
      const out = await course.run('sync');
      assert.equal(process.exitCode, 0);
      if (course.canvas.file(old)) {
        assert.match(
          out,
          new RegExp(
            `tb-1\\.docx" \\(Canvas file ${old}\\)|Canvas file ${old}: "tb-1\\.docx"`,
          ),
        );
        assert.ok(at <= 4 || course.state().left_files[old]);
        if (at > 4) await course.run('sync', { pruneCanvas: true });
      }
      if (at > 4) await isSettled(course);
    });
  }

  it('name the file by the name it has when Canvas refuses the delete', async (t) => {
    const course = await pushed(t, true, true);
    const old = course.state().modules['01-start'].items[T1].canvas_id;
    const allow = course.canvas.refuseDeletes?.('files');
    const live = global.fetch;
    global.fetch = async (url, init = {}) =>
      init.method === 'DELETE' && url.endsWith(`/files/${old}`)
        ? new Response('{"message":"not allowed"}', { status: 403 })
        : live(url, init);
    const out = await course.run('sync');
    global.fetch = live;
    allow?.();
    assert.equal(process.exitCode, 1);
    process.exitCode = 0;
    assert.match(
      out,
      new RegExp(`Canvas would not delete file ${old} \\("tb-1\\.docx"\\)`),
    );
    assert.equal(course.state().left_files[old].name, 'tb-1.docx');
    assert.match(await course.run('status'), /tb-1\.docx/);
    await course.run('sync', { pruneCanvas: true });
    assert.equal(process.exitCode, 0);
    await isSettled(course);
  });

  it('leave a file that somebody renamed in Canvas where it is', async (t) => {
    const course = await pushed(t, true, true);
    const old = course.state().modules['01-start'].items[T1].canvas_id;
    // Theirs by now, and called as the binary that goes up in its place.
    course.canvas.file(old).name = 'theirs.docx';
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.ok(course.canvas.file(old));
    assert.match(out, /theirs\.docx/);
  });
});
