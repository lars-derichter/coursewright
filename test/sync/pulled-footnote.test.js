const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { PAGE, page } = require('../helpers/sent-before');

/**
 * A page with footnotes that is edited on Canvas and pulled. The pull wrote
 * `Text\[^1\].` for `Text[^1].`, which is no footnote any more.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const TEXT = [
  'Text[^1] and more[^plan], and once more[^1].',
  '[^1]: A longer note, with **bold** in it.',
  '[^plan]: See [the plan](https://example.com/plan).',
  'After.',
].join('\n\n');

/** The page pushed, and a sentence of it changed on Canvas. */
async function editedThere(t) {
  const course = filesCourse(t, { [PAGE]: page(TEXT) });
  await course.run('push');
  const { body } = course.canvas.page('page');
  course.canvas.editPage('page', {
    // Canvas's editor writes no line between two paragraphs.
    body: body.replaceAll('\n', '').replace('After.', 'Edited there.'),
  });
  return course;
}

describe('a page with footnotes that was edited on Canvas', () => {
  for (const name of ['pull', 'sync']) {
    it(`has them as typed after a ${name}, and nothing is left to do`, async (t) => {
      const course = await editedThere(t);
      await course.run(name);
      const pulled = course.read(PAGE);
      assert.equal(pulled, page(TEXT.replace('After.', 'Edited there.')));

      const state = course.state();
      for (const next of ['status', 'push', 'sync', 'pull']) {
        await course.run(next);
        assert.deepEqual(course.canvas.writes(), [], next);
        assert.equal(course.read(PAGE), pulled, next);
        assert.deepEqual(course.state(), state, next);
      }
    });
  }

  it('gets them back when an earlier pull had written them as text', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: page(TEXT.replace(/\[\^(\w+)\]/g, '\\[^$1\\]')),
    });
    await course.run('push');
    const { body } = course.canvas.page('page');
    course.canvas.editPage('page', {
      body: body.replace('After.', 'Edited there.'),
    });
    await course.run('pull');
    assert.equal(
      course.read(PAGE),
      page(TEXT.replace('After.', 'Edited there.')),
    );
  });
});
