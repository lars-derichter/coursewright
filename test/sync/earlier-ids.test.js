const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const {
  buildFileMap,
  buildLinkMap,
  settleFileAddresses,
} = require('../../lib/convert/link-resolver');
const { currentIds, firstIds } = require('../../lib/project/earlier-ids');

const page = (title, body, type = 'page') =>
  `---\ntitle: ${title}\ncanvas_type: ${type}\npublished: true\n---\n\n${body}\n`;
const wrapper = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${ref}\npublished: true\n---\n`;

const GUIDE = '01-intro/01-guide.md';
const PDF = '01-intro/_files/guide.pdf';
const TASK = '01-intro/02-task.md';
const DIAGRAM = '01-intro/_files/diagram.png';

const requested = (course) =>
  course.canvas
    .requests()
    .map(({ method, url }) => `${method} ${new URL(url).pathname}`);

/** A regenerated PDF behind a file item that an assignment links. */
async function regenerated(t, type = 'assignment') {
  const course = filesCourse(t, {
    [GUIDE]: wrapper('Guide', 'guide.pdf'),
    [PDF]: 'first edition',
    [TASK]: page('Task', 'Read the [guide](01-guide.md) first.', type),
  });
  await course.run('push');
  const { canvas_id: first } = course.state().modules['01-intro'].items[GUIDE];
  course.write(PDF, 'second edition');
  await course.run('push');
  const row = course.state().modules['01-intro'].items[GUIDE];
  assert.notEqual(row.canvas_id, first);
  return { course, first, row };
}

describe('a page that shows a file which was replaced', () => {
  it('keeps the id the file had on the row of the file item', async (t) => {
    const { first, row } = await regenerated(t);
    assert.deepEqual(row.earlier_ids, [first]);
  });

  it('leaves an assignment that links the file unchanged', async (t) => {
    const { course } = await regenerated(t);
    const before = course.read(TASK);
    await course.run('sync');
    assert.equal(course.read(TASK), before);
    assert.deepEqual(course.canvas.writes(), []);

    // The new body is on record, so the next run has nothing to weigh.
    const settled = course.state();
    await course.run('sync');
    assert.deepEqual(course.state(), settled);
  });

  it('leaves a page saved without a change unchanged', async (t) => {
    const { course } = await regenerated(t, 'page');
    const before = course.read(TASK);
    course.canvas.editPage('task');
    await course.run('sync');
    assert.equal(course.read(TASK), before);
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('asks Canvas nothing it did not ask before', async (t) => {
    const { course } = await regenerated(t);
    await course.run('sync');
    const again = requested(course);
    await course.run('status');
    assert.deepEqual(requested(course), again);
    assert.equal(course.canvas.count('GET', /\/files\/\d+$/), 1);
  });

  it('writes the link as before when the page changed for another reason', async (t) => {
    const { course } = await regenerated(t);
    const { canvas_id: id } = course.state().modules['01-intro'].items[TASK];
    const { description } = course.canvas.assignment(id);
    course.canvas.editAssignment(id, {
      description: `${description}<p>And hand it in.</p>`,
    });
    await course.run('sync');
    assert.match(course.read(TASK), /\[guide\]\(\.?\/?01-guide\.md\)/);
    assert.match(course.read(TASK), /And hand it in\./);
  });

  it('collects the ids over several replacements, the oldest first', async (t) => {
    const { course, first, row } = await regenerated(t);
    course.write(PDF, 'third edition');
    await course.run('push');
    const third = course.state().modules['01-intro'].items[GUIDE];
    assert.deepEqual(third.earlier_ids, [first, row.canvas_id]);
    const before = course.read(TASK);
    await course.run('sync');
    assert.equal(course.read(TASK), before);
  });
});

/** A page that names an embedded file by the address it had at first. */
async function addressed(t) {
  const course = filesCourse(t, {
    '01-intro/01-shows.md': page('Shows', '![d](_files/diagram.png)'),
    [DIAGRAM]: 'first',
  });
  await course.run('push');
  const { canvas_file_id: first } = course.state().files[DIAGRAM];
  course.write(
    '01-intro/02-names.md',
    page('Names', `![d](/courses/4242/files/${first}/preview)`),
  );
  course.write(DIAGRAM, 'second');
  await course.run('push');
  const row = course.state().files[DIAGRAM];
  assert.notEqual(row.canvas_file_id, first);
  return { course, first, row };
}

describe('an address with an id the file had before', () => {
  it('keeps an embedded file from the prune', async (t) => {
    const { course, first, row } = await addressed(t);
    assert.deepEqual(row.earlier_ids, [first]);
    course.write('01-intro/01-shows.md', page('Shows', 'Nothing.'));
    const output = await course.run('push', { pruneCanvas: true });
    assert.doesNotMatch(output, /Orphaned on Canvas/);
    assert.ok(course.canvas.file(row.canvas_file_id));
    assert.equal(course.shown('names')[0], 'second');
  });

  it('keeps the file of a file item from the prune of the item', async (t) => {
    const { course, first, row } = await regenerated(t, 'page');
    course.write(TASK, page('Task', `[g](/courses/4242/files/${first})`));
    course.remove(GUIDE);
    await course.run('push', { pruneCanvas: true });
    assert.ok(course.canvas.file(row.canvas_id));
  });

  it('keeps the file a renamed binary left', async (t) => {
    const { course, first, row } = await regenerated(t, 'page');
    course.write(TASK, page('Task', `[g](/courses/4242/files/${first})`));
    course.move(PDF, '01-intro/_files/manual.pdf');
    course.write(GUIDE, wrapper('Guide', 'manual.pdf'));
    await course.run('push');
    assert.ok(course.canvas.file(row.canvas_id));
    const moved = course.state().modules['01-intro'].items[GUIDE];
    assert.notEqual(moved.canvas_id, row.canvas_id);
    assert.equal(moved.earlier_ids, undefined);
  });

  it('keeps a file that a run left without deleting it', async (t) => {
    const { course, first, row } = await regenerated(t, 'page');
    course.move(PDF, '01-intro/_files/manual.pdf');
    course.write(GUIDE, wrapper('Guide', 'manual.pdf'));
    course.canvas.failFile('DELETE', row.canvas_id);
    await course.run('push');
    process.exitCode = 0;
    assert.deepEqual(course.state().left_files[row.canvas_id].earlier_ids, [
      first,
    ]);
    course.write(TASK, page('Task', `[g](/courses/4242/files/${first})`));
    const output = await course.run('push', { pruneCanvas: true });
    process.exitCode = 0;
    assert.equal(
      course.canvas.count('DELETE', new RegExp(`/files/${row.canvas_id}$`)),
      0,
    );
    assert.doesNotMatch(output, /Orphaned on Canvas/);
  });

  it('counts percent-encoded in the address of a viewer as well', async (t) => {
    const { course, first, row } = await addressed(t);
    const encoded = encodeURIComponent(
      `https://canvas.example.com/courses/4242/files/${first}/download`,
    );
    course.write(
      '01-intro/02-names.md',
      page(
        'Names',
        `<iframe src="https://viewer.example/embed?src=${encoded}"></iframe>`,
      ),
    );
    course.write('01-intro/01-shows.md', page('Shows', 'Nothing.'));
    await course.run('push', { pruneCanvas: true });
    assert.ok(course.canvas.file(row.canvas_file_id));
  });

  it('is no use of another file', async (t) => {
    const { course, row } = await addressed(t);
    course.write('01-intro/01-shows.md', page('Shows', 'Nothing.'));
    course.write(
      '01-intro/02-names.md',
      page('Names', '![d](/courses/4242/files/99/preview)'),
    );
    await course.run('push', { pruneCanvas: true });
    assert.equal(course.canvas.file(row.canvas_file_id), undefined);
  });

  it('is not known to a state from before, which loads and plans as it did', async (t) => {
    const { course, row } = await addressed(t);
    const old = course.state();
    delete old.files[DIAGRAM].earlier_ids;
    course.setState(old);
    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
    course.write('01-intro/01-shows.md', page('Shows', 'Nothing.'));
    await course.run('push', { pruneCanvas: true });
    assert.equal(course.canvas.file(row.canvas_file_id), undefined);
  });
});

