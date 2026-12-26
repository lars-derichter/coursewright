const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A file item goes to another binary while somebody has locked the file it was
 * on in Canvas. On Canvas that lock is the publish state of the item, so it
 * reads as the item being unpublished there, while the wrapper says
 * `published: true`. A push leaves the lock on the file it was set on: the item
 * takes the state of the file it goes to. A sync takes the state of the item
 * along, writes it into the wrapper, and names the file it closed.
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
    assert.deepEqual(written(course), [
      'POST /files',
      'POST /upload',
      `PUT /files/${first} {"locked":true}`,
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

  it('does so when the page comes after the item', async (t) => {
    // `p4f-g8-4-push`.
    const late = '01-start/04-late.md';
    const { course, first } = await lockedInCanvas(t, {
      [late]: page().replace('Basics', 'Late'),
    });
    course.write(late, page('first').replace('Basics', 'Late'));
    course.write(ITEM, wrapper('second'));
    await course.run('push');
    assert.deepEqual(locks(course), [`PUT /files/${first} {"locked":true}`]);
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
      assert.deepEqual(locks(course), [`PUT /files/${second} {"locked":true}`]);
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

  it('keeps the file locked when it stays on it with new contents', async (t) => {
    const { course } = await lockedInCanvas(t);
    course.write(FIRST, 'first, changed');
    const out = await course.run('push');
    assert.ok(!isOpen(course, rowOf(course).canvas_id));
    assert.match(out, /1 item marked unpublished/);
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
});
