const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const log = require('../../cli/logger');
const { filesCourse } = require('../helpers/files-course');

/**
 * The lock of a file on Canvas is the publish state of the file items on it. A
 * page that embeds the same file shows a dead link while it is locked, and once
 * the last file item is gone nothing else would ever unlock it. So the run that
 * takes the file item away unlocks the file, for a page students can see. A
 * file anybody else locked is never opened: it is named and left.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DOCX = '01-start/_files/course.docx';
const BASICS = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';
const NEXT_ITEM = '02-next/01-word.md';

const page = (title, text, published = true) =>
  `---\ntitle: ${title}\npublished: ${published}\n---\n\n${text}\n`;
const wrapper = ({
  title = 'Word',
  ref = '_files/course.docx',
  published = false,
} = {}) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\n` +
  `published: ${published}\n---\n`;
const category = (label, position, published = true) =>
  `${JSON.stringify({ label, position, customProps: { published } }, null, 2)}\n`;

const START = {
  '01-start/_category_.json': category('Start', 1),
  [BASICS]: page('Basics', '[The course](_files/course.docx).'),
  [DOCX]: 'v1',
};
const SHARED = { ...START, [ITEM]: wrapper() };
/** The page in one module, and the file item on its file in another. */
const ACROSS = {
  ...START,
  '02-next/_category_.json': category('Next', 2),
  [NEXT_ITEM]: wrapper({ ref: '../01-start/_files/course.docx' }),
  '02-next/02-more.md': page('More', 'More.'),
};

const REPORT = /Unlocked on Canvas[^\n]*\n {2}- 01-start\/_files\/course\.docx/;
/** The line for a locked file that a run left as it was. */
const LEFT =
  /Locked on Canvas[^\n]*\n {2}- 01-start\/_files\/course\.docx \(Canvas file \d+\), on 01-start\/01-basics\.md\n/;

/** A course pushed once, with the id of the one file it is about. */
async function pushed(t, tree) {
  const course = filesCourse(t, tree);
  await course.run('push');
  return { course, id: embedded(course).canvas_file_id };
}
const embedded = (course) => course.state().files[DOCX];
const isOpen = (course, id = embedded(course).canvas_file_id) =>
  course.canvas.file(id).published !== false;
/** The requests of the last run that changed a file, and what they sent. */
const filePuts = (course) =>
  course.canvas
    .writes()
    .filter(({ method, url }) => method === 'PUT' && /\/files\/\d+$/.test(url))
    .map(({ url, body }) => [Number(url.split('/').pop()), body]);
/** The requests of the last run that wrote, as words. */
const written = (course) =>
  course.canvas
    .writes()
    .map(({ method, url, body }) =>
      /\/files\/\d+$/.test(url)
        ? `${method} ${new URL(url).pathname} ${JSON.stringify(body)}`
        : `${method} ${new URL(url).pathname}`,
    );

describe('an embedded file this run took the unpublished file item from', () => {
  it('is unlocked when the unpublished file item on it is pruned', async (t) => {
    for (const command of ['push', 'sync']) {
      const { course, id } = await pushed(t, SHARED);
      assert.ok(!isOpen(course), 'the file item keeps it locked');
      course.remove(ITEM);
      const out = await course.run(command, { pruneCanvas: true });

      assert.deepEqual(filePuts(course), [[id, { locked: false }]]);
      assert.ok(isOpen(course));
      assert.deepEqual(course.shown('basics'), ['v1']);
      assert.match(out, REPORT);
      assert.match(out, /so the run unlocked the file, and students can open/);
      assert.equal(process.exitCode, 0);
    }
  });

  it('is unlocked when that file item goes to another file', async (t) => {
    const { course, id } = await pushed(t, SHARED);
    course.write('01-start/_files/handout.docx', 'handout');
    course.write(ITEM, wrapper({ ref: '_files/handout.docx' }));
    const out = await course.run('push');

    const { canvas_id: other } = course.state().modules['01-start'].items[ITEM];
    assert.notEqual(other, id);
    assert.deepEqual(filePuts(course), [
      [other, { locked: true }],
      [id, { locked: false }],
    ]);
    assert.ok(isOpen(course));
    assert.ok(!isOpen(course, other), 'the file item is unpublished as it was');
    assert.match(out, REPORT);
  });

  it('is unlocked under the id new bytes gave it in the same run', async (t) => {
    // The file item comes first and goes to another file. The page then sends
    // new bytes, which replace the file it left under another id.
    const first = '01-start/00-word.md';
    const { course, id } = await pushed(t, { ...START, [first]: wrapper() });
    course.write('01-start/_files/handout.docx', 'handout');
    course.write(first, wrapper({ ref: '_files/handout.docx' }));
    course.write(DOCX, 'v2');
    const out = await course.run('push');

    const now = embedded(course).canvas_file_id;
    assert.notEqual(now, id);
    const { canvas_id: other } =
      course.state().modules['01-start'].items[first];
    assert.deepEqual(filePuts(course), [
      [other, { locked: true }],
      [now, { locked: false }],
    ]);
    assert.ok(isOpen(course));
    assert.match(out, REPORT);
    assert.doesNotMatch(out, /Locked on Canvas/);
  });

  it('is unlocked when that file item goes with its module', async (t) => {
    const { course, id } = await pushed(t, ACROSS);
    assert.ok(!isOpen(course));
    course.remove('02-next');
    const out = await course.run('push', { pruneCanvas: true });

    assert.match(out, /1 module deleted/);
    assert.deepEqual(filePuts(course), [[id, { locked: false }]]);
    assert.ok(isOpen(course));
    assert.match(out, REPORT);
  });

  it('is unlocked by a run for the module of the file item alone', async (t) => {
    const { course, id } = await pushed(t, ACROSS);
    course.remove(NEXT_ITEM);
    const out = await course.run('push', {
      module: '02-next',
      pruneCanvas: true,
    });
    assert.deepEqual(filePuts(course), [[id, { locked: false }]]);
    assert.match(out, REPORT);
  });

  it('is unlocked when its file items are unlinked', async (t) => {
    // Two file items on the one file: each is placed elsewhere to the other,
    // so each is unlinked and the file is not deleted.
    const { course, id } = await pushed(t, { ...ACROSS, [ITEM]: wrapper() });
    course.remove(ITEM);
    course.remove(NEXT_ITEM);
    const out = await course.run('push', { pruneCanvas: true });

    assert.match(out, /2 items unlinked/);
    assert.deepEqual(filePuts(course), [[id, { locked: false }]]);
    assert.ok(isOpen(course));
    assert.match(out, REPORT);
  });

  it('is named under Skipped when Canvas will not unlock it', async (t) => {
    const { course, id } = await pushed(t, SHARED);
    course.remove(ITEM);
    course.canvas.failFile('PUT', id);
    const out = await course.run('push', { pruneCanvas: true });

    assert.match(out, /course\.docx \(file-locked\): .*Files area/);
    assert.doesNotMatch(out, REPORT);
    assert.equal(process.exitCode, 1);
    assert.equal(course.state().modules['01-start'].items[ITEM], undefined);
  });
});

