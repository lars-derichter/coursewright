const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const readline = require('node:readline');

const { filesCourse } = require('../helpers/files-course');

/**
 * A file that was renamed and edited while its page waited for its place in a
 * module: `push` asks about it as it asks about a page that somebody took out of
 * its module, and a run that cannot ask lists it. A course that is only pushed
 * held both files at every run (decision 71).
 *
 * And what a run leaves of a folder that was renamed: its old module, empty.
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
const FILE = { '01-week/_files/two.docx': 'two' };

const item = (type, title, text = title) =>
  `---\ntitle: ${title}\ncanvas_type: ${type}\npublished: true\n---\n\n${text}.\n`;
const fileItem = (more = '') =>
  `---\ntitle: Two\ncanvas_type: file\nfile_ref: _files/two.docx\n` +
  `published: true\n${more}---\n`;
const before = (type) => (type === 'file' ? fileItem() : item(type, 'Two'));
const after = (type) =>
  type === 'file'
    ? fileItem('description: More\n')
    : item(type, 'Two', 'Another text');

/** A course whose second item is on Canvas, in no module, under another name. */
async function waiting(t, type) {
  const course = filesCourse(t, {
    '01-week/01-one.md': item('page', 'One'),
    [OLD]: before(type),
    ...(type === 'file' ? FILE : {}),
  });
  await course.run('push');
  const state = course.state();
  const row = state.modules['01-week'].items[OLD];
  course.canvas.dropItem(row.module_item_id);
  delete row.module_item_id;
  course.setState(state);
  course.remove(OLD);
  course.write(NEW, after(type));
  return { course, row };
}

/** Answer every question of the runs that follow, and keep what was asked. */
function answering(word) {
  const asked = [];
  readline.createInterface.mock?.restore();
  mock.method(readline, 'createInterface', () => ({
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

const rows = (course) => course.state().modules['01-week'].items;
const wrote = (course) =>
  course.canvas
    .writes()
    .map(({ method, url }) => `${method} ${new URL(url).pathname}`);

describe('a file renamed and edited while its item waits', () => {
  for (const command of ['push', 'sync']) {
    for (const type of ['page', 'assignment', 'discussion', 'file']) {
      it(`takes the ${type} that is there in a ${command}`, async (t) => {
        const { course, row } = await waiting(t, type);
        const asked = answering('use');
        const output = await course.run(command, { interactive: true });

        const made = type === 'file' ? 'file item' : type;
        assert.deepEqual(asked.length, 1, output);
        assert.match(
          asked[0],
          new RegExp(`Use it for the new file, or make a new ${made}\\?`),
        );
        assert.match(
          output,
          new RegExp(
            `The ${type} "Two" of 02-two\\.md is on Canvas and waits for its ` +
              'place in a module\\.',
          ),
        );
        assert.equal(process.exitCode, 0);
        assert.equal(rows(course)[OLD], undefined);
        assert.ok(rows(course)[NEW].module_item_id);
        assert.equal(rows(course)[NEW].canvas_id, row.canvas_id);
        assert.equal(rows(course)[NEW].page_url, row.page_url);

        assert.match(await course.run('status'), /Nothing to do/);
      });
    }

    it(`gets a page of its own in a ${command}`, async (t) => {
      const { course, row } = await waiting(t, 'page');
      answering('new');
      await course.run(command, { interactive: true });

      assert.equal(rows(course)[OLD], undefined);
      assert.notEqual(rows(course)[NEW].page_url, row.page_url);
      assert.ok(rows(course)[NEW].module_item_id);
      assert.match(await course.run('status'), /Nothing to do/);
    });

    it(`is asked about again by a ${command} after \`skip\``, async (t) => {
      const { course } = await waiting(t, 'page');
      const asked = answering('skip');
      await course.run(command, { interactive: true });
      assert.deepEqual(wrote(course), []);
      await course.run(command, { interactive: true });
      assert.deepEqual(wrote(course), []);
      assert.equal(asked.length, 2);
    });
  }

  it('is listed by a run that cannot ask, with no request for it', async (t) => {
    const { course } = await waiting(t, 'page');
    for (const [command, options, next] of [
      ['push', {}, 'Run `npx coursewright push` in a terminal to choose.'],
      ['sync', {}, 'Run `npx coursewright sync` in a terminal to choose.'],
      ['pull', {}, 'A pull makes nothing on Canvas and does not ask'],
      ['status', {}, 'A sync or a push in a terminal asks which.'],
      ['push', { dryRun: true }, '`npx coursewright push` in a terminal asks'],
    ]) {
      const output = await course.run(command, options);
      assert.match(output, /^Still on Canvas, in no module$/m, command);
      assert.ok(output.includes(next), output);
      assert.doesNotMatch(output, /Possible renames/, command);
      assert.equal(process.exitCode, 0, command);
      assert.deepEqual(wrote(course), [], command);
      assert.deepEqual(
        course.canvas
          .requests()
          .filter(({ url }) => new URL(url).pathname.includes('/pages/')),
        [],
        command,
      );
    }
  });

  it('is made again where somebody deleted the page since', async (t) => {
    const { course } = await waiting(t, 'page');
    course.canvas.dropPage('two');
    answering('use');
    await course.run('push', { interactive: true });
    assert.equal(process.exitCode, 0);
    assert.ok(rows(course)[NEW].module_item_id);
    assert.match(await course.run('status'), /Nothing to do/);
  });
});

describe('the old module of a folder that was renamed', () => {
  const category =
    '{ "label": "Week", "position": 1, "customProps": { "published": true } }\n';
  const renamed = async (t) => {
    const course = filesCourse(t, {
      '01-start/_category_.json': category,
      '01-start/01-intro.md': item('page', 'Intro'),
      '01-start/03-more.md': item('page', 'More'),
    });
    await course.run('push');
    course.move('01-start', '01-begin');
    course.write('01-begin/03-more.md', item('page', 'Other', 'Different'));
    return course;
  };

  it('is said to be empty, with where its items went', async (t) => {
    const course = await renamed(t);
    const ahead = await course.run('sync', { dryRun: true });
    assert.match(
      ahead,
      /01-start: module "Week" \(2 items; 1 would go to 01-begin\)/,
    );

    answering('y');
    const output = await course.run('sync', { interactive: true });
    assert.match(
      output,
      /01-start: module "Week" \(empty now: its 2 items went to 01-begin\)/,
    );
    assert.match(output, /`--prune-canvas` is what deletes these/);

    const later = await course.run('status');
    assert.match(later, /01-start: module "Week" \(empty\)/);
    assert.match(later, /`npx coursewright sync --prune-canvas` is what/);
  });

  it('says how many are left in it', async (t) => {
    const course = await renamed(t);
    const output = await course.run('push');
    assert.match(
      output,
      /01-start: module "Week" \(1 item; 1 went to 01-begin\)/,
    );
  });

  it('is said in a preview to be empty after the run', async (t) => {
    const course = await renamed(t);
    course.write('01-begin/03-more.md', item('page', 'More'));
    assert.match(
      await course.run('status'),
      /01-start: module "Week" \(would be empty: its 2 items would go to 01-begin\)/,
    );
  });
});
