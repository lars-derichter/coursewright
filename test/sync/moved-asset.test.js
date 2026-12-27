const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { createModuleItem } = require('../../lib/canvas/modules');
const { renamePaths } = require('../../lib/sync/state');

/**
 * A file is replaced on Canvas in the folder it is in, so one that moved here
 * stays in its old folder there. A new file at its old path went up under the
 * same name into that folder, and Canvas gave the moved page the new bytes
 * (S-60 of the engine review).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title, ref = '_files/diagram.png') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n![d](${ref})\n`;
const text = (title) => `---\ntitle: ${title}\npublished: true\n---\n\nx\n`;
const wrapper = (title, ref = '_files/guide.pdf') =>
  `---\ntitle: ${title}\ncanvas_type: file\npublished: true\nfile_ref: ${ref}\n---\n`;

const TREE = {
  '01-a/01-one.md': page('One'),
  '01-a/_files/diagram.png': 'one',
  '01-a/02-other.md': text('Other'),
  '02-b/01-first.md': text('First'),
  '03-c/01-last.md': text('Last'),
};

/** Move files as `movetomodule-item` does, rows included. */
function move(course, moves) {
  const state = course.state();
  renamePaths(
    state,
    moves.map(([from, to]) => ({ from, to })),
  );
  course.setState(state);
  for (const [from, to] of moves) {
    const contents = course.read(from);
    course.remove(from);
    course.write(to, contents);
  }
}

async function movedToB(t, tree = {}) {
  const course = filesCourse(t, { ...TREE, ...tree });
  await course.run('push');
  move(course, [
    ['01-a/01-one.md', '02-b/02-one.md'],
    ['01-a/_files/diagram.png', '02-b/_files/diagram.png'],
  ]);
  await course.run('push');
  assert.deepEqual(course.shown('one'), ['one']);
  assert.ok(course.canvas.fileList().includes('01-a/_files/diagram.png'));
  return course;
}

const settles = async (course) => {
  await course.run('push');
  assert.deepEqual(course.canvas.writes(), [], 'and the push settles');
  assert.equal(process.exitCode, 0);
};

