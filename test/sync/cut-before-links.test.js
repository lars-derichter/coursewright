const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { fakeResponse } = require('../helpers/canvas-mock');
const { filesCourse } = require('../helpers/files-course');

/**
 * A page that links to an item the same run has yet to make goes up twice: with
 * the link as it is written here, and at the end of the run with the address of
 * that item on Canvas. A run that ended in between left the first of the two, and
 * no later run sent the page again.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const FROM = '01-week/01-from.md';
const TO = '02-more/02-to.md';
const page = (title, text) =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${text}\n`;
const LINKING = page('From', '* See [there](../02-more/02-to.md).');
const category = (label, position) =>
  JSON.stringify({ label, position, customProps: { published: true } });

/** Two modules on Canvas, and `change` made here since. */
async function changed(t, change) {
  const course = filesCourse(t, {
    '01-week/_category_.json': category('Week', 1),
    [FROM]: page('From', 'Nothing yet.'),
    '01-week/02-last.md': page('Last', 'Last.'),
    '02-more/_category_.json': category('More', 2),
    '02-more/01-other.md': page('Other', 'Other.'),
  });
  if (change === 'both new') course.remove(FROM);
  await course.run('push');
  course.write(FROM, LINKING);
  course.write(TO, page('To', 'To.'));
  return course;
}

/** Refuse a kind of request while this runs. */
async function refusing(method, pattern, from, run) {
  const live = global.fetch;
  let seen = 0;
  global.fetch = async (url, init = {}) => {
    const { method: sent = 'GET' } = init;
    if (sent === method && pattern.test(String(url)) && ++seen >= from) {
      return fakeResponse({ message: 'not allowed' }, { status: 403 });
    }
    return live(url, init);
  };
  try {
    return await run();
  } finally {
    global.fetch = live;
    process.exitCode = 0;
  }
}

const rowOf = (course, itemPath = FROM) =>
  course.state().modules[itemPath.split('/')[0]].items[itemPath] ?? {};
const bodyOf = (course) =>
  course.canvas.page(rowOf(course).page_url ?? 'from')?.body;

/** That the page leads to the other one, and nothing is left to do. */
async function isDone(course) {
  const { page_url: url } = rowOf(course, TO);
  assert.ok(
    bodyOf(course).includes(`/courses/4242/pages/${url}"`),
    bodyOf(course),
  );
  assert.equal(rowOf(course).relink, undefined);
  assert.equal(course.read(FROM), LINKING);
  course.canvas.reset();
  await course.run('sync');
  assert.deepEqual(course.canvas.writes(), []);
}

describe('a run that ends before it came back for the links of a page', () => {
  for (const lost of [false, true]) {
    for (const between of [null, 'pull', 'status']) {
      const when = lost ? 'before' : 'after';
      const then = between ? `, a ${between} after it` : '';
      it(`has the next push finish them, cut ${when} any write${then}`, async (t) => {
        let marked = 0;
        for (let at = 1; ; at += 1) {
          const course = await changed(t, 'both new');
          const died = await course.die('push', at, {}, { lost });
          if (!died) break;
          if (rowOf(course).relink) marked += 1;
          if (between) await course.run(between);
          assert.equal(course.read(FROM), LINKING, `after ${died}`);
          const output = await course.run('push');
          assert.equal(process.exitCode, 0, output);
          await isDone(course);
        }
        assert.ok(marked > 0);
      });
    }
  }

  it('sends the page twice in a run that came to its end, and no more', async (t) => {
    const course = await changed(t, 'both new');
    await course.run('push');
    assert.equal(course.canvas.count('PUT', /\/pages\//), 1);
    await isDone(course);
  });
});

describe('a page whose links a run could not finish', () => {
  it('goes up again when Canvas refused its second write', async (t) => {
    const course = await changed(t, 'both new');
    await refusing('PUT', /\/pages\//, 1, () => course.run('push'));
    assert.equal(rowOf(course).relink, true);
    await course.run('push');
    await isDone(course);
  });

  it('goes up again when Canvas refused the page it links to', async (t) => {
    const course = await changed(t);
    await refusing('POST', /\/pages$/, 1, () => course.run('push'));
    assert.equal(rowOf(course).relink, true);
    assert.match(bodyOf(course), /href="\.\.\/02-more\/02-to\.md"/);
    await course.run('push');
    await isDone(course);
  });

  for (const between of [null, 'pull']) {
    const then = between ? ` and a ${between} came after it` : '';
    it(`goes up again when that run was cut before it said so${then}`, async (t) => {
      // Canvas has the page as it is here, and only the row does not know.
      const course = await changed(t);
      await refusing('POST', /\/pages$/, 1, async () => {
        // The refused one, and the page itself.
        assert.match(await course.die('push', 2), /^PUT .*\/pages\//);
      });
      if (between) await course.run(between);
      assert.equal(course.read(FROM), LINKING);
      await course.run('push');
      await isDone(course);
    });
  }

  it('is left when what it links to is not here', async (t) => {
    const course = await changed(t);
    course.remove(TO);
    await course.run('push');
    assert.equal(rowOf(course).relink, undefined);
    course.canvas.reset();
    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
  });
});
