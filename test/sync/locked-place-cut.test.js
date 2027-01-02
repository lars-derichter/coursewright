const { describe, it, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A file item that no run has made yet takes the place of a file somebody
 * locked in Canvas: the item that was on that file goes to another binary, and
 * a new wrapper names the one it had. The run moves the locked file out of the
 * place, sends the binary there as a new file, and locks that one in the next
 * request. A run that is cut off before that request leaves the next one to do
 * it, and the new item has no row to say so (`locked_places` in the sync state).
 */

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const OLD = '01-start/05-old.md';
const NEW = '01-start/09-new.md';
const A = '01-start/_files/a.docx';
const B = '01-start/_files/b.docx';
const wrapper = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\n` +
  'published: true\n---\n';

/** Pushed, the file locked in Canvas by somebody, and the edit here. */
async function traded(t) {
  const course = filesCourse(t, {
    '01-start/_category_.json':
      '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
    [OLD]: wrapper('Old', '_files/a.docx'),
    [A]: 'what somebody closed',
  });
  await course.run('push');
  const { canvas_id: id } = course.state().modules['01-start'].items[OLD];
  course.canvas.file(id).published = false;
  course.write(B, 'other contents');
  course.write(OLD, wrapper('Old', '_files/b.docx'));
  course.write(NEW, wrapper('New', '_files/a.docx'));
  return course;
}

/** The names of the files a student can open that hold these bytes. */
const openWith = (course, bytes) =>
  course.canvas.uploads
    .map(({ id }) => course.canvas.file(id))
    .filter((file) => file && file.published !== false)
    .filter((file) => String(file.bytes) === bytes)
    .map((file) => file.name);

const LEFT =
  /Locked on Canvas, and left locked with a file item on it\n(?: {2}[^\n]*\n)*? {2}- 01-start\/_files\/a\.docx \(Canvas file \d+\); 01-start\/09-new\.md is on it now\n {2}Somebody had locked this file in Canvas\./;
const WOULD =
  /Locked on Canvas, and would be left locked with a file item on it\n(?: {2}[^\n]*\n)*? {2}- 01-start\/_files\/a\.docx[^\n]*; 01-start\/09-new\.md would be on it/;

describe('a new file item in the place of a file somebody locked', () => {
  it('has its file locked, and leaves no mark in the state', async (t) => {
    for (const command of ['push', 'sync']) {
      const course = await traded(t);
      assert.match(await course.run(command), LEFT);
      assert.deepEqual(openWith(course, 'what somebody closed'), []);
      assert.equal(course.state().locked_places, undefined);
    }
  });

  for (const [how, at, cut] of [
    ['dies after the move of the locked file', 1, {}],
    ['dies as the upload is asked for', 2, {}],
    ['dies after the upload, before the lock', 3, {}],
    ['never gets the upload asked for', 2, { lost: true }],
    ['never gets the bytes sent', 3, { lost: true }],
  ]) {
    it(`has it locked by the next run, when the first ${how}`, async (t) => {
      for (const command of ['push', 'sync']) {
        const course = await traded(t);
        assert.ok(await course.die(command, at, {}, cut));
        assert.deepEqual(course.state().locked_places, { [A]: 'a.docx' });

        // The preview of the next run says so, and the run does it.
        const dry = await course.run(command, { dryRun: true });
        assert.match(dry, WOULD, dry);
        assert.deepEqual(course.canvas.writes(), []);
        if (command === 'sync') assert.match(await course.run('status'), WOULD);
        const out = await course.run(command);
        assert.match(out, LEFT, out);
        assert.deepEqual(openWith(course, 'what somebody closed'), []);
        assert.equal(course.state().locked_places, undefined);

        await course.run('sync');
        await course.run('sync');
        assert.deepEqual(course.canvas.writes(), []);
        assert.deepEqual(openWith(course, 'what somebody closed'), []);
      }
    });
  }
});
