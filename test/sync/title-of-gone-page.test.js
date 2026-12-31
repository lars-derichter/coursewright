const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A page that somebody deleted in Canvas and whose file is gone here too, with
 * a new file of the same title beside it. The two read as one file renamed and
 * edited, and only a sync in a terminal can ask that. The row had nothing to
 * carry over, and a course that is only pushed never got the page.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const OLD = '01-week/02-two.md';
const NEW = '01-week/02-two-again.md';
const QUESTION = 'Possible renames awaiting an answer';
const item = (type, title, body = title) =>
  `---\ntitle: ${title}\ncanvas_type: ${type}\npublished: true\n---\n\n${body}.\n`;

const week = (course) => course.state().modules['01-week'];
const shown = (course) =>
  course.canvas
    .items(week(course).canvas_module_id)
    .map(({ title, page_url: url, content_id: id }) => [title, url ?? id]);
const writesOf = (course) =>
  course.canvas
    .writes()
    .map(({ method, url }) => `${method} ${new URL(url).pathname}`);

/** Three items, pushed, and the second under another name with a new text. */
async function renamed(t, type) {
  const course = filesCourse(t, {
    '01-week/_category_.json': JSON.stringify({
      label: 'Week',
      customProps: { published: true },
    }),
    '01-week/01-one.md': item('page', 'One'),
    [OLD]: item(type, 'Two'),
    '01-week/03-three.md': item('page', 'Three'),
  });
  await course.run('push');
  course.remove(OLD);
  course.write(NEW, item(type, 'Two', 'Another text'));
  return course;
}

const KINDS = {
  page: ['pages', (course, { page_url: url }) => course.canvas.dropPage(url)],
  assignment: [
    'assignments',
    (course, { canvas_id: id }) => course.canvas.dropAssignment(id),
  ],
  discussion: [
    'discussion_topics',
    (course, { canvas_id: id }) => course.canvas.dropDiscussion(id),
  ],
};

describe('a new file with the title of one deleted in Canvas', () => {
  for (const [type, [kind, drop]] of Object.entries(KINDS)) {
    for (const command of ['push', 'sync']) {
      it(`is made by a ${command} (${type})`, async (t) => {
        const course = await renamed(t, type);
        drop(course, week(course).items[OLD]);

        for (const [name, flags] of [
          [command, { dryRun: true }],
          ['status', {}],
        ]) {
          const preview = await course.run(name, flags);
          assert.ok(!preview.includes(QUESTION), preview);
          assert.match(preview, /Canvas: 1 item created/);
        }
        const out = await course.run(command);
        assert.equal(process.exitCode, 0, out);
        assert.ok(!out.includes(QUESTION), out);
        assert.deepEqual(writesOf(course), [
          `POST /api/v1/courses/4242/${kind}`,
          'POST /api/v1/courses/4242/modules/1000/items',
        ]);

        const { items } = week(course);
        assert.equal(items[OLD], undefined, 'the row of the old one is gone');
        assert.deepEqual(shown(course), [
          ['One', 'one'],
          ['Two', items[NEW].page_url ?? items[NEW].canvas_id],
          ['Three', 'three'],
        ]);
        assert.match(await course.run('status'), /Nothing to do/);
        await course.run('sync', { pruneCanvas: true, pruneLocal: true });
        assert.deepEqual(course.canvas.writes(), []);
        assert.equal(course.read(NEW), item(type, 'Two', 'Another text'));
      });
    }
  }

  it('is no partner in a pull, which leaves it to a push', async (t) => {
    const course = await renamed(t, 'page');
    course.canvas.dropPage('two');
    const out = await course.run('pull', { pruneLocal: true });
    assert.ok(!out.includes(QUESTION), out);
    assert.deepEqual(course.canvas.writes(), []);
    assert.equal(course.read(NEW), item('page', 'Two', 'Another text'));
    await course.run('push');
    assert.equal(week(course).items[NEW].page_url, 'two-2');
  });

  /** Another module, pushed. */
  async function withNext(course) {
    course.write(
      '02-next/_category_.json',
      '{ "label": "Next", "customProps": { "published": true } }',
    );
    course.write('02-next/01-page.md', item('page', 'Page'));
    await course.run('push', { module: '02-next' });
  }

  /** The whole module deleted in Canvas, with what was in it. */
  async function withoutModule(t) {
    const course = await renamed(t, 'page');
    await withNext(course);
    const { canvas_module_id: id } = week(course);
    await fetch(
      `https://canvas.example.com/api/v1/courses/4242/modules/${id}`,
      {
        method: 'DELETE',
      },
    );
    for (const url of ['one', 'two', 'three']) course.canvas.dropPage(url);
    return course;
  }

  it('is made with its module when that is gone too', async (t) => {
    const course = await withoutModule(t);
    const out = await course.run('push');
    assert.equal(process.exitCode, 0, out);
    assert.ok(!out.includes(QUESTION), out);
    assert.deepEqual(shown(course), [
      ['Two', week(course).items[NEW].page_url],
    ]);
  });

  it('keeps the question there under `--prune-local`, and the folder with it', async (t) => {
    // To make the module anew would have the prune take the other two files.
    const course = await withoutModule(t);
    const out = await course.run('sync', { pruneLocal: true });
    assert.ok(out.includes(QUESTION), out);
    assert.deepEqual(course.canvas.writes(), []);
    assert.deepEqual(course.entries('01-week'), [
      '01-one.md',
      '02-two-again.md',
      '03-three.md',
      '_category_.json',
    ]);
  });

  it('keeps the question while Canvas has the page', async (t) => {
    const course = await renamed(t, 'page');
    for (const command of ['push', 'sync']) {
      const out = await course.run(command);
      assert.ok(out.includes(QUESTION), out);
      assert.ok(out.includes(`! ${OLD} may have been renamed to ${NEW}`), out);
      assert.deepEqual(course.canvas.writes(), []);
    }
  });

  it('keeps it while the page waits for its module item', async (t) => {
    // The run made the page and died before it placed it, and the file was
    // renamed since: the page is on Canvas, in no module.
    const course = await renamed(t, 'page');
    const state = course.state();
    const row = state.modules['01-week'].items[OLD];
    course.canvas.dropItem(row.module_item_id);
    delete row.module_item_id;
    course.setState(state);
    const out = await course.run('push');
    assert.match(out, /^Still on Canvas, in no module$/m);
    assert.match(out, /is on Canvas and waits for its place in a module\./);
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('keeps it while Canvas does not list a module it can be in', async (t) => {
    const course = await renamed(t, 'page');
    await withNext(course);
    const next = course.state().modules['02-next'].canvas_module_id;
    course.canvas.dropPage('two');
    course.canvas.failNext('GET', new RegExp(`/modules/${next}/items`));
    const out = await course.run('push');
    assert.ok(out.includes(QUESTION), out);
    assert.deepEqual(course.canvas.writes(), []);
  });
});
