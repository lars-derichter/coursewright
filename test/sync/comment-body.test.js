const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { PAGE, page, sentBefore } = require('../helpers/sent-before');

/**
 * A page with a comment that a push sends otherwise than an earlier version did
 * (`closeComments` in lib/export/mask.js). The page Canvas has stays as it is
 * until its author changes it. Canvas stores no comment: of the page a push
 * sends, its answer has the rest.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DIV = '<div>\n<!-- solution\n\n42\n\n-->\n</div>\n\nAfter.';
const PAGES = [
  [
    'a comment in a <div> that an empty line cuts',
    DIV,
    '<div>\n<!-- solution<p>42</p>\n<p>--&gt;</p>\n</div><p>After.</p>\n',
    '<div>\n<!-- --><p>42</p>\n<p>--&gt;</p>\n</div><p>After.</p>\n',
  ],
  [
    'a --!> in a comment',
    'A <!-- b --!> c --> d',
    '<p>A <!-- b --!> c --> d</p>\n',
    '<p>A <!-- --> d</p>\n',
  ],
  [
    'a comment that ends below its quote',
    '> <!-- a\n\nb -->\n\nAfter.',
    '<blockquote>\n<!-- a</blockquote>\n<p>b --&gt;</p>\n<p>After.</p>\n',
    '<blockquote>\n<!-- --></blockquote>\n<p>After.</p>\n',
  ],
  [
    'a closed comment, which Canvas leaves out',
    'A\n\n<!-- b -->\n\nC',
    '<p>A</p>\n\n<p>C</p>\n',
    '<p>A</p>\n<!-- b --><p>C</p>\n',
  ],
];

for (const [what, text, earlier, now] of PAGES) {
  describe(`a page on Canvas with ${what}`, () => {
    for (const name of ['status', 'push', 'sync', 'pull']) {
      it(`is left alone by a ${name}, comment and all`, async (t) => {
        const course = await sentBefore(t, text, earlier);
        const before = course.state();
        await course.run(name);
        assert.deepEqual(course.canvas.writes(), []);
        assert.deepEqual(course.state(), before);
        assert.equal(course.read(PAGE), page(text));
      });
    }

    it('gets the page of today when its author changes it, in one write', async (t) => {
      const course = await sentBefore(t, text, earlier);
      course.write(PAGE, page(`${text}\n\nMore.`));
      await course.run('push');
      assert.deepEqual(
        course.canvas.writes().map(({ method }) => method),
        ['PUT'],
      );
      assert.equal(course.bodyNow(), `${now}<p>More.</p>\n`);
    });
  });
}

describe('a comment of the author', () => {
  it('is on the page as typed after a push, a pull and a sync', async (t) => {
    const course = filesCourse(t, { [PAGE]: page(DIV) });
    for (const name of ['push', 'pull', 'sync', 'push', 'status']) {
      await course.run(name);
      assert.equal(course.read(PAGE), page(DIV), name);
      if (name !== 'push') assert.deepEqual(course.canvas.writes(), [], name);
    }
  });
});
