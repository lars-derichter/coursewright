const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { extractFileReferences } = require('../../lib/convert/link-resolver');
const { filesCourse } = require('../helpers/files-course');

/**
 * An image that takes its address from a definition (`![plan][p]` with
 * `[p]: _files/plan.png`) goes to Canvas as the same image written inline does.
 * A push used to send the address as typed and no file, which showed nothing,
 * and a page that was sent so is left alone until its author edits it.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const MODULE = '{ "label": "Start", "customProps": { "published": true } }\n';
const PAGE = '01-start/01-plan.md';
const PNG = '01-start/_files/plan.png';
const page = (title, body, published = true) =>
  `---\ntitle: ${title}\npublished: ${published}\n---\n\n${body}\n`;
const fileItem = (published) =>
  '---\ntitle: The plan\ncanvas_type: file\nfile_ref: _files/plan.png\n' +
  `published: ${published}\n---\n`;

const INLINE = '![plan](_files/plan.png)';
const REFERENCE = '![plan][p]\n\n[p]: _files/plan.png';

const bodyOf = (course, itemPath) =>
  course.canvas.page(
    course.state().modules['01-start'].items[itemPath].page_url,
  ).body;

/** What a run sent, each address and no id of a run of its own. */
const sent = (course) =>
  course.canvas
    .requests()
    .filter(({ method }) => method !== 'GET')
    .map(({ method, url }) => `${method} ${url}`);

describe('the files a push sends with a page', () => {
  const refs = (body, options = { references: true }) =>
    extractFileReferences(page('Plan', body), PAGE, options);

  it('have that of a definition an image uses, in each form of one', () => {
    for (const image of ['![plan][p]', '![p][]', '![p]', '[![a][p]](b.md)']) {
      assert.deepEqual(refs(`${image}\n\n[p]: _files/plan.png "A plan"`), [
        PNG,
      ]);
    }
    assert.deepEqual(refs('![a][p]\n\n[p]: <_files/my%20plan.png>'), [
      '01-start/_files/my plan.png',
    ]);
    assert.deepEqual(refs(REFERENCE, { references: true, images: true }), [
      PNG,
    ]);
  });

  it('have none of a definition that a link uses, that nothing uses, or in code', () => {
    for (const body of [
      '[plan][p]\n\n[p]: _files/plan.pdf',
      '[p]: _files/plan.png',
      '`![plan][p]`\n\n[p]: _files/plan.png',
      '![plan][p]\n\n```text\n[p]: _files/plan.png\n```',
      '![plan][p]\n\n[p]: https://example.org/plan.png',
    ]) {
      assert.deepEqual(refs(body), [], body);
    }
  });

  it('leave it out for who did not ask', () => {
    assert.deepEqual(refs(REFERENCE, {}), []);
  });
});

