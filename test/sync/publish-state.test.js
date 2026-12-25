const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const readline = require('node:readline');
const matter = require('gray-matter');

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

/** Every other item and a module, as Canvas has them. */
const HIDDEN = Object.fromEntries(
  [MORE, ...EVERY_ITEM.filter((_, index) => index % 2 === 0)].map((key) => [
    key,
    false,
  ]),
);

/** What a course's files say about each item; undefined where they do not. */
function keys(course) {
  const category = (folder) =>
    JSON.parse(course.read(`${folder}/_category_.json`)).customProps ?? {};
  return Object.fromEntries(
    EVERY_ITEM.map((itemPath) => {
      if (itemPath === ITEMS.header) {
        return [itemPath, category(itemPath).published];
      }
      if (itemPath === ITEMS.dropped) {
        const files = category(INTRO).unpublished_files ?? [];
        return [itemPath, !files.includes('08-dropped.txt')];
      }
      return [itemPath, matter(course.read(itemPath)).data.published];
    }),
  );
}

/** The files of a course with everything about the publish state taken out. */
function withoutKeys(files) {
  return Object.fromEntries(
    Object.entries(files).map(([name, text]) => {
      if (!name.endsWith('_category_.json')) {
        return [name, text.replace(/^published: .*\r?\n/m, '')];
      }
      const { customProps: _customProps, ...rest } = JSON.parse(text);
      return [name, rest];
    }),
  );
}

const ON_CANVAS = Object.fromEntries(
  EVERY_ITEM.map((itemPath) => [itemPath, HIDDEN[itemPath] ?? true]),
);

