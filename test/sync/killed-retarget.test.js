const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A file item that goes to another binary gets a new module item, since Canvas
 * cannot point one at another file, and the old one is deleted after it. A run
 * that dies in between leaves both, and the state has to say by then which
 * file the item is going to: the next run would take the new module item for
 * one somebody made in Canvas, make a second, and a sync would write a second
 * wrapper here. So each run below dies at every write it makes.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';
const LAST = '01-start/03-last.md';

const page = (title) => `---\ntitle: ${title}\npublished: true\n---\n\nText.\n`;
const wrapper = (ref, said) =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/${ref}.docx\n` +
  `published: ${said}\n---\n`;

const tree = (said) => ({
  '01-start/_category_.json': JSON.stringify({
    label: 'Start',
    position: 1,
    customProps: { published: true },
  }),
  [PAGE]: page('Basics'),
  [ITEM]: wrapper('first', said),
  [LAST]: page('Last'),
  '01-start/_files/first.docx': 'first',
  '01-start/_files/second.docx': 'second',
});

const rowOf = (course) => course.state().modules['01-start'].items[ITEM];
const fileItems = (course) =>
  course.canvas
    .items(course.state().modules['01-start'].canvas_module_id)
    .filter(({ type }) => type === 'File');
/** The files of the module here: a second wrapper would be among them. */
const here = (course) => course.entries('01-start');

describe('a run that dies while a file item goes to another binary', () => {
  for (const said of [true, false]) {
    for (const [command, next] of [
      ['push', 'sync'],
      ['push', 'push'],
      ['sync', 'sync'],
      ['sync', 'pull'],
    ]) {
      it(`leaves one module item after the next run: ${command}, then ${next}, published ${said}`, async (t) => {
        const writes = [];
        for (let at = 1; ; at += 1) {
          const course = filesCourse(t, tree(said));
          await course.run('push');
          const before = here(course);
          course.write(ITEM, wrapper('second', said));
          const died = await course.die(command, at);
          if (died === null) break;
          writes.push(died.replace(/\d+/g, 'N'));
          const where = `after write ${at}, ${died}`;

          // Whichever command comes next: a pull finishes nothing on Canvas,
          // and writes no second wrapper either.
          await course.run(next);
          assert.equal(process.exitCode, 0, where);
          assert.deepEqual(here(course), before, where);
          if (next === 'pull') await course.run('sync');
          const items = fileItems(course);
          assert.equal(items.length, 1, where);
          const [{ id, content_id: fileId, published }] = items;
          assert.equal(rowOf(course).module_item_id, id, where);
          assert.equal(rowOf(course).canvas_id, fileId, where);
          assert.equal(rowOf(course).next_file, undefined, where);
          assert.equal(course.canvas.file(fileId).bytes.toString(), 'second');
          assert.equal(published, said, where);
          assert.match(course.read(ITEM), new RegExp(`published: ${said}`));

          await course.run('sync');
          assert.deepEqual(course.canvas.writes(), [], where);
          assert.deepEqual(here(course), before, where);
        }
        assert.ok(
          writes.includes('POST /api/vN/courses/N/modules/N/items'),
          writes.join(', '),
        );
      });
    }
  }

  it('takes the item it made with the title the file has by then', async (t) => {
    const course = filesCourse(t, tree(true));
    await course.run('push');
    course.write(ITEM, wrapper('second', true));
    let at = 1;
    while (!/\/items$/.test(await course.die('push', at))) at += 1;
    assert.equal(fileItems(course).length, 2);
    course.write(ITEM, wrapper('second', true).replace('Word', 'Words'));
    await course.run('push');
    const items = fileItems(course);
    assert.deepEqual(
      items.map(({ title }) => title),
      ['Words'],
    );
    assert.equal(
      course.canvas.writes().filter(({ method }) => method === 'POST').length,
      // Neither the bytes again nor a module item.
      0,
    );
  });

  it('shows the item as one more on Canvas when the file went back', async (t) => {
    // Nothing is left to finish, so nothing may hide what Canvas shows.
    const course = filesCourse(t, tree(true));
    await course.run('push');
    course.write(ITEM, wrapper('second', true));
    let at = 1;
    while (!/\/items$/.test(await course.die('push', at))) at += 1;
    course.write(ITEM, wrapper('first', true));
    const out = await course.run('push');
    assert.match(out, /Locally: 1 item not created/);
    assert.equal(fileItems(course).length, 2);
  });
});

describe('a run that dies as it sends a write, while a file item goes to another binary', () => {
  // The new module item is made and recorded, and the delete of the old one
  // never reaches Canvas. The row names the new one by then, so nothing here
  // knew the old one: a sync took it for an item somebody had added, wrote a
  // file for it and numbered the module anew.
  for (const [command, next] of [
    ['push', 'sync'],
    ['push', 'push'],
    ['sync', 'sync'],
    ['sync', 'pull'],
  ]) {
    it(`leaves one module item after the next run: ${command}, then ${next}`, async (t) => {
      const lost = [];
      for (let at = 1; ; at += 1) {
        const course = filesCourse(t, tree(true));
        await course.run('push');
        const before = here(course);
        course.write(ITEM, wrapper('second', true));
        const died = await course.die(command, at, {}, { lost: true });
        if (died === null) break;
        lost.push(died.replace(/\d+/g, 'N'));
        const where = `write ${at} lost, ${died}`;

        await course.run(next);
        assert.equal(process.exitCode, 0, where);
        assert.deepEqual(here(course), before, where);
        if (next === 'pull') await course.run('sync');
        const items = fileItems(course);
        assert.equal(items.length, 1, where);
        assert.equal(rowOf(course).module_item_id, items[0].id, where);
        assert.equal(rowOf(course).canvas_id, items[0].content_id, where);
        assert.equal(rowOf(course).left_item, undefined, where);
        assert.equal(rowOf(course).next_file, undefined, where);

        await course.run('sync');
        assert.deepEqual(course.canvas.writes(), [], where);
        assert.deepEqual(here(course), before, where);
      }
      assert.ok(
        lost.includes('DELETE /api/vN/courses/N/modules/N/items/N'),
        lost.join(', '),
      );
    });
  }
});

describe('a module item made before a run died, beside a row whose item is gone', () => {
  // Another file item was on the file the item goes to, and somebody deleted
  // its module item in Canvas. Its row still names that file, and a row finds
  // its item again by the file. So the module item that the run made for the
  // one was taken for the other's as well: two rows on one module item.
  const OTHER = '01-start/04-other.md';
  const both = {
    ...tree(true),
    [OTHER]:
      '---\ntitle: Other\ncanvas_type: file\n' +
      'file_ref: _files/second.docx\npublished: false\n---\n',
  };

  for (const [command, next] of [
    ['push', 'push'],
    ['push', 'sync'],
    ['sync', 'sync'],
  ]) {
    it(`is the item's own after the next run: ${command}, then ${next}`, async (t) => {
      let made = false;
      for (let at = 1; ; at += 1) {
        const course = filesCourse(t, both);
        await course.run('push');
        const rows = () => course.state().modules['01-start'].items;
        const before = here(course);
        course.canvas.dropItem(rows()[OTHER].module_item_id);
        course.write(ITEM, wrapper('second', true));
        const died = await course.die(command, at);
        if (died === null) break;
        if (!/\/modules\/\d+\/items$/.test(died)) continue;
        made = true;

        await course.run(next);
        assert.deepEqual(here(course), before);
        const ids = Object.values(rows())
          .map(({ module_item_id: id }) => id)
          .filter((id) => id != null);
        assert.equal(new Set(ids).size, ids.length, JSON.stringify(rows()));
        const items = fileItems(course);
        assert.equal(items.length, 1);
        assert.equal(rows()[ITEM].module_item_id, items[0].id);
        assert.equal(rows()[ITEM].next_file, undefined);
      }
      assert.ok(made);
    });
  }
});

