const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * What a pull keeps as HTML holds links and images like the rest of a page. They
 * kept their address on Canvas, `/courses/4242/pages/two`, which is no page of
 * the website, so its build stopped (C-35 of the engine review).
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
  '01-a/01-one.md': page('One'),
  '01-a/02-two.md': page('Two', '![d](_files/diagram.png)'),
  '01-a/_files/diagram.png': 'one',
};

/** The one id behind each address of a kind, in the order of a page's HTML. */
const ids = (html, pattern) => [...html.matchAll(pattern)].map((m) => m[1]);

describe('links and images in HTML a pull keeps', () => {
  it('come here as paths, go back as addresses and settle', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const diagram =
      course.state().files['01-a/_files/diagram.png'].canvas_file_id;
    const fresh = course.canvas.addFile({
      folder: 'Uploaded Media',
      name: 'photo.png',
      bytes: 'photo',
    });
    const html =
      '<details><summary>See <a title="T" href="https://canvas.example.com/courses/4242/pages/two#a" ' +
      'data-api-endpoint="https://canvas.example.com/api/v1/courses/4242/pages/two" ' +
      'data-api-returntype="Page">two</a> ' +
      `<img src="/courses/4242/files/${fresh.id}/preview" alt="p"></summary><p>B</p></details>` +
      '<table><tbody><tr><td><ul><li><a href="/courses/4242/pages/two">two</a></li></ul></td>' +
      `<td><img src="/courses/4242/files/${diagram}/preview" alt="d" width="40"></td></tr></tbody></table>` +
      '<p>End</p>';
    course.canvas.editPage('one', { body: html });

    await course.run('pull');
    const pulled = course.read('01-a/01-one.md');
    assert.match(
      pulled,
      /<summary>See <a title="T" href="\.\/02-two\.md#a">two<\/a> <img src="\.\/_files\/photo\.png" alt="p" \/><\/summary>/,
    );
    assert.match(pulled, /<li><a href="\.\/02-two\.md">two<\/a><\/li>/);
    assert.match(
      pulled,
      /<img src="\.\/_files\/diagram\.png" alt="d" width="40" \/>/,
    );
    assert.doesNotMatch(pulled, /courses\/4242/);
    assert.equal(course.read('01-a/_files/photo.png'), 'photo');

    // Nothing to do, then an edit that sends the page.
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    course.write('01-a/01-one.md', pulled.replace('End', 'The end'));
    await course.run('push');
    const { body } = course.canvas.page('one');
    assert.match(
      body,
      /<a title="T" href="https:\/\/canvas\.example\.com\/courses\/4242\/pages\/two#a">/,
    );
    assert.match(
      body,
      /<li><a href="https:\/\/canvas\.example\.com\/courses\/4242\/pages\/two">/,
    );
    assert.deepEqual(ids(body, /\/files\/(\d+)/g), [
      String(fresh.id),
      String(diagram),
    ]);

    course.canvas.editPage('one', { body: body.replace('The end', 'The END') });
    await course.run('pull');
    assert.equal(
      course.read('01-a/01-one.md'),
      pulled.replace('End', 'The END'),
    );
  });

  it('leave an address that names nothing here as it is', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.canvas.editPage('one', {
      body:
        '<details><summary><a href="/courses/4242/pages/gone">gone</a> ' +
        '<a href="https://other.example.org/courses/4242/pages/two">theirs</a>' +
        '</summary><p>B</p></details>',
    });
    await course.run('pull');
    assert.match(
      course.read('01-a/01-one.md'),
      /<a href="\/courses\/4242\/pages\/gone">gone<\/a> <a href="https:\/\/other\.example\.org\/courses\/4242\/pages\/two">theirs<\/a>/,
    );
  });
});

describe('links and images an author writes as HTML', () => {
  it('go up as a markdown one does, the file with them', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      '01-a/01-one.md': page(
        'One',
        '<p>\n<a href="02-two.md">two</a>\n<img src="_files/photo.png">\n</p>',
      ),
      '01-a/_files/photo.png': 'photo',
    });
    await course.run('push');
    const { body } = course.canvas.page('one');
    assert.match(
      body,
      /<a href="https:\/\/canvas\.example\.com\/courses\/4242\/pages\/two">/,
    );
    assert.deepEqual(course.shown('one'), ['photo']);
    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('keep the file they show from being taken for unused', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      '01-a/01-one.md': page('One', '![p](_files/photo.png)'),
      '01-a/_files/photo.png': 'photo',
    });
    await course.run('push');
    course.write(
      '01-a/01-one.md',
      page('One', 'Before.\n\n<img src="_files/photo.png" width="40">'),
    );
    await course.run('push', { pruneCanvas: true });
    assert.deepEqual(course.shown('one'), ['photo']);
  });
});
