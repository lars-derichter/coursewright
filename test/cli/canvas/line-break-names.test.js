const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { setImmediate } = require('node:timers/promises');

const log = require('../../../cli/logger');
const { page } = require('../../helpers/cli-project');
const { filesCourse } = require('../../helpers/files-course');

/**
 * The Canvas half of `test/cli/line-break-names.test.js`: what the four sync
 * commands say of a file and a folder with a line break in their name, in each
 * thing a run can do to them. Every name goes on with `zz` behind it.
 */
const skip = process.platform === 'win32' && 'no such name on Windows';

const A = '01-a\nzz';
const B = '02-b\nzz';
const ONE = `${A}/01-one\nzz.md`;
const TWO = `${A}/02-two\nzz.md`;
const THREE = `${A}/03-three\nzz.md`;
const PDF = `${B}/02-pdf\nzz.md`;
const DOC = `${B}/_files/doc\nzz.pdf`;
const TARGET = '%0Azz';

const typed = (type, more = '') =>
  `---\ntitle: "${type}\\nzz"\ncanvas_type: ${type}\n${more}published: true\n---\n\nHi\n`;

const COURSE = {
  [ONE]: page('One', `![x](_files/pic${TARGET}.png)`),
  [TWO]: page('Two', `[x](01-one${TARGET}.md)`),
  [THREE]: page('Three', 'Hi'),
  [`${A}/_files/pic\nzz.png`]: 'PNG',
  [`${B}/01-sub\nzz/01-in\nzz.md`]: page('In', 'Hi'),
  [PDF]: typed('file', 'file_ref: "_files/doc\\nzz.pdf"\n'),
  [DOC]: 'PDF',
  [`${B}/03-task\nzz.md`]: typed('assignment', 'points_possible: 5\n'),
};

/** A run, with no line of it that starts in the middle of a name. */
async function whole(course, command, options = {}) {
  const output = await course.run(command, options);
  const cut = output.split('\n').filter((line) => /^\s*zz/.test(line));
  assert.deepEqual(cut, [], output);
  return output;
}

/** `replies` typed one at a time: a line that comes before its question is lost. */
function answers(t, replies) {
  const original = Object.getOwnPropertyDescriptor(process, 'stdin');
  const typing = async function* () {
    for (const reply of replies) {
      yield `${reply}\n`;
      await setImmediate();
    }
  };
  Object.defineProperty(process, 'stdin', {
    configurable: true,
    get: () => Readable.from(typing()),
  });
  t.after(() => Object.defineProperty(process, 'stdin', original));
}

async function pushed(t, more = {}) {
  const course = filesCourse(t, { ...COURSE, ...more });
  await whole(course, 'push');
  return course;
}

