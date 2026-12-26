const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { page } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');

/**
 * A title that is made from a name on disk: of a text header, of a module
 * without a label, of a page without a `title` and of a file without a wrapper.
 * The Finder writes an accented letter as two characters and a clone has it as
 * one, so the title has to be the same for both, or two clones send Canvas a
 * new one in turn.
 */

const ONE = 'caf\u00e9';
const LOOSE = 'cafe\u0301';

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PUBLISHED = JSON.stringify({ customProps: { published: true } });

const treeOf = (name, wrapped = '') => ({
  [`01-${name}/_category_.json`]: PUBLISHED,
  [`01-${name}/01-${name}.txt`]: 'text',
  [`01-${name}/02-${name}/_category_.json`]: PUBLISHED,
  [`01-${name}/02-${name}/01-in.md`]: page('In', 'Text'),
  ...(wrapped && { [`01-${name}/03-${name}.md`]: wrapped }),
});

/** The course under names in the other form, as a clone of it has them. */
function respell(course, from, to) {
  const folder = `01-${from}`;
  const target = `01-${to}`;
  course.move(`${folder}/02-${from}`, `${folder}/tmp-sub`);
  course.move(`${folder}/tmp-sub`, `${folder}/02-${to}`);
  course.move(`${folder}/01-${from}.txt`, `${folder}/tmp.txt`);
  course.move(`${folder}/tmp.txt`, `${folder}/01-${to}.txt`);
  course.move(folder, 'tmp');
  course.move('tmp', target);
}

/** Every title and module name in the writes of a run. */
const titlesIn = (writes) =>
  writes
    .flatMap(({ body }) => [
      body?.module?.name,
      body?.module_item?.title,
      body?.wiki_page?.title,
    ])
    .filter((title) => title != null);

const loose = (text) => text !== text.normalize();