describe('a new file at the old path of a moved one', () => {
  it('leaves the moved page its own, in the folder its path mirrors', async (t) => {
    const course = await movedToB(t);
    const { canvas_file_id: id } =
      course.state().files['02-b/_files/diagram.png'];
    course.write('01-a/03-new.md', page('New'));
    course.write('01-a/_files/diagram.png', 'a new one');
    await course.run('push');

    assert.deepEqual(course.shown('one'), ['one']);
    assert.deepEqual(course.shown('new'), ['a new one']);
    assert.deepEqual(course.canvas.fileList(), [
      '01-a/_files/diagram.png',
      '02-b/_files/diagram.png',
      'icons/note.svg',
    ]);
    const row = course.state().files['02-b/_files/diagram.png'];
    assert.equal(row.canvas_file_id, id, 'a move keeps the id');
    assert.equal(row.canvas_folder_id, course.canvas.folderOf(id));
    await settles(course);
  });

  it('moves a row of moved files, each to its own folder', async (t) => {
    const course = await movedToB(t);
    // The file of page One goes on to C, and a second one takes its place in
    // B, whose own file is still in A's folder on Canvas by then.
    course.write('01-a/03-two.md', page('Two'));
    course.write('01-a/_files/diagram.png', 'two');
    await course.run('push');
    move(course, [
      ['02-b/02-one.md', '03-c/02-one.md'],
      ['02-b/_files/diagram.png', '03-c/_files/diagram.png'],
      ['01-a/03-two.md', '02-b/03-two.md'],
      ['01-a/_files/diagram.png', '02-b/_files/diagram.png'],
    ]);
    await course.run('push');
    course.write('01-a/03-three.md', page('Three'));
    course.write('01-a/_files/diagram.png', 'three');
    await course.run('push');

    assert.deepEqual(
      ['one', 'two', 'three'].map((url) => course.shown(url)),
      [['one'], ['two'], ['three']],
    );
    assert.deepEqual(course.canvas.fileList(), [
      '01-a/_files/diagram.png',
      '02-b/_files/diagram.png',
      '03-c/_files/diagram.png',
      'icons/note.svg',
    ]);
    await settles(course);
  });

  it('leaves a moved file item its own as well', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      '01-a/03-guide.md': wrapper('Guide'),
      '01-a/_files/guide.pdf': 'guide',
    });
    await course.run('push');
    move(course, [
      ['01-a/03-guide.md', '02-b/02-guide.md'],
      ['01-a/_files/guide.pdf', '02-b/_files/guide.pdf'],
    ]);
    await course.run('push');
    course.write('01-a/03-new.md', wrapper('New guide'));
    course.write('01-a/_files/guide.pdf', 'new guide');
    await course.run('push');

    const { modules } = course.state();
    const bytes = (row) => course.canvas.file(row.canvas_id).bytes.toString();
    assert.equal(bytes(modules['02-b'].items['02-b/02-guide.md']), 'guide');
    assert.equal(bytes(modules['01-a'].items['01-a/03-new.md']), 'new guide');
    await settles(course);
  });

  it('leaves a file its own that took another number when it moved', async (t) => {
    // A file without a wrapper is named on Canvas as it was when it went up,
    // `03-guide.pdf`, whatever number it has here since.
    const course = filesCourse(t, { ...TREE, '01-a/03-guide.pdf': 'guide' });
    await course.run('push');
    move(course, [['01-a/03-guide.pdf', '02-b/02-guide.pdf']]);
    await course.run('push');
    course.write('01-a/03-guide.pdf', 'new guide');
    await course.run('push');

    const { modules } = course.state();
    const bytes = (row) => course.canvas.file(row.canvas_id).bytes.toString();
    assert.equal(bytes(modules['02-b'].items['02-b/02-guide.pdf']), 'guide');
    assert.equal(
      bytes(modules['01-a'].items['01-a/03-guide.pdf']),
      'new guide',
    );
    assert.deepEqual(
      course.canvas.fileList().filter((name) => name.includes('guide')),
      ['01-a/03-guide.pdf', '02-b/02-guide.pdf'],
    );
    await settles(course);
  });

  it('keeps an unpublished file hidden while it moves', async (t) => {
    const course = await movedToB(t);
    const { canvas_file_id: id } =
      course.state().files['02-b/_files/diagram.png'];
    course.canvas.file(id).published = false;
    course.write('01-a/03-new.md', page('New'));
    course.write('01-a/_files/diagram.png', 'a new one');
    await course.run('push');
    assert.equal(course.canvas.file(id).published, false);
    assert.equal(course.canvas.file(id).bytes.toString(), 'one');
  });

  it('takes no file of somebody else out of the folder the moved one goes to', async (t) => {
    const course = await movedToB(t);
    const theirs = course.canvas.addFile({
      folder: '02-b/_files',
      name: 'diagram.png',
      bytes: 'theirs',
    });
    course.write('01-a/03-new.md', page('New'));
    course.write('01-a/_files/diagram.png', 'a new one');
    await course.run('push');
    assert.equal(course.canvas.file(theirs.id).bytes.toString(), 'theirs');
    assert.deepEqual(course.shown('one'), ['one']);
    assert.deepEqual(course.shown('new'), ['a new one']);
    // Canvas gave the moved one a name that was free, and left the name it
    // was uploaded under as it was.
    const moved = course.canvas.file(
      course.state().files['02-b/_files/diagram.png'].canvas_file_id,
    );
    assert.equal(moved.name, 'diagram-1.png');
    assert.equal(moved.filename, 'diagram.png');
    await settles(course);
  });

  it('uploads nothing while Canvas will not move the other one', async (t) => {
    const course = await movedToB(t);
    const { canvas_file_id: id } =
      course.state().files['02-b/_files/diagram.png'];
    course.canvas.failFile('PUT', id);
    course.write('01-a/03-new.md', page('New'));
    course.write('01-a/_files/diagram.png', 'a new one');
    const output = await course.run('push');
    assert.deepEqual(course.shown('one'), ['one']);
    assert.match(output, /02-b\/_files\/diagram\.png/);
    assert.equal(process.exitCode, 1);
  });
});

