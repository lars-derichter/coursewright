const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const readline = require('node:readline');

const {
  INTRO,
  ITEMS,
  MORE,
  publishCourse,
} = require('../helpers/publish-course');

/**
 * The publish state of a module: `customProps.published` in the
 * `_category_.json` of its folder, and what a run does about it. That of an
 * item is in `publish-state.test.js`.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const THIRD = '03-third';
const LESSON = `${THIRD}/01-lesson.md`;

/** The one kind of request that publishes or unpublishes a module. */
function assertModuleWrites(course, expected) {
  const writes = course.canvas.writes();
  assert.deepEqual(
    writes.map(({ method, url, body }) => [
      method,
      Number(/\/modules\/(\d+)$/.exec(url)?.[1]),
      body.module,
    ]),
    expected.map(([folder, published]) => [
      'PUT',
      course.module(folder).canvas_module_id,
      { published, skip_content_tags: true },
    ]),
  );
}

/** What Canvas has for every item of the course. */
const items = (course) =>
  Object.fromEntries(
    Object.values(ITEMS).map((itemPath) => [
      itemPath,
      course.published(itemPath),
    ]),
  );

/** Every file but the `_category_.json` files of the two modules. */
const others = (course) =>
  Object.fromEntries(
    Object.entries(course.files()).filter(
      ([name]) => !/^[^/]+\/_category_\.json$/.test(name),
    ),
  );

