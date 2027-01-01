const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * An unpublished file item goes to another file, or away, and the file it had
 * closed is one that a page shows: the run opens it at its end. A run that dies
 * before that leaves the file locked with no item on it, and the row that said
 * whose lock it was is on another file by then. The state has the file under
 * `pending_unlocks` from before the item is taken off until the run has judged
 * it, so the next run ends what that one began and `status` says so.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-start/01-basics.md';
const ITEM = '02-more/01-word.md';
const DOCX = '01-start/_files/key.docx';

const page = (published) =>
  `---\ntitle: Basics\npublished: ${published}\n---\n\n[Key](_files/key.docx)\n`;
const wrapper = (ref) =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: ${ref}\npublished: false\n---\n`;
const category = (label, position) =>
  JSON.stringify({ label, position, customProps: { published: true } });

const TREE = {
  '01-start/_category_.json': category('Start', 1),
  [PAGE]: page(true),
  [DOCX]: 'key',
  '01-start/_files/other.docx': 'other',
  '02-more/_category_.json': category('More', 2),
  [ITEM]: wrapper('../01-start/_files/key.docx'),
  '02-more/02-last.md': '---\ntitle: Last\npublished: true\n---\n\nLast.\n',
};

const UNLOCKED = /Unlocked on Canvas[^\n]*\n {2}- 01-start\/_files\/key\.docx/;
const WOULD = /Would unlock on Canvas[^\n]*\n {2}- 01-start\/_files\/key\.docx/;
const LEFT =
  /Locked on Canvas, and left locked[^\n]*\n {2}- 01-start\/_files\/key\.docx/;
const WOULD_LEAVE =
  /Locked on Canvas, and would be left locked[^\n]*\n {2}- 01-start\/_files\/key\.docx/;

const fileId = (course) => course.state().files[DOCX].canvas_file_id;
const isOpen = (course) =>
  course.canvas.file(fileId(course)).published !== false;
const marks = (course) => course.state().pending_unlocks;
const sent = (course) =>
  course.canvas
    .writes()
    .map(
      ({ method, url, body }) =>
        `${method} ${new URL(url).pathname.replace(/^.*?\/courses\/\d+/, '')}` +
        `${body?.locked === undefined ? '' : ` locked: ${body.locked}`}`,
    );

/** Each way to take the item off its file: what is changed here, and the flag. */
const WAYS = {
  'goes to another file': [
    (course) => course.write(ITEM, wrapper('../01-start/_files/other.docx')),
    {},
  ],
  'is pruned': [(course) => course.remove(ITEM), { pruneCanvas: true }],
  'goes with its module': [
    (course) => course.remove('02-more'),
    { pruneCanvas: true },
  ],
};

/** A course whose run died as it sent the request that opens the file. */
async function cut(t, way, tree = TREE) {
  const [change, flags] = WAYS[way];
  const at = await (async () => {
    const course = filesCourse(t, tree);
    await course.run('push');
    change(course);
    await course.run('push', flags);
    const all = sent(course);
    return all.findIndex((each) => / locked: false$/.test(each)) + 1;
  })();
  assert.ok(at > 0, 'the whole run opens the file');
  const course = filesCourse(t, tree);
  await course.run('push');
  change(course);
  await course.die('push', at, flags, { lost: true });
  assert.ok(!isOpen(course));
  return course;
}

describe('a run cut before it opened the file an item had closed', () => {
  for (const way of Object.keys(WAYS)) {
    for (const command of ['push', 'sync']) {
      it(`is finished by the next ${command} when the item ${way}`, async (t) => {
        const course = await cut(t, way);
        for (const preview of [
          await course.run('status'),
          await course.run(command, { dryRun: true }),
        ]) {
          assert.match(preview, WOULD);
          assert.deepEqual(sent(course), []);
        }

        const out = await course.run(command);
        assert.match(out, UNLOCKED);
        assert.deepEqual(sent(course), [
          `PUT /api/v1/files/${fileId(course)} locked: false`,
        ]);
        assert.ok(isOpen(course));
        assert.equal(marks(course), undefined);
        assert.equal(process.exitCode, 0);

        const after = await course.run(command);
        assert.doesNotMatch(after, /nlocked on Canvas/);
        assert.deepEqual(course.canvas.writes(), []);
      });
    }
  }

  it('is left by a pull, which keeps the mark', async (t) => {
    const course = await cut(t, 'goes to another file');
    await course.run('pull');
    assert.deepEqual(course.canvas.writes(), []);
    assert.match(await course.run('push'), UNLOCKED);
  });

  it('stays closed and is named when somebody touched the file since', async (t) => {
    const course = await cut(t, 'goes to another file');
    // Opened in Canvas and locked again: that lock is theirs.
    course.canvas.file(fileId(course)).updated_at = '2027-01-02T10:00:00Z';
    const status = await course.run('status');
    assert.doesNotMatch(status, WOULD);
    assert.match(status, WOULD_LEAVE);
    const out = await course.run('push');
    assert.match(out, LEFT);
    assert.match(out, /publish it in the Files area/);
    assert.deepEqual(course.canvas.writes(), []);
    assert.ok(!isOpen(course));
    assert.equal(marks(course), undefined);
  });

  it('is nobody to open once the file is open in Canvas', async (t) => {
    const course = await cut(t, 'goes to another file');
    course.canvas.file(fileId(course)).published = true;
    assert.doesNotMatch(await course.run('status'), /nlock on Canvas/);
    const out = await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
    assert.doesNotMatch(out, /nlocked on Canvas/);
    assert.equal(marks(course), undefined);
  });

  it('stays closed and is named when students see no page with it now', async (t) => {
    const course = await cut(t, 'goes to another file');
    course.write(PAGE, page(false));
    const out = await course.run('push');
    assert.match(out, /No student can see that page now, so the run left it/);
    assert.ok(!isOpen(course));
    assert.equal(marks(course), undefined);
  });

  it('stays closed when an unpublished item is on it again', async (t) => {
    const course = await cut(t, 'goes to another file');
    course.write(ITEM, wrapper('../01-start/_files/key.docx'));
    await course.run('push');
    assert.ok(!isOpen(course));
    assert.equal(marks(course), undefined);
  });
});

describe('a file Canvas would not open', () => {
  it('is opened by the next run, which the report of the first says', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write(ITEM, wrapper('../01-start/_files/other.docx'));
    course.canvas.failNext('PUT', new RegExp(`/files/${fileId(course)}$`));
    const out = await course.run('push');
    assert.equal(process.exitCode, 1);
    assert.match(out, /Canvas would not unlock it/);
    assert.match(out, /the next `push` or `sync` tries again/);
    assert.doesNotMatch(out, /no later run does/);
    process.exitCode = 0;

    assert.match(await course.run('push'), UNLOCKED);
    assert.ok(isOpen(course));
  });

  it('is said to be one Canvas would not show, where the read was refused', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const id = fileId(course);
    const row = course.state().modules['02-more'].items[ITEM];
    course.canvas.dropItem(row.module_item_id);
    course.remove(ITEM);
    course.canvas.failFile('GET', id);
    const out = await course.run('push');
    assert.equal(process.exitCode, 1);
    assert.match(out, /Canvas would not say whether it is still locked \(/);
    assert.doesNotMatch(out, /would not unlock it/);
    // Nothing says from when the lock is to be untouched, so no run opens it.
    assert.match(out, /of the course if it is; no later run does\./);
    assert.deepEqual(sent(course), []);
    assert.equal(marks(course), undefined);
    process.exitCode = 0;

    course.canvas.failFile('GET', id, { after: Infinity });
    course.canvas.reset();
    assert.doesNotMatch(await course.run('push'), /nlocked on Canvas/);
    assert.deepEqual(
      course.canvas
        .requests()
        .filter(({ url }) => url.endsWith(`/files/${id}`)),
      [],
    );
    assert.ok(course.canvas.file(id).published === false);
  });

  it('is opened by the next run when its item was deleted in Canvas too', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const id = fileId(course);
    const row = course.state().modules['02-more'].items[ITEM];
    course.canvas.dropItem(row.module_item_id);
    course.remove(ITEM);
    course.canvas.failNext('PUT', new RegExp(`/files/${id}$`));
    const out = await course.run('push');
    assert.equal(process.exitCode, 1);
    assert.match(out, /Canvas would not unlock it/);
    assert.match(out, /the next `push` or `sync` tries again/);
    process.exitCode = 0;

    assert.match(await course.run('push'), UNLOCKED);
    assert.ok(course.canvas.file(id).published !== false);
  });
});

describe('a run that reached its end', () => {
  for (const way of Object.keys(WAYS)) {
    it(`leaves no mark when the item ${way}`, async (t) => {
      const [change, flags] = WAYS[way];
      const course = filesCourse(t, TREE);
      await course.run('push');
      change(course);
      assert.match(await course.run('push', flags), UNLOCKED);
      assert.equal(marks(course), undefined);
    });
  }
});
