const { afterEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * The `canvas_type` of what a pull writes. A page is what a file without the
 * key is, so the key goes only into a file that had it or is something else.
 */

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PUBLISHED = JSON.stringify({ customProps: { published: true } });

const file = (keys, body = 'Text.') =>
  `---\n${['title: One', ...keys, 'published: true'].join('\n')}\n---\n\n${body}\n`;

const courseWith = (t, text) =>
  filesCourse(t, {
    '01-a/_category_.json': PUBLISHED,
    '01-a/01-one.md': text,
  });

describe('the type of a page that a pull writes', () => {
  for (const [name, keys] of [
    ['is left out where the file names none', []],
    ['stays where the file names it', ['canvas_type: page']],
  ]) {
    it(name, async (t) => {
      const course = courseWith(t, file(keys));
      await course.run('push');
      course.canvas.editPage('one', { body: '<p>Edited in Canvas.</p>' });
      await course.run('pull');
      assert.equal(
        course.read('01-a/01-one.md'),
        file(keys, 'Edited in Canvas.'),
      );
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('is left out of a file the pull makes, which is a page all the same', async (t) => {
    const course = courseWith(t, file([]));
    await course.run('push');
    course.remove('01-a/01-one.md');
    course.setState({ ...course.state(), modules: {} });
    await course.run('pull');
    assert.equal(course.read('01-a/01-one.md'), file([]));
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('stays in a file that is no page', async (t) => {
    const course = courseWith(t, file(['canvas_type: assignment']));
    await course.run('push');
    const [{ items }] = Object.values(course.state().modules);
    course.canvas.editAssignment(items['01-a/01-one.md'].canvas_id, {
      description: '<p>Edited in Canvas.</p>',
    });
    await course.run('pull');
    const text = course.read('01-a/01-one.md');
    assert.match(text, /^canvas_type: assignment$/m);
    assert.match(text, /Edited in Canvas\./);
  });
});
