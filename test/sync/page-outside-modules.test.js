const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const readline = require('node:readline');

const { filesCourse } = require('../helpers/files-course');

/**
 * A page that somebody took out of its module in Canvas and kept, whose file is
 * gone here, with a new file of the same title beside it. No module holds the
 * page, so the plan cannot see it, and a run made a second page beside it
 * without a word. The run now asks Canvas for the page, once, and holds the
 * question while it is there: the new file takes that page, or gets one of its
 * own.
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
const TITLE = 'Still on Canvas, in no module';
const RENAMES = 'Possible renames awaiting an answer';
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

const KINDS = {
  page: {
    path: 'pages',
    key: ({ page_url: url }) => url,
    object: (course, key) => course.canvas.page(key),
    drop: (course, key) => course.canvas.dropPage(key),
    text: ({ body }) => body,
  },
  assignment: {
    path: 'assignments',
    key: ({ canvas_id: id }) => id,
    object: (course, key) => course.canvas.assignment(key),
    drop: (course, key) => course.canvas.dropAssignment(key),
    text: ({ description }) => description,
  },
  discussion: {
    path: 'discussion_topics',
    key: ({ canvas_id: id }) => id,
    object: (course, key) => course.canvas.discussion(key),
    drop: (course, key) => course.canvas.dropDiscussion(key),
    text: ({ message }) => message,
  },
};

/**
 * Three items, pushed; the second taken out of its module in Canvas and kept
 * there, and its file under another name with a new text.
 */
async function takenOut(t, type = 'page') {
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
  const before = week(course).items[OLD];
  course.canvas.dropItem(before.module_item_id);
  course.remove(OLD);
  course.write(NEW, item(type, 'Two', 'Another text'));
  const kind = KINDS[type];
  const key = kind.key(before);
  return {
    course,
    before,
    kind,
    key,
    /** How often the run asked Canvas for the object itself. */
    looks: () =>
      course.canvas.count('GET', new RegExp(`/${kind.path}/${key}$`)),
  };
}

/**
 * Answer every question a command asks from here on, and list them. One answer
 * at a time: the next takes the place of the one before.
 */
function answer(t, word) {
  const asked = [];
  readline.createInterface.mock?.restore();
  t.mock.method(readline, 'createInterface', () => ({
    question: (text, give) => {
      asked.push(text);
      give(word);
    },
    on() {},
    once() {},
    off() {},
    removeListener() {},
    close() {},
  }));
  return asked;
}

/** Nothing was sent, and both rows and both files are as they were. */
function assertHeld({ course, before }, out) {
  assert.ok(out.includes(TITLE), out);
  assert.ok(!out.includes(RENAMES), out);
  assert.ok(out.includes(OLD) && out.includes(NEW), out);
  assert.deepEqual(writesOf(course), []);
  assert.deepEqual(week(course).items[OLD], before);
  assert.equal(week(course).items[NEW], undefined);
  assert.equal(
    course.read(NEW),
    item(before.canvas_type, 'Two', 'Another text'),
  );
}