/**
 * A file that Canvas gave another name on its move, because one that no row
 * knows had the name there already (recorded on 25 December 2026,
 * `a2-p13-move-file`: `diagram-1.txt` for `diagram.txt`).
 */
describe('a moved file that Canvas gave another name', () => {
  const PATH = '02-b/_files/diagram.png';

  /** Page One's file as `diagram-1.png`, beside a `diagram.png` of others. */
  async function renamed(t) {
    const course = await movedToB(t);
    const theirs = course.canvas.addFile({
      folder: '02-b/_files',
      name: 'diagram.png',
      bytes: 'theirs',
    });
    course.write('01-a/03-new.md', page('New'));
    course.write('01-a/_files/diagram.png', 'a new one');
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[PATH];
    assert.equal(course.canvas.file(id).name, 'diagram-1.png');
    return { course, theirs, id };
  }
  const files = (course) =>
    course.canvas.fileList().filter((name) => name.startsWith('02-b/'));

  it('is the one its next contents go over', async (t) => {
    const { course, theirs, id } = await renamed(t);
    for (const bytes of ['one, second edition', 'one, third edition']) {
      course.write(PATH, bytes);
      await course.run('push');
      assert.equal(course.canvas.file(theirs.id).id, theirs.id);
      assert.equal(course.canvas.file(theirs.id).bytes.toString(), 'theirs');
      assert.equal(course.canvas.file(id).bytes.toString(), bytes);
      assert.deepEqual(course.shown('one'), [bytes]);
      assert.deepEqual(files(course), [
        '02-b/_files/diagram-1.png',
        '02-b/_files/diagram.png',
      ]);
      await settles(course);
    }
    assert.equal(course.state().files[PATH].canvas_name, 'diagram-1.png');
  });

  it('is deleted by a prune once nothing shows it', async (t) => {
    const { course, theirs, id } = await renamed(t);
    course.remove('02-b/02-one.md');
    course.remove(PATH);
    await course.run('push', { pruneCanvas: true });
    assert.equal(course.canvas.file(id), undefined);
    assert.ok(course.canvas.file(theirs.id));
    assert.equal(course.state().files[PATH], undefined);
  });

  it('goes up under its new name when it is renamed here', async (t) => {
    const { course, theirs } = await renamed(t);
    move(course, [[PATH, '02-b/_files/figure.png']]);
    course.write('02-b/02-one.md', page('One', '_files/figure.png'));
    course.write('02-b/_files/figure.png', 'figure');
    await course.run('push');
    assert.deepEqual(course.shown('one'), ['figure']);
    assert.ok(files(course).includes('02-b/_files/figure.png'));
    assert.equal(course.canvas.file(theirs.id).bytes.toString(), 'theirs');
    const row = course.state().files['02-b/_files/figure.png'];
    assert.equal(row.canvas_name, undefined);
  });

  it('is not replaced by a new file of that name', async (t) => {
    const { course } = await renamed(t);
    course.write('02-b/04-next.md', page('Next', '_files/diagram-1.png'));
    course.write('02-b/_files/diagram-1.png', 'next');
    await course.run('push');
    assert.deepEqual(course.shown('one'), ['one']);
    assert.deepEqual(course.shown('next'), ['next']);
    await settles(course);
  });

  /** The same for the file of a file item: `guide-1.pdf`. */
  async function renamedGuide(t) {
    const course = filesCourse(t, {
      ...TREE,
      '01-a/03-guide.md': wrapper('Guide'),
      '01-a/_files/guide.pdf': 'guide',
    });
    await course.run('push');
    move(course, [
      ['01-a/03-guide.md', '02-b/02-guide.md'],
      ['01-a/_files/guide.pdf', '02-b/_files/guide.pdf'],
    ]);
    await course.run('push');
    const theirs = course.canvas.addFile({
      folder: '02-b/_files',
      name: 'guide.pdf',
      bytes: 'theirs',
    });
    course.write('01-a/03-new.md', wrapper('New guide'));
    course.write('01-a/_files/guide.pdf', 'new guide');
    await course.run('push');
    const row = () => course.state().modules['02-b'].items['02-b/02-guide.md'];
    return { course, theirs, row };
  }

  it('is the one a file item goes over as well', async (t) => {
    const { course, theirs, row } = await renamedGuide(t);
    const { module_item_id: item } = row();
    course.write('02-b/_files/guide.pdf', 'guide, second edition');
    await course.run('push');
    assert.equal(course.canvas.file(theirs.id).id, theirs.id);
    assert.deepEqual(files(course), [
      '02-b/_files/guide-1.pdf',
      '02-b/_files/guide.pdf',
    ]);
    assert.equal(row().module_item_id, item);
    assert.equal(row().canvas_name, 'guide-1.pdf');
    assert.equal(
      course.canvas.file(row().canvas_id).bytes.toString(),
      'guide, second edition',
    );
    await settles(course);
  });

  it('is one file for a second file item on the binary', async (t) => {
    const { course, theirs, row } = await renamedGuide(t);
    course.write(
      '02-b/03-again.md',
      wrapper('Again').replace('published: true', 'published: false'),
    );
    const output = await course.run('push');
    const again = course.state().modules['02-b'].items['02-b/03-again.md'];
    assert.equal(again.canvas_id, row().canvas_id);
    assert.equal(again.canvas_name, 'guide-1.pdf');
    assert.equal(course.canvas.file(again.canvas_id).published, false);
    assert.notEqual(course.canvas.file(theirs.id).published, false);
    assert.match(output, /02-b\/02-guide\.md/, 'the run says it is closed');
  });
});

