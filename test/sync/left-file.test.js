const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { quietSections } = require('../../cli/canvas/report');
const { filesCourse } = require('../helpers/files-course');

/**
 * What a run that was cut off while a file item went to another binary leaves,
 * once the module item it had left is gone: the old file, in the Files area with
 * no row that names it (`left_files`), and the marks on the row (`left_item`,
 * `next_file`).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';
const OTHER = '01-start/03-other.md';
const FIRST = '01-start/_files/first.docx';

const page = (...refs) =>
  '---\ntitle: Basics\npublished: true\n---\n\n' +
  `Text ${refs.map((ref) => `[x](_files/${ref}.docx)`).join(' ')}\n`;
const wrapper = (ref, { published = true, title = 'Word' } = {}) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${ref}.docx\n` +
  `published: ${published}\n---\n`;

const tree = (published = true) => ({
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [PAGE]: page(),
  [ITEM]: wrapper('first', { published }),
  [FIRST]: 'first',
  '01-start/_files/second.docx': 'second',
});

const rowOf = (course, item = ITEM) =>
  course.state().modules['01-start'].items[item];
const moduleItems = (course) =>
  course.canvas
    .items(course.state().modules['01-start'].canvas_module_id)
    .filter(({ type }) => type === 'File');
const reads = (course, id) =>
  course.canvas.count('GET', new RegExp(`/files/${id}$`));
const deletes = (course) =>
  course.canvas
    .writes()
    .filter(({ method }) => method === 'DELETE')
    .map(({ url }) =>
      new URL(url).pathname.replace(/^.*\/(files|items)/, '$1'),
    );
/** The line of an orphan, with what the report says of it. */
const listed = (id) =>
  new RegExp(
    `Orphaned on Canvas[^\\n]*\\n {2}- Canvas file ${id}: "first\\.docx", ` +
      'which a file item was on and nothing uses any more; an earlier run was ' +
      'to delete it and could not, at [^\\n]*',
  );

/**
 * A push of the item to its second file that died as it sent the first write
 * that `last` matches: the delete of the old file, or of the old module item.
 */
