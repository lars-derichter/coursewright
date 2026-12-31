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
const perKind = (paths) => ({
  files: paths.filter((at) => at.startsWith('/files/')).length,
  folders: paths.filter((at) => at.startsWith('/folders/')).length,
});
/** Put this many other files in a folder on Canvas. */
function fill(course, folder, count) {
  for (let n = 1; n <= count; n += 1) {
    course.canvas.addFile({ folder, name: `filler-${n}.txt`, bytes: 'x' });
  }
}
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

  // Requests for the files of that name by the size of the folder: the list has
  // a hundred files a page, so it is read where it takes fewer pages than there
  // are files to ask for. Where the course has more than one page of files, the
  // pages of the folder are read once all the same, for a file somebody locked
  // there (`filesInPlace`): the list is one for the two questions.
  for (const [count, size, asks] of [
    [1, 30, { files: 1, folders: 0 }],
    [1, 300, { files: 1, folders: 3 }],
    [1, 3000, { files: 1, folders: 30 }],
    [2, 30, { files: 0, folders: 1 }],
    [2, 300, { files: 2, folders: 3 }],
    [2, 3000, { files: 2, folders: 30 }],
    [40, 30, { files: 0, folders: 1 }],
    [40, 300, { files: 0, folders: 3 }],
    [40, 3000, { files: 0, folders: 30 }],
    [40, 4000, { files: 40, folders: 40 }],
  ]) {
    it(`asks for the cheaper of ${count} files and a folder of ${size}`, async (t) => {
      const course = await withDiagrams(t, count);
      const folder = `${number(count + 1)}-m/_files`;
      // One of them is `other.png`.
      fill(course, folder, size - 1);
      await course.run('push');
      assert.deepEqual(perKind(asked(course)), asks);
      assert.equal(
        course.shown(`page-${count + 1}`)[0],
        `new in ${folder.slice(0, 4)}`,
      );
    });
  }

  for (const [size, asks] of [
    [30, { files: 0, folders: 2 }],
    // And the list of the folder, for a locked file with the name of here.
    [4000, { files: 40, folders: 41 }],
  ]) {
    it(`asks how many files are in a folder of ${size} it has by its id`, async (t) => {
      // Somebody renamed the file in Canvas, and new bytes go over it: under the
      // name it has here, so in that folder nothing else may have that one.
      const course = await withDiagrams(t, 41, 0);
      const id = fileOf(course, '41-m');
      course.canvas.file(id).name = 'theirs.png';
      fill(course, '41-m/_files', size - 1);
      course.write('41-m/_files/diagram.png', 'newer');
      await course.run('push');
      assert.deepEqual(perKind(asked(course).slice(1)), asks);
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

describe('A preview of an upload to a folder the run is to make', () => {
  const category = (label, position) =>
    `${JSON.stringify({ label, position, customProps: { published: true } })}\n`;

  /**
   * A module that got another number, whose files a run moves to a folder of
   * that name, and a file that is new in it under a name other modules have.
   */
  async function renumbered(t) {
    const tree = {};
    for (const n of [1, 2, 3, 4]) {
      const refs = n === 1 ? ['diagram.png'] : ['diagram.png', 'extra.png'];
      tree[`0${n}-m/_category_.json`] = category(`M${n}`, n);
      tree[`0${n}-m/01-page.md`] = page(refs).replace('Page', `Page ${n}`);
      for (const ref of refs) tree[`0${n}-m/_files/${ref}`] = `${ref} ${n}`;
    }
    const course = filesCourse(t, tree);
    await course.run('push');
    assert.equal(process.exitCode, 0);

    course.move('01-m', '09-m');
    course.setState(
      JSON.parse(JSON.stringify(course.state()).replaceAll('01-m', '09-m')),
    );
    course.write(
      '09-m/01-page.md',
      page(['diagram.png', 'extra.png']).replace('Page', 'Page 1'),
    );
    course.write('09-m/_files/extra.png', 'extra.png 9');
    // A new module takes its place, so the folder of that name stays.
    course.write('01-m/_category_.json', category('New', 1));
    course.write(
      '01-m/01-page.md',
      page(['diagram.png']).replace('Page', 'Page 10'),
    );
    course.write('01-m/_files/diagram.png', 'diagram.png new');
    return course;
  }
  /** The files and folders a command asked Canvas for, by their address. */
  const addresses = (course) =>
    course.canvas
      .requests()
      .map(({ url }) =>
        decodeURIComponent(new URL(url).pathname).replace('/api/v1', ''),
      )
      .filter((at) => /^\/(?:files|folders)\//.test(at));

  for (const [command, options] of [
    ['status', {}],
    ['push', { dryRun: true }],
  ]) {
    const name = options.dryRun ? `${command} --dry-run` : command;

    it(`asks Canvas for no folder of its own making in ${name}`, async (t) => {
      const course = await renumbered(t);

      await course.run(command, options);

      const previewed = addresses(course);
      assert.deepEqual(
        previewed.filter(
          (at) => !/^\/(?:files|folders)\/\d+(?:\/files)?$/.test(at),
        ),
        [],
      );
      // And nothing that the run does not ask for.
      await course.run('push');
      assert.equal(process.exitCode, 0);
      const run = addresses(course);
      assert.deepEqual(
        previewed.filter((at) => !run.includes(at)),
        [],
      );
    });
  }
});