describe('a file somebody moved in the Files area', () => {
  const elsewhere = {
    '02-b/02-two.md': page('Two'),
    '02-b/_files/diagram.png': 'two',
  };

  it('is not replaced by a new one that goes up where it is now', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      ...elsewhere,
      '03-c/_files/note.txt': 'x',
      '03-c/02-note.md': page('Note', '_files/note.txt'),
    });
    await course.run('push');
    const { canvas_file_id: id } =
      course.state().files['02-b/_files/diagram.png'];
    course.canvas.moveFile(id, '03-c/_files');
    course.write('03-c/03-new.md', page('New'));
    course.write('03-c/_files/diagram.png', 'a new one');
    await course.run('push');

    assert.deepEqual(course.shown('two'), ['two']);
    assert.deepEqual(course.shown('new'), ['a new one']);
    assert.equal(course.canvas.file(id).folder, '02-b/_files');
    const asked = (each) =>
      course.canvas.count('GET', new RegExp(`/files/${each}$`));
    assert.equal(
      course.canvas.count('GET', /\/folders\/\d+\/files\b/),
      1,
      'the list of the folder says it of both files of that name',
    );
    assert.equal(asked(id), 0);
    assert.equal(
      asked(course.state().files['03-c/_files/note.txt'].canvas_file_id),
      0,
      'nothing is asked about a file of another name',
    );
    await settles(course);
  });

  it('is asked for once, and not where the run knows where it is', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      ...elsewhere,
      '03-c/_files/note.txt': 'x',
      '03-c/02-note.md': page('Note', '_files/note.txt'),
      '04-d/_files/note.txt': 'x',
      '04-d/01-note.md': page('More', '_files/note.txt'),
    });
    await course.run('push');
    const ids = ['01-a', '02-b'].map(
      (folder) =>
        course.state().files[`${folder}/_files/diagram.png`].canvas_file_id,
    );
    for (const folder of ['03-c', '04-d']) {
      course.write(`${folder}/05-new.md`, page(`New ${folder}`));
      course.write(`${folder}/_files/diagram.png`, folder);
    }
    await course.run('push');
    assert.deepEqual(
      ids.map((id) => course.canvas.count('GET', new RegExp(`/files/${id}$`))),
      [1, 1],
    );
    const sent = course.state().files['03-c/_files/diagram.png'];
    assert.equal(
      course.canvas.count('GET', new RegExp(`/files/${sent.canvas_file_id}$`)),
      0,
      'nothing is asked about a file this run sent',
    );
    await settles(course);
  });
});