describe('a file that a run would unlock', () => {
  const WOULD =
    /Would unlock on Canvas[^\n]*\n {2}- 01-start\/_files\/course\.docx; \S+\.md (has|and \S+\.md have) it locked\n {2}An unpublished file item has it locked/;
  const other = '01-start/_files/handout.docx';
  /** What a preview says, which asks Canvas for nothing it did not gather. */
  const preview = async (course, command, options) => {
    const out = await course.run(command, options);
    assert.deepEqual(course.canvas.writes(), []);
    return out;
  };
  /** The preview is held to the run it previews. */
  const holds = async (course, command, options, expected) => {
    const said = await preview(course, command, { ...options, dryRun: true });
    const done = await course.run(command, options);
    assert.equal(WOULD.test(said), expected, said);
    assert.equal(REPORT.test(done), expected, done);
    return said;
  };

  it('is named by the dry run of a prune', async (t) => {
    for (const command of ['push', 'sync']) {
      const { course, id } = await pushed(t, SHARED);
      course.remove(ITEM);
      const said = await holds(course, command, { pruneCanvas: true }, true);
      // The file is locked as it is, so a lock set before the run does nothing.
      assert.match(
        said,
        /says `published: false`, or lock it in the Files area of the course after the run: the lock it has now is the one the run would take off\./,
      );
      assert.match(said, /would unlock the file, and students could open it/);
      assert.doesNotMatch(said, /Unlocked on Canvas/);
      assert.ok(isOpen(course, id));
      // A lock set after the run is somebody's, and the next run leaves it.
      course.canvas.file(id).published = false;
      await course.run(command, { pruneCanvas: true });
      assert.deepEqual(course.canvas.writes(), []);
      assert.ok(!isOpen(course, id));
    }
  });

  it('is named when the module of the item goes', async (t) => {
    const { course } = await pushed(t, ACROSS);
    course.remove('02-next');
    await holds(course, 'push', { pruneCanvas: true }, true);
  });

  it('is named when its file items are unlinked', async (t) => {
    const { course } = await pushed(t, { ...ACROSS, [ITEM]: wrapper() });
    course.remove(ITEM);
    course.remove(NEXT_ITEM);
    await holds(course, 'push', { pruneCanvas: true }, true);
  });

  it('is named by a dry run and by status when the item goes to another file', async (t) => {
    const { course } = await pushed(t, SHARED);
    course.write(other, 'handout');
    course.write(ITEM, wrapper({ ref: '_files/handout.docx' }));
    assert.match(await preview(course, 'status'), WOULD);
    await holds(course, 'sync', {}, true);
  });

  it('costs a preview no request', async (t) => {
    const { course } = await pushed(t, SHARED);
    const asked = async () => {
      await preview(course, 'push', { pruneCanvas: true, dryRun: true });
      return course.canvas.calls.length;
    };
    const before = await asked();
    course.remove(ITEM);
    assert.ok((await asked()) <= before);
  });

  it('is not named while the item is only an orphan', async (t) => {
    const { course } = await pushed(t, SHARED);
    course.remove(ITEM);
    assert.doesNotMatch(await preview(course, 'status'), WOULD);
    assert.doesNotMatch(
      await preview(course, 'push', { dryRun: true }),
      /Would unlock/,
    );
    assert.doesNotMatch(
      await preview(course, 'pull', { dryRun: true }),
      /Would unlock/,
    );
  });

  it('is not one that another file item keeps closed', async (t) => {
    const { course } = await pushed(t, { ...ACROSS, [ITEM]: wrapper() });
    course.remove(ITEM);
    await holds(course, 'push', { pruneCanvas: true }, false);
  });

  it('is not one that a file item made in the same run keeps closed', async (t) => {
    const { course } = await pushed(t, SHARED);
    course.remove(ITEM);
    course.write('01-start/03-again.md', wrapper({ title: 'Again' }));
    await holds(course, 'push', { pruneCanvas: true }, false);
  });

  it('is not one whose file item moved out of a module that goes', async (t) => {
    const { course } = await pushed(t, ACROSS);
    course.remove('02-next');
    course.write(ITEM, wrapper());
    await holds(course, 'push', { pruneCanvas: true }, false);
  });

  it('is not one that somebody locked under a published item', async (t) => {
    const { course, id } = await pushed(t, {
      ...START,
      [ITEM]: wrapper({ published: true }),
    });
    course.canvas.file(id).published = false;
    course.remove(ITEM);
    await holds(course, 'push', { pruneCanvas: true }, false);
  });

  it('is not one that only an unpublished page shows', async (t) => {
    const { course } = await pushed(t, {
      ...SHARED,
      [BASICS]: page('Basics', '[The course](_files/course.docx).', false),
    });
    course.remove(ITEM);
    await holds(course, 'push', { pruneCanvas: true }, false);
  });

  /** What a preview asks of the file, which no file item is on any more. */
  const asksOf = (course, id) =>
    course.canvas
      .requests()
      .filter(({ url }) => new URL(url).pathname === `/api/v1/files/${id}`)
      .map(({ method }) => method);

  it('is named after one request when the item was deleted in Canvas', async (t) => {
    for (const here of [true, false]) {
      const { course, id } = await pushed(t, SHARED);
      const row = course.state().modules['01-start'].items[ITEM];
      course.canvas.dropItem(row.module_item_id);
      if (here) course.remove(ITEM);
      const options = here ? {} : { pruneLocal: true };
      for (const [command, more] of [
        ['sync', { ...options, dryRun: true }],
        ...(here ? [['push', { dryRun: true }], ['status']] : []),
      ]) {
        const said = await preview(course, command, more);
        assert.match(said, WOULD, command);
        assert.deepEqual(asksOf(course, id), ['GET'], command);
      }
      assert.match(await course.run('sync', options), REPORT);
    }
  });

  it('is not named when Canvas will not say whether it is locked', async (t) => {
    const { course, id } = await pushed(t, SHARED);
    const row = course.state().modules['01-start'].items[ITEM];
    course.canvas.dropItem(row.module_item_id);
    course.remove(ITEM);
    course.canvas.failFile('GET', id);
    const said = await preview(course, 'push', { dryRun: true });
    assert.doesNotMatch(said, /Would unlock/);
    assert.match(
      said,
      /Whether 01-start\/_files\/course\.docx is locked on Canvas could not be asked \(/,
    );
  });

  it('names an item the run would refuse, whose locks it cannot foresee', async (t) => {
    const { course } = await pushed(t, START);
    // A file outside `course/`, which a run refuses the whole page for.
    fs.writeFileSync(course.path('../outside.docx'), 'outside');
    course.write(
      BASICS,
      page(
        'Basics',
        '[Outside](../../outside.docx) and [the course](_files/course.docx).',
      ),
    );
    course.write(DOCX, 'other contents');
    for (const [command, options] of [
      ['status'],
      ['push', { dryRun: true }],
      ['sync', { dryRun: true }],
    ]) {
      const said = await preview(course, command, options);
      assert.match(
        said,
        /error that a \w+ would meet:\n {2}- 01-start\/01-basics\.md: [^\n]*outside course\//,
        command,
      );
      assert.equal(said.match(/outside course\//g).length, 1, command);
    }
    // And the run refuses the page for the reason the preview gave.
    assert.match(await course.run('push'), /outside course\//);
    assert.equal(process.exitCode, 1);
  });

  it('is named so when the module of the item was deleted in Canvas', async (t) => {
    const { course } = await pushed(t, ACROSS);
    course.canvas.dropModule(
      course.state().modules['02-next'].canvas_module_id,
    );
    course.remove('02-next');
    assert.match(await preview(course, 'sync', { dryRun: true }), WOULD);
    assert.match(await course.run('sync'), REPORT);
  });

  it('is not named when that item was published at the last sync, or by a pull', async (t) => {
    for (const published of [true, false]) {
      const { course } = await pushed(t, {
        ...SHARED,
        [ITEM]: wrapper({ published }),
      });
      const row = course.state().modules['01-start'].items[ITEM];
      course.canvas.dropItem(row.module_item_id);
      course.remove(ITEM);
      const command = published ? 'push' : 'pull';
      const said = await preview(course, command, { dryRun: true });
      assert.doesNotMatch(said, /Would unlock/);
    }
  });

  it('is not named while an unpublished file item here is for it', async (t) => {
    const { course } = await pushed(t, {
      ...SHARED,
      '01-start/03-again.md': wrapper({ title: 'Again' }),
    });
    const row = course.state().modules['01-start'].items[ITEM];
    course.canvas.dropItem(row.module_item_id);
    course.remove(ITEM);
    const said = await preview(course, 'push', { dryRun: true });
    assert.doesNotMatch(said, /Would unlock/);
  });
});

describe('a file that another unpublished file item comes to', () => {
  it('is not announced as one the run would unlock', async (t) => {
    // The file the item comes from is on no page, so no row under `files` has it.
    const OTHER = '01-start/03-handout.md';
    const { course, id } = await pushed(t, {
      ...SHARED,
      '01-start/_files/handout.docx': 'handout',
      [OTHER]: wrapper({ ref: '_files/handout.docx', published: true }),
    });
    course.remove(ITEM);
    course.write(OTHER, wrapper({ title: 'Handout' }));
    for (const [name, options] of [
      ['status', {}],
      ['push', { dryRun: true, pruneCanvas: true }],
    ]) {
      assert.doesNotMatch(await course.run(name, options), /unlock on Canvas/);
    }
    const out = await course.run('push', { pruneCanvas: true });
    assert.doesNotMatch(out, /Unlocked on Canvas/);
    assert.ok(!isOpen(course, id));
  });
});

describe('a run under --quiet', () => {
  /** What reached stderr by itself, with everything else silenced. */
  const quietly = async (course, command, options) => {
    log.configure({ quiet: true });
    try {
      return await course.run(command, options);
    } finally {
      log.configure({ quiet: false });
    }
  };

  it('says which file it opened to students', async (t) => {
    const { course } = await pushed(t, SHARED);
    course.remove(ITEM);
    const out = await quietly(course, 'push', { pruneCanvas: true });
    assert.match(out, REPORT);
    assert.doesNotMatch(out, /1 item deleted/);
    assert.equal(process.exitCode, 0);
  });

  it('says which file it left locked', async (t) => {
    const { course, id } = await pushed(t, START);
    course.canvas.file(id).published = false;
    course.write(DOCX, 'v2');
    const out = await quietly(course, 'push');
    assert.match(out, LEFT);
    assert.doesNotMatch(out, /updated/);
  });

  it('says nothing for a dry run, which opened nothing', async (t) => {
    const { course } = await pushed(t, SHARED);
    course.remove(ITEM);
    assert.equal(
      await quietly(course, 'push', { pruneCanvas: true, dryRun: true }),
      '',
    );
  });
});

describe('an embedded file that stays locked', () => {
  const v2 = async (course, options) => {
    course.write(DOCX, 'v2');
    return course.run('push', options);
  };

  it('is one an unpublished file item is on', async (t) => {
    const { course } = await pushed(t, SHARED);
    const out = await v2(course);
    assert.ok(!isOpen(course));
    assert.deepEqual(filePuts(course), []);
    assert.doesNotMatch(out, REPORT);
    assert.match(out, /01-start\/02-word\.md closes it/);
  });

  it('is one a second file item is on', async (t) => {
    const second = '01-start/03-again.md';
    const { course } = await pushed(t, {
      ...SHARED,
      [second]: wrapper({ title: 'Again' }),
    });
    course.remove(ITEM);
    await course.run('push', { pruneCanvas: true });
    assert.ok(!isOpen(course));
    assert.deepEqual(filePuts(course), []);
  });

  it('is one a file item made in the same run is on', async (t) => {
    const { course } = await pushed(t, ACROSS);
    course.remove('02-next');
    course.write(ITEM, wrapper({ title: 'Handout' }));
    await course.run('push', { pruneCanvas: true });
    assert.ok(course.state().modules['01-start'].items[ITEM]);
    assert.ok(!isOpen(course));
    // The new file item sent no bytes, so nothing opened the file.
    assert.deepEqual(filePuts(course), []);
  });

  it('is one a colleague made an item on in Canvas', async (t) => {
    const { course, id } = await pushed(t, ACROSS);
    const { canvas_module_id: moduleId } = course.state().modules['01-start'];
    await fetch(
      `https://canvas.example.com/api/v1/courses/4242/modules/${moduleId}/items`,
      {
        method: 'POST',
        body: JSON.stringify({
          module_item: { title: 'Theirs', type: 'File', content_id: id },
        }),
      },
    );
    course.remove(NEXT_ITEM);
    await course.run('push', { pruneCanvas: true });
    assert.equal(
      course.canvas.items(moduleId).at(-1).title,
      'Theirs',
      'their item is still there',
    );
    assert.ok(!isOpen(course));

    await v2(course);
    assert.ok(!isOpen(course));
    assert.deepEqual(filePuts(course), []);
  });

  it('is one Canvas would not show for the file item on it', async (t) => {
    // An item of a colleague, whose file the gather could not read: that it
    // names this file is all there is to go by.
    const { course, id } = await pushed(t, {
      ...START,
      '02-next/_category_.json': category('Next', 2),
      '02-next/01-more.md': page('More', 'More.'),
    });
    const { canvas_module_id: moduleId } = course.state().modules['02-next'];
    await fetch(
      `https://canvas.example.com/api/v1/courses/4242/modules/${moduleId}/items`,
      {
        method: 'POST',
        body: JSON.stringify({
          module_item: { title: 'Theirs', type: 'File', content_id: id },
        }),
      },
    );
    course.canvas.file(id).published = false;
    course.canvas.failNext('GET', new RegExp(`/files/${id}$`));
    const out = await v2(course);
    assert.notEqual(embedded(course).canvas_file_id, id, 'the bytes went up');
    assert.ok(!isOpen(course));
    assert.deepEqual(filePuts(course), []);
    // Their item says whether it is published, and that is the lock.
    assert.doesNotMatch(out, /Locked on Canvas/);
  });

  it('is one whose file item the sync state does not know', async (t) => {
    const { course } = await pushed(t, ACROSS);
    const { modules, ...state } = course.state();
    delete modules['02-next'];
    course.setState({ ...state, modules, files: {} });
    // The run is for the module of the page alone, so it does not adopt the
    // file item, and what Canvas lists is all that says there is one. The file
    // has no row either, so the id it had before the upload is not known.
    await v2(course, { module: '01-start' });
    assert.ok(!isOpen(course));
    assert.deepEqual(filePuts(course), []);
  });

  it('is one no page embeds any more', async (t) => {
    // A run for one module looks for no unused files, so the file stays, and
    // nobody is to find it open.
    const { course, id } = await pushed(t, SHARED);
    course.write(BASICS, page('Basics', 'No link.'));
    course.remove(ITEM);
    await course.run('push', { module: '01-start', pruneCanvas: true });
    assert.ok(course.canvas.file(id));
    assert.ok(!isOpen(course));
    assert.deepEqual(filePuts(course), []);
  });

  it('is one while Canvas would not list a module', async (t) => {
    const { course, id } = await pushed(t, ACROSS);
    const { canvas_module_id: moduleId } = course.state().modules['01-start'];
    course.canvas.file(id).published = false;
    course.remove(NEXT_ITEM);
    course.canvas.failNext('GET', new RegExp(`/modules/${moduleId}/items`));
    const out = await course.run('push', { pruneCanvas: true });
    assert.ok(!isOpen(course));
    assert.deepEqual(filePuts(course), []);
    assert.match(out, /course\.docx \(file-locked\)/);
    assert.equal(process.exitCode, 1);
  });
});

describe('bytes Canvas already has, sent again for a page', () => {
  // Canvas keeps the id of the file then, and unlocks it, whatever locked it.
  // A row that says other bytes went up last stands for every way the state
  // can know less than Canvas holds, with a file item that says nothing of them.
  // Nor does Canvas give the file, or the run would see that a locked one has
  // them and send nothing (`same-bytes-over-lock.test.js`).
  const forgetBytes = (course) => {
    course.canvas.refuseDownloads();
    const state = course.state();
    state.files[DOCX].sha256 = 'other';
    for (const { items } of Object.values(state.modules)) {
      for (const [itemPath, row] of Object.entries(items)) {
        if ([ITEM, NEXT_ITEM].includes(itemPath)) delete row.canvas_updated_at;
      }
    }
    course.setState(state);
  };
  const settles = async (course, itemPath) => {
    assert.match(await course.run('status'), /Nothing to do/);
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
    assert.match(course.read(itemPath), /published: false/);
  };

  it('are locked again in the next request under an unpublished file item', async (t) => {
    // The file item sent them, in a run for its own module. The page follows.
    const { course } = await pushed(t, ACROSS);
    course.write(DOCX, 'v2');
    await course.run('push', { module: '02-next' });
    const id = embedded(course).canvas_file_id;
    assert.ok(!isOpen(course, id));
    forgetBytes(course);

    const out = await course.run('push');
    assert.equal(course.canvas.uploads.length, 1);
    assert.equal(embedded(course).canvas_file_id, id);
    const requests = written(course);
    const upload = requests.indexOf('POST /upload');
    assert.equal(
      requests[upload + 1],
      `PUT /api/v1/files/${id} {"locked":true}`,
      'students can open it for one request',
    );
    assert.deepEqual(filePuts(course), [[id, { locked: true }]]);
    assert.ok(!isOpen(course, id));
    assert.doesNotMatch(out, REPORT);
    assert.deepEqual(course.shown('basics'), ['v2']);
    await settles(course, NEXT_ITEM);
  });

  it('are not sent when the row of the file item knows of them', async (t) => {
    const { course } = await pushed(t, ACROSS);
    const { sha256: before } = embedded(course);
    course.write(DOCX, 'v2');
    await course.run('push', { module: '02-next' });
    const id = embedded(course).canvas_file_id;
    // As a run of an earlier release left the row of the page.
    const state = course.state();
    state.files[DOCX].sha256 = before;
    delete state.files[DOCX].canvas_updated_at;
    course.setState(state);
    await course.run('push');
    const [put, ...more] = written(course);
    assert.match(put, /^PUT .*\/pages\//);
    assert.deepEqual(more, []);
    assert.equal(embedded(course).canvas_file_id, id);
    assert.ok(!isOpen(course, id));
    assert.deepEqual(course.shown('basics'), ['v2']);
    await settles(course, NEXT_ITEM);
  });

  it('leave the row of the file item with the date Canvas gives', async (t) => {
    for (const published of [false, true]) {
      const { course, id } = await pushed(t, {
        ...SHARED,
        [ITEM]: wrapper({ published }),
      });
      const row = () => course.state().modules['01-start'].items[ITEM];
      const before = row().canvas_updated_at;
      assert.equal(before, course.canvas.file(id).modified_at);
      forgetBytes(course);
      await course.run('push');
      assert.equal(embedded(course).canvas_file_id, id);
      assert.notEqual(course.canvas.file(id).modified_at, before);
      assert.equal(row().canvas_updated_at, course.canvas.file(id).modified_at);
    }
  });

  it('are locked again when the row of the file is lost', async (t) => {
    // And the row of the file item cannot say that Canvas has these bytes.
    for (const command of ['push', 'sync']) {
      const { course, id } = await pushed(t, SHARED);
      const state = { ...course.state(), files: {} };
      delete state.modules['01-start'].items[ITEM].canvas_updated_at;
      course.setState(state);
      course.canvas.refuseDownloads();
      await course.run(command);
      assert.equal(embedded(course).canvas_file_id, id);
      assert.deepEqual(filePuts(course), [[id, { locked: true }]]);
      assert.ok(!isOpen(course, id));
      await settles(course, ITEM);
    }
  });

  it('are locked again when no row is left but Canvas lists the file item', async (t) => {
    const { course, id } = await pushed(t, SHARED);
    const state = course.state();
    state.modules['01-start'].items = {};
    state.modules['01-start'].item_order = [];
    course.setState({ ...state, files: {} });
    course.canvas.refuseDownloads();
    await course.run('push');
    assert.deepEqual(filePuts(course), [[id, { locked: true }]]);
    assert.ok(!isOpen(course, id));
    await settles(course, ITEM);
  });

  it('leave a published file item as it read', async (t) => {
    const { course, id } = await pushed(t, {
      ...SHARED,
      [ITEM]: wrapper({ published: true }),
    });
    forgetBytes(course);
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 1);
    assert.equal(embedded(course).canvas_file_id, id);
    assert.deepEqual(filePuts(course), []);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('are locked again over a file nothing is on, which is named', async (t) => {
    // Somebody locked it in Canvas. The row of the file says which file it
    // was, so the run read it before the upload and knows.
    const { course, id } = await pushed(t, START);
    course.canvas.file(id).published = false;
    forgetBytes(course);
    const out = await course.run('push');
    assert.equal(embedded(course).canvas_file_id, id);
    const requests = written(course);
    assert.equal(
      requests[requests.indexOf('POST /upload') + 1],
      `PUT /api/v1/files/${id} {"locked":true}`,
    );
    assert.deepEqual(filePuts(course), [[id, { locked: true }]]);
    assert.ok(!isOpen(course, id));
    assert.match(out, LEFT);
    assert.doesNotMatch(out, REPORT);
    assert.equal(process.exitCode, 0);
  });

  describe('over a locked file that no row names', () => {
    /** The requests that asked for the list of the course's files. */
    const lists = (course) =>
      course.canvas.count('GET', /\/courses\/4242\/files/);
    /** The row of the file lost, after somebody locked the file. */
    const forgotten = async (t, tree = START) => {
      const { course, id } = await pushed(t, tree);
      course.canvas.file(id).published = false;
      course.setState({ ...course.state(), files: {} });
      course.canvas.refuseDownloads();
      return { course, id };
    };

    it('are locked again, and the file is named', async (t) => {
      for (const command of ['push', 'sync']) {
        const { course, id } = await forgotten(t);
        const out = await course.run(command);
        assert.equal(embedded(course).canvas_file_id, id);
        const requests = written(course);
        assert.equal(
          requests[requests.indexOf('POST /upload') + 1],
          `PUT /api/v1/files/${id} {"locked":true}`,
        );
        assert.deepEqual(filePuts(course), [[id, { locked: true }]]);
        assert.ok(!isOpen(course, id));
        assert.match(out, LEFT);
        assert.equal(process.exitCode, 0);
        assert.equal(lists(course), 1);
        // One request for the folder it is in, as the name was found.
        assert.equal(course.canvas.count('GET', /\/folders\/by_path\//), 1);
      }
    });

    it('are locked again over one uploaded by hand before the first push', async (t) => {
      const course = filesCourse(t, START);
      const { id } = course.canvas.addFile({
        folder: '01-start/_files',
        name: 'course.docx',
        bytes: 'v1',
        published: false,
      });
      const out = await course.run('push');
      assert.equal(embedded(course).canvas_file_id, id);
      assert.ok(!isOpen(course, id));
      assert.match(out, LEFT);
    });

    it('leave a file of that name in another folder alone', async (t) => {
      const course = filesCourse(t, START);
      const { id } = course.canvas.addFile({
        folder: 'exams',
        name: 'course.docx',
        bytes: 'v1',
        published: false,
      });
      const out = await course.run('push');
      assert.notEqual(embedded(course).canvas_file_id, id);
      assert.deepEqual(filePuts(course), []);
      assert.ok(isOpen(course));
      assert.doesNotMatch(out, /Locked on Canvas/);
    });

    it('cost a run one request for the list, however many files are new', async (t) => {
      const course = filesCourse(t, {
        ...START,
        [BASICS]: page('Basics', '[A](_files/course.docx) [B](_files/b.pdf).'),
        '01-start/_files/b.pdf': 'b',
        '01-start/03-more.md': page('More', '[C](_files/c.pdf).'),
        '01-start/_files/c.pdf': 'c',
      });
      await course.run('push');
      assert.equal(course.canvas.uploads.length, 3);
      assert.equal(lists(course), 1);
      assert.equal(course.canvas.count('GET', /\/folders\/by_path\//), 0);

      // And none for a file whose row says where it is.
      course.write(DOCX, 'v2');
      await course.run('push');
      assert.equal(course.canvas.uploads.length, 1);
      assert.equal(lists(course), 0);

      // One again for a new file item, whose binary no row knows.
      course.write(ITEM, wrapper({ ref: '_files/word.docx' }));
      course.write('01-start/_files/word.docx', 'word');
      await course.run('push');
      assert.equal(course.canvas.uploads.length, 1);
      assert.equal(lists(course), 1);
    });

    it('are not sent while Canvas will not list the files', async (t) => {
      // Whether somebody locked a file of that name cannot be known then, and
      // its own bytes would open it.
      const { course, id } = await forgotten(t);
      course.write(BASICS, page('Basics', '[The course](_files/course.docx)!'));
      course.canvas.failList('files');
      const out = await course.run('push');
      assert.equal(process.exitCode, 1);
      assert.equal(course.canvas.uploads.length, 0);
      assert.ok(
        !isOpen(course, id),
        'the file somebody locked is still locked',
      );
      assert.equal(embedded(course), undefined);
      assert.match(
        out,
        /01-start\/_files\/course\.docx was not uploaded: Canvas would not list the files of the course/,
      );
      assert.equal(lists(course), 1);
      assert.deepEqual(course.shown('basics'), ['v1'], 'the page is as it was');
    });

    it('are sent by the next run, which can list the files', async (t) => {
      const { course, id } = await forgotten(t);
      course.write(BASICS, page('Basics', '[The course](_files/course.docx)!'));
      course.canvas.failList('files');
      await course.run('push');
      process.exitCode = 0;
      course.canvas.failList('files', { after: 100 });
      const out = await course.run('push');
      assert.equal(process.exitCode, 0);
      assert.equal(embedded(course).canvas_file_id, id);
      assert.ok(!isOpen(course, id));
      assert.match(out, LEFT);
    });

    it('ask for the list once when Canvas refuses it, for every file', async (t) => {
      const course = filesCourse(t, {
        ...START,
        '01-start/03-more.md': page('More', '[C](_files/c.pdf).'),
        '01-start/_files/c.pdf': 'c',
      });
      course.canvas.failList('files');
      const out = await course.run('push');
      assert.equal(process.exitCode, 1);
      assert.equal(course.canvas.uploads.length, 0);
      assert.equal(lists(course), 1);
      assert.match(out, /course\.docx was not uploaded/);
      assert.match(out, /c\.pdf was not uploaded/);
    });
  });

  it('fail the item when Canvas will not lock the file again', async (t) => {
    const { course, id } = await pushed(t, SHARED);
    forgetBytes(course);
    course.canvas.failNext('PUT', new RegExp(`/files/${id}$`));
    const out = await course.run('push');
    assert.match(out, /course\.docx went up again, and Canvas unlocked file/);
    assert.equal(process.exitCode, 1);
    assert.ok(isOpen(course, id));
    // The row says what Canvas has, so the next run reads the file item as
    // still to unpublish, and a sync does not take the state of Canvas for it.
    assert.equal(
      course.state().modules['01-start'].items[ITEM].published,
      true,
    );

    process.exitCode = 0;
    await course.run('sync');
    assert.ok(!isOpen(course, id));
    assert.match(course.read(ITEM), /published: false/);
    assert.equal(process.exitCode, 0);
  });
});

describe('a page that comes to link the binary of a file item', () => {
  /** The file item alone, pushed. The binary has no row under `files` then. */
  const itemAlone = async (t, published = false) => {
    const course = filesCourse(t, {
      ...START,
      [BASICS]: page('Basics', 'No link.'),
      [ITEM]: wrapper({ published }),
    });
    await course.run('push');
    assert.deepEqual(course.state().files, {});
    course.canvas.refuseDownloads();
    const row = () => course.state().modules['01-start'].items[ITEM];
    return { course, id: row().canvas_id, row };
  };
  const link = (course) => course.write(BASICS, START[BASICS]);

  it('takes the file that item is on, without an upload', async (t) => {
    // `p4f-g4-1-push` of the live check: the bytes went up again, which opened
    // the file, and the next request locked it.
    for (const command of ['push', 'sync']) {
      for (const published of [false, true]) {
        const { course, id, row } = await itemAlone(t, published);
        const before = row();
        link(course);
        const out = await course.run(command);
        assert.deepEqual(written(course), [
          'PUT /api/v1/courses/4242/pages/7000',
        ]);
        // Once by the gather and once for where an upload would go, as before.
        assert.equal(
          course.canvas.count('GET', new RegExp(`/files/${id}$`)),
          2,
        );
        assert.equal(embedded(course).canvas_file_id, id);
        assert.deepEqual(course.shown('basics'), ['v1']);
        assert.equal(isOpen(course), published);
        assert.deepEqual(row(), before);
        const named =
          /course\.docx \(Canvas file \d+\), on 01-start\/01-basics\.md; 01-start\/02-word\.md closes it/;
        if (published) assert.doesNotMatch(out, named);
        else assert.match(out, named);
        assert.match(await course.run('status'), /Nothing to do/);
      }
    }
  });

  it('takes it when the file item sent new bytes earlier in the run', async (t) => {
    const first = '01-start/00-word.md';
    const course = filesCourse(t, {
      ...START,
      [BASICS]: page('Basics', 'No link.'),
      [first]: wrapper(),
    });
    await course.run('push');
    course.write(DOCX, 'v2');
    link(course);
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 1);
    assert.deepEqual(filePuts(course), []);
    assert.deepEqual(course.shown('basics'), ['v2']);
    assert.ok(!isOpen(course));
  });

  for (const [what, change] of [
    [
      'the file is gone from Canvas',
      (course, id) => course.canvas.dropFile(id),
    ],
    [
      'the file holds other bytes, sent in Canvas',
      (course, id) => {
        const { folder, name } = course.canvas.file(id);
        const by = course.canvas.addFile({
          folder,
          name,
          bytes: 'theirs',
          published: false,
        });
        course.canvas.replaceFile(id, by.id);
      },
    ],
    [
      'the same bytes went up again in Canvas',
      (course, id) => {
        course.canvas.file(id).modified_at = '2026-10-01T10:00:00Z';
      },
    ],
    ['the bytes changed here', (course) => course.write(DOCX, 'v2')],
    [
      'the item is for another binary by now',
      (course) => {
        course.write('01-start/_files/b.docx', 'b');
        course.write(ITEM, wrapper({ ref: '_files/b.docx' }));
      },
    ],
  ]) {
    it(`uploads, and leaves no file open longer, when ${what}`, async (t) => {
      const { course, id } = await itemAlone(t);
      change(course, id);
      link(course);
      await course.run('push');
      assert.ok(
        course.canvas.uploads.some(({ name }) => name === 'course.docx'),
      );
      const sha = course.read(DOCX);
      assert.deepEqual(course.shown('basics'), [sha]);
      const requests = written(course);
      for (const { id: sent, open } of course.canvas.uploads) {
        if (!open || isOpen(course, sent)) continue;
        const lock = `PUT /api/v1/files/${sent} {"locked":true}`;
        assert.ok(
          requests.some(
            (each, i) => each === lock && requests[i - 1] === 'POST /upload',
          ),
        );
      }
      const { published, canvas_id: now } =
        course.state().modules['01-start'].items[ITEM];
      assert.equal(published, false);
      if (course.canvas.file(now)) assert.ok(!isOpen(course, now));
    });
  }
});

describe('a file somebody locked in Canvas, under a page students can see', () => {
  /** Pushed, then locked by hand: no file item is on it. */
  const lockedByHand = async (t, tree = START) => {
    const { course, id } = await pushed(t, tree);
    course.canvas.file(id).published = false;
    return { course, id };
  };

  it('stays locked through new bytes, and the run names it', async (t) => {
    for (const command of ['push', 'sync']) {
      const { course, id } = await lockedByHand(t);
      course.write(DOCX, 'v2');
      const out = await course.run(command);

      const now = embedded(course).canvas_file_id;
      assert.notEqual(now, id, 'the bytes went up');
      assert.deepEqual(filePuts(course), []);
      assert.ok(!isOpen(course));
      assert.match(out, LEFT);
      assert.match(out, /It was locked before this run, which left it locked/);
      assert.match(out, /publish it in the Files area/);
      assert.doesNotMatch(out, /Unlocked on Canvas|Skipped/);
      assert.equal(process.exitCode, 0, 'and that fails no run');

      await course.run(command);
      assert.deepEqual(course.canvas.writes(), [], 'and the next run settles');
    }
  });

  it('stays locked through a run for the module of the page alone', async (t) => {
    const { course } = await lockedByHand(t, {
      ...START,
      '02-next/_category_.json': category('Next', 2),
      '02-next/01-more.md': page('More', 'More.'),
    });
    course.write(DOCX, 'v2');
    const out = await course.run('push', { module: '01-start' });
    assert.deepEqual(filePuts(course), []);
    assert.ok(!isOpen(course));
    assert.match(out, LEFT);
  });

  it('stays locked when the binary gets another name', async (t) => {
    // The new name is a new file to Canvas, open like any new file, and nothing
    // says it is the one that was locked. The locked one is not touched.
    const { course, id } = await lockedByHand(t);
    course.remove(DOCX);
    course.write('01-start/_files/handbook.docx', 'v1');
    course.write(BASICS, page('Basics', '[The course](_files/handbook.docx).'));
    const out = await course.run('push');
    assert.deepEqual(filePuts(course), []);
    assert.ok(!isOpen(course, id));
    assert.doesNotMatch(out, /Unlocked on Canvas/);
  });

  it('stays locked while the file item of another file is pruned', async (t) => {
    const handout = '01-start/_files/handout.docx';
    const { course, id } = await lockedByHand(t, {
      ...START,
      [BASICS]: page(
        'Basics',
        '[The course](_files/course.docx) and [more](_files/handout.docx).',
      ),
      [handout]: 'handout',
      [ITEM]: wrapper({ ref: '_files/handout.docx' }),
    });
    const other = course.state().files[handout].canvas_file_id;
    assert.ok(!isOpen(course, other), 'its file item keeps the other locked');
    course.write(DOCX, 'v2');
    course.remove(ITEM);
    const out = await course.run('push', { pruneCanvas: true });

    assert.notEqual(embedded(course).canvas_file_id, id);
    assert.deepEqual(filePuts(course), [[other, { locked: false }]]);
    assert.ok(isOpen(course, other));
    assert.ok(!isOpen(course));
    assert.match(
      out,
      /Unlocked on Canvas[^\n]*\n {2}- 01-start\/_files\/handout\.docx; 01-start\/02-word\.md had it locked\n {2}An unpublished/,
    );
    assert.match(out, LEFT);
  });
});

describe('a file item put on a locked file that a page embeds', () => {
  // The upload for it sends the bytes Canvas already has, which unlocks the
  // file. The next request locks it again, before any for a module item. A state
  // that proves Canvas has them spares it all three (`spared-upload.test.js`).
  const start = async (t, { published, tree = START }) => {
    const { course, id } = await pushed(t, tree);
    course.canvas.file(id).published = false;
    course.forgetDates();
    course.write(ITEM, wrapper({ published }));
    return { course, id };
  };
  const rowOf = (course) => course.state().modules['01-start'].items[ITEM];
  const itemOf = (course) => {
    const { canvas_module_id: moduleId } = course.state().modules['01-start'];
    return course.canvas.items(moduleId).find(({ type }) => type === 'File');
  };
  /** Every write up to the module item, for the file that is there already. */
  const upToTheItem = (course, id) => {
    const { canvas_module_id: moduleId } = course.state().modules['01-start'];
    return [
      'POST /api/v1/courses/4242/files',
      'POST /upload',
      `PUT /api/v1/files/${id} {"locked":true}`,
      `POST /api/v1/courses/4242/modules/${moduleId}/items`,
    ];
  };
  const publishes = (course) => {
    const { canvas_module_id: moduleId } = course.state().modules['01-start'];
    const { module_item_id: itemId } = rowOf(course);
    return `PUT /api/v1/courses/4242/modules/${moduleId}/items/${itemId}`;
  };
  const settles = async (course) => {
    assert.match(await course.run('status'), /Nothing to do/);
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
  };

  it('leaves it open for one request when the item is unpublished', async (t) => {
    for (const command of ['push', 'sync']) {
      const { course, id } = await start(t, { published: false });
      const out = await course.run(command);

      assert.deepEqual(written(course), upToTheItem(course, id));
      assert.ok(!isOpen(course, id));
      assert.equal(itemOf(course).content_id, id);
      assert.equal(itemOf(course).published, false);
      assert.equal(rowOf(course).published, false);
      assert.equal(rowOf(course).canvas_id, id);
      assert.match(out, /Canvas: 1 item created/);
      assert.match(out, /01-start\/02-word\.md closes it/);
      assert.doesNotMatch(out, /Unlocked on Canvas|Skipped/);
      assert.equal(process.exitCode, 0);

      await settles(course);
      assert.match(course.read(ITEM), /published: false/);
      assert.ok(!isOpen(course, id));
    }
  });

  it('opens it with the publish of an item that says so, and not before', async (t) => {
    for (const command of ['push', 'sync']) {
      const { course, id } = await start(t, { published: true });
      const out = await course.run(command);

      assert.deepEqual(written(course), [
        ...upToTheItem(course, id),
        publishes(course),
      ]);
      assert.deepEqual(course.canvas.writes().at(-1).body, {
        module_item: { published: true },
      });
      assert.ok(isOpen(course, id), 'the author says so');
      assert.equal(itemOf(course).published, true);
      assert.equal(rowOf(course).published, true);
      assert.match(out, /Canvas: 1 item created/);
      assert.doesNotMatch(out, /Locked on Canvas|Unlocked on Canvas|Skipped/);
      await settles(course);
      assert.match(course.read(ITEM), /published: true/);
    }
  });

  it('keeps a file closed that an earlier run left locked', async (t) => {
    // The file item goes while no page students can see shows the file, so the
    // lock stays. Then the page is published and the file item comes back.
    const { course, id } = await pushed(t, {
      ...SHARED,
      [BASICS]: page('Basics', '[The course](_files/course.docx).', false),
    });
    course.remove(ITEM);
    await course.run('push', { pruneCanvas: true });
    course.write(BASICS, START[BASICS]);
    await course.run('push');
    assert.ok(!isOpen(course, id));

    course.forgetDates();
    course.write(ITEM, wrapper());
    await course.run('push');
    assert.deepEqual(written(course), upToTheItem(course, id));
    assert.ok(!isOpen(course, id));
    assert.equal(rowOf(course).published, false);
    await settles(course);
  });

  it('fails the item when Canvas will not lock the file again', async (t) => {
    const { course, id } = await start(t, { published: false });
    course.canvas.failNext('PUT', new RegExp(`/files/${id}$`));
    const out = await course.run('push');
    assert.match(out, /course\.docx went up again, and Canvas unlocked file/);
    assert.equal(process.exitCode, 1);
    assert.equal(itemOf(course), undefined, 'nothing was made on an open file');

    process.exitCode = 0;
    await course.run('push');
    assert.ok(!isOpen(course, id), 'and the next run closes it');
    assert.equal(rowOf(course).published, false);
    assert.equal(process.exitCode, 0);
  });

  describe('whose row has no module item', () => {
    /**
     * The file item is in the state and not in the module, as after a run that
     * stopped between the two, with the publish state its row recorded.
     */
    const placing = async (t, { published, recorded }) => {
      const { course, id } = await pushed(t, {
        ...START,
        [ITEM]: wrapper({ published }),
      });
      const state = course.state();
      const { items } = state.modules['01-start'];
      const { canvas_type, canvas_id, title, module_item_id } = items[ITEM];
      items[ITEM] = {
        canvas_type,
        canvas_id,
        title,
        ...(recorded === undefined ? {} : { published: recorded }),
      };
      course.setState(state);
      course.forgetDates();
      course.canvas.dropItem(module_item_id);
      course.canvas.file(id).published = false;
      return { course, id };
    };

    it('takes the state Canvas has in a sync, when none was recorded', async (t) => {
      for (const published of [true, false]) {
        const { course, id } = await placing(t, { published });
        await course.run('sync');
        assert.deepEqual(written(course), upToTheItem(course, id));
        assert.ok(!isOpen(course, id));
        assert.match(course.read(ITEM), /^published: false$/m);
        assert.equal(rowOf(course).published, false);
        await settles(course);
      }
    });

    it('leaves both sides as they are in a push, when none was recorded', async (t) => {
      for (const published of [true, false]) {
        const { course, id } = await placing(t, { published });
        await course.run('push');
        assert.deepEqual(written(course), upToTheItem(course, id));
        assert.ok(!isOpen(course, id));
        assert.match(
          course.read(ITEM),
          new RegExp(`^published: ${published}$`, 'm'),
        );
        // Only what the two agree on is recorded.
        assert.equal(rowOf(course).published, published ? undefined : false);
      }
    });

    it('stays unpublished when that is what was recorded', async (t) => {
      const { course, id } = await placing(t, {
        published: false,
        recorded: false,
      });
      await course.run('push');
      assert.deepEqual(written(course), upToTheItem(course, id));
      assert.ok(!isOpen(course, id));
      await settles(course);
      assert.match(course.read(ITEM), /^published: false$/m);
    });

    it('is published when its file says so since', async (t) => {
      const { course, id } = await placing(t, {
        published: true,
        recorded: false,
      });
      await course.run('push');
      assert.deepEqual(written(course), [
        ...upToTheItem(course, id),
        publishes(course),
      ]);
      assert.ok(isOpen(course, id));
      await settles(course);
    });

    it('is still to publish after a run whose upload failed', async (t) => {
      const { course, id } = await placing(t, {
        published: true,
        recorded: false,
      });
      course.canvas.failNext('POST', /\/files$/);
      await course.run('sync');
      assert.equal(process.exitCode, 1);
      assert.equal(rowOf(course).published, false);

      process.exitCode = 0;
      await course.run('sync');
      assert.ok(isOpen(course, id));
      assert.match(course.read(ITEM), /^published: true$/m);
      assert.equal(process.exitCode, 0);
    });
  });
});

describe('an unpublished file item that sends bytes Canvas already has', () => {
  const ALONE = {
    '01-start/_category_.json': category('Start', 1),
    [ITEM]: wrapper(),
    [DOCX]: 'v1',
  };
  const rowOf = (course, item = ITEM) =>
    course.state().modules['01-start'].items[item];
  /** The request after the upload is the one that closes the file. */
  const closesAtOnce = (course, id) => {
    const requests = written(course);
    assert.equal(
      requests[requests.indexOf('POST /upload') + 1],
      `PUT /api/v1/files/${id} {"locked":true}`,
    );
  };

  it('closes the file at once under a row from before an upload', async (t) => {
    // The recorded id answers with the replacement, so the run asks Canvas
    // which file the module item is on, after the upload.
    const course = filesCourse(t, ALONE);
    await course.run('push');
    const before = course.state();
    course.write(DOCX, 'v2');
    await course.run('push');
    const { canvas_id: id, module_item_id: itemId } = rowOf(course);
    course.setState(before);
    course.canvas.refuseDownloads();

    await course.run('push');
    closesAtOnce(course, id);
    assert.equal(written(course).length, 3, 'and that is the last write');
    assert.ok(!isOpen(course, id));
    assert.equal(rowOf(course).canvas_id, id);
    assert.equal(rowOf(course).module_item_id, itemId);
    assert.equal(rowOf(course).published, false);
  });

  describe('of a file another unpublished file item is on', () => {
    const OTHER = '01-start/03-handout.md';
    const HANDOUT = '_files/handout.docx';
    const joins = async (t, published) => {
      const course = filesCourse(t, {
        ...ALONE,
        [ITEM]: wrapper({ published }),
        [OTHER]: wrapper({ title: 'Handout', ref: HANDOUT }),
        '01-start/_files/handout.docx': 'handout',
      });
      await course.run('push');
      const { canvas_id: id } = rowOf(course, OTHER);
      assert.ok(!isOpen(course, id));
      course.write(ITEM, wrapper({ ref: HANDOUT, published }));
      await course.run('push');
      assert.equal(rowOf(course).canvas_id, id, 'the two are on one file now');
      // The row of the other one says that Canvas has the bytes.
      assert.deepEqual(course.canvas.uploads, []);
      assert.ok(!written(course).some((line) => line.startsWith('PUT ')));
      return { course, id };
    };

    it('leaves it closed, and the item made again needs no request', async (t) => {
      const { course, id } = await joins(t, false);
      assert.ok(!isOpen(course, id));
      assert.equal(rowOf(course).published, false);
      assert.ok(!written(course).some((line) => /^PUT .*\/items\//.test(line)));
    });

    it('keeps it closed for an item that says it is published', async (t) => {
      // The other one says it is not, and the two share one lock.
      const { course, id } = await joins(t, true);
      assert.ok(!isOpen(course, id));
      assert.ok(!written(course).some((line) => /^PUT .*\/items\//.test(line)));

      await course.run('sync');
      assert.match(course.read(ITEM), /^published: false$/m);
      assert.equal(rowOf(course).published, false);
      assert.ok(!isOpen(course, id));
    });
  });
});

describe('a locked file that no page students can see shows', () => {
  const HIDDEN_PAGE = page(
    'Basics',
    '[The course](_files/course.docx).',
    false,
  );
  const HIDDEN_MODULE = {
    ...START,
    '01-start/_category_.json': category('Start', 1, false),
    '02-next/_category_.json': category('Next', 2),
    [NEXT_ITEM]: wrapper({ ref: '../01-start/_files/course.docx' }),
    '02-next/02-more.md': page('More', 'More.'),
  };

  // The lock was that of the item, and no later run knows: the run that
  // publishes the page reads no file. So this one says it.
  const HIDDEN =
    /Locked on Canvas, and left locked\n {2}- 01-start\/_files\/course\.docx \(Canvas file \d+\), on 01-start\/01-basics\.md; \S+\.md had it locked\n {2}No student can see that page now, so the run left it locked\. [^\n]*publish the file in the Files area of the course as well\./;

  it('stays locked when its file item is pruned, and is named', async (t) => {
    for (const command of ['push', 'sync']) {
      for (const tree of [
        { ...ACROSS, [BASICS]: HIDDEN_PAGE },
        HIDDEN_MODULE,
      ]) {
        const { course } = await pushed(t, tree);
        assert.ok(!isOpen(course));
        course.remove(NEXT_ITEM);
        const out = await course.run(command, { pruneCanvas: true });
        assert.match(out, /1 item deleted/);
        assert.deepEqual(filePuts(course), []);
        assert.ok(!isOpen(course));
        assert.match(out, HIDDEN);
        assert.doesNotMatch(out, /Unlocked on Canvas|Skipped/);
        assert.equal(process.exitCode, 0);
        // And by no later run, which is why this one does.
        course.write(
          BASICS,
          page('Basics', '[The course](_files/course.docx).'),
        );
        course.write('01-start/_category_.json', category('Start', 1));
        const later = await course.run(command);
        assert.match(later, /published/);
        assert.doesNotMatch(later, /Locked on Canvas/);
        assert.ok(!isOpen(course));
      }
    }
  });

  it('is named when its file item goes to another file', async (t) => {
    const { course } = await pushed(t, {
      ...SHARED,
      [BASICS]: HIDDEN_PAGE,
      '01-start/_files/other.docx': 'other',
    });
    course.write(ITEM, wrapper({ ref: '_files/other.docx' }));
    const out = await course.run('push');
    assert.match(out, HIDDEN);
    assert.ok(!isOpen(course));
  });

  it('is not named when the file item was published', async (t) => {
    const { course } = await pushed(t, {
      ...ACROSS,
      [BASICS]: HIDDEN_PAGE,
      [NEXT_ITEM]: wrapper({
        ref: '../01-start/_files/course.docx',
        published: true,
      }),
    });
    course.remove(NEXT_ITEM);
    const out = await course.run('push', { pruneCanvas: true });
    assert.doesNotMatch(out, /Locked on Canvas/);
    assert.ok(isOpen(course));
  });

  it('is not named when another unpublished file item is on it', async (t) => {
    const { course } = await pushed(t, {
      ...ACROSS,
      [BASICS]: HIDDEN_PAGE,
      [ITEM]: wrapper(),
    });
    course.remove(NEXT_ITEM);
    const out = await course.run('push', { pruneCanvas: true });
    assert.doesNotMatch(out, /Locked on Canvas/);
    assert.ok(!isOpen(course));
  });

  it('is not named when somebody locked it and new bytes went up', async (t) => {
    const { course, id } = await pushed(t, { ...START, [BASICS]: HIDDEN_PAGE });
    course.canvas.file(id).published = false;
    course.write(DOCX, 'v2');
    const out = await course.run('push');
    assert.notEqual(embedded(course).canvas_file_id, id);
    assert.deepEqual(filePuts(course), []);
    assert.ok(!isOpen(course));
    assert.doesNotMatch(out, /Locked on Canvas|Unlocked on Canvas/);
  });

  it('stays locked when only the text of a file item links to it', async (t) => {
    // The text under the frontmatter of a file item never goes to Canvas.
    const { course } = await pushed(t, {
      ...ACROSS,
      [BASICS]: HIDDEN_PAGE,
      '02-next/_files/notes.pdf': 'notes',
      '02-next/03-notes.md':
        `${wrapper({ title: 'Notes', ref: '_files/notes.pdf', published: true })}\n` +
        '[The course](../01-start/_files/course.docx).\n',
    });
    course.remove(NEXT_ITEM);
    await course.run('push', { pruneCanvas: true });
    assert.deepEqual(filePuts(course), []);
    assert.ok(!isOpen(course));
  });

  it('is unlocked when one of two pages on it is one they can see', async (t) => {
    const { course, id } = await pushed(t, {
      ...ACROSS,
      [BASICS]: HIDDEN_PAGE,
      '02-next/02-more.md': page(
        'More',
        '[The course](../01-start/_files/course.docx).',
      ),
    });
    course.remove(NEXT_ITEM);
    const out = await course.run('push', { pruneCanvas: true });
    assert.deepEqual(filePuts(course), [[id, { locked: false }]]);
    assert.match(out, REPORT);
  });
});

describe('a file somebody locked under a published file item since the last sync', () => {
  // The item reads as unpublished in Canvas from then on, but the lock was not
  // its author's doing, so the item takes nothing along when it goes.
  const OPEN = {
    ...SHARED,
    [ITEM]: wrapper({ published: true }),
  };
  const OPEN_ACROSS = {
    ...ACROSS,
    [NEXT_ITEM]: wrapper({
      ref: '../01-start/_files/course.docx',
      published: true,
    }),
  };
  for (const [how, tree, edit] of [
    ['is pruned', OPEN, (course) => course.remove(ITEM)],
    ['goes with its module', OPEN_ACROSS, (course) => course.remove('02-next')],
    [
      'goes to another file',
      OPEN,
      (course) => {
        course.write('01-start/_files/handout.docx', 'handout');
        course.write(
          ITEM,
          wrapper({ ref: '_files/handout.docx', published: true }),
        );
      },
    ],
  ]) {
    it(`stays locked and is named when that item ${how}`, async (t) => {
      for (const command of ['push', 'sync']) {
        const { course, id } = await pushed(t, tree);
        assert.ok(isOpen(course, id));
        course.canvas.file(id).published = false;
        edit(course);
        const out = await course.run(command, { pruneCanvas: true });
        assert.ok(!isOpen(course, id));
        assert.deepEqual(
          filePuts(course).filter(([, body]) => body.locked === false),
          [],
        );
        assert.match(out, LEFT);
        assert.doesNotMatch(out, /Unlocked on Canvas/);
        assert.equal(process.exitCode, 0);
      }
    });
  }

  it('stays locked when no sync recorded a publish state', async (t) => {
    const { course, id } = await pushed(t, SHARED);
    const state = course.state();
    delete state.modules['01-start'].items[ITEM].published;
    course.setState(state);
    course.remove(ITEM);
    const out = await course.run('push', { pruneCanvas: true });
    assert.ok(!isOpen(course, id));
    assert.match(out, LEFT);
  });

  it('stays locked when another row without a module item says unpublished', async (t) => {
    // Two rows as a run that stopped leaves them: the file recorded, and no
    // module item yet. What one of them says is not what the other said.
    const other = '02-next/00-notes.md';
    const { course, id } = await pushed(t, {
      ...OPEN_ACROSS,
      [other]: wrapper({ title: 'Notes', ref: '_files/notes.docx' }),
      '02-next/_files/notes.docx': 'notes',
    });
    const state = course.state();
    const { items } = state.modules['02-next'];
    for (const itemPath of [NEXT_ITEM, other]) {
      const { canvas_id: canvasId, title, published } = items[itemPath];
      course.canvas.dropItem(items[itemPath].module_item_id);
      items[itemPath] = {
        canvas_type: 'file',
        canvas_id: canvasId,
        title,
        published,
      };
    }
    course.setState(state);
    course.canvas.file(id).published = false;
    course.remove('02-next');
    const out = await course.run('push', { pruneCanvas: true });
    assert.ok(!isOpen(course, id));
    assert.deepEqual(filePuts(course), []);
    assert.match(out, LEFT);
    assert.doesNotMatch(out, /Unlocked on Canvas/);
  });
});

describe('an embedded file whose unpublished file item was deleted in Canvas', () => {
  const PULLED =
    /Locked on Canvas[^\n]*\n {2}- 01-start\/_files\/course\.docx \(Canvas file \d+\), on 01-start\/01-basics\.md; 01-start\/02-word\.md had it locked\n/;
  /** The item is gone in Canvas, which leaves the lock, and maybe here. */
  const gone = async (t, { here = true, tree = SHARED, item = ITEM } = {}) => {
    const { course, id } = await pushed(t, tree);
    const [folder] = item.split('/');
    const { module_item_id: itemId } =
      course.state().modules[folder].items[item];
    course.canvas.dropItem(itemId);
    if (here) course.remove(item);
    assert.ok(!isOpen(course, id));
    return { course, id };
  };
  const rowOf = (course, item = ITEM) =>
    course.state().modules[item.split('/')[0]]?.items[item];

  it('is unlocked when its wrapper is gone here as well', async (t) => {
    for (const command of ['push', 'sync']) {
      const { course, id } = await gone(t);
      const out = await course.run(command);
      assert.equal(rowOf(course), undefined);
      assert.deepEqual(written(course), [
        `PUT /api/v1/files/${id} {"locked":false}`,
      ]);
      assert.ok(isOpen(course, id));
      assert.match(out, REPORT);
      assert.equal(process.exitCode, 0);
      assert.match(await course.run('status'), /Nothing to do/);
    }
  });

  it('is unlocked when a sync deletes the wrapper here', async (t) => {
    const { course, id } = await gone(t, { here: false });
    const out = await course.run('sync', { pruneLocal: true });
    assert.throws(() => course.read(ITEM), { code: 'ENOENT' });
    assert.deepEqual(filePuts(course), [[id, { locked: false }]]);
    assert.ok(isOpen(course, id));
    assert.match(out, REPORT);
  });

  it('is unlocked when its whole module is gone', async (t) => {
    for (const here of [true, false]) {
      const { course, id } = await pushed(t, ACROSS);
      const { canvas_module_id: moduleId } = course.state().modules['02-next'];
      course.canvas.dropModule(moduleId);
      if (here) course.remove('02-next');
      const out = await course.run('sync', { pruneLocal: true });
      assert.equal(course.state().modules['02-next'], undefined);
      assert.deepEqual(filePuts(course), [[id, { locked: false }]]);
      assert.ok(isOpen(course, id));
      assert.match(out, REPORT);
    }
  });

  it('stays locked while the wrapper is still here', async (t) => {
    const { course, id } = await gone(t, { here: false });
    await course.run('sync');
    assert.deepEqual(filePuts(course), []);
    assert.ok(!isOpen(course, id));
    assert.equal(rowOf(course).published, false);
  });

  it('stays locked while another file item is on it', async (t) => {
    const other = '01-start/03-again.md';
    const { course, id } = await gone(t, {
      tree: { ...SHARED, [other]: wrapper({ title: 'Again' }) },
    });
    const out = await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
    assert.ok(!isOpen(course, id));
    assert.doesNotMatch(out, /Locked on Canvas|Unlocked on Canvas/);
  });

  it('is named and left when the item was published at the last sync', async (t) => {
    // Somebody locked the file, or unpublished the item, before it was deleted.
    const { course, id } = await pushed(t, {
      ...SHARED,
      [ITEM]: wrapper({ published: true }),
    });
    course.canvas.dropItem(rowOf(course).module_item_id);
    course.canvas.file(id).published = false;
    course.remove(ITEM);
    const out = await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
    assert.ok(!isOpen(course, id));
    assert.match(out, LEFT);
    assert.equal(process.exitCode, 0);
  });

  it('is named by a pull, which leaves Canvas as it is', async (t) => {
    for (const here of [true, false]) {
      const { course, id } = await gone(t, { here });
      const out = await course.run('pull', { pruneLocal: !here });
      assert.equal(rowOf(course), undefined);
      assert.deepEqual(course.canvas.writes(), []);
      assert.ok(!isOpen(course, id));
      assert.match(out, PULLED);
      assert.match(out, /a pull changes nothing on Canvas/);
      assert.match(out, /publish it in the Files area of the course/);
      assert.equal(process.exitCode, 0);

      // Nothing knows whose lock it was by then, so no later run opens it.
      await course.run('push');
      assert.ok(!isOpen(course, id));
    }
  });

  it('is named before a pull, which is the last run that knows whose lock it is', async (t) => {
    for (const here of [true, false]) {
      const { course, id } = await gone(t, { here });
      course.canvas.reset();
      const ahead = await course.run('pull', {
        pruneLocal: !here,
        dryRun: true,
      });
      assert.match(
        ahead,
        /Locked on Canvas, and would be left locked\n {2}- 01-start\/_files\/course\.docx \(Canvas file \d+\), on 01-start\/01-basics\.md; 01-start\/02-word\.md has it locked\n/,
      );
      assert.match(ahead, /a pull changes nothing on Canvas/);
      assert.match(
        ahead,
        /A `push` or a `sync` in its place would unlock the file\./,
      );
      assert.deepEqual(course.canvas.writes(), []);
      assert.deepEqual(
        course.canvas
          .requests()
          .filter(({ url }) => new URL(url).pathname.endsWith(`/files/${id}`))
          .map(({ method }) => method),
        ['GET'],
      );
      assert.notEqual(rowOf(course), undefined);
      assert.equal(process.exitCode, 0);
    }
  });

  it('costs a pull one request when only a page students cannot see shows it', async (t) => {
    const { course, id } = await gone(t, {
      tree: {
        ...SHARED,
        [BASICS]: page('Basics', '[The course](_files/course.docx).', false),
      },
    });
    const out = await course.run('pull');
    assert.equal(course.canvas.count('GET', new RegExp(`/files/${id}$`)), 1);
    // The last run that knows whose lock it was: the row is gone after it.
    assert.match(
      out,
      /Locked on Canvas, and left locked\n[^\n]*\n {2}No student can see that page now/,
    );
    assert.deepEqual(course.canvas.writes(), []);
  });
});

describe('an embedded file whose binary an unpublished file item stands for', () => {
  it('stays locked when that file item went to a file of its own', async (t) => {
    // The state is the one from before an upload: its id answers with the
    // replacement. The bytes here are others by now, so the file item goes to a
    // place of its own and leaves the file to the page.
    const { course } = await pushed(t, SHARED);
    const before = course.state();
    course.write(DOCX, 'v2');
    await course.run('push');
    const id = embedded(course).canvas_file_id;
    course.setState(before);
    course.write(DOCX, 'v3');

    const out = await course.run('sync');
    const { canvas_id: own } = course.state().modules['01-start'].items[ITEM];
    assert.notEqual(own, id, 'the shape this is about');
    assert.ok(!isOpen(course, id));
    assert.ok(!isOpen(course, own));
    assert.deepEqual(
      filePuts(course).filter(([, body]) => body.locked !== undefined),
      [[own, { locked: true }]],
    );
    assert.doesNotMatch(out, /Unlocked on Canvas/);
  });
});

describe('a pruned file item whose binary a page outside the run links', () => {
  const MORE = '02-next/02-more.md';
  /** Pushed with the item, which then goes while a page comes to link its file. */
  async function pruned(t, { published, locked }) {
    const course = filesCourse(t, {
      ...ACROSS,
      [BASICS]: page('Basics', 'Nothing yet.'),
      [NEXT_ITEM]: page('Late', 'Late.'),
      [ITEM]: wrapper({ published }),
    });
    await course.run('push');
    const { canvas_id: id } = course.state().modules['01-start'].items[ITEM];
    if (locked) course.canvas.file(id).published = false;
    course.remove(ITEM);
    course.write(MORE, page('More', '[It](../01-start/_files/course.docx).'));
    await course.run('push', { module: '01-start', pruneCanvas: true });
    const kept = course.canvas.file(id) !== undefined;
    assert.equal(course.state().modules['01-start'].items[ITEM], undefined);
    return { course, id, kept };
  }

  it('leaves a file somebody locked, and the page takes it locked', async (t) => {
    const { course, id, kept } = await pruned(t, {
      published: true,
      locked: true,
    });
    assert.ok(kept);
    assert.ok(!isOpen(course, id));
    const out = await course.run('push');
    assert.equal(embedded(course).canvas_file_id, id);
    assert.ok(!isOpen(course));
    assert.match(out, /Locked on Canvas, and left locked/);
  });

  for (const published of [true, false]) {
    const what = published ? 'an open file' : 'a file the item had closed';
    it(`takes ${what} along, and the page has it open`, async (t) => {
      const { course, kept } = await pruned(t, { published });
      assert.ok(!kept);
      await course.run('push');
      assert.ok(isOpen(course));
    });
  }
});

describe('two local files that an older version put on one Canvas file', () => {
  const HERE = '01-start/_files/course.docx';
  const THERE = '02-next/_files/course.docx';
  const NAMED =
    /Locked on Canvas, and left locked\n {2}- 01-start\/_files\/course\.docx \(Canvas file \d+\), on 01-start\/01-basics\.md\n/;

  /** Both on the file of the second one, which is closed. */
  async function onOne(t, { item }) {
    const { course } = await pushed(t, {
      ...ACROSS,
      [THERE]: 'v1',
      [NEXT_ITEM]: item ? wrapper() : page('Late', 'Late.'),
      [BASICS]: page(
        'Basics',
        '[It](_files/course.docx), [it](../02-next/_files/course.docx).',
      ),
    });
    const state = course.state();
    course.canvas.dropFile(state.files[HERE].canvas_file_id);
    state.files[HERE] = { ...state.files[THERE] };
    course.setState(state);
    const { canvas_file_id: shared } = state.files[THERE];
    course.canvas.file(shared).published = false;
    return { course, shared };
  }

  for (const [who, item] of [
    ['a file item closes', true],
    ['somebody locked', false],
  ]) {
    it(`names the file one of them gets of its own, locked as the one ${who}`, async (t) => {
      const { course, shared } = await onOne(t, { item });
      course.write(HERE, 'v2');
      const out = await course.run('push');
      const { canvas_file_id: own } = course.state().files[HERE];
      assert.notEqual(own, shared);
      assert.ok(!isOpen(course, own));
      assert.ok(!isOpen(course, shared));
      assert.match(out, NAMED);
      assert.equal(out.match(NAMED).length, 1);
      await course.run('push');
      assert.deepEqual(course.canvas.writes(), []);
    });
  }
});

it('leaves an open file alone when its file item goes with its module', async (t) => {
  // No answer about the file is in hand there, so the run reads it.
  const { course } = await pushed(t, {
    ...ACROSS,
    [NEXT_ITEM]: wrapper({
      ref: '../01-start/_files/course.docx',
      published: true,
    }),
  });
  assert.ok(isOpen(course));
  course.remove('02-next');
  const out = await course.run('push', { pruneCanvas: true });
  assert.match(out, /1 module deleted/);
  assert.deepEqual(filePuts(course), []);
  assert.doesNotMatch(out, /Locked on Canvas|Unlocked on Canvas/);
});

it('asks nothing more of Canvas for a file that is not locked', async (t) => {
  const { course } = await pushed(t, {
    ...SHARED,
    [ITEM]: wrapper({ published: true }),
  });
  assert.deepEqual(filePuts(course), []);
  course.write(DOCX, 'v2');
  await course.run('push');
  assert.deepEqual(filePuts(course), []);
  course.remove(ITEM);
  const out = await course.run('push', { pruneCanvas: true });
  assert.deepEqual(filePuts(course), []);
  assert.doesNotMatch(out, REPORT);
});

describe('a page that comes to show the file its file item goes away from', () => {
  const OTHER = '01-start/_files/handout.docx';
  const LATE = '01-start/04-late.md';
  const LOCKED = /Locked on Canvas[^\n]*\n {2}- 01-start\/_files\/course\.docx/;
  /**
   * A file item alone is on the file. Before one push it goes to another
   * binary, and a page links the first one: `first` says whether that page is
   * before the item in the module. A published item's file was locked by hand.
   * Students see the page unless `hidden` says that they do not.
   */
  const moved = async (t, published, first, { hidden = false } = {}) => {
    const course = filesCourse(t, {
      '01-start/_category_.json': category('Start', 1),
      [BASICS]: page('Basics', 'Nothing yet.'),
      [ITEM]: wrapper({ published }),
      [LATE]: page('Late', 'Nothing yet.', !hidden),
      [DOCX]: 'v1',
      [OTHER]: 'handout',
    });
    await course.run('push');
    const id = course.state().modules['01-start'].items[ITEM].canvas_id;
    if (published) course.canvas.file(id).published = false;
    course.write(ITEM, wrapper({ ref: '_files/handout.docx', published }));
    course.write(
      first ? BASICS : LATE,
      page('Shows', '[The course](_files/course.docx).', !hidden),
    );
    return { course, id };
  };
  const deleted = (course) =>
    written(course).filter((line) => /^DELETE .*\/files\/\d+/.test(line));

  for (const first of [true, false]) {
    const order = first ? 'before' : 'after';
    it(`keeps a file somebody locked, the page ${order} the item`, async (t) => {
      const { course, id } = await moved(t, true, first);
      const out = await course.run('push');

      assert.equal(process.exitCode, 0);
      assert.deepEqual(deleted(course), []);
      assert.equal(embedded(course).canvas_file_id, id);
      assert.ok(!isOpen(course), 'the lock somebody set is still there');
      assert.match(out, LOCKED);
    });

    it(`opens what the item had closed and says so, the page ${order} the item`, async (t) => {
      const { course, id } = await moved(t, false, first);
      const out = await course.run('push');

      assert.deepEqual(deleted(course), []);
      assert.equal(embedded(course).canvas_file_id, id);
      assert.ok(isOpen(course));
      assert.match(out, REPORT);
    });

    for (const published of [true, false]) {
      const who = published ? 'somebody locked' : 'the item had closed';
      it(`keeps a file ${who} closed for an unpublished page, the page ${order} the item`, async (t) => {
        const { course, id } = await moved(t, published, first, {
          hidden: true,
        });
        const out = await course.run('push');

        assert.equal(process.exitCode, 0);
        assert.deepEqual(deleted(course), []);
        assert.equal(embedded(course).canvas_file_id, id);
        assert.ok(!isOpen(course), 'an unpublished page opens nothing');
        assert.doesNotMatch(out, REPORT);
      });
    }

    it(`keeps an open file for an unpublished page, the page ${order} the item`, async (t) => {
      const { course, id } = await moved(t, true, first, { hidden: true });
      course.canvas.file(id).published = true;
      await course.run('push');

      assert.deepEqual(deleted(course), []);
      assert.equal(embedded(course).canvas_file_id, id);
      assert.ok(isOpen(course));
    });
  }

  it('is kept for an unpublished page of a module the run leaves out', async (t) => {
    const { course, id } = await moved(t, true, true, { hidden: true });
    course.write('02-next/_category_.json', category('Next', 2));
    course.write(
      '02-next/01-more.md',
      page('More', '[The course](../01-start/_files/course.docx).', false),
    );
    course.write(BASICS, page('Basics', 'Nothing yet.', false));
    await course.run('push', { module: '01-start' });

    assert.deepEqual(deleted(course), []);
    assert.equal(course.canvas.file(id).published, false);
    await course.run('push');
    assert.equal(embedded(course).canvas_file_id, id);
    assert.ok(!isOpen(course));
  });

  it('is kept while a page could not be read to say what it links', async (t) => {
    const { course, id } = await moved(t, true, true, { hidden: true });
    course.write(BASICS, page('Basics', 'Nothing yet.', false));
    course.write('02-next/_category_.json', category('Next', 2));
    course.write('02-next/01-more.md', '---\ntitle: [More\n---\n\nMore.\n');
    await course.run('push', { module: '01-start' });

    assert.deepEqual(deleted(course), []);
    assert.equal(course.canvas.file(id).published, false);
  });

  it('goes with the item when no page links the binary', async (t) => {
    const { course, id } = await moved(t, true, true, { hidden: true });
    course.write(BASICS, page('Basics', 'Nothing yet.', false));
    await course.run('push');

    assert.equal(deleted(course).length, 1);
    assert.match(deleted(course)[0], new RegExp(`/files/${id}`));
  });

  it('is not done for a file item that comes to it, which sets its own lock', async (t) => {
    // The unpublished item goes to the binary that the published one leaves.
    // Its module item is on the file its row names, and that one alone closes.
    const FIRST = '01-start/00-first.md';
    const course = filesCourse(t, {
      '01-start/_category_.json': category('Start', 1),
      [FIRST]: wrapper({ title: 'First' }),
      [ITEM]: wrapper({ ref: '_files/handout.docx', published: true }),
      [DOCX]: 'v1',
      [OTHER]: 'handout',
      '01-start/_files/third.docx': 'third',
    });
    await course.run('push');
    course.write(
      FIRST,
      wrapper({ title: 'First', ref: '_files/handout.docx' }),
    );
    course.write(ITEM, wrapper({ ref: '_files/third.docx', published: true }));
    await course.run('push');

    assert.equal(process.exitCode, 0);
    const { items, canvas_module_id: moduleId } =
      course.state().modules['01-start'];
    const listed = course.canvas.items(moduleId);
    for (const [itemPath, bytes, open] of [
      [FIRST, 'handout', false],
      [ITEM, 'third', true],
    ]) {
      const row = items[itemPath];
      const on = listed.find((item) => item.id === row.module_item_id);
      assert.equal(String(on.content_id), String(row.canvas_id), itemPath);
      const file = course.canvas.file(row.canvas_id);
      assert.equal(file.bytes.toString(), bytes);
      assert.equal(file.published !== false, open, itemPath);
    }
  });
});

describe('new bytes for a page whose file item went to another file', () => {
  const OTHER = '01-start/_files/handout.docx';
  /** The page comes first in the module, so its bytes go up first. */
  const changed = async (t, published, tree = SHARED, item = ITEM) => {
    const ref = item === ITEM ? '_files' : '../01-start/_files';
    const { course, id } = await pushed(t, {
      ...tree,
      [item]: wrapper({ ref: `${ref}/course.docx`, published }),
    });
    course.canvas.file(id).published = false;
    course.write(OTHER, 'handout');
    course.write(item, wrapper({ ref: `${ref}/handout.docx`, published }));
    course.write(DOCX, 'v2');
    return course;
  };

  it('stay locked when somebody locked the file, which is named', async (t) => {
    const course = await changed(t, true);
    const out = await course.run('push');
    assert.ok(!isOpen(course));
    assert.deepEqual(course.shown('basics'), ['v2']);
    assert.match(out, LEFT);
  });

  it('are opened when the lock was that of the item, which is said', async (t) => {
    const course = await changed(t, false);
    const out = await course.run('push');
    const { canvas_id: other } = course.state().modules['01-start'].items[ITEM];
    assert.ok(isOpen(course));
    assert.match(out, REPORT);
    assert.ok(!isOpen(course, other), 'its own file is closed');
    assert.equal(course.canvas.file(other).bytes.toString(), 'handout');
    assert.deepEqual(course.shown('basics'), ['v2']);
  });

  it('are opened by the run for the item after one for the page alone', async (t) => {
    const course = await changed(t, false, ACROSS, NEXT_ITEM);
    await course.run('push', { module: '01-start' });
    assert.match(await course.run('push'), REPORT);
    assert.ok(isOpen(course));
    assert.deepEqual(course.shown('basics'), ['v2']);
  });

  for (const published of [true, false]) {
    it(`stay locked in a run for the page alone, the item ${published ? '' : 'un'}published`, async (t) => {
      const course = await changed(t, published, ACROSS, NEXT_ITEM);
      const out = await course.run('push', { module: '01-start' });
      assert.ok(!isOpen(course));
      assert.deepEqual(course.shown('basics'), ['v2']);
      // The item is on the file until the run for its own module.
      assert.doesNotMatch(out, /Locked on Canvas/);
    });
  }

  it('stay locked when two files here share the one on Canvas', async (t) => {
    // What a release up to 2.0.0-beta.1 could make: the page's file and the
    // item's are two here and one there. The page gets a file of its own.
    const { course, id } = await pushed(t, {
      ...START,
      [OTHER]: 'v1',
      [ITEM]: wrapper({ ref: '_files/handout.docx', published: true }),
    });
    const state = course.state();
    const row = state.modules['01-start'].items[ITEM];
    const left = row.canvas_id;
    row.canvas_id = id;
    course.setState(state);
    course.canvas.replaceFile(left, id);
    course.canvas.file(id).published = false;
    course.write(DOCX, 'v2');
    await course.run('push');
    assert.notEqual(embedded(course).canvas_file_id, id);
    assert.ok(!isOpen(course));
    assert.deepEqual(course.shown('basics'), ['v2']);
    assert.equal(course.canvas.file(id).bytes.toString(), 'v1');
  });
});

describe('the heading over a locked file', () => {
  const BEFORE = 'Locked on Canvas, and left locked\n';
  const FOR_ITEM = 'Locked on Canvas for an unpublished file item\n';

  it('says so of one the run locked for an unpublished file item', async (t) => {
    // `p4f-g1b-push` and `p4f-g1c-push`: the file is new in that run.
    for (const command of ['push', 'sync']) {
      const course = filesCourse(t, SHARED);
      const out = await course.run(command);
      assert.ok(out.includes(`${FOR_ITEM}  - ${DOCX}`), out);
      assert.ok(!out.includes(BEFORE));
    }
  });

  it('says so of one that was locked, in every command that leaves it', async (t) => {
    for (const command of ['push', 'sync']) {
      const { course, id } = await pushed(t, START);
      course.canvas.file(id).published = false;
      course.write(DOCX, 'v2');
      const out = await course.run(command);
      assert.ok(out.includes(`${BEFORE}  - ${DOCX}`), out);
      assert.ok(!out.includes(FOR_ITEM));
    }
    const { course } = await pushed(t, SHARED);
    const row = course.state().modules['01-start'].items[ITEM];
    course.canvas.dropItem(row.module_item_id);
    course.remove(ITEM);
    const out = await course.run('pull');
    assert.ok(out.includes(`${BEFORE}  - ${DOCX}`), out);
    assert.ok(!out.includes(FOR_ITEM));
  });

  it('stands twice when a run has both, and under --quiet as well', async (t) => {
    const more = '01-start/_files/more.docx';
    const { course } = await pushed(t, {
      ...SHARED,
      [BASICS]: page(
        'Basics',
        '[A](_files/course.docx) [B](_files/more.docx).',
      ),
      [more]: 'm1',
    });
    course.canvas.file(course.state().files[more].canvas_file_id).published =
      false;
    course.write(DOCX, 'v2');
    course.write(more, 'm2');
    log.configure({ quiet: true });
    try {
      const out = await course.run('push');
      assert.ok(out.includes(`${BEFORE}  - ${more}`), out);
      assert.ok(out.includes(`${FOR_ITEM}  - ${DOCX}`), out);
    } finally {
      log.configure({ quiet: false });
    }
  });
});

describe('new contents for a file that an unpublished file item closes', () => {
  const CLOSED =
    /Locked on Canvas[^\n]*\n {2}- 01-start\/_files\/course\.docx \(Canvas file \d+\), on 01-start\/01-basics\.md; 01-start\/02-word\.md closes it\n {2}Students cannot open it from that page, new contents and all\./;

  it('are named by the run that uploads them, and by no later one', async (t) => {
    for (const command of ['push', 'sync']) {
      const { course } = await pushed(t, SHARED);
      course.write(DOCX, 'v2');
      const out = await course.run(command);
      assert.match(out, /2 items updated/);
      assert.match(out, CLOSED);
      assert.match(out, /publish <path>/);
      assert.equal(process.exitCode, 0);
      assert.doesNotMatch(await course.run(command), /Locked on Canvas/);
    }
  });

  it('are named by the first push', async (t) => {
    const course = filesCourse(t, SHARED);
    assert.match(await course.run('push'), CLOSED);
  });

  it('are named by a run for the module of the file item alone', async (t) => {
    const { course } = await pushed(t, ACROSS);
    course.write(DOCX, 'v2');
    const out = await course.run('push', { module: '02-next' });
    assert.match(
      out,
      /Locked on Canvas[^\n]*\n.*02-next\/01-word\.md closes it/,
    );
  });

  it('are not named when no page students can see shows the file', async (t) => {
    const { course } = await pushed(t, {
      ...SHARED,
      [BASICS]: page('Basics', '[The course](_files/course.docx).', false),
    });
    course.write(DOCX, 'v2');
    assert.doesNotMatch(await course.run('push'), /Locked on Canvas/);
  });

  it('are not named when the file item is published', async (t) => {
    const { course } = await pushed(t, {
      ...SHARED,
      [ITEM]: wrapper({ published: true }),
    });
    course.write(DOCX, 'v2');
    assert.doesNotMatch(await course.run('push'), /Locked on Canvas/);
  });

  describe('when that file item is gone on Canvas', () => {
    const GONE =
      /; 01-start\/02-word\.md closes it\n {2}Students cannot open it from that page, new contents and all\. [^\n]*`published: false`[^\n]*gone on Canvas[^\n]*\n/;
    const dropped = async (t, tree = SHARED) => {
      const course = filesCourse(t, tree);
      await course.run('push');
      const { module_item_id: itemId } =
        course.state().modules['01-start'].items[ITEM];
      course.canvas.dropItem(itemId);
      return { course };
    };

    it('do not come with the advice to publish it', async (t) => {
      for (const command of ['push', 'sync']) {
        const { course } = await dropped(t);
        course.write(DOCX, 'v2');
        const out = await course.run(command);
        assert.match(out, GONE);
        assert.match(
          out,
          /This one is gone on Canvas, so publishing it here opens nothing\. To open the file, delete the item here and sync, or put the item back on Canvas with `published: true` in it \(/,
        );
        assert.match(out, /Needs a decision/);
        assert.doesNotMatch(out, /publish <path>/);
        assert.ok(!isOpen(course));
      }
    });

    it('nor when the item is as it was, and a page takes the file', async (t) => {
      for (const command of ['push', 'sync']) {
        const { course } = await dropped(t, {
          ...SHARED,
          [BASICS]: page('Basics', 'No link.'),
        });
        course.write(
          BASICS,
          page('Basics', '[The course](_files/course.docx).'),
        );
        const out = await course.run(command);
        assert.match(out, GONE);
        assert.match(out, /Orphaned locally/);
        assert.doesNotMatch(out, /publish <path>/);
      }
    });

    const named = (ref, rest) =>
      new RegExp(
        `ocked on Canvas for an unpublished file item\\n {2}- ${ref}[^;\\n]*, on ` +
          `01-start/01-basics\\.md; 01-start/02-word\\.md closes it\\n {2}${rest}`,
      );
    const OUT_OF_SIGHT =
      'No student can see that page now, and the file stays closed when you ' +
      'publish it\\. [^\\n]*This one is gone on Canvas';
    /** What the previews of a command and the command print. */
    const printed = async (course, command) => {
      const texts = [await course.run(command, { dryRun: true })];
      assert.deepEqual(course.canvas.writes(), []);
      if (command === 'sync') texts.push(await course.run('status'));
      return [...texts, await course.run(command)];
    };

    it('name the file for a page that no student can see', async (t) => {
      const text = '[The course](_files/course.docx).';
      for (const command of ['push', 'sync']) {
        for (const pageFirst of [true, false]) {
          const { course } = await dropped(t, {
            ...SHARED,
            [BASICS]: page('Basics', text, false),
          });
          course.write(DOCX, 'v2');
          for (const out of await printed(course, command)) {
            assert.match(out, named(DOCX, OUT_OF_SIGHT));
            assert.equal(out.split(`- ${DOCX}`).length, 2, 'named once');
            assert.match(
              out,
              /so publishing it here opens nothing\. To open the file, delete the item here, publish the page and sync, or put the item back on Canvas with `published: true` in it \(the report says how, under "Needs a decision" or "Orphaned locally"\)\. If students should not have it, take the link off the page\.\n/,
            );
            assert.doesNotMatch(out, /publish <path>/);
          }

          // What the line says: the page alone opens nothing.
          course.write(BASICS, page('Basics', text));
          if (pageFirst) {
            await course.run(command);
            assert.ok(!isOpen(course));
          }
          course.remove(ITEM);
          await course.run(command);
          assert.ok(isOpen(course));
        }
      }
    });

    // Seed 3393 of the lock fuzz: the item comes to another binary here, which
    // the run sends for a page, and nothing of the item is sent.
    it('name the file that the item came to since', async (t) => {
      const other = '01-start/_files/other.docx';
      for (const command of ['push', 'sync']) {
        for (const published of [true, false]) {
          const { course } = await dropped(t, {
            ...SHARED,
            [BASICS]: page('Basics', 'No link.', published),
          });
          const opened = () =>
            isOpen(course, course.state().files[other].canvas_file_id);
          const text = '[Other](_files/other.docx).';
          course.write(other, 'other');
          course.write(ITEM, wrapper({ ref: '_files/other.docx' }));
          course.write(BASICS, page('Basics', text, published));
          for (const out of await printed(course, command)) {
            assert.match(
              out,
              named(
                other,
                published ? 'Students cannot open it' : OUT_OF_SIGHT,
              ),
            );
            assert.match(
              out,
              /so publishing it here opens nothing\. To open the file, put the item back on Canvas with `published: true` in it \([^)\n]*\)\. Deleting the item here does not open it, because the item was on another file when it went from Canvas: publish the file in the Files area of the course as well then\. If students/,
            );
            assert.equal(out.split(`- ${other}`).length, 2, 'named once');
            assert.doesNotMatch(out, /publish <path>/);
          }
          assert.ok(!opened());

          // What the line says: the item made anew opens it, and not without.
          course.write(BASICS, page('Basics', text));
          course.remove(ITEM);
          await course.run(command);
          assert.ok(!opened());
          course.write(
            ITEM,
            wrapper({ ref: '_files/other.docx', published: true }),
          );
          await course.run('push');
          assert.ok(opened());
        }
      }
    });

    // What the advice was: the item published here, and a sync. And what the
    // line says in its place.
    it('stay closed when the item is published here', async (t) => {
      for (const command of ['push', 'sync']) {
        const { course } = await dropped(t);
        course.write(DOCX, 'v2');
        await course.run('push');
        course.write(ITEM, wrapper({ published: true }));
        await course.run(command);
        assert.deepEqual(course.canvas.writes(), []);
        assert.ok(!isOpen(course));
      }
    });

    it('are opened by the run that finds the item deleted here', async (t) => {
      for (const command of ['push', 'sync']) {
        const { course } = await dropped(t);
        course.write(DOCX, 'v2');
        await course.run('push');
        course.remove(ITEM);
        assert.match(await course.run(command), REPORT);
        assert.ok(isOpen(course));
      }
    });

    it('take the state of the item that a push makes anew', async (t) => {
      for (const published of [true, false]) {
        const { course } = await dropped(t);
        course.write(DOCX, 'v2');
        await course.run('push');
        const state = course.state();
        delete state.modules['01-start'].items[ITEM];
        course.setState(state);
        course.write(ITEM, wrapper({ published }));
        const out = await course.run('push');
        assert.match(out, /1 item created/);
        assert.equal(isOpen(course), published);
      }
    });
  });
});

describe('an unpublished file item whose upload fails', () => {
  const row = (course) => course.state().modules['01-start'].items[ITEM];
  // The page sends the file for both, or the file item sends it for itself.
  const TREES = [SHARED, { ...SHARED, [BASICS]: page('Basics', 'No link.') }];

  async function isFinished(course, command) {
    process.exitCode = 0;
    await course.run(command);
    assert.equal(process.exitCode, 0);
    assert.ok(!isOpen(course, row(course).canvas_id));
    assert.equal(row(course).published, false);
    assert.match(course.read(ITEM), /^published: false$/m);
    assert.match(await course.run('status'), /Nothing to do/);
  }

  it('is still recorded as unpublished when its file is locked', async (t) => {
    for (const tree of TREES) {
      for (const command of ['push', 'sync']) {
        const course = filesCourse(t, tree);
        await course.run('push');
        course.write(DOCX, 'v2');
        course.canvas.failNext('POST', /\/files$/);
        await course.run(command);
        assert.equal(process.exitCode, 1);
        assert.ok(!isOpen(course, row(course).canvas_id));
        assert.equal(row(course).published, false);
        await isFinished(course, command);
      }
    }
  });
});

describe('a new unpublished file item whose upload fails', () => {
  const NEW = '01-start/00-again.md';

  it('is named as what closes the file its page sent', async (t) => {
    const course = filesCourse(t, {
      ...START,
      [BASICS]: page('Basics', 'Text.'),
    });
    await course.run('push');
    course.write(BASICS, START[BASICS]);
    course.write(NEW, wrapper());
    course.canvas.failNext('POST', /\/files$/);
    const out = await course.run('push');
    assert.equal(process.exitCode, 1);
    assert.ok(!isOpen(course), 'the run of the page locked it for the item');
    assert.match(out, /on Canvas for an unpublished file item\n.*closes it/);
    assert.doesNotMatch(out, /somebody may have locked it/);
  });

  it('keeps the file closed that another item goes away from', async (t) => {
    const { course, id } = await pushed(t, SHARED);
    course.write('01-start/_files/handout.docx', 'handout');
    course.write(ITEM, wrapper({ ref: '_files/handout.docx' }));
    course.write(NEW, wrapper());
    course.canvas.failNext('POST', /\/files$/);
    const out = await course.run('push');
    course.canvas.failNext(null, /./);
    assert.equal(process.exitCode, 1);
    assert.ok(!isOpen(course, id));
    assert.doesNotMatch(out, /Unlocked on Canvas/);
  });
});

describe('a sync that prunes one side', () => {
  it('says nothing of the other', async (t) => {
    const { course } = await pushed(t, SHARED);
    course.remove(ITEM);
    const canvas = await course.run('sync', { pruneCanvas: true });
    assert.match(canvas, /1 locally-deleted item to remove from Canvas/);
    assert.doesNotMatch(canvas, /to remove from course\//);

    const row = course.state().modules['01-start'].items[BASICS];
    course.canvas.dropItem(row.module_item_id);
    course.write('01-start/03-more.md', page('More', 'More.'));
    const local = await course.run('sync', { pruneLocal: true });
    assert.match(local, /1 file gone from Canvas, to delete here/);
    assert.doesNotMatch(local, /to remove from Canvas/);
  });

  it('says that there was nothing on the one it was to prune', async (t) => {
    const { course } = await pushed(t, SHARED);
    for (const [flag, said] of [
      ['pruneCanvas', /nothing to remove from Canvas\./],
      ['pruneLocal', /nothing to remove from course\/\./],
    ]) {
      const out = await course.run('sync', { [flag]: true });
      assert.equal(out.match(/nothing to remove/g)?.length, 1, out);
      assert.match(out, said);
    }
    const both = await course.run('sync', {
      pruneCanvas: true,
      pruneLocal: true,
    });
    assert.doesNotMatch(both, /nothing to remove/);
  });
});
