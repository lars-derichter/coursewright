const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');

const { PAGE, page, sentBefore } = require('../helpers/sent-before');

/**
 * A page whose alert has its marker in lower case, `> [!note]`. A push sent it
 * as a quote that starts with "[!note]". The page Canvas has stays as it is
 * until its author changes it.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const TEXT = '> [!note]\n> Read this.';
const EARLIER = '<blockquote>\n<p>[!note]\nRead this.</p>\n</blockquote>\n';

describe('a page that is on Canvas with a quote for its alert', () => {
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

  it('gets the alert when its author changes it, in one write', async (t) => {
    const course = await sentBefore(t, TEXT, EARLIER);
    course.write(PAGE, page(`${TEXT}\n\nMore.`));
    await course.run('push');
    assert.deepEqual(
      course.canvas.writes().map(({ method }) => method),
      ['PUT'],
    );
    assert.match(
      course.bodyNow(),
      /class="markdown-alert markdown-alert-note"/,
    );
    assert.doesNotMatch(course.bodyNow(), /\[!note\]/i);
  });

  // Canvas has a quote, and a push sends a quote for `> \[!note\]` as well, so
  // nothing there says that the author wrote an alert.
  it('is the quote Canvas has after a pull of an edit there', async (t) => {
    const course = await sentBefore(t, TEXT, EARLIER);
    const body = EARLIER.replace('Read this.', 'Read this and that.');
    course.canvas.editPage('page', { body });
    await course.run('pull');
    assert.match(course.read(PAGE), /^> \\\[!note\\\] Read this and that\.$/m);
    // And the page says what Canvas shows: nothing is sent for it.
    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('has its marker in capitals after a pull of an edit there', async (t) => {
    const course = await sentBefore(t, TEXT, EARLIER);
    course.write(PAGE, page(`${TEXT}\n\nMore.`));
    await course.run('push');
    const body = course.bodyNow().replace('More.', 'More and more.');
    course.canvas.editPage('page', { body });
    await course.run('pull');
    assert.match(course.read(PAGE), /^> \[!NOTE\]\n>\n> Read this\./m);
  });
});
