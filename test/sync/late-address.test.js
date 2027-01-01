const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A page that was not part of a run and links to an item that the run gave its
 * address on Canvas: the item was made by a later run than the page, or made
 * again under another address because it was gone there. The body on Canvas has
 * the link as it is written here, or the address that is gone, and nothing of
 * the page changed, so no run sent it again.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const FROM = '01-week/01-from.md';
const NEAR = '01-week/02-near.md';
const TO = '02-more/02-to.md';
const page = (title, text) =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${text}\n`;
const category = (label, position) =>
  JSON.stringify({ label, position, customProps: { published: true } });
const TREE = {
  '01-week/_category_.json': category('Week', 1),
  [FROM]: page('From', 'Nothing yet.'),
  [NEAR]: page('Near', 'Near.'),
  '02-more/_category_.json': category('More', 2),
  '02-more/01-other.md': page('Other', 'Other.'),
};

const rowOf = (course, itemPath) =>
  course.state().modules[itemPath.split('/')[0]].items[itemPath] ?? {};
const bodyOf = (course, itemPath = FROM) =>
  course.canvas.page(rowOf(course, itemPath).page_url)?.body;
const sent = (course) =>
  course.canvas.writes().map(({ method, url }) => {
    return `${method} ${new URL(url).pathname.replace(/.*\/4242\//, '')}`;
  });
const NOTE =
  /: links to an item that got its address on Canvas in this run, and has still to be sent with it\. The next push or sync sends it/;
const AHEAD =
  /: links to an item that would get its address on Canvas in this run, and would still have to be sent with it\. The next push or sync after it sends it/;

/** That the page leads to the item on Canvas, and nothing is left to do. */
async function isDone(course, to) {
  const { page_url: url } = rowOf(course, to);
  assert.ok(
    bodyOf(course).includes(`/courses/4242/pages/${url}"`),
    bodyOf(course),
  );
  assert.equal(rowOf(course, FROM).relink, undefined);
  course.canvas.reset();
  assert.doesNotMatch(await course.run('push'), NOTE);
  assert.deepEqual(sent(course), []);
}

describe('a page that links to an item a later run makes', () => {
  /** The page pushed with its module alone, the item it links to not made. */
  async function pushedAlone(t) {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write(FROM, page('From', 'See [there](../02-more/02-to.md).'));
    course.write(TO, page('To', 'To.'));
    await course.run('push', { module: '01-week' });
    assert.ok(bodyOf(course).includes('href="../02-more/02-to.md"'));
    course.canvas.reset();
    return course;
  }

  for (const command of ['push', 'sync']) {
    it(`goes up again after the ${command} that made the item`, async (t) => {
      const course = await pushedAlone(t);
      for (const preview of [
        await course.run('status'),
        await course.run(command, { dryRun: true }),
      ]) {
        assert.match(preview, AHEAD);
        assert.ok(
          preview.includes(
            `[${preview.includes('[status]') ? 'status' : command}] ${FROM}: links`,
          ),
          preview,
        );
      }
      const output = await course.run(command);
      assert.match(output, NOTE);
      assert.ok(output.includes(`${FROM}: links to an item`), output);
      assert.equal(rowOf(course, FROM).relink, true);
      assert.deepEqual(sent(course), ['POST pages', 'POST modules/1001/items']);

      course.canvas.reset();
      assert.match(await course.run('status'), /Canvas: 1 item updated/);
      await course.run(command);
      assert.deepEqual(sent(course), [
        `PUT pages/${rowOf(course, FROM).canvas_id}`,
      ]);
      await isDone(course, TO);
    });
  }

  it('is marked with the address, in a run that ends before the module item', async (t) => {
    const course = await pushedAlone(t);
    // The first write is the page, the second its module item: the run ends
    // with the state as it was when that one was sent.
    assert.match(await course.die('push', 2, {}), /^POST .*\/items$/);
    assert.notEqual(rowOf(course, TO).canvas_id, undefined);
    assert.equal(rowOf(course, FROM).relink, true);
    course.canvas.reset();
    await course.run('push');
    await isDone(course, TO);
  });

  it('is sent once by the run that has both in its plan', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write(FROM, page('From', 'See [there](../02-more/02-to.md).'));
    course.write(TO, page('To', 'To.'));
    course.canvas.reset();
    assert.doesNotMatch(await course.run('push', { dryRun: true }), AHEAD);
    assert.doesNotMatch(await course.run('push'), NOTE);
    await isDone(course, TO);
  });

  it('is left alone when it does not link to the item', async (t) => {
    const course = await pushedAlone(t);
    await course.run('push');
    assert.equal(rowOf(course, NEAR).relink, undefined);
    assert.equal(rowOf(course, '02-more/01-other.md').relink, undefined);
  });
});

describe('a page that links to an item made again under another address', () => {
  it('goes up again with that address', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      [FROM]: page('From', 'See [near](02-near.md).'),
    });
    await course.run('push');
    const before = rowOf(course, NEAR).page_url;
    assert.ok(bodyOf(course).includes(`/pages/${before}"`));
    // Gone on Canvas with its module item left, and edited here: the push finds
    // it gone and makes it again, under another address.
    course.canvas.dropPage(before, { leavesItem: true });
    course.write(NEAR, page('Near', 'Edited.'));
    const output = await course.run('push');
    assert.notEqual(rowOf(course, NEAR).page_url, before);
    assert.match(output, NOTE);
    assert.equal(rowOf(course, FROM).relink, true);
    assert.ok(bodyOf(course).includes(`/pages/${before}"`));

    course.canvas.reset();
    await course.run('push');
    assert.deepEqual(sent(course), [
      `PUT pages/${rowOf(course, FROM).canvas_id}`,
    ]);
    await isDone(course, NEAR);
  });
});
