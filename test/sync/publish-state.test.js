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

/** Answer yes to every question a command asks. */
function answerYes(t) {
  t.mock.method(readline, 'createInterface', () => ({
    question: (_text, answer) => answer('y'),
    on() {},
    once() {},
    off() {},
    removeListener() {},
    close() {},
  }));
}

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
    answerYes(t);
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

  for (const command of ['push', 'sync']) {
    it(`stays as Canvas has it when a ${command} uploads its file again`, async (t) => {
      // One locked on Canvas, one not, and each file says the opposite.
      const course = await publishCourse(t, {
        tree: {
          [ITEMS.wrapped]:
            '---\ntitle: Wrapped\ncanvas_type: file\nfile_ref: _files/wrapped.txt\npublished: true\n---\n',
        },
        canvas: { [ITEMS.wrapped]: false },
      });
      course.say(ITEMS.dropped, false);
      course.write(ITEMS.dropped, 'dropped, another version\n');
      course.write('01-intro/_files/wrapped.txt', 'wrapped, another version\n');
      await course.run(command);
      assert.equal(course.canvas.uploads.length, 2);
      assert.equal(course.published(ITEMS.wrapped), false);
      assert.equal(course.published(ITEMS.dropped), true);
      // Not one request about the publish state of either.
      for (const { body } of course.canvas.writes()) {
        assert.doesNotMatch(JSON.stringify(body ?? {}), /published/);
      }
    });
  }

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

