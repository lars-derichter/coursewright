const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { filesCourse } = require('../helpers/files-course');

/**
 * A pull writes the bytes of the Canvas file an item is on into the binary its
 * wrapper names, and the author's own `file_ref` is kept as written. Not when
 * that binary is the one another Canvas file is recorded for: an author who
 * pointed the wrapper at the binary of another item, while somebody changed the
 * item in Canvas, had the bytes of the first file written over the binary of
 * the second. The next push then sent them up over the second file, for its own
 * item and for every page that shows it.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const A = '01-start/_files/a.docx';
const B = '01-start/_files/b.docx';
const FIRST = '01-start/01-first.md';
const SECOND = '01-start/02-second.md';
const PAGE = '01-start/03-page.md';

const wrapper = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${ref}\n` +
  'published: true\n---\n';
const CATEGORY = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
};
const TREE = {
  ...CATEGORY,
  [FIRST]: wrapper('First', 'a.docx'),
  [SECOND]: wrapper('Second', 'b.docx'),
  [A]: 'the bytes of a',
  [B]: 'the bytes of b',
};

const rowOf = (course, item) => course.state().modules['01-start'].items[item];
const refIn = (course, item) => /^file_ref: (.+)$/m.exec(course.read(item))[1];

/** The first item's file renamed in Canvas, and its wrapper pointed at B here. */
async function retargeted(t, tree = TREE) {
  const course = filesCourse(t, tree);
  await course.run('push');
  const first = rowOf(course, FIRST).canvas_id;
  course.canvas.file(first).name = 'renamed.docx';
  course.write(FIRST, wrapper('First', 'b.docx'));
  return { course, first };
}

