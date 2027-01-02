const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * What the row of a file item says of its publish state in a sync state that a
 * run left halfway. In the live run of part 7b (`p7b-g5a-cut`, `p7b-g5b-cut`) an
 * unpublished wrapper read `published: true` there, although nothing had opened
 * its file and the lock of the new one had landed.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const ITEM = '01-start/02-word.md';
const OTHER = '01-start/03-other.md';
const wrapper = (ref, title = 'Word') =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${ref}.docx\n` +
  'published: false\n---\n';
const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  '01-start/01-page.md': '---\ntitle: Page\npublished: true\n---\n\nText\n',
  [ITEM]: wrapper('a'),
  // On the same file, which it stays on.
  [OTHER]: wrapper('a', 'Other'),
  '01-start/_files/a.docx': 'a',
  '01-start/_files/b.docx': 'b',
};

/** Each file item's row against what Canvas has for the module item it names. */
function rowsAgainstCanvas(course) {
  const { canvas_module_id: id, items } = course.state().modules['01-start'];
  const listed = course.canvas.items(id);
  return Object.entries(items)
    .filter(([, row]) => row.canvas_type === 'file')
    .map(([itemPath, row]) => {
      const item = listed.find((each) => each.id === row.module_item_id);
      return {
        itemPath,
        row: row.published,
        canvas: course.canvas.file(item.content_id).published !== false,
      };
    });
}

describe('the row of an unpublished file item in a run that was cut off', () => {
  for (const command of ['push', 'sync']) {
    it(`says unpublished on the way to another file, in a ${command}`, async (t) => {
      for (let at = 1; ; at += 1) {
        const course = filesCourse(t, TREE);
        await course.run('push');
        course.write(ITEM, wrapper('b'));
        const died = await course.die(command, at, {}, { lost: true });
        if (died === null) {
          assert.ok(at > 5, 'it died at each write');
          break;
        }
        for (const { itemPath, row, canvas } of rowsAgainstCanvas(course)) {
          assert.equal(row, canvas, `${itemPath}, write ${at}, ${died}`);
          assert.equal(row, false, `${itemPath}, write ${at}, ${died}`);
        }
        await course.run(command);
        assert.match(await course.run('status'), /Nothing to do/, died);
        assert.ok(rowsAgainstCanvas(course).every(({ canvas }) => !canvas));
        mock.restoreAll();
      }
    });
  }

  it('says published while its own file may be open, and no longer', async (t) => {
    // The same bytes over the file, which Canvas opens. The state no longer
    // knows them, as after a run of an earlier version.
    for (let at = 1; ; at += 1) {
      const course = filesCourse(t, {
        ...TREE,
        [OTHER]: '---\ntitle: Other\n---\n',
      });
      await course.run('push');
      const state = course.state();
      state.modules['01-start'].items[ITEM].local_hash = 'sha256:other';
      course.setState(state);
      course.canvas.refuseDownloads();
      const died = await course.die('push', at);
      if (died === null) {
        assert.ok(at > 2, 'it died at each write');
        break;
      }
      const open = died === 'POST /upload';
      const { [ITEM]: row } = course.state().modules['01-start'].items;
      if (open) assert.equal(row.published, true, died);
      await course.run('push');
      assert.ok(rowsAgainstCanvas(course).every((each) => !each.row));
      assert.ok(rowsAgainstCanvas(course).every((each) => !each.canvas));
      mock.restoreAll();
    }
  });
});

describe('the row of a published file item that a push closes with another one', () => {
  // Unpublished wins for two file items on one file, and a push writes no file
  // here. The row of the published one goes on saying published: that is what
  // has the next pull or sync write `published: false` into its file, as the
  // report of the push says, also once the other item is off the file.
  const FIRST = '01-start/00-first.md';
  const A = '01-start/_files/a.docx';
  const published = (ref) =>
    wrapper(ref, 'First').replace('published: false', 'published: true');
  const PAIR = {
    '01-start/_category_.json': TREE['01-start/_category_.json'],
    // Ahead of the page that shows the file, so its own action sends the bytes.
    [FIRST]: published('a'),
    '01-start/01-page.md':
      '---\ntitle: Page\npublished: true\n---\n\n[a](_files/a.docx)\n',
    [ITEM]: wrapper('b'),
    [A]: 'a',
    '01-start/_files/b.docx': 'b',
  };
  const rowOf = (course, item) =>
    course.state().modules['01-start'].items[item];
  const isOpen = (course, item) =>
    course.canvas.file(rowOf(course, item).canvas_id).published !== false;
  const says = (course, item) => /^published: true$/m.test(course.read(item));

  /** The unpublished one came to the file of the published one, with new bytes. */
  async function closed(t) {
    const course = filesCourse(t, PAIR);
    await course.run('push');
    assert.ok(isOpen(course, FIRST));
    course.write(ITEM, wrapper('a'));
    course.write(A, 'a2');
    const out = await course.run('push');
    assert.match(out, /Closed with another file item on the same file/);
    assert.match(
      out,
      /Locally: 1 item unpublished on Canvas and published here/,
    );
    assert.ok(!isOpen(course, FIRST));
    assert.equal(says(course, FIRST), true, 'a push writes no file here');
    return course;
  }

  it('says published still, as its file here does', async (t) => {
    const course = await closed(t);
    assert.equal(rowOf(course, FIRST).published, true);
    assert.equal(rowOf(course, ITEM).published, false);
  });

  it('has a pull write `published: false` into its file', async (t) => {
    const course = await closed(t);
    await course.run('pull');
    assert.equal(says(course, FIRST), false);
    assert.ok(!isOpen(course, FIRST));
    assert.match(await course.run('status'), /Nothing to do/);
  });

  for (const [what, edit, options] of [
    [
      'the other item is pruned',
      (course) => course.remove(ITEM),
      { pruneCanvas: true },
    ],
    [
      'it goes to another file',
      (course) => course.write(FIRST, published('b')),
    ],
  ]) {
    it(`leaves no file open when ${what} in the next sync`, async (t) => {
      const course = await closed(t);
      edit(course);
      const dry = await course.run('sync', { ...options, dryRun: true });
      assert.doesNotMatch(dry, /item published/);
      const out = await course.run('sync', options);
      assert.doesNotMatch(out, /item published/);
      assert.match(out, /Locally: 1 item marked unpublished/);
      assert.equal(says(course, FIRST), false);
      assert.ok(!isOpen(course, FIRST));
      if (course.has(ITEM)) assert.ok(!isOpen(course, ITEM));
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }
});