describe('a module with a recorded publish state', () => {
  const recorded = { [MORE]: false, [ITEMS.page]: false };

  for (const command of ['sync', 'push']) {
    it(`is published and unpublished on Canvas by a ${command}, and nothing in it is`, async (t) => {
      const course = await publishCourse(t, {
        recorded,
        here: { [INTRO]: false, [MORE]: true },
      });
      const files = course.files();
      const before = items(course);
      const output = await course.run(command);

      assertModuleWrites(course, [
        [INTRO, false],
        [MORE, true],
      ]);
      assert.equal(course.modulePublished(INTRO), false);
      assert.equal(course.modulePublished(MORE), true);
      assert.deepEqual(items(course), before);
      assert.equal(course.module(INTRO).published, false);
      assert.equal(course.module(MORE).published, true);
      assert.deepEqual(course.files(), files);
      assert.match(output, /Canvas: 1 module unpublished, 1 module published/);

      await course.run(command);
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  for (const command of ['sync', 'pull']) {
    it(`follows Canvas in a ${command} by one key`, async (t) => {
      const course = await publishCourse(t, { recorded });
      course.publishModule(INTRO, false);
      course.publishModule(MORE, true);
      const files = others(course);
      const output = await course.run(command);

      assert.deepEqual(course.canvas.writes(), []);
      assert.equal(course.key(INTRO), false);
      assert.equal(course.key(MORE), true);
      assert.deepEqual(others(course), files);
      assert.deepEqual(JSON.parse(course.read(`${MORE}/_category_.json`)), {
        label: 'More',
        position: 2,
        customProps: { published: true },
      });
      assert.equal(course.module(INTRO).published, false);
      assert.match(output, /1 module marked unpublished/);

      await course.run(command);
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  it('is left to the other side by a command that does not write there', async (t) => {
    const course = await publishCourse(t, { recorded: {} });
    course.publishModule(INTRO, false);
    course.say(MORE, false);
    const files = course.files();
    const state = course.state();
    assert.match(
      await course.run('push', { dryRun: true }),
      /Left alone[^]*Locally: 1 module unpublished on Canvas and published here/,
    );
    assert.match(
      await course.run('pull', { dryRun: true }),
      /Left alone[^]*Canvas: 1 module published on Canvas and unpublished here/,
    );
    await course.run('status');
    assert.deepEqual(course.files(), files);
    assert.deepEqual(course.state(), state);
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('is renamed and published in one run', async (t) => {
    const course = await publishCourse(t, {
      recorded,
      here: { [MORE]: true },
    });
    course.write(
      `${MORE}/_category_.json`,
      course.read(`${MORE}/_category_.json`).replace('"More"', '"Much more"'),
    );
    await course.run('push');
    assert.equal(course.modulePublished(MORE), true);
    assert.equal(course.module(MORE).name, 'Much more');
    assert.equal(course.published(ITEMS.second), true);
    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('is unpublished once the key is gone from the file', async (t) => {
    const course = await publishCourse(t, { recorded });
    course.say(INTRO, null);
    course.say(MORE, null);
    const output = await course.run('sync');
    assertModuleWrites(course, [[INTRO, false]]);
    assert.equal(course.module(INTRO).published, false);
    assert.equal(course.key(INTRO), undefined);
    assert.ok(output.includes(`  - ${INTRO}\n`));

    course.publishModule(MORE, true);
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    assert.equal(course.key(MORE), true);
  });
});

describe('a module without a recorded publish state', () => {
  const said = (published) =>
    JSON.stringify({ label: 'Intro', position: 1, customProps: { published } });
  const options = {
    tree: { [`${INTRO}/_category_.json`]: said(true) },
    canvas: { [INTRO]: false, [MORE]: false },
  };

  for (const command of ['sync', 'pull']) {
    it(`takes the state of Canvas in a ${command}, whatever the file said`, async (t) => {
      const course = await publishCourse(t, options);
      const output = await course.run(command);
      assert.deepEqual(course.canvas.writes(), []);
      assert.equal(course.key(INTRO), false);
      assert.equal(course.key(MORE), false);
      assert.equal(course.module(INTRO).published, false);
      assert.equal(course.module(MORE).published, false);
      assert.match(
        output,
        /01-intro: said `published: true` here, and is unpublished on Canvas/,
      );
    });
  }

  it('is left alone on both sides by a push, which says so', async (t) => {
    const course = await publishCourse(t, {
      ...options,
      canvas: { [INTRO]: false },
    });
    const files = course.files();
    const output = await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
    assert.deepEqual(course.files(), files);
    assert.equal(course.module(INTRO).published, undefined);
    assert.equal(course.module(MORE).published, undefined);
    assert.match(
      output,
      /01-intro: `published: true` here, unpublished on Canvas/,
    );
    // The other module has no key, and is counted as the module it is.
    assert.match(
      output,
      /\n {2}1 module and 10 items without a `published` key here\n.*of these alone/,
    );
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    assert.equal(course.key(INTRO), false);
  });

  it('is said of one module in the singular', async (t) => {
    const course = await publishCourse(t, {
      recorded: {},
      canvas: { [MORE]: false },
    });
    const state = course.state();
    delete state.modules[MORE].published;
    course.setState(state);
    const output = await course.run('push');
    assert.match(
      output,
      /02-more: `published: true` here, unpublished on Canvas\n.*left the publish state of this one alone/,
    );
  });

  it('is settled for the modules of a run with `-m`, and for no other', async (t) => {
    const course = await publishCourse(t, options);
    await course.run('sync', { module: [MORE] });
    assert.equal(course.module(MORE).published, false);
    assert.equal(course.key(MORE), false);
    assert.equal(course.module(INTRO).published, undefined);
    assert.equal(course.key(INTRO), true);
  });

  for (const command of ['status', 'pull', 'push', 'sync']) {
    it(`costs a first ${command} with \`-m\` no request more, and no file outside the module`, async (t) => {
      const scoped = { module: [MORE] };
      const course = await publishCourse(t, options);
      const before = course.files();
      await course.run(command, scoped);

      assert.deepEqual(course.canvas.writes(), []);
      // As many reads as the same run of a course with a recorded state.
      const recorded = await publishCourse(t, { recorded: {} });
      await recorded.run(command, scoped);
      assert.equal(
        course.canvas.count('GET', /./),
        recorded.canvas.count('GET', /./),
      );

      const after = course.files();
      const changed = Object.keys(after).filter(
        (name) => after[name] !== before[name],
      );
      const writes = command === 'pull' || command === 'sync';
      assert.equal(changed.length > 0, writes, changed.join(', '));
      assert.deepEqual(
        changed.filter((name) => !name.startsWith(`${MORE}/`)),
        [],
      );
      assert.equal(course.module(MORE).published, writes ? false : undefined);
      assert.equal(course.module(INTRO).published, undefined);
    });
  }

  it('is settled by the pull that adopts it after a reset, and left by a push', async (t) => {
    const answer = () => ({
      question: (_text, reply) => reply('y'),
      on() {},
      once() {},
      off() {},
      removeListener() {},
      close() {},
    });
    t.mock.method(readline, 'createInterface', answer);
    for (const command of ['push', 'pull']) {
      const course = await publishCourse(t, options);
      const { canvas_module_id: id } = course.module(INTRO);
      course.setState({ ...course.state(), modules: {} });
      await course.run(command);
      assert.equal(course.module(INTRO).canvas_module_id, id);
      assert.equal(course.modulePublished(INTRO), false);
      assert.equal(course.key(INTRO), command === 'push');
      assert.equal(
        course.module(INTRO).published,
        command === 'push' ? undefined : false,
      );
    }
  });

  it('is left alone where the `_category_.json` cannot be read', async (t) => {
    const course = await publishCourse(t, {
      tree: { [`${INTRO}/_category_.json`]: '{ "label": ' },
      canvas: { [INTRO]: false },
    });
    await course.run('sync');
    assert.equal(course.module(INTRO).published, undefined);
    assert.equal(course.modulePublished(INTRO), false);
  });
});

describe('a module a run makes', () => {
  const lesson = '---\ntitle: Lesson\npublished: false\n---\n\nLesson.\n';

  for (const command of ['push', 'sync']) {
    for (const published of [true, false, null]) {
      it(`goes to Canvas with its key at ${published} in a ${command}`, async (t) => {
        const course = await publishCourse(t, { recorded: {} });
        course.write(LESSON, lesson);
        course.write(
          `${THIRD}/_category_.json`,
          '{ "label": "Third", "position": 3 }\n',
        );
        course.say(THIRD, published);
        await course.run(command);
        assert.equal(course.modulePublished(THIRD), published === true);
        assert.equal(course.module(THIRD).published, published === true);
        // The module takes nothing in it along.
        assert.equal(course.published(LESSON), false);
        await course.run(command);
        assert.deepEqual(course.canvas.writes(), []);
      });
    }
  }

  it('is published by the next run when the first one stopped halfway', async (t) => {
    const course = await publishCourse(t, { recorded: {} });
    course.write(LESSON, lesson);
    course.say(THIRD, true);
    course.canvas.failNext('PUT', /\/modules\/\d+$/);
    await course.run('push');
    assert.equal(process.exitCode, 1);
    assert.equal(course.modulePublished(THIRD), false);
    // Its items went along all the same.
    assert.equal(course.row(LESSON).canvas_type, 'page');

    process.exitCode = 0;
    await course.run('push');
    assertModuleWrites(course, [[THIRD, true]]);
    assert.equal(process.exitCode, 0);
  });

  it('comes from Canvas with its key', async (t) => {
    for (const published of [true, false]) {
      const course = await publishCourse(t, {
        recorded: { [MORE]: published },
      });
      course.remove(MORE);
      const { modules, ...rest } = course.state();
      course.setState({ ...rest, modules: { [INTRO]: modules[INTRO] } });
      await course.run('pull');
      assert.equal(course.key('02-more'), published);
      assert.equal(course.module(MORE).published, published);
    }
  });
});

describe('a module made again after its folder was renamed by hand (S-04)', () => {
  const RENAMED = '01-start';
  const inside = (itemPath) => itemPath.replace(INTRO, RENAMED);

  for (const command of ['push', 'sync']) {
    for (const published of [true, false]) {
      it(`stays ${published ? '' : 'un'}published in a ${command}`, async (t) => {
        const course = await publishCourse(t, {
          recorded: { [INTRO]: published, [ITEMS.page]: false },
        });
        const { canvas_module_id: was } = course.module(INTRO);
        course.rename(INTRO, RENAMED);
        await course.run(command);
        assert.notEqual(course.module(RENAMED).canvas_module_id, was);
        assert.equal(course.modulePublished(RENAMED), published);
        assert.equal(course.module(RENAMED).published, published);
        assert.equal(course.published(inside(ITEMS.page)), false);
        assert.equal(course.published(inside(ITEMS.assignment)), true);
      });
    }

    it(`has the state of the old one in a ${command} that finds none recorded`, async (t) => {
      const course = await publishCourse(t);
      course.rename(INTRO, RENAMED);
      await course.run(command);
      assert.equal(course.modulePublished(RENAMED), true);
      const settled = command === 'sync' ? true : undefined;
      assert.equal(course.key(RENAMED), settled);
      assert.equal(course.module(RENAMED).published, settled);
      await course.run('sync');
      assert.equal(course.key(RENAMED), true);
      assert.equal(course.modulePublished(RENAMED), true);
    });
  }

  it('keeps what Canvas did to the old one since', async (t) => {
    const course = await publishCourse(t, { recorded: {} });
    course.publishModule(INTRO, false);
    course.rename(INTRO, RENAMED);
    await course.run('push');
    assert.equal(course.modulePublished(RENAMED), false);
    assert.equal(course.key(RENAMED), true);
    await course.run('sync');
    assert.equal(course.modulePublished(RENAMED), false);
    assert.equal(course.key(RENAMED), false);
  });
});