async function cutOff(t, { published = true, files = {}, last } = {}) {
  for (let at = 1; ; at += 1) {
    const course = filesCourse(t, { ...tree(published), ...files });
    await course.run('push');
    const { canvas_id: first, module_item_id: item } = rowOf(course);
    course.write(ITEM, wrapper('second', { published }));
    const died = await course.die('push', at, {}, { lost: true });
    assert.ok(died, 'the run makes that write');
    if ((last ?? /^DELETE .*\/files\//).test(died)) {
      return { course, first, item };
    }
    mock.restoreAll();
  }
}
const ITEM_DELETE = /^DELETE .*\/items\//;

describe('the file a run was to delete and did not', () => {
  it('is an orphan, and goes with a prune only', async (t) => {
    for (const published of [true, false]) {
      const { course, first } = await cutOff(t, { published });
      assert.deepEqual(Object.keys(course.state().left_files), [`${first}`]);
      for (const [name, options] of [
        ['status', {}],
        ['push', { dryRun: true }],
        ['push', {}],
        ['sync', {}],
      ]) {
        assert.match(await course.run(name, options), listed(first), name);
        assert.deepEqual(course.canvas.writes(), [], name);
        // The one request more, for as long as the file is there.
        assert.equal(reads(course, first), 1, name);
        assert.equal(process.exitCode, 0, name);
      }
      const out = await course.run('push', { pruneCanvas: true });
      assert.match(out, /Prune: 1 file nothing in course\/ points at any more/);
      assert.match(out, /Canvas: 1 file deleted/);
      assert.doesNotMatch(out, /Orphaned on Canvas/);
      assert.deepEqual(deletes(course), [`files/${first}`]);
      assert.equal(course.canvas.file(first), undefined);
      assert.equal(course.state().left_files, undefined);

      assert.match(await course.run('status'), /Nothing to do/);
      assert.equal(reads(course, first), 0);
    }
  });

  it('is one in the run that removes the old module item', async (t) => {
    const { course, first, item } = await cutOff(t, { last: ITEM_DELETE });
    const out = await course.run('push');
    assert.match(out, listed(first));
    assert.deepEqual(deletes(course), [`items/${item}`]);

    const again = await cutOff(t, { last: ITEM_DELETE });
    await again.course.run('push', { pruneCanvas: true });
    assert.deepEqual(deletes(again.course), [
      `items/${again.item}`,
      `files/${again.first}`,
    ]);
  });

  it('is there or in the report, wherever the run was cut off', async (t) => {
    for (const lost of [true, false]) {
      for (let at = 1; ; at += 1) {
        const course = filesCourse(t, tree());
        await course.run('push');
        const { canvas_id: first } = rowOf(course);
        course.write(ITEM, wrapper('second'));
        const died = await course.die('push', at, {}, { lost });
        if (died === null) break;
        const where = `write ${at}, ${died}, lost ${lost}`;
        const out = await course.run('push');
        const there = course.canvas.file(first) !== undefined;
        assert.equal(listed(first).test(out), there, where);
        await course.run('push', { pruneCanvas: true });
        assert.deepEqual(
          course.canvas.fileList().filter((name) => /docx/.test(name)),
          ['01-start/_files/second.docx'],
          where,
        );
        assert.equal(course.state().left_files, undefined, where);
        assert.match(await course.run('status'), /Nothing to do/, where);
        mock.restoreAll();
      }
    }
  });

  it('stays when somebody locked it', async (t) => {
    const { course, first } = await cutOff(t);
    course.canvas.file(first).published = false;
    const out = await course.run('push', { pruneCanvas: true });
    assert.match(out, listed(first));
    assert.match(out, /left alone: somebody locked it in Canvas/);
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('stays when somebody renamed it', async (t) => {
    const { course, first } = await cutOff(t);
    course.canvas.file(first).name = 'mine.docx';
    const out = await course.run('push', { pruneCanvas: true });
    assert.match(out, /left alone: it is called "mine\.docx" on Canvas now/);
    assert.deepEqual(course.canvas.writes(), []);
  });

  for (const [what, change, why] of [
    [
      'renamed',
      (file) => (file.name = 'mine.docx'),
      'it is called "mine.docx" on Canvas now',
    ],
    [
      'locked',
      (file) => (file.published = false),
      'somebody locked it in Canvas',
    ],
  ]) {
    it(`is said once to stay when somebody ${what} it, and then forgotten`, async (t) => {
      for (const command of ['push', 'sync', 'pull']) {
        const { course, first } = await cutOff(t);
        change(course.canvas.file(first));
        // A preview says the same and records nothing.
        const before = course.state();
        for (const [name, options] of [
          ['status', {}],
          [command, { dryRun: true }],
        ]) {
          const out = await course.run(name, options);
          assert.ok(out.includes(`left alone: ${why}`), out);
          assert.deepEqual(course.state(), before);
        }
        const out = await course.run(command);
        assert.match(out, listed(first));
        assert.ok(out.includes(`left alone: ${why}`), out);
        assert.match(out, /No later run lists it: delete it in the Files area/);
        assert.equal(course.state().left_files, undefined, command);
        // No later run has it, so a run under `--quiet` says it as well.
        assert.match(quietSections(out.split('\n')).join('\n'), listed(first));

        // It is that person's file from now on, for a prune as well.
        for (const options of [{}, { pruneCanvas: true }]) {
          const later = await course.run('push', options);
          assert.doesNotMatch(later, /Orphaned on Canvas/);
          assert.equal(reads(course, first), 0);
          assert.deepEqual(course.canvas.writes(), []);
        }
        assert.ok(course.canvas.file(first));
        assert.match(await course.run('status'), /Nothing to do/);
        mock.restoreAll();
      }
    });
  }

  it('stays when it was locked after the plan was made', async (t) => {
    const { course, first } = await cutOff(t);
    course.write(PAGE, page().replace('Text', 'Other text'));
    // The first write of the run is the page, and the prune comes last.
    const live = global.fetch;
    global.fetch = async (url, init = {}) => {
      if (init.method === 'PUT') course.canvas.file(first).published = false;
      return live(url, init);
    };
    const out = await course.run('push', { pruneCanvas: true });
    global.fetch = live;
    assert.match(out, /left there: somebody locked it in Canvas/);
    assert.deepEqual(deletes(course), []);
    // Said, so forgotten.
    assert.equal(course.state().left_files, undefined);
    assert.equal(process.exitCode, 0);
  });

  it('is that of a page that links it by then', async (t) => {
    const { course, first } = await cutOff(t);
    course.write(PAGE, page('first'));
    const dry = await course.run('push', { pruneCanvas: true, dryRun: true });
    assert.doesNotMatch(dry, /Canvas file \d+: "first/);
    const out = await course.run('push', { pruneCanvas: true });
    assert.doesNotMatch(out, /Orphaned on Canvas/);
    assert.deepEqual(deletes(course), []);
    assert.equal(course.state().files[FIRST].canvas_file_id, first);
    assert.equal(course.state().left_files, undefined);
  });

  it('is that of a file item that goes back to it', async (t) => {
    for (const bytes of ['first', 'changed']) {
      const { course } = await cutOff(t);
      course.write(ITEM, wrapper('first'));
      course.write(FIRST, bytes);
      await course.run('push', { pruneCanvas: true });
      const { canvas_id: now } = rowOf(course);
      assert.equal(course.canvas.file(now).bytes.toString(), bytes);
      assert.equal(course.state().left_files, undefined);
      assert.match(await course.run('status'), /Nothing to do/);
    }
  });

  it('stays while an item made in Canvas is on it', async (t) => {
    const { course, first } = await cutOff(t, { last: ITEM_DELETE });
    const { canvas_module_id: moduleId } = course.state().modules['01-start'];
    await fetch(
      `https://canvas.example.com/api/v1/courses/4242/modules/${moduleId}/items`,
      {
        method: 'POST',
        body: JSON.stringify({
          module_item: { type: 'File', content_id: first, title: 'Theirs' },
        }),
      },
    );
    assert.equal(moduleItems(course).length, 3);
    const out = await course.run('push', { pruneCanvas: true });
    assert.doesNotMatch(out, listed(first));
    assert.ok(course.canvas.file(first));
  });

  it('is off the list once somebody deleted it', async (t) => {
    const { course, first } = await cutOff(t);
    course.canvas.dropFile(first);
    const out = await course.run('push');
    assert.doesNotMatch(out, /Orphaned|Applied/);
    assert.equal(course.state().left_files, undefined);
  });

  it('is listed after a run that Canvas refused the delete', async (t) => {
    const course = filesCourse(t, tree());
    await course.run('push');
    const { canvas_id: first } = rowOf(course);
    course.write(ITEM, wrapper('second'));
    course.canvas.failNext('DELETE', new RegExp(`/files/${first}$`));
    const out = await course.run('push');
    assert.match(out, /file-not-deleted/);
    assert.match(out, /The next run lists it under "Orphaned on Canvas"/);
    assert.equal(process.exitCode, 1);
    process.exitCode = 0;
    course.canvas.failNext(null, /./);
    assert.match(await course.run('push'), listed(first));
  });

  it('is not kept by a run that ends well', async (t) => {
    const course = filesCourse(t, tree());
    await course.run('push');
    course.write(ITEM, wrapper('second'));
    await course.run('push');
    assert.equal(course.state().left_files, undefined);
  });
});

describe('a mark on the row of a file item that is of no more use', () => {
  it('goes when the module item it names is gone', async (t) => {
    for (const command of ['push', 'sync', 'pull']) {
      const { course, item } = await cutOff(t, { last: ITEM_DELETE });
      assert.equal(rowOf(course).left_item, item);
      course.canvas.dropItem(item);
      const state = course.state();
      delete state.left_files;
      course.setState(state);
      await course.run('status');
      const usual = course.canvas.requests().length;
      assert.equal(rowOf(course).left_item, item);

      const out = await course.run(command);
      assert.equal(rowOf(course).left_item, undefined, command);
      assert.equal(course.canvas.requests().length, usual, command);
      assert.doesNotMatch(out, /Applied/, command);
    }
  });

  it('stays while Canvas will not list every module', async (t) => {
    const { course, item } = await cutOff(t, {
      last: ITEM_DELETE,
      files: {
        '02-next/_category_.json':
          '{ "label": "Next", "position": 2, "customProps": { "published": true } }\n',
        '02-next/01-more.md': page(),
      },
    });
    course.canvas.dropItem(item);
    const { canvas_module_id: next } = course.state().modules['02-next'];
    course.canvas.failNext('GET', new RegExp(`/modules/${next}/items`));
    await course.run('push');
    assert.equal(rowOf(course).left_item, item);
  });

  it('goes when the row is on the file already, and reserves nothing', async (t) => {
    // As an earlier version left it: the mark stayed on the row.
    const course = filesCourse(t, {
      ...tree(),
      [OTHER]: wrapper('first', { title: 'Other' }),
    });
    await course.run('push');
    const { canvas_id: first } = rowOf(course);
    const state = course.state();
    const { items } = state.modules['01-start'];
    items[ITEM].next_file = first;
    // Somebody made the other item again in Canvas, so its id is another.
    items[OTHER].module_item_id = 9999;
    course.setState(state);
    await course.run('status');
    const usual = course.canvas.requests().length;
    const out = await course.run('push');
    assert.equal(course.canvas.requests().length, usual);
    assert.equal(rowOf(course).next_file, undefined);
    assert.ok(rowOf(course, OTHER));
    assert.deepEqual(course.canvas.writes(), []);
    assert.doesNotMatch(out, /gone|new on Canvas|created/i);
  });

  it('goes when the item goes nowhere any more', async (t) => {
    const { course } = await cutOff(t, { last: /^POST .*\/items$/ });
    assert.ok(rowOf(course).next_file);
    course.write(ITEM, wrapper('first'));
    await course.run('push');
    assert.equal(rowOf(course).next_file, undefined);
  });

  it('stays in a preview', async (t) => {
    const { course } = await cutOff(t, { last: /^POST .*\/items$/ });
    course.write(ITEM, wrapper('first'));
    const state = course.state();
    assert.match(await course.run('status'), /Nothing to do/);
    await course.run('push', { dryRun: true });
    assert.deepEqual(course.state(), state);
  });
});