describe('the module item a run left on a file, in a preview of the next one', () => {
  // The run made the new module item and ended before it deleted the old one,
  // which is still on the file the item left. The next run deletes it, and a
  // preview has to count the file without it: it is the last file item there,
  // so the file is unlocked for the page that shows it.
  const FIRST = '01-start/00-first.md';
  const SHOWN = '01-start/_files/second.docx';
  const first = (ref, said) =>
    wrapper(ref, said).replace('title: Word', 'title: First');
  const pair = {
    ...tree(false),
    [PAGE]: `${page('Basics')}\n[Second](_files/second.docx)\n`,
    [FIRST]: first('first', true),
    [ITEM]: wrapper('second', false),
  };
  /** The lines of a section of the report that name a file. */
  const listed = (title, output) => {
    const lines = output.split('\n');
    const rest = lines.slice(lines.findIndex((l) => l.startsWith(title)) + 1);
    const end = rest.findIndex((line) => !line.startsWith('  - '));
    return lines.some((line) => line.startsWith(title))
      ? rest.slice(0, end).map((line) => line.slice(4))
      : [];
  };

  for (const lost of [false, true]) {
    it(`is counted as gone, when the delete ${lost ? 'was lost' : 'never went out'}`, async (t) => {
      let left = 0;
      for (let at = 1; ; at += 1) {
        const course = filesCourse(t, pair);
        await course.run('push');
        // Both on the file of the page, closed for the unpublished one.
        course.write(FIRST, first('second', true));
        await course.run('sync');
        assert.equal(process.exitCode, 0);
        // The unpublished one goes, and the other goes back to its own file.
        course.remove(ITEM);
        course.write(FIRST, first('first', true));
        const options = { pruneCanvas: true };
        const died = await course.die('sync', at, options, { lost });
        if (died === null) break;
        const row = course.state().modules['01-start'].items[FIRST];
        if (row.left_item == null) continue;
        left += 1;

        const dry = await course.run('sync', { ...options, dryRun: true });
        const out = await course.run('sync', options);
        assert.equal(process.exitCode, 0, out);
        const unlocked = listed('Unlocked on Canvas', out);
        assert.deepEqual(
          unlocked,
          [`${SHOWN}; ${ITEM} had it locked`],
          `${died}\n${out}`,
        );
        assert.deepEqual(
          listed('Would unlock on Canvas', dry),
          [`${SHOWN}; ${ITEM} has it locked`],
          `the preview after ${died}\n${dry}`,
        );
        mock.restoreAll();
      }
      assert.ok(left > 0, 'a run left a module item behind');
    });
  }
});