describe('a pull of a body that names an earlier id', () => {
  it('takes the file the state has under its present one', async (t) => {
    const { course, first, row } = await addressed(t);
    course.remove(DIAGRAM);
    const { body } = course.canvas.page('shows');
    course.canvas.editPage('shows', {
      body: `${body.replaceAll(row.canvas_file_id, first)}<p>More.</p>`,
    });
    await course.run('pull', { force: true });
    assert.equal(course.read(DIAGRAM), 'second');
    assert.match(course.read('01-intro/01-shows.md'), /_files\/diagram\.png/);
    const after = course.state().files;
    assert.deepEqual(Object.keys(after), [DIAGRAM]);
    assert.equal(after[DIAGRAM].canvas_file_id, row.canvas_file_id);
    assert.deepEqual(after[DIAGRAM].earlier_ids, [first]);
  });
});

describe('a file that was replaced in Canvas', () => {
  it('has the id it had when its item is pulled', async (t) => {
    const { course, first, row } = await regenerated(t);
    const { folder } = course.canvas.file(row.canvas_id);
    const by = course.canvas.addFile({
      folder: `${folder}-x`,
      name: 'guide.pdf',
      bytes: 'made in Canvas',
      published: true,
    });
    course.canvas.replaceFile(row.canvas_id, by.id);
    course.canvas.repointFile(row.canvas_id, by.id);
    await course.run('pull');
    assert.equal(course.read(PDF), 'made in Canvas');
    const pulled = course.state().modules['01-intro'].items[GUIDE];
    assert.equal(pulled.canvas_id, by.id);
    assert.deepEqual(pulled.earlier_ids, [first, row.canvas_id]);
  });
});

