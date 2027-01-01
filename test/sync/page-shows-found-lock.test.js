const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A page that comes to show a binary in the run that takes a file item to it,
 * where a file that somebody locked has the place of that binary on Canvas. The
 * page is pushed first, so its upload is the one that meets the locked file,
 * and the item is still on the file of its old binary then. Or a page whose own
 * file somebody renamed: new contents go up beside that one, over the locked
 * file. Beside `published-onto-found-lock.test.js`, where an item meets it.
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
const DOCX = '01-start/_files/course.docx';

const page = (published, text) =>
  `---\ntitle: Basics\npublished: ${published}\n---\n\n${text}\n`;
const wrapper = (name, published) =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/${name}.docx\n` +
  `published: ${published}\n---\n`;

/** The course on Canvas, and the lock of somebody else where the binary goes. */
async function withTheirs(t, { bytes, shown }) {
  const course = filesCourse(t, {
    '01-start/_category_.json':
      '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
    [PAGE]: page(shown, 'Text'),
    [ITEM]: wrapper('first', false),
    '01-start/_files/first.docx': 'first',
  });
  await course.run('push');
  course.canvas.addFile({
    folder: '01-start/_files',
    name: 'course.docx',
    bytes,
    published: false,
  });
  course.write(DOCX, 'ours');
  course.write(PAGE, page(shown, '[Course](_files/course.docx)'));
  course.write(ITEM, wrapper('course', true));
  return course;
}

const fileOf = (course) =>
  course.canvas.file(course.state().modules['01-start'].items[ITEM].canvas_id);

/**
 * The lines about a lock, without the ids and in one tense. Whether the contents
 * here go over the file is left out: a preview does not know it of a file of the
 * same size.
 */
const lockLines = (out) =>
  [
    ...out.matchAll(
      /^Locked on Canvas, and (?:left|would be left) locked(?: with a file item on it)?\n((?: {2}- .*\n?)+)/gm,
    ),
  ].map(([, lines]) =>
    lines
      .replaceAll('would be on it', 'is on it now')
      .replaceAll(
        /, and the contents here (?:would go|went) over it(?: if it has others| \(it was Canvas file \d+\))?/g,
        '',
      )
      .replaceAll(/ \(Canvas file \d+\)/g, ''),
  );

describe('a page that shows a binary its item goes to, over a locked file', () => {
  for (const command of ['push', 'sync']) {
    for (const [what, bytes] of [
      ['the same contents', 'ours'],
      ['other contents', 'theirs'],
    ]) {
      for (const shown of [true, false]) {
        const of = shown ? 'a published' : 'an unpublished';
        it(`leaves ${what} locked in a ${command} of ${of} page`, async (t) => {
          const course = await withTheirs(t, { bytes, shown });
          const previews = [
            await course.run(command, { dryRun: true }),
            await course.run('status'),
          ];
          const out = await course.run(command);
          assert.equal(process.exitCode, 0);

          assert.equal(fileOf(course).published, false);
          assert.equal(fileOf(course).bytes.toString(), 'ours');
          // Nor open for one request.
          assert.deepEqual(
            course.canvas.uploads.filter(({ open }) => open),
            [],
          );
          assert.deepEqual(
            course.canvas
              .writes()
              .filter(
                ({ body }) =>
                  body?.locked === false ||
                  body?.module_item?.published === true,
              ),
            [],
          );

          const [lines] = lockLines(out);
          assert.match(
            lines ?? '',
            /_files\/course\.docx.*02-word\.md is on it/,
          );
          for (const preview of previews) {
            assert.deepEqual(lockLines(preview), [lines]);
            assert.doesNotMatch(preview, /\d items? published/);
          }
        });
      }
    }
  }
});

describe('a page whose file was renamed in Canvas, beside a locked file', () => {
  for (const [what, bytes] of [
    ['the same contents', 'newer'],
    ['other contents', 'theirs'],
  ]) {
    it(`leaves ${what} locked under the name of the binary`, async (t) => {
      const course = filesCourse(t, {
        '01-start/_category_.json':
          '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
        [PAGE]: page(true, '[Course](_files/course.docx)'),
        [DOCX]: 'ours',
      });
      await course.run('push');
      const ours = course.state().files[DOCX].canvas_file_id;
      course.canvas.file(ours).name = 'theirs.docx';
      course.canvas.addFile({
        folder: '01-start/_files',
        name: 'course.docx',
        bytes,
        published: false,
      });
      course.write(DOCX, 'newer');

      const previews = [
        await course.run('push', { dryRun: true }),
        await course.run('status'),
      ];
      const out = await course.run('push');
      assert.equal(process.exitCode, 0);
      const file = course.canvas.file(
        course.state().files[DOCX].canvas_file_id,
      );
      assert.equal(file.published, false);
      assert.equal(file.bytes.toString(), 'newer');
      assert.deepEqual(
        course.canvas.uploads.filter(({ open }) => open),
        [],
      );
      const [lines] = lockLines(out);
      assert.match(lines ?? '', /course\.docx, on 01-start\/01-basics\.md/);
      for (const preview of previews) {
        assert.deepEqual(lockLines(preview), [lines]);
      }
    });
  }
});
