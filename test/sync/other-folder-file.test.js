const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * Where the binary of a file item goes when its `file_ref` was pointed at a file
 * of the same name in another module (`p8-g5-u1-push`): over the file the item
 * has, in the folder that one is in, unless something else of the course is on
 * it. No row says which binary a file was for, and an item moved with its binary
 * looks the same. The file keeps a lock somebody set, the report says where it
 * is, and the run that needs the place takes it to its own folder.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const ITEM = '08-locks/10-doc.md';
const OLD = '08-locks/_files/doc.docx';
const NEW = '03-two/_files/doc.docx';
const SECTION = 'In another folder on Canvas than here';

const category = (label) =>
  `{ "label": "${label}", "customProps": { "published": true } }\n`;
const wrapper = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\n` +
  'published: true\n---\n';
const page = (title, body) =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;
const itemRow = (course) => course.state().modules['08-locks'].items[ITEM];
const embedded = (course, ref) => course.state().files[ref].canvas_file_id;
const folderReads = (course) => course.canvas.count('GET', /\/folders\/\d+$/);
/** The files on Canvas by folder and name, the icons aside. */
const files = (course) =>
  course.canvas.fileList().filter((name) => !name.startsWith('icons/'));

/** An item on the file of its module, pushed, and then pointed at the other. */
async function pointed(t, { more = {}, locked = false } = {}) {
  const course = filesCourse(t, {
    '03-two/_category_.json': category('Two'),
    [NEW]: 'two',
    '08-locks/_category_.json': category('Locks'),
    [OLD]: 'old',
    [ITEM]: wrapper('Doc', '_files/doc.docx'),
    ...more,
  });
  await course.run('push');
  const id = itemRow(course).canvas_id;
  if (locked) course.canvas.file(id).published = false;
  course.write(ITEM, wrapper('Doc', '../03-two/_files/doc.docx'));
  return { course, id };
}

describe('a file item that goes to a file of its name in another module', () => {
  for (const locked of [false, true]) {
    const what = locked ? 'locked in Canvas' : 'open';
    it(`has its file replaced where that is, and the report says where: ${what}`, async (t) => {
      const { course, id } = await pointed(t, { locked });
      const out = await course.run('push');
      assert.equal(process.exitCode, 0, out);
      const file = course.canvas.file(itemRow(course).canvas_id);
      assert.notEqual(String(file.id), String(id));
      assert.deepEqual(files(course), [OLD], 'no second file');
      assert.equal(file.published === false, locked);
      assert.ok(
        out.includes(
          `${SECTION}\n  - ${NEW} (Canvas file ${file.id}): in ` +
            `08-locks/_files, for ${ITEM}\n`,
        ),
        out,
      );
      assert.equal(folderReads(course), 1);

      // Said once: nothing goes up in the next run.
      await course.run('sync');
      const quiet = await course.run('push');
      assert.ok(!quiet.includes(SECTION), quiet);
      assert.equal(folderReads(course), 0);
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  for (const [what, other] of [
    ['a page', page('Other', '[It](_files/doc.docx)')],
    ['another file item', wrapper('Other', '_files/doc.docx')],
  ]) {
    it(`gets a file in its own folder while ${what} shows the old one`, async (t) => {
      const { course, id } = await pointed(t, {
        more: { '08-locks/11-other.md': other },
      });
      const out = await course.run('push');
      assert.equal(process.exitCode, 0, out);
      assert.deepEqual(files(course), [NEW, OLD]);
      assert.notEqual(String(itemRow(course).canvas_id), String(id));
      assert.equal(String(course.canvas.file(id).id), String(id), 'untouched');
      assert.ok(!out.includes(SECTION), out);
      assert.equal(folderReads(course), 0);
    });
  }

  it('shares that file with a page of the other module', async (t) => {
    const { course } = await pointed(t);
    await course.run('push');
    course.write('03-two/01-page.md', page('Page', '[It](_files/doc.docx)'));
    const out = await course.run('push');
    assert.equal(process.exitCode, 0, out);
    assert.equal(course.canvas.uploads.length, 0);
    assert.equal(embedded(course, NEW), itemRow(course).canvas_id);
    assert.deepEqual(files(course), [OLD]);
  });

  it('has it moved, lock and id, when the old place is needed', async (t) => {
    const { course } = await pointed(t, { locked: true });
    await course.run('push');
    const { canvas_id: id } = itemRow(course);
    course.write('08-locks/11-page.md', page('Page', '[It](_files/doc.docx)'));
    const out = await course.run('push');
    assert.equal(process.exitCode, 0, out);
    assert.deepEqual(files(course), [NEW, OLD]);
    assert.equal(itemRow(course).canvas_id, id);
    assert.equal(course.canvas.file(id).published, false);
    const own = course.canvas.file(embedded(course, OLD));
    assert.notEqual(String(own.id), String(id));
    assert.notEqual(own.published, false, 'the new one is open');
  });

  it('is a new file there where its name is another, and the report says which', async (t) => {
    const other = '03-two/_files/other.docx';
    for (const ref of [NEW, other]) {
      const { course, id } = await pointed(t, { more: { [other]: 'two' } });
      course.write(ITEM, wrapper('Doc', `../${ref}`));
      const dry = await course.run('push', { dryRun: true });
      const out = await course.run('push');
      const now = itemRow(course).canvas_id;
      const isSame = ref === NEW;
      // The id a file had answers with the one that went over it.
      assert.equal(course.canvas.file(id)?.id === now, isSame);
      assert.deepEqual(files(course), [
        isSame ? OLD : '08-locks/_files/other.docx',
      ]);
      for (const text of [dry, out]) {
        assert.match(
          text,
          /A file item that goes to a file in another module has it in the folder on Canvas that its old file was in\. Where the two have one name, it is the same file there/,
        );
      }
    }
  });

  it('is not named when the same run moved it there', async (t) => {
    const { course } = await pointed(t, {
      more: { '08-locks/11-page.md': page('Page', 'Text') },
    });
    course.write('08-locks/11-page.md', page('Page', '[It](_files/doc.docx)'));
    const out = await course.run('push');
    assert.equal(process.exitCode, 0, out);
    assert.deepEqual(files(course), [NEW, OLD]);
    assert.ok(!out.includes(SECTION), out);
  });

  it('is locked in the request after its upload, before it is named', async (t) => {
    const { course } = await pointed(t);
    course.write(
      ITEM,
      course.read(ITEM).replace('published: true', 'published: false'),
    );
    await course.run('push');
    const sent = course.canvas
      .requests()
      .map(({ method, url }) => `${method} ${new URL(url).pathname}`);
    const upload = sent.lastIndexOf('POST /upload');
    const { canvas_id: id } = itemRow(course);
    assert.equal(sent[upload + 1], `PUT /api/v1/files/${id}`);
    assert.match(sent.at(-1), /^GET \/api\/v1\/folders\/\d+$/);
  });

  it('costs an item whose binary is in its own module no request', async (t) => {
    const { course } = await pointed(t);
    course.write(ITEM, wrapper('Doc', '_files/doc.docx'));
    course.write(OLD, 'new contents');
    const out = await course.run('push');
    assert.equal(folderReads(course), 0);
    assert.ok(!out.includes(SECTION), out);
  });
});