describe('a pull for a wrapper pointed at the binary of another file', () => {
  it('leaves that binary as it is and brings the file down beside it', async (t) => {
    const { course, first } = await retargeted(t);
    const second = rowOf(course, SECOND).canvas_id;
    const out = await course.run('pull');
    assert.equal(process.exitCode, 0, out);
    assert.equal(course.read(B), 'the bytes of b');
    // The item is the Canvas file it was, under the name it has there.
    assert.equal(rowOf(course, FIRST).canvas_id, first);
    assert.equal(refIn(course, FIRST), '_files/renamed.docx');
    assert.equal(course.read('01-start/_files/renamed.docx'), 'the bytes of a');

    // And a push after it sends nothing over the other file.
    await course.run('push');
    assert.equal(course.canvas.file(second).bytes.toString(), 'the bytes of b');
    assert.equal(course.canvas.file(first).bytes.toString(), 'the bytes of a');
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('leaves the binary of a page alone as well', async (t) => {
    // No second file item: the binary is one a page shows, which has a row.
    const { course, first } = await retargeted(t, {
      ...CATEGORY,
      [FIRST]: wrapper('First', 'a.docx'),
      [PAGE]: '---\ntitle: Page\n---\n\n[b](_files/b.docx)\n',
      [A]: 'the bytes of a',
      [B]: 'the bytes of b',
    });
    const shown = course.state().files[B].canvas_file_id;
    const out = await course.run('pull');
    assert.equal(process.exitCode, 0, out);
    assert.equal(course.read(B), 'the bytes of b');
    assert.equal(refIn(course, FIRST), '_files/renamed.docx');
    await course.run('push');
    assert.equal(course.canvas.file(shown).bytes.toString(), 'the bytes of b');
    assert.equal(course.canvas.file(first).bytes.toString(), 'the bytes of a');
  });

  it('does the same under a sync that Canvas wins', async (t) => {
    const { course } = await retargeted(t);
    const out = await course.run('sync', { conflict: 'canvas' });
    assert.equal(process.exitCode, 0, out);
    assert.equal(course.read(B), 'the bytes of b');
    assert.equal(refIn(course, FIRST), '_files/renamed.docx');
  });
});

/** The ids of the files the last command downloaded, in order. */
const downloadsOf = (course) =>
  course.canvas
    .requests()
    .map((call) => /\/download\/(\d+)/.exec(call.url)?.[1])
    .filter(Boolean);

describe('a pull for two wrappers on one binary and one Canvas file', () => {
  /** Both pushed, and new bytes in Canvas under the id the file had. */
  async function changedInCanvas(t, more = {}) {
    const course = filesCourse(t, {
      ...CATEGORY,
      [FIRST]: wrapper('First', 'a.docx'),
      [SECOND]: wrapper('Second', 'a.docx'),
      [A]: 'the bytes of a',
      ...more,
    });
    await course.run('push');
    const id = rowOf(course, FIRST).canvas_id;
    assert.equal(rowOf(course, SECOND).canvas_id, id);
    const file = course.canvas.file(id);
    file.bytes = Buffer.from('new in Canvas');
    file.size = file.bytes.length;
    file.modified_at = new Date(Date.now() + 60000).toISOString();
    return { course, id, file };
  }

  for (const command of ['pull', 'sync']) {
    it(`brings the new bytes down once and settles both, on a ${command}`, async (t) => {
      const { course, id } = await changedInCanvas(t);
      const out = await course.run(command);
      assert.equal(process.exitCode, 0, out);
      assert.doesNotMatch(out, /changed on disk/);
      assert.equal(course.read(A), 'new in Canvas');
      assert.deepEqual(downloadsOf(course), [String(id)]);
      assert.equal(refIn(course, FIRST), '_files/a.docx');
      assert.equal(refIn(course, SECOND), '_files/a.docx');
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('brings the file down once for two items the course has not yet', async (t) => {
    const { course, id } = await changedInCanvas(t);
    course.setState({ ...course.state(), modules: {}, files: {} });
    course.remove('01-start');
    const out = await course.run('pull');
    assert.equal(process.exitCode, 0, out);
    assert.deepEqual(downloadsOf(course), [String(id)]);
    const items = course.entries('01-start').filter((e) => e.endsWith('.md'));
    assert.equal(items.length, 2);
    for (const item of items) {
      assert.equal(refIn(course, `01-start/${item}`), '_files/a.docx');
    }
    assert.deepEqual(course.entries('01-start/_files'), ['a.docx']);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('still leaves a wrapper the author saved meanwhile', async (t) => {
    const { course } = await changedInCanvas(t);
    const mine = wrapper('Mine now', 'a.docx');
    // Saved while the first one's bytes come down.
    const live = global.fetch;
    mock.method(global, 'fetch', (url, init) => {
      if (String(url).includes('/download/')) course.write(SECOND, mine);
      return live(url, init);
    });
    const out = await course.run('pull');
    assert.match(out, /02-second\.md changed on disk after this run read it/);
    assert.equal(course.read(SECOND), mine);
    assert.equal(process.exitCode, 1);
  });

  it('still leaves a binary the author saved after the first was written', async (t) => {
    const { course } = await changedInCanvas(t);
    const rename = fs.renameSync;
    mock.method(fs, 'renameSync', (from, to) => {
      rename(from, to);
      if (to.endsWith('a.docx')) fs.writeFileSync(to, 'saved by the author');
    });
    const out = await course.run('pull');
    assert.match(out, /02-second\.md changed on disk after this run read it/);
    assert.equal(course.read(A), 'saved by the author');
    assert.equal(process.exitCode, 1);
  });
});

describe('a pull for a wrapper whose `file_ref` is its own', () => {
  it('keeps a ref the author moved to a binary nobody else has', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const first = rowOf(course, FIRST).canvas_id;
    course.canvas.file(first).name = 'renamed.docx';
    course.write('01-start/_files/own.docx', 'the bytes of a');
    course.write(FIRST, wrapper('First', 'own.docx'));
    await course.run('pull');
    assert.equal(refIn(course, FIRST), '_files/own.docx');
    assert.equal(course.read('01-start/_files/own.docx'), 'the bytes of a');
    assert.equal(course.has('01-start/_files/renamed.docx'), false);
  });

  it('keeps the ref of two items that are on one Canvas file', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      [SECOND]: wrapper('Second', 'a.docx'),
    });
    await course.run('push');
    const first = rowOf(course, FIRST).canvas_id;
    assert.equal(rowOf(course, SECOND).canvas_id, first);
    const file = course.canvas.file(first);
    file.bytes = Buffer.from('new in Canvas');
    file.size = file.bytes.length;
    file.modified_at = new Date(Date.now() + 60000).toISOString();
    const out = await course.run('pull');
    assert.equal(process.exitCode, 0, out);
    assert.equal(course.read(A), 'new in Canvas');
    assert.equal(refIn(course, FIRST), '_files/a.docx');
    assert.equal(refIn(course, SECOND), '_files/a.docx');
    assert.deepEqual(course.entries('01-start/_files'), ['a.docx', 'b.docx']);
  });

  it('keeps a ref that is where the file would come down anyway', async (t) => {
    // Two items for one binary on two Canvas files, after a rename there
    // (`renamed-file-pair.test.js`). The second one's file has the name of the
    // binary, in the folder of the wrapper: the ref is Canvas's own place.
    const course = filesCourse(t, {
      ...CATEGORY,
      ...{ [A]: 'the bytes of a' },
    });
    course.write(FIRST, wrapper('First', 'a.docx'));
    await course.run('push');
    const first = rowOf(course, FIRST).canvas_id;
    course.canvas.file(first).name = 'renamed.docx';
    course.write(SECOND, wrapper('Second', 'a.docx'));
    await course.run('push');
    const second = rowOf(course, SECOND).canvas_id;
    assert.notEqual(second, first);
    const file = course.canvas.file(second);
    file.bytes = Buffer.from('new in Canvas');
    file.size = file.bytes.length;
    file.modified_at = new Date(Date.now() + 60000).toISOString();
    await course.run('pull');
    assert.equal(refIn(course, SECOND), '_files/a.docx');
    assert.equal(course.read(A), 'new in Canvas');
    // And the first one's file, which the same pull reads as renamed, comes
    // down beside it under that name: two files there, two here.
    assert.equal(refIn(course, FIRST), '_files/renamed.docx');
    assert.equal(course.read('01-start/_files/renamed.docx'), 'the bytes of a');
    assert.deepEqual(course.entries('01-start/_files'), [
      'a.docx',
      'renamed.docx',
    ]);
  });

  it('keeps the ref when the file was replaced in Canvas, with a new id', async (t) => {
    // A page shows the binary too, so the state has a row for it under the id
    // that the upload in Canvas replaced.
    const course = filesCourse(t, {
      ...CATEGORY,
      [FIRST]: wrapper('First', 'a.docx'),
      [PAGE]: '---\ntitle: Page\n---\n\n[a](_files/a.docx)\n',
      [A]: 'the bytes of a',
    });
    await course.run('push');
    const first = rowOf(course, FIRST).canvas_id;
    const old = course.canvas.file(first);
    const now = course.canvas.addFile({
      name: old.name,
      folder: old.folder,
      bytes: 'replaced in Canvas',
    });
    course.canvas.replaceFile(first, now.id);
    course.canvas.repointFile(first, now.id);
    const out = await course.run('pull');
    assert.equal(process.exitCode, 0, out);
    assert.equal(refIn(course, FIRST), '_files/a.docx');
    assert.equal(course.read(A), 'replaced in Canvas');
    assert.equal(course.has(`01-start/_files/a-${now.id}.docx`), false);
  });
});