describe('a line break in a name, in what a sync says', { skip }, () => {
  afterEach(() => {
    log.configure();
    mock.restoreAll();
    process.exitCode = 0;
  });

  it('is an escape in a push of what is wrong with a page', async (t) => {
    log.configure({ verbose: true });
    const course = await pushed(t, {
      [`${A}/05-w\nzz.mdx`]: page('W', 'Hi'),
      [`${A}/06-links\nzz.md`]: page(
        'Links\\u000azz',
        `[w](05-w${TARGET}.mdx) ![g](_files/gone${TARGET}.png) ![r](/r${TARGET}.png)`,
      ),
      [`${A}/07-link\nzz.md`]: typed('external_url'),
      [`${A}/08-tool\nzz.md`]: typed(
        'external_tool',
        'external_url: "https://tool.example.com/x"\n',
      ),
      [`${A}/09-tool\nzz.md`]: typed('external_tool'),
      [`${A}/10-quiz\nzz.md`]: typed('quiz', 'quiz_ref: "q\\nzz.zip"\n'),
      [`${A}/11-file\nzz.md`]: typed('file'),
      [`${A}/12-file\nzz.md`]: typed('file', 'file_ref: "gone\\nzz.pdf"\n'),
      [`${A}/13-out\nzz.md`]: page('Out', `![x](../../../out${TARGET}.png)`),
      [`${A}/14-untitled\nzz.md`]: 'Hi\n',
      [`${A}/15-odd\nzz.md`]: typed('odd'),
      [`${A}/16-js\nzz.md`]: typed('external_url', 'external_url: "x\\nzz"\n'),
      [`${A}/sub\nzz/deep\nzz/01-x.md`]: page('X', 'Hi'),
    });
    await whole(course, 'status');
  });

  it('stays the name itself in the sync state, on Canvas and on disk', async (t) => {
    const course = filesCourse(t, COURSE);
    await whole(course, 'push');
    const sent = course.canvas.writes();
    const { modules, files } = course.state();
    assert.deepEqual(Object.keys(modules).sort(), [A, B]);
    assert.ok(Object.hasOwn(modules[A].items, ONE));
    assert.ok(Object.hasOwn(files, `${A}/_files/pic\nzz.png`));
    assert.ok(course.canvas.fileList().some((file) => file.endsWith(DOC)));
    assert.ok(
      sent.some(({ body }) => body?.module?.name === 'A\nzz'),
      'the name of a module is sent as it is',
    );

    course.canvas.editPage('three', { body: '<p>New</p>' });
    await whole(course, 'pull');
    assert.match(course.read(THREE), /New/);
    assert.deepEqual(course.folders(), [A, B]);

    // The escape is for a line of output and nowhere else.
    const kept = JSON.stringify([course.state(), sent, course.folders()]);
    assert.doesNotMatch(kept, /u000a/);
  });

  it('is an escape when a page cannot be read', async (t) => {
    const course = await pushed(t);
    course.write(TWO, '---\ntitle: "x\n---\n\nHi\n');
    await assert.rejects(course.run('status'), {
      message: /course\/01-a\\u000azz\/02-two\\u000azz\.md:2: /,
    });
  });

  it('is an escape when a page, an item and a module are gone here', async (t) => {
    log.configure({ verbose: true });
    const course = await pushed(t);
    course.remove(ONE);
    course.remove(`${A}/_files/pic\nzz.png`);
    await whole(course, 'status', { pruneCanvas: true });
    await whole(course, 'push', { pruneCanvas: true });
    course.remove(PDF);
    await whole(course, 'push', { pruneCanvas: true });
    course.remove(B);
    await whole(course, 'status');
    await whole(course, 'push', { pruneCanvas: true });
    await whole(course, 'push', { module: ['none\nzz'] });
  });

  it('is an escape when they are gone on Canvas', async (t) => {
    log.configure({ verbose: true });
    const course = await pushed(t);
    const { modules } = course.state();
    const items = modules[A].items;
    course.canvas.dropItem(items[ONE].module_item_id);
    await whole(course, 'pull');
    await whole(course, 'pull', { pruneLocal: true });
    course.canvas.dropModule(modules[B].canvas_module_id);
    course.write(`${B}/_files/loose\nzz.txt`, 'Hi');
    await whole(course, 'sync');
    await whole(course, 'sync', { pruneLocal: true });
  });

  it('is an escape when they changed on Canvas, over work git does not have', async (t) => {
    log.configure({ verbose: true });
    const course = await pushed(t);
    course.canvas.editPage('three', { body: '<p>New</p>' });
    course.canvas.editPage('two', { body: '<p>New</p>', title: 'Twice' });
    const file = course.canvas.addFile({
      folder: 'x',
      name: 'doc\nzz.pdf',
      bytes: 'NEW',
    });
    course.canvas.repointFile(
      course.state().modules[B].items[PDF].canvas_id,
      file.id,
    );
    const dirty = new Set([THREE, DOC]);
    const gitDirty = {
      available: true,
      paths: dirty,
      files: dirty,
      reason: null,
    };
    await whole(course, 'pull', { gitDirty });
    await whole(course, 'pull');
  });

  it('is an escape when they are renamed and put in another order', async (t) => {
    log.configure({ verbose: true });
    const course = await pushed(t);
    const items = () => course.state().modules[A].items;
    course.canvas.moveItem(items()[THREE].module_item_id, 1);
    await whole(course, 'status');
    await whole(course, 'pull');
    course.move(PDF, `${B}/04-pdf\nzz.md`);
    course.move(DOC, `${B}/_files/new\nzz.pdf`);
    course.write(
      `${B}/04-pdf\nzz.md`,
      typed('file', 'file_ref: "_files/new\\nzz.pdf"\n'),
    );
    course.move(A, '03-a\nzz');
    await whole(course, 'status');
    await whole(course, 'push', { reorder: true });
  });

  it('is an escape in every question', async (t) => {
    const course = await pushed(t);
    const { items } = course.state().modules[A];
    const ask = {
      interactive: true,
      yes: false,
      conflict: 'ask',
      order: 'ask',
    };
    // Changed on both sides, renamed, and in another order on both sides.
    course.canvas.editPage('two', { body: '<p>There</p>' });
    course.write(TWO, page('Two', 'Here'));
    course.move(DOC, `${B}/_files/new\nzz.pdf`);
    course.remove(PDF);
    course.write(
      `${B}/04-pdf\nzz.md`,
      typed('file', 'file_ref: "_files/new\\nzz.pdf"\n'),
    );
    course.canvas.moveItem(items[THREE].module_item_id, 1);
    course.move(ONE, `${A}/09-one\nzz.md`);
    answers(t, ['skip', 'skip', 'n', 'n']);
    const output = await whole(course, 'sync', ask);
    for (const asked of [
      /Both sides of 01-a\\u000azz\/02-two\\u000azz\.md changed/,
      /01-a\\u000azz was reordered on both sides/,
      /02-pdf\\u000azz\.md is gone and .*04-pdf\\u000azz\.md is new/,
    ]) {
      assert.match(output, asked);
    }

    course.canvas.editPage('three', { body: '<p><cite>Canvas</cite></p>' });
    answers(t, ['n']);
    assert.match(
      await whole(course, 'pull', ask),
      /03-three\\u000azz\.md: the page on Canvas holds/,
    );
  });

  it('is an escape in what a run finds out of place', async (t) => {
    const course = await pushed(t, {
      [`${A}/_category_.json`]: JSON.stringify({
        customProps: { unpublished_files: ['04-gone\nzz.pdf'] },
      }),
    });
    course.move(TWO, `${A}/__cw_order_02-two\nzz.md`);
    await whole(course, 'status');
    await whole(course, 'push');
    course.move(TWO, `${A}/__cw_order_02-two\nzz.md`);
    course.write(TWO, page('Two', 'Again'));
    await whole(course, 'push');
  });
});
