const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * An embedded file that nothing here points at any more and that somebody locked
 * in Canvas. A prune the author confirmed deletes it (decision 54), and
 * `p8-restore-2-prune` did so without a word about the lock, before or after.
 * Every list that names the file first says that it is locked.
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
const OPEN = '01-start/_files/open.docx';
const page = (title, text = 'Text') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${text}\n`;
const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [KEPT]: page('Kept'),
  [SHOWS]: page('Shows', '[x](_files/plan.docx) and [y](_files/open.docx)'),
  [DOCX]: 'ours',
  [OPEN]: 'open',
};
const LOCKED = 'it is locked in Canvas';

const reads = (course) =>
  course.canvas.requests().filter(({ method, url }) => {
    return method === 'GET' && /\/api\/v1\/files\/7\d+$/.test(url);
  }).length;

/** Two files nothing shows any more, one of them locked by hand. */
async function orphaned(t) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  const { canvas_file_id: id } = course.state().files[DOCX];
  course.canvas.file(id).published = false;
  course.write(SHOWS, page('Shows'));
  await course.run('push');
  return { course, id };
}

describe('a locked file that a prune would delete', () => {
  for (const [what, command, options, line] of [
    [
      'the dry run of the prune',
      'push',
      { pruneCanvas: true, dryRun: true },
      / {2}- 01-start\/_files\/plan\.docx \("plan\.docx"\); the file here stays; it is locked in Canvas\n/,
    ],
    [
      'the list above the question',
      'sync',
      { pruneCanvas: true },
      / {2}- 01-start\/_files\/plan\.docx \("plan\.docx"\); the file here stays; it is locked in Canvas\n/,
    ],
    [
      'a `status`',
      'status',
      {},
      /plan\.docx: embedded file "plan\.docx", which nothing embeds any more; it is locked in Canvas/,
    ],
  ]) {
    it(`is called locked in ${what}`, async (t) => {
      const { course } = await orphaned(t);
      const out = await course.run(command, options);
      assert.match(out, line);
      assert.doesNotMatch(out, /did not ask Canvas/);
      for (const each of out.split('\n')) {
        if (/open\.docx/.test(each)) assert.ok(!each.includes(LOCKED), each);
      }
    });
  }

  it('is called locked where the answer is no, and stays', async (t) => {
    const { course, id } = await orphaned(t);
    // Nobody can be asked, so nothing is pruned.
    const out = await course.run('push', { pruneCanvas: true, yes: false });
    assert.equal(out.split(LOCKED).length - 1, 2, out);
    assert.ok(course.canvas.file(id));
    assert.ok(course.state().files[DOCX]);
  });

  it('is deleted by the prune all the same', async (t) => {
    const { course, id } = await orphaned(t);
    await course.run('push', { pruneCanvas: true });
    assert.equal(process.exitCode, 0);
    assert.equal(course.canvas.file(id), undefined);
    assert.deepEqual(course.state().files, {});
    // Each of the two asked for once for the list, and once before the delete.
    assert.equal(reads(course), 4);
  });

  it('costs a run that deletes nothing no request', async (t) => {
    const { course } = await orphaned(t);
    for (const options of [{}, { dryRun: true }]) {
      const out = await course.run('push', options);
      assert.match(out, /embedded file "plan\.docx"/);
      assert.equal(reads(course), 0);
      assert.match(
        out,
        /^ {2}This run did not ask Canvas whether somebody locked one of these files there\. `npx coursewright status` says which/m,
      );
    }
  });
});

describe('the locks of many files that nothing shows any more', () => {
  const MANY = 12;
  const fileAt = (n) =>
    `01-start/_files/doc-${String(n).padStart(2, '0')}.docx`;
  const links = Array.from(
    { length: MANY },
    (_, n) => `[${n}](_files/doc-${String(n).padStart(2, '0')}.docx)`,
  );
  const lists = (course) =>
    course.canvas.count('GET', /\/courses\/4242\/files(\?|$)/);
  const said = (out, n) =>
    out
      .split('\n')
      .some((line) => line.includes(`doc-0${n}.docx`) && line.includes(LOCKED));

  /** Twelve files that a page showed, the fourth locked by hand. */
  async function manyOrphaned(t) {
    const course = filesCourse(t, {
      ...TREE,
      [SHOWS]: page('Shows', links.join(' ')),
      ...Object.fromEntries(links.map((_, n) => [fileAt(n), `bytes ${n}`])),
    });
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[fileAt(3)];
    course.canvas.file(id).published = false;
    course.write(SHOWS, page('Shows'));
    await course.run('push');
    course.canvas.reset();
    return { course, id };
  }

  it('are read from the list of the course by a `status`', async (t) => {
    const { course } = await manyOrphaned(t);
    const out = await course.run('status');
    assert.ok(said(out, 3), out);
    assert.ok(!said(out, 4), out);
    assert.equal(lists(course), 1);
    assert.equal(reads(course), 0);
  });

  it('are read from it once before a prune asks, and each file once at its delete', async (t) => {
    const { course, id } = await manyOrphaned(t);
    const out = await course.run('push', { pruneCanvas: true });
    assert.equal(process.exitCode, 0);
    assert.ok(said(out, 3), out);
    assert.equal(course.canvas.file(id), undefined);
    assert.deepEqual(course.state().files, {});
    assert.equal(lists(course), 1);
    assert.equal(reads(course), MANY);
  });

  it('are asked of each file by the dry run of a prune, which says what it would leave', async (t) => {
    const { course } = await manyOrphaned(t);
    const out = await course.run('push', { pruneCanvas: true, dryRun: true });
    assert.ok(said(out, 3), out);
    assert.equal(lists(course), 0);
    assert.equal(reads(course), MANY);
  });

  it('are asked of a file the list does not have under its id', async (t) => {
    const { course, id } = await manyOrphaned(t);
    // Somebody uploaded other bytes over the seventh, and locked those.
    const { canvas_file_id: old } = course.state().files[fileAt(6)];
    const { id: by } = course.canvas.addFile({
      folder: '01-start/_files',
      name: 'doc-06b.docx',
      bytes: 'theirs',
      published: false,
    });
    course.canvas.replaceFile(old, by);
    const out = await course.run('status');
    assert.ok(said(out, 3), out);
    assert.ok(said(out, 6), out);
    assert.equal(lists(course), 1);
    assert.equal(reads(course), 1);
    assert.ok(course.canvas.file(id));
  });
});

describe('a file that keeps its lock when a prune takes its item', () => {
  const ITEM = '01-start/03-plan.md';
  const wrapper =
    '---\ntitle: Plan\ncanvas_type: file\nfile_ref: _files/plan.docx\n' +
    'published: true\n---\n';

  // `f1.docx` in `p8-g5-d1-prune-dry`: the dry run had no word on it.
  it('is in the dry run as it is in the run', async (t) => {
    const course = filesCourse(t, { ...TREE, [ITEM]: wrapper });
    await course.run('push');
    const { canvas_id: id } = course.state().modules['01-start'].items[ITEM];
    course.canvas.file(id).published = false;
    await course.run('sync');
    assert.match(course.read(ITEM), /published: false/);
    course.remove(ITEM);

    const file =
      / left locked\n {2}- 01-start\/_files\/plan\.docx \(Canvas file \d+\), on 01-start\/02-shows\.md\n/;
    const options = { pruneCanvas: true };
    const dry = await course.run('push', { ...options, dryRun: true });
    assert.match(dry, file);
    assert.match(dry, /Locked on Canvas, and would be left locked/);
    const out = await course.run('push', options);
    assert.match(out, file);
    assert.match(out, /Locked on Canvas, and left locked/);
  });
});

describe('a file item on a locked file that a prune would delete with it', () => {
  const ITEM = '01-start/03-word.md';
  const WORD = '01-start/_files/word.docx';
  const wrapper = (published) =>
    '---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/word.docx\n' +
    `published: ${published}\n---\n`;
  const NOTE = 'its file is locked in Canvas';

  /** The item is gone here, and its file is locked on Canvas. */
  async function gone(t, locked) {
    const course = filesCourse(t, TREE);
    await course.run('push');
    if (locked === 'before the item came to it') {
      course.canvas.addFile({
        folder: '01-start/_files',
        name: 'word.docx',
        bytes: 'theirs',
        published: false,
      });
    }
    course.write(WORD, 'ours');
    course.write(ITEM, wrapper(locked !== 'by the item itself'));
    await course.run('sync');
    const { canvas_id: id } = course.state().modules['01-start'].items[ITEM];
    if (locked === 'since the last sync') {
      course.canvas.file(id).published = false;
    }
    assert.equal(course.canvas.file(id).published, false);
    course.remove(ITEM);
    return { course, id };
  }

  for (const locked of ['before the item came to it', 'since the last sync']) {
    it(`is called locked in each list first, locked ${locked}`, async (t) => {
      const { course, id } = await gone(t, locked);
      assert.match(
        await course.run('status'),
        /03-word\.md: file "Word"; its file is locked in Canvas/,
      );
      const listed =
        / {2}- 01-start\/03-word\.md \(file\); its file is locked in Canvas\n/;
      const options = { pruneCanvas: true };
      assert.match(
        await course.run('push', { ...options, dryRun: true }),
        listed,
      );
      await course.run('push', { ...options, yes: false });
      process.exitCode = 0;
      assert.ok(course.canvas.file(id), 'the answer was no');

      // And goes with its item all the same (decision 54).
      assert.match(await course.run('push', options), listed);
      assert.equal(course.canvas.file(id), undefined);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('is not where the lock is that of the item itself', async (t) => {
    const { course, id } = await gone(t, 'by the item itself');
    const options = { pruneCanvas: true };
    for (const out of [
      await course.run('status'),
      await course.run('push', { ...options, dryRun: true }),
      await course.run('push', options),
    ]) {
      assert.match(out, /03-word\.md/);
      assert.ok(!out.includes(NOTE), out);
    }
    assert.equal(course.canvas.file(id), undefined);
  });
});
