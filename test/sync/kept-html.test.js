const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { extractFileReferences } = require('../../lib/convert/link-resolver');
const { filesCourse } = require('../helpers/files-course');

/**
 * A colleague puts a video in a page on Canvas (S-02 of the engine review): the
 * pull has to bring it here and the next push has to leave it there.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-intro/01-page.md';

async function withVideos(t) {
  const course = filesCourse(t, {
    [PAGE]: '---\ntitle: Page\n---\n\nText.\n',
  });
  await course.run('push');
  const clip = course.canvas.addFile({
    folder: 'uploads',
    name: 'clip.mp4',
    bytes: 'film',
  });
  const still = course.canvas.addFile({
    folder: 'uploads',
    name: 'still.png',
    bytes: 'still',
  });
  course.canvas.editPage('page', {
    body:
      '<p>Text.</p>' +
      '<p><iframe src="https://example.org/embed/1" title="Demo"></iframe></p>' +
      `<p><video controls="" src="/courses/4242/files/${clip.id}/download"></video></p>` +
      '<details><summary>Still</summary>' +
      `<p><img src="/courses/4242/files/${still.id}/preview" alt="Still"></p></details>`,
  });
  return { course, clip, still };
}

describe('an image with a srcset', () => {
  const text = (srcset) =>
    '---\ntitle: Page\npublished: true\n---\n\n<details>\n' +
    `<summary>A <img src="_files/a.png" srcset="${srcset}" /></summary>\n\nx\n\n</details>\n`;
  const HERE = '_files/a.png 1x, _files/b.png 480w';
  const sentBody = (course) =>
    course.canvas.writes().find(({ url }) => url.endsWith('/pages')).body
      .wiki_page.body;

  it('sends every version, of which Canvas keeps the one in `src`', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: text(HERE),
      '01-intro/_files/a.png': 'a',
      '01-intro/_files/b.png': 'b',
    });
    await course.run('push');
    const [a, b] = ['a', 'b'].map(
      (name) => course.state().files[`01-intro/_files/${name}.png`],
    );
    const sent = sentBody(course);
    const url = ({ canvas_file_id: id }) =>
      `https://canvas.example.com/courses/4242/files/${id}/preview`;
    assert.ok(sent.includes(`srcset="${url(a)} 1x, ${url(b)} 480w"`), sent);
    const { body } = course.canvas.page('page');
    assert.ok(body.includes(`src="${url(a)}"`), body);
    assert.doesNotMatch(body, /srcset/);

    // Which is no change that anybody made there.
    await course.run('push', { pruneCanvas: true });
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('names the page for a version that is not there, and leaves it', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: text(HERE),
      '01-intro/_files/a.png': 'a',
    });
    const printed = await course.run('push');
    assert.match(printed, /_files\/b\.png/);
    assert.match(sentBody(course), / 1x, _files\/b\.png 480w"/);
  });
});

// What 2.0.0-beta.1 left: it sent the addresses in the `srcset` of an `<img>`
// as typed and no file for them, so a file that the page shows nowhere else has
// no row. Canvas drops the attribute, so the page there is the one here.
describe('a page with a srcset that an earlier release sent', () => {
  const body = (more) =>
    '---\ntitle: Page\npublished: true\n---\n\n' +
    `<img src="https://a.b/a.png" srcset="_files/b.png 2x" alt="A"> ${more}\n`;
  const FILE = '01-intro/_files/b.png';
  const EVERY_COMMAND = [
    ['status'],
    ['push'],
    ['sync'],
    ['pull'],
    ['push', { pruneCanvas: true }],
    ['sync', { pruneCanvas: true, pruneLocal: true }],
  ];

  /** As that release left it: it looked for no such file, and sent none. */
  async function sentAsTyped(t, more) {
    const course = filesCourse(t, { [PAGE]: body(more) });
    await course.run('push');
    course.write(FILE, 'b');
    assert.equal(course.state().files[FILE], undefined);
    return course;
  }

  it('reads no file in the srcset of an image for such a page', () => {
    const refs = (text, options) =>
      extractFileReferences(text, PAGE, options).sort();
    const one = '<img src="_files/a.png" srcset="_files/b.png 2x">';
    assert.deepEqual(refs(one), ['01-intro/_files/a.png', FILE]);
    assert.deepEqual(refs(one, { imageSets: false }), [
      '01-intro/_files/a.png',
    ]);
    // What its `src` names too was read then, and so was a `<source>`.
    const both = '<img src="_files/b.png" srcset="_files/b.png 2x">';
    assert.deepEqual(refs(both, { imageSets: false }), [FILE]);
    const source = '<picture><source srcset="_files/b.png 2x"></picture>';
    assert.deepEqual(refs(source, { imageSets: false }), [FILE]);
  });

  it('is left alone by every command, and its file with it', async (t) => {
    const course = await sentAsTyped(t, 'Text.');
    const state = course.state();
    for (const [name, options] of EVERY_COMMAND) {
      const output = await course.run(name, options);
      assert.deepEqual(course.canvas.writes(), [], `${name}: ${output}`);
      assert.doesNotMatch(output, /item updated|Orphaned/);
    }
    assert.deepEqual(course.state(), state);
    assert.ok(course.has(FILE));
  });

  it('sends the file and the page once it is edited', async (t) => {
    const course = await sentAsTyped(t, 'Text.');
    course.write(PAGE, body('Other text.'));
    await course.run('sync');
    assert.equal(course.canvas.count('PUT', /\/pages\//), 1);
    assert.equal(course.canvas.uploads.length, 1);
    assert.ok(course.state().files[FILE]);
    for (const [name, options] of EVERY_COMMAND) {
      const output = await course.run(name, options);
      assert.deepEqual(course.canvas.writes(), [], `${name}: ${output}`);
    }
  });

  it('is left alone where the file is there', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: body('![b](_files/b.png)'),
      [FILE]: 'b',
    });
    await course.run('push');
    const row = course.state().files[FILE];
    assert.ok(row);
    for (const [name, options] of EVERY_COMMAND) {
      const output = await course.run(name, options);
      assert.deepEqual(course.canvas.writes(), [], `${name}: ${output}`);
      assert.doesNotMatch(output, /Orphaned/);
    }
    assert.deepEqual(course.state().files[FILE], row);
  });
});

