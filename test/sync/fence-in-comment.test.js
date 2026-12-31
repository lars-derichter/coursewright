const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A page with a code example put aside: `<!--`, a line of three backticks and
 * `-->`. The backticks opened a block of code for everything that reads the
 * links of a page (`maskCodeRegions`), down to the end of the page, so a push
 * uploaded no file a link under the comment names and sent that link as it is
 * typed, which leads nowhere on Canvas.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-week/01-page.md';
const page = (text) => `---\ntitle: Page\npublished: true\n---\n\n${text}\n`;
const TREE = {
  '01-week/_category_.json': JSON.stringify({
    label: 'Week',
    position: 1,
    customProps: { published: true },
  }),
  [PAGE]: page('<!--\n```\n-->\n\nRead [the plan](_files/plan.pdf).'),
  '01-week/_files/plan.pdf': 'pdf',
};

const bodyOf = (course) => {
  const { page_url: url } = course.state().modules['01-week'].items[PAGE];
  return course.canvas.page(url).body;
};

describe('a page with a line of backticks inside a comment', () => {
  it('goes up with the file a link under the comment names', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');

    assert.deepEqual(Object.keys(course.state().files), [
      '01-week/_files/plan.pdf',
    ]);
    assert.equal(course.canvas.uploads.length, 1);
    const body = bodyOf(course);
    assert.match(
      body,
      /href="https:\/\/canvas\.example\.com\/courses\/4242\/files\/\d+/,
    );
    assert.doesNotMatch(body, /href="_files\/plan\.pdf"/);

    // And is left alone from then on.
    course.canvas.reset();
    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
  });
});