describe('a push of an image behind a definition', () => {
  const trees = {
    'a page alone': (body) => ({ [PAGE]: page('Plan', body) }),
    'an unpublished page': (body) => ({ [PAGE]: page('Plan', body, false) }),
    'an unpublished file item on the same file': (body) => ({
      [PAGE]: page('Plan', body),
      '01-start/02-file.md': fileItem(false),
    }),
    'a published file item before it': (body) => ({
      '01-start/00-file.md': fileItem(true),
      [PAGE]: page('Plan', body),
    }),
  };

  for (const [what, treeOf] of Object.entries(trees)) {
    it(`sends what an inline one does: ${what}`, async (t) => {
      const runs = [];
      for (const body of [INLINE, REFERENCE]) {
        await t.test(body === INLINE ? 'inline' : 'behind', async (each) => {
          const course = filesCourse(each, {
            '01-start/_category_.json': MODULE,
            [PNG]: 'a plan',
            ...treeOf(body),
          });
          const output = await course.run('push');
          assert.equal(process.exitCode, 0, output);
          const writes = sent(course);
          const shown = bodyOf(course, PAGE);
          assert.match(shown, /\/courses\/4242\/files\/\d+\/preview/);
          const { files } = course.state();
          const locks = Object.values(files).map(
            (row) => course.canvas.file(row.canvas_file_id).published,
          );
          const after = [];
          for (const name of ['status', 'push', 'sync', 'pull']) {
            await course.run(name);
            after.push(...sent(course));
          }
          assert.deepEqual(after, []);
          runs.push({
            output,
            writes,
            shown,
            files: Object.keys(files),
            locks,
          });
          mock.reset();
        });
      }
      assert.deepEqual(runs[1], runs[0]);
    });
  }

  it('goes up again when it is redrawn', async (t) => {
    const course = filesCourse(t, {
      '01-start/_category_.json': MODULE,
      [PNG]: 'a plan',
      [PAGE]: page('Plan', REFERENCE),
    });
    await course.run('push');
    course.write(PNG, 'another plan');
    assert.match(await course.run('status'), /1 item updated/);
    await course.run('push');
    const { page_url: url } = course.state().modules['01-start'].items[PAGE];
    assert.deepEqual(course.shown(url), ['another plan']);
  });

  it('goes along with its page to another module', async (t) => {
    const course = filesCourse(t, {
      '01-start/_category_.json': MODULE,
      '01-start/02-rest.md': page('Rest', 'Text.'),
      '02-next/_category_.json': MODULE,
      '02-next/01-more.md': page('More', 'Text.'),
      '02-next/_files/other.png': 'another',
      [PNG]: 'a plan',
      [PAGE]: page('Plan', REFERENCE),
    });
    await course.run('push');
    course.move(PAGE, '02-next/02-plan.md');
    course.move(PNG, '02-next/_files/plan.png');
    await course.run('sync');
    assert.deepEqual(Object.keys(course.state().files), [
      '02-next/_files/plan.png',
    ]);
    assert.match(
      await course.run('push', { pruneCanvas: true }),
      /nothing to remove/,
    );
  });
});

describe('a page that was sent with the address as typed', () => {
  /**
   * As an earlier release left it: the page on Canvas names `_files/plan.png`,
   * and no row is for the file. So does a push that does not find the file.
   */
  async function sentAsTyped(t, more = {}) {
    const course = filesCourse(t, {
      '01-start/_category_.json': MODULE,
      [PAGE]: page('Plan', REFERENCE),
      ...more,
    });
    await course.run('push');
    course.write(PNG, 'a plan');
    assert.match(bodyOf(course, PAGE), /src="_files\/plan\.png"/);
    return course;
  }

  it('is left alone by every command, and its file with it', async (t) => {
    const course = await sentAsTyped(t);
    const state = course.state();
    for (const [name, options] of [
      ['status'],
      ['push'],
      ['sync'],
      ['pull'],
      ['push', { pruneCanvas: true }],
      ['sync', { pruneCanvas: true, pruneLocal: true }],
    ]) {
      const output = await course.run(name, options);
      assert.deepEqual(sent(course), [], output);
      assert.doesNotMatch(output, /item updated|Orphaned/);
    }
    assert.deepEqual(course.state(), state);
    assert.ok(course.has(PNG));
  });

  it('is left alone when a file of that name is on record elsewhere', async (t) => {
    const course = await sentAsTyped(t, {
      '02-next/_category_.json': MODULE,
      '02-next/01-other.md': page('Other', INLINE),
      '02-next/_files/plan.png': 'another plan',
    });
    await course.run('push');
    assert.deepEqual(sent(course), []);
    // Renamed by hand, with its text as it was.
    course.move(PAGE, '01-start/03-plan.md');
    await course.run('push');
    assert.deepEqual(course.canvas.uploads, []);
    assert.match(bodyOf(course, '01-start/03-plan.md'), /src="_files\//);
  });

  it('gets the file and its address once its author edits it', async (t) => {
    const course = await sentAsTyped(t);
    course.write(PAGE, page('Plan', `Look: ${REFERENCE}`));
    await course.run('push');
    const { page_url: url } = course.state().modules['01-start'].items[PAGE];
    assert.deepEqual(course.shown(url), ['a plan']);
    await course.run('push');
    assert.deepEqual(sent(course), []);
  });

  it('keeps the file it shows from a prune when another page lets go of it', async (t) => {
    const course = await sentAsTyped(t);
    course.write('01-start/05-other.md', page('Other', INLINE));
    await course.run('push');
    course.write('01-start/05-other.md', page('Other', 'No image.'));
    await course.run('push', { pruneCanvas: true });
    assert.deepEqual(Object.keys(course.state().files), [PNG]);
    assert.equal(course.canvas.count('DELETE', /files/), 0);
  });
});
