const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * Two file items here can name one binary. That is one file on Canvas, with one
 * lock, so it is open or closed for both. Where they differ, unpublished wins,
 * and the run that finds it settles both sides.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DOCX = '01-start/_files/course.docx';
const FIRST = '01-start/01-word.md';
const SECOND = '01-start/02-again.md';
const THIRD = '01-start/03-third.md';
const ELSEWHERE = '02-next/01-again.md';

const wrapper = (title, published, ref = '_files/course.docx') =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\n` +
  `published: ${published}\n---\n`;
const category = (label, position, props = {}) =>
  `${JSON.stringify({ label, position, customProps: { published: true, ...props } })}\n`;
const tree = (first, second) => ({
  '01-start/_category_.json': category('Start', 1),
  [FIRST]: wrapper('Word', first),
  [SECOND]: wrapper('Again', second),
  [DOCX]: 'v1',
});
const across = (first, second) => ({
  '01-start/_category_.json': category('Start', 1),
  [FIRST]: wrapper('Word', first),
  [DOCX]: 'v1',
  '02-next/_category_.json': category('Next', 2),
  [ELSEWHERE]: wrapper('Again', second, '../01-start/_files/course.docx'),
});

const rowOf = (course, item) =>
  course.state().modules[item.split('/')[0]].items[item];
const isOpen = (course) =>
  course.canvas.file(rowOf(course, FIRST).canvas_id).published !== false;
const says = (course, item) => /^published: true$/m.test(course.read(item));
/** The writes of the last run that said something about the lock. */
const lockWrites = (course) =>
  course.canvas
    .writes()
    .filter(
      ({ body }) =>
        body?.locked !== undefined ||
        body?.module_item?.published !== undefined,
    )
    .map(({ body }) => body.locked ?? !body.module_item.published);

const SECTION = 'Closed with another file item on the same file';

async function closedForBoth(course, second = SECOND) {
  assert.ok(!isOpen(course), 'students cannot open the file');
  assert.equal(says(course, FIRST), false);
  assert.equal(says(course, second), false);
  assert.equal(rowOf(course, FIRST).published, false);
  assert.equal(rowOf(course, second).published, false);
  assert.equal(process.exitCode, 0);
  const status = await course.run('status');
  assert.match(status, /Nothing to do/);
  assert.doesNotMatch(status, new RegExp(SECTION));
  await course.run('sync');
  assert.deepEqual(course.canvas.writes(), []);
}

describe('two file items on one file, one of them unpublished', () => {
  for (const [first, second] of [
    [true, false],
    [false, true],
  ]) {
    const order = first ? 'after the published one' : 'before it';
    it(`are both closed by the sync that makes them, the unpublished one ${order}`, async (t) => {
      const course = filesCourse(t, tree(first, second));
      const out = await course.run('sync');
      assert.ok(out.includes(SECTION));
      const [open, closed] = first ? [FIRST, SECOND] : [SECOND, FIRST];
      assert.ok(out.includes(`- ${open}: ${closed} says`), out);
      assert.deepEqual(lockWrites(course), [true], 'never opened again');
      await closedForBoth(course);
    });

    it(`stay closed through a push, the unpublished one ${order}`, async (t) => {
      const course = filesCourse(t, tree(first, second));
      const out = await course.run('push');
      assert.ok(out.includes(SECTION));
      assert.ok(!isOpen(course));
      assert.deepEqual(lockWrites(course), [true]);
      for (let run = 0; run < 2; run += 1) {
        assert.ok((await course.run('push')).includes(SECTION));
        assert.deepEqual(course.canvas.writes(), []);
        assert.ok(!isOpen(course));
      }
      // The push wrote no file here, and the sync settles them.
      assert.equal(says(course, FIRST), first);
      assert.equal(says(course, SECOND), second);
      await course.run('sync');
      assert.deepEqual(lockWrites(course), []);
      await closedForBoth(course);
    });
  }

  it('are closed with one request when one of two open ones is unpublished', async (t) => {
    const course = filesCourse(t, tree(true, true));
    await course.run('push');
    assert.ok(isOpen(course));
    course.write(SECOND, wrapper('Again', false));
    await course.run('sync');
    assert.deepEqual(lockWrites(course), [true]);
    await closedForBoth(course);
  });

  it('stay closed when only one of two closed ones is published', async (t) => {
    for (const command of ['sync', 'push']) {
      const course = filesCourse(t, tree(false, false));
      await course.run('push');
      course.write(SECOND, wrapper('Again', true));
      const out = await course.run(command);
      assert.deepEqual(course.canvas.writes(), []);
      assert.ok(!isOpen(course));
      assert.match(out, /publish every file item on it/);
      if (command === 'sync') await closedForBoth(course);
    }
  });

  it('are opened when both are published', async (t) => {
    const course = filesCourse(t, tree(false, false));
    await course.run('push');
    course.write(FIRST, wrapper('Word', true));
    course.write(SECOND, wrapper('Again', true));
    const out = await course.run('sync');
    assert.ok(isOpen(course));
    assert.ok(!out.includes(SECTION));
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('are each asked for when Canvas refused the first', async (t) => {
    const course = filesCourse(t, tree(false, false));
    await course.run('push');
    course.write(FIRST, wrapper('Word', true));
    course.write(SECOND, wrapper('Again', true));
    course.canvas.failNext('PUT', /\/items\/\d+$/);
    await course.run('push');
    assert.equal(process.exitCode, 1);
    assert.deepEqual(lockWrites(course), [false, false]);
    assert.ok(isOpen(course));
    assert.equal(rowOf(course, FIRST).published, false);
    assert.equal(rowOf(course, SECOND).published, true);
  });

  it('follow Canvas together when somebody opened or closed the file there', async (t) => {
    for (const published of [true, false]) {
      const course = filesCourse(t, tree(!published, !published));
      await course.run('push');
      course.canvas.file(rowOf(course, FIRST).canvas_id).published = published;
      const out = await course.run('sync');
      assert.equal(isOpen(course), published);
      assert.equal(says(course, FIRST), published);
      assert.equal(says(course, SECOND), published);
      assert.ok(!out.includes(SECTION));
    }
  });

  it('are closed with new contents as well', async (t) => {
    const course = filesCourse(t, tree(true, true));
    await course.run('push');
    course.write(DOCX, 'v2');
    course.write(SECOND, wrapper('Again', false));
    await course.run('sync');
    assert.deepEqual(lockWrites(course), [true]);
    await closedForBoth(course);
  });

  it('are closed in two modules, and by a full run only', async (t) => {
    const course = filesCourse(t, across(false, true));
    await course.run('sync');
    await closedForBoth(course, ELSEWHERE);

    course.write(
      ELSEWHERE,
      wrapper('Again', true, '../01-start/_files/course.docx'),
    );
    await course.run('sync', { module: '02-next' });
    assert.deepEqual(course.canvas.writes(), []);
    assert.ok(says(course, ELSEWHERE), 'the file item left out is on it too');
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    await closedForBoth(course, ELSEWHERE);
  });

  it('are closed when one of them is the file itself, without a wrapper', async (t) => {
    const bare = '01-start/02-course.docx';
    const course = filesCourse(t, {
      '01-start/_category_.json': category('Start', 1, {
        unpublished_files: ['02-course.docx'],
      }),
      [FIRST]: wrapper('Word', true, '02-course.docx'),
      [bare]: 'v1',
    });
    await course.run('sync');
    assert.ok(!isOpen(course));
    assert.equal(says(course, FIRST), false);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('are named by a status, which changes neither', async (t) => {
    const course = filesCourse(t, tree(false, false));
    await course.run('push');
    course.write(SECOND, wrapper('Again', true));
    const out = await course.run('status');
    assert.ok(out.includes(SECTION));
    assert.deepEqual(course.canvas.writes(), []);
    assert.equal(says(course, SECOND), true);
  });

  for (const three of [false, true]) {
    const what = three ? 'with a third' : 'in a pair';
    it(`are both closed here by the pull after a push, ${what}`, async (t) => {
      // A push records both as unpublished, and says so. The pull read what the
      // published one says as something a push still has to send.
      const course = filesCourse(t, {
        ...tree(true, false),
        ...(three ? { [THIRD]: wrapper('Third', true) } : {}),
      });
      await course.run('push');
      const others = three ? [FIRST, THIRD] : [FIRST];
      for (const [command, flags] of [
        ['status', {}],
        ['pull', { dryRun: true }],
        ['pull', {}],
      ]) {
        const out = await course.run(command, flags);
        assert.doesNotMatch(out, /Canvas: \d items? published/);
        assert.match(
          out,
          new RegExp(`ocally: ${others.length} items? marked unpublished`),
        );
        for (const item of others) {
          assert.ok(out.includes(`- ${item}: ${SECOND} says`), out);
        }
        assert.deepEqual(course.canvas.writes(), []);
      }
      if (three) assert.equal(says(course, THIRD), false);
      assert.match(await course.run('pull'), /already holds everything/);
      await closedForBoth(course);
    });
  }

  it('are left to a push by a pull when both are published here', async (t) => {
    const course = filesCourse(t, tree(false, false));
    await course.run('push');
    course.write(FIRST, wrapper('Word', true));
    course.write(SECOND, wrapper('Again', true));
    const out = await course.run('pull');
    assert.match(
      out,
      /Canvas: 2 items unpublished on Canvas and published here/,
    );
    assert.ok(!out.includes(SECTION), out);
    assert.equal(says(course, FIRST), true);
    assert.equal(says(course, SECOND), true);
    await course.run('push');
    assert.ok(isOpen(course));
  });

  it('are left as they are by a pull when the unpublished one leaves', async (t) => {
    const course = filesCourse(t, {
      ...tree(true, false),
      '01-start/_files/other.docx': 'other',
    });
    await course.run('push');
    course.write(SECOND, wrapper('Again', false, '_files/other.docx'));
    const out = await course.run('pull');
    assert.ok(!out.includes(SECTION), out);
    assert.equal(says(course, FIRST), true);
    await course.run('push');
    assert.ok(isOpen(course), 'and the push opens it, as the pull said');
  });

  it('take the state of Canvas in a pull', async (t) => {
    const course = filesCourse(t, tree(true, true));
    await course.run('push');
    course.write(SECOND, wrapper('Again', false));
    const out = await course.run('pull');
    assert.deepEqual(course.canvas.writes(), []);
    assert.ok(isOpen(course));
    assert.equal(says(course, FIRST), true);
    assert.ok(!out.includes(SECTION));
  });
});

describe('a file item that leaves the file of another one', () => {
  const OTHER = '01-start/_files/other.docx';
  const LAST = '01-start/_files/last.docx';
  /** Two file items on one file that somebody closed, and two more files. */
  const closed = async (t) => {
    const course = filesCourse(t, {
      ...tree(false, false),
      [OTHER]: 'other',
      [LAST]: 'last',
    });
    await course.run('push');
    return course;
  };

  it('is not closed with an item that leaves that file as well', async (t) => {
    const course = await closed(t);
    course.write(FIRST, wrapper('Word', true, '_files/other.docx'));
    course.write(SECOND, wrapper('Again', false, '_files/last.docx'));
    const out = await course.run('sync');

    assert.ok(!out.includes(SECTION), out);
    assert.ok(isOpen(course), 'its own file says published');
    assert.equal(says(course, FIRST), true);
    assert.equal(says(course, SECOND), false);
  });

  it('is not closed with the item that stays there', async (t) => {
    const course = await closed(t);
    course.write(FIRST, wrapper('Word', true, '_files/other.docx'));
    const out = await course.run('sync');

    assert.ok(!out.includes(SECTION), out);
    assert.ok(isOpen(course));
    assert.equal(says(course, FIRST), true);
  });

  it('is closed with the one whose file it goes to', async (t) => {
    const course = filesCourse(t, {
      ...tree(true, false),
      [SECOND]: wrapper('Again', false, '_files/other.docx'),
      [OTHER]: 'other',
    });
    await course.run('push');
    course.write(FIRST, wrapper('Word', true, '_files/other.docx'));
    const out = await course.run('sync');
    assert.ok(out.includes(SECTION));
    assert.equal(says(course, FIRST), false);
  });

  for (const renamed of [false, true]) {
    const old = renamed ? 'opened and renamed' : 'opened';
    it(`is named when it closes the file of a published one, its own ${old} in Canvas`, async (t) => {
      // The push closes the new file for what the item says here. The other item
      // says that file is open, and nothing named it.
      const course = filesCourse(t, {
        ...tree(false, true),
        [SECOND]: wrapper('Again', true, '_files/other.docx'),
        [OTHER]: 'other',
      });
      await course.run('push');
      const { canvas_id: first } = rowOf(course, FIRST);
      const { canvas_id: second } = rowOf(course, SECOND);
      const file = course.canvas.file(first);
      file.published = true;
      if (renamed) file.name = 'renamed.docx';
      course.write(FIRST, wrapper('Word', false, '_files/other.docx'));
      const dry = await course.run('push', { dryRun: true });
      const out = await course.run('push');
      assert.equal(process.exitCode, 0, out);
      assert.equal(course.canvas.file(second).published, false);
      for (const said of [dry, out]) {
        assert.ok(said.includes(SECTION), said);
        const line =
          `  - ${SECOND}: ${FIRST} says \`published: false\`, and both are ` +
          'for 01-start/_files/other.docx';
        assert.ok(said.includes(line), said);
      }
      // As before: a push writes nothing here, and a sync settles the two.
      assert.equal(says(course, SECOND), true);
      await course.run('sync');
      assert.deepEqual(lockWrites(course), []);
      assert.equal(says(course, SECOND), false);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('closes that file also when the other item is published in the same push', async (t) => {
    // Unpublished wins, whichever of the two comes first in the module. The file
    // is closed already and has its bytes, so no request goes to it.
    const course = filesCourse(t, {
      ...tree(false, false),
      [SECOND]: wrapper('Again', false, '_files/other.docx'),
      [OTHER]: 'other',
    });
    await course.run('push');
    course.canvas.file(rowOf(course, FIRST).canvas_id).published = true;
    course.write(FIRST, wrapper('Word', false, '_files/other.docx'));
    course.write(SECOND, wrapper('Again', true, '_files/other.docx'));
    const out = await course.run('push');
    assert.ok(out.includes(SECTION), out);
    assert.equal(
      course.canvas.file(rowOf(course, SECOND).canvas_id).published,
      false,
    );
    assert.deepEqual(lockWrites(course), []);
  });

  it('is closed with one that Canvas unpublished, which is said of Canvas', async (t) => {
    // Somebody locked the file of a published file item, and another one comes
    // to it. A push takes the state Canvas has for the file, and writes no file
    // here: both items still say published.
    const course = filesCourse(t, {
      ...tree(true, true),
      [SECOND]: wrapper('Again', true, '_files/other.docx'),
      [OTHER]: 'other',
    });
    await course.run('push');
    const { canvas_id: id } = rowOf(course, FIRST);
    course.canvas.file(id).published = false;
    course.write(SECOND, wrapper('Again', true));
    const out = await course.run('push');

    assert.ok(out.includes(SECTION), out);
    assert.match(
      out,
      /02-again\.md: 01-start\/01-word\.md is unpublished on Canvas/,
    );
    assert.doesNotMatch(out, /01-word\.md says `published: false`/);
    assert.equal(rowOf(course, SECOND).canvas_id, id);
    assert.equal(course.canvas.file(id).published, false);
    assert.equal(says(course, SECOND), true);
  });

  it('closes nothing here in a pull, which leaves it where it is', async (t) => {
    // Canvas still has the two on files of their own, and a pull takes that.
    const course = filesCourse(t, {
      ...tree(true, false),
      [SECOND]: wrapper('Again', false, '_files/other.docx'),
      [OTHER]: 'other',
    });
    await course.run('push');
    course.write(SECOND, wrapper('Again', false));
    const out = await course.run('pull');
    assert.ok(!out.includes(SECTION), out);
    assert.equal(says(course, FIRST), true);
    assert.equal(rowOf(course, FIRST).published, true);
  });
});

