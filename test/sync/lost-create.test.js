const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A module, a link or a text header whose create got no answer: Canvas made it,
 * unpublished as it makes everything, and the run has no id for it. The sync
 * state keeps that it was sent (`unanswered_creates`), so the next run takes
 * the one on Canvas for the one here, whichever command it is, and publishes it
 * where the file says so: nobody chose the state it has on Canvas.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const MODULE = '01-start/_category_.json';
const LINK = '01-start/01-link.md';
const SUB = '01-start/02-sub';
const PAGE = `${SUB}/01-page.md`;
const TREE = {
  [MODULE]:
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [LINK]:
    '---\ntitle: Link\ncanvas_type: external_url\n' +
    'external_url: https://example.org/\npublished: true\n---\n',
  [`${SUB}/_category_.json`]:
    '{ "label": "Sub", "customProps": { "published": true } }\n',
  [PAGE]: '---\ntitle: Page\npublished: true\n---\n\nText.\n',
};

/** The POST of a first push that makes each: the module, the link, the header. */
const LOST = { module: 1, link: 2, header: 3 };
const KEY = { module: '01-start', link: LINK, header: SUB };

/** A first push whose create of one of them got no answer. */
async function lost(t, what) {
  const course = filesCourse(t, TREE);
  const { output } = await course.unanswered('push', LOST[what]);
  assert.match(
    output,
    /Canvas may have (made the module|put it in the module)/,
  );
  process.exitCode = 0;
  return course;
}

const moduleId = (course) =>
  course.state().modules['01-start'].canvas_module_id;
const onCanvas = (course) =>
  course.canvas
    .items(moduleId(course))
    .map(({ type, title, published }) => `${type} ${title} ${published}`);
const WANTED = [
  'ExternalUrl Link true',
  'SubHeader Sub true',
  'Page Page true',
];
/** The items here: what the module folder holds, and its subsection. */
const local = (course) => [
  ...course.entries('01-start').filter((name) => !name.startsWith('_')),
  ...course.entries(SUB).filter((name) => !name.startsWith('_')),
];
const HERE = ['01-link.md', '02-sub', '01-page.md'];