describe('a new file with the title of one whose page is in no module', () => {
  for (const type of Object.keys(KINDS)) {
    for (const command of ['sync', 'push']) {
      it(`takes that ${type} when a ${command} is told so`, async (t) => {
        const taken = await takenOut(t, type);
        const { course, before, kind, key } = taken;
        const asked = answer(t, 'use');
        const out = await course.run(command, { interactive: true });
        assert.equal(process.exitCode, 0, out);
        assert.equal(asked.length, 1, out);
        assert.match(asked[0], /\[use\/new\/skip\]/);
        assert.ok(!out.includes(TITLE), out);
        assert.equal(taken.looks(), 1);
        assert.deepEqual(writesOf(course), [
          `PUT /api/v1/courses/4242/${kind.path}/${key}`,
          'POST /api/v1/courses/4242/modules/1000/items',
        ]);

        const { items } = week(course);
        assert.equal(items[OLD], undefined, 'the row went to the new file');
        assert.equal(kind.key(items[NEW]), key);
        assert.notEqual(items[NEW].module_item_id, before.module_item_id);
        assert.ok(items[NEW].module_item_id != null);
        assert.match(kind.text(kind.object(course, key)), /Another text/);
        assert.deepEqual(shown(course), [
          ['One', 'one'],
          ['Two', key],
          ['Three', 'three'],
        ]);
        assert.match(await course.run('status'), /Nothing to do/);
        await course.run('sync', { pruneCanvas: true, pruneLocal: true });
        assert.deepEqual(course.canvas.writes(), []);
        assert.equal(course.read(NEW), item(type, 'Two', 'Another text'));
      });

      it(`gets a ${type} of its own when a ${command} is told so`, async (t) => {
        const taken = await takenOut(t, type);
        const { course, kind, key } = taken;
        const asked = answer(t, 'new');
        const out = await course.run(command, { interactive: true });
        assert.equal(process.exitCode, 0, out);
        assert.equal(asked.length, 1, out);
        assert.ok(!out.includes(TITLE), out);
        assert.equal(taken.looks(), 1);
        assert.deepEqual(writesOf(course), [
          `POST /api/v1/courses/4242/${kind.path}`,
          'POST /api/v1/courses/4242/modules/1000/items',
        ]);

        const { items } = week(course);
        assert.equal(items[OLD], undefined, 'the row of the old one is gone');
        assert.notEqual(kind.key(items[NEW]), key);
        // The one that was taken out of the module is as it was.
        assert.doesNotMatch(
          kind.text(kind.object(course, key)),
          /Another text/,
        );
        assert.match(await course.run('status'), /Nothing to do/);
      });
    }

    it(`is held by a run that cannot ask (${type})`, async (t) => {
      const taken = await takenOut(t, type);
      const { course } = taken;
      for (const command of ['sync', 'push']) {
        const out = await course.run(command);
        assert.equal(process.exitCode, 0, out);
        assertHeld(taken, out);
        assert.equal(taken.looks(), 1, 'one request, and no more');
        assert.match(out, new RegExp(`${command}\` in a terminal`));
      }
    });
  }

  it('is held where the answer is neither', async (t) => {
    const taken = await takenOut(t);
    for (const word of ['skip', '', 'y']) {
      const asked = answer(t, word);
      const out = await taken.course.run('sync', { interactive: true });
      assert.equal(asked.length, 1);
      assertHeld(taken, out);
    }
  });

  it('names both files and the page in the question', async (t) => {
    const taken = await takenOut(t);
    answer(t, 'skip');
    const out = await taken.course.run('push', { interactive: true });
    assert.match(
      out,
      /01-week\/02-two\.md is gone and 01-week\/02-two-again\.md is new/,
    );
    assert.match(
      out,
      /page "Two" of 02-two\.md is still on Canvas, in no module/,
    );
  });

  it('is not asked in a dry run, which says that the run asks', async (t) => {
    const taken = await takenOut(t);
    for (const command of ['sync', 'push']) {
      const asked = answer(t, 'use');
      const out = await taken.course.run(command, {
        interactive: true,
        dryRun: true,
      });
      assert.deepEqual(asked, []);
      assertHeld(taken, out);
      assert.equal(taken.looks(), 1);
      assert.match(out, new RegExp(`${command}\` in a terminal asks`));
    }
  });

  it('is held by a status, in the words of a status', async (t) => {
    const taken = await takenOut(t);
    const asked = answer(t, 'use');
    const out = await taken.course.run('status', { interactive: true });
    assert.deepEqual(asked, []);
    assertHeld(taken, out);
    assert.equal(taken.looks(), 1);
    assert.match(out, /A sync or a push in a terminal asks/);
    assert.doesNotMatch(out, /item created/);
  });

  for (const flags of [{}, { pruneLocal: true }, { force: true }]) {
    it(`is held by a pull, in the words of a pull (${JSON.stringify(flags)})`, async (t) => {
      const taken = await takenOut(t);
      const asked = answer(t, 'use');
      const out = await taken.course.run('pull', {
        interactive: true,
        ...flags,
      });
      assert.deepEqual(
        asked.filter((text) => /use\/new/.test(text)),
        [],
      );
      assertHeld(taken, out);
      assert.equal(taken.looks(), 1);
      assert.match(out, /A pull makes nothing on Canvas and does not ask/);
    });
  }

  it('is asked again by the run after one that held it', async (t) => {
    const taken = await takenOut(t);
    const { course } = taken;
    assertHeld(taken, await course.run('push'));
    assertHeld(taken, await course.run('pull'));
    assertHeld(taken, await course.run('status'));
    answer(t, 'use');
    await course.run('push', { interactive: true });
    assert.equal(week(course).items[NEW].page_url, 'two');
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is held, and not asked, while Canvas does not say', async (t) => {
    const taken = await takenOut(t);
    const { course } = taken;
    course.canvas.failPage('two');
    const asked = answer(t, 'new');
    const out = await course.run('sync', { interactive: true });
    assert.deepEqual(asked, []);
    assertHeld(taken, out);
    assert.match(out, /Canvas did not say whether/);
    course.canvas.failPage(null);
    await course.run('sync', { interactive: true });
    assert.equal(week(course).items[NEW].page_url, 'two-2');
  });

  it('is made without a question once the page is deleted in Canvas', async (t) => {
    const taken = await takenOut(t);
    const { course } = taken;
    course.canvas.dropPage('two');
    for (const [name, flags] of [
      ['status', {}],
      ['push', { dryRun: true }],
    ]) {
      const preview = await course.run(name, flags);
      assert.ok(!preview.includes(TITLE), preview);
      assert.match(preview, /Canvas: 1 item created/);
      assert.equal(taken.looks(), 1);
    }
    const asked = answer(t, 'use');
    const out = await course.run('push', { interactive: true });
    assert.deepEqual(asked, []);
    assert.ok(!out.includes(TITLE), out);
    assert.equal(taken.looks(), 1);
    assert.equal(week(course).items[NEW].page_url, 'two-2');
    await course.run('status');
    assert.equal(taken.looks(), 0, 'nothing is looked for after it');
  });

  it('reads one that Canvas still gives and marks as deleted as gone', async (t) => {
    const taken = await takenOut(t, 'assignment');
    const { course, key } = taken;
    course.canvas.assignment(key).workflow_state = 'deleted';
    const asked = answer(t, 'use');
    const out = await course.run('push', { interactive: true });
    assert.deepEqual(asked, []);
    assert.ok(!out.includes(TITLE), out);
    assert.deepEqual(writesOf(course), [
      'POST /api/v1/courses/4242/assignments',
      'POST /api/v1/courses/4242/modules/1000/items',
    ]);
  });

  it('asks Canvas for nothing while the page is in its module', async (t) => {
    const course = filesCourse(t, {
      '01-week/_category_.json': JSON.stringify({
        label: 'Week',
        customProps: { published: true },
      }),
      '01-week/01-one.md': item('page', 'One'),
      [OLD]: item('page', 'Two'),
    });
    await course.run('push');
    await course.run('status');
    const usual = course.canvas.requests().length;
    course.remove(OLD);
    course.write(NEW, item('page', 'Two', 'Another text'));
    const out = await course.run('status');
    assert.ok(out.includes(RENAMES), out);
    assert.ok(!out.includes(TITLE), out);
    assert.equal(course.canvas.requests().length, usual);
  });

  it('is finished by the next run when the one that was told is cut off', async (t) => {
    // The page was written over and the run died before its module item.
    const taken = await takenOut(t);
    const { course } = taken;
    answer(t, 'use');
    const died = await course.die(
      'push',
      2,
      { interactive: true },
      {
        lost: true,
      },
    );
    assert.equal(died, 'POST /api/v1/courses/4242/modules/1000/items');
    const asked = answer(t, 'new');
    const out = await course.run('push', { interactive: true });
    assert.deepEqual(asked, []);
    assert.ok(!out.includes(TITLE), out);
    assert.deepEqual(writesOf(course), [
      'PUT /api/v1/courses/4242/pages/two',
      'POST /api/v1/courses/4242/modules/1000/items',
    ]);
    assert.equal(week(course).items[NEW].page_url, 'two');
    assert.deepEqual(shown(course), [
      ['One', 'one'],
      ['Two', 'two'],
      ['Three', 'three'],
    ]);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is held as long in a folder that was renamed, and placed there', async (t) => {
    // The folder under another name, with one file as it was and one under
    // another title: what says that it may be the old one is gone after the
    // first run, which followed the rest of the folder.
    const old = '01-start/02-more.md';
    const now = '01-begin/02-more.md';
    const course = filesCourse(t, {
      '01-start/_category_.json': JSON.stringify({
        label: 'Start',
        customProps: { published: true },
      }),
      '01-start/01-intro.md': item('page', 'Intro'),
      [old]: item('page', 'More'),
    });
    await course.run('push');
    const rowOf = (itemPath) =>
      course.state().modules[itemPath.split('/')[0]]?.items[itemPath];
    const before = rowOf(old);
    course.canvas.dropItem(before.module_item_id);
    await new Promise((resolve) => setTimeout(resolve, 0));
    course.move('01-start', '01-begin');
    course.write(now, item('page', 'Quite other', 'Another text'));

    for (const command of ['push', 'status', 'pull', 'push']) {
      const out = await course.run(command);
      assert.ok(out.includes(TITLE), out);
      assert.ok(out.includes(old) && out.includes(now), out);
      assert.equal(course.canvas.count('POST', /\/pages$/), 0);
      assert.equal(course.canvas.count('GET', /\/pages\/more$/), 1);
      assert.equal(course.canvas.page('more').title, 'More');
      assert.equal(rowOf(now), undefined);
    }
    assert.equal(rowOf(old).page_url, 'more');

    const asked = answer(t, 'use');
    const out = await course.run('push', { interactive: true });
    assert.equal(asked.length, 1, out);
    assert.ok(!out.includes(TITLE), out);
    assert.equal(course.canvas.count('POST', /\/pages$/), 0);
    assert.equal(rowOf(old), undefined);
    assert.equal(rowOf(now).page_url, 'more');
    assert.equal(rowOf(now).rename_asked, undefined);
    assert.equal(course.canvas.page('more').title, 'Quite other');
    assert.deepEqual(
      course.canvas
        .items(course.state().modules['01-begin'].canvas_module_id)
        .map(({ title }) => title),
      ['Intro', 'Quite other'],
    );
    // Left is the module of the old folder, empty, as after any such rename.
    const after = await course.run('status');
    assert.ok(!after.includes(TITLE), after);
    assert.doesNotMatch(after, /Left alone|Sync state/);
  });

  it('touches the lock of no file', async (t) => {
    const taken = await takenOut(t);
    const { course } = taken;
    for (const [command, word] of [
      ['status', 'use'],
      ['pull', 'use'],
      ['push', 'skip'],
      ['sync', 'use'],
    ]) {
      answer(t, word);
      await course.run(command, { interactive: true });
      // The one file of the course, the icon of a callout, is only read.
      assert.deepEqual(
        course.canvas
          .requests()
          .filter(({ url }) => /\/files\b/.test(url))
          .map(({ method, url }) => `${method} ${new URL(url).pathname}`)
          .filter((request) => request !== 'GET /api/v1/files/900'),
        [],
      );
    }
    const state = course.state();
    assert.equal(state.pending_unlocks, undefined);
    assert.equal(state.pending_locks, undefined);
  });
});
