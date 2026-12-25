const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');

const {
  INTRO,
  ITEMS,
  MORE,
  publishCourse,
} = require('../helpers/publish-course');

/**
 * The publish state of items and modules: what the sync state records of it,
 * and what a run does about it on either side.
 */

const EVERY_ITEM = Object.values(ITEMS);

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

describe('what a run records of the publish state', () => {
  const hidden = Object.fromEntries(
    [MORE, ...EVERY_ITEM.filter((_, index) => index % 2 === 0)].map((key) => [
      key,
      false,
    ]),
  );

  it('reads it from the lists a run reads already, for every type', async (t) => {
    const course = await publishCourse(t, { canvas: hidden });
    await course.run('sync');

    for (const itemPath of EVERY_ITEM) {
      assert.equal(
        course.row(itemPath).published,
        hidden[itemPath] ?? true,
        itemPath,
      );
    }
    assert.equal(course.module(INTRO).published, true);
    assert.equal(course.module(MORE).published, false);
    assert.deepEqual(course.canvas.writes(), []);
    // Two modules and their items, one list each for the pages, assignments
    // and discussions, and one read for each of the two files.
    assert.equal(course.canvas.count('GET', /./), 8);
  });

  it('records it for what the run itself creates', async (t) => {
    const course = await publishCourse(t);
    course.write('01-intro/10-new.md', '---\ntitle: New\n---\n\nNew.\n');
    course.write('01-intro/11-new.txt', 'new\n');
    course.write('03-third/01-first.md', '---\ntitle: First\n---\n\nFirst.\n');
    await course.run('push');

    assert.equal(course.row('01-intro/10-new.md').published, false);
    assert.equal(course.row('01-intro/11-new.txt').published, true);
    assert.equal(course.row('03-third/01-first.md').published, false);
    assert.equal(course.module('03-third').published, false);
  });

  it('writes nothing in a status or a dry run', async (t) => {
    const course = await publishCourse(t);
    const before = course.state();
    await course.run('status');
    await course.run('sync', { dryRun: true });
    assert.deepEqual(course.state(), before);
  });
});