describe('a video added to a page on Canvas', () => {
  it('is in the page after a pull, and still on Canvas after the next push', async (t) => {
    const { course, clip } = await withVideos(t);
    await course.run('pull');
    assert.match(
      course.read(PAGE),
      /<iframe title="Demo" src="https:\/\/example\.org/,
    );
    assert.match(course.read(PAGE), /!\[Still\]\(\.\/_files\/still\.png\)/);

    course.write(PAGE, `${course.read(PAGE)}\nMore.\n`);
    await course.run('push');
    const { body } = course.canvas.page('page');
    assert.match(
      body,
      /<iframe title="Demo" src="https:\/\/example\.org\/embed\/1"/,
    );
    assert.match(
      body,
      new RegExp(
        `<video src="(?:https://canvas.example.com)?/courses/4242/files/${clip.id}/[^"]*" controls>`,
      ),
    );
    assert.match(body, /<summary>Still<\/summary>/);
    assert.match(body, /More\./);
  });

  it('keeps its file on Canvas, which no sync brings here or prunes there', async (t) => {
    const { course, clip, still } = await withVideos(t);
    await course.run('pull');
    assert.deepEqual(Object.keys(course.state().files), [
      '01-intro/_files/still.png',
    ]);
    await course.run('push', { pruneCanvas: true });
    assert.ok(course.canvas.file(clip.id), 'the video the page still shows');
    assert.ok(course.canvas.file(still.id));
  });
});
