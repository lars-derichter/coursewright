const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A change in Canvas that touches no text (a title, the points of an
 * assignment) brings down what changed and leaves the text here as its author
 * wrote it. Canvas stores no comment, so a body written from Canvas has none:
 * a solution kept in one would go for a title somebody gave the page there.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-intro/01-page.md';
const TASK = '01-intro/02-task.md';
const TALK = '01-intro/03-talk.md';
// Not as Prettier would write it: two spaces, a `*` for a bullet, a long line.
const TEXT =
  'Read  this.\n\n<!-- the solution is 4 -->\n\n* one\n* two <!-- ask An -->\n\n' +
  `${'A line that runs on past eighty characters and that nobody wrapped. '.repeat(2)}\n`;

const item = (title, type, more = '') =>
  `---\ntitle: ${title}\n${type ? `canvas_type: ${type}\n` : ''}${more}---\n\n${TEXT}`;

const tree = () => ({
  [PAGE]: item('Page'),
  [TASK]: item('Task', 'assignment', 'points_possible: 10\n'),
  [TALK]: item('Talk', 'discussion'),
});

const rowOf = (course, itemPath) =>
  course.state().modules['01-intro'].items[itemPath];

/** Give each of the three another title in Canvas, on the object and the item. */
function retitle(course) {
  course.canvas.editPage('page', { title: 'Page there' });
  course.canvas.editAssignment(rowOf(course, TASK).canvas_id, {
    name: 'Task there',
  });
  course.canvas.editDiscussion(rowOf(course, TALK).canvas_id, {
    title: 'Talk there',
  });
  for (const [itemPath, title] of [
    [PAGE, 'Page there'],
    [TASK, 'Task there'],
    [TALK, 'Talk there'],
  ]) {
    course.canvas.retitleItem(rowOf(course, itemPath).module_item_id, title);
  }
}

describe('a title given in Canvas', () => {
  for (const command of ['pull', 'sync']) {
    it(`comes down in a ${command} and leaves the text, comments and all`, async (t) => {
      const course = filesCourse(t, tree());
      await course.run('push');
      retitle(course);

      for (const [preview, options] of [
        ['status', {}],
        [command, { dryRun: true }],
      ]) {
        const ahead = await course.run(preview, options);
        assert.match(ahead, /Locally: 3 items updated/, preview);
        assert.doesNotMatch(ahead, /Comments/, preview);
      }

      const out = await course.run(command);
      assert.equal(process.exitCode, 0, out);
      assert.match(out, /Locally: 3 items updated/);
      assert.doesNotMatch(out, /Comments/);
      assert.equal(course.read(PAGE), item('Page there'));
      assert.equal(
        course.read(TASK),
        item('Task there', 'assignment', 'points_possible: 10\n'),
      );
      assert.equal(course.read(TALK), item('Talk there', 'discussion'));
      assert.deepEqual(course.canvas.writes(), []);

      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('leaves a file its line endings and its byte order mark', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: `\uFEFF${item('Page').replace(/\n/g, '\r\n')}`,
    });
    await course.run('push');
    course.canvas.editPage('page', { title: 'Page there' });
    course.canvas.retitleItem(rowOf(course, PAGE).module_item_id, 'Page there');
    await course.run('pull');
    assert.equal(
      course.read(PAGE),
      `\uFEFF${item('Page there').replace(/\n/g, '\r\n')}`,
    );
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('leaves a text whose comment holds a tag, of which Canvas keeps nothing', async (t) => {
    const text =
      'Read this. <!-- ask An -->\n\n<!-- <details>the solution is 4</details> -->\n';
    const page = (title) => `---\ntitle: ${title}\n---\n\n${text}`;
    const course = filesCourse(t, { [PAGE]: page('Page') });
    await course.run('push');
    // The page as Canvas stores it: without the comment (`a2-p1-sanitiser`).
    const { body } = course.canvas.page('page');
    assert.match(body, /<!--/);
    course.canvas.editPage('page', {
      body: body.replace(/<!--[^]*?-->/g, ''),
    });
    await course.run('sync');
    assert.match(await course.run('status'), /Nothing to do/);

    course.canvas.editPage('page', { title: 'Page there' });
    course.canvas.retitleItem(rowOf(course, PAGE).module_item_id, 'Page there');
    assert.doesNotMatch(await course.run('status'), /Comments/);
    assert.doesNotMatch(await course.run('pull'), /Comments/);
    assert.equal(course.read(PAGE), page('Page there'));
  });

  it('comes down with the text of Canvas where that changed as well', async (t) => {
    const course = filesCourse(t, tree());
    await course.run('push');
    retitle(course);
    course.canvas.editPage('page', { body: '<p>Written on Canvas.</p>' });
    const out = await course.run('pull');
    assert.match(out, new RegExp(`- ${PAGE}: 2 comments`));
    assert.doesNotMatch(out, new RegExp(`- ${TASK}: 2 comments`));
    assert.match(course.read(PAGE), /title: Page there/);
    assert.match(course.read(PAGE), /Written on Canvas/);
    assert.equal(course.read(TALK), item('Talk there', 'discussion'));
  });

  it('takes the text of Canvas over an edit here when the policy says so', async (t) => {
    const course = filesCourse(t, tree());
    await course.run('push');
    retitle(course);
    course.write(PAGE, `${item('Page')}\nEdited here.\n`);
    const out = await course.run('sync', { conflict: 'canvas' });
    assert.match(out, new RegExp(`- ${PAGE}: 2 comments`));
    assert.doesNotMatch(course.read(PAGE), /Edited here|<!--/);
  });
});

describe('the points of an assignment changed in Canvas', () => {
  it('come down and leave the text, comments and all', async (t) => {
    const course = filesCourse(t, tree());
    await course.run('push');
    course.canvas.editAssignment(rowOf(course, TASK).canvas_id, {
      points_possible: 20,
    });
    assert.doesNotMatch(await course.run('status'), /Comments/);
    const out = await course.run('pull');
    assert.doesNotMatch(out, /Comments/);
    assert.equal(
      course.read(TASK),
      item('Task', 'assignment', 'points_possible: 20\n'),
    );
    assert.match(await course.run('status'), /Nothing to do/);
  });
});
