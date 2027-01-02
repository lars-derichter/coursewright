const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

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

// What 2.0.0-beta.1 left: it sent the addresses in a `srcset` as typed and no
// file for them, so a file that the page shows nowhere else has no row.
describe('a page with a srcset that an earlier release sent', () => {
  const body = (more) =>
    '---\ntitle: Page\npublished: true\n---\n\n' +
    `<img src="https://a.b/a.png" srcset="_files/b.png 2x" alt="A"> ${more}\n`;
  const FILE = '01-intro/_files/b.png';

  for (const [what, more, isSent] of [
    ['goes up once more with a file that is not on Canvas', 'Text.', true],
    ['is left alone where the file is there', '![b](_files/b.png)', false],
  ]) {
    it(what, async (t) => {
      const course = filesCourse(t, { [PAGE]: body(more), [FILE]: 'b' });
      await course.run('push');
      if (isSent) {
        const state = course.state();
        delete state.files[FILE];
        course.setState(state);
      }
      await course.run('sync');
      const pages = course.canvas.count('PUT', /\/pages\//);
      assert.equal(pages, isSent ? 1 : 0);
      assert.ok(course.state().files[FILE]);
      await course.run('sync');
      assert.deepEqual(course.canvas.writes(), []);
    });
  }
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
