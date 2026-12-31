const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { quietSections } = require('../../cli/canvas/report');

/**
 * A file a page shows that somebody renamed and locked in Canvas, and that was
 * edited here since. The renamed file is taken for somebody's own and left as
 * it is, so the new contents go up as a file of the binary's name, which
 * nothing closes: the page shows a file students can open where it showed one
 * they could not. The run changed no lock, and has to say which two files.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-start/01-basics.md';
const DOCX = '01-start/_files/course.docx';
const TITLE = 'Open on Canvas beside a file somebody renamed and locked there';
const WOULD_TITLE =
  'Would be open on Canvas beside a file somebody renamed and locked there';
const TREE = {
  '01-start/_category_.json': JSON.stringify({
    label: 'Start',
    position: 1,
    customProps: { published: true },
  }),
  [PAGE]:
    '---\ntitle: Basics\npublished: true\n---\n\nSee [the file](_files/course.docx).\n',
  [DOCX]: 'ours',
};

/** Pushed, and then the file as somebody left it in the Files area. */
async function pushed(t, { name = 'old-course.docx', locked = true } = {}) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  const id = course.state().files[DOCX].canvas_file_id;
  course.canvas.file(id).name = name;
  if (locked) course.canvas.file(id).published = false;
  course.canvas.reset();
  return { course, id };
}

const lockWrites = (course) =>
  course.canvas.writes().filter(({ body }) => body?.locked !== undefined);

describe('a file of a page that somebody renamed and locked in Canvas', () => {
  for (const command of ['push', 'sync']) {
    it(`goes up beside it in a ${command}, open, and the report names both`, async (t) => {
      const { course, id } = await pushed(t);
      course.write(DOCX, 'ours, edited');
      const output = await course.run(command);
      assert.equal(process.exitCode, 0, output);

      const now = course.state().files[DOCX].canvas_file_id;
      assert.notEqual(now, id);
      // As built: the new file is open, and the run sets no lock on either.
      assert.equal(course.canvas.file(now).published, true);
      assert.equal(course.canvas.file(now).name, 'course.docx');
      assert.equal(course.canvas.file(id).published, false);
      assert.equal(course.canvas.file(id).name, 'old-course.docx');
      assert.deepEqual(lockWrites(course), []);

      const at = output.indexOf(TITLE);
      assert.notEqual(at, -1, output);
      const [line, next] = output.slice(at).split('\n').slice(1);
      assert.ok(
        line.startsWith(
          `  - ${DOCX} (Canvas file ${now}) went up as a new file`,
        ),
        line,
      );
      assert.ok(line.includes(`for ${PAGE}`), line);
      assert.ok(line.includes(`"old-course.docx" (Canvas file ${id})`), line);
      assert.ok(line.includes('students can open'), line);
      // One line for the file, and nothing under it.
      assert.ok(!next || !next.startsWith('  '), output);

      // Said by the run that did it, and by none after.
      assert.match(await course.run('status'), /Nothing to do/);
      course.canvas.reset();
      const again = await course.run(command);
      assert.deepEqual(course.canvas.writes(), []);
      assert.ok(!again.includes(TITLE), again);
    });
  }

  it('is announced by a dry run and by `status`, which send nothing', async (t) => {
    const { course, id } = await pushed(t);
    course.write(DOCX, 'ours, edited');
    const line =
      `  - ${DOCX} would go up as a new file that students can open, for ` +
      `${PAGE}. The file it is now, "old-course.docx" (Canvas file ${id}), has ` +
      'another name in Canvas and is locked there, and would stay as it is. ' +
      'Lock the new one in the Files area of the course after the run if ' +
      'students should not have it.';
    for (const [command, flags] of [
      ['push', { dryRun: true }],
      ['sync', { dryRun: true }],
      ['status', {}],
    ]) {
      const output = await course.run(command, flags);
      assert.deepEqual(course.canvas.writes(), []);
      const lines = output.split('\n');
      const at = lines.indexOf(WOULD_TITLE);
      assert.notEqual(at, -1, output);
      assert.equal(lines[at + 1], line);
      assert.ok(!lines.includes(TITLE), output);
    }
  });

  it('is named under --quiet as well, as no later run says it', async (t) => {
    const { course } = await pushed(t);
    course.write(DOCX, 'ours, edited');
    const output = await course.run('push');
    assert.ok(quietSections(output.split('\n')).includes(TITLE), output);
  });

  it('says nothing of one that was renamed and not locked', async (t) => {
    const { course, id } = await pushed(t, { locked: false });
    course.write(DOCX, 'ours, edited');
    const preview = await course.run('push', { dryRun: true });
    assert.ok(!preview.includes(WOULD_TITLE), preview);
    const output = await course.run('push');
    assert.ok(!output.includes(TITLE), output);
    assert.notEqual(course.state().files[DOCX].canvas_file_id, id);
  });

  it('says nothing of one that was locked under its own name', async (t) => {
    const { course } = await pushed(t, { name: 'course.docx' });
    course.write(DOCX, 'ours, edited');
    const preview = await course.run('push', { dryRun: true });
    assert.ok(!preview.includes(WOULD_TITLE), preview);
    const output = await course.run('push');
    assert.ok(!output.includes(TITLE), output);
    // Its own file, which the upload went over: locked as it was.
    const now = course.state().files[DOCX].canvas_file_id;
    assert.equal(course.canvas.file(now).published, false);
  });

  it('keeps the lock once the file has its name back in Canvas', async (t) => {
    const { course, id } = await pushed(t);
    course.write(DOCX, 'ours, edited');
    assert.ok((await course.run('status')).includes(WOULD_TITLE));
    // What `docs/troubleshooting.md` advises, before the push.
    course.canvas.file(id).name = 'course.docx';
    const preview = await course.run('status');
    assert.ok(!preview.includes(WOULD_TITLE), preview);
    assert.match(preview, /Locked on Canvas, and would be left locked/);

    const output = await course.run('push');
    assert.equal(process.exitCode, 0, output);
    assert.ok(!output.includes(TITLE), output);
    // The contents went over the file somebody locked, which is never open.
    assert.deepEqual(
      course.canvas.uploads.map(({ open }) => open),
      [false],
    );
    const now = course.state().files[DOCX].canvas_file_id;
    assert.equal(course.canvas.file(now).published, false);
    assert.equal(course.canvas.file(now).bytes.toString(), 'ours, edited');
    assert.deepEqual(course.canvas.fileList(), [DOCX, 'icons/note.svg']);
  });

  it('says nothing while the contents here are what the file has', async (t) => {
    const { course, id } = await pushed(t);
    const preview = await course.run('push', { dryRun: true });
    assert.ok(!preview.includes(WOULD_TITLE), preview);
    const output = await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
    assert.ok(!output.includes(TITLE), output);
    assert.equal(course.state().files[DOCX].canvas_file_id, id);
  });
});
