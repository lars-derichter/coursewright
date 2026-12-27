const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A sync that sends a page and then renumbers the files of its module, because
 * somebody moved an item in Canvas (`p8-g6f-sync`). The links to those files are
 * respelt here, and Canvas has them by address: the row of the page is of the
 * file as it is then, or the next sync sends the page again for nothing.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const item = (type, title, body) =>
  `---\ntitle: ${title}\ncanvas_type: ${type}\npublished: true\n---\n\n${body}\n`;
const page = (title, body) => item('page', title, body);
const category = (label) =>
  `{ "label": "${label}", "customProps": { "published": true } }\n`;
const writesOf = (course) =>
  course.canvas
    .writes()
    .map(({ method, url }) => `${method} ${new URL(url).pathname}`);
const rowsOf = (course) => course.state().modules['01-week'].items;

/** Three pages, pushed, of which somebody moved the last to the top. */
async function moved(t, more = {}) {
  const course = filesCourse(t, {
    '01-week/_category_.json': category('Week'),
    '01-week/03-r.md': page('R', 'Text.'),
    '01-week/04-s.md': page('S', 'Text.'),
    '01-week/05-t.md': page('T', 'Text.'),
    ...more,
  });
  await course.run('push');
  const { module_item_id: id } = rowsOf(course)['01-week/05-t.md'];
  course.canvas.moveItem(id, 1);
  return course;
}

/** Nothing is left to send, and nothing to say. */
async function isQuiet(course) {
  assert.match(await course.run('status'), /Nothing to do/);
  await course.run('sync');
  assert.deepEqual(course.canvas.writes(), []);
}

describe('a page that a sync sends and respells in one run', () => {
  it('is not sent again: two new ones that link each other', async (t) => {
    const course = await moved(t);
    course.write(
      '01-week/01-p.md',
      page('P', 'To [Q](02-q.md), [S](04-s.md).'),
    );
    course.write(
      '01-week/02-q.md',
      page('Q', 'To [P](01-p.md), [S](04-s.md).'),
    );

    const out = await course.run('sync');
    assert.equal(process.exitCode, 0, out);
    assert.match(out, /\[relink\] course\/01-week\/01-p\.md/);
    assert.match(out, /\[relink\] course\/01-week\/02-q\.md/);
    // As `p8-g6f-sync` has it: the second pass is for the first page.
    const api = '/api/v1/courses/4242';
    const { page_url: slug, canvas_id: first } =
      rowsOf(course)['01-week/01-p.md'];
    assert.equal(slug, 'p');
    assert.deepEqual(writesOf(course), [
      `POST ${api}/pages`,
      `POST ${api}/modules/1000/items`,
      `POST ${api}/pages`,
      `POST ${api}/modules/1000/items`,
      `PUT ${api}/pages/${first}`,
    ]);
    const q = course.canvas.page('q').body;
    assert.match(q, /href="[^"]*\/pages\/p"/);
    assert.match(q, /href="[^"]*\/pages\/s"/);
    await isQuiet(course);
    assert.equal(course.canvas.page('q').body, q);
  });

  for (const [type, url] of [
    ['page', /\/pages\//],
    ['assignment', /\/assignments\//],
    ['discussion', /\/discussion_topics\//],
  ]) {
    it(`is not sent again: an edit (${type})`, async (t) => {
      const path = '02-next/01-x.md';
      const course = await moved(t, {
        '02-next/_category_.json': category('Next'),
        [path]: item(type, 'X', 'Text.'),
      });
      course.write(path, item(type, 'X', 'Now to [S](../01-week/04-s.md).'));
      const out = await course.run('sync');
      assert.match(out, /\[relink\] course\/02-next\/01-x\.md/);
      assert.match(course.read(path), /\.\.\/01-week\/03-s\.md/);
      assert.equal(course.canvas.count('PUT', url), 1);
      await isQuiet(course);
    });
  }

  it('is sent again when it was saved after it was sent', async (t) => {
    const path = '02-next/01-x.md';
    const course = await moved(t, {
      '02-next/_category_.json': category('Next'),
      [path]: page('X', 'Text.'),
    });
    course.write(path, page('X', 'Now to [S](../01-week/04-s.md).'));
    const live = global.fetch;
    global.fetch = async (address, init = {}) => {
      const answer = await live(address, init);
      if (init.method === 'PUT' && /\/pages\//.test(String(address))) {
        course.write(path, `${course.read(path)}\nSaved meanwhile.\n`);
      }
      return answer;
    };
    await course.run('sync');
    global.fetch = live;
    assert.match(course.read(path), /03-s\.md[^]*Saved meanwhile/);
    assert.doesNotMatch(course.canvas.page('x').body, /Saved meanwhile/);
    await course.run('sync');
    assert.match(course.canvas.page('x').body, /Saved meanwhile/);
    await isQuiet(course);
  });

  it('is sent once more when the run sent nothing of it', async (t) => {
    // The gather does not read a page that did not change, so nothing says that
    // Canvas has its links by address.
    const path = '02-next/01-x.md';
    const course = await moved(t, {
      '02-next/_category_.json': category('Next'),
      [path]: page('X', 'To [S](../01-week/04-s.md).'),
    });
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    await course.run('sync');
    assert.equal(course.canvas.count('PUT', /\/pages\//), 1);
    await isQuiet(course);
  });
});
