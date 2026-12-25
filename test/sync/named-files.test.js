const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A page can show a file by its address on Canvas (S-58 of the engine review):
 * a table a pull kept as HTML, or what an author pasted. No relative link names
 * the local copy then, and the file is in use all the same.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-intro/01-page.md';
const REF = '01-intro/_files/diagram.png';
const page = (body) => `---\ntitle: Page\npublished: true\n---\n\n${body}\n`;

/** A page in step, whose image is then named the way `write` gives. */
async function namedBy(t, write) {
  const course = filesCourse(t, {
    [PAGE]: page('![d](_files/diagram.png)'),
    [REF]: 'picture',
  });
  await course.run('push');
  const { canvas_file_id: id } = course.state().files[REF];
  course.write(PAGE, page(write(id)));
  await course.run('push');
  return { course, id };
}

const SPELLINGS = {
  'relative, in a kept table': (id) =>
    `<table><tr><td><ul><li>a</li></ul></td><td><img src="/courses/4242/files/${id}/preview"></td></tr></table>`,
  'absolute, with a verifier': (id) =>
    `<img src="https://canvas.example.com/courses/4242/files/${id}/preview?verifier=aB3">`,
  'a download address without the course': (id) =>
    `[d](https://canvas.example.com/files/${id}/download?download_frd=1&verifier=aB3)`,
  'bare, in a markdown image': (id) => `![d](/courses/4242/files/${id})`,
  'the API address the editor adds': (id) =>
    `<a href="#" data-api-endpoint="https://canvas.example.com/api/v1/courses/4242/files/${id}">d</a>`,
  'a selected file in the Files area': (id) =>
    `<a href="/courses/4242/files?wrap=1&amp;preview=${id}">d</a>`,
};

describe('a file a page names by its Canvas address', () => {
  for (const [name, write] of Object.entries(SPELLINGS)) {
    it(`is in use: ${name}`, async (t) => {
      const { course, id } = await namedBy(t, write);
      assert.doesNotMatch(await course.run('status'), /diagram\.png/);
      await course.run('push', { pruneCanvas: true });
      assert.ok(course.canvas.file(id), 'the file the page shows');
      assert.ok(course.state().files[REF], 'and its row');
    });
  }

  it('is not in use for the same number on another Canvas', async (t) => {
    const { course, id } = await namedBy(
      t,
      (n) => `<img src="https://other.example.org/courses/1/files/${n}">`,
    );
    assert.match(await course.run('status'), /diagram\.png/);
    await course.run('push', { pruneCanvas: true });
    assert.equal(course.canvas.file(id), undefined);
  });

  it('stays on Canvas when the file item that brought it there goes', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: page('Text.'),
      '01-intro/02-guide.pdf': 'guide',
    });
    await course.run('push');
    const items = () => course.state().modules['01-intro'].items;
    const id = items()['01-intro/02-guide.pdf'].canvas_id;
    course.write(PAGE, page(`<img src="/courses/4242/files/${id}/preview">`));
    course.remove('01-intro/02-guide.pdf');
    await course.run('push', { pruneCanvas: true });
    assert.ok(course.canvas.file(id));
    assert.equal(items()['01-intro/02-guide.pdf'], undefined);
  });
});

/**
 * A page on Canvas can show a file that no page here links to any more: a
 * colleague put the link back in Canvas, or the page is on Canvas only. The
 * sweep of unused files read `course/` alone, so a `sync --prune-canvas`
 * deleted the file in the run that brought the link down.
 */
describe('a file that a page on Canvas still shows after the run', () => {
  const OTHER = '01-intro/02-other.md';
  const other = (body) =>
    `---\ntitle: Other\npublished: true\n---\n\n${body}\n`;
  const LINK = '[d](_files/diagram.png)';
  const address = (id) =>
    `<p><a href="https://canvas.example.com/courses/4242/files/${id}/preview">d</a></p>`;
  const deletes = (course) =>
    course.canvas
      .writes()
      .filter(({ method }) => method === 'DELETE')
      .map(({ url }) => new URL(url).pathname);

  /** Two pages that linked the file and no longer do, here or on Canvas. */
  async function unlinked(t) {
    const course = filesCourse(t, {
      [PAGE]: page(LINK),
      [OTHER]: other(LINK),
      [REF]: 'picture',
    });
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[REF];
    course.write(PAGE, page('Text.'));
    course.write(OTHER, other('Text.'));
    await course.run('push');
    assert.match(await course.run('status'), /diagram\.png/);
    return { course, id };
  }

  it('is no orphan when a colleague linked it again in Canvas', async (t) => {
    for (const command of ['sync', 'push']) {
      const { course, id } = await unlinked(t);
      course.canvas.editPage('other', { body: address(id) });

      const dry = await course.run(command, {
        pruneCanvas: true,
        dryRun: true,
      });
      assert.doesNotMatch(dry, /diagram\.png|file deleted/, command);
      await course.run(command, { pruneCanvas: true });
      assert.deepEqual(deletes(course), [], command);
      assert.ok(course.canvas.file(id), 'the file the page on Canvas shows');
      assert.equal(course.state().files[REF].canvas_file_id, id);
      assert.deepEqual(course.shown('other'), ['picture']);
      assert.equal(process.exitCode, 0);
      if (command === 'sync')
        assert.match(course.read(OTHER), /_files\/diagram\.png/);
    }
  });

  it('is no orphan when that page is on Canvas only', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: page(LINK),
      [OTHER]: other(LINK),
      [REF]: 'picture',
    });
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[REF];
    // The page is gone here with its row, as after a lost sync state.
    course.write(PAGE, page('Text.'));
    course.remove(OTHER);
    const state = course.state();
    const module = state.modules['01-intro'];
    delete module.items[OTHER];
    module.item_order = module.item_order.filter((each) => each !== OTHER);
    course.setState(state);

    await course.run('sync', { pruneCanvas: true });
    assert.deepEqual(deletes(course), []);
    assert.ok(course.canvas.file(id), 'the file the page on Canvas shows');
    assert.deepEqual(course.shown('other'), ['picture']);
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), [], 'nothing to upload again');
  });

  it('goes once this run takes the link out of the page on Canvas', async (t) => {
    const course = filesCourse(t, { [PAGE]: page(LINK), [REF]: 'picture' });
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[REF];
    course.write(PAGE, page('Text.'));
    await course.run('push', { pruneCanvas: true });
    assert.equal(course.canvas.file(id), undefined);
    assert.equal(course.state().files[REF], undefined);
  });

  it('goes with the page on Canvas that a prune deletes', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: page('Text.'),
      [OTHER]: other(LINK),
      [REF]: 'picture',
    });
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[REF];
    course.remove(OTHER);
    // Without the flag both are listed, as what a prune would take.
    const status = await course.run('status');
    assert.match(status, /02-other\.md/);
    assert.match(status, /diagram\.png/);
    await course.run('push', { pruneCanvas: true });
    assert.equal(deletes(course).length, 2, 'the page and its file');
    assert.equal(course.canvas.file(id), undefined);
    assert.equal(course.state().files[REF], undefined);
  });
});