describe('a pair with a recorded publish state', () => {
  /** Every other item, published or not on both sides. */
  const recorded = HIDDEN;
  const was = (itemPath) => recorded[itemPath] ?? true;
  const flipped = Object.fromEntries(
    EVERY_ITEM.map((itemPath) => [itemPath, !was(itemPath)]),
  );

  for (const command of ['sync', 'push']) {
    it(`is published and unpublished on Canvas by a ${command}, for every type`, async (t) => {
      const course = await publishCourse(t, { recorded, here: flipped });
      const before = course.files();
      const output = await course.run(command);

      for (const itemPath of EVERY_ITEM) {
        assert.equal(course.published(itemPath), flipped[itemPath], itemPath);
        assert.equal(course.row(itemPath).published, flipped[itemPath]);
      }
      // One request each, through the module item, and nothing of the content.
      const writes = course.canvas.writes();
      assert.equal(writes.length, EVERY_ITEM.length);
      for (const { method, url, body } of writes) {
        assert.equal(method, 'PUT');
        assert.match(url, /\/modules\/\d+\/items\/\d+$/);
        assert.deepEqual(Object.keys(body.module_item), ['published']);
      }
      assert.deepEqual(course.files(), before);
      assert.match(output, /Canvas: 6 items published, 5 items unpublished/);

      await course.run(command);
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  for (const command of ['sync', 'pull']) {
    it(`follows Canvas in a ${command} by one key, for every type`, async (t) => {
      const course = await publishCourse(t, { recorded, canvas: flipped });
      const before = course.files();
      const output = await course.run(command);

      assert.deepEqual(course.canvas.writes(), []);
      assert.deepEqual(keys(course), flipped);
      assert.deepEqual(withoutKeys(course.files()), withoutKeys(before));
      for (const itemPath of EVERY_ITEM) {
        assert.equal(course.row(itemPath).published, flipped[itemPath]);
      }
      assert.match(output, /6 items marked published, 5 items marked unpub/);
      assert.doesNotMatch(output, /none was recorded yet/);

      const after = course.files();
      await course.run(command);
      assert.deepEqual(course.files(), after);
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  for (const [what, text] of [
    ['no frontmatter', 'Read *this*.\n'],
    ['no frontmatter and an empty line on top', '\nRead *this*.\n'],
    ['an empty frontmatter block', '---\n---\n\nRead *this*.\n'],
    ['an empty line and a rule on top', '\n---\n\nRead *this*.\n'],
    ['an empty block above a rule', '---\n---\n\n---\n\nRead *this*.\n'],
  ]) {
    it(`costs one request to publish for a page with ${what}`, async (t) => {
      const course = await publishCourse(t, {
        tree: { [ITEMS.page]: text },
        canvas: { [ITEMS.page]: false },
      });
      const state = course.state();
      const { items } = state.modules['01-intro'];
      items[ITEMS.page].published = false;
      course.setState(state);
      course.say(ITEMS.page, true);

      const output = await course.run('status', { modules: ['01-intro'] });
      assert.match(output, /Canvas: 1 item published/);
      assert.doesNotMatch(output, /Canvas: 1 item (updated|changed)/);
      await course.run('push', { modules: ['01-intro'] });
      assert.deepEqual(
        course.canvas.writes().map(({ method, body }) => [method, body]),
        [['PUT', { module_item: { published: true } }]],
      );
    });
  }

  it('is left to the other side by a command that does not write there', async (t) => {
    const course = await publishCourse(t, {
      recorded,
      here: { [ITEMS.page]: true },
      canvas: { ...recorded, [ITEMS.assignment]: false },
    });
    const before = course.files();
    const state = course.state();
    const pushed = await course.run('push', { dryRun: true });
    assert.match(
      pushed,
      /Left alone[^]*Locally: 1 item unpublished on Canvas and published here/,
    );
    const pulled = await course.run('pull', { dryRun: true });
    assert.match(
      pulled,
      /Left alone[^]*Canvas: 1 item unpublished on Canvas and published here/,
    );
    const status = await course.run('status');
    assert.match(status, /Canvas: 1 item published/);
    assert.match(status, /Locally: 1 item marked unpublished/);
    assert.deepEqual(course.files(), before);
    assert.deepEqual(course.state(), state);
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('is recorded when both sides made the same change', async (t) => {
    const course = await publishCourse(t, {
      recorded: {},
      here: { [ITEMS.page]: false },
      canvas: { [ITEMS.page]: false },
    });
    await course.run('sync');
    assert.equal(course.row(ITEMS.page).published, false);
    assert.deepEqual(course.canvas.writes(), []);
  });

  for (const command of ['sync', 'push']) {
    it(`is unpublished by a ${command} once the key is gone from the file`, async (t) => {
      const course = await publishCourse(t, {
        recorded: { [ITEMS.assignment]: false },
      });
      const gone = [ITEMS.page, ITEMS.link, ITEMS.wrapped, ITEMS.header];
      for (const itemPath of [...gone, ITEMS.assignment]) {
        course.say(itemPath, null);
      }
      const files = course.files();
      const output = await course.run(command);
      assert.equal(course.canvas.writes().length, gone.length);
      for (const itemPath of gone) {
        assert.equal(course.published(itemPath), false, itemPath);
        assert.equal(course.row(itemPath).published, false, itemPath);
        assert.ok(output.includes(`  - ${itemPath}\n`), itemPath);
      }
      assert.match(output, /no `published` key/);
      assert.deepEqual(course.files(), files);

      await course.run(command);
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  it('comes back as a key when Canvas publishes a file without one', async (t) => {
    const course = await publishCourse(t, {
      recorded: { [ITEMS.page]: false },
    });
    course.say(ITEMS.page, null);
    course.publish(ITEMS.page, true);
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    assert.match(course.read(ITEMS.page), /published: true/);
  });

  for (const conflict of ['canvas', 'local', 'newest']) {
    it(`is no conflict with an edit here under --conflict ${conflict} (S-16)`, async (t) => {
      const course = await publishCourse(t, { recorded: {} });
      for (const itemPath of [ITEMS.page, ITEMS.assignment, ITEMS.discussion]) {
        course.write(itemPath, `${course.read(itemPath)}\nMore.\n`);
        course.publish(itemPath, false);
      }
      const output = await course.run('sync', { conflict });
      assert.doesNotMatch(output, /[Cc]onflict/);
      for (const itemPath of [ITEMS.page, ITEMS.assignment, ITEMS.discussion]) {
        assert.match(course.read(itemPath), /published: false[^]*More\./);
        assert.equal(course.published(itemPath), false, itemPath);
      }
      const { assignment } = course.canvas
        .writes()
        .find((call) => call.url.includes('/assignments/')).body;
      assert.match(assignment.description, /More\./);
      assert.equal('published' in assignment, false);
      await course.run('sync');
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  it('never rewrites a file for a publish in Canvas (S-16)', async (t) => {
    // Written as no pull would write it.
    const own =
      '---\r\ntitle:   "Task"\r\npublished: true # for now\r\ncanvas_type: assignment\r\npoints_possible: 10\r\n---\r\n\r\n* Do\r\n* it\r\n';
    const course = await publishCourse(t, {
      recorded: {},
      tree: { [ITEMS.assignment]: own },
      here: { [ITEMS.assignment]: true },
      canvas: { [ITEMS.assignment]: false },
    });
    assert.equal(course.read(ITEMS.assignment), own);
    await course.run('pull');
    assert.equal(
      course.read(ITEMS.assignment),
      own.replace('published: true # for now', 'published: false'),
    );
  });

  it('is read once for a page that was published in Canvas', async (t) => {
    const course = await publishCourse(t, { recorded: {} });
    course.publish(ITEMS.page, false);
    await course.run('sync');
    assert.equal(course.canvas.count('GET', /\/pages\/page-/), 1);
    await course.run('sync');
    assert.equal(course.canvas.count('GET', /\/pages\/page-/), 0);
  });

  for (const inList of [true, false]) {
    it(`stays when Canvas refuses, ${inList ? 'as its list says' : 'which only the request shows'}`, async (t) => {
      const course = await publishCourse(t, {
        recorded: {},
        here: { [ITEMS.assignment]: false, [ITEMS.page]: false },
      });
      const { canvas_id: id } = course.row(ITEMS.assignment);
      course.canvas.assignment(id).unpublishable = false;
      if (!inList) course.canvas.hideUnpublishable();
      const output = await course.run('push');
      assert.match(output, /02-task\.md \(cannot-unpublish\): .*submitted/);
      assert.equal(process.exitCode, 1);
      assert.equal(course.published(ITEMS.assignment), true);
      assert.equal(course.row(ITEMS.assignment).published, true);
      // The rest of the run goes on, and nothing is asked twice.
      assert.equal(course.published(ITEMS.page), false);
      assert.equal(course.canvas.writes().length, inList ? 1 : 2);
    });
  }

  // Which status Canvas refuses with was never measured, and a 403 is also how
  // it answers a client that asks too fast, which the client asks again.
  for (const status of [400, 403, 409, 422, 200]) {
    it(`takes an answer of ${status} that left it published for a refusal, asked once`, async (t) => {
      const course = await publishCourse(t, {
        recorded: {},
        here: { [ITEMS.assignment]: false },
      });
      const { canvas_id: id } = course.row(ITEMS.assignment);
      course.canvas.assignment(id).unpublishable = false;
      course.canvas.hideUnpublishable();
      course.canvas.refuseUnpublishWith(status);
      const files = course.files();

      // Every run asks once and says the same, until the file says otherwise.
      for (const command of ['push', 'sync']) {
        process.exitCode = 0;
        const output = await course.run(command);
        assert.match(output, /Skipped[^]*02-task\.md \(cannot-unpublish\)/);
        assert.match(output, /every run says this until `published: true`/);
        assert.equal(process.exitCode, 1, command);
        assert.equal(course.canvas.writes().length, 1, command);
        assert.equal(course.published(ITEMS.assignment), true);
        assert.equal(course.row(ITEMS.assignment).published, true);
        assert.deepEqual(course.files(), files);
      }

      process.exitCode = 0;
      course.say(ITEMS.assignment, true);
      const output = await course.run('sync');
      assert.doesNotMatch(output, /cannot-unpublish/);
      assert.deepEqual(course.canvas.writes(), []);
      assert.equal(process.exitCode, 0);
    });
  }

  it('is not asked of Canvas for the front page, which its list says stays', async (t) => {
    const course = await publishCourse(t, {
      recorded: {},
      here: { [ITEMS.page]: false, [ITEMS.link]: false },
    });
    course.canvas.page(course.row(ITEMS.page).page_url).front_page = true;
    const files = course.files();

    for (const [command, options] of [
      ['status', {}],
      ['sync', { dryRun: true }],
      ['push', {}],
      ['sync', {}],
    ]) {
      process.exitCode = 0;
      const output = await course.run(command, options);
      const label = `${command} ${JSON.stringify(options)}`;
      assert.match(
        output,
        /Skipped[^]*01-page\.md \(cannot-unpublish\): .*front page/,
        label,
      );
      assert.equal(process.exitCode, 1, label);
      // Nothing is sent for the page, whatever else the run does.
      for (const { url } of course.canvas.writes()) {
        assert.doesNotMatch(url, /\/pages\/|\/items\/102$/, label);
      }
      assert.equal(course.published(ITEMS.page), true, label);
      assert.equal(course.row(ITEMS.page).published, true, label);
      // The key stays as its author wrote it.
      assert.deepEqual(course.files(), files, label);
    }
    // The link beside it went, in the one request the push had to send.
    assert.equal(course.published(ITEMS.link), false);

    // A pull sends nothing to Canvas anyway, and holds this back like the rest.
    process.exitCode = 0;
    const pulled = await course.run('pull');
    assert.doesNotMatch(pulled, /cannot-unpublish/);
    assert.match(
      pulled,
      /Left alone[^]*Canvas: 1 item published on Canvas and unpublished here/,
    );
    assert.equal(process.exitCode, 0);

    // Publishing is never held back by it.
    course.say(ITEMS.page, true);
    course.publish(ITEMS.page, true);
    assert.doesNotMatch(await course.run('sync'), /cannot-unpublish/);
    assert.equal(process.exitCode, 0);
  });

  it('is said by a status of an assignment students have submitted to', async (t) => {
    const course = await publishCourse(t, {
      recorded: {},
      here: { [ITEMS.assignment]: false },
    });
    course.canvas.assignment(
      course.row(ITEMS.assignment).canvas_id,
    ).unpublishable = false;
    const output = await course.run('status');
    assert.match(output, /02-task\.md \(cannot-unpublish\): .*submitted to/);
    assert.doesNotMatch(output, /Canvas: 1 item unpublished/);
    assert.equal(process.exitCode, 1);
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('keeps an unpublished file unpublished when it is uploaded again', async (t) => {
    const hidden = { [ITEMS.dropped]: false, [ITEMS.wrapped]: false };
    const course = await publishCourse(t, { recorded: hidden });
    course.write(ITEMS.dropped, 'dropped, another version\n');
    course.write('01-intro/_files/wrapped.txt', 'wrapped, another version\n');
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 2);
    for (const itemPath of [ITEMS.dropped, ITEMS.wrapped]) {
      assert.equal(course.published(itemPath), false, itemPath);
      assert.equal(course.row(itemPath).published, false, itemPath);
    }
    // Canvas keeps the lock of a file that is replaced, and the answer to the
    // upload says so: nothing is asked of a module item.
    assert.equal(course.canvas.count('PUT', /\/items\//), 0);
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('keeps an unpublished file unpublished under another file name', async (t) => {
    const course = await publishCourse(t, {
      recorded: { [ITEMS.wrapped]: false },
    });
    course.rename('01-intro/_files/wrapped.txt', '01-intro/_files/other.txt');
    course.write(
      ITEMS.wrapped,
      course.read(ITEMS.wrapped).replace('wrapped.txt', 'other.txt'),
    );
    const { module_item_id: before } = course.row(ITEMS.wrapped);
    await course.run('push');
    assert.notEqual(course.row(ITEMS.wrapped).module_item_id, before);
    assert.equal(course.published(ITEMS.wrapped), false);
    assert.equal(course.row(ITEMS.wrapped).published, false);
  });

  it('is no reason to publish a file here when an upload stopped halfway', async (t) => {
    // Another name is a new file to Canvas, published by its upload, so this
    // one has to be locked, and that request fails. The module item stays on
    // the old file, which is still locked.
    const course = await publishCourse(t, {
      recorded: { [ITEMS.wrapped]: false },
    });
    course.rename('01-intro/_files/wrapped.txt', '01-intro/_files/other.txt');
    course.write(
      ITEMS.wrapped,
      course.read(ITEMS.wrapped).replace('wrapped.txt', 'other.txt'),
    );
    course.canvas.failNext('PUT', /\/files\/\d+$/);
    await course.run('sync');
    assert.equal(process.exitCode, 1);
    assert.equal(course.published(ITEMS.wrapped), false);
    assert.equal(course.row(ITEMS.wrapped).published, false);

    process.exitCode = 0;
    await course.run('sync');
    assert.equal(course.published(ITEMS.wrapped), false);
    assert.equal(keys(course)[ITEMS.wrapped], false);
    assert.equal(course.row(ITEMS.wrapped).published, false);
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('records a new file as unpublished where it replaces a locked one', async (t) => {
    const course = await publishCourse(t, { recorded: {} });
    // In the Files area already, under the name the new item uploads, locked.
    course.canvas.addFile({
      folder: '01-intro',
      name: '20-notes.txt',
      bytes: 'old notes\n',
      published: false,
    });
    course.write('01-intro/20-notes.txt', 'new notes\n');
    course.say('01-intro/20-notes.txt', false);
    await course.run('push');
    assert.equal(course.published('01-intro/20-notes.txt'), false);
    assert.equal(course.row('01-intro/20-notes.txt').published, false);
    // It was never published, so there was nothing to unpublish.
    assert.equal(course.canvas.count('PUT', /\/items\//), 0);

    // And so does one that is to be published: somebody else locked that file.
    course.write('01-intro/21-more.txt', 'new\n');
    course.canvas.addFile({
      folder: '01-intro',
      name: '21-more.txt',
      bytes: 'old\n',
      published: false,
    });
    await course.run('push');
    assert.equal(course.published('01-intro/21-more.txt'), false);
    assert.equal(course.row('01-intro/21-more.txt').published, true);
    assert.equal(course.canvas.count('PUT', /\/items\//), 0);
  });

  it('is given to an object that is gone and made again', async (t) => {
    const course = await publishCourse(t, { recorded: {} });
    course.write(ITEMS.assignment, `${course.read(ITEMS.assignment)}\nMore.\n`);
    // Deleted in Canvas once the run had read its list.
    course.canvas.dropAssignment(course.row(ITEMS.assignment).canvas_id, {
      leavesItem: true,
    });
    await course.run('push');
    const [post] = course.canvas
      .writes()
      .filter((call) => call.method === 'POST');
    assert.equal(post.body.assignment.published, true);
  });
});

describe('an item a push makes', () => {
  const NEW = {
    page: ['20-page.md', '---\ntitle: P\n---\n\nP.\n'],
    assignment: [
      '21-task.md',
      '---\ntitle: T\ncanvas_type: assignment\n---\n\nT.\n',
    ],
    discussion: [
      '22-talk.md',
      '---\ntitle: D\ncanvas_type: discussion\n---\n\nD.\n',
    ],
    link: [
      '23-link.md',
      '---\ntitle: L\ncanvas_type: external_url\nexternal_url: https://e.org\n---\n',
    ],
    tool: [
      '24-tool.md',
      '---\ntitle: E\ncanvas_type: external_tool\nexternal_url: https://tool.example.org/x\n---\n',
    ],
    wrapped: [
      '25-wrapped.md',
      '---\ntitle: W\ncanvas_type: file\nfile_ref: _files/new.txt\n---\n',
    ],
    dropped: ['26-dropped.txt', 'new\n'],
    header: [
      '27-part/_category_.json',
      '{ "label": "Part 2", "position": 27 }\n',
    ],
    inside: ['27-part/01-inside.md', '---\ntitle: I\n---\n\nI.\n'],
  };
  const paths = Object.values(NEW).map(
    ([name]) => `${INTRO}/${name.replace('/_category_.json', '')}`,
  );
  const withNew = async (t, published) => {
    const course = await publishCourse(t, { recorded: {} });
    course.write('01-intro/_files/new.txt', 'new file\n');
    for (const [name, text] of Object.values(NEW)) {
      course.write(`${INTRO}/${name}`, text);
    }
    if (published !== null) {
      for (const itemPath of paths) course.say(itemPath, published);
    }
    return course;
  };

  for (const command of ['push', 'sync']) {
    for (const said of [true, false, null]) {
      const state = said === null ? 'without a key goes un' : said ? '' : 'un';
      it(`${said === null ? '' : 'goes '}${state}published in a ${command}, for every type`, async (t) => {
        const course = await withNew(t, said);
        const output = await course.run(command);
        for (const itemPath of paths) {
          // A file without a wrapper is published unless its folder names it.
          const published = said ?? itemPath === `${INTRO}/${NEW.dropped[0]}`;
          assert.equal(course.published(itemPath), published, itemPath);
          assert.equal(course.row(itemPath).published, published, itemPath);
        }
        if (said === null) assert.match(output, /8 items went unpublished/);
        else assert.doesNotMatch(output, /no `published` key/);
        await course.run(command);
        assert.deepEqual(course.canvas.writes(), []);
      });
    }
  }

  it('is unpublished by the next run when the first one stopped halfway', async (t) => {
    const course = await publishCourse(t, { recorded: {} });
    course.write('01-intro/26-dropped.txt', 'new\n');
    course.say('01-intro/26-dropped.txt', false);
    course.canvas.failNext('PUT', /\/files\/\d+$/);
    await course.run('push');
    assert.equal(process.exitCode, 1);
    const { canvas_id: id, ...row } = course.row('01-intro/26-dropped.txt');
    assert.equal(row.published, true);
    assert.equal(row.module_item_id, undefined);

    process.exitCode = 0;
    await course.run('push');
    assert.equal(course.published('01-intro/26-dropped.txt'), false);
    // The item is still to be made, on the file that has its bytes already.
    assert.deepEqual(course.canvas.uploads, []);
    assert.equal(course.row('01-intro/26-dropped.txt').canvas_id, id);
  });

  it('does not publish the quiz a reference names', async (t) => {
    const reference = '01-intro/20-quiz.md';
    const text = '---\ntitle: Test\ncanvas_type: quiz\npublished: true\n---\n';
    for (const command of ['push', 'sync']) {
      const course = await publishCourse(t, { recorded: {} });
      course.canvas.addQuiz({ id: 777, title: 'Test', published: false });
      course.write(reference, text);
      await course.run(command);
      assert.equal(course.published(reference), false, command);
      if (command === 'push') {
        assert.equal(course.row(reference).published, undefined);
        assert.equal(course.read(reference), text);
      } else {
        assert.equal(course.row(reference).published, false);
        assert.match(course.read(reference), /published: false/);
      }
    }
  });
});

describe('what a command says of what is unpublished', () => {
  const listed = (output) =>
    output
      .split('\n')
      .slice(output.split('\n').findIndex((l) => l.startsWith('Unpublished (')))
      .slice(1);

  it('is listed by a status, by name and in course order', async (t) => {
    const course = await publishCourse(t, {
      recorded: { [ITEMS.page]: false, [ITEMS.dropped]: false },
      // Published there since, unpublished here since.
      canvas: { [ITEMS.dropped]: false, [MORE]: false },
      here: { [ITEMS.link]: false },
    });
    course.write('02-more/02-new.md', '---\ntitle: New\n---\n\nNew.\n');
    const output = await course.run('status');
    assert.deepEqual(listed(output), [
      `  - ${ITEMS.link}`,
      `  - ${ITEMS.dropped}`,
      `  - ${MORE}: the module, with everything in it`,
      '  - 02-more/02-new.md',
    ]);
    // What it lists is what a sync leaves.
    await course.run('sync');
    for (const itemPath of EVERY_ITEM) {
      assert.equal(
        course.published(itemPath),
        ![ITEMS.link, ITEMS.dropped].includes(itemPath),
        itemPath,
      );
    }
    assert.equal(course.modulePublished(MORE), false);
  });

  it('is what Canvas has, for a course without a recorded state', async (t) => {
    const course = await publishCourse(t, { canvas: HIDDEN });
    assert.deepEqual(
      listed(await course.run('status')).map((line) =>
        line.replace(/^ {2}- ([^:]*).*$/, '$1'),
      ),
      [...EVERY_ITEM.filter((key) => HIDDEN[key] === false), MORE].sort(
        (a, b) => (a === MORE ? '02' : a).localeCompare(b === MORE ? '02' : b),
      ),
    );
  });

  it('is said in a course that agrees with Canvas too', async (t) => {
    const hidden = { [ITEMS.page]: false };
    const course = await publishCourse(t, { recorded: hidden });
    const output = await course.run('status');
    assert.match(output, /Nothing to do/);
    assert.deepEqual(listed(output), [`  - ${ITEMS.page}`]);
    const all = await publishCourse(t, { recorded: {} });
    assert.doesNotMatch(await all.run('status'), /Unpublished/);
  });

  it('is counted at a first push, with the command that marks it all', async (t) => {
    const course = await publishCourse(t);
    course.canvas.dropModules();
    answerYes(t);
    course.setState({ ...course.state(), modules: {}, files: {} });
    const said =
      /2 modules and 9 items (would go|went) unpublished[^]*publish --all/;
    for (const [command, options] of [
      ['status', {}],
      ['push', { dryRun: true }],
      ['push', {}],
    ]) {
      const output = await course.run(command, options);
      assert.match(output, said, command);
      assert.doesNotMatch(output, new RegExp(`- ${ITEMS.page}\n.*publish <`));
    }
    assert.equal(course.published(ITEMS.page), false);
    assert.equal(course.published(ITEMS.dropped), true);
    assert.equal(course.modulePublished(INTRO), false);
  });

  it('says it of one item in the singular', async (t) => {
    const course = await publishCourse(t, { recorded: {} });
    course.write('01-intro/20-new.md', '---\ntitle: New\n---\n\nNew.\n');
    const output = await course.run('push');
    assert.match(
      output,
      /\n {2}1 item went unpublished, so students do not see it\.\n/,
    );
    assert.match(output, /\n {2}Canvas: 1 item created\n/);

    course.write('01-intro/21-new.md', '---\ntitle: Newer\n---\n\nNew.\n');
    course.write('01-intro/22-new.md', '---\ntitle: Newest\n---\n\nNew.\n');
    assert.match(
      await course.run('push'),
      /\n {2}2 items went unpublished, so students do not see them\.\n/,
    );
  });

  it('does not say of a pull that it sent something', async (t) => {
    const course = await publishCourse(t, { recorded: {} });
    course.write('01-intro/20-new.md', '---\ntitle: New\n---\n\nNew.\n');
    for (const dryRun of [true, false]) {
      assert.doesNotMatch(
        await course.run('pull', { dryRun }),
        /no `published` key here/,
      );
    }
  });
});

describe('the list of unpublished files', () => {
  it('follows a file a sync renumbers to the order on Canvas', async (t) => {
    const course = await publishCourse(t, {
      recorded: { [ITEMS.dropped]: false },
    });
    const { module_item_id: id } = course.row(ITEMS.dropped);
    course.canvas.moveItem(id, 1);
    await course.run('sync');
    assert.equal(course.row('01-intro/01-dropped.txt').published, false);
    assert.deepEqual(
      JSON.parse(course.read(`${INTRO}/_category_.json`)).customProps,
      { published: true, unpublished_files: ['01-dropped.txt'] },
    );
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('decides nothing about a file renamed by hand', async (t) => {
    const course = await publishCourse(t, {
      recorded: { [ITEMS.dropped]: false },
    });
    course.rename(ITEMS.dropped, '01-intro/08-solution.txt');
    const output = await course.run('push');
    assert.match(output, /lists 08-dropped\.txt under unpublished_files/);
    assert.equal(course.published('01-intro/08-solution.txt'), false);
  });

  it('loses a file a pull deletes', async (t) => {
    const course = await publishCourse(t, {
      recorded: { [ITEMS.dropped]: false },
    });
    course.canvas.dropItem(course.row(ITEMS.dropped).module_item_id);
    await course.run('sync', { pruneLocal: true });
    assert.doesNotMatch(course.read(`${INTRO}/_category_.json`), /dropped/);
  });
});
