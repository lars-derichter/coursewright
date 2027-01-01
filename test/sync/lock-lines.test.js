const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const log = require('../../cli/logger');
const { filesCourse } = require('../helpers/files-course');
const { lockLines } = require('../helpers/lock-lines');

/**
 * What the report says of the lock of a file, for every line it has: a dry run
 * and `status` name the same files, with the same file items and pages, as the
 * run they are a preview of. Only the words differ, and the id of a file that
 * the run is still to send.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const FIRST = '01-start/00-first.md';
const PAGE = '01-start/01-page.md';
const ITEM = '01-start/02-word.md';
const OTHER = '01-start/03-other.md';
const A = '01-start/_files/a.docx';
const B = '01-start/_files/b.docx';

const page = (refs, { published = true, text = 'Text' } = {}) =>
  `---\ntitle: Page\npublished: ${published}\n---\n\n${text} ` +
  `${refs.map((ref) => `[x](_files/${ref}.docx)`).join(' ')}\n`;
const wrapper = (ref, published, title = 'Word') =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${ref}.docx\n` +
  `published: ${published}\n---\n`;
const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [PAGE]: page(['a']),
  [A]: 'a',
  [B]: 'b',
};

const itemRow = (course, item = ITEM) =>
  course.state().modules['01-start'].items[item];
const embedded = (course, ref) => course.state().files[ref].canvas_file_id;
const lock = (course, id) => (course.canvas.file(id).published = false);
const theirs = (course, bytes) =>
  course.canvas.addFile({
    folder: '01-start/_files',
    name: 'b.docx',
    bytes,
    published: false,
  });

/**
 * Each line the report has: the course before the first push, what happens after
 * it, the lines that a push and a sync print, and the flags of the run. With a
 * second change, the first is synced before it.
 */
