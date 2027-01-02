const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A file item goes to another binary while somebody has locked the file it was
 * on in Canvas. On Canvas that lock is the publish state of the item, so it
 * reads as the item being unpublished there, while the wrapper says
 * `published: true`. A push leaves the lock on the file it was set on: the item
 * takes the state of the file it goes to. A sync takes the state of the item
 * along, writes it into the wrapper, and names the file it closed. The same goes
 * for a file somebody opened there under a wrapper that says `published: false`.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const FIRST = '01-start/_files/first.docx';
const SECOND = '01-start/_files/second.docx';
const PAGE = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';
const OTHER = '01-start/03-other.md';

const page = (...refs) =>
  '---\ntitle: Basics\npublished: true\n---\n\n' +
  `Text ${refs.map((ref) => `[x](_files/${ref}.docx)`).join(' ')}\n`;
const wrapper = (ref, { published = true, title = 'Word' } = {}) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${ref}.docx\n` +
  `published: ${published}\n---\n`;
const other = (ref, options) => wrapper(ref, { title: 'Other', ...options });

const START = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [PAGE]: page(),
  [ITEM]: wrapper('first'),
  [FIRST]: 'first',
  [SECOND]: 'second',
};

const rowOf = (course, item = ITEM) =>
  course.state().modules['01-start'].items[item];
const isOpen = (course, id) => course.canvas.file(id).published !== false;
const itemOn = (course, item = ITEM) =>
  course.canvas
    .items(course.state().modules['01-start'].canvas_module_id)
    .find(({ id }) => id === rowOf(course, item).module_item_id);
/** The requests of the last run that wrote, with what a PUT on a file said. */
const written = (course) =>
  course.canvas.writes().map(({ method, url, body }) => {
    const path = new URL(url).pathname.replace(
      /^\/api\/v1(\/courses\/\d+)?/,
      '',
    );
    const said = /^\/files\/\d+$/.test(path) && body;
    return `${method} ${path}${said ? ` ${JSON.stringify(body)}` : ''}`;
  });
const locks = (course) =>
  written(course).filter((request) => request.startsWith('PUT /files/'));

describe('the file a file item goes away from', () => {
  it('stays when a module item made in Canvas is on it', async (t) => {
    const course = filesCourse(t, START);
    await course.run('push');
    const { canvas_id: first } = rowOf(course);
    const { canvas_module_id: moduleId } = course.state().modules['01-start'];
    await fetch(
      `https://canvas.example.com/api/v1/courses/4242/modules/${moduleId}/items`,
      {
        method: 'POST',
        body: JSON.stringify({
          module_item: { type: 'File', content_id: first, title: 'Theirs' },
        }),
      },
    );
    course.write(ITEM, wrapper('second'));
    const out = await course.run('push');
    assert.ok(course.canvas.file(first), 'the other item shows it');
    assert.notEqual(rowOf(course).canvas_id, first);
    assert.doesNotMatch(out, /Orphaned on Canvas[^]*first\.docx/);
    assert.equal(process.exitCode, 0);
  });
});

/** Pushed, and then the file of the item is locked in Canvas. */
async function lockedInCanvas(t, tree = {}) {
  const course = filesCourse(t, { ...START, ...tree });
  await course.run('push');
  const { canvas_id: first, module_item_id: itemId } = rowOf(course);
  course.canvas.file(first).published = false;
  const { canvas_module_id: moduleId } = course.state().modules['01-start'];
  return { course, first, itemId, items: `/modules/${moduleId}/items` };
}

