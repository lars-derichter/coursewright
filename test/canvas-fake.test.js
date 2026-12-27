const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { fakeCanvasCourse } = require('./helpers/canvas-course-fake');

/**
 * The stand-in for Canvas answers as the sandbox course did on 27 December 2026.
 * Each test names the log of the live check that recorded it.
 */

afterEach(() => mock.restoreAll());

const HOST = 'https://canvas.example.com';
const COURSE = `${HOST}/api/v1/courses/4242`;

async function ask(method, url, body) {
  const answer = await fetch(url, {
    method,
    ...(body && { body: JSON.stringify(body) }),
  });
  return { status: answer.status, body: await answer.json() };
}

/** Upload as `uploadFile` does: ask for a place, then send the bytes there. */
async function upload(folder, name, bytes) {
  const grant = await ask('POST', `${COURSE}/files`, {
    name,
    parent_folder_path: folder,
  });
  const form = new FormData();
  form.append('file', new Blob([bytes]), name);
  const answer = await fetch(grant.body.upload_url, {
    method: 'POST',
    body: form,
  });
  return answer.json();
}
const getFile = async (id) =>
  (await ask('GET', `${HOST}/api/v1/files/${id}`)).body;

describe('an upload over a locked file', () => {
  const withLocked = () => {
    const canvas = fakeCanvasCourse();
    const { id } = canvas.addFile({
      folder: 'w/_files',
      name: 'f.docx',
      bytes: 'one',
      published: false,
    });
    return { canvas, id };
  };

  // p8-g5i-colleague-upload, p8-g5i-readback-api, p8-g5-u1-push (d16.docx).
  it('gives other bytes a new id that is locked from the start', async () => {
    const { id } = withLocked();
    const file = await upload('w/_files', 'f.docx', 'two');
    assert.notEqual(file.id, id);
    assert.equal(file.locked, true);
    assert.equal((await getFile(id)).id, file.id);
  });

  // p8-g5c-cut-2 (c5.docx), p8-g5-p2-push (b8.docx).
  it('keeps the id for identical bytes, and opens the file', async () => {
    const { id } = withLocked();
    const file = await upload('w/_files', 'f.docx', 'one');
    assert.equal(file.id, id);
    assert.equal(file.locked, false);
  });
});

// p8-g5-u1-push, p8-g5e-readback-api.
it('publishes every item on a file, in other modules too, with one request', async () => {
  const canvas = fakeCanvasCourse({
    files: [
      { id: 50, folder: 'w', name: 'e.docx', bytes: 'e', published: false },
    ],
    modules: [
      {
        id: 1,
        name: 'One',
        items: [
          { id: 11, type: 'File', content_id: 50, position: 1 },
          { id: 12, type: 'File', content_id: 50, position: 2 },
        ],
      },
      {
        id: 2,
        name: 'Two',
        items: [{ id: 21, type: 'File', content_id: 50, position: 1 }],
      },
    ],
  });
  const states = () =>
    [1, 2].flatMap((id) => canvas.items(id).map(({ published }) => published));
  assert.deepEqual(states(), [false, false, false]);
  await ask('PUT', `${COURSE}/modules/2/items/21`, {
    module_item: { published: true },
  });
  assert.deepEqual(states(), [true, true, true]);
  assert.equal((await getFile(50)).locked, false);
});

// p8-g1e-folders-api.
it('takes the space off the end of a folder name and tells capitals apart', async () => {
  fakeCanvasCourse();
  const make = (name) =>
    ask('POST', `${COURSE}/folders`, { name, parent_folder_path: 'w' });
  const lower = (await make('shared ')).body;
  const upper = (await make('Shared')).body;
  assert.equal(lower.name, 'shared');
  assert.equal(lower.full_name, 'course files/w/shared');
  assert.equal(upper.full_name, 'course files/w/Shared');
  assert.notEqual(lower.id, upper.id);
});

// p8-g1e-upload-plus, p8-g1e-upload-percent, p8-g2-push.
it('spells `filename` as in an address', async () => {
  fakeCanvasCourse();
  for (const [name, filename] of [
    ['c++ a+b.docx', 'c%2B%2B+a%2Bb.docx'],
    ['100%.docx', '100%25.docx'],
    ['plan(1).png', 'plan%281%29.png'],
    ['a&b.pdf', 'a%26b.pdf'],
  ]) {
    const file = await upload('w/_files', name, 'x');
    assert.deepEqual([file.display_name, file.filename], [name, filename]);
  }
});

describe('the address of a page', () => {
  const make = async (title) =>
    (await ask('POST', `${COURSE}/pages`, { wiki_page: { title } })).body;

  // p8-g6g-cafe-api, p8-g6g-readback-api, p8-g6g-items-api.
  it('is of the letters without accents, and the title keeps its form', async () => {
    const canvas = fakeCanvasCourse({ modules: [{ id: 1, name: 'One' }] });
    const titles = ['Caf\u00e9', 'Cafe\u0301'];
    for (const [index, title] of titles.entries()) {
      const page = await make(title);
      assert.equal(page.url, ['cafe', 'cafe-2'][index]);
      assert.equal(page.title, title);
      await ask('POST', `${COURSE}/modules/1/items`, {
        module_item: { type: 'Page', page_url: page.url, title },
      });
    }
    assert.deepEqual(canvas.titles(1), titles);
  });

  // p8-g6a-colleague-api, p8-g6a-items-at-once-api, p8-g6a-sync-tty.
  it('is not handed out again after a delete, which takes the item along', async () => {
    const canvas = fakeCanvasCourse({ modules: [{ id: 1, name: 'One' }] });
    const { url } = await make('Del Page');
    await ask('POST', `${COURSE}/modules/1/items`, {
      module_item: { type: 'Page', page_url: url, title: 'Del Page' },
    });
    await ask('DELETE', `${COURSE}/pages/${url}`);
    assert.deepEqual(canvas.titles(1), []);
    assert.equal((await make('Del Page')).url, 'del-page-2');
  });
});

// p8-g2-readback-api, p8-g2-probe-api.
it('keeps of a body what the rich content of a course keeps', async () => {
  fakeCanvasCourse();
  const { body: page } = await ask('POST', `${COURSE}/pages`, {
    wiki_page: {
      title: 'Root',
      body:
        '<video src="/v.mp4"></video><iframe src="/frame.html"></iframe>' +
        '<audio><source src="/a.mp3"></audio><a href="/">home</a>' +
        '<a href="../">up</a><a href="https://example.org/" ping="/p">x</a>' +
        '<img src="/a.png" srcset="/b.png 2x">' +
        '<source srcset="_files/b.png">' +
        '<source srcset="https://canvas.example.com/b.png">',
    },
  });
  assert.equal(
    page.body,
    '<video src="/v.mp4"></video>' +
      '<iframe src="https://canvas.example.com/frame.html"></iframe>' +
      '<audio><source src="/a.mp3"></audio>' +
      '<a href="https://canvas.example.com/">home</a>' +
      '<a href="../">up</a><a href="https://example.org/">x</a>' +
      '<img src="https://canvas.example.com/a.png">' +
      '<source>' +
      '<source srcset="https://canvas.example.com/b.png">',
  );
});