describe('a file item that goes to a file already on Canvas', () => {
  const HERE = '01-start/03-basics.md';
  const page = `---\ntitle: Basics\npublished: true\n---\n\n[It](_files/course.docx).\n`;
  const OWN = '02-next/_files/own.docx';
  const start = {
    ...across(true, true),
    [ELSEWHERE]: wrapper('Again', true, '_files/own.docx'),
    [OWN]: 'own',
  };
  const moved = (published) =>
    wrapper('Again', published, '../01-start/_files/course.docx');
  /** The names of the files on Canvas, the icon aside. */
  const names = (course) =>
    course.canvas.fileList().filter((name) => !name.startsWith('icons/'));

  for (const [what, extra] of [
    ['a page embeds', { [HERE]: page }],
    ['only another file item is on', {}],
  ]) {
    it(`gets the file that ${what}, and no copy`, async (t) => {
      const course = filesCourse(t, { ...start, ...extra });
      await course.run('push');
      const id = rowOf(course, FIRST).canvas_id;
      course.write(ELSEWHERE, moved(true));
      await course.run('push');

      assert.equal(rowOf(course, ELSEWHERE).canvas_id, id);
      assert.deepEqual(names(course), ['01-start/_files/course.docx']);
      assert.ok(isOpen(course));
      await course.run('sync');
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  it('closes it for both when it is unpublished', async (t) => {
    const course = filesCourse(t, { ...start, [HERE]: page });
    await course.run('push');
    course.write(ELSEWHERE, moved(false));
    const out = await course.run('sync');

    assert.ok(out.includes(SECTION));
    await closedForBoth(course, ELSEWHERE);
  });

  it('gets the one of that path when the old one has the same name', async (t) => {
    const same = '02-next/_files/course.docx';
    const course = filesCourse(t, {
      ...start,
      [ELSEWHERE]: wrapper('Again', true),
      [same]: 'own',
    });
    await course.run('push');
    course.remove(same);
    course.write(ELSEWHERE, moved(false));
    await course.run('sync');

    assert.equal(
      rowOf(course, ELSEWHERE).canvas_id,
      rowOf(course, FIRST).canvas_id,
    );
    await closedForBoth(course, ELSEWHERE);
  });

  it('leaves the old one, locked by hand, as it is when a page shows it', async (t) => {
    const course = filesCourse(t, {
      ...start,
      '02-next/02-more.md': `---\ntitle: More\npublished: true\n---\n\n[It](_files/own.docx).\n`,
    });
    await course.run('push');
    const own = course.state().files[OWN].canvas_file_id;
    course.canvas.file(own).published = false;
    course.write(ELSEWHERE, moved(true));
    const out = await course.run('push');

    assert.equal(course.canvas.file(own).published, false);
    assert.match(
      out,
      /Locked on Canvas[^\n]*\n {2}- 02-next\/_files\/own\.docx/,
    );
  });
});

describe('two file items on one file that are published together', () => {
  // Canvas publishes the second with the first (`p7b-g1-2-hand-api`), so the
  // request for it changed nothing (`p7b-g1-4-push`, requests 11 and 12).
  for (const [where, second, make] of [
    ['in one module', SECOND, tree],
    ['in two modules', ELSEWHERE, across],
  ]) {
    for (const command of ['push', 'sync']) {
      it(`take one request, ${where}, in a ${command}`, async (t) => {
        const course = filesCourse(t, make(false, false));
        await course.run('push');
        assert.ok(!isOpen(course));
        const next = make(true, true);
        course.write(FIRST, next[FIRST]);
        course.write(second, next[second]);
        const out = await course.run(command);
        const { module_item_id: itemId } = rowOf(course, FIRST);
        assert.deepEqual(
          course.canvas
            .writes()
            .map(({ method, url }) => `${method} ${new URL(url).pathname}`),
          [`PUT /api/v1/courses/4242/modules/1000/items/${itemId}`],
        );
        assert.match(out, /2 items published/);
        assert.ok(isOpen(course));
        for (const item of [FIRST, second]) {
          assert.equal(rowOf(course, item).published, true);
          const { canvas_module_id: moduleId } =
            course.state().modules[item.split('/')[0]];
          const live = course.canvas
            .items(moduleId)
            .find(({ id }) => id === rowOf(course, item).module_item_id);
          assert.equal(live.published, true);
        }
        assert.match(await course.run('status'), /Nothing to do/);
      });
    }
  }

  it('take the one that is left after a run that ended in between', async (t) => {
    const course = filesCourse(t, tree(false, false));
    await course.run('push');
    course.write(FIRST, wrapper('Word', true));
    course.write(SECOND, wrapper('Again', true));
    assert.match(await course.die('push', 1), /^PUT .*\/items\/\d+$/);
    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
    assert.ok(isOpen(course));
    assert.equal(rowOf(course, FIRST).published, true);
    assert.equal(rowOf(course, SECOND).published, true);
    assert.match(await course.run('status'), /Nothing to do/);
  });
});

describe('three file items on one file, one of them outside the run', () => {
  const three = (first, second, third) => ({
    ...tree(first, second),
    '02-next/_category_.json': category('Next', 2),
    [ELSEWHERE]: wrapper('Next', third, '../01-start/_files/course.docx'),
  });
  const write = (course, first, second, third) => {
    for (const [path, content] of Object.entries(three(first, second, third))) {
      if (path.endsWith('.md')) course.write(path, content);
    }
  };
  const LEFT_OUT =
    'Publish state left as it is, for a file item outside the run';
  const says3 = (course) =>
    [FIRST, SECOND, ELSEWHERE].map((item) => says(course, item));

  for (const command of ['sync', 'push']) {
    it(`are left alone by a ${command} for one module, and opened by the next full one`, async (t) => {
      const course = filesCourse(t, three(false, false, false));
      await course.run('sync');
      write(course, true, true, true);
      for (const options of [{ dryRun: true }, {}]) {
        const out = await course.run(command, {
          module: '01-start',
          ...options,
        });
        assert.deepEqual(course.canvas.writes(), []);
        assert.deepEqual(says3(course), [true, true, true]);
        assert.ok(out.includes(LEFT_OUT), out);
        assert.ok(!out.includes(SECTION));
        const about = out.split('\n').filter((line) => line.includes(DOCX));
        assert.equal(about.length, 1, 'one line for the file');
        assert.ok(about[0].includes(ELSEWHERE));
      }
      assert.ok(!isOpen(course));

      const out = await course.run(command);
      assert.deepEqual(lockWrites(course), [false]);
      assert.ok(isOpen(course));
      assert.deepEqual(says3(course), [true, true, true]);
      assert.ok(!out.includes(LEFT_OUT));
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('are left alone where one is new', async (t) => {
    const course = filesCourse(t, across(false, false));
    await course.run('sync');
    write(course, true, true, true);
    await course.run('sync', { module: '01-start' });
    assert.ok(!isOpen(course));
    assert.ok(!lockWrites(course).includes(false), 'not open for a moment');
    assert.deepEqual(says3(course), [true, true, true]);
    assert.equal(rowOf(course, SECOND).published, false);
    await course.run('sync');
    assert.ok(isOpen(course));
    assert.deepEqual(says3(course), [true, true, true]);
  });

  it('are closed on Canvas when one in the run is unpublished', async (t) => {
    const course = filesCourse(t, three(true, true, true));
    await course.run('sync');
    write(course, false, true, true);
    const out = await course.run('sync', { module: '01-start' });
    assert.deepEqual(lockWrites(course), [true]);
    assert.ok(!isOpen(course));
    assert.deepEqual(says3(course), [false, true, true]);
    assert.ok(out.includes(LEFT_OUT), out);
    // The next one takes the closed file for a state of Canvas, as the docs say.
    await course.run('sync', { module: '01-start' });
    assert.deepEqual(course.canvas.writes(), []);
    assert.deepEqual(says3(course), [false, false, true]);
    await course.run('sync');
    assert.ok(!isOpen(course));
    assert.deepEqual(says3(course), [false, false, false]);
  });

  for (const command of ['sync', 'push']) {
    it(`stay closed in a ${command} for one module while one outside it is still to be made`, async (t) => {
      const course = filesCourse(t, tree(false, false));
      await course.run('sync');
      // A third one in a module that no run has made yet, which is to be
      // unpublished: the full run closes the file for the other two with it.
      course.write('02-next/_category_.json', category('Next', 2));
      write(course, true, true, false);
      for (const options of [{ dryRun: true }, {}]) {
        const out = await course.run(command, {
          module: '01-start',
          ...options,
        });
        assert.deepEqual(course.canvas.writes(), []);
        assert.ok(!isOpen(course), 'not opened for the run that leaves it out');
        assert.ok(out.includes(LEFT_OUT), out);
        assert.ok(out.includes(ELSEWHERE), out);
        assert.deepEqual(says3(course), [true, true, false]);
      }
      await course.run('sync');
      assert.ok(!lockWrites(course).includes(false), 'never opened');
      assert.ok(!isOpen(course));
      assert.deepEqual(says3(course), [false, false, false]);
    });
  }

  for (const command of ['sync', 'push']) {
    it(`stay open in a ${command} for one module while one outside it is still to be made`, async (t) => {
      const course = filesCourse(t, tree(true, true));
      await course.run('sync');
      assert.ok(isOpen(course));
      // Students can open the file. The item that closes it is in a module that
      // this run leaves out, so it closes nothing yet, with new contents either.
      course.write('02-next/_category_.json', category('Next', 2));
      write(course, true, true, false);
      for (const contents of [null, 'other contents']) {
        if (contents) course.write(DOCX, contents);
        const out = await course.run(command, { module: '01-start' });
        assert.ok(isOpen(course), 'not closed by the run that leaves it out');
        assert.ok(!lockWrites(course).includes(true), 'never locked');
        assert.ok(!out.includes(LEFT_OUT), out);
        assert.deepEqual(says3(course), [true, true, false]);
      }
      await course.run('sync');
      assert.ok(!isOpen(course));
      assert.deepEqual(says3(course), [false, false, false]);
    });
  }

  it('are opened by a run for one module while one outside it is to be made published', async (t) => {
    const course = filesCourse(t, tree(false, false));
    await course.run('sync');
    course.write('02-next/_category_.json', category('Next', 2));
    write(course, true, true, true);
    const out = await course.run('sync', { module: '01-start' });
    assert.ok(isOpen(course));
    assert.ok(!out.includes(LEFT_OUT), out);
    await course.run('sync');
    assert.ok(isOpen(course));
    assert.deepEqual(says3(course), [true, true, true]);
  });
});