describe('what a run records of the publish state', () => {
  it('reads it from the lists a run reads already, for every type', async (t) => {
    const course = await publishCourse(t, { canvas: HIDDEN });
    await course.run('sync');

    for (const itemPath of EVERY_ITEM) {
      assert.equal(
        course.row(itemPath).published,
        HIDDEN[itemPath] ?? true,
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

describe('a pair without a recorded publish state', () => {
  // Three files that say something else than Canvas, and one that agrees.
  const page =
    '---\ntitle: Page\npublished: true\nlesson: 1\n---\n\nRead *this*.\n';
  const task =
    '---\ntitle: Task\npublished: false\ncanvas_type: assignment\npoints_possible: 10\n---\n\nDo it.\n';
  const second = '---\ntitle: Second\npublished: true\n---\n\nSecond.\n';
  const tree = {
    [ITEMS.page]: page,
    [ITEMS.assignment]: task,
    [ITEMS.link]:
      '---\ntitle: Link\ncanvas_type: external_url\nexternal_url: https://example.org\npublished: false\n---\n',
    [ITEMS.second]: second,
  };
  const canvas = { ...HIDDEN, [ITEMS.second]: true };
  const expected = { ...ON_CANVAS, [ITEMS.second]: true };

  for (const command of ['sync', 'pull']) {
    it(`takes the state of Canvas in a ${command}, whatever the file said`, async (t) => {
      const course = await publishCourse(t, { tree, canvas });
      const before = course.files();
      const output = await course.run(command);

      assert.deepEqual(course.canvas.writes(), []);
      assert.deepEqual(keys(course), expected);
      assert.deepEqual(withoutKeys(course.files()), withoutKeys(before));
      for (const itemPath of EVERY_ITEM) {
        assert.equal(course.row(itemPath).published, expected[itemPath]);
      }
      assert.match(output, /Publish state taken from Canvas/);
      assert.match(
        output,
        /01-page\.md: said `published: true` here, and is unpublished on Canvas/,
      );
      assert.match(
        output,
        /02-task\.md: said `published: false` here, and is published on Canvas/,
      );
      assert.match(output, /04-link\.md: said `published: false` here/);
      assert.doesNotMatch(output, /01-second\.md: said/);
      assert.equal(process.exitCode, 0);

      // The next run finds nothing left to do.
      const after = course.files();
      const state = course.state();
      const again = await course.run(command);
      assert.deepEqual(course.canvas.writes(), []);
      assert.deepEqual(course.files(), after);
      assert.deepEqual(course.state().modules, state.modules);
      assert.doesNotMatch(again, /Publish state/);
    });
  }

  it('is left alone on both sides by a push, which says so', async (t) => {
    const course = await publishCourse(t, { tree, canvas });
    // The assignment and the page change here, and their keys go along with
    // neither.
    course.write(ITEMS.assignment, task.replace('Do it.', 'Do it now.'));
    course.write(ITEMS.page, page.replace('*this*', '*that*'));
    const before = course.files();
    const output = await course.run('push');

    assert.deepEqual(course.files(), before);
    const writes = course.canvas.writes();
    assert.equal(writes.length, 2);
    for (const call of writes) {
      assert.doesNotMatch(JSON.stringify(call.body), /published/);
    }
    for (const itemPath of EVERY_ITEM) {
      assert.equal(course.published(itemPath), expected[itemPath], itemPath);
    }
    // Where the two agree there is nothing to settle, so that is recorded.
    assert.equal(course.row(ITEMS.second).published, true);
    assert.equal(course.row(ITEMS.page).published, undefined);
    assert.equal(course.row(ITEMS.assignment).published, undefined);
    assert.equal(course.row(ITEMS.header).published, undefined);
    assert.match(output, /Publish state left as it is/);
    assert.match(
      output,
      /01-page\.md: `published: true` here, unpublished on Canvas/,
    );
    assert.match(output, /npx coursewright sync/);

    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    assert.deepEqual(keys(course), expected);
  });

  it('is only announced by a status and a dry run', async (t) => {
    const course = await publishCourse(t, { tree, canvas });
    const before = course.files();
    const state = course.state();
    for (const [command, options] of [
      ['status', {}],
      ['sync', { dryRun: true }],
      ['pull', { dryRun: true }],
    ]) {
      const output = await course.run(command, options);
      assert.match(output, /01-page\.md: said `published: true` here/, command);
      assert.deepEqual(course.canvas.writes(), []);
      assert.deepEqual(course.files(), before);
      assert.deepEqual(course.state(), state);
    }
  });

  it('is settled for the modules of a run with `-m`, and for no other', async (t) => {
    const course = await publishCourse(t, { tree, canvas: HIDDEN });
    course.canvas.publishItem(course.row(ITEMS.second).module_item_id, false);
    await course.run('sync', { module: [MORE] });
    assert.equal(course.row(ITEMS.second).published, false);
    assert.match(course.read(ITEMS.second), /^published: false$/m);
    assert.equal(course.row(ITEMS.page).published, undefined);
    assert.equal(course.read(ITEMS.page), page);
  });

  it('is settled by the pull that adopts it after a reset', async (t) => {
    const course = await publishCourse(t, { tree, canvas });
    course.setState({ ...course.state(), modules: {} });
    await course.run('pull');
    assert.deepEqual(course.canvas.writes(), []);
    assert.deepEqual(keys(course), expected);
    for (const itemPath of EVERY_ITEM) {
      assert.equal(
        course.row(itemPath).published,
        expected[itemPath],
        itemPath,
      );
    }
  });

  it('stays as it is when a push adopts it after a reset', async (t) => {
    const course = await publishCourse(t, { tree, canvas });
    course.setState({ ...course.state(), modules: {} });
    const before = course.files();
    t.mock.method(readline, 'createInterface', () => ({
      question: (_text, answer) => answer('y'),
      on() {},
      once() {},
      off() {},
      removeListener() {},
      close() {},
    }));
    await course.run('push');
    assert.deepEqual(course.files(), before);
    for (const itemPath of EVERY_ITEM) {
      assert.equal(course.published(itemPath), expected[itemPath], itemPath);
    }
    assert.equal(course.row(ITEMS.page).published, undefined);
  });

  it('gets its one line in a file with CRLF, and nothing else changes', async (t) => {
    const crlf =
      '---\r\ntitle: "Page"   # mine\r\n---\r\n\r\nRead *this*.  \r\n';
    const course = await publishCourse(t, {
      tree: { [ITEMS.page]: crlf },
      canvas,
    });
    await course.run('sync');
    assert.equal(
      course.read(ITEMS.page),
      crlf.replace('mine\r\n', 'mine\r\npublished: false\r\n'),
    );
  });

  it('is taken along with a content change on either side', async (t) => {
    const course = await publishCourse(t, { tree, canvas });
    course.write(ITEMS.assignment, task.replace('Do it.', 'Do it now.'));
    course.canvas.editPage('page-103', { body: '<p>Read that.</p>' });
    await course.run('sync');
    assert.match(course.read(ITEMS.page), /published: false[^]*Read that\./);
    assert.match(course.read(ITEMS.assignment), /published: true/);
    assert.equal(course.published(ITEMS.assignment), true);

    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('is left alone where the `_category_.json` cannot be read', async (t) => {
    const course = await publishCourse(t, {
      tree: { [`${INTRO}/_category_.json`]: '{ "label": ' },
      canvas: { [ITEMS.dropped]: false },
    });
    await course.run('sync');
    assert.equal(course.row(ITEMS.dropped).published, undefined);
    assert.equal(course.published(ITEMS.dropped), false);
  });
});

describe('an item a pull makes', () => {
  it('says whether it is published, for every type', async (t) => {
    const course = await publishCourse(t, { canvas: HIDDEN });
    course.remove(INTRO);
    course.remove(MORE);
    course.setState({ ...course.state(), modules: {} });
    await course.run('pull');

    const rows = Object.values(course.state().modules).flatMap((module) =>
      Object.entries(module.items),
    );
    assert.equal(rows.length, EVERY_ITEM.length);
    const wanted = Object.fromEntries(
      EVERY_ITEM.map((itemPath) => [
        itemPath.replace(/^.*\/\d+-/, '').replace(/\..*$/, ''),
        ON_CANVAS[itemPath],
      ]),
    );
    // A binary comes as a wrapper, named after its title.
    const types = { 'dropped-txt': 'dropped' };
    for (const [itemPath, row] of rows) {
      const name = itemPath.replace(/^.*\/\d+-/, '').replace(/\..*$/, '');
      const published = wanted[types[name] ?? name];
      assert.equal(row.published, published, itemPath);
      if (row.canvas_type === 'sub_header') {
        assert.equal(
          JSON.parse(course.read(`${itemPath}/_category_.json`)).customProps
            .published,
          published,
        );
      } else {
        assert.equal(
          matter(course.read(itemPath)).data.published,
          published,
          itemPath,
        );
      }
    }
    assert.deepEqual(course.canvas.writes(), []);

    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
  });
});