describe('the ids of a file in a sync state', () => {
  const state = {
    course_id: 42,
    modules: {
      '01-intro': {
        items: {
          [GUIDE]: { canvas_type: 'file', canvas_id: 9, earlier_ids: [7] },
          [TASK]: { canvas_type: 'page', canvas_id: 9, page_url: 'task' },
        },
      },
    },
    files: {
      [PDF]: { canvas_file_id: 9, canvas_url: '/courses/42/files/9/preview' },
      [DIAGRAM]: {
        canvas_file_id: 12,
        canvas_url: '/courses/42/files/12/preview',
        earlier_ids: [5, 11],
      },
    },
    left_files: { 20: { name: 'old.pdf', earlier_ids: [19] } },
  };

  it('are one file by any of them', () => {
    assert.deepEqual(
      [...currentIds(state)],
      [
        ['5', 12],
        ['11', 12],
        ['7', 9],
        ['19', '20'],
      ],
    );
    assert.equal(firstIds(state).get('12'), '5');
    assert.equal(firstIds(state).get('11'), '5');
    assert.equal(firstIds(state).get('9'), '7');
  });

  it('lead back to the file here, by an earlier one as well', () => {
    const { canvasToRelative } = buildLinkMap(state);
    assert.equal(canvasToRelative.get('/courses/42/files/7/preview'), GUIDE);
    const { canvasToLocal } = buildFileMap(state);
    assert.equal(canvasToLocal.get('/courses/42/files/5/preview'), DIAGRAM);
    assert.equal(canvasToLocal.get('/courses/42/files/12/preview'), DIAGRAM);
  });

  it('make one address of a body before and after a replacement', () => {
    const settle = (html) =>
      settleFileAddresses(html, {
        origin: 'https://canvas.example.com',
        firstIds: firstIds(state),
      });
    const own = 'https://canvas.example.com/courses/42/files';
    assert.equal(
      settle(`<img src="${own}/5/preview?verifier=aB1">`),
      settle(`<img src="${own}/12/preview?verifier=cD2">`),
    );
    assert.equal(
      settle(`<a href="${own}/11?verifier=aB1&amp;wrap=1">x</a>`),
      `<a href="${own}/5?wrap=1">x</a>`,
    );
    assert.equal(
      settle(`<a href="${own}/9/download?wrap=1&amp;verifier=x">x</a>`),
      `<a href="${own}/7/download?wrap=1">x</a>`,
    );
    for (const kept of [
      '<a href="https://elsewhere.example.com/courses/42/files/12?verifier=x">',
      `<a href="${own}/120/preview">`,
      '<p>12 files, verifier=x</p>',
    ]) {
      assert.equal(settle(kept), kept);
    }
  });
});
