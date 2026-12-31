const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * An `.mdx` file is a page of the website and nothing else (C-30 of the engine
 * review). Up to 2.0.0-beta.1 a push uploaded it as a download, so a course can
 * have a row for one, and Canvas a file.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title, body = 'x') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;
const TREE = {
  '01-a/01-one.md': page('One', '[tabs](02-tabs.mdx#b) and [two](03-two.md)'),
  '01-a/02-tabs.mdx': page('Tabs', '![d](_files/d.png)'),
  '01-a/03-two.md': page('Two'),
  '01-a/_files/d.png': 'png',
};

/**
 * The course as 2.0.0-beta.1 left it. Its scanner took the `.mdx` for a file
 * item, which a `.txt` still is, so one is pushed and then renamed on both
 * sides and in the state.
 */
async function pushedBefore(t) {
  const { '01-a/02-tabs.mdx': mdx, ...rest } = TREE;
  const course = filesCourse(t, {
    ...rest,
    '01-a/01-one.md': page('One'),
    '01-a/02-tabs.txt': mdx,
  });
  await course.run('push');
  course.move('01-a/02-tabs.txt', '01-a/02-tabs.mdx');
  const state = course.state();
  const { items } = state.modules['01-a'];
  const row = items['01-a/02-tabs.txt'];
  assert.equal(row.canvas_type, 'file');
  delete items['01-a/02-tabs.txt'];
  items['01-a/02-tabs.mdx'] = row;
  course.setState(state);
  return { course, fileId: row.canvas_id };
}

describe('an .mdx page and Canvas', () => {
  it('goes nowhere: no file, no item, no row', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const items = Object.keys(course.state().modules['01-a'].items);
    assert.deepEqual(items, ['01-a/01-one.md', '01-a/03-two.md']);
    assert.deepEqual(course.state().files, {});
    assert.deepEqual(course.canvas.uploads, []);
  });

  it('is named by the push of a page that links to it', async (t) => {
    const course = filesCourse(t, TREE);
    const output = await course.run('push');
    const named = output.split('\n').filter((line) => /tabs\.mdx/.test(line));
    assert.equal(named.length, 1, output);
    assert.match(
      named[0],
      /01-a\/01-one\.md: links to an \.mdx page,.*only \(02-tabs\.mdx#b\)/,
    );
    const { body } = course.canvas.page('one');
    assert.match(body, /<a href="02-tabs\.mdx#b">/);
    assert.match(
      body,
      /<a href="https:\/\/canvas\.example\.com\/courses\/4242\/pages\/two">/,
    );
  });

  it('pushed by an earlier release is an orphan, kept until a prune', async (t) => {
    const { course, fileId } = await pushedBefore(t);
    for (const command of ['status', 'pull', 'push', 'sync']) {
      const output = await course.run(command);
      assert.match(
        output,
        /Orphaned on Canvas \(still here[^\n]*\n {2}- 01-a\/02-tabs\.mdx: file "[^"]*"[^\n]*page of the website and no longer goes to Canvas; `(?:npx coursewright sync )?--prune-canvas` removes its module item there, and its file unless/,
        command,
      );
      assert.doesNotMatch(output, /gone locally/, command);
      assert.deepEqual(course.canvas.writes(), [], command);
      assert.ok(course.canvas.file(fileId), command);
    }
    const before = course.read('01-a/02-tabs.mdx');
    for (const dryRun of [true, false]) {
      const output = await course.run('push', { pruneCanvas: true, dryRun });
      assert.match(
        output,
        /Prune: 1 old upload of a page of the website to remove from Canvas:\n {2}- 01-a\/02-tabs\.mdx: an \.mdx file no longer goes to Canvas\. This removes its module item there, and its file unless something else uses it; the page here stays/,
      );
      assert.doesNotMatch(output, /locally|gone/i);
      // An item and its file go, so "1 item deleted" would be half of it.
      assert.match(output, /Canvas: 1 old upload removed(?:\n|$)/);
      assert.doesNotMatch(output, /item deleted/);
      assert.equal(course.canvas.file(fileId) === undefined, !dryRun);
    }
    assert.equal(course.canvas.file(fileId), undefined);
    assert.equal(course.read('01-a/02-tabs.mdx'), before);
    const rows = Object.keys(course.state().modules['01-a'].items);
    assert.deepEqual(rows, ['01-a/01-one.md', '01-a/03-two.md']);
  });

  it('is an ordinary orphan once the file is gone here as well', async (t) => {
    const { course } = await pushedBefore(t);
    course.remove('01-a/02-tabs.mdx');
    const output = await course.run('push', {
      pruneCanvas: true,
      dryRun: true,
    });
    assert.match(output, /Prune: 1 locally-deleted item to remove from Canvas/);
    assert.doesNotMatch(output, /page of the website/);
  });

  it('keeps a module folder that a prune would delete here', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      '02-b/01-other.md': page('Other'),
      '02-b/02-more.mdx': page('More'),
    });
    await course.run('push');
    const { canvas_module_id: id } = course.state().modules['02-b'];
    course.canvas.dropModule(id);
    const output = await course.run('sync', { pruneLocal: true });
    assert.match(output, /02-b holds 02-b\/02-more\.mdx, which no sync reads/);
    assert.equal(course.read('02-b/02-more.mdx'), page('More'));
  });
});