describe('a push of a file item whose file was locked in Canvas', () => {
  it('leaves the lock on the file, and the new one open', async (t) => {
    // `p4f-g8-2-push`: a page before the item comes to show the first file.
    const { course, first, itemId, items } = await lockedInCanvas(t);
    course.write(PAGE, page('first'));
    course.write(ITEM, wrapper('second'));
    const out = await course.run('push');

    const { canvas_id: second } = rowOf(course);
    // Nothing goes up for the page: the locked file has these bytes.
    assert.deepEqual(written(course), [
      'PUT /pages/7000',
      'POST /files',
      'POST /upload',
      `POST ${items}`,
      `DELETE ${items}/${itemId}`,
    ]);
    assert.ok(isOpen(course, second));
    assert.ok(!isOpen(course, first));
    assert.equal(itemOn(course).published, true);
    assert.equal(itemOn(course).content_id, second);
    assert.equal(rowOf(course).published, true);
    assert.match(
      out,
      /Locked on Canvas[^\n]*\n {2}- 01-start\/_files\/first\.docx \(Canvas file \d+\), on 01-start\/01-basics\.md\n/,
    );
    assert.match(out, /It was locked before this run/);
    assert.doesNotMatch(out, /second\.docx|marked unpublished/);
    assert.equal(process.exitCode, 0);
    assert.match(await course.run('status'), /Nothing to do/);
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    assert.match(course.read(ITEM), /^published: true$/m);
  });

  it('names the new file it closes when the old one was renamed', async (t) => {
    // Its name no longer tells the two files apart, so the item stays closed.
    const { course, first } = await lockedInCanvas(t);
    course.canvas.file(first).name = 'solutions.docx';
    course.write(ITEM, wrapper('second'));
    const out = await course.run('push');
    const { canvas_id: second } = rowOf(course);
    assert.notEqual(second, first);
    assert.ok(!isOpen(course, second));
    assert.match(
      out,
      new RegExp(
        'Locked on Canvas for an unpublished file item\\n {2}- ' +
          `01-start/_files/second\\.docx \\(Canvas file ${second}\\); ` +
          '01-start/02-word\\.md closes it\\. That item is unpublished on Canvas, and ' +
          'published here\\.\\n.*so its new file is closed as well',
      ),
    );
    assert.equal(rowOf(course).published, true);

    await course.run('sync');
    assert.match(course.read(ITEM), /^published: false$/m);
    assert.ok(!isOpen(course, second));
  });

  it('does so when the page comes after the item', async (t) => {
    // `p4f-g8-4-push`.
    const late = '01-start/04-late.md';
    const { course, first } = await lockedInCanvas(t, {
      [late]: page().replace('Basics', 'Late'),
    });
    course.write(late, page('first').replace('Basics', 'Late'));
    course.write(ITEM, wrapper('second'));
    await course.run('push');
    assert.deepEqual(locks(course), []);
    assert.ok(isOpen(course, rowOf(course).canvas_id));
    assert.ok(!isOpen(course, first));
    assert.equal(itemOn(course).published, true);
  });

  it('closes no other file item on the file it goes to', async (t) => {
    // Seed 1416 of the strict fuzz of the review of part 6.
    const { course, first } = await lockedInCanvas(t, {
      [OTHER]: other('second'),
      [PAGE]: page('first', 'second'),
    });
    const { canvas_id: second } = rowOf(course, OTHER);
    course.write(ITEM, wrapper('second'));
    const out = await course.run('push');
    assert.equal(rowOf(course).canvas_id, second);
    assert.ok(isOpen(course, second));
    assert.ok(!isOpen(course, first));
    assert.deepEqual(locks(course), []);
    assert.doesNotMatch(out, /Closed with|marked unpublished/);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('leaves a file closed that another file item closes', async (t) => {
    const { course } = await lockedInCanvas(t, {
      [OTHER]: other('second', { published: false }),
    });
    const { canvas_id: second } = rowOf(course, OTHER);
    course.write(ITEM, wrapper('second'));
    const out = await course.run('push');
    assert.equal(rowOf(course).canvas_id, second);
    assert.ok(!isOpen(course, second));
    assert.match(out, /Closed with another file item[^]*02-word\.md/i);
    assert.match(out, /03-other\.md/);
  });

  it('locks a new file straight after the upload for one that closes it', async (t) => {
    const { course } = await lockedInCanvas(t);
    course.write(ITEM, wrapper('second'));
    course.write(OTHER, other('second', { published: false }));
    const out = await course.run('push');
    const { canvas_id: second } = rowOf(course);
    assert.equal(rowOf(course, OTHER).canvas_id, second);
    const requests = written(course);
    assert.equal(
      requests[requests.indexOf('POST /upload') + 1],
      `PUT /files/${second} {"locked":true}`,
    );
    assert.deepEqual(locks(course), [`PUT /files/${second} {"locked":true}`]);
    assert.ok(!isOpen(course, second));
    assert.match(out, /Closed with another file item[^]*02-word\.md/i);
  });

  it('leaves a file closed that somebody locked as well, and names it', async (t) => {
    for (const known of [true, false]) {
      const { course } = await lockedInCanvas(t, {
        [PAGE]: known ? page('second') : page(),
      });
      const second = known
        ? course.state().files[SECOND].canvas_file_id
        : course.canvas.addFile({
            folder: '01-start/_files',
            name: 'second.docx',
            bytes: 'second',
          }).id;
      course.canvas.file(second).published = false;
      course.write(ITEM, wrapper('second'));
      const out = await course.run('push');
      assert.equal(rowOf(course).canvas_id, second);
      assert.ok(!isOpen(course, second));
      // The row of a file the state knows says that Canvas has its bytes, and a
      // download says it of the other.
      assert.deepEqual(locks(course), []);
      assert.match(
        out,
        /Locked on Canvas[^\n]*\n {2}- 01-start\/_files\/second\.docx \(Canvas file \d+\)[^\n]*02-word\.md/,
      );
      assert.match(out, /publish it in the Files area/);
      assert.equal(process.exitCode, 0);
    }
  });

  it('sends nothing while Canvas will not list the files', async (t) => {
    // Whether somebody locked a file of that name cannot be known then.
    const { course, first } = await lockedInCanvas(t);
    course.write(ITEM, wrapper('second'));
    course.canvas.failList('files');
    const out = await course.run('push');
    assert.equal(process.exitCode, 1);
    assert.match(out, /second\.docx was not uploaded/);
    assert.deepEqual(course.canvas.uploads, []);
    assert.equal(rowOf(course).canvas_id, first);
  });

  it('keeps a file without a wrapper locked under another number', async (t) => {
    const course = filesCourse(t, { ...START, '01-start/05-notes.pdf': 'v1' });
    await course.run('push');
    const row = rowOf(course, '01-start/05-notes.pdf');
    course.canvas.file(row.canvas_id).published = false;
    course.move('01-start/05-notes.pdf', '01-start/06-notes.pdf');
    await course.run('push');
    course.write('01-start/06-notes.pdf', 'v2');
    await course.run('push');
    const now = rowOf(course, '01-start/06-notes.pdf').canvas_id;
    assert.notEqual(now, row.canvas_id);
    assert.ok(!isOpen(course, now));
  });

  it('keeps the item closed when somebody renamed the file as well', async (t) => {
    const { course, first } = await lockedInCanvas(t);
    course.canvas.file(first).name = 'solutions.docx';
    course.write(ITEM, wrapper('first', { title: 'The course' }));
    await course.run('push');
    assert.ok(!isOpen(course, rowOf(course).canvas_id));
  });

  it('names the file when the new one has its name elsewhere', async (t) => {
    // Canvas has no folder in the name of an upload over a file it knows, so
    // the bytes go over the locked file.
    const MORE = '02-next/_files/first.docx';
    for (const command of ['push', 'sync']) {
      const { course, first } = await lockedInCanvas(t, {
        '02-next/_category_.json':
          '{ "label": "Next", "position": 2, "customProps": { "published": true } }\n',
        '02-next/01-more.md': page().replace('Basics', 'More'),
        [MORE]: 'another first',
      });
      course.write(
        ITEM,
        wrapper('first').replace('_files', '../02-next/_files'),
      );
      const dry = await course.run(command, { dryRun: true });
      assert.match(
        dry,
        new RegExp(
          'Locked on Canvas, and would be left locked with a file item on it\\n {2}- ' +
            `${MORE} \\(Canvas file ${first}\\); ${ITEM} would be on it`,
        ),
      );
      const out = await course.run(command);
      const { canvas_id: now } = rowOf(course);
      assert.ok(!isOpen(course, now));
      assert.match(
        out,
        new RegExp(
          'Locked on Canvas, and left locked with a file item on it\\n {2}- ' +
            `${MORE} \\(Canvas file ${now}\\); ${ITEM} is on it now`,
        ),
      );
      assert.match(out, /publish it in the Files area of the course/);
      const says = command === 'sync' ? /and here as well/ : /whatever it says/;
      assert.match(out, says);
      assert.equal(process.exitCode, 0);
      // Its lock was set there: nothing opens it, and no request locks it.
      assert.deepEqual(locks(course), []);
      if (command === 'sync') continue;
      assert.equal(rowOf(course).published, true);
      await course.run('push');
      assert.deepEqual(course.canvas.writes(), []);
    }
  });

  it('names no file twice that another file item closes', async (t) => {
    const { course } = await lockedInCanvas(t, {
      [OTHER]: other('first', { published: false }),
    });
    course.write(FIRST, 'changed');
    assert.doesNotMatch(
      await course.run('push', { dryRun: true }),
      /left locked/,
    );
    assert.doesNotMatch(await course.run('push'), /left locked/);
  });

  it('keeps the file locked when it stays on it with new contents', async (t) => {
    const { course } = await lockedInCanvas(t);
    course.write(FIRST, 'first, changed');
    const out = await course.run('push');
    assert.ok(!isOpen(course, rowOf(course).canvas_id));
    assert.match(out, /1 item unpublished on Canvas and published here/);
    assert.match(
      out,
      /left locked with a file item on it\n[^\n]*02-word\.md is on it now/,
    );
  });
});

describe('a push of an unpublished file item whose file was opened in Canvas', () => {
  /** Pushed, and then the file of the item is opened in Canvas. */
  async function openedInCanvas(t, tree = {}) {
    const course = filesCourse(t, {
      ...START,
      [ITEM]: wrapper('first', { published: false }),
      ...tree,
    });
    await course.run('push');
    const { canvas_id: first } = rowOf(course);
    course.canvas.file(first).published = true;
    return { course, first };
  }

  it('closes the file it goes to, straight after the upload', async (t) => {
    const { course } = await openedInCanvas(t);
    course.write(ITEM, wrapper('second', { published: false }));
    const out = await course.run('push');
    const { canvas_id: second } = rowOf(course);
    assert.ok(!isOpen(course, second));
    assert.equal(rowOf(course).published, false);
    assert.equal(itemOn(course).content_id, second);
    assert.deepEqual(locks(course), [`PUT /files/${second} {"locked":true}`]);
    const requests = written(course);
    assert.match(
      requests[requests.indexOf(locks(course)[0]) - 1],
      /^POST \/upload/,
    );
    assert.doesNotMatch(out, /marked published|Open on Canvas/);

    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    assert.match(course.read(ITEM), /^published: false$/m);
  });

  it('leaves the file it was on open for another file item', async (t) => {
    const { course, first } = await openedInCanvas(t);
    // The author published another item on the same file, which opened it.
    course.write(OTHER, other('first'));
    await course.run('push');
    assert.ok(isOpen(course, first));
    course.write(ITEM, wrapper('second', { published: false }));
    await course.run('push');
    assert.ok(isOpen(course, first));
    assert.ok(!isOpen(course, rowOf(course).canvas_id));
  });

  it('leaves the file open when it stays on it with new contents', async (t) => {
    const { course } = await openedInCanvas(t);
    course.write(FIRST, 'changed');
    await course.run('push');
    assert.ok(isOpen(course, rowOf(course).canvas_id));
  });

  it('closes the file it goes to when somebody renamed the old one', async (t) => {
    // Renamed in Canvas, so its name no longer tells the two files apart.
    const { course, first } = await openedInCanvas(t);
    course.canvas.file(first).name = 'solutions.docx';
    course.write(ITEM, wrapper('second', { published: false }));
    const out = await course.run('push');
    const { canvas_id: second } = rowOf(course);
    assert.notEqual(second, first);
    assert.ok(!isOpen(course, second));
    assert.equal(itemOn(course).published, false);
    assert.equal(rowOf(course).published, false);
    const requests = written(course);
    assert.equal(
      requests[requests.indexOf('POST /upload') + 1],
      `PUT /files/${second} {"locked":true}`,
    );
    assert.doesNotMatch(out, /marked published|Open on Canvas/);
    assert.equal(process.exitCode, 0);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('closes it in the request after the upload of a page', async (t) => {
    // The page comes first in the module and sends the bytes for the item.
    for (const renamed of [false, true]) {
      const { course, first } = await openedInCanvas(t);
      if (renamed) course.canvas.file(first).name = 'solutions.docx';
      course.write(ITEM, wrapper('second', { published: false }));
      course.write(PAGE, page('second'));
      await course.run('push');
      const { canvas_id: second } = rowOf(course);
      const requests = course.canvas
        .requests()
        .map(({ method, url }) => `${method} ${new URL(url).pathname}`);
      const upload = requests.indexOf('POST /upload');
      const lock = requests.indexOf(`PUT /api/v1/files/${second}`);
      assert.deepEqual(requests.slice(upload + 1, lock), []);
      assert.deepEqual(locks(course), [`PUT /files/${second} {"locked":true}`]);
      assert.ok(!isOpen(course, second));
      assert.equal(itemOn(course).published, false);
      assert.equal(rowOf(course).published, false);
    }
  });

  it('closes it at once beside an item that is published there', async (t) => {
    // The plan did not know that the two end up on one file.
    const { course, first } = await openedInCanvas(t, {
      [OTHER]: other('second'),
    });
    course.canvas.file(first).name = 'solutions.docx';
    course.write(ITEM, wrapper('second', { published: false }));
    course.write(PAGE, page('second'));
    course.write(SECOND, 'changed');
    await course.run('push');
    const { canvas_id: second } = rowOf(course);
    const requests = course.canvas
      .requests()
      .map(({ method, url }) => `${method} ${new URL(url).pathname}`);
    const upload = requests.indexOf('POST /upload');
    assert.equal(requests[upload + 1], `PUT /api/v1/files/${second}`);
    assert.deepEqual(locks(course), [`PUT /files/${second} {"locked":true}`]);
    assert.equal(rowOf(course, OTHER).canvas_id, second);
    assert.ok(!isOpen(course, second));

    // Unpublished wins, as for any two items on one file.
    await course.run('sync');
    assert.match(course.read(OTHER), /^published: false$/m);
  });

  it('leaves the file open that a page sends with new contents', async (t) => {
    // The same file, so what somebody set in Canvas stays.
    const { course } = await openedInCanvas(t, { [PAGE]: page('first') });
    course.write(FIRST, 'changed');
    await course.run('push');
    assert.ok(isOpen(course, rowOf(course).canvas_id));
    assert.deepEqual(locks(course), []);
  });

  it('closes it when no sync recorded a state of the item', async (t) => {
    const { course, first } = await openedInCanvas(t);
    const state = course.state();
    delete state.modules['01-start'].items[ITEM].published;
    course.setState(state);
    course.write(ITEM, wrapper('second', { published: false }));
    await course.run('push');
    assert.notEqual(rowOf(course).canvas_id, first);
    assert.ok(!isOpen(course, rowOf(course).canvas_id));
    assert.equal(itemOn(course).published, false);
  });

  it('closes a file that somebody locked, which no row names', async (t) => {
    const { course, first } = await openedInCanvas(t);
    course.canvas.file(first).name = 'solutions.docx';
    const { id: second } = course.canvas.addFile({
      folder: '01-start/_files',
      name: 'second.docx',
      bytes: 'second',
      published: false,
    });
    course.write(ITEM, wrapper('second', { published: false }));
    await course.run('push');
    assert.equal(rowOf(course).canvas_id, second);
    assert.ok(!isOpen(course, second));
    assert.equal(itemOn(course).published, false);
  });

  it('leaves a file of the same name in another folder as it was', async (t) => {
    // The bytes go over the file the item is on, which somebody opened.
    const { course, first } = await openedInCanvas(t, {
      '02-next/_category_.json':
        '{ "label": "Next", "position": 2, "customProps": { "published": true } }\n',
      '02-next/01-more.md': page().replace('Basics', 'More'),
      '02-next/_files/first.docx': 'another first',
    });
    const { folder_id: folder } = course.canvas.file(first);
    course.write(
      ITEM,
      wrapper('first', { published: false }).replace(
        '_files/first.docx',
        '../02-next/_files/first.docx',
      ),
    );
    await course.run('push');
    const now = course.canvas.file(rowOf(course).canvas_id);
    assert.equal(now.bytes.toString(), 'another first');
    assert.equal(now.folder_id, folder);
    assert.ok(now.published !== false);
    assert.deepEqual(locks(course), []);
  });

  it('is what a sync takes for the word of the author', async (t) => {
    const { course } = await openedInCanvas(t);
    course.write(ITEM, wrapper('second', { published: false }));
    await course.run('sync');
    assert.ok(isOpen(course, rowOf(course).canvas_id));
    assert.match(course.read(ITEM), /^published: true$/m);
  });
});

describe('a sync of a file item whose file was locked in Canvas', () => {
  it('closes the new file, and names it with the item', async (t) => {
    for (const refs of [[], ['second']]) {
      const { course } = await lockedInCanvas(t);
      course.write(ITEM, wrapper('second'));
      course.write(PAGE, page(...refs));
      const out = await course.run('sync');
      const { canvas_id: second } = rowOf(course);
      assert.ok(!isOpen(course, second));
      assert.match(course.read(ITEM), /^published: false$/m);
      const line =
        `  - ${SECOND} (Canvas file ${second})` +
        `${refs.length > 0 ? `, on ${PAGE}` : ''}; ${ITEM} closes it`;
      assert.equal(out.split(line).length, 2, 'named once');
      assert.match(out, /Locked on Canvas/);
      assert.match(out, /locked in Canvas since the last sync/);
      assert.match(out, /npx coursewright publish/);
      assert.equal(process.exitCode, 0);
      assert.match(await course.run('status'), /Nothing to do/);
    }
  });

  it('names them by the path and the file they have after a renumber', async (t) => {
    const { course, itemId } = await lockedInCanvas(t);
    // Dragged to the top in Canvas, so the same run numbers the module anew.
    course.canvas.moveItem(itemId, 1);
    course.write(ITEM, wrapper('second'));
    const out = await course.run('sync');
    const { items } = course.state().modules['01-start'];
    const [[path, { canvas_id: second }]] = Object.entries(items).filter(
      ([, row]) => row.canvas_type === 'file',
    );
    assert.notEqual(path, ITEM);
    const line = `  - ${SECOND} (Canvas file ${second}); ${path} closes it`;
    assert.equal(out.split(line).length, 2, out);
  });
});

describe('a file item that says published, on an open file', () => {
  /** Pushed, with the second file as the test has it on Canvas. */
  async function published(t, { known = true, tree = {}, lock = true } = {}) {
    const course = filesCourse(t, {
      ...START,
      [PAGE]: known ? page('second') : page(),
      ...tree,
    });
    await course.run('push');
    const second = known
      ? course.state().files[SECOND].canvas_file_id
      : course.canvas.addFile({
          folder: '01-start/_files',
          name: 'second.docx',
          bytes: 'second',
        }).id;
    if (lock) course.canvas.file(second).published = false;
    const { canvas_id: first, module_item_id: itemId } = rowOf(course);
    const { canvas_module_id: moduleId } = course.state().modules['01-start'];
    course.write(ITEM, wrapper('second'));
    return {
      course,
      first,
      second,
      itemId,
      items: `/modules/${moduleId}/items`,
    };
  }

  it('leaves the file it goes to locked when somebody locked it', async (t) => {
    for (const known of [true, false]) {
      const { course, first, second, itemId, items } = await published(t, {
        known,
      });
      const out = await course.run('push');
      // Whether a row says so or a download does: Canvas has these bytes.
      assert.equal(course.canvas.count('GET', /\/download\//), known ? 0 : 1);
      assert.deepEqual(written(course), [
        `POST ${items}`,
        `DELETE ${items}/${itemId}`,
        `DELETE /files/${first}`,
      ]);
      // The list of the files is asked for only when the state has no row.
      const lists = course.canvas.count('GET', /\/courses\/\d+\/files\?/);
      assert.equal(lists, known ? 0 : 1);
      assert.ok(!isOpen(course, second));
      assert.equal(itemOn(course).published, false);
      const on = known ? `, on ${PAGE}` : '';
      assert.match(
        out,
        new RegExp(
          'Locked on Canvas, and left locked with a file item on it\\n {2}- ' +
            `${SECOND} \\(Canvas file ${second}\\)${on}; ${ITEM} is on it now`,
        ),
      );
      assert.match(out, /unpublished on Canvas, whatever it says here/);
      assert.match(out, /publish it in the Files area/);
      assert.equal(process.exitCode, 0);

      // As the lock was set in Canvas, which a push leaves and a sync takes.
      assert.equal(rowOf(course).published, true);
      assert.match(course.read(ITEM), /^published: true$/m);
      await course.run('push');
      assert.deepEqual(course.canvas.writes(), []);
      assert.match(await course.run('sync'), /1 item marked unpublished/);
      assert.deepEqual(course.canvas.writes(), []);
      assert.match(course.read(ITEM), /^published: false$/m);
      assert.match(await course.run('status'), /Nothing to do/);
    }
  });

  it('opens it once the author publishes the file in Canvas', async (t) => {
    const { course, second } = await published(t);
    await course.run('push');
    course.canvas.file(second).published = true;
    assert.match(await course.run('status'), /Nothing to do/);
    assert.match(course.read(ITEM), /^published: true$/m);
  });

  it('says so in the wrapper under a sync', async (t) => {
    const { course, second } = await published(t);
    const out = await course.run('sync');
    assert.ok(!isOpen(course, second));
    assert.deepEqual(locks(course), []);
    assert.match(course.read(ITEM), /^published: false$/m);
    assert.equal(rowOf(course).published, false);
    assert.match(
      out,
      /left locked with a file item on it\n[^\n]*02-word\.md is on it now/,
    );
    assert.match(out, /unpublished on Canvas, and here as well/);
    assert.match(out, /Locally: 1 item marked unpublished/);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is announced by a dry run and by `status`', async (t) => {
    for (const known of [true, false]) {
      const { course, second } = await published(t, { known });
      const state = course.state();
      for (const [name, options] of [
        ['push', { dryRun: true }],
        ['sync', { dryRun: true }],
        ['status', {}],
      ]) {
        const out = await course.run(name, options);
        assert.match(
          out,
          new RegExp(
            'Locked on Canvas, and would be left locked with a file item on it\\n {2}- ' +
              `${SECOND} \\(Canvas file ${second}\\)[^\\n]*; ${ITEM} would be`,
          ),
          name,
        );
        assert.deepEqual(course.canvas.writes(), []);
        assert.deepEqual(course.state(), state);
      }
      assert.doesNotMatch(
        await course.run('pull', { dryRun: true }),
        /left locked/,
      );
    }
  });

  it('is not announced when Canvas will not list the files', async (t) => {
    const { course } = await published(t, { known: false });
    course.canvas.failList('files');
    const out = await course.run('push', { dryRun: true });
    assert.match(out, /Whether 01-start\/_files\/second\.docx is locked/);
    assert.doesNotMatch(out, /left locked/);
    assert.equal(process.exitCode, 0);
  });

  it('leaves it locked with new contents as well', async (t) => {
    const { course } = await published(t);
    course.write(SECOND, 'second, changed');
    const out = await course.run('push');
    assert.ok(!isOpen(course, rowOf(course).canvas_id));
    assert.match(
      out,
      /left locked with a file item on it\n[^\n]*02-word\.md is on it now/,
    );
  });

  it('is open when the file it goes to is', async (t) => {
    const { course, second } = await published(t, { lock: false });
    const out = await course.run('push');
    assert.equal(rowOf(course).canvas_id, second);
    assert.ok(isOpen(course, second));
    assert.deepEqual(locks(course), []);
    assert.doesNotMatch(out, /Locked on Canvas/);
  });

  it('opens a file that the item before it had closed', async (t) => {
    // The lock is that of an unpublished file item, which leaves in this run.
    const { course, second } = await published(t, {
      tree: { [OTHER]: other('second', { published: false }) },
    });
    course.write(OTHER, other('third', { published: false }));
    course.write('01-start/_files/third.docx', 'third');
    const dry = await course.run('push', { dryRun: true });
    assert.doesNotMatch(dry, /left locked/);
    const out = await course.run('push');
    assert.equal(rowOf(course).canvas_id, second);
    assert.ok(isOpen(course, second));
    assert.doesNotMatch(out, /left locked/);
  });

  it('waits for the item that leaves the file later in the run', async (t) => {
    for (const command of ['push', 'sync']) {
      const { course, second, items } = await published(t, {
        tree: { [OTHER]: other('second', { published: false }) },
      });
      const { module_item_id: closer } = rowOf(course, OTHER);
      course.remove(OTHER);
      const options = { pruneCanvas: true };
      const dry = await course.run(command, { ...options, dryRun: true });
      assert.doesNotMatch(dry, /left locked/);
      const out = await course.run(command, options);
      assert.ok(isOpen(course, second));
      assert.equal(itemOn(course).published, true);
      const requests = written(course);
      const last = `PUT ${items}/${rowOf(course).module_item_id}`;
      assert.equal(requests.at(-1), last);
      assert.ok(requests.includes(`DELETE ${items}/${closer}`));
      assert.doesNotMatch(out, /left locked|marked unpublished/);
      assert.match(course.read(ITEM), /^published: true$/m);
      assert.match(await course.run('status'), /Nothing to do/);
    }
  });

  it('leaves it locked while the item that closed it is on it', async (t) => {
    // Its file here is gone, and nothing said to delete it on Canvas.
    const { course, second } = await published(t, {
      tree: { [OTHER]: other('second', { published: false }) },
    });
    course.remove(OTHER);
    const dry = await course.run('push', { dryRun: true });
    assert.match(
      dry,
      /would be left locked with a file item on it\n[^\n]*02-word\.md would be/,
    );
    const out = await course.run('push');
    assert.ok(!isOpen(course, second));
    assert.match(
      out,
      /left locked with a file item on it\n[^\n]*02-word\.md is on it now/,
    );
    assert.equal(rowOf(course).published, true);
  });

  it('leaves it locked when Canvas refuses the delete of that item', async (t) => {
    const { course, second, items } = await published(t, {
      tree: { [OTHER]: other('second', { published: false }) },
    });
    const { module_item_id: closer } = rowOf(course, OTHER);
    course.remove(OTHER);
    course.canvas.failNext('DELETE', new RegExp(`${items}/${closer}$`));
    const out = await course.run('push', { pruneCanvas: true });
    assert.equal(process.exitCode, 1);
    assert.ok(!isOpen(course, second));
    assert.match(
      out,
      /left locked with a file item on it\n[^\n]*02-word\.md is on it now/,
    );
  });

  // Decision 26 of the plan, and no wider: the lock has to be that of an
  // unpublished file item of the course, and the item that opens the file has to
  // say `published: true` here.
  it('leaves it locked when somebody locked it under a published item that leaves', async (t) => {
    for (const command of ['push', 'sync']) {
      // The item that leaves was published at the last sync, so the lock on its
      // file is somebody's, set in Canvas since.
      const { course, second } = await published(t, {
        tree: {
          [OTHER]: other('second'),
          '01-start/_files/third.docx': 'third',
        },
      });
      course.write(OTHER, other('third'));
      const dry = await course.run(command, { dryRun: true });
      assert.match(
        dry,
        /would be left locked with a file item on it\n[^\n]*02-word\.md would be/,
      );
      const out = await course.run(command);
      assert.equal(rowOf(course).canvas_id, second, command);
      assert.ok(!isOpen(course, second), command);
      assert.equal(itemOn(course).published, false, command);
      assert.match(
        out,
        /left locked with a file item on it\n[^\n]*02-word\.md is on it now/,
        command,
      );
      assert.deepEqual(
        written(course).filter((request) => /"locked":false/.test(request)),
        [],
      );
    }
  });

  it('leaves it locked while the item that closed it is in another module', async (t) => {
    // Deleted here, in a module the run is not for: it is still on the file.
    const { course, second } = await published(t, {
      tree: {
        '02-next/_category_.json':
          '{ "label": "Next", "position": 2, "customProps": { "published": true } }\n',
        '02-next/01-other.md':
          '---\ntitle: Other\ncanvas_type: file\n' +
          'file_ref: ../01-start/_files/second.docx\npublished: false\n---\n',
      },
    });
    course.remove('02-next/01-other.md');
    const options = { module: '01-start', pruneCanvas: true };
    const out = await course.run('push', options);
    assert.equal(rowOf(course).canvas_id, second);
    assert.ok(!isOpen(course, second));
    assert.match(
      out,
      /left locked with a file item on it\n[^\n]*02-word\.md is on it now/,
    );
    assert.match(out, /02-next\/01-other\.md closes it/);
    assert.match(out, /`npx coursewright publish 01-start\/02-word\.md`/);

    // A later run that takes that item off leaves the file as it is, and that
    // run and a sync after it say so.
    const later = await course.run('push', { pruneCanvas: true });
    assert.match(
      later,
      /left locked with a file item on it\n[^\n]*02-word\.md is on it; 02-next\/01-other\.md had it locked\n/,
    );
    assert.deepEqual(written(course), ['DELETE /modules/1001/items/5002']);
    assert.ok(!isOpen(course, second));
    assert.match(await course.run('sync'), /1 item marked unpublished/);
    assert.match(course.read(ITEM), /^published: false$/m);
  });

  it('opens it when the item that closed it is gone on Canvas', async (t) => {
    // Somebody deleted the module item there, which leaves the lock it had set.
    const { course, second } = await published(t, {
      tree: { [OTHER]: other('second', { published: false }) },
    });
    course.canvas.dropItem(rowOf(course, OTHER).module_item_id);
    course.remove(OTHER);
    await course.run('push');
    assert.equal(rowOf(course).canvas_id, second);
    assert.ok(isOpen(course, second));
    assert.equal(itemOn(course).published, true);
  });

  it('is open when the author publishes another item on the file', async (t) => {
    for (const command of ['push', 'sync']) {
      const { course, second } = await published(t);
      course.write(OTHER, other('second'));
      const dry = await course.run(command, { dryRun: true });
      assert.doesNotMatch(dry, /left locked/);
      const out = await course.run(command);
      assert.ok(isOpen(course, second));
      assert.doesNotMatch(out, /left locked|marked unpublished/);
      assert.match(course.read(ITEM), /^published: true$/m);
      assert.match(await course.run('status'), /Nothing to do/);
    }
  });

  it('is marked with each other one that came to the file', async (t) => {
    const { course, second } = await published(t, {
      tree: { [OTHER]: other('first') },
    });
    course.write(OTHER, other('second'));
    const out = await course.run('sync');
    assert.ok(!isOpen(course, second));
    for (const item of [ITEM, OTHER]) {
      assert.equal(rowOf(course, item).canvas_id, second);
      assert.match(course.read(item), /^published: false$/m);
      assert.equal(rowOf(course, item).published, false);
    }
    assert.match(out, /Locally: 2 items marked unpublished/);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is open when an item gone on Canvas had closed the file, under new contents too', async (t) => {
    // New contents give the file another id, and the lock on it is the one that
    // item had set: the item that is on the file now says it is open.
    const { course } = await published(t, {
      known: false,
      tree: { [OTHER]: other('second', { published: false }) },
    });
    course.canvas.dropItem(rowOf(course, OTHER).module_item_id);
    course.write(SECOND, 'second, changed');
    const out = await course.run('sync');
    assert.ok(isOpen(course, rowOf(course).canvas_id));
    assert.doesNotMatch(out, /left locked|marked unpublished/);
    assert.match(out, /^Opened on Canvas[^\n]*\n[^\n]*02-word\.md opens it$/m);
    assert.match(course.read(ITEM), /^published: true$/m);
    assert.equal(rowOf(course).published, true);
  });

  it('leaves it locked when the author publishes the item in the same edit', async (t) => {
    // The word of the author was about the file the item was on (decision 74).
    const { course, second } = await published(t, {
      tree: { [ITEM]: wrapper('first', { published: false }) },
    });
    const out = await course.run('push');
    assert.ok(!isOpen(course, second));
    assert.match(
      out,
      /left locked with a file item on it\n[^\n]*02-word\.md is on it now/,
    );

    // Said once the item is on the file, it opens it.
    await course.run('sync');
    course.write(ITEM, wrapper('second'));
    await course.run('push');
    assert.ok(isOpen(course, second));
  });
});

describe('a sync of an unpublished file item that was opened in Canvas', () => {
  const unsaid = (ref) => wrapper(ref).replace('published: true\n', '');

  /** Pushed, opened in Canvas, and pointed at a second file, locked by hand. */
  async function opened(t, { known = true, says, tree = {} } = {}) {
    const wrap = says ?? ((ref) => wrapper(ref, { published: false }));
    const course = filesCourse(t, {
      ...START,
      [PAGE]: known ? page('second') : page(),
      [ITEM]: wrap('first'),
      ...tree,
    });
    await course.run('push');
    const { canvas_id: first, module_item_id: itemId } = rowOf(course);
    course.canvas.file(first).published = true;
    const second = known
      ? course.state().files[SECOND].canvas_file_id
      : course.canvas.addFile({
          folder: '01-start/_files',
          name: 'second.docx',
          bytes: 'second',
        }).id;
    course.canvas.file(second).published = false;
    course.write(ITEM, wrap('second'));
    const { canvas_module_id: moduleId } = course.state().modules['01-start'];
    return {
      course,
      first,
      second,
      itemId,
      items: `/modules/${moduleId}/items`,
    };
  }

  it('leaves the file it goes to locked, and the item closed', async (t) => {
    for (const known of [true, false]) {
      const { course, first, second, itemId, items } = await opened(t, {
        known,
      });
      const out = await course.run('sync');
      // Whether a row says so or a download does: Canvas has these bytes.
      assert.equal(course.canvas.count('GET', /\/download\//), known ? 0 : 1);
      assert.deepEqual(written(course), [
        `POST ${items}`,
        `DELETE ${items}/${itemId}`,
        `DELETE /files/${first}`,
      ]);
      // The list of the files is asked for only when the state has no row.
      const lists = course.canvas.count('GET', /\/courses\/\d+\/files\?/);
      assert.equal(lists, known ? 0 : 1);
      assert.ok(!isOpen(course, second));
      assert.equal(itemOn(course).published, false);
      assert.match(course.read(ITEM), /^published: false$/m);
      assert.equal(rowOf(course).published, false);
      assert.match(
        out,
        /left locked with a file item on it\n[^\n]*02-word\.md is on it now/,
      );
      assert.match(out, /unpublished on Canvas, and here as well/);
      assert.doesNotMatch(out, /marked (un)?published/);
      assert.equal(process.exitCode, 0);
      assert.match(await course.run('status'), /Nothing to do/);
    }
  });

  it('writes no key into a wrapper that has none', async (t) => {
    const { course, second } = await opened(t, { says: unsaid });
    await course.run('sync');
    assert.ok(!isOpen(course, second));
    assert.doesNotMatch(course.read(ITEM), /published/);
    assert.equal(rowOf(course).published, false);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is announced by a dry run and by `status`', async (t) => {
    const { course } = await opened(t);
    for (const [name, options] of [
      ['sync', { dryRun: true }],
      ['status', {}],
    ]) {
      const out = await course.run(name, options);
      assert.match(
        out,
        /would be left locked with a file item on it\n[^\n]*02-word\.md would be/,
      );
      assert.doesNotMatch(out, /marked published/, name);
      assert.deepEqual(course.canvas.writes(), []);
    }
  });

  it('is not sent while Canvas will not list the files', async (t) => {
    const { course, first, second } = await opened(t, { known: false });
    course.canvas.failList('files');
    await course.run('sync');
    assert.equal(process.exitCode, 1);
    assert.ok(!isOpen(course, second));
    assert.equal(rowOf(course).canvas_id, first);
  });

  it('takes the state along when another item opens the file', async (t) => {
    const { course, second } = await opened(t);
    course.write(OTHER, other('second'));
    await course.run('sync');
    assert.ok(isOpen(course, second));
    assert.match(course.read(ITEM), /^published: true$/m);
    assert.equal(rowOf(course).published, true);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('leaves the lock of an item that the run takes off the file', async (t) => {
    // Nobody published the file here, so nothing here says it is open.
    const { course, second } = await opened(t, {
      tree: {
        [OTHER]: other('second', { published: false }),
        '01-start/_files/third.docx': 'third',
      },
    });
    course.write(OTHER, other('third', { published: false }));
    const out = await course.run('sync');
    assert.ok(!isOpen(course, second));
    assert.match(
      out,
      /left locked with a file item on it\n[^\n]*02-word\.md is on it now/,
    );
    assert.match(course.read(ITEM), /^published: false$/m);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('leaves it locked when no sync recorded a state of the item', async (t) => {
    for (const published of [true, false]) {
      const { course, second } = await opened(t, {
        says: (ref) => wrapper(ref, { published }),
      });
      const state = course.state();
      delete state.modules['01-start'].items[ITEM].published;
      course.setState(state);
      const out = await course.run('sync');
      assert.ok(!isOpen(course, second));
      assert.match(
        out,
        /left locked with a file item on it\n[^\n]*02-word\.md is on it now/,
      );
      assert.match(course.read(ITEM), /^published: false$/m);
      assert.equal(rowOf(course).published, false);
      assert.match(await course.run('status'), /Nothing to do/);
    }
  });
});
