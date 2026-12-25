const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * Two files with one name in one module (S-08 of the engine review). Every
 * upload of a module went into the one Canvas folder named after it, where
 * Canvas keeps one file per name: the second upload replaced the first, and
 * the first one's id answered with the second one's bytes from then on.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title, ref) => `---\ntitle: ${title}\n---\n\n![d](${ref})\n`;
const wrapper = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\n---\n`;

const TWO_PAGES = {
  '03-week/01-theory/01-one.md': page('One', '_files/diagram.png'),
  '03-week/01-theory/_files/diagram.png': 'theory',
  '03-week/02-labs/01-two.md': page('Two', '_files/diagram.png'),
  '03-week/02-labs/_files/diagram.png': 'labs',
};

describe('two files with one name in one module', () => {
  it('stay two files when two pages embed them', async (t) => {
    const course = filesCourse(t, TWO_PAGES);
    await course.run('push');
    assert.equal(process.exitCode, 0);
    assert.deepEqual(course.shown('one'), ['theory']);
    assert.deepEqual(course.shown('two'), ['labs']);

    await course.run('push');
    assert.deepEqual(course.canvas.writes(), [], 'and the push settles');
  });

  it('stay two files when they are file items, bare or behind a wrapper', async (t) => {
    const course = filesCourse(t, {
      '03-week/01-theory/01-guide.md': wrapper('Guide', '_files/guide.pdf'),
      '03-week/01-theory/_files/guide.pdf': 'theory',
      '03-week/02-labs/01-guide.md': wrapper('Lab guide', '_files/guide.pdf'),
      '03-week/02-labs/_files/guide.pdf': 'labs',
      '03-week/03-extra/01-notes.pdf': 'extra',
      '03-week/04-more/01-notes.pdf': 'more',
    });
    await course.run('push');
    const { items } = course.state().modules['03-week'];
    assert.deepEqual(
      Object.entries(items)
        .filter(([, row]) => row.canvas_type === 'file')
        .map(([key, row]) => [
          key,
          course.canvas.file(row.canvas_id).bytes.toString(),
        ]),
      [
        ['03-week/01-theory/01-guide.md', 'theory'],
        ['03-week/02-labs/01-guide.md', 'labs'],
        ['03-week/03-extra/01-notes.pdf', 'extra'],
        ['03-week/04-more/01-notes.pdf', 'more'],
      ],
    );
  });

  it('go into the folder on Canvas that they are in here', async (t) => {
    const course = filesCourse(t, {
      ...TWO_PAGES,
      '03-week/03-top.md': page('Top', '_files/diagram.png'),
      '03-week/_files/diagram.png': 'top',
      '03-week/04-shared.md': wrapper('Shared', '../_files/logo.png'),
      '_files/logo.png': 'logo',
    });
    await course.run('push');
    assert.deepEqual(course.canvas.fileList(), [
      '03-week/01-theory/_files/diagram.png',
      '03-week/02-labs/_files/diagram.png',
      '03-week/_files/diagram.png',
      'icons/note.svg',
      'shared/logo.png',
    ]);
  });

  it('are one file on Canvas when a page and a file item name one file', async (t) => {
    const course = filesCourse(t, {
      '03-week/01-theory/01-one.md': page('One', '_files/diagram.png'),
      '03-week/01-theory/02-item.md': wrapper('Item', '_files/diagram.png'),
      '03-week/01-theory/_files/diagram.png': 'theory',
    });
    await course.run('push');
    const row =
      course.state().modules['03-week'].items['03-week/01-theory/02-item.md'];
    assert.equal(
      course.state().files['03-week/01-theory/_files/diagram.png']
        .canvas_file_id,
      row.canvas_id,
    );
  });
});

/** The state a release up to 2.0.0-beta.1 left: no row names a folder. */
function asOlderRelease(course, files = {}) {
  const state = course.state();
  for (const [ref, row] of Object.entries(state.files)) {
    delete row.canvas_folder_id;
    Object.assign(row, files[ref]);
  }
  course.setState(state);
}

describe('a file an older release put in the module folder', () => {
  const REF = '03-week/01-theory/_files/diagram.png';

  /** One page and its image, which Canvas holds in `03-week`. */
  async function olderCourse(t, extra = {}) {
    const course = filesCourse(t, {
      '03-week/01-theory/01-one.md': page('One', '_files/diagram.png'),
      [REF]: 'theory',
      ...extra,
    });
    await course.run('push');
    // The same file, where that release uploaded it.
    course.canvas.moveFile(course.state().files[REF].canvas_file_id, '03-week');
    asOlderRelease(course);
    return course;
  }

  it('is not uploaded again while it has not changed', async (t) => {
    const course = await olderCourse(t);
    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);

    course.write(
      '03-week/01-theory/01-one.md',
      page('One', '_files/diagram.png') + '\nMore.\n',
    );
    await course.run('push');
    assert.deepEqual(course.canvas.uploads, []);
  });

  it('is replaced where it is when it changes, so its old id keeps working', async (t) => {
    const course = await olderCourse(t);
    const { canvas_file_id: before } = course.state().files[REF];
    course.write(REF, 'redrawn');
    await course.run('push');

    assert.deepEqual(
      course.canvas.uploads.map(({ folder, name }) => `${folder}/${name}`),
      ['03-week/diagram.png'],
    );
    assert.equal(course.canvas.file(before).bytes.toString(), 'redrawn');
    assert.deepEqual(course.shown('one'), ['redrawn']);
  });

  it('does not lose its place to a new file of that name', async (t) => {
    const course = await olderCourse(t);
    course.write('03-week/02-top.md', page('Top', '_files/diagram.png'));
    course.write('03-week/_files/diagram.png', 'top');
    await course.run('push');
    assert.deepEqual(course.shown('one'), ['theory']);
    assert.deepEqual(course.shown('top'), ['top']);
  });

  it('is one file two rows name when the bytes were the same, until one changes', async (t) => {
    const LABS = '03-week/02-labs/_files/diagram.png';
    const course = await olderCourse(t, {
      '03-week/02-labs/01-two.md': page('Two', '_files/diagram.png'),
      [LABS]: 'theory',
    });
    const { canvas_file_id: id } = course.state().files[REF];
    const old = course.state().files[LABS].canvas_file_id;
    const two = course.canvas.page('two');
    two.body = two.body.replaceAll(old, id);
    asOlderRelease(course, { [LABS]: { canvas_file_id: id } });
    await course.run('push');
    assert.deepEqual(course.canvas.uploads, []);

    course.write(LABS, 'labs');
    await course.run('push');
    assert.deepEqual(course.shown('one'), ['theory']);
    assert.deepEqual(course.shown('two'), ['labs']);
  });
});

describe('two file items an older release let overwrite each other', () => {
  it('are both right after a push of the one that lost its file', async (t) => {
    // The way out the changelog gives. Canvas repointed the item at the file
    // that replaced its own.
    const GUIDE = '03-week/01-theory/01-guide.md';
    const course = filesCourse(t, {
      [GUIDE]: wrapper('Guide', '_files/guide.pdf'),
      '03-week/01-theory/_files/guide.pdf': 'theory',
      '03-week/02-labs/01-guide.md': wrapper('Lab guide', '_files/guide.pdf'),
      '03-week/02-labs/_files/guide.pdf': 'labs',
    });
    await course.run('push');
    const { canvas_module_id: moduleId, items } =
      course.state().modules['03-week'];
    const lost = items[GUIDE];
    const kept = items['03-week/02-labs/01-guide.md'];
    course.canvas.replaceFile(lost.canvas_id, kept.canvas_id);
    course.canvas.repointItem(lost.module_item_id, kept.canvas_id);

    course.write(GUIDE, wrapper('Guide 1', '_files/guide.pdf'));
    await course.run('push');

    assert.equal(process.exitCode, 0);
    assert.deepEqual(
      course.canvas
        .items(moduleId)
        .filter((item) => item.type === 'File')
        .map((item) => [
          item.title,
          course.canvas.file(item.content_id).bytes.toString(),
        ]),
      [
        ['Guide 1', 'theory'],
        ['Lab guide', 'labs'],
      ],
    );
  });
});

describe('a row whose file on Canvas became another row’s', () => {
  it('takes no other file with it when it is pruned', async (t) => {
    // The old id answers with the file that replaced it, so a delete by that
    // id is a delete of the other page's image.
    const course = filesCourse(t, TWO_PAGES);
    await course.run('push');
    const { files } = course.state();
    const [one, two] = Object.values(files).map((row) => row.canvas_file_id);
    course.canvas.replaceFile(one, two);

    course.remove('03-week/01-theory');
    await course.run('push', { pruneCanvas: true });
    assert.deepEqual(course.shown('two'), ['labs']);
    assert.deepEqual(Object.keys(course.state().files), [
      '03-week/02-labs/_files/diagram.png',
    ]);
  });
});
