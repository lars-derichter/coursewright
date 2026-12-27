const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A run that dies after an upload leaves the file as that upload made it: open,
 * when the same bytes went over a locked one. The sync state has to say by then
 * that the file is to be locked, or the next sync reads it as published in
 * Canvas and writes that here. So each run below dies at every write it makes.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DOCX = '01-start/_files/course.docx';
const PAGE = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';

const page = (text) => `---\ntitle: Basics\npublished: true\n---\n\n${text}\n`;
const LINK = '[The course](_files/course.docx).';
/** What a wrapper says; `said` null leaves the key out. */
const wrapper = (said, more = '') =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/course.docx\n` +
  `${said === null ? '' : `published: ${said}\n`}${more}---\n`;
const category = (label, position) =>
  JSON.stringify({ label, position, customProps: { published: true } });

const TREE = {
  '01-start/_category_.json': category('Start', 1),
  [PAGE]: page('Text.'),
  [DOCX]: 'v1',
  '02-next/_category_.json': category('Next', 2),
  '02-next/01-more.md': page('More.').replace('Basics', 'More'),
};

const rowOf = (course) => course.state().modules['01-start'].items[ITEM];
const isOpen = (course, id) => course.canvas.file(id).published !== false;
const saysHere = (course) => /published: (\w+)/.exec(course.read(ITEM))?.[1];

/**
 * A course with its file item closed on Canvas, whose row says `recorded` and
 * whose wrapper says `said`.
 */
async function closed(t, { said, recorded }) {
  const course = filesCourse(t, { ...TREE, [ITEM]: wrapper(false) });
  await course.run('push');
  const { canvas_id: id } = rowOf(course);
  assert.ok(!isOpen(course, id));
  // Or the run compares the bytes and sends none.
  course.canvas.refuseDownloads();
  const state = course.state();
  const row = state.modules['01-start'].items[ITEM];
  if (recorded === null) delete row.published;
  else row.published = recorded;
  course.setState(state);
  course.write(ITEM, wrapper(said));
  return { course, id };
}

/** Edits after which the same bytes go up again, over the closed file. */
const EDITS = {
  'the text of the wrapper': (course, said) =>
    course.write(ITEM, wrapper(said, 'x: 1\n')),
  'a page that links the file, and that text': (course, said) => {
    course.write(ITEM, wrapper(said, 'x: 1\n'));
    course.write(PAGE, page(LINK));
  },
};

describe('a run that dies after it sent the bytes of a closed file again', () => {
  for (const [what, change] of Object.entries(EDITS)) {
    for (const recorded of [null, false]) {
      // A wrapper that says `true` over a row that says `false` is published.
      for (const said of recorded === null ? [null, true, false] : [false]) {
        for (const command of ['push', 'sync']) {
          it(`leaves it closed after the next sync: ${what}, ${command}, recorded ${recorded}, here ${said}`, async (t) => {
            const writes = [];
            for (let at = 1; ; at += 1) {
              const { course, id } = await closed(t, { said, recorded });
              change(course, said);
              const died = await course.die(command, at);
              if (died === null) break;
              writes.push(died);
              const wasOpen = isOpen(course, id);

              const out = await course.run('sync');
              const where = `after ${died}`;
              assert.ok(!isOpen(course, id), where);
              assert.equal(saysHere(course), 'false', where);
              assert.equal(rowOf(course).published, false, where);
              assert.equal(course.state().pending_locks, undefined, where);
              assert.equal(/Locked on Canvas after all/.test(out), wasOpen);
              assert.equal(process.exitCode, 0);

              await course.run('sync');
              assert.deepEqual(course.canvas.writes(), [], where);
            }
            assert.ok(writes.includes('POST /upload'));
          });
        }
      }
    }
  }

  it('leaves it closed after a push for another module alone', async (t) => {
    const { course, id } = await closed(t, { said: false, recorded: null });
    course.write(ITEM, wrapper(false, 'x: 1\n'));
    assert.equal(await course.die('push', 2), 'POST /upload');
    assert.ok(isOpen(course, id));
    await course.run('push', { module: '02-next' });
    assert.ok(!isOpen(course, id));
  });

  it('has a pull write nothing of the upload here', async (t) => {
    const { course } = await closed(t, { said: false, recorded: null });
    course.write(ITEM, wrapper(false, 'x: 1\n'));
    await course.die('push', 2);
    await course.run('pull');
    assert.equal(saysHere(course), 'false');
    assert.deepEqual(course.canvas.writes(), []);
    assert.ok(course.state().pending_locks);
  });

  it('leaves it closed when Canvas stops saying what the file is', async (t) => {
    const { course, id } = await closed(t, { said: false, recorded: null });
    course.write(ITEM, wrapper(false, 'x: 1\n'));
    // The gather reads it, and the run that is to upload it cannot.
    course.canvas.failFile('GET', id, { after: 1 });
    let during;
    course.canvas.onUpload(() => {
      during = course.state().pending_locks;
    });
    await course.run('push');
    assert.deepEqual(during, { [id]: 'course.docx' });
    assert.ok(!isOpen(course, id));
  });
});

/**
 * Other bytes replace the file under a new id, and the page links that one from
 * then on. A sync state from before the upload knows the old id only: after a
 * run that died there, or with a state that was never committed. The old id
 * answers with the replacement (`p4f-g3-push`), which says it is one file.
 */
describe('a page on Canvas that links the replacement of a known file', () => {
  const COPY = /^01-start\/_files\/course-\d+\.docx$/;
  // A page Canvas is read for is written again, the words the same.
  const HERE = /\(\.?\/?_files\/course\.docx\)/;
  const files = (course) => Object.keys(course.state().files);
  const replaced = async (t, tree) => {
    const course = filesCourse(t, { ...TREE, [PAGE]: page(LINK), ...tree });
    await course.run('push');
    course.write(DOCX, 'v2');
    return course;
  };

  for (const [what, tree] of [
    ['a page alone', {}],
    ['a page and a closed file item', { [ITEM]: wrapper(false) }],
  ]) {
    it(`keeps its file here when the run died at any write: ${what}`, async (t) => {
      const writes = [];
      for (let at = 1; ; at += 1) {
        const course = await replaced(t, tree);
        const id = course.state().files[DOCX].canvas_file_id;
        const died = await course.die('push', at);
        if (died === null) break;
        writes.push(died.replace(/\d+$/, 'N'));

        await course.run('sync');
        const where = `after ${died}`;
        assert.match(course.read(PAGE), HERE, where);
        assert.deepEqual(files(course), [DOCX], where);
        assert.deepEqual(
          course.canvas.fileList().filter((name) => name.endsWith('docx')),
          [DOCX],
          where,
        );
        assert.equal(isOpen(course, id), !tree[ITEM], where);
        assert.equal(process.exitCode, 0);

        await course.run('sync');
        assert.deepEqual(course.canvas.writes(), [], where);
      }
      assert.ok(writes.some((write) => /^PUT .*pages/.test(write)));
    });
  }

  it('keeps it with a state from before the upload', async (t) => {
    const course = await replaced(t, {});
    const old = course.state();
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[DOCX];
    course.setState(old);
    await course.run('sync');
    assert.match(course.read(PAGE), HERE);
    assert.deepEqual(files(course), [DOCX]);
    assert.equal(course.state().files[DOCX].canvas_file_id, id);
    await course.run('sync', { pruneCanvas: true });
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('keeps it in the folder of another module, and closed', async (t) => {
    // Canvas has one page of the last run and not the other yet.
    const next = '02-next/_files/course.docx';
    const course = filesCourse(t, {
      ...TREE,
      [PAGE]: page('[It](../02-next/_files/course.docx).'),
      '02-next/01-more.md': page(LINK).replace('Basics', 'More'),
      [next]: 'v1',
    });
    await course.run('push');
    course.canvas.file(course.state().files[next].canvas_file_id).published =
      false;
    course.write(next, 'v2');
    assert.match(await course.die('push', 3), /^PUT .*pages/);
    await course.run('sync');
    assert.deepEqual(files(course), [next]);
    assert.match(course.read(PAGE), /\(\.\.\/02-next\/_files\/course\.docx\)/);
    assert.ok(!isOpen(course, course.state().files[next].canvas_file_id));
  });

  it('still takes the file beside its own when that one says something else', async (t) => {
    const course = await replaced(t, {});
    const old = course.state();
    await course.run('push');
    course.setState(old);
    course.write(DOCX, 'v3');
    await course.run('sync');
    assert.equal(course.read(DOCX), 'v3');
    const copy = files(course).find((ref) => COPY.test(ref));
    assert.equal(course.read(copy), 'v2');
  });
});
