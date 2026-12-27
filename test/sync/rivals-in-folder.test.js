const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * What an upload asks Canvas about the files of its name in the other modules:
 * one of them can have been moved in the Files area to the folder it goes to,
 * where it would be replaced.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (refs) =>
  `---\ntitle: Page\npublished: true\n---\n\n` +
  `${refs.map((ref) => `![x](_files/${ref})`).join(' ')}\n`;
const number = (n) => String(n).padStart(2, '0');

/** Modules that each show a `diagram.png`, and one last that will. */
async function withDiagrams(t, count, later = 1) {
  const tree = {};
  const last = [];
  for (let n = 1; n <= count + later; n += 1) {
    const folder = `${number(n)}-m`;
    const name = n > count ? 'other.png' : 'diagram.png';
    if (n > count) last.push(folder);
    tree[`${folder}/01-page.md`] = page([name]).replace('Page', `Page ${n}`);
    tree[`${folder}/_files/${name}`] = `${name} ${n}`;
  }
  const course = filesCourse(t, tree);
  await course.run('push');
  assert.equal(process.exitCode, 0);
  for (const folder of last) {
    course.write(
      `${folder}/01-page.md`,
      course
        .read(`${folder}/01-page.md`)
        .replace('![x]', '![d](_files/diagram.png) ![x]'),
    );
    course.write(`${folder}/_files/diagram.png`, `new in ${folder}`);
  }
  return course;
}

const asked = (course) =>
  course.canvas
    .requests()
    .filter(
      ({ method, url }) =>
        method === 'GET' &&
        /\/api\/v1\/(?:files|folders)\/\d+/.test(url) &&
        !/\/files\/900$/.test(new URL(url).pathname),
    )
    .map(({ url }) =>
      new URL(url).pathname
        .replace('/api/v1', '')
        .replace(/\d+/, (id) => (url.includes('/folders/') ? 'n' : id)),
    );
const fileOf = (course, folder) =>
  course.state().files[`${folder}/_files/diagram.png`].canvas_file_id;

describe('An upload under a name other modules have as well', () => {
  it('asks for one file by its id', async (t) => {
    const course = await withDiagrams(t, 1);
    const id = fileOf(course, '01-m');
    await course.run('push');
    assert.deepEqual(asked(course), [`/files/${id}`]);
  });

  for (const count of [2, 40]) {
    it(`asks once for the folder it goes to with ${count} of them`, async (t) => {
      const course = await withDiagrams(t, count);
      await course.run('push');
      assert.deepEqual(asked(course), ['/folders/n/files']);
      assert.deepEqual(course.shown(`page-${count + 1}`), [
        `new in ${number(count + 1)}-m`,
        `other.png ${count + 1}`,
      ]);
    });
  }

  for (const [count, later, asks] of [
    [4, 8, 4],
    [4, 4, 4],
    [8, 3, 3],
  ]) {
    it(`asks ${asks} times for ${later} new ones beside ${count}`, async (t) => {
      const course = await withDiagrams(t, count, later);
      await course.run('push');
      assert.equal(asked(course).length, asks);
    });
  }

  it('moves a file somebody put in that folder out of its way', async (t) => {
    const course = await withDiagrams(t, 3);
    const id = fileOf(course, '02-m');
    course.canvas.moveFile(id, '04-m/_files');

    await course.run('push');

    // The folder it goes to, and what the moved one meets where it goes back.
    assert.deepEqual(asked(course), [
      '/folders/n/files',
      `/files/${fileOf(course, '01-m')}`,
      `/files/${fileOf(course, '03-m')}`,
    ]);
    assert.equal(course.canvas.file(id).folder, '02-m/_files');
    assert.deepEqual(course.shown('page-2'), ['diagram.png 2']);
    assert.deepEqual(course.shown('page-4'), ['new in 04-m', 'other.png 4']);
  });

  it('asks for each when Canvas will not list the folder', async (t) => {
    const course = await withDiagrams(t, 3);
    const id = fileOf(course, '02-m');
    course.canvas.moveFile(id, '04-m/_files');
    course.canvas.failList('folder');

    await course.run('push');

    assert.equal(process.exitCode, 0);
    assert.equal(asked(course).filter((at) => /^\/files/.test(at)).length, 3);
    assert.equal(course.canvas.file(id).folder, '02-m/_files');
    assert.deepEqual(course.shown('page-2'), ['diagram.png 2']);
  });
});