describe('a title made from a name on disk', () => {
  for (const [form, name] of [
    ['with the accent loose', LOOSE],
    ['with the letter in one character', ONE],
  ]) {
    it(`goes to Canvas in one form: ${form}`, async (t) => {
      const course = filesCourse(t, treeOf(name, 'Text\n'));
      await course.run('push');
      const titles = titlesIn(course.canvas.writes());
      for (const title of ['Caf\u00e9', 'Caf\u00e9.txt']) {
        assert.ok(titles.includes(title), JSON.stringify(titles));
      }
      assert.deepEqual(titles.filter(loose), []);
      // The push writes the title of the page into the page.
      assert.match(
        course.read(`01-${name}/03-${name}.md`),
        /title: Caf\u00e9\n/,
      );
      const { modules } = course.state();
      const rows = Object.values(modules).flatMap(({ items }) =>
        Object.values(items),
      );
      assert.equal(rows.length, 4);
      assert.deepEqual(
        rows.filter(({ title }) => loose(title)),
        [],
      );
      assert.deepEqual(Object.values(modules)[0].name, 'Caf\u00e9');
    });
  }

  for (const [name, other] of [
    [LOOSE, ONE],
    [ONE, LOOSE],
  ]) {
    const label = JSON.stringify(escape(other));
    // The push runs in this process, and the file it uploaded stays open until
    // its blob is collected (`fs.openAsBlob`). Windows renames no folder above
    // an open file, which is how the other clone is made here.
    const openBelow = {
      skip:
        process.platform === 'win32' && 'a file the push sent is still open',
    };
    it(
      `is not sent again by a clone with the other form: ${label}`,
      openBelow,
      async (t) => {
        const course = filesCourse(t, treeOf(name));
        await course.run('push');
        respell(course, name, other);
        assert.match(await course.run('status'), /Nothing to do/);
        for (const command of ['push', 'sync', 'pull']) {
          const output = await course.run(command);
          assert.deepEqual(course.canvas.writes(), [], output);
          assert.doesNotMatch(output, /updated|renamed|re-keyed/, command);
        }
      },
    );
  }

  /**
   * The course as an earlier release left it, with the title of the module, the
   * header and the file loose on Canvas and in the sync state. A label is sent
   * as the author wrote it, which is what brings the two folders there.
   */
  async function pushedBefore(t) {
    const tree = treeOf(LOOSE);
    const labelled = Object.fromEntries(
      Object.entries(tree).map(([name, text]) => [
        name,
        text === PUBLISHED
          ? JSON.stringify({ label: `Cafe\u0301`, ...JSON.parse(text) })
          : text,
      ]),
    );
    const course = filesCourse(t, labelled);
    await course.run('push');
    for (const [name, text] of Object.entries(tree)) course.write(name, text);
    const state = course.state();
    const [module] = Object.values(state.modules);
    const row = module.items[`01-${ONE}/01-${ONE}.txt`];
    // What the release before wrote into the row of this file.
    Object.assign(row, {
      title: 'Cafe\u0301.txt',
      local_hash:
        '982d9e3eb996f559e633f4d194def3761d909f5a3b647d1a851fead67c32c9d1',
      canvas_hash:
        'bce65da24394ef883bf46053d2aeb327a07a41eefaf0412363dc21f5ab38d7a1',
    });
    course.setState(state);
    await fetch(
      'https://canvas.example.com/api/v1/courses/4242/modules/' +
        `${module.canvas_module_id}/items/${row.module_item_id}`,
      {
        method: 'PUT',
        body: JSON.stringify({ module_item: { title: row.title } }),
      },
    );
    return { course, module };
  }

  it('is sent once more where it is on Canvas in the other form', async (t) => {
    const { course, module } = await pushedBefore(t);
    assert.match(
      await course.run('status'),
      /Canvas: 1 module updated, 2 items updated$/,
    );
    assert.deepEqual(course.canvas.writes(), []);

    await course.run('push');
    const base = `/api/v1/courses/4242/modules/${module.canvas_module_id}`;
    const id = (name) => module.items[`01-${ONE}/${name}`].module_item_id;
    assert.deepEqual(
      course.canvas
        .writes()
        .map(({ method, url }) => `${method} ${new URL(url).pathname}`)
        .sort(),
      [
        `PUT ${base}`,
        `PUT ${base}/items/${id(`01-${ONE}.txt`)}`,
        `PUT ${base}/items/${id(`02-${ONE}`)}`,
      ].sort(),
    );
    assert.deepEqual(titlesIn(course.canvas.writes()).filter(loose), []);

    for (const command of ['status', 'push', 'sync', 'pull']) {
      const output = await course.run(command);
      assert.deepEqual(course.canvas.writes(), [], output);
      assert.doesNotMatch(output, /updated/, command);
    }
  });

  it('is not written into the course by a pull in the other form', async (t) => {
    const { course } = await pushedBefore(t);
    await course.run('pull');
    assert.deepEqual(course.canvas.writes(), []);
    for (const file of [
      `01-${LOOSE}/_category_.json`,
      `01-${LOOSE}/02-${LOOSE}/_category_.json`,
    ]) {
      assert.ok(!loose(course.read(file)), course.read(file));
    }
  });

  it('is found again on Canvas in the other form without a sync state', async (t) => {
    const { course } = await pushedBefore(t);
    const state = course.state();
    course.setState({ ...state, modules: {}, files: {} });
    const folders = course.folders();
    const output = await course.run('pull');
    assert.deepEqual(course.folders(), folders, output);
    assert.match(output, /Adopted/);
    // The file without a wrapper is paired as the file it is.
    assert.deepEqual(
      course.entries(folders[0]),
      [`01-${LOOSE}.txt`, `02-${LOOSE}`, '_category_.json'],
      output,
    );
    assert.equal(course.read(`${folders[0]}/01-${LOOSE}.txt`), 'text');
    assert.equal(Object.keys(course.state().modules).length, 1);
  });

  it('is sent as it is written where the author wrote it', async (t) => {
    const course = filesCourse(t, {
      [`01-${ONE}/_category_.json`]: JSON.stringify({
        label: 'Cafe\u0301',
        customProps: { published: true },
      }),
      [`01-${ONE}/01-in.md`]: page('Cafe\u0301', 'Text'),
    });
    await course.run('push');
    const titles = titlesIn(course.canvas.writes());
    assert.ok(titles.length >= 2);
    assert.deepEqual(
      titles.filter((title) => !loose(title)),
      [],
    );
    assert.match(await course.run('status'), /Nothing to do/);
  });
});