const LINES = {
  'a file whose closing item goes to another file': [
    { [ITEM]: wrapper('a', false) },
    (course) => course.write(ITEM, wrapper('b', false)),
    [`unlocked ${A} ${ITEM}`],
  ],
  'one whose closing item is gone on both sides': [
    { [ITEM]: wrapper('a', false) },
    (course) => {
      course.canvas.dropItem(itemRow(course).module_item_id);
      course.remove(ITEM);
    },
    [`unlocked ${A} ${ITEM}`],
    { pruneCanvas: true },
  ],
  'one that only a hidden page shows then': [
    { [ITEM]: wrapper('a', false), [PAGE]: page(['a'], { published: false }) },
    (course) => course.write(ITEM, wrapper('b', false)),
    [`found ${A} ${PAGE} ${ITEM}`],
  ],
  'one that somebody had locked before its item, which goes': [
    {},
    (course) => {
      lock(course, embedded(course, A));
      course.write(ITEM, wrapper('a', false));
    },
    [`found ${A} ${PAGE}`],
    { pruneCanvas: true },
    (course) => course.remove(ITEM),
  ],
  'the same with an item that goes to another file': [
    {},
    (course) => {
      lock(course, embedded(course, A));
      course.write(ITEM, wrapper('a', false));
    },
    [`found ${A} ${PAGE}`],
    {},
    (course) => course.write(ITEM, wrapper('b', false)),
  ],
  'the same with an item that is gone on both sides': [
    {},
    (course) => {
      lock(course, embedded(course, A));
      course.write(ITEM, wrapper('a', false));
    },
    [`found ${A} ${PAGE}`],
    { pruneCanvas: true },
    (course) => {
      course.canvas.dropItem(itemRow(course).module_item_id);
      course.remove(ITEM);
    },
  ],
  'a lock an earlier run was refused': [
    { [ITEM]: wrapper('b', true) },
    (course) => {
      const state = course.state();
      state.pending_locks = { [embedded(course, A)]: 'a.docx' };
      course.setState(state);
    },
    [`late ${A}`],
  ],
  'a locked file of a page that an item comes to': [
    { [ITEM]: wrapper('b', true) },
    (course) => {
      lock(course, embedded(course, A));
      course.write(ITEM, wrapper('a', true));
    },
    [`found ${A} ${PAGE} ${ITEM}`],
  ],
  'a locked file nobody here knows, with a new item': [
    {},
    (course) => {
      theirs(course, 'theirs');
      course.write(ITEM, wrapper('b', true));
    },
    [`found ${B} ${ITEM}`],
  ],
  'the same with the contents of the course': [
    {},
    (course) => {
      theirs(course, 'b');
      course.write(ITEM, wrapper('b', true));
    },
    [`found ${B} ${ITEM}`],
  ],
  'the same with an item on a file renamed in Canvas': [
    { [ITEM]: wrapper('b', false), [OTHER]: wrapper('a', true, 'Other') },
    (course) => {
      course.canvas.file(itemRow(course).canvas_id).name = 'renamed.docx';
      theirs(course, 'theirs');
      course.write(OTHER, wrapper('b', true, 'Other'));
    },
    [`found ${B} ${OTHER}`],
  ],
  'a file that an item gone here still closes': [
    { [ITEM]: wrapper('a', false), [OTHER]: wrapper('b', true, 'Other') },
    (course) => {
      course.remove(ITEM);
      course.write(OTHER, wrapper('a', true, 'Other'));
    },
    [`found ${A} ${PAGE} ${OTHER} ${ITEM}`],
  ],
  'new contents over a file that an item closes': [
    { [ITEM]: wrapper('a', false) },
    (course) => course.write(A, 'a2'),
    [`closed ${A} ${PAGE} ${ITEM}`],
  ],
  'new contents that only the page sends': [
    { [ITEM]: wrapper('a', false) },
    (course) => {
      course.write(A, 'a2');
      course.canvas.dropItem(itemRow(course).module_item_id);
    },
    [`closed ${A} ${PAGE} ${ITEM}`],
  ],
  'a new file for a page and an unpublished item': [
    {},
    (course) => {
      course.write(PAGE, page(['a', 'b']));
      course.write(ITEM, wrapper('b', false));
    },
    [`closed ${B} ${PAGE} ${ITEM}`],
  ],
  'new contents over a file somebody locked': [
    {},
    (course) => {
      lock(course, embedded(course, A));
      course.write(A, 'a2');
    },
    [`found ${A} ${PAGE}`],
  ],
  'a page that comes to a file somebody locked': [
    {},
    (course) => {
      theirs(course, 'theirs');
      course.write(PAGE, page(['a', 'b']));
    },
    [`found ${B} ${PAGE}`],
  ],
  'the same after another file, which an item before the page sent': [
    { [FIRST]: wrapper('a', true, 'First') },
    (course) => {
      course.write(A, 'a2');
      theirs(course, 'theirs');
      course.write(PAGE, page(['a', 'b']));
    },
    [`found ${B} ${PAGE}`],
  ],
  'new contents over a file somebody opened': [
    { [ITEM]: wrapper('b', false) },
    (course) => {
      course.canvas.file(itemRow(course).canvas_id).published = true;
      course.write(B, 'b2');
    },
    { push: [`open ${B} ${ITEM}`], sync: [] },
  ],
  'a lock that goes along with its item': [
    { [ITEM]: wrapper('a', true), [PAGE]: page([]) },
    (course) => {
      lock(course, itemRow(course).canvas_id);
      course.write(ITEM, wrapper('b', true));
    },
    { push: [], sync: [`closed ${B} ${ITEM}`] },
  ],
  'one on a file that was renamed as well': [
    { [ITEM]: wrapper('a', true), [PAGE]: page([]) },
    (course) => {
      lock(course, itemRow(course).canvas_id);
      course.canvas.file(itemRow(course).canvas_id).name = 'renamed.docx';
      course.write(ITEM, wrapper('b', true));
    },
    [`closed ${B} ${ITEM}`],
  ],
};

/** A file item of a second module, on a binary of the first. */
const NEXT = '02-next/01-word.md';
const nextTo = (ref, published) =>
  wrapper(`../../01-start/_files/${ref}`, published, 'Next');
const WITH_NEXT = {
  '02-next/_category_.json':
    '{ "label": "Next", "position": 2, "customProps": { "published": true } }\n',
};
/** Rename the file a file item is on in Canvas, and open it. */
const renamedOpen = (course, itemPath) => {
  const items = course.state().modules[itemPath.split('/')[0]].items;
  const file = course.canvas.file(items[itemPath].canvas_id);
  file.name = 'renamed.docx';
  file.published = true;
};
const noteLateLock = (course, id, name) => {
  const state = course.state();
  state.pending_locks = { [id]: name };
  course.setState(state);
};

/**
 * Courses of the lock fuzz whose preview had other lines than the run, each
 * brought down to what made the two differ. In the form of `LINES`.
 */
