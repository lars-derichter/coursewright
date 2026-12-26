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
        `<video src="https://canvas.example.com/courses/4242/files/${clip.id}/[^"]*" controls>`,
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
