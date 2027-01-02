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
  // delete of the old one and of the file, the second upload. Before the answer
  // to the first move nothing says that the name was this course's to give, so
  // the file could be anybody's: it is named and stays. So is one that the run
  // was to delete.
  for (let at = 1; at <= 9; at += 1) {
    it(`are followed by a run that leaves none or names it: cut at write ${at}`, async (t) => {
      const course = await pushed(t, true, true);
      const old = course.state().modules['01-start'].items[T1].canvas_id;
      assert.notEqual(await course.die('sync', at), null);
      const out = await course.run('sync');
      assert.equal(process.exitCode, 0);
      // No more in all than the nine writes of a trade that was not cut, but
      // for the second upload, which goes again when it was cut itself.
      if (at > 1 && at < 8) assert.ok(at + course.canvas.writes().length <= 9);
      // An id answers with the file that replaced it.
      const isThere = String(course.canvas.file(old)?.id) === String(old);
      assert.equal(isThere, at === 1 || at === 6);
      if (isThere) {
        assert.match(
          out,
          new RegExp(
            `tb-1\\.docx" \\(Canvas file ${old}\\)|Canvas file ${old}: "tb-1\\.docx"`,
          ),
        );
        assert.ok(at === 1 || course.state().left_files[old]);
        if (at > 1) await course.run('sync', { pruneCanvas: true });
      }
      if (at > 1) await isSettled(course);
    });
  }

  /** Have write number `at` of a run fail: a move refused, or no answer. */
  async function failAt(course, at, command, { arrives = false } = {}) {
    const live = global.fetch;
    let writes = 0;
    let failing = null;
    global.fetch = async (url, init = {}) => {
      const { method = 'GET' } = init;
      const asked = `${method} ${url}`;
      if (method !== 'GET' && asked !== failing && (writes += 1) === at) {
        failing = asked;
        if (arrives) await live(url, init);
      }
      if (asked !== failing) return live(url, init);
      if (method === 'PUT') {
        return new Response('{"message":"not allowed"}', { status: 403 });
      }
      failing = null;
      throw new TypeError('fetch failed', {
        cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }),
      });
    };
    try {
      return await course.run(command);
    } finally {
      global.fetch = live;
      assert.equal(process.exitCode, 1);
      process.exitCode = 0;
    }
  }
  const sent = (course) =>
    course.canvas
      .writes()
      .map(({ method, url }) => `${method} ${new URL(url).pathname}`);

  // The run goes on after the request that failed, so the second item has its new
  // file, and the first is on the one that made way, under a number.
  for (const command of ['push', 'sync']) {
    for (const at of [3, 4]) {
      it(`give the file its own name back after a ${command} in which write ${at} failed`, async (t) => {
        const course = await pushed(t, true, true);
        const old = course.state().modules['01-start'].items[T1].canvas_id;
        const cut = await failAt(course, at, command);
        assert.deepEqual(documents(course), [TA, '01-start/_files/tb-1.docx']);
        assert.match(
          cut,
          new RegExp(
            'Left under a number on Canvas\\n' +
              ` {2}- ${T1}: its file is called "tb-1\\.docx" there \\(Canvas file ${old}\\)`,
          ),
        );
        for (const preview of [
          await course.run(command, { dryRun: true }),
          await course.run('status'),
        ]) {
          assert.match(
            preview,
            new RegExp(
              'Would be given its own name back on Canvas\\n' +
                ` {2}- ${TB}: would go from the name tb-1\\.docx to tb\\.docx there`,
            ),
          );
          assert.doesNotMatch(preview, /left under a number/);
          assert.deepEqual(course.canvas.writes(), []);
        }
        const out = await course.run(command);
        assert.equal(process.exitCode, 0);
        assert.match(
          out,
          new RegExp(
            'Given its own name back on Canvas\\n' +
              ` {2}- ${TB}: went from the name tb-1\\.docx to tb\\.docx there`,
          ),
        );
        // One move and the upload: the item keeps its place and its id.
        assert.deepEqual(sent(course), [
          `PUT /api/v1/files/${old}`,
          'POST /api/v1/courses/4242/files',
          'POST /upload',
        ]);
        await isSettled(course);
        const { items } = course.state().modules['01-start'];
        for (const row of Object.values(items)) {
          assert.equal(row.canvas_name, undefined);
          assert.equal(row.aside, undefined);
        }
      });
    }
  }

  for (const at of [1, 2]) {
    it(`give the file its own name back where Canvas refused move ${at}`, async (t) => {
      const course = await pushed(t, true, true);
      await failAt(course, at, 'push');
      const out = await course.run('push');
      assert.equal(process.exitCode, 0);
      assert.match(out, /Given its own name back on Canvas/);
      await isSettled(course);
    });
  }

  it('take the new file that Canvas has without its answer', async (t) => {
    const course = await pushed(t, true, true);
    await failAt(course, 4, 'push', { arrives: true });
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.doesNotMatch(out, /number/);
    assert.deepEqual(
      sent(course).map((each) => each.replace(/\d+$/, '')),
      [
        'POST /api/v1/courses/4242/modules/1000/items',
        'DELETE /api/v1/courses/4242/modules/1000/items/',
        'DELETE /api/v1/files/',
      ],
    );
    await isSettled(course);
  });

  it('leave a file that somebody put under that name since, and say so', async (t) => {
    const course = await pushed(t, true, true);
    await failAt(course, 3, 'push');
    const theirs = course.canvas.addFile({
      folder: '01-start/_files',
      name: 'tb.docx',
      bytes: 'theirs',
    });
    // Not under "Given its own name back": it did not get it.
    for (const preview of [
      await course.run('push', { dryRun: true }),
      await course.run('status'),
    ]) {
      assert.match(
        preview,
        new RegExp(
          'Would be kept under a number on Canvas \\(another file has its name\\)\\n' +
            ` {2}- ${TB}: would be called tb-\\d\\.docx there, because another ` +
            'file has the name tb\\.docx, if that file has other contents than ' +
            'here\\. To give it its own, rename',
        ),
      );
      assert.doesNotMatch(preview, /given its own name back/i);
    }
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.doesNotMatch(out, /Given its own name back/);
    assert.match(
      out,
      new RegExp(
        'Kept under a number on Canvas \\(another file has its name\\)\\n' +
          ` {2}- ${TB}: is called tb-\\d\\.docx there, because another file has ` +
          'the name tb\\.docx\\. To give it its own, rename or delete the other ' +
          'one in the Files area of the course, then rename this one',
      ),
    );
    assert.equal(String(course.canvas.file(theirs.id).bytes), 'theirs');
    assert.equal(bytesOf(course, T1), 'second');
    assert.doesNotMatch(await course.run('push'), /number/);
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('name the file of a trade that was cut and then taken back', async (t) => {
    const course = await pushed(t, true, true);
    await failAt(course, 3, 'push');
    course.write(T1, wrapper('T1', '_files/ta.docx', true));
    course.write(T2, wrapper('T2', '_files/tb.docx', true));
    const preview = await course.run('push', { dryRun: true });
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);
    const named = new RegExp(`- ${T1}: its file is called "tb-1\\.docx" there`);
    assert.match(preview, /Would be left under a number on Canvas/);
    assert.match(preview, named);
    assert.match(out, /Left under a number on Canvas/);
    assert.match(out, named);
  });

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

/**
 * Somebody locked the file of one of the two in Canvas, which reads there as
 * that item being unpublished, while its wrapper says `published: true`. The
 * item goes to the other binary, and the locked file is in the way of what
 * comes to its place: it is moved aside and deleted. What goes up in that place
 * is a file Canvas never had, which it opens. What was locked before a run is
 * locked after it, so the run locks that file in the request after the upload
 * and names it with the item that is on it (rule 3 of the lock of a file).
 */
describe('two file items that trade their binaries, one on a file somebody locked', () => {
  const T1 = '01-start/08-t1.md';
  const T2 = '01-start/09-t2.md';
  const TA = '01-start/_files/ta.docx';
  const TB = '01-start/_files/tb.docx';
  const LEFT_LOCKED = new RegExp(
    'Locked on Canvas, and left locked with a file item on it\\n' +
      ` {2}- ${TA} \\(Canvas file \\d+\\); ${T2} is on it now`,
  );
  const rowOf = (course, itemPath) =>
    course.state().modules[itemPath.split('/')[0]].items[itemPath];
  const fileOf = (course, itemPath) =>
    course.canvas.file(rowOf(course, itemPath).canvas_id);
  const requests = (course) =>
    course.canvas
      .writes()
      .map(
        ({ method, url }) =>
          `${method} ${new URL(url).pathname.replace(/^\/api\/v1(\/courses\/\d+)?/, '')}`,
      );

  /** Pushed, the file of the first locked in Canvas, and the two traded. */
  async function lockedAndTraded(t, { bytes = ['the first', 'second'] } = {}) {
    const course = filesCourse(t, {
      '01-start/_category_.json': category('Start', 1),
      [T1]: wrapper('T1', '_files/ta.docx', true),
      [T2]: wrapper('T2', '_files/tb.docx', true),
      [TA]: bytes[0],
      [TB]: bytes[1],
    });
    await course.run('push');
    fileOf(course, T1).published = false;
    course.write(T1, wrapper('T1', '_files/tb.docx', true));
    course.write(T2, wrapper('T2', '_files/ta.docx', true));
    return course;
  }

  it('leave the file in that place locked in a push, and say so', async (t) => {
    const course = await lockedAndTraded(t);
    const previews = [
      await course.run('push', { dryRun: true }),
      await course.run('status'),
    ];
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);

    // The document that was locked, in the place it was locked in.
    const there = fileOf(course, T2);
    assert.equal(`${there.folder}/${there.name}`, TA);
    assert.equal(String(there.bytes), 'the first');
    assert.equal(there.published, false);
    // Locked in the request after its upload, which is the last of the run.
    const sent = requests(course);
    assert.deepEqual(sent.slice(-2), [
      'POST /upload',
      `PUT /files/${there.id}`,
    ]);
    assert.match(out, LEFT_LOCKED);
    assert.match(out, /unpublished on Canvas, whatever it says here/);
    for (const preview of previews) {
      assert.match(
        preview,
        new RegExp(
          'Locked on Canvas, and would be left locked with a file item on it\\n' +
            ` {2}- ${TA} \\(Canvas file \\d+\\); ${T2} would be on it`,
        ),
      );
    }
    assert.deepEqual(lockLines(previews[0]), lockLines(out));

    // The item that left the locked file is on one nobody locked: a push leaves
    // a lock on the file it was set on, and that file is gone.
    assert.notEqual(fileOf(course, T1).published, false);
    assert.equal(String(fileOf(course, T1).bytes), 'second');

    // As a lock set in Canvas: a push leaves it, and a sync takes it.
    assert.equal(rowOf(course, T2).published, true);
    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
    assert.match(await course.run('sync'), /1 item marked unpublished/);
    assert.deepEqual(course.canvas.writes(), []);
    assert.match(course.read(T2), /^published: false$/m);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('leave it locked when the two binaries have the same bytes', async (t) => {
    const course = await lockedAndTraded(t, { bytes: ['same', 'same'] });
    const preview = await course.run('push', { dryRun: true });
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);
    const there = fileOf(course, T2);
    assert.equal(`${there.folder}/${there.name}`, TA);
    assert.equal(there.published, false);
    assert.match(out, LEFT_LOCKED);
    assert.deepEqual(lockLines(preview), lockLines(out));
  });

  it('leave both closed in a sync, which takes the lock along as well', async (t) => {
    const course = await lockedAndTraded(t);
    const preview = await course.run('sync', { dryRun: true });
    // The item reads `published: true` here, and the line says where it is not.
    for (const ahead of [preview, await course.run('status')]) {
      assert.match(
        ahead,
        new RegExp(
          'Would be locked on Canvas for an unpublished file item\\n' +
            ` {2}- ${TB}; ${T1} would close it\\. That item is unpublished on ` +
            'Canvas, and published here\\.\\n',
        ),
      );
    }
    const out = await course.run('sync');
    assert.equal(process.exitCode, 0);
    assert.equal(fileOf(course, T2).published, false);
    assert.equal(String(fileOf(course, T2).bytes), 'the first');
    assert.match(out, LEFT_LOCKED);
    assert.match(out, /unpublished on Canvas, and here as well/);
    // The item that somebody unpublished in Canvas closes the file it goes to.
    assert.equal(fileOf(course, T1).published, false);
    assert.match(
      out,
      new RegExp(
        'Locked on Canvas for an unpublished file item\\n' +
          ` {2}- ${TB} \\(Canvas file \\d+\\); ${T1} closes it`,
      ),
    );
    assert.deepEqual(lockLines(preview), lockLines(out));
    assert.match(course.read(T1), /^published: false$/m);
    assert.match(course.read(T2), /^published: false$/m);
    assert.match(await course.run('status'), /Nothing to do/);
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('open the place for the item that had closed it itself', async (t) => {
    // No lock of somebody's: the first item is unpublished here, which closed
    // its file. It closes the one it goes to, and the other item is published.
    const course = filesCourse(t, {
      '01-start/_category_.json': category('Start', 1),
      [T1]: wrapper('T1', '_files/ta.docx', false),
      [T2]: wrapper('T2', '_files/tb.docx', true),
      [TA]: 'the first',
      [TB]: 'second',
    });
    await course.run('push');
    assert.equal(fileOf(course, T1).published, false);
    course.write(T1, wrapper('T1', '_files/tb.docx', false));
    course.write(T2, wrapper('T2', '_files/ta.docx', true));
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.notEqual(fileOf(course, T2).published, false);
    assert.equal(fileOf(course, T1).published, false);
    assert.doesNotMatch(out, /left locked/);
  });

  // In two modules, with the binary of the other one's folder: the bytes of each
  // go up in the folder of the file its item had, so nothing is in the way and
  // the locked file is deleted where it is.
  for (const command of ['push', 'sync']) {
    it(`leave the binary locked that goes up in another folder: ${command}`, async (t) => {
      const W1 = '01-start/02-word.md';
      const W2 = '02-next/02-word.md';
      const A = '01-start/_files/a.docx';
      const C = '02-next/_files/c.docx';
      const course = filesCourse(t, {
        '01-start/_category_.json': category('Start', 1),
        '02-next/_category_.json': category('Next', 2),
        [W1]: wrapper('W1', '_files/a.docx', true),
        [W2]: wrapper('W2', '_files/c.docx', true),
        [A]: 'the a',
        [C]: 'the c',
      });
      await course.run('push');
      fileOf(course, W2).published = false;
      course.write(W1, wrapper('W1', `../${C}`, true));
      course.write(W2, wrapper('W2', `../${A}`, true));
      const preview = await course.run(command, { dryRun: true });
      const out = await course.run(command);
      assert.equal(process.exitCode, 0);
      const there = fileOf(course, W1);
      assert.equal(String(there.bytes), 'the c');
      assert.equal(there.published, false);
      assert.match(
        out,
        new RegExp(
          'Locked on Canvas, and left locked with a file item on it\\n' +
            ` {2}- ${C} \\(Canvas file ${there.id}\\); ${W1} is on it now`,
        ),
      );
      assert.deepEqual(lockLines(preview), lockLines(out));
      const sent = requests(course);
      const at = sent.indexOf(`PUT /files/${there.id}`);
      assert.equal(sent[at - 1], 'POST /upload');
    });
  }

  // No trade: the item on the locked file is gone here, and a published one of
  // another module takes its binary. The prune deletes the locked file, and the
  // bytes go up in the folder of the file the other item had.
  it('leave the binary locked that an item takes from one that is gone here', async (t) => {
    const GONE = '01-start/02-word.md';
    const TAKES = '02-next/02-word.md';
    const A = '01-start/_files/a.docx';
    const course = filesCourse(t, {
      '01-start/_category_.json': category('Start', 1),
      '02-next/_category_.json': category('Next', 2),
      [GONE]: wrapper('Gone', '_files/a.docx', true),
      [TAKES]: wrapper('Takes', '_files/c.docx', true),
      [A]: 'the a',
      '02-next/_files/c.docx': 'the c',
    });
    await course.run('push');
    const locked = fileOf(course, GONE);
    locked.published = false;
    course.remove(GONE);
    course.write(TAKES, wrapper('Takes', `../${A}`, true));
    const preview = await course.run('push', {
      dryRun: true,
      pruneCanvas: true,
    });
    const out = await course.run('push', { pruneCanvas: true });
    assert.equal(process.exitCode, 0);
    assert.equal(course.canvas.file(locked.id), undefined);
    const there = fileOf(course, TAKES);
    assert.equal(String(there.bytes), 'the a');
    assert.equal(there.published, false);
    assert.match(
      out,
      new RegExp(
        'Locked on Canvas, and left locked with a file item on it\\n' +
          ` {2}- ${A} \\(Canvas file ${there.id}\\); ${TAKES} is on it now`,
      ),
    );
    assert.deepEqual(lockLines(preview), lockLines(out));
    const sent = requests(course);
    const at = sent.indexOf(`PUT /files/${there.id}`);
    assert.equal(sent[at - 1], 'POST /upload');
  });

  // The file of the second is the locked one: it gets the name of the first, the
  // second sends its contents over it, and it stays locked. What it had held goes
  // up with the first, as a file Canvas opens, and is locked for that.
  const BOTH = (out) =>
    [T1, T2].map((itemPath, i) =>
      new RegExp(
        ` {2}- ${[TB, TA][i]} \\(Canvas file \\d+\\); ${itemPath} is on it now`,
      ).test(out),
    );
  const WITH_CONTENTS = new RegExp(
    ` {2}- ${TB} \\(Canvas file \\d+\\); ${T1} is on it now\\n` +
      ' {2}Somebody had locked this file in Canvas\\. The run sent it to ' +
      'another place there, and locked it in the request after that\\.',
  );
  async function secondLocked(t, [one, two] = [true, true]) {
    const course = filesCourse(t, {
      '01-start/_category_.json': category('Start', 1),
      [T1]: wrapper('T1', '_files/ta.docx', one),
      [T2]: wrapper('T2', '_files/tb.docx', two),
      [TA]: 'the first',
      [TB]: 'second',
    });
    await course.run('push');
    if (two) fileOf(course, T2).published = false;
    course.write(T1, wrapper('T1', '_files/tb.docx', one));
    course.write(T2, wrapper('T2', '_files/ta.docx', two));
    return course;
  }

  for (const command of ['push', 'sync']) {
    for (const options of [{}, { pruneCanvas: true }]) {
      const flag = options.pruneCanvas ? ' that prunes' : '';
      it(`close both where the locked file stays, in a ${command}${flag}`, async (t) => {
        const course = await secondLocked(t);
        const preview = await course.run(command, { ...options, dryRun: true });
        assert.deepEqual(course.canvas.writes(), []);
        const out = await course.run(command, options);
        assert.equal(process.exitCode, 0);

        assert.equal(String(fileOf(course, T1).bytes), 'second');
        assert.equal(String(fileOf(course, T2).bytes), 'the first');
        for (const itemPath of [T1, T2]) {
          assert.equal(fileOf(course, itemPath).published, false);
        }
        // The one that is new on Canvas in the request after its upload, and the
        // other one is locked already.
        const sent = requests(course);
        const at = sent.indexOf(`PUT /files/${fileOf(course, T1).id}`);
        assert.equal(sent[at - 1], 'POST /upload');
        assert.equal(sent.length, 10);

        assert.match(out, LEFT_LOCKED);
        assert.match(out, WITH_CONTENTS);
        assert.deepEqual(BOTH(out), [true, true]);
        assert.deepEqual(lockLines(preview), lockLines(out));
        const marked = (text) => /^ {2}Locally: .*$/m.exec(text)?.[0];
        assert.equal(
          marked(out),
          command === 'sync'
            ? '  Locally: 2 items marked unpublished'
            : undefined,
        );
        assert.equal(marked(preview), marked(out));
        assert.match(
          preview,
          new RegExp(
            ` {2}- ${TB}; ${T1} would be on it\\n {2}Somebody had locked this ` +
              'file in Canvas\\. The run would send it to another place there',
          ),
        );
        const here = command === 'push';
        for (const itemPath of [T1, T2]) {
          assert.match(
            course.read(itemPath),
            new RegExp(`^published: ${here}$`, 'm'),
          );
        }
        assert.match(
          out,
          here ? /whatever it says here/ : /on Canvas, and here as well/,
        );

        // A push leaves it so, and a sync takes both.
        await course.run('push');
        assert.deepEqual(course.canvas.writes(), []);
        await course.run('sync');
        assert.deepEqual(course.canvas.writes(), []);
        for (const itemPath of [T1, T2]) {
          assert.match(course.read(itemPath), /^published: false$/m);
          assert.equal(rowOf(course, itemPath).locked_place, undefined);
        }
        assert.match(await course.run('status'), /Nothing to do/);
      });
    }
  }

  it('list both as unpublished under a status, in course order', async (t) => {
    const course = await secondLocked(t);
    const out = await course.run('status');
    assert.match(out, / {2}Locally: 2 items marked unpublished/);
    assert.match(
      out,
      new RegExp(
        `Unpublished \\(2, hidden from students\\)\\n {2}- ${T1}\\n {2}- ${T2}$`,
        'm',
      ),
    );
  });

  it('open the contents that an unpublished item had closed for a published one', async (t) => {
    // No lock of somebody's: the second item is unpublished here, and its file
    // stays closed for it. The first is published, and so is what it sends.
    const course = await secondLocked(t, [true, false]);
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.equal(fileOf(course, T2).published, false);
    assert.notEqual(fileOf(course, T1).published, false);
    assert.doesNotMatch(out, /left locked/);
  });

  it('leave what is new at the old path of a renamed file open', async (t) => {
    // The second binary got another name here, and another one has its name.
    const TC = '01-start/_files/tc.docx';
    const course = await secondLocked(t);
    course.move(TB, TC);
    course.write(TB, 'a third one');
    course.write(T2, wrapper('T2', '_files/tc.docx', true));
    const out = await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.equal(fileOf(course, T2).published, false);
    assert.equal(String(fileOf(course, T2).bytes), 'second');
    assert.notEqual(fileOf(course, T1).published, false);
    assert.doesNotMatch(out, /Somebody had locked this file/);
  });

  // The contents go over the file of the other item in both modules, so neither
  // file gets another name, and the locked one is the first or the second.
  for (const locked of [0, 1]) {
    it(`close both where the two have one name in two modules: file ${locked + 1}`, async (t) => {
      const items = ['01-start/02-word.md', '02-next/02-word.md'];
      const binaries = ['01-start/_files/n.docx', '02-next/_files/n.docx'];
      const course = filesCourse(t, {
        '01-start/_category_.json': category('Start', 1),
        '02-next/_category_.json': category('Next', 2),
        [items[0]]: wrapper('One', '_files/n.docx', true),
        [items[1]]: wrapper('Two', '_files/n.docx', true),
        [binaries[0]]: 'the first',
        [binaries[1]]: 'second',
      });
      await course.run('push');
      fileOf(course, items[locked]).published = false;
      course.write(items[0], wrapper('One', `../${binaries[1]}`, true));
      course.write(items[1], wrapper('Two', `../${binaries[0]}`, true));
      const preview = await course.run('push', { dryRun: true });
      const out = await course.run('push');
      assert.equal(process.exitCode, 0);
      for (const itemPath of items) {
        assert.equal(fileOf(course, itemPath).published, false);
        assert.match(out, new RegExp(`\\); ${itemPath} is on it now`));
      }
      assert.deepEqual(lockLines(preview), lockLines(out));
    });
  }

  // A run that is cut off leaves the contents closed that somebody had closed,
  // or sends them closed in the next run, whichever file the lock was on.
  for (const [which, start, holds] of [
    ['first', lockedAndTraded, T2],
    ['second', secondLocked, T1],
  ]) {
    for (let at = 1; at <= 11; at += 1) {
      it(`keep what the ${which} had closed after a run that was cut at write ${at}`, async (t) => {
        const course = await start(t);
        if ((await course.die('push', at)) === null) return;
        const out = await course.run('push');
        assert.equal(process.exitCode, 0);
        const file = fileOf(course, holds);
        assert.equal(file.published, false, out);
        assert.equal(
          String(file.bytes),
          which === 'first' ? 'the first' : 'second',
        );
      });
    }
  }
});