describe('a create that got no answer', () => {
  for (const what of ['link', 'header']) {
    for (const command of ['sync', 'push']) {
      it(`is found by the next ${command}, and published as it says here: ${what}`, async (t) => {
        const course = await lost(t, what);
        assert.deepEqual(Object.keys(course.state().unanswered_creates), [
          KEY[what],
        ]);
        const preview = await course.run(command, { dryRun: true });
        assert.doesNotMatch(preview, /marked unpublished|none was recorded/);
        const output = await course.run(command);
        assert.equal(process.exitCode, 0, output);
        assert.deepEqual(onCanvas(course), WANTED, output);
        assert.deepEqual(local(course), HERE);
        assert.match(course.read(LINK), /^published: true$/m);
        assert.match(
          course.read(`${SUB}/_category_.json`),
          /"published": true/,
        );
        assert.doesNotMatch(output, /marked unpublished|none was recorded/);
        assert.equal(course.state().unanswered_creates, undefined);
        assert.match(await course.run('status'), /Nothing to do/);
      });
    }
  }

  for (const command of ['sync', 'push']) {
    it(`is found by the next ${command}, and published as it says here: module`, async (t) => {
      const course = await lost(t, 'module');
      assert.deepEqual(Object.keys(course.state().unanswered_creates), [
        KEY.module,
      ]);
      const output = await course.run(command);
      assert.equal(process.exitCode, 0, output);
      assert.equal(course.canvas.module(moduleId(course)).published, true);
      assert.deepEqual(onCanvas(course), WANTED, output);
      assert.match(course.read(MODULE), /"published": true/);
      assert.doesNotMatch(output, /marked unpublished|none was recorded/);
      assert.equal(course.state().unanswered_creates, undefined);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('keeps what the file says through a pull, and the sync after it publishes', async (t) => {
    const course = await lost(t, 'link');
    const pulled = await course.run('pull');
    assert.match(course.read(LINK), /^published: true$/m);
    assert.doesNotMatch(pulled, /marked unpublished/);
    assert.deepEqual(local(course), HERE);
    await course.run('sync');
    assert.deepEqual(onCanvas(course), WANTED);
    assert.equal(course.state().unanswered_creates, undefined);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is said in a status, which writes nothing', async (t) => {
    const course = await lost(t, 'link');
    const before = JSON.stringify(course.state());
    const status = await course.run('status');
    assert.equal(JSON.stringify(course.state()), before);
    assert.doesNotMatch(status, /marked unpublished|1 item created/);
    assert.match(status, /01-start\/01-link\.md/);
  });

  it('leaves the order alone in a pull, and says which command sets it', async (t) => {
    const course = await lost(t, 'link');
    const before = onCanvas(course);
    const pulled = await course.run('pull');
    assert.match(
      pulled,
      /01-start: left as it is: an item whose create got no answer is on Canvas behind the items made after it/,
    );
    assert.deepEqual(local(course), HERE);
    assert.deepEqual(onCanvas(course), before);
    assert.deepEqual(Object.keys(course.state().unanswered_creates), [LINK]);
  });

  it('takes nothing for its own when the file here is gone', async (t) => {
    const course = await lost(t, 'link');
    course.remove(LINK);
    const output = await course.run('sync');
    // The one on Canvas is a stranger then, and comes down as any other.
    assert.match(output, /Locally: 1 item created/);
    assert.equal(course.state().unanswered_creates, undefined);
  });

  describe('of the place in a module of a page that was made', () => {
    // The page has its row, and its place in the module is behind the items
    // that were made after it: no file here is numbered after that.
    const FIRST = '01-start/01-first.md';
    const PAGES = {
      [MODULE]: TREE[MODULE],
      [FIRST]: '---\ntitle: First\npublished: true\n---\n\nText.\n',
      '01-start/02-link.md': TREE[LINK],
      '01-start/03-last.md':
        '---\ntitle: Last\npublished: true\n---\n\nText.\n',
    };
    const ORDER = [
      'Page First true',
      'ExternalUrl Link true',
      'Page Last true',
    ];
    const FILES = ['01-first.md', '02-link.md', '03-last.md'];
    const files = (course) =>
      course.entries('01-start').filter((name) => !name.startsWith('_'));

    for (const command of ['sync', 'push']) {
      it(`is set by the next ${command}, which takes the order here`, async (t) => {
        const course = filesCourse(t, PAGES);
        // The module, the page, and then its place in the module.
        await course.unanswered('push', 3);
        process.exitCode = 0;
        assert.deepEqual(Object.keys(course.state().unanswered_creates), [
          FIRST,
        ]);
        assert.notDeepEqual(onCanvas(course), ORDER);
        const preview = await course.run(command, { dryRun: true });
        assert.match(preview, /01-start: module reordered/);
        assert.doesNotMatch(preview, /renamed/);
        const output = await course.run(command);
        assert.match(
          output,
          /01-start: took the local order: an item whose create got no answer was found on Canvas/,
        );
        assert.deepEqual(onCanvas(course), ORDER, output);
        assert.deepEqual(files(course), FILES);
        assert.equal(course.state().unanswered_creates, undefined);
        assert.match(await course.run('status'), /Nothing to do/);
      });
    }

    it('is left by a pull, which renames no file for it', async (t) => {
      const course = filesCourse(t, PAGES);
      await course.unanswered('push', 3);
      process.exitCode = 0;
      const pulled = await course.run('pull');
      assert.doesNotMatch(pulled, /renamed/);
      assert.deepEqual(files(course), FILES);
      await course.run('sync');
      assert.deepEqual(onCanvas(course), ORDER);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  });

  it('leaves a state without the mark as it was', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    assert.equal('unanswered_creates' in course.state(), false);
  });
});