const DIFFERED = {
  'an item outside the run stays on the file it has': [
    { ...WITH_NEXT, [PAGE]: page(['b']), [NEXT]: nextTo('a', false) },
    (course) => {
      renamedOpen(course, NEXT);
      course.write(NEXT, nextTo('b', false));
      course.write(B, 'b2');
    },
    [],
    { module: '01-start' },
  ],
  'an item opens the file of one that is gone in Canvas': [
    { [ITEM]: wrapper('a', false), [OTHER]: wrapper('b', true, 'Other') },
    (course) => {
      course.canvas.dropItem(itemRow(course).module_item_id);
      course.write(OTHER, wrapper('a', true, 'Other'));
    },
    [`opened ${A} ${PAGE} ${OTHER}`],
  ],
  'an item comes to a file that is still to be locked': [
    { [PAGE]: page(['a', 'b']), [ITEM]: wrapper('a', true) },
    (course) => {
      noteLateLock(course, embedded(course, B), 'b.docx');
      course.write(ITEM, wrapper('b', true));
    },
    [`found ${B} ${PAGE} ${ITEM}`, `late ${B}`],
  ],
  'somebody locked the file that a run was still to lock': [
    {},
    (course) => {
      noteLateLock(course, embedded(course, A), 'a.docx');
      lock(course, embedded(course, A));
    },
    [],
  ],
  'an upload without an answer never arrived': [
    {},
    (course) => {
      const state = course.state();
      state.unanswered_uploads = {
        [B]: { name: 'b.docx', folder: '01-start/_files' },
      };
      course.setState(state);
    },
    [],
  ],
  'somebody opened the file of an item gone in Canvas': [
    { [ITEM]: wrapper('a', false) },
    (course) => {
      course.canvas.dropItem(itemRow(course).module_item_id);
      course.remove(ITEM);
      course.canvas.file(embedded(course, A)).published = true;
    },
    [],
  ],
  'a page comes to show the file its item goes from': [
    { [PAGE]: page(['b']), [ITEM]: wrapper('a', false) },
    (course) => {
      course.write(PAGE, page(['a']));
      course.write(ITEM, wrapper('b', false));
    },
    [`unlocked ${A} ${ITEM}`],
  ],
  'a page comes to show the file of a module that goes': [
    { ...WITH_NEXT, [NEXT]: nextTo('b', false) },
    (course) => {
      course.remove('02-next');
      course.write(PAGE, page(['a', 'b']));
    },
    [`unlocked ${B} ${NEXT}`],
    { pruneCanvas: true },
  ],
  'an unpublished item comes to the file of a published one': [
    {
      [PAGE]: page(['b']),
      [ITEM]: wrapper('b', true),
      [OTHER]: wrapper('a', false, 'Other'),
    },
    (course) => course.write(OTHER, wrapper('b', false, 'Other')),
    {
      push: [`closed ${B} ${PAGE} ${OTHER}`],
      sync: [`closed ${B} ${PAGE} ${ITEM} ${OTHER}`],
    },
  ],
  'an item is unpublished here while another comes to its file': [
    {
      [PAGE]: page(['b']),
      [ITEM]: wrapper('b', true),
      [OTHER]: wrapper('a', true, 'Other'),
    },
    (course) => {
      course.write(ITEM, wrapper('b', false));
      course.write(OTHER, wrapper('b', true, 'Other'));
    },
    {
      push: [`closed ${B} ${PAGE} ${ITEM}`],
      sync: [`closed ${B} ${PAGE} ${ITEM} ${OTHER}`],
    },
  ],
  'an unpublished item comes to the file of a published one that no page shows':
    [
      {
        [PAGE]: page([]),
        [ITEM]: wrapper('b', true),
        [OTHER]: wrapper('a', false, 'Other'),
      },
      (course) => course.write(OTHER, wrapper('b', false, 'Other')),
      [],
    ],
  'new contents go over a file that a row of a deleted item has as well': [
    {
      ...WITH_NEXT,
      [PAGE]: page(['b']),
      [ITEM]: wrapper('a', false),
      [OTHER]: wrapper('a', true, 'Other'),
      [NEXT]: nextTo('b', true),
    },
    (course) => {
      course.remove(ITEM);
      course.write(A, 'a2');
      course.write(NEXT, nextTo('a', false));
    },
    [],
  ],
  'an item is unpublished here and its file locked in Canvas': [
    { [PAGE]: page(['b']), [ITEM]: wrapper('b', true) },
    (course) => {
      course.write(B, 'b2');
      lock(course, embedded(course, B));
      course.write(ITEM, wrapper('b', false));
    },
    [`closed ${B} ${PAGE} ${ITEM}`],
  ],
  'an unpublished item comes to a file that somebody locked': [
    {
      [PAGE]: page(['b']),
      [ITEM]: wrapper('b', true),
      [OTHER]: wrapper('a', true, 'Other'),
    },
    (course) => {
      lock(course, embedded(course, B));
      renamedOpen(course, OTHER);
      course.write(OTHER, wrapper('b', false, 'Other'));
      course.write(B, 'b2');
    },
    {
      push: [`closed ${B} ${PAGE} ${OTHER}`],
      sync: [`closed ${B} ${PAGE} ${ITEM} ${OTHER}`],
    },
  ],
};

