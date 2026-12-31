const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { lockLines } = require('../helpers/lock-lines');

/**
 * A file item that comes to the binary of a page or of another item, after the
 * new contents of that binary went up in a run that never heard the answer.
 * Canvas gives the file another id then, and answers the old one, which the sync
 * state still has, with the new file.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const wrapper = (title, name, published) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${name}\n` +
  `published: ${published}\n---\n`;

const ITEM = '01-a/01-item.md';
const HOLDER = '01-a/02-holder.md';
const PLAN = '01-a/_files/plan.docx';
const DRY = { dryRun: true };

/**
 * `more` holds what is on the plan beside the item that is to come to it, from a
 * file in the folder of another module.
 */
async function lostAnswer(t, more, published) {
  const course = filesCourse(t, {
    '01-a/_category_.json':
      '{ "label": "A", "position": 1, "customProps": { "published": true } }\n',
    [ITEM]: wrapper('Item', '../02-b/_files/own.docx', false),
    [PLAN]: 'plan',
    '02-b/_files/own.docx': 'own',
    ...more,
  });
  await course.run('push');
  course.write(PLAN, 'new contents');
  course.write(ITEM, wrapper('Item', '_files/plan.docx', published));
  return course;
}
const rowOf = (course, itemPath) =>
  course.state().modules['01-a'].items[itemPath];
const files = (course) =>
  course.canvas.fileList().filter((name) => name.endsWith('.docx'));

describe('a file item that comes to a file whose new id nobody heard', () => {
  const PAGE = {
    '01-a/03-page.md':
      '---\ntitle: Page\npublished: true\n---\n\n[plan](_files/plan.docx)\n',
  };

  for (const published of [true, false]) {
    it(`is on the one the page shows, published: ${published}`, async (t) => {
      const course = await lostAnswer(t, PAGE, published);
      await course.die('push', 1, {}, { upload: true });
      await course.run('push');
      assert.equal(process.exitCode, 0);
      assert.deepEqual(files(course), [PLAN]);
      const { canvas_file_id: id } = course.state().files[PLAN];
      assert.equal(rowOf(course, ITEM).canvas_id, id);
      assert.equal(course.canvas.file(id).bytes.toString(), 'new contents');
      assert.equal(course.canvas.file(id).published, published);
      await course.run('push');
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  it('opens that one when the author publishes it later', async (t) => {
    const course = await lostAnswer(t, PAGE, false);
    await course.die('push', 1, {}, { upload: true });
    await course.run('push');
    course.write(ITEM, wrapper('Item', '_files/plan.docx', true));
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[PLAN];
    assert.equal(course.canvas.file(id).published, true);
  });

  it('is not announced to open a file that is open', async (t) => {
    const course = await lostAnswer(
      t,
      {
        [HOLDER]: wrapper('Holder', '_files/plan.docx', false),
        [ITEM]: wrapper('Item', '_files/own.docx', false),
        '01-a/_files/own.docx': 'own',
      },
      true,
    );
    // Somebody opened it in Canvas.
    const { canvas_id: id } = rowOf(course, HOLDER);
    course.canvas.file(id).published = true;
    await course.die('sync', 1, {}, { upload: true });
    const preview = await course.run('sync', DRY);
    const out = await course.run('sync');
    assert.equal(process.exitCode, 0);
    assert.deepEqual(lockLines(preview), lockLines(out));
    assert.equal(
      rowOf(course, ITEM).canvas_id,
      rowOf(course, HOLDER).canvas_id,
    );
  });
});