/**
 * The same move made in the editor or with `git mv`, which no command writes
 * into the sync state. The image went up a second time and the page was pushed
 * again, while the old copy stayed for the sweep (S-78 of the review). In the
 * live run one commit moved a page with its image and put another image and
 * another page at the old place (`p4l-c6-push`).
 */
describe('a file moved here by hand', () => {
  const IMAGE = '01-a/_files/diagram.png';
  const THERE = '02-b/_files/diagram.png';

  /** Move files without a word to the sync state. */
  const byHand = (course, moves) => {
    for (const [from, to] of moves) {
      const contents = course.read(from);
      course.remove(from);
      course.write(to, contents);
    }
  };
  const PAGE_AND_IMAGE = [
    ['01-a/01-one.md', '02-b/02-one.md'],
    [IMAGE, THERE],
  ];
  const pushed = async (t, tree = {}) => {
    const course = filesCourse(t, { ...TREE, ...tree });
    await course.run('push');
    return { course, id: course.state().files[IMAGE].canvas_file_id };
  };
  const uploads = (course) =>
    course.canvas.count('POST', /\/folders\/\d+\/files|\/courses\/\d+\/files/);
  const pagePuts = (course) => course.canvas.count('PUT', /\/pages\//);

  it('is the same file on Canvas, and its page is not pushed again', async (t) => {
    const { course, id } = await pushed(t);
    const row = course.state().files[IMAGE];
    byHand(course, PAGE_AND_IMAGE);
    await course.run('push');

    assert.equal(uploads(course), 0);
    assert.equal(pagePuts(course), 0);
    assert.deepEqual(course.state().files, { [THERE]: row });
    assert.deepEqual(course.shown('one'), ['one']);
    assert.ok(course.canvas.file(id));
    await settles(course);
  });

  it('moves with one request when another file takes its place', async (t) => {
    const { course, id } = await pushed(t);
    byHand(course, PAGE_AND_IMAGE);
    course.write('01-a/03-new.md', page('New'));
    course.write(IMAGE, 'a new one');
    await course.run('push');

    assert.equal(course.canvas.count('PUT', new RegExp(`/files/${id}$`)), 1);
    assert.equal(uploads(course), 1, 'the new one');
    assert.deepEqual(course.shown('one'), ['one']);
    assert.deepEqual(course.shown('new'), ['a new one']);
    assert.deepEqual(course.canvas.fileList(), [
      IMAGE,
      THERE,
      'icons/note.svg',
    ]);
    assert.equal(course.state().files[THERE].canvas_file_id, id);
    await settles(course);
  });

  it('keeps the lock somebody put on it', async (t) => {
    const { course, id } = await pushed(t);
    course.canvas.file(id).published = false;
    byHand(course, PAGE_AND_IMAGE);
    course.write('01-a/03-new.md', page('New'));
    course.write(IMAGE, 'a new one');
    await course.run('push');

    assert.equal(course.state().files[THERE].canvas_file_id, id);
    assert.equal(course.canvas.file(id).published, false);
    assert.equal(uploads(course), 1, 'the new one');
  });

  it('is found by a page that was changed for it', async (t) => {
    const { course, id } = await pushed(t);
    byHand(course, [[IMAGE, '03-c/_files/diagram.png']]);
    course.write('01-a/01-one.md', page('One', '../03-c/_files/diagram.png'));
    await course.run('push');

    assert.equal(uploads(course), 0);
    assert.equal(
      course.state().files['03-c/_files/diagram.png'].canvas_file_id,
      id,
    );
    assert.deepEqual(course.shown('one'), ['one']);
    await settles(course);
  });

  it('is followed by status, which writes nothing', async (t) => {
    const { course } = await pushed(t);
    const had = course.state();
    byHand(course, PAGE_AND_IMAGE);
    await course.run('status');
    assert.deepEqual(course.state(), had);
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('leaves its page the file of that name that was there already', async (t) => {
    // Both hold the same bytes, so the page and its image read as unchanged,
    // and the page went on showing the one in the folder it had left.
    const { course } = await pushed(t, {
      '01-a/03-two.md': page('Two'),
      '02-b/03-three.md': page('Three'),
      [THERE]: 'one',
    });
    byHand(course, PAGE_AND_IMAGE.slice(0, 1));
    await course.run('push');
    course.write(IMAGE, 'another');
    await course.run('push');

    assert.deepEqual(course.shown('two'), ['another']);
    assert.deepEqual(course.shown('one'), ['one']);
    assert.deepEqual(course.shown('three'), ['one']);
    await settles(course);
  });

  // The run that follows the move re-keys the row of the page, and only a push
  // of the page itself sends the body that names the other file.
  for (const [what, between] of [
    ['a pull', (course) => course.run('pull')],
    [
      'a push for the module it left',
      (course) => course.run('push', { module: ['01-a'] }),
    ],
    [
      'a push that died as it sent the page',
      (course) => course.die('push', 1, undefined, { lost: true }),
    ],
  ]) {
    it(`leaves it that file when ${what} came before the push`, async (t) => {
      const { course } = await pushed(t, {
        '01-a/03-two.md': page('Two'),
        '02-b/03-three.md': page('Three'),
        [THERE]: 'one',
      });
      byHand(course, PAGE_AND_IMAGE.slice(0, 1));
      await between(course);
      assert.equal(pagePuts(course), 0);
      assert.match(await course.run('status'), /Canvas: .*1 item updated/);
      await course.run('push');
      assert.equal(pagePuts(course), 1);
      course.write(IMAGE, 'another');
      await course.run('push');

      assert.deepEqual(course.shown('two'), ['another']);
      assert.deepEqual(course.shown('one'), ['one']);
      await settles(course);
    });
  }

  it('pushes no page after a pull when its file moved along', async (t) => {
    const { course } = await pushed(t);
    byHand(course, PAGE_AND_IMAGE);
    await course.run('pull');
    await course.run('push');
    assert.equal(pagePuts(course), 0);
    assert.equal(uploads(course), 0);
    assert.deepEqual(course.shown('one'), ['one']);
    await settles(course);
  });

  for (const [what, tree, change] of [
    [
      'two new files of its content',
      {},
      (course) => {
        byHand(course, PAGE_AND_IMAGE);
        course.write('03-c/02-two.md', page('Two'));
        course.write('03-c/_files/diagram.png', 'one');
      },
    ],
    [
      'two files of its content that are gone',
      { '03-c/02-two.md': page('Two'), '03-c/_files/diagram.png': 'one' },
      (course) => {
        byHand(course, PAGE_AND_IMAGE);
        course.remove('03-c/02-two.md');
        course.remove('03-c/_files/diagram.png');
      },
    ],
    [
      // It would keep the old name on Canvas, for a later file to go up over.
      'a file of its content under another name',
      { '02-b/_files/diagram.png': 'other', '02-b/03-two.md': page('Two') },
      (course) => {
        course.remove(IMAGE);
        course.write('01-a/_files/schema.png', 'one');
        course.write('01-a/01-one.md', page('One', '_files/schema.png'));
      },
    ],
    [
      'a copy, with the file still at its place',
      {},
      (course) => {
        course.write('02-b/02-two.md', page('Two'));
        course.write(THERE, 'one');
      },
    ],
    [
      'other contents at its place, for the page that was there',
      {},
      (course) => {
        course.write('02-b/02-two.md', page('Two'));
        course.write(THERE, 'one');
        course.write(IMAGE, 'a new one');
      },
    ],
  ]) {
    it(`is not guessed from ${what}`, async (t) => {
      const { course, id } = await pushed(t, tree);
      change(course);
      await course.run('push');
      assert.ok(uploads(course) > 0);
      const { [IMAGE]: _, ...others } = course.state().files;
      for (const [ref, row] of Object.entries(others)) {
        assert.notEqual(row.canvas_file_id, id, ref);
      }
      assert.equal(course.canvas.count('PUT', /\/files\/\d+$/), 0);
    });
  }
});

describe('a file renamed to the name of a moved one', () => {
  it('goes up without replacing it', async (t) => {
    // A renamed binary goes up beside its old self, and that folder is where
    // the moved one still is.
    const course = await movedToB(t, {
      '01-a/03-item.md': wrapper('Item', '_files/old.png'),
      '01-a/_files/old.png': 'item',
    });
    course.remove('01-a/_files/old.png');
    course.write('01-a/_files/diagram.png', 'item');
    course.write('01-a/03-item.md', wrapper('Item', '_files/diagram.png'));
    await course.run('push');
    assert.deepEqual(course.shown('one'), ['one']);
    const row = course.state().modules['01-a'].items['01-a/03-item.md'];
    assert.equal(course.canvas.file(row.canvas_id).bytes.toString(), 'item');
  });
});

describe('a file a pull gave another name than Canvas', () => {
  it('is not replaced by a new one under the name on Canvas', async (t) => {
    // Two files slug to one name, so the pull wrote the second as `-<id>`.
    const course = filesCourse(t, TREE);
    await course.run('push');
    const { canvas_file_id: id } =
      course.state().files['01-a/_files/diagram.png'];
    const suffixed = `01-a/_files/diagram-${id}.png`;
    move(course, [['01-a/_files/diagram.png', suffixed]]);
    course.write('01-a/01-one.md', page('One', `_files/diagram-${id}.png`));
    course.write('01-a/03-new.md', page('New'));
    course.write('01-a/_files/diagram.png', 'a new one');
    await course.run('push');
    assert.deepEqual(course.shown('one'), ['one']);
    assert.deepEqual(course.shown('new'), ['a new one']);
    await settles(course);
  });
});

describe('a file item a pull gave another name than Canvas', () => {
  it('takes that name on Canvas, which reads as no change there', async (t) => {
    // The author's own guide.pdf, on no page yet, when a pull brings another.
    const course = filesCourse(t, { ...TREE, '01-a/_files/guide.pdf': 'mine' });
    await course.run('push');
    const file = course.canvas.addFile({
      folder: '01-a/_files',
      name: 'guide.pdf',
      bytes: 'theirs',
    });
    await createModuleItem(
      4242,
      course.state().modules['01-a'].canvas_module_id,
      {
        title: 'Guide',
        type: 'File',
        contentId: file.id,
      },
    );
    await course.run('pull');
    assert.equal(course.read(`01-a/_files/guide-${file.id}.pdf`), 'theirs');

    course.write('01-a/04-mine.md', wrapper('Mine'));
    await course.run('push');
    assert.deepEqual(
      course.canvas.fileList().filter((name) => name.includes('guide')),
      [`01-a/_files/guide-${file.id}.pdf`, '01-a/_files/guide.pdf'],
    );
    assert.equal(course.canvas.file(file.id).bytes.toString(), 'theirs');
    assert.doesNotMatch(await course.run('status'), /items? updated/);
    await settles(course);
  });
});

describe('a row of an older release, which names no folder', () => {
  it('is looked up, and the file moved all the same', async (t) => {
    const course = await movedToB(t);
    const state = course.state();
    delete state.files['02-b/_files/diagram.png'].canvas_folder_id;
    course.setState(state);
    course.write('01-a/03-new.md', page('New'));
    course.write('01-a/_files/diagram.png', 'a new one');
    await course.run('push');
    assert.deepEqual(course.shown('one'), ['one']);
    assert.deepEqual(course.shown('new'), ['a new one']);
    await settles(course);
  });
});

describe('two files of one name that never moved', () => {
  it('cost one question about the folder and no move', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write('02-b/02-new.md', page('New'));
    course.write('02-b/_files/diagram.png', 'b');
    await course.run('push');
    assert.equal(course.canvas.count('GET', /\/folders\//), 1);
    assert.equal(course.canvas.count('PUT', /\/files\//), 0);
    assert.deepEqual(course.shown('one'), ['one']);
  });
});
