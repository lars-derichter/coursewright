const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * Canvas moves the `updated_at` of a file by itself in the first seconds after
 * an upload, twice within twelve seconds on 1 January 2027 (`p9-g5a-api`), and
 * `modified_at` stays. A run that could not open a file goes by that date to
 * know that nobody touched the lock since (`pending_unlocks`), so a run right
 * after an upload took Canvas's own hand for somebody's and left the file
 * locked for good.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const ITEM = '02-more/01-word.md';
const DOCX = '01-start/_files/key.docx';
const wrapper = (ref) =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: ${ref}\npublished: false\n---\n`;
const category = (label, position) =>
  JSON.stringify({ label, position, customProps: { published: true } });

const TREE = {
  '01-start/_category_.json': category('Start', 1),
  '01-start/01-basics.md':
    '---\ntitle: Basics\npublished: true\n---\n\n[Key](_files/key.docx)\n',
  [DOCX]: 'key',
  '01-start/_files/other.docx': 'other',
  '02-more/_category_.json': category('More', 2),
  [ITEM]: wrapper('../01-start/_files/key.docx'),
};

const UNLOCKED = /Unlocked on Canvas[^\n]*\n {2}- 01-start\/_files\/key\.docx/;
const WOULD = /Would unlock on Canvas[^\n]*\n {2}- 01-start\/_files\/key\.docx/;
const LEFT =
  /Locked on Canvas, and left locked[^\n]*\n {2}- 01-start\/_files\/key\.docx/;
const WOULD_LEAVE =
  /Locked on Canvas, and would be left locked[^\n]*\n {2}- 01-start\/_files\/key\.docx/;

const keyOf = (course) =>
  course.canvas.file(course.state().files[DOCX].canvas_file_id);
/** The date a file has so many seconds after its upload. */
const moveDate = (file, seconds) => {
  file.updated_at = new Date(
    Date.parse(file.modified_at) + seconds * 1000,
  ).toISOString();
};

/**
 * A push that takes the unpublished item off the file and that Canvas would not
 * let open it, right after the upload that locked it.
 */
async function refused(t) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  // The lock a second after the upload, as the engine sends it.
  moveDate(keyOf(course), 1);
  course.write(ITEM, wrapper('../01-start/_files/other.docx'));
  course.canvas.failNext('PUT', new RegExp(`/files/${keyOf(course).id}$`));
  assert.match(await course.run('push'), /Canvas would not unlock it/);
  process.exitCode = 0;
  return course;
}

describe('a file whose date Canvas moved by itself after an upload', () => {
  for (const command of ['push', 'sync']) {
    it(`is opened by the next ${command}, and its previews say so`, async (t) => {
      const course = await refused(t);
      moveDate(keyOf(course), 12);
      for (const preview of [
        await course.run('status'),
        await course.run(command, { dryRun: true }),
      ]) {
        assert.match(preview, WOULD);
        assert.doesNotMatch(preview, WOULD_LEAVE);
      }
      assert.match(await course.run(command), UNLOCKED);
      assert.notEqual(keyOf(course).published, false);
      assert.equal(course.state().pending_unlocks, undefined);
    });
  }

  it('stays closed when the date moved later than that', async (t) => {
    const course = await refused(t);
    moveDate(keyOf(course), 31);
    assert.match(await course.run('status'), WOULD_LEAVE);
    assert.match(await course.run('push'), LEFT);
    assert.equal(keyOf(course).published, false);
  });

  it('stays closed when somebody uploaded it again since', async (t) => {
    const course = await refused(t);
    const file = keyOf(course);
    file.modified_at = new Date(
      Date.parse(file.modified_at) + 3600000,
    ).toISOString();
    moveDate(file, 1);
    assert.match(await course.run('push'), LEFT);
    assert.equal(keyOf(course).published, false);
  });
});