describe('the lock of a file that a run sent and did not live to record', () => {
  // Seed 3708 of the lock fuzz. No row names the file for the binary: the page
  // that another row is for went first, and the run died on the upload after it.
  const FIRST = '01-start/00-first.md';
  const OWN = '01-start/_files/own.docx';
  const NEXT = '02-next/02-next.md';
  const item = (ref, said = true) =>
    `---\ntitle: Word\ncanvas_type: file\nfile_ref: ${ref}\n` +
    `published: ${said}\n---\n`;
  const linking = (name) =>
    page('Basics').replace('Text.', `[x](_files/${name}.docx)`);

  for (const command of ['push', 'sync']) {
    it(`is in the preview of the next ${command} as in the run`, async (t) => {
      const course = filesCourse(t, {
        ...tree(true),
        [PAGE]: linking('first'),
        [FIRST]: item('_files/first.docx', false),
        [ITEM]: item('_files/second.docx'),
        [OWN]: 'own',
        '02-next/_category_.json': tree(true)[
          '01-start/_category_.json'
        ].replace('Start', 'Next'),
        [NEXT]: item('../01-start/_files/second.docx'),
      });
      await course.run('push');
      course.write(FIRST, item('_files/own.docx', false));
      await course.die('push', 1, {}, { upload: true });
      await course.run('push');
      course.write(PAGE, linking('second'));
      course.write(OWN, 'new contents');
      course.remove(FIRST);
      course.write(NEXT, item('../01-start/_files/own.docx'));
      assert.ok(await course.die(command, 2, {}, { upload: true }));

      const previews = [await course.run(command, { dryRun: true })];
      const asked = course.canvas.requests().length;
      if (command === 'sync') previews.push(await course.run('status'));
      const out = await course.run(command);
      assert.match(
        out,
        /\nLocked on Canvas, and left locked with a file item on it\n {2}- 01-start\/_files\/own\.docx \(Canvas file \d+\); 02-next\/02-next\.md is on it now\n/,
      );
      for (const text of previews) {
        assert.match(
          text,
          /\nLocked on Canvas, and would be left locked with a file item on it\n {2}- 01-start\/_files\/own\.docx \(Canvas file \d+\); 02-next\/02-next\.md would be on it/,
        );
      }
      assert.equal(asked, 6, 'the preview asks for nothing more');
      if (command === 'push') return;
      for (const text of [...previews, out]) {
        assert.match(text, /1 item marked unpublished\n {4}- 02-next/);
      }
    });
  }
});