describe('the lines about a lock', () => {
  for (const [
    what,
    [tree, change, expected, flags = {}, then],
  ] of Object.entries({ ...LINES, ...DIFFERED })) {
    for (const command of ['push', 'sync']) {
      it(`are the same before and after a ${command}: ${what}`, async (t) => {
        const course = filesCourse(t, { ...TREE, ...tree });
        await course.run('push');
        change(course);
        if (then) {
          await course.run('sync');
          assert.equal(itemRow(course).lock_found, true);
          then(course);
        }
        const previews = [
          await course.run(command, { ...flags, dryRun: true }),
          // What a sync without a flag would do.
          ...(command === 'sync' && Object.keys(flags).length === 0
            ? [await course.run('status')]
            : []),
        ];
        assert.deepEqual(course.canvas.writes(), []);
        process.exitCode = 0;
        const out = await course.run(command, flags);
        assert.equal(process.exitCode, 0);
        const wanted = Array.isArray(expected) ? expected : expected[command];
        assert.deepEqual(lockLines(out), wanted, `the run\n${out}`);
        for (const preview of previews) {
          assert.deepEqual(
            lockLines(preview),
            wanted,
            `the preview\n${preview}`,
          );
        }
      });
    }
  }
});

/**
 * The run downloads a locked file of the same size before it sends contents over
 * it, and a preview does not: that is a file for each such upload. So a preview
 * says on what a line hangs when the run says it with one answer alone.
 */
describe('a line that hangs on the contents of a locked file', () => {
  // The unpublished item goes, and a published one comes to its file.
  const LEAVES = {
    [PAGE]: page(['b']),
    [ITEM]: wrapper('a', false),
    [OTHER]: wrapper('b', true, 'Other'),
  };
  const leaves = (contents) => (course) => {
    course.remove(ITEM);
    course.write(OTHER, wrapper('a', true, 'Other'));
    course.write(A, contents);
  };
  // The lock was that item's, so the file opens whatever goes over it: new
  // contents give the file another id, and its lock is the same one still.
  for (const [what, contents] of Object.entries({
    'the same contents': 'a',
    'other contents of the same size': 'z',
    'contents of another size': 'zz',
  })) {
    for (const command of ['push', 'sync']) {
      it(`hangs on none where the item that had it locked goes, in a ${command}: ${what}`, async (t) => {
        const course = filesCourse(t, { ...TREE, ...LEAVES });
        await course.run('push');
        leaves(contents)(course);
        const flags = { pruneCanvas: true };
        const preview = await course.run(command, { ...flags, dryRun: true });
        assert.deepEqual(course.canvas.writes(), []);
        const wanted = [`opened ${A} ${OTHER}`];
        assert.deepEqual(lockLines(preview), wanted, preview);
        assert.doesNotMatch(preview, /would be on it|if that file has/);
        const out = await course.run(command, flags);
        assert.deepEqual(lockLines(out), wanted, out);
        const { canvas_id: id } =
          course.state().modules['01-start'].items[OTHER];
        assert.equal(course.canvas.file(id).published, true);
      });
    }
  }

  for (const bytes of ['b', 'x']) {
    it(`is one line when only what goes over the file does: "${bytes}"`, async (t) => {
      const course = filesCourse(t, TREE);
      await course.run('push');
      theirs(course, bytes);
      course.write(ITEM, wrapper('b', true));
      const preview = await course.run('push', { dryRun: true });
      const wanted = [`found ${B} ${ITEM}`];
      assert.deepEqual(lockLines(preview), wanted, preview);
      assert.match(
        preview,
        /would be on it, and the contents here would go over it if it has others\n/,
      );
      const out = await course.run('push');
      assert.deepEqual(lockLines(out), wanted, out);
      assert.equal(
        out.includes('the contents here went over it'),
        bytes === 'x',
      );
    });
  }
});

describe('a locked file that Canvas would not show the run', () => {
  it('is named under `--verbose` when only a hidden page shows it', async (t) => {
    t.after(() => log.configure());
    const course = filesCourse(t, {
      ...TREE,
      [ITEM]: wrapper('a', false),
      [PAGE]: page(['a'], { published: false }),
    });
    await course.run('push');
    course.canvas.dropItem(itemRow(course).module_item_id);
    course.remove(ITEM);
    const id = embedded(course, A);
    course.canvas.failFile('GET', id);
    log.configure({ verbose: true });
    const out = await course.run('push');
    assert.match(out, /\[debug\] .*a\.docx: not read on Canvas \(.+\)/);
  });
});
