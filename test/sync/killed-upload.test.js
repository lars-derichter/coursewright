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
