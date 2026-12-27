const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { createAssignment } = require('../../lib/canvas/assignments');
const {
  createModuleItem,
  listModuleItems,
} = require('../../lib/canvas/modules');
const { createPage } = require('../../lib/canvas/pages');
const { filesCourse } = require('../helpers/files-course');

/**
 * A module item whose page or assignment is gone from Canvas, and which nothing
 * here names. Every `sync` and `pull` planned a file for it, failed on reading
 * the object and ended in an error, until somebody removed the item in Canvas.
 * Canvas takes the item along with an object deleted through its API (measured
 * on 27 December 2026), so these runs are for the case nobody has recorded.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title) =>
  `---\ntitle: ${title}\ncanvas_type: page\npublished: true\n---\n\n${title}.\n`;

/** `01-week/` with two pages, synced. */
async function courseWith(t) {
  const course = filesCourse(t, {
    '01-week/_category_.json': JSON.stringify({
      label: 'Week',
      customProps: { published: true },
    }),
    '01-week/01-one.md': page('One'),
    '01-week/02-two.md': page('Two'),
  });
  await course.run('push');
  const moduleId = course.state().modules['01-week'].canvas_module_id;
  return { course, moduleId };
}

/** A page made in Canvas and deleted there, its item left. */
async function gonePage(t, title = 'Gone') {
  const made = await courseWith(t);
  const { url } = await createPage(4242, { title, body: '', published: true });
  await createModuleItem(4242, made.moduleId, {
    title,
    type: 'Page',
    pageUrl: url,
    position: 2,
    published: true,
  });
  made.course.canvas.dropPage(url, { leavesItem: true });
  return made;
}

/** An assignment made in Canvas and deleted there, its item left. */
async function goneAssignment(t) {
  const made = await courseWith(t);
  const { id } = await createAssignment(4242, { name: 'Mine' });
  await createModuleItem(4242, made.moduleId, {
    title: 'Mine',
    type: 'Assignment',
    contentId: id,
    position: 2,
  });
  // It goes once its list was read, which this run is for.
  made.course.canvas.dropAssignment(id, { leavesItem: true });
  await made.course.run('status');
  return made;
}

/** The lines of a report that name an item. */
const linesOn = (output, title) =>
  output.split('\n').filter((line) => line.includes(`"${title}"`));

const TREE = ['01-one.md', '02-two.md', '_category_.json'];

describe('an item on Canvas with nothing behind it', () => {
  for (const command of ['sync', 'pull', 'status', 'push']) {
    it(`is left alone by a ${command}, which says so in one line`, async (t) => {
      const { course, moduleId } = await gonePage(t);
      const state = course.state();
      for (let run = 0; run < 2; run++) {
        const output = await course.run(command);
        assert.deepEqual(course.entries('01-week').sort(), TREE);
        const lines = linesOn(output, 'Gone');
        assert.equal(lines.length, 1, output);
        assert.match(
          lines[0],
          /01-week: page "Gone" left alone: Canvas lists it but returned nothing behind it/,
        );
        assert.doesNotMatch(output, /failed|item created/);
        assert.equal(process.exitCode, 0);
        assert.deepEqual(course.canvas.writes(), []);
      }
      assert.deepEqual(course.state().modules, state.modules);
      assert.deepEqual(course.canvas.titles(moduleId), ['One', 'Gone', 'Two']);
    });
  }

  it('is left alone when it is an assignment missing from the list', async (t) => {
    const { course, moduleId } = await courseWith(t);
    const { id } = await createAssignment(4242, { name: 'Essay' });
    await createModuleItem(4242, moduleId, {
      title: 'Essay',
      type: 'Assignment',
      contentId: id,
      position: 2,
    });
    // It goes once its list was read, which this run is for.
    course.canvas.dropAssignment(id, { leavesItem: true });
    await course.run('status');

    const output = await course.run('sync');
    assert.deepEqual(course.entries('01-week').sort(), TREE);
    assert.match(output, /01-week: assignment "Essay" left alone/);
    assert.equal(process.exitCode, 0);
  });

  it('does not keep the items around it from coming here', async (t) => {
    const { course, moduleId } = await gonePage(t);
    await createModuleItem(4242, moduleId, {
      title: 'Manual',
      type: 'ExternalUrl',
      externalUrl: 'https://example.com/manual',
      position: 3,
    });
    await course.run('sync');
    assert.equal(process.exitCode, 0);
    assert.deepEqual(course.entries('01-week').sort(), [
      '01-one.md',
      '02-manual.md',
      '03-two.md',
      '_category_.json',
    ]);
    course.canvas.requests();
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('is not taken for the twin of a file here in a pull', async (t) => {
    const { course } = await gonePage(t, 'Mine');
    course.write('01-week/03-mine.md', page('Mine'));
    const output = await course.run('pull');
    assert.equal(course.read('01-week/03-mine.md'), page('Mine'));
    assert.equal(process.exitCode, 0, output);
    assert.match(output, /page "Mine" left alone/);
  });

  for (const type of ['page', 'assignment']) {
    it(`leaves a new ${type} of its title an item of its own in a push`, async (t) => {
      const { course, moduleId } =
        type === 'page' ? await gonePage(t, 'Mine') : await goneAssignment(t);
      course.write(
        '01-week/03-mine.md',
        page('Mine').replace('canvas_type: page', `canvas_type: ${type}`),
      );
      const output = await course.run('push');
      assert.equal(process.exitCode, 0, output);

      // The item of the file is on what the push made, which answers.
      const row = course.state().modules['01-week'].items['01-week/03-mine.md'];
      const item = (await listModuleItems(4242, moduleId)).find(
        ({ id }) => id === row.module_item_id,
      );
      if (type === 'page') {
        assert.equal(item.page_url, row.page_url);
        assert.ok(course.canvas.page(row.page_url));
      } else {
        assert.equal(item.content_id, row.canvas_id);
        assert.ok(course.canvas.assignment(row.canvas_id));
      }

      assert.match(output, new RegExp(`${type} "Mine" left alone`));

      course.canvas.reset();
      const again = await course.run('push');
      assert.deepEqual(course.canvas.writes(), []);
      assert.doesNotMatch(again, /404/);
      assert.equal(linesOn(again, 'Mine').length, 1, again);
    });
  }

  it('does not bring back a subfolder deleted here', async (t) => {
    const { course, moduleId } = await courseWith(t);
    course.write('01-week/03-theory/_category_.json', '{"label":"Theory"}');
    course.write('01-week/03-theory/01-a.md', page('A'));
    await course.run('push');
    const { url } = await createPage(4242, { title: 'Gone', body: '' });
    await createModuleItem(4242, moduleId, {
      title: 'Gone',
      type: 'Page',
      pageUrl: url,
      position: 5,
      indent: 1,
    });
    course.canvas.dropPage(url, { leavesItem: true });
    course.remove('01-week/03-theory');
    const output = await course.run('sync');
    assert.equal(course.has('01-week/03-theory'), false);
    assert.match(output, /page "Gone" left alone/);
    assert.equal(process.exitCode, 0);
  });
});
