const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { PAGE, page, sentBefore } = require('../helpers/sent-before');

/**
 * A page with a footnote of one word, `[^1]: Note.`. A push sent the marker as
 * a link to `Note.` and left the note out. The page Canvas has stays as it is
 * until its author changes it.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const TEXT = 'Text[^1].\n\n[^1]: Note.';
const EARLIER = '<p>Text<a href="Note.">^1</a>.</p>\n';
const NOW = '<p>Text[^1].</p>\n<p>[^1]: Note.</p>\n';

describe('a page with a footnote of one word', () => {
  it('goes to Canvas with the note, and a pull leaves it as typed', async (t) => {
    const course = filesCourse(t, { [PAGE]: page(TEXT) });
    await course.run('push');
    assert.equal(course.canvas.page('page').body, NOW);
    for (const name of ['pull', 'sync', 'push', 'status']) {
      await course.run(name);
      assert.deepEqual(course.canvas.writes(), [], name);
      assert.equal(course.read(PAGE), page(TEXT), name);
    }
  });

  it('uploads no file that the note names', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: page('Text[^1].\n\n[^1]: _files/plan.pdf'),
      '01-week/_files/plan.pdf': 'pdf',
    });
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 0);
    assert.match(course.canvas.page('page').body, /\[\^1\]: _files\/plan\.pdf/);
  });
});

describe('such a page that is on Canvas without its note', () => {
  for (const name of ['status', 'push', 'sync', 'pull']) {
    it(`is left alone by a ${name}`, async (t) => {
      const course = await sentBefore(t, TEXT, EARLIER);
      const before = course.state();
      await course.run(name);
      assert.deepEqual(course.canvas.writes(), []);
      assert.deepEqual(course.state(), before);
      assert.equal(course.read(PAGE), page(TEXT));
    });
  }

  it('gets the note when its author changes it, in one write', async (t) => {
    const course = await sentBefore(t, TEXT, EARLIER);
    course.write(PAGE, page(`${TEXT}\n\nMore.`));
    await course.run('push');
    assert.deepEqual(
      course.canvas.writes().map(({ method }) => method),
      ['PUT'],
    );
    assert.equal(course.bodyNow(), `${NOW}<p>More.</p>\n`);
  });
});
