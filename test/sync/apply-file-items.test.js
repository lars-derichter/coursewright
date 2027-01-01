const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { mockCanvas, silence } = require('../helpers/canvas-mock');
const { fakeCanvasModules } = require('../helpers/canvas-modules-fake');

process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';

const {
  applyPlan,
  _uploadEmbeddedFiles: uploadEmbeddedFiles,
} = require('../../lib/sync/apply');
const {
  fileItemHash,
  gatherCanvas,
  gatherLocal,
  localFileHash,
} = require('../../lib/sync/gather');
const { plan } = require('../../lib/sync/plan');
const {
  canvasFingerprint,
  hashLocalFile,
} = require('../../lib/sync/fingerprint');
const canvasFiles = require('../../lib/canvas/files');
const { hashAssetFile, hashBinaryBytes } = require('../../lib/project/hash');
const { removedAfter, tempDir } = require('../helpers/temp-dir');

/**
 * What a `file` item does to the Canvas file behind it.
 *
 * Canvas keys an upload on the filename, so renaming a binary lands it as a new
 * Canvas file and leaves the previous one in the course Files area with nothing
 * pointing at it. Deleting that one is the only cleanup this tool does without
 * a flag, which is why the tests below spend more effort on the cases that must
 * *not* delete than on the one that must.
 *
 * The mock's route table is the assertion: a route is spliced out once it
 * matches, so a call the code should not make finds no route and fails the
 * action instead of passing quietly. Every test here also counts the DELETEs
 * that reached `/api/v1/files/`, because "one" and "none" are the whole
 * behaviour.
 */

const COURSE_ID = 4242;
const MODULE_ID = 10;
const MODULE_ITEM_ID = 91;
const OLD_FILE_ID = 770;
const NEW_FILE_ID = 771;
const WRAPPER = '01-intro/03-syllabus.md';

/** Every path clean, which is what lets `gatherLocal` answer at all. */
const CLEAN = { available: true, paths: new Set(), reason: null };

afterEach(() => mock.restoreAll());

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A module holding one file item: a markdown wrapper and the binary it names. */
function tempCourse(binaryName = 'handbook.pdf') {
  const dir = tempDir('apply-file-test-');
  fs.mkdirSync(path.join(dir, '01-intro/_files'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '01-intro/_category_.json'),
    '{ "label": "Intro", "position": 1 }\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, '01-intro/03-syllabus.md'),
    `---\ntitle: Syllabus\ncanvas_type: file\nfile_ref: _files/${binaryName}\n---\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, `01-intro/_files/${binaryName}`),
    'PDF-BYTES',
    'utf8',
  );
  return dir;
}

/** The state a previous sync left: the item points at the old Canvas file. */
function stateWithFileItem() {
  return {
    schema_version: 4,
    canvas_base_url: 'https://canvas.example.com',
    course_id: COURSE_ID,
    modules: {
      '01-intro': {
        canvas_module_id: MODULE_ID,
        name: 'Intro',
        position: 1,
        item_order: ['01-intro/03-syllabus.md'],
        items: {
          '01-intro/03-syllabus.md': {
            canvas_type: 'file',
            canvas_id: OLD_FILE_ID,
            module_item_id: MODULE_ITEM_ID,
            title: 'Syllabus',
            local_hash: 'stale',
            canvas_hash: 'stale',
            synced_at: '2026-08-19T10:00:00.000Z',
          },
        },
      },
    },
    icons: {},
    files: {},
  };
}

function updateAction() {
  return {
    type: 'update-canvas-item',
    folder: '01-intro',
    canvasModuleId: MODULE_ID,
    itemPath: '01-intro/03-syllabus.md',
    title: 'Syllabus',
    canvasType: 'file',
    canvasId: OLD_FILE_ID,
    pageUrl: null,
    moduleItemId: MODULE_ITEM_ID,
    indent: 0,
  };
}

/**
 * The two hops an upload takes: the grant, then the form post it points at.
 * `extra` adds to the file object the second hop answers with.
 */
function uploadRoutes(fileId, displayName, extra = {}) {
  return [
    {
      method: 'POST',
      path: `/api/v1/courses/${COURSE_ID}/files`,
      body: {
        upload_url: 'https://canvas.example.com/upload/binary',
        upload_params: {},
      },
    },
    {
      method: 'POST',
      path: '/upload/binary',
      body: { id: fileId, display_name: displayName, size: 9, ...extra },
    },
  ];
}

/** The file as it is read before an upload: its name and the folder it is in. */
function heldFileRoute(displayName, { folderId = 5000 } = {}) {
  return {
    method: 'GET',
    path: `/api/v1/files/${OLD_FILE_ID}`,
    body: {
      id: OLD_FILE_ID,
      display_name: displayName,
      folder_id: folderId,
    },
  };
}

/**
 * The module item as Canvas answers for it once the upload has landed, which is
 * what tells a replaced binary from a renamed one: Canvas repoints the item at a
 * file it replaced, and leaves it on the old file when the upload made a
 * separate one.
 */
function liveItemRoute(contentId, { position = 1 } = {}) {
  return {
    method: 'GET',
    path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
    body: {
      id: MODULE_ITEM_ID,
      type: 'File',
      title: 'Syllabus',
      indent: 0,
      position,
      content_id: contentId,
    },
  };
}

/**
 * What a renamed binary costs the module item: the read that finds it still on
 * the old file, then a create and a delete, because a module item's content id
 * cannot be changed.
 */
function recreateItemRoutes() {
  return [
    liveItemRoute(OLD_FILE_ID),
    {
      method: 'POST',
      path: `/modules/${MODULE_ID}/items`,
      body: { id: 92, title: 'Syllabus', indent: 0 },
    },
    {
      method: 'DELETE',
      path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
      body: {},
    },
  ];
}

function run(actions, options) {
  return applyPlan(
    { actions },
    {
      courseId: COURSE_ID,
      save: () => {},
      now: () => '2026-08-22T12:00:00.000Z',
      ...options,
    },
  );
}

/** Every DELETE aimed at a Canvas file, which is the number under test. */
function fileDeletes(calls) {
  return calls.filter(
    (call) =>
      call.method === 'DELETE' && /\/api\/v1\/files\/\d+/.test(call.url),
  );
}

/** Every read of a Canvas file's metadata. */
function fileReads(calls) {
  return calls.filter(
    (call) => call.method === 'GET' && /\/api\/v1\/files\/\d+/.test(call.url),
  );
}

// ---------------------------------------------------------------------------

describe('the local fingerprint a push records for a wrapper', () => {
  it('is the one gather computes, and it covers the binary', async () => {
    silence();
    // Two claims in one test because either alone is satisfied by the defect.
    // The sides *agreeing* is what stops the item being pushed again on every
    // run for ever (`lib/sync/fingerprint.js:1-25`); the hash covering the
    // binary is what makes an edited PDF reach Canvas at all. Before the fix
    // both sides agreed on a hash of the wrapper's text, so agreement held and
    // the edit was invisible.
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    mockCanvas([
      ...uploadRoutes(OLD_FILE_ID, 'handbook.pdf'),
      {
        method: 'PUT',
        path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
        body: { id: MODULE_ITEM_ID, title: 'Syllabus', indent: 0 },
      },
    ]);

    const outcome = await run([updateAction()], { courseDir, state });
    assert.deepEqual(outcome.errors, []);

    const recorded = state.modules['01-intro'].items[WRAPPER].local_hash;
    const { modules } = gatherLocal({ courseDir, gitDirty: CLEAN });
    const gathered = modules
      .flatMap((mod) => mod.items)
      .find((item) => item.itemPath === WRAPPER);

    assert.equal(
      recorded,
      gathered.localHash,
      'apply and gather must fingerprint the same wrapper identically',
    );
    assert.notEqual(
      recorded,
      hashLocalFile(path.join(courseDir, WRAPPER)),
      'the wrapper’s text alone is not a fingerprint of the file it stands for',
    );
  });
});

describe('a renamed binary leaves no orphan behind', () => {
  it('deletes the previous Canvas file, exactly once', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
      ...recreateItemRoutes(),
      {
        method: 'GET',
        path: `/api/v1/files/${OLD_FILE_ID}`,
        body: { id: OLD_FILE_ID, display_name: 'syllabus.pdf' },
      },
      { method: 'DELETE', path: `/api/v1/files/${OLD_FILE_ID}`, body: {} },
    ]);

    const outcome = await run([updateAction()], { courseDir, state });

    assert.deepEqual(outcome.errors, []);
    const deletes = fileDeletes(calls);
    assert.equal(deletes.length, 1, 'the orphan must be deleted once');
    assert.match(deletes[0].url, new RegExp(`/api/v1/files/${OLD_FILE_ID}$`));

    // The row names the file that now exists, not the one just deleted.
    assert.equal(
      state.modules['01-intro'].items['01-intro/03-syllabus.md'].canvas_id,
      NEW_FILE_ID,
    );
  });

  it('carries on when the delete fails, rather than failing the run', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
      ...recreateItemRoutes(),
      {
        method: 'GET',
        path: `/api/v1/files/${OLD_FILE_ID}`,
        body: { id: OLD_FILE_ID, display_name: 'syllabus.pdf' },
      },
      {
        method: 'DELETE',
        path: `/api/v1/files/${OLD_FILE_ID}`,
        body: { message: 'gone already' },
        status: 404,
      },
    ]);

    const outcome = await run([updateAction()], { courseDir, state });

    // A file somebody already deleted by hand, or one the token may not touch,
    // is not a reason to fail a push whose every other write landed.
    assert.deepEqual(outcome.errors, []);
    assert.equal(outcome.applied.length, 1);
    assert.equal(fileDeletes(calls).length, 1);
  });
});

describe('a title change that the content did not cause', () => {
  it('retitles the module item without touching the binary', async () => {
    silence();
    // The fence that matters most. `contentUnchanged` says the planner proved
    // the local content did not move, so the upload is provably redundant — and
    // an upload here is not merely wasteful: Canvas keys one on the filename, a
    // renamed binary comes back with a new id, and the cleanup then deletes the
    // file every student's existing link points at.
    //
    // The route table is the assertion. It offers the module-item PUT and
    // nothing else, so an upload, a re-create or a delete finds no route and
    // fails the action instead of passing quietly.
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      {
        method: 'PUT',
        path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
        body: { id: MODULE_ITEM_ID, title: 'Course Syllabus', indent: 0 },
      },
    ]);

    const outcome = await run(
      [
        {
          ...updateAction(),
          title: 'Course Syllabus',
          contentUnchanged: true,
        },
      ],
      {
        courseDir,
        state,
        // What the gather already read for this item, which is where the file
        // object comes from once nothing re-uploads it.
        canvasContent: new Map([
          [
            String(MODULE_ITEM_ID),
            {
              item: { id: MODULE_ITEM_ID, title: 'Syllabus', indent: 0 },
              content: {
                id: OLD_FILE_ID,
                display_name: 'handbook.pdf',
                size: 9,
                modified_at: '2026-08-19T09:00:00.000Z',
                updated_at: '2026-08-19T09:00:00.000Z',
              },
            },
          ],
        ]),
      },
    );

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(
      calls.filter((call) => call.method === 'POST'),
      [],
      'nothing may be uploaded to change a title',
    );
    assert.deepEqual(fileDeletes(calls), []);
    assert.deepEqual(fileReads(calls), []);

    const put = calls.find((call) => call.method === 'PUT');
    assert.equal(put.body.module_item.title, 'Course Syllabus');

    const row = state.modules['01-intro'].items[WRAPPER];
    assert.equal(
      row.canvas_id,
      OLD_FILE_ID,
      'the Canvas file id must not churn over a rename',
    );
    assert.equal(row.title, 'Course Syllabus');
  });

  it('records a fingerprint the next gather will agree with', async () => {
    silence();
    // The half a skipped upload is easiest to get wrong. `recordCanvasWrite`
    // rebuilds `canvas_hash` from the module item *and* the object behind it,
    // and a `file`'s half of that is `display_name`, `size` and `modified_at`.
    // Record it with no content object and all three read as null, which no
    // gather ever produces — the item would read as changed on Canvas on the
    // very next run and pull the remote copy over the author's file.
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const content = {
      id: OLD_FILE_ID,
      display_name: 'handbook.pdf',
      size: 9,
      modified_at: '2026-08-19T09:00:00.000Z',
      updated_at: '2026-08-19T09:00:00.000Z',
    };
    const item = { id: MODULE_ITEM_ID, title: 'Course Syllabus', indent: 0 };
    mockCanvas([
      {
        method: 'PUT',
        path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
        body: item,
      },
    ]);

    const outcome = await run(
      [{ ...updateAction(), title: 'Course Syllabus', contentUnchanged: true }],
      {
        courseDir,
        state,
        canvasContent: new Map([
          [
            String(MODULE_ITEM_ID),
            { item: { ...item, title: 'Syllabus' }, content },
          ],
        ]),
      },
    );

    assert.deepEqual(outcome.errors, []);
    assert.equal(
      state.modules['01-intro'].items[WRAPPER].canvas_hash,
      canvasFingerprint({ item, content }, 'file'),
      'the row must describe the item Canvas now holds, file object included',
    );
  });

  it('uploads after all when nothing can say what Canvas holds', async () => {
    silence();
    // `gatherCanvas` records a null content object when `GET /files/:id` fails,
    // and that leaves `canvasHash` null too — which reads as "Canvas unchanged"
    // and lets the item reach the skipped-upload path. Skipping it there would
    // record a `canvas_hash` built from three nulls, and the next run would read
    // the item as changed on Canvas and pull the remote copy over the file.
    // Falling back to the upload is what this always did.
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      ...uploadRoutes(OLD_FILE_ID, 'handbook.pdf'),
      {
        method: 'PUT',
        path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
        body: { id: MODULE_ITEM_ID, title: 'Course Syllabus', indent: 0 },
      },
    ]);

    const outcome = await run(
      [{ ...updateAction(), title: 'Course Syllabus', contentUnchanged: true }],
      {
        courseDir,
        state,
        canvasContent: new Map([
          [
            String(MODULE_ITEM_ID),
            { item: { id: MODULE_ITEM_ID, title: 'Syllabus' }, content: null },
          ],
        ]),
      },
    );

    assert.deepEqual(outcome.errors, []);
    assert.equal(
      calls.filter((call) => call.url.includes('/upload/binary')).length,
      1,
      'an unprovable skip has to fall back to the upload',
    );
  });
});

/**
 * `writeTitleIfAbsent` puts a `title:` into a markdown item that declares none,
 * so that what the item is called on Canvas stops depending on what its file is
 * called. Until now it ran on the create handler alone — and `adoptPair` does
 * not create anything, it claims an object that is already there and emits an
 * `update-canvas-item`. So an item this tool adopted kept taking its name from
 * its filename indefinitely, and `renumber`, which renames files by the dozen,
 * then silently renamed it on Canvas.
 *
 * A `file` wrapper is the shape that makes the ordering constraint bite. Its
 * `local_hash` covers the binary *and* the wrapper's text (`fileItemHash` in
 * `lib/sync/gather.js`), so the line this adds moves that hash: write it after
 * the row is recorded and the wrapper reads as changed locally on the very next
 * run, for ever.
 */
describe('an item this tool adopted rather than created', () => {
  /** The wrapper as an author leaves it: no `title:`, so the filename is it. */
  function untitledWrapper(courseDir) {
    fs.writeFileSync(
      path.join(courseDir, WRAPPER),
      '---\ncanvas_type: file\nfile_ref: _files/handbook.pdf\n---\n',
      'utf8',
    );
  }

  /** The module linked, and no row for the item — which is what adoption is. */
  function stateAwaitingAdoption() {
    const state = stateWithFileItem();
    state.modules['01-intro'].items = {};
    state.modules['01-intro'].item_order = [];
    return state;
  }

  /** What the next `gatherLocal` will say the wrapper hashes to. */
  function gatheredHash(courseDir) {
    return gatherLocal({ courseDir, gitDirty: CLEAN })
      .modules.flatMap((module) => module.items)
      .find((item) => item.itemPath === WRAPPER).localHash;
  }

  it('writes the title in, and fingerprints the file including it', async () => {
    silence();
    // Two claims, because either alone is satisfied by a defect. The title has
    // to reach the file at all — that is the hole — and the row has to describe
    // the file *with* it, which is the ordering the docblock spells out and the
    // half that `cfa6919` made easy to get wrong.
    const courseDir = tempCourse();
    untitledWrapper(courseDir);
    const state = stateAwaitingAdoption();
    const before = gatheredHash(courseDir);

    mockCanvas([
      ...uploadRoutes(OLD_FILE_ID, 'handbook.pdf'),
      {
        method: 'PUT',
        path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
        body: { id: MODULE_ITEM_ID, title: 'Syllabus', indent: 0 },
      },
    ]);

    const outcome = await run([{ ...updateAction(), adopted: true }], {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);

    assert.match(
      fs.readFileSync(path.join(courseDir, WRAPPER), 'utf8'),
      /^title: Syllabus$/m,
      'an adopted item still takes its name from its filename',
    );

    const recorded = state.modules['01-intro'].items[WRAPPER].local_hash;
    assert.notEqual(
      recorded,
      before,
      'the line moved the wrapper’s hash, so the row cannot predate it',
    );
    assert.equal(
      recorded,
      gatheredHash(courseDir),
      'the row must describe the file the next gather will read',
    );
  });

  it('does not write into the author’s file on an ordinary update', async () => {
    silence();
    // The fence that matters most. Every push of an edited item comes through
    // the same handler, and writing a `title:` into each one would be sync
    // editing the author's tree unasked — a different and worse thing than the
    // one being fixed. The only difference between this and the case above is
    // the flag.
    const courseDir = tempCourse();
    untitledWrapper(courseDir);
    const original = fs.readFileSync(path.join(courseDir, WRAPPER), 'utf8');
    const state = stateWithFileItem();

    mockCanvas([
      ...uploadRoutes(OLD_FILE_ID, 'handbook.pdf'),
      {
        method: 'PUT',
        path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
        body: { id: MODULE_ITEM_ID, title: 'Syllabus', indent: 0 },
      },
    ]);

    const outcome = await run([updateAction()], { courseDir, state });
    assert.deepEqual(outcome.errors, []);
    assert.equal(
      fs.readFileSync(path.join(courseDir, WRAPPER), 'utf8'),
      original,
      'an ordinary push may not touch the file it is pushing',
    );
    assert.equal(
      state.modules['01-intro'].items[WRAPPER].local_hash,
      gatheredHash(courseDir),
      'and the row still has to agree with the file either way',
    );
  });

  it('leaves a title the author wrote exactly as it is', async () => {
    silence();
    // The wrapper the shared fixture builds already declares one. Adoption is
    // not licence to rename the author's item: what it is called is theirs.
    const courseDir = tempCourse();
    const original = fs.readFileSync(path.join(courseDir, WRAPPER), 'utf8');
    const state = stateAwaitingAdoption();

    mockCanvas([
      ...uploadRoutes(OLD_FILE_ID, 'handbook.pdf'),
      {
        method: 'PUT',
        path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
        body: { id: MODULE_ITEM_ID, title: 'Syllabus', indent: 0 },
      },
    ]);

    const outcome = await run(
      [{ ...updateAction(), title: 'Something Else', adopted: true }],
      { courseDir, state },
    );
    assert.deepEqual(outcome.errors, []);
    assert.equal(
      fs.readFileSync(path.join(courseDir, WRAPPER), 'utf8'),
      original,
    );
  });
});

describe('an upload that renamed nothing deletes nothing', () => {
  it('reads the file once when the upload landed on it', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      heldFileRoute('handbook.pdf'),
      ...uploadRoutes(OLD_FILE_ID, 'handbook.pdf'),
      {
        method: 'PUT',
        path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
        body: { id: MODULE_ITEM_ID, title: 'Syllabus', indent: 0 },
      },
    ]);

    const outcome = await run([updateAction()], { courseDir, state });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(fileDeletes(calls), []);
    assert.equal(
      fileReads(calls).length,
      1,
      'for its folder, and never again to look for an orphan',
    );
  });

  it('replaces a file its author moved in Canvas where it is now', async () => {
    silence();
    // `handbook.pdf` was moved to another folder in the Files area by hand. The
    // upload goes there too, so Canvas replaces it, and no copy is left behind
    // that nothing here can tell from an orphan.
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      heldFileRoute('handbook.pdf', { folderId: 5001 }),
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
      liveItemRoute(NEW_FILE_ID),
    ]);

    const outcome = await run([updateAction()], {
      courseDir,
      state,
      canvasContent: gatheredBeforeUpload(),
    });

    assert.deepEqual(outcome.errors, []);
    const grant = calls.find((call) => call.method === 'POST');
    assert.equal(grant.body.parent_folder_id, 5001);
    assert.equal(grant.body.parent_folder_path, undefined);
    assert.deepEqual(fileDeletes(calls), []);
  });

  it('never deletes the file an id came to answer with', async () => {
    silence();
    // Another file's upload replaced this one's before the run: the recorded
    // id answers with that file, under a name of its own.
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      {
        method: 'GET',
        path: `/api/v1/files/${OLD_FILE_ID}`,
        body: { id: 999, display_name: 'syllabus.pdf', folder_id: 5000 },
      },
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
      ...recreateItemRoutes(),
    ]);

    const outcome = await run([updateAction()], { courseDir, state });

    assert.deepEqual(outcome.errors, []);
    const grant = calls.find((call) => call.method === 'POST');
    assert.equal(grant.body.parent_folder_path, '01-intro/_files');
    assert.deepEqual(fileDeletes(calls), []);
  });

  it('leaves a renamed-away file alone while something else still names it', async () => {
    silence();
    // The same binary is linked from a page, so `state.files` holds a row for
    // it and the page's HTML in Canvas points at that id. Deleting the file
    // would break an image or a download in a page this run never touched.
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    state.files['01-intro/_files/syllabus.pdf'] = {
      canvas_file_id: OLD_FILE_ID,
      canvas_url: `/courses/${COURSE_ID}/files/${OLD_FILE_ID}/preview`,
      sha256: 'whatever',
    };
    const calls = mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
      ...recreateItemRoutes(),
      {
        method: 'GET',
        path: `/api/v1/files/${OLD_FILE_ID}`,
        body: { id: OLD_FILE_ID, display_name: 'syllabus.pdf' },
      },
    ]);

    const outcome = await run([updateAction()], { courseDir, state });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(
      fileDeletes(calls),
      [],
      'a file another row still points at is not this run’s to delete',
    );
  });

  it('deletes nothing on the first upload of a file item', async () => {
    silence();
    // A create has no previous file to orphan. Stated as its own test because
    // the cheapest way to reintroduce the defect in reverse is a cleanup that
    // reads a missing id as "delete everything you can find".
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    delete state.modules['01-intro'].items['01-intro/03-syllabus.md'];
    const calls = mockCanvas([
      // A new file item asks what is in the place its binary goes to.
      { method: 'GET', path: '/courses/4242/files', body: [] },
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
      {
        method: 'POST',
        path: `/modules/${MODULE_ID}/items`,
        body: { id: 92, title: 'Syllabus', indent: 0 },
      },
    ]);

    const outcome = await run(
      [{ ...updateAction(), type: 'create-canvas-item', canvasId: null }],
      { courseDir, state },
    );

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(fileDeletes(calls), []);
    assert.deepEqual(fileReads(calls), []);
  });
});

// ---------------------------------------------------------------------------
// A new file id, and what the module item says it means
// ---------------------------------------------------------------------------

/**
 * Which module item a file item keeps when its upload comes back under a new
 * file id.
 *
 * Measured on a Canvas sandbox on 2026-10-01: new bytes uploaded under the same
 * name replace the file under a *new* id, and Canvas repoints the module item
 * at the replacement by itself. The push read the new id as a rename, deleted
 * that item and created another, so every edit of a binary cost the item its id
 * (with it every `/modules/items/:id` link and any completion requirement on
 * it) and put it at the end of the module, where the next run read it as
 * Canvas reordering the module and offered to renumber the author's files to
 * match.
 *
 * The module item is read after the upload and settles it. Pointing at the
 * upload already, it is a replacement: nothing is recreated and nothing
 * cleaned up. Still on the old file, it is a rename, and the item is recreated
 * where it was. Gone, it is created again, with no position to keep. The last
 * test is the fence: a read that fails for any other reason stops the update,
 * because guessing is how a kept item gets deleted.
 */

/** A replacement as the upload answers for it, and as a later read does. */
const REPLACEMENT = {
  id: NEW_FILE_ID,
  display_name: 'handbook.pdf',
  size: 9,
  modified_at: '2026-10-01T09:30:00Z',
  updated_at: '2026-10-01T09:30:00Z',
};

/**
 * What the gather handed over before the upload: the module item on the old
 * file, at `position`, and the old file behind it.
 */
function gatheredBeforeUpload({ position = 1 } = {}) {
  return new Map([
    [
      String(MODULE_ITEM_ID),
      {
        item: { ...liveItemRoute(OLD_FILE_ID, { position }).body },
        content: {
          id: OLD_FILE_ID,
          display_name: 'handbook.pdf',
          size: 9,
          modified_at: '2026-08-19T09:00:00Z',
          updated_at: '2026-08-19T09:00:00Z',
        },
      },
    ],
  ]);
}

/** Every write to a module item, in the order it was sent. */
function moduleItemWrites(calls) {
  return calls.filter(
    (call) =>
      call.method !== 'GET' && call.url.includes(`/modules/${MODULE_ID}/items`),
  );
}

describe('an upload that comes back under a new file id', () => {
  it('keeps the module item Canvas repointed, and records what the next gather reads', async () => {
    silence();
    // The defect as measured. The route table offers the upload and the read
    // and nothing else, so a delete or a create of the module item finds no
    // route and fails the action.
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      heldFileRoute('handbook.pdf'),
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf', REPLACEMENT),
      liveItemRoute(NEW_FILE_ID),
    ]);

    const outcome = await run([updateAction()], {
      courseDir,
      state,
      canvasContent: gatheredBeforeUpload(),
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(
      moduleItemWrites(calls),
      [],
      'Canvas already repointed the item, so it is not this run’s to replace',
    );
    assert.equal(
      fileReads(calls).length,
      1,
      'a replacement orphans nothing, so nothing is read after the upload',
    );
    assert.deepEqual(fileDeletes(calls), []);

    const row = state.modules['01-intro'].items[WRAPPER];
    assert.equal(row.canvas_id, NEW_FILE_ID);
    assert.equal(row.module_item_id, MODULE_ITEM_ID);

    // The row was recorded from the gathered module item, which still names
    // the old file. Nothing a fingerprint hashes reads `content_id`, and this
    // is the proof: the next gather, reading the repointed item and the
    // replacement behind it, arrives at the same hash, and the run after the
    // push has nothing to do.
    mock.restoreAll();
    silence();
    mockCanvas([
      {
        method: 'GET',
        path: `/modules/${MODULE_ID}/items`,
        body: [liveItemRoute(NEW_FILE_ID).body],
      },
      {
        method: 'GET',
        path: '/modules',
        body: [{ id: MODULE_ID, name: 'Intro', position: 1 }],
      },
      {
        method: 'GET',
        path: `/api/v1/files/${NEW_FILE_ID}`,
        body: { ...REPLACEMENT, folder_id: 5000 },
      },
    ]);
    const canvas = await gatherCanvas({ courseId: COURSE_ID, base: null });
    assert.equal(
      row.canvas_hash,
      canvas.modules[0].items[0].canvasHash,
      'the row must describe the item the next gather reads',
    );
    const again = plan({
      base: state,
      local: gatherLocal({ courseDir, gitDirty: CLEAN }),
      canvas,
    });
    assert.deepEqual(again.actions, [], 'a sync after a push must do nothing');
  });

  it('recreates a renamed binary’s item at the position it holds now', async () => {
    silence();
    // The gather saw the item at position 2 and Canvas has it at 3 by the time
    // the upload lands, the way an earlier reorder in the same run would leave
    // it. The live position is the one the item goes back to.
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
      liveItemRoute(OLD_FILE_ID, { position: 3 }),
      {
        method: 'POST',
        path: `/modules/${MODULE_ID}/items`,
        body: { id: 92, title: 'Syllabus', indent: 0, position: 3 },
      },
      {
        method: 'DELETE',
        path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
        body: {},
      },
      {
        method: 'GET',
        path: `/api/v1/files/${OLD_FILE_ID}`,
        body: { id: OLD_FILE_ID, display_name: 'syllabus.pdf' },
      },
      { method: 'DELETE', path: `/api/v1/files/${OLD_FILE_ID}`, body: {} },
    ]);

    const outcome = await run([updateAction()], {
      courseDir,
      state,
      canvasContent: gatheredBeforeUpload({ position: 2 }),
    });

    assert.deepEqual(outcome.errors, []);
    const writes = moduleItemWrites(calls);
    assert.deepEqual(
      writes.map((call) => call.method),
      ['POST', 'DELETE'],
      'the new item lands before the old one goes, so the module is never ' +
        'without a link',
    );
    assert.equal(
      writes[0].body.module_item.position,
      3,
      'the item goes back where it was, not to the end of the module',
    );
    assert.equal(writes[0].body.module_item.content_id, NEW_FILE_ID);

    // The rename's own cleanup is unchanged: the old name was read, and the
    // file it named deleted.
    assert.equal(fileReads(calls).length, 1);
    const deletes = fileDeletes(calls);
    assert.equal(deletes.length, 1);
    assert.match(deletes[0].url, new RegExp(`/api/v1/files/${OLD_FILE_ID}$`));

    const row = state.modules['01-intro'].items[WRAPPER];
    assert.equal(row.canvas_id, NEW_FILE_ID);
    assert.equal(row.module_item_id, 92);
  });

  it('leaves a gap Canvas never closes, and a create after it still lands in order', async () => {
    silence();
    // The live run of 2026-12-09 in one plan, against a Canvas that keeps its
    // positions. The replacement goes in at the old item's slot and the old
    // item comes out, which leaves the module at 1, 3, 4: Canvas renumbers
    // nothing after a delete. The create before it read the module's
    // positions; the one after must read them again, or it trusts a cache that
    // says "First" is at 3 and lands in front of it.
    const courseDir = tempCourse();
    for (const [name, title] of [
      ['04-after.md', 'After'],
      ['05-first.md', 'First'],
      ['06-second.md', 'Second'],
    ]) {
      fs.writeFileSync(
        path.join(courseDir, '01-intro', name),
        `---\ntitle: ${title}\ncanvas_type: external_url\n` +
          `external_url: https://example.com/${title.toLowerCase()}\n---\n`,
        'utf8',
      );
    }
    const state = stateWithFileItem();
    state.modules['01-intro'].item_order.push('01-intro/04-after.md');
    state.modules['01-intro'].items['01-intro/04-after.md'] = {
      canvas_type: 'external_url',
      module_item_id: 93,
      title: 'After',
    };
    const canvas = fakeCanvasModules({
      modules: [
        {
          id: MODULE_ID,
          name: 'Intro',
          items: [
            {
              id: MODULE_ITEM_ID,
              type: 'File',
              title: 'Syllabus',
              content_id: OLD_FILE_ID,
              position: 1,
              indent: 0,
            },
            {
              id: 93,
              type: 'ExternalUrl',
              title: 'After',
              external_url: 'https://example.com/after',
              position: 2,
              indent: 0,
            },
          ],
        },
      ],
      routes: [
        ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
        {
          method: 'GET',
          path: `/api/v1/files/${OLD_FILE_ID}`,
          body: { id: OLD_FILE_ID, display_name: 'syllabus.pdf' },
        },
        { method: 'DELETE', path: `/api/v1/files/${OLD_FILE_ID}`, body: {} },
      ],
    });
    const create = (itemPath, title, predecessors) => ({
      type: 'create-canvas-item',
      folder: '01-intro',
      canvasModuleId: MODULE_ID,
      itemPath,
      title,
      canvasType: 'external_url',
      indent: 0,
      position: predecessors.length + 1,
      predecessors,
    });
    const before = [WRAPPER, '01-intro/04-after.md'];

    const outcome = await run(
      [
        create('01-intro/05-first.md', 'First', before),
        updateAction(),
        create('01-intro/06-second.md', 'Second', [
          ...before,
          '01-intro/05-first.md',
        ]),
      ],
      { courseDir, state },
    );

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(canvas.titles(MODULE_ID), [
      'Syllabus',
      'After',
      'First',
      'Second',
    ]);
    assert.deepEqual(
      canvas.positions(MODULE_ID),
      [1, 3, 4, 5],
      'the replacement leaves the gap in place',
    );
    const lists = canvas.calls.filter(
      (call) => call.method === 'GET' && /\/items(\?|$)/.test(call.url),
    );
    assert.equal(lists.length, 2, 'read once, and again after the replacement');
  });

  it('creates the item without a position when Canvas no longer has it', async () => {
    silence();
    // Deleted by hand before this run, so there is nothing to delete and no
    // place to keep. The old id answers with the replacement, which is what
    // Canvas does after one, so the name check finds the name just uploaded
    // and nothing is deleted on that side either.
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf', REPLACEMENT),
      {
        method: 'GET',
        path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
        status: 404,
        body: {
          errors: [{ message: 'The specified resource does not exist.' }],
        },
      },
      {
        method: 'POST',
        path: `/modules/${MODULE_ID}/items`,
        body: { id: 92, title: 'Syllabus', indent: 0 },
      },
      {
        method: 'GET',
        path: `/api/v1/files/${OLD_FILE_ID}`,
        body: REPLACEMENT,
      },
    ]);

    const outcome = await run([updateAction()], { courseDir, state });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(
      calls.filter((call) => call.method === 'DELETE'),
      [],
      'an item already gone is not deleted again, and the file is live',
    );
    const writes = moduleItemWrites(calls);
    assert.deepEqual(
      writes.map((call) => call.method),
      ['POST'],
    );
    assert.equal(
      Object.hasOwn(writes[0].body.module_item, 'position'),
      false,
      'an item that is gone has no position to keep',
    );

    const row = state.modules['01-intro'].items[WRAPPER];
    assert.equal(row.canvas_id, NEW_FILE_ID);
    assert.equal(row.module_item_id, 92);
  });

  it('stops, and changes nothing, when the module item cannot be read', async () => {
    silence();
    // A refusal that is not a 404 says nothing about which kind of change the
    // upload made. Reading it as either one would be a guess, and the guess
    // that it was a rename deletes an item Canvas may already have repointed.
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const rowBefore = { ...state.modules['01-intro'].items[WRAPPER] };
    const calls = mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf', REPLACEMENT),
      {
        method: 'GET',
        path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
        status: 403,
        body: { message: 'user not authorized to perform that action' },
      },
    ]);

    const outcome = await run([updateAction()], { courseDir, state });

    assert.equal(outcome.errors.length, 1);
    assert.match(outcome.errors[0].error, /status 403/);
    assert.deepEqual(moduleItemWrites(calls), []);
    assert.deepEqual(fileDeletes(calls), []);
    // But for where the bytes are, so that the next run does not send them again.
    const { next_file, next_sha256, ...row } =
      state.modules['01-intro'].items[WRAPPER];
    assert.deepEqual(row, rowBefore);
    assert.equal(next_file, NEW_FILE_ID);
    assert.match(next_sha256, /^[0-9a-f]{64}$/);
  });
});

/**
 * The renamed binary's module item is replaced by a create and a delete, and
 * the order decides what a failure in between leaves behind. Deleting first
 * meant a create that failed took the students' link away and placed the new
 * file nowhere; creating first means the worst case is two links side by side,
 * the old one named in the error so the author can remove it.
 */
describe('a renamed binary’s module item replaced one request at a time', () => {
  const itemPost = (status) => ({
    method: 'POST',
    path: `/modules/${MODULE_ID}/items`,
    body:
      status != null
        ? { errors: [{ message: 'Internal server error' }] }
        : { id: 92, title: 'Syllabus', indent: 0 },
    ...(status != null ? { status } : {}),
  });
  const itemDelete = (status) => ({
    method: 'DELETE',
    path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
    body:
      status != null
        ? { errors: [{ message: 'The specified resource does not exist.' }] }
        : {},
    ...(status != null ? { status } : {}),
  });
  const oldFileRoutes = () => [
    {
      method: 'GET',
      path: `/api/v1/files/${OLD_FILE_ID}`,
      body: { id: OLD_FILE_ID, display_name: 'syllabus.pdf' },
    },
    { method: 'DELETE', path: `/api/v1/files/${OLD_FILE_ID}`, body: {} },
  ];

  it('removes nothing when the new module item cannot be created', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const rowBefore = { ...state.modules['01-intro'].items[WRAPPER] };
    const calls = mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
      liveItemRoute(OLD_FILE_ID),
      itemPost(500),
    ]);

    const outcome = await run([updateAction()], { courseDir, state });

    assert.equal(outcome.errors.length, 1);
    assert.deepEqual(
      calls.filter((call) => call.method === 'DELETE'),
      [],
      'the old item and the old file stay: they are still the only link',
    );
    // As it was, and with the file the item was going to: a request that
    // failed may have landed, and the next run looks for its module item.
    assert.deepEqual(state.modules['01-intro'].items[WRAPPER], {
      ...rowBefore,
      next_file: NEW_FILE_ID,
      next_sha256: hashBinaryBytes(Buffer.from('PDF-BYTES')),
    });
  });

  it('records the new item and keeps the old file when the old item cannot be removed', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const saved = [];
    const calls = mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
      liveItemRoute(OLD_FILE_ID),
      itemPost(),
      { ...itemDelete(403), body: { message: 'user not authorized' } },
    ]);

    const outcome = await run([updateAction()], {
      courseDir,
      state,
      save: (s) => saved.push(structuredClone(s)),
    });

    assert.equal(outcome.errors.length, 1);
    assert.match(
      outcome.errors[0].error,
      new RegExp(`new file \\(Canvas file ${NEW_FILE_ID}\\)`),
    );
    assert.match(
      outcome.errors[0].error,
      new RegExp(`module item ${MODULE_ITEM_ID}\\b`),
    );
    assert.match(
      outcome.errors[0].error,
      new RegExp(`Canvas file ${OLD_FILE_ID}\\b`),
    );
    assert.match(outcome.errors[0].error, /by hand/);
    assert.deepEqual(
      fileDeletes(calls),
      [],
      'the old item still shows the old file, so the file stays',
    );

    const row = state.modules['01-intro'].items[WRAPPER];
    assert.equal(row.canvas_id, NEW_FILE_ID);
    assert.equal(row.module_item_id, 92);
    assert.ok(
      saved.some(
        (s) => s.modules['01-intro'].items[WRAPPER].module_item_id === 92,
      ),
      'the new item is saved before the delete is tried',
    );
  });

  it('carries on to the file cleanup when the old item is already gone', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
      liveItemRoute(OLD_FILE_ID),
      itemPost(),
      itemDelete(404),
      ...oldFileRoutes(),
    ]);

    const outcome = await run([updateAction()], { courseDir, state });

    assert.deepEqual(outcome.errors, []);
    assert.equal(fileDeletes(calls).length, 1);
    const row = state.modules['01-intro'].items[WRAPPER];
    assert.equal(row.canvas_id, NEW_FILE_ID);
    assert.equal(row.module_item_id, 92);
  });

  it('keeps the new item recorded when the old file cannot be deleted', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
      liveItemRoute(OLD_FILE_ID),
      itemPost(),
      itemDelete(),
      oldFileRoutes()[0],
      {
        method: 'DELETE',
        path: `/api/v1/files/${OLD_FILE_ID}`,
        status: 500,
        body: { errors: [{ message: 'Internal server error' }] },
      },
    ]);

    await run([updateAction()], { courseDir, state });

    const row = state.modules['01-intro'].items[WRAPPER];
    assert.equal(row.canvas_id, NEW_FILE_ID);
    assert.equal(row.module_item_id, 92);
  });
});

// ---------------------------------------------------------------------------
// Pruning a wrapper whose Canvas file something else still shows
// ---------------------------------------------------------------------------

/**
 * `--prune-canvas` over a deleted wrapper plans a `delete-canvas-item`, and for
 * a `file` item that delete used to go straight to the Canvas file, with none
 * of the checking every other file delete does. But the id is not always the
 * item's alone: Canvas deduplicates uploads, so a wrapper and a page's embedded
 * image can share one file id — and the embed's `state.files` row holds the
 * binary's sha256, which tells every later run "already uploaded". Deleting the
 * file broke the page's embed for good: nothing ever re-uploads bytes the state
 * still vouches for.
 *
 * So the prune now takes the `fileStillReferenced` sweep too, minus the row
 * being pruned, and removes only the module item when anything else still
 * names the id.
 */
describe('pruning a file item whose Canvas file something else still names', () => {
  function deleteAction() {
    return {
      type: 'delete-canvas-item',
      folder: '01-intro',
      canvasModuleId: MODULE_ID,
      itemPath: WRAPPER,
      moduleItemId: MODULE_ITEM_ID,
      canvasType: 'file',
      canvasId: OLD_FILE_ID,
    };
  }

  /** The read that resolves which Canvas file a row's id names now. */
  function resolveRoute(askedId, answerId = askedId) {
    return {
      method: 'GET',
      path: `/api/v1/files/${askedId}`,
      body: { id: answerId, display_name: 'handbook.pdf' },
    };
  }

  function itemDeleteRoute(status) {
    return {
      method: 'DELETE',
      path: `/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`,
      body: {},
      ...(status ? { status } : {}),
    };
  }

  /** The tree a prune sees: the wrapper is gone, which is what planned this. */
  function courseWithoutWrapper() {
    const dir = tempCourse();
    fs.rmSync(path.join(dir, WRAPPER));
    return dir;
  }

  it('keeps the file a page still embeds, and unlinks only the item', async () => {
    silence();
    const state = stateWithFileItem();
    state.files['01-intro/_files/handbook.pdf'] = {
      canvas_file_id: OLD_FILE_ID,
      canvas_url: `/courses/${COURSE_ID}/files/${OLD_FILE_ID}/preview`,
      sha256: 'matches-the-binary-on-disk',
    };
    const lines = [];
    const calls = mockCanvas([resolveRoute(OLD_FILE_ID), itemDeleteRoute()]);

    const outcome = await run([deleteAction()], {
      courseDir: courseWithoutWrapper(),
      state,
      log: {
        info: () => {},
        warn: () => {},
        error: () => {},
        verbose: (line) => lines.push(line),
      },
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(
      fileDeletes(calls),
      [],
      'the binary is the page’s as much as the wrapper’s',
    );
    assert.equal(
      calls.filter((call) => call.method === 'DELETE').length,
      1,
      'the module item is all that may go',
    );
    // The wrapper's own row goes — it is the thing being pruned — while the
    // embed's row stays, sha256 and all, so the page keeps working.
    assert.equal(state.modules['01-intro'].items[WRAPPER], undefined);
    assert.notEqual(state.files['01-intro/_files/handbook.pdf'], undefined);
    // And the run says who kept the file, by path — otherwise the kept binary
    // reads as a delete that silently did not happen.
    assert.equal(
      lines.some(
        (line) =>
          line.includes('01-intro/_files/handbook.pdf') &&
          line.includes(String(OLD_FILE_ID)),
      ),
      true,
      'the verbose log must name the row that kept the file',
    );
  });

  it('keeps a file a second wrapper still names', async () => {
    silence();
    // The item-row mirror of the embed case: two wrappers whose binaries were
    // byte-identical under one name got one file id from Canvas's dedup.
    // Pruning one must not take the file out from under the other.
    const state = stateWithFileItem();
    state.modules['01-intro'].items['01-intro/04-copy.md'] = {
      canvas_type: 'file',
      canvas_id: OLD_FILE_ID,
      module_item_id: 92,
    };
    const calls = mockCanvas([resolveRoute(OLD_FILE_ID), itemDeleteRoute()]);

    const outcome = await run([deleteAction()], {
      courseDir: courseWithoutWrapper(),
      state,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(fileDeletes(calls), []);
    assert.equal(state.modules['01-intro'].items[WRAPPER], undefined);
    assert.notEqual(
      state.modules['01-intro'].items['01-intro/04-copy.md'],
      undefined,
      'the surviving wrapper keeps its row, and with it the file',
    );
  });

  it('still deletes the file no other row names', async () => {
    silence();
    // The unchanged case, pinned: the item's own row naming the id is not
    // "something else", or every prune would answer "yes, itself" and the
    // Files area would never be cleaned up again.
    const state = stateWithFileItem();
    const calls = mockCanvas([
      resolveRoute(OLD_FILE_ID),
      itemDeleteRoute(),
      { method: 'DELETE', path: `/api/v1/files/${OLD_FILE_ID}`, body: {} },
    ]);

    const outcome = await run([deleteAction()], {
      courseDir: courseWithoutWrapper(),
      state,
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(fileDeletes(calls).length, 1, 'the orphan is still swept');
    assert.equal(state.modules['01-intro'].items[WRAPPER], undefined);
  });

  it('checks a replaced file under its current id, and keeps it for the page', async () => {
    silence();
    // Issue #5. Earlier in the same run the page's upload replaced the binary:
    // Canvas minted NEW_FILE_ID, repointed the wrapper's module item at it, and
    // the page's row moved to it. The wrapper's row still holds the old id,
    // which no row names any more, and which answers with the replacement.
    const state = stateWithFileItem();
    state.files['01-intro/_files/handbook.pdf'] = {
      canvas_file_id: NEW_FILE_ID,
      canvas_url: `/courses/${COURSE_ID}/files/${NEW_FILE_ID}/preview`,
      sha256: 'the-new-bytes',
    };
    const calls = mockCanvas([
      resolveRoute(OLD_FILE_ID, NEW_FILE_ID),
      itemDeleteRoute(),
    ]);

    const outcome = await run([deleteAction()], {
      courseDir: courseWithoutWrapper(),
      state,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(
      fileDeletes(calls),
      [],
      'the replacement is the page’s file; the stale id must not reach it',
    );
    assert.equal(
      calls.some(
        (call) =>
          call.method === 'DELETE' &&
          call.url.includes(`/modules/${MODULE_ID}/items/${MODULE_ITEM_ID}`),
      ),
      true,
      'the module item is removed by its own request',
    );
    assert.equal(state.modules['01-intro'].items[WRAPPER], undefined);
  });

  it('deletes a replaced file by its current id, never the stale one', async () => {
    silence();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      resolveRoute(OLD_FILE_ID, NEW_FILE_ID),
      itemDeleteRoute(),
      { method: 'DELETE', path: `/api/v1/files/${NEW_FILE_ID}`, body: {} },
    ]);

    const outcome = await run([deleteAction()], {
      courseDir: courseWithoutWrapper(),
      state,
      // The plan was made on the file Canvas lists the item on by now.
      canvasContent: new Map([
        [String(MODULE_ITEM_ID), { item: { content_id: NEW_FILE_ID } }],
      ]),
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(
      fileDeletes(calls).map((call) => call.url.replace(/^.*\/files\//, '')),
      [String(NEW_FILE_ID)],
    );
    assert.equal(state.modules['01-intro'].items[WRAPPER], undefined);
  });

  it('still removes the module item when the file is already gone', async () => {
    silence();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      { ...resolveRoute(OLD_FILE_ID), status: 404 },
      itemDeleteRoute(),
    ]);

    const outcome = await run([deleteAction()], {
      courseDir: courseWithoutWrapper(),
      state,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(fileDeletes(calls), []);
    assert.equal(
      calls.filter((call) => call.method === 'DELETE').length,
      1,
      'a 404 on the file is no proof the module item went with it',
    );
    assert.equal(state.modules['01-intro'].items[WRAPPER], undefined);
  });

  it('still deletes an unreferenced file when the module item is already gone', async () => {
    silence();
    const state = stateWithFileItem();
    const calls = mockCanvas([
      resolveRoute(OLD_FILE_ID),
      itemDeleteRoute(404),
      { method: 'DELETE', path: `/api/v1/files/${OLD_FILE_ID}`, body: {} },
    ]);

    const outcome = await run([deleteAction()], {
      courseDir: courseWithoutWrapper(),
      state,
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(fileDeletes(calls).length, 1);
    assert.equal(state.modules['01-intro'].items[WRAPPER], undefined);
  });
});

// ---------------------------------------------------------------------------
// Rows that name a file an upload replaced
// ---------------------------------------------------------------------------

/**
 * Issue #5's root cause. A page that embeds a binary and a file item that wraps
 * the same binary share one Canvas file. New bytes under the same name replace
 * it under a new id, Canvas repoints every module item on the old id, and the
 * old id answers with the replacement. Whichever row did not do the upload used
 * to keep the dead id, and a prune swept under it found nothing holding the
 * file.
 */
describe('rows that name a file an upload replaced', () => {
  const COPY = '01-intro/04-copy.md';
  const EMBED = '01-intro/_files/handbook.pdf';

  function quietCtx(state, courseDir) {
    return {
      plan: { actions: [] },
      canvas: canvasFiles,
      keptBinaries: new Map(),
      save() {},
      uploading: new Set(),
      published: new Set(),
      state,
      courseDir,
      courseId: COURSE_ID,
      log: { info() {}, warn() {}, error() {}, verbose() {} },
      invalidate() {},
      uploads: new Map(),
      canvasContent: new Map(),
      goneItems: new Set(),
      foundLocked: new Set(),
      inTheWay: new Map(),
      earlierUploads: new Map(),
      replacedFiles: new Set(),
      closedByItems: new Map(),
      closersBefore: new Map(),
      lockedPlaces: new Map(),
      lockedForPlace: new Set(),
      hashFile: hashAssetFile,
    };
  }

  it('moves a second wrapper onto the replacement, so its prune keeps the file', async () => {
    silence();
    const state = stateWithFileItem();
    state.modules['01-intro'].items[COPY] = {
      canvas_type: 'file',
      canvas_id: OLD_FILE_ID,
      module_item_id: 92,
      title: 'Copy',
    };
    const calls = mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf', REPLACEMENT),
      liveItemRoute(NEW_FILE_ID),
      {
        method: 'GET',
        path: `/api/v1/files/${NEW_FILE_ID}`,
        body: REPLACEMENT,
      },
      { method: 'DELETE', path: `/modules/${MODULE_ID}/items/92`, body: {} },
    ]);

    const outcome = await run(
      [
        updateAction(),
        {
          type: 'delete-canvas-item',
          folder: '01-intro',
          canvasModuleId: MODULE_ID,
          itemPath: COPY,
          moduleItemId: 92,
          canvasType: 'file',
          // What the plan read, before the upload replaced the file.
          canvasId: OLD_FILE_ID,
        },
      ],
      { courseDir: tempCourse(), state, canvasContent: gatheredBeforeUpload() },
    );

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(fileDeletes(calls), [], 'the kept wrapper still uses it');
    assert.equal(state.modules['01-intro'].items[COPY], undefined);
    assert.equal(
      state.modules['01-intro'].items[WRAPPER].canvas_id,
      NEW_FILE_ID,
    );
  });

  it('moves the page’s row when a wrapper upload replaces the binary it embeds', async () => {
    silence();
    const state = stateWithFileItem();
    state.files[EMBED] = {
      canvas_file_id: OLD_FILE_ID,
      canvas_url: `/courses/${COURSE_ID}/files/${OLD_FILE_ID}/preview`,
      sha256: 'what-the-page-uploaded',
    };
    mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf', REPLACEMENT),
      heldFileRoute('handbook.pdf'),
      liveItemRoute(NEW_FILE_ID),
    ]);

    const outcome = await run([updateAction()], {
      courseDir: tempCourse(),
      state,
      canvasContent: gatheredBeforeUpload(),
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(state.files[EMBED].canvas_file_id, NEW_FILE_ID);
    assert.equal(
      state.files[EMBED].canvas_url,
      `/courses/${COURSE_ID}/files/${NEW_FILE_ID}/preview`,
    );
    assert.equal(
      state.files[EMBED].sha256,
      hashBinaryBytes(Buffer.from('PDF-BYTES')),
      'the page shows the bytes the wrapper sent',
    );
  });

  it('moves a wrapper’s row when a page’s upload replaces the binary it wraps', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    state.files[EMBED] = {
      canvas_file_id: OLD_FILE_ID,
      canvas_url: `/courses/${COURSE_ID}/files/${OLD_FILE_ID}/preview`,
      sha256: 'the-bytes-before-the-edit',
    };
    mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf', REPLACEMENT),
      heldFileRoute('handbook.pdf'),
    ]);

    await uploadEmbeddedFiles(
      quietCtx(state, courseDir),
      '01-intro/02-welcome.md',
      '[Handbook](_files/handbook.pdf)\n',
    );

    assert.equal(state.files[EMBED].canvas_file_id, NEW_FILE_ID);
    assert.equal(
      state.modules['01-intro'].items[WRAPPER].canvas_id,
      NEW_FILE_ID,
    );
  });

  for (const [what, previous] of [
    [
      'the binary was renamed, and the old file is still there',
      heldFileRoute('syllabus.pdf'),
    ],
    ['the old file cannot be read', null],
  ]) {
    it(`leaves the other rows alone when ${what}`, async () => {
      silence();
      const state = stateWithFileItem();
      state.modules['01-intro'].items[COPY] = {
        canvas_type: 'file',
        canvas_id: OLD_FILE_ID,
        module_item_id: 92,
        title: 'Copy',
      };
      const courseDir = tempCourse();
      fs.copyFileSync(
        path.join(courseDir, WRAPPER),
        path.join(courseDir, COPY),
      );
      mockCanvas([
        ...(previous ? [previous] : []),
        ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf'),
        ...recreateItemRoutes(),
      ]);

      const outcome = await run([updateAction()], { courseDir, state });

      assert.deepEqual(outcome.errors, []);
      assert.equal(
        state.modules['01-intro'].items[COPY].canvas_id,
        OLD_FILE_ID,
      );
    });
  }
});

// ---------------------------------------------------------------------------
// The git guard on the binary a pulled `file` item brings down
// ---------------------------------------------------------------------------

/**
 * What stops a pulled `file` item landing on bytes git holds no copy of.
 *
 * `writeLocalFileItem` writes twice: the wrapper markdown at `action.itemPath`,
 * and the binary, at the path the wrapper's `file_ref` names or, when it names
 * none a pull may write to, beside it under `_files/`. `guardDirty` in
 * `lib/sync/plan.js` protects the first and has never known about the second.
 * The planner sees a wrapper as a path and a hash, not as the file it names,
 * and the fallback's name is Canvas's `display_name` put through `toFileSlug`,
 * which does not exist as a fact until Canvas has answered, while the planner
 * never touches the network. An author's own `handout.pdf` and a Canvas file
 * of that name are therefore one path, and the Canvas one won by simply being
 * written over it. Now a path is written only for the Canvas file that owns
 * it (`createBinaryClaims` in `lib/sync/local-write.js`), and an unowned file
 * of the author's sends the Canvas one beside it; the guard below is for the
 * owned path.
 *
 * This is `downloadReferencedFiles`'s case (see `apply-embedded-files.test.js`)
 * with a different destination, and it takes the same remedy: the run's single
 * git answer threaded down to the executor, asked by the same predicate,
 * refused as a `skipped` entry with a remedy rather than as a failed run.
 *
 * **A refusal takes the whole item**, which is the one thing that differs from
 * the embedded case. The row here is the item's identity, not an embedded
 * file's bookkeeping, and a row naming a path with no file at it reads to the
 * next `gatherLocal` as an item deleted locally — which under `--prune-canvas`
 * deletes the Canvas object. So nothing is written at all and the base row is
 * left exactly as it was, which is what makes the next run ask again.
 *
 * The fences are the last three: a clean tree still writes the file, a
 * destination that is not there is never guarded, and a committed binary is
 * still overwritten. A guard that quietly turned `file` items off would pass
 * every test above it.
 */

const AUTHOR_BYTES = 'MY-ONLY-COPY';
const CANVAS_BYTES = 'CANVAS-PDF-BYTES';
const BINARY_REF = '01-intro/_files/handbook.pdf';

const NO_GIT = {
  available: false,
  paths: new Set(),
  reason: 'the tree is not inside a git repository',
};
/** What `gitDirtyPaths` returns for a dirty binary: the path and its ancestors. */
const DIRTY_BINARY = {
  available: true,
  paths: new Set(['01-intro', '01-intro/_files', BINARY_REF]),
  reason: null,
};

/** A tree holding the wrapper and nothing under `_files/` at all. */
function courseWithoutBinary() {
  const dir = tempCourse();
  fs.rmSync(path.join(dir, BINARY_REF), { force: true });
  return dir;
}

/** The action a pull plans for this item, and what `gatherCanvas` hands over. */
function pullAction(type = 'update-local-item') {
  return {
    type,
    folder: '01-intro',
    itemPath: WRAPPER,
    canvasModuleId: MODULE_ID,
    moduleItemId: MODULE_ITEM_ID,
    canvasType: 'file',
    canvasId: OLD_FILE_ID,
    title: 'Syllabus',
    indent: 0,
    position: 1,
    canvasHash: 'canvas-file-hash',
  };
}

function pullContent() {
  return new Map([
    [
      String(MODULE_ITEM_ID),
      {
        item: {
          id: MODULE_ITEM_ID,
          type: 'File',
          title: 'Syllabus',
          indent: 0,
          content_id: OLD_FILE_ID,
        },
        content: {
          id: OLD_FILE_ID,
          display_name: 'handbook.pdf',
          size: 16,
          updated_at: '2026-08-21T10:00:00.000Z',
        },
      },
    ],
  ]);
}

/** The metadata read and the byte fetch one download costs. */
function pullRoutes() {
  return [
    {
      method: 'GET',
      path: `/api/v1/files/${OLD_FILE_ID}`,
      body: {
        id: OLD_FILE_ID,
        display_name: 'handbook.pdf',
        url: `https://files.example.com/blob/${OLD_FILE_ID}`,
      },
    },
    { method: 'GET', path: `/blob/${OLD_FILE_ID}`, body: CANVAS_BYTES },
  ];
}

/** Whether the run went past the metadata read to fetch the bytes. */
function fetchedBytes(calls) {
  return calls.some((call) => call.url.includes(`/blob/${OLD_FILE_ID}`));
}

function bytesAt(courseDir) {
  return fs.readFileSync(path.join(courseDir, BINARY_REF), 'utf8');
}

describe('a pulled file item onto an uncommitted binary', () => {
  it('leaves the binary alone, and reports the item it did not write', async () => {
    silence();
    const courseDir = tempCourse();
    fs.writeFileSync(path.join(courseDir, BINARY_REF), AUTHOR_BYTES, 'utf8');
    const state = stateWithFileItem();
    const calls = mockCanvas(pullRoutes());

    const outcome = await run([pullAction()], {
      courseDir,
      state,
      canvasContent: pullContent(),
      gitDirty: DIRTY_BINARY,
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(
      bytesAt(courseDir),
      AUTHOR_BYTES,
      'the only copy of the author’s bytes must survive',
    );
    assert.equal(fetchedBytes(calls), false, 'no bytes may be pulled down');

    // Shaped like `guardDirty`: the run does not fail, it says what it would
    // not do and how to let it.
    assert.equal(outcome.skipped.length, 1);
    assert.equal(outcome.skipped[0].reason, 'git-dirty');
    assert.equal(outcome.skipped[0].itemPath, WRAPPER);
    assert.equal(outcome.skipped[0].action, 'update-local-item');
    assert.match(outcome.skipped[0].remedy, new RegExp(BINARY_REF));
    assert.match(outcome.skipped[0].remedy, /Commit or stash/);
  });

  it('names git ignoring the binary as the reason, with what helps', async () => {
    silence();
    const courseDir = tempCourse();
    fs.writeFileSync(path.join(courseDir, BINARY_REF), AUTHOR_BYTES, 'utf8');
    mockCanvas(pullRoutes());

    const outcome = await run([pullAction()], {
      courseDir,
      state: stateWithFileItem(),
      canvasContent: pullContent(),
      gitDirty: { ...DIRTY_BINARY, ignored: new Set([BINARY_REF]) },
    });

    assert.equal(bytesAt(courseDir), AUTHOR_BYTES);
    assert.equal(outcome.skipped[0].reason, 'git-ignored');
    assert.match(outcome.skipped[0].remedy, /\.gitignore/);
    assert.doesNotMatch(outcome.skipped[0].remedy, /stash/);
  });

  it('writes no wrapper and no row, so the next run asks the same question', async () => {
    silence();
    // Either half on its own is worse than nothing. The wrapper alone would put
    // `local_hash` over the author's binary — `fileItemHash` spans both halves
    // — against a `canvas_hash` describing Canvas's, and both sides would read
    // as unchanged for ever after. The row alone names a path with no file at
    // it, which the next `gatherLocal` reads as an item deleted locally.
    const courseDir = tempCourse();
    fs.writeFileSync(path.join(courseDir, BINARY_REF), AUTHOR_BYTES, 'utf8');
    const state = stateWithFileItem();
    const wrapperBefore = fs.readFileSync(
      path.join(courseDir, WRAPPER),
      'utf8',
    );
    const rowBefore = {
      ...state.modules['01-intro'].items[WRAPPER],
    };
    mockCanvas(pullRoutes());

    const outcome = await run([pullAction()], {
      courseDir,
      state,
      canvasContent: pullContent(),
      gitDirty: DIRTY_BINARY,
    });

    assert.equal(
      fs.readFileSync(path.join(courseDir, WRAPPER), 'utf8'),
      wrapperBefore,
      'the wrapper must not be rewritten either',
    );
    assert.deepEqual(
      state.modules['01-intro'].items[WRAPPER],
      rowBefore,
      'the base row is what makes the next run plan this write again',
    );
    // And the refusal is not an application: a report that lists this item as
    // applied while `skipped` says it never happened contradicts itself, and
    // tells the author their bytes are in git when nothing was written.
    assert.deepEqual(outcome.applied, []);
  });

  it('creates no row for a brand-new item it refused', async () => {
    silence();
    // The `create-local-item` half, where there is no base row to fall back on.
    // A row written here would be the whole identity of an item with no file
    // behind it — and the next run reads that as deleted locally, which under
    // `--prune-canvas` deletes the Canvas file.
    //
    // The binary is this Canvas file's own path, because a page embeds the same
    // file and its `state.files` row says so; an unowned one would not be
    // written over at all, and the item would land beside it instead.
    const courseDir = tempCourse();
    fs.writeFileSync(path.join(courseDir, BINARY_REF), AUTHOR_BYTES, 'utf8');
    fs.rmSync(path.join(courseDir, WRAPPER));
    const state = stateWithFileItem();
    delete state.modules['01-intro'].items[WRAPPER];
    state.files = {
      [BINARY_REF]: {
        canvas_file_id: OLD_FILE_ID,
        canvas_url: `/courses/4242/files/${OLD_FILE_ID}/preview`,
        sha256: 'recorded',
      },
    };
    mockCanvas(pullRoutes());

    const outcome = await run([pullAction('create-local-item')], {
      courseDir,
      state,
      canvasContent: pullContent(),
      gitDirty: DIRTY_BINARY,
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(outcome.skipped.length, 1);
    assert.equal(fs.existsSync(path.join(courseDir, WRAPPER)), false);
    assert.deepEqual(Object.keys(state.modules['01-intro'].items), []);
    assert.equal(bytesAt(courseDir), AUTHOR_BYTES);
  });

  it('protects what is on disk when no git answer was handed in at all', async () => {
    silence();
    // The default is the refusal, not the write. A caller that forgets to pass
    // the git answer must not be the one place the guard is quietly off.
    const courseDir = tempCourse();
    fs.writeFileSync(path.join(courseDir, BINARY_REF), AUTHOR_BYTES, 'utf8');
    const state = stateWithFileItem();
    const calls = mockCanvas(pullRoutes());

    const outcome = await run([pullAction()], {
      courseDir,
      state,
      canvasContent: pullContent(),
    });

    assert.equal(fetchedBytes(calls), false);
    assert.equal(outcome.skipped.length, 1);
    assert.equal(bytesAt(courseDir), AUTHOR_BYTES);
  });

  it('downloads into a clean tree, so the guard has not turned file items off', async () => {
    silence();
    // This is also the `--force` pin. `cli/canvas/pull.js` states the flag by handing
    // the executor `{ available: true, paths: new Set() }` — `CLEAN`, exactly —
    // rather than threading a second condition through every guard, so a run
    // that forces its way past this refusal takes precisely this path.
    const courseDir = tempCourse();
    fs.writeFileSync(path.join(courseDir, BINARY_REF), AUTHOR_BYTES, 'utf8');
    const state = stateWithFileItem();
    mockCanvas(pullRoutes());

    const outcome = await run([pullAction()], {
      courseDir,
      state,
      canvasContent: pullContent(),
      gitDirty: CLEAN,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(outcome.skipped, []);
    // A tracked binary with nothing uncommitted in it is one `git checkout`
    // away, so Canvas wins it exactly as it wins a tracked markdown file.
    assert.equal(bytesAt(courseDir), CANVAS_BYTES);
    assert.match(
      fs.readFileSync(path.join(courseDir, WRAPPER), 'utf8'),
      /file_ref: _files\/handbook\.pdf/,
    );
    assert.equal(
      state.modules['01-intro'].items[WRAPPER].canvas_hash,
      'canvas-file-hash',
      'the row has to describe what landed',
    );
    assert.equal(outcome.applied.length, 1);
  });

  it('still writes a binary that is not there at all when git cannot answer', async () => {
    silence();
    // "I cannot tell" is a reason to protect what exists, and nothing more.
    // Refusing to create a file that is not there destroys nothing and would
    // disable `file` items entirely outside a checkout.
    const courseDir = courseWithoutBinary();
    const state = stateWithFileItem();
    mockCanvas(pullRoutes());

    const outcome = await run([pullAction()], {
      courseDir,
      state,
      canvasContent: pullContent(),
      gitDirty: NO_GIT,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(outcome.skipped, []);
    assert.equal(bytesAt(courseDir), CANVAS_BYTES);
  });

  it('lands an item with no wrapper yet beside an author’s file at its name', async () => {
    silence();
    // The reason this cannot be a planner-side guard. A create has no wrapper
    // whose `file_ref` could name a place for the bytes, so they want Canvas's
    // name for the file: "Course Notes.pdf", which slugs to
    // `_files/course-notes.pdf`, and the author has an untracked file sitting
    // exactly there. Nothing the planner can read names that path. Nothing in
    // the state explains the author's file either, so it is not this Canvas
    // file's to write over: the item lands beside it under its own id.
    const courseDir = tempCourse();
    fs.rmSync(path.join(courseDir, WRAPPER));
    const collision = '01-intro/_files/course-notes.pdf';
    fs.writeFileSync(path.join(courseDir, collision), AUTHOR_BYTES, 'utf8');
    const state = stateWithFileItem();
    delete state.modules['01-intro'].items[WRAPPER];
    const content = pullContent();
    content.get(String(MODULE_ITEM_ID)).content.display_name =
      'Course Notes.pdf';
    mockCanvas(pullRoutes());

    const outcome = await run([pullAction('create-local-item')], {
      courseDir,
      state,
      canvasContent: content,
      gitDirty: {
        available: true,
        paths: new Set(['01-intro', '01-intro/_files', collision]),
        reason: null,
      },
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(outcome.skipped, []);
    assert.equal(
      fs.readFileSync(path.join(courseDir, collision), 'utf8'),
      AUTHOR_BYTES,
    );
    const beside = `01-intro/_files/course-notes-${OLD_FILE_ID}.pdf`;
    assert.equal(
      fs.readFileSync(path.join(courseDir, beside), 'utf8'),
      CANVAS_BYTES,
    );
    assert.match(
      fs.readFileSync(path.join(courseDir, WRAPPER), 'utf8'),
      new RegExp(`file_ref: _files/course-notes-${OLD_FILE_ID}\\.pdf`),
    );
  });
});

// ---------------------------------------------------------------------------
// A pulled wrapper that already says what Canvas says
// ---------------------------------------------------------------------------

/**
 * What a pull leaves of a wrapper it had nothing to change in.
 *
 * `writeLocalFileItem` used to regenerate the wrapper on every pull of the
 * item, through `serializeFrontmatter` and `writeMarkdown`, and that rewrite
 * normalised the author's bytes whatever Canvas had to say: a quoted title came
 * back unquoted and a file with no final newline gained one. The binary is the
 * half that changed; the wrapper is rewritten only when its title, its type or
 * the path its `file_ref` resolves to would read differently.
 *
 * The first two pin the bytes and the fingerprint together, because a wrapper
 * left alone with a row hashed from the regenerated text would read as changed
 * locally on the very next run. The last is the fence: a new title still
 * rewrites. Where the bytes land, and when `file_ref` is rewritten to follow
 * them, is the next block's question.
 */

const QUOTED_WRAPPER =
  "---\ntitle: 'Syllabus'\ncanvas_type: file\nfile_ref: _files/handbook.pdf\n---\n";

/**
 * Pull the item onto a clean tree, with whatever wrapper the test wrote. The
 * options move the item into a subfolder, retitle it, rename the Canvas file
 * behind it, or make it a create.
 */
async function pullOnto(
  courseDir,
  state,
  {
    title = 'Syllabus',
    itemPath = WRAPPER,
    displayName = null,
    type = 'update-local-item',
  } = {},
) {
  const content = pullContent();
  const entry = content.get(String(MODULE_ITEM_ID));
  entry.item.title = title;
  if (displayName) entry.content.display_name = displayName;
  mockCanvas(pullRoutes());
  return run([{ ...pullAction(type), itemPath, title }], {
    courseDir,
    state,
    canvasContent: content,
    gitDirty: CLEAN,
  });
}

/** The `local_hash` the next `gatherLocal` computes for the wrapper. */
function gatheredHash(courseDir, itemPath = WRAPPER) {
  const { modules } = gatherLocal({ courseDir, gitDirty: CLEAN });
  return modules
    .flatMap((mod) => mod.items)
    .find((item) => item.itemPath === itemPath).localHash;
}

function wrapperAt(courseDir, itemPath = WRAPPER) {
  return fs.readFileSync(path.join(courseDir, itemPath), 'utf8');
}

describe('a pulled file item whose wrapper already says what Canvas says', () => {
  it('leaves a quoted title as written, and records the hash gather computes', async () => {
    silence();
    const courseDir = tempCourse();
    fs.writeFileSync(path.join(courseDir, WRAPPER), QUOTED_WRAPPER, 'utf8');
    const state = stateWithFileItem();

    const outcome = await pullOnto(courseDir, state);

    assert.deepEqual(outcome.errors, []);
    assert.equal(outcome.applied.length, 1);
    assert.equal(bytesAt(courseDir), CANVAS_BYTES, 'the binary still lands');
    assert.equal(
      wrapperAt(courseDir),
      QUOTED_WRAPPER,
      'the author’s wrapper must come through byte for byte',
    );
    assert.equal(
      state.modules['01-intro'].items[WRAPPER].local_hash,
      gatheredHash(courseDir),
      'the row has to describe the wrapper left on disk and the binary beside it',
    );
  });

  it('leaves a wrapper with no final newline byte for byte', async () => {
    silence();
    const courseDir = tempCourse();
    const unterminated =
      '---\ntitle: Syllabus\ncanvas_type: file\nfile_ref: _files/handbook.pdf\n---';
    fs.writeFileSync(path.join(courseDir, WRAPPER), unterminated, 'utf8');
    const state = stateWithFileItem();

    const outcome = await pullOnto(courseDir, state);

    assert.deepEqual(outcome.errors, []);
    assert.equal(wrapperAt(courseDir), unterminated);
    assert.equal(
      state.modules['01-intro'].items[WRAPPER].local_hash,
      gatheredHash(courseDir),
    );
  });

  it('still rewrites the wrapper when Canvas retitled the item', async () => {
    silence();
    const courseDir = tempCourse();
    fs.writeFileSync(path.join(courseDir, WRAPPER), QUOTED_WRAPPER, 'utf8');
    const state = stateWithFileItem();

    const outcome = await pullOnto(courseDir, state, {
      title: 'Course Handbook',
    });

    assert.deepEqual(outcome.errors, []);
    const text = wrapperAt(courseDir);
    assert.match(text, /^title: Course Handbook$/m);
    assert.doesNotMatch(text, /Syllabus/);
    assert.match(text, /^file_ref: _files\/handbook\.pdf$/m);
    assert.equal(
      state.modules['01-intro'].items[WRAPPER].local_hash,
      gatheredHash(courseDir),
    );
  });
});

// ---------------------------------------------------------------------------
// Where a pulled file item's binary lands
// ---------------------------------------------------------------------------

/**
 * The wrapper says where its binary lives, and a pull downloads there.
 *
 * `writeLocalFileItem` used to download every binary into the `_files/` beside
 * the wrapper, under Canvas's name for the file, and rewrite `file_ref` to
 * match. A wrapper `/study-pack-build` writes in a subsection names
 * `../_files/<pack>.md`, the module's own folder, so every pull of one left the
 * pack where it was, put a second copy in a new `_files/` inside the
 * subsection, and pointed the wrapper at the copy. The same happened to a ref
 * into the shared `course/_files/`, and to any binary whose Canvas file had
 * been renamed.
 *
 * A ref into any `_files/` folder under `course/` is now kept, path and name
 * alike, and the wrapper stays byte for byte. The fences are the refs a pull
 * must not follow, because what it writes there is Canvas's bytes: one escaping
 * `course/` and one outside every `_files/` folder both fall back to the old
 * repoint, and nothing is written where they point. Then the dirty guard asks
 * about the kept path, and a create, with no wrapper to ask, still lands beside
 * itself.
 */

/** A wrapper the way `/study-pack-build` writes one, in a subsection folder. */
const PACK_WRAPPER_PATH = '01-intro/04-study-packs/01-pack.md';
const PACK_WRAPPER =
  '---\ntitle: Study Pack\ncanvas_type: file\nfile_ref: ../_files/pack.md\n---\n';
const PACK_REF = '01-intro/_files/pack.md';

/** The pack in the module's own `_files/`, its wrapper in a subsection. */
function courseWithPackWrapper() {
  const courseDir = tempCourse();
  fs.rmSync(path.join(courseDir, WRAPPER));
  fs.mkdirSync(path.join(courseDir, '01-intro/04-study-packs'));
  fs.writeFileSync(
    path.join(courseDir, '01-intro/04-study-packs/_category_.json'),
    '{ "label": "Study packs", "position": 4 }\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(courseDir, PACK_WRAPPER_PATH),
    PACK_WRAPPER,
    'utf8',
  );
  fs.writeFileSync(path.join(courseDir, PACK_REF), AUTHOR_BYTES, 'utf8');
  return courseDir;
}

/** The state a previous sync left, with the item's row at `itemPath`. */
function stateWithFileItemAt(itemPath) {
  const state = stateWithFileItem();
  const mod = state.modules['01-intro'];
  mod.items = { [itemPath]: mod.items[WRAPPER] };
  mod.item_order = [itemPath];
  return state;
}

/** Rewrite the module-level wrapper to name its binary through `fileRef`. */
function wrapperNaming(courseDir, fileRef) {
  const text = `---\ntitle: Syllabus\ncanvas_type: file\nfile_ref: ${fileRef}\n---\n`;
  fs.writeFileSync(path.join(courseDir, WRAPPER), text, 'utf8');
  return text;
}

describe('where a pulled file item’s binary lands', () => {
  it('downloads into the shared folder and keeps the ref', async () => {
    silence();
    // Same title, same type, and a `file_ref` naming `course/_files/`. The
    // shared copy is tracked and clean, so it is one `git checkout` away and
    // Canvas wins it, exactly as it wins a module-local one.
    const courseDir = tempCourse();
    const shared = path.join(courseDir, '_files/handbook.pdf');
    fs.mkdirSync(path.dirname(shared), { recursive: true });
    fs.writeFileSync(shared, AUTHOR_BYTES, 'utf8');
    fs.rmSync(path.join(courseDir, BINARY_REF));
    const wrapper = wrapperNaming(courseDir, '../_files/handbook.pdf');
    const state = stateWithFileItem();

    const outcome = await pullOnto(courseDir, state);

    assert.deepEqual(outcome.errors, []);
    assert.equal(fs.readFileSync(shared, 'utf8'), CANVAS_BYTES);
    assert.equal(wrapperAt(courseDir), wrapper, 'the ref is the author’s');
    assert.equal(
      fs.existsSync(path.join(courseDir, BINARY_REF)),
      false,
      'no module-local copy may appear beside it',
    );
    assert.equal(
      state.modules['01-intro'].items[WRAPPER].local_hash,
      gatheredHash(courseDir),
    );
  });

  it('downloads a subsection wrapper’s pack into the module’s _files/', async () => {
    silence();
    // The case that motivated the rule. `../_files/pack.md` from a subsection
    // is the module's own folder, and the fallback would have made a new
    // `_files/` inside the subsection and pointed the wrapper at the copy.
    const courseDir = courseWithPackWrapper();
    const state = stateWithFileItemAt(PACK_WRAPPER_PATH);

    const outcome = await pullOnto(courseDir, state, {
      title: 'Study Pack',
      itemPath: PACK_WRAPPER_PATH,
      displayName: 'pack.md',
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(outcome.applied.length, 1);
    assert.equal(
      fs.readFileSync(path.join(courseDir, PACK_REF), 'utf8'),
      CANVAS_BYTES,
    );
    assert.equal(
      fs.existsSync(path.join(courseDir, '01-intro/04-study-packs/_files')),
      false,
      'no `_files/` may appear inside the subsection',
    );
    assert.equal(wrapperAt(courseDir, PACK_WRAPPER_PATH), PACK_WRAPPER);
    assert.equal(
      state.modules['01-intro'].items[PACK_WRAPPER_PATH].local_hash,
      gatheredHash(courseDir, PACK_WRAPPER_PATH),
    );
  });

  it('keeps the binary’s name when Canvas renamed the file', async () => {
    silence();
    // The name is the author's too. Canvas calling the file "Course Notes.pdf"
    // used to land a second copy at `_files/course-notes.pdf` and leave
    // `handbook.pdf` behind with nothing naming it.
    const courseDir = tempCourse();
    const wrapper = wrapperAt(courseDir);
    const state = stateWithFileItem();

    const outcome = await pullOnto(courseDir, state, {
      displayName: 'Course Notes.pdf',
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(bytesAt(courseDir), CANVAS_BYTES);
    assert.deepEqual(fs.readdirSync(path.join(courseDir, '01-intro/_files')), [
      'handbook.pdf',
    ]);
    assert.equal(wrapperAt(courseDir), wrapper);
  });

  it('repoints a ref that escapes course/, and writes nothing outside it', async () => {
    silence();
    // A sibling directory whose name starts with the course's own, holding a
    // `_files/` folder: a string-prefix containment test would let it through,
    // and so would the `_files/` test on its own.
    const courseDir = tempCourse();
    const outside = removedAfter(fs.mkdtempSync(`${courseDir}-outside-`));
    const outsideBinary = path.join(outside, '_files/handbook.pdf');
    fs.mkdirSync(path.dirname(outsideBinary));
    fs.writeFileSync(outsideBinary, AUTHOR_BYTES, 'utf8');
    fs.rmSync(path.join(courseDir, BINARY_REF));
    const ref = path
      .relative(path.join(courseDir, '01-intro'), outsideBinary)
      .split(path.sep)
      .join('/');
    wrapperNaming(courseDir, ref);
    const state = stateWithFileItem();

    const outcome = await pullOnto(courseDir, state);

    assert.deepEqual(outcome.errors, []);
    assert.equal(fs.readFileSync(outsideBinary, 'utf8'), AUTHOR_BYTES);
    assert.deepEqual(fs.readdirSync(path.dirname(outsideBinary)), [
      'handbook.pdf',
    ]);
    assert.equal(bytesAt(courseDir), CANVAS_BYTES);
    assert.match(wrapperAt(courseDir), /^file_ref: _files\/handbook\.pdf$/m);
    assert.equal(
      state.modules['01-intro'].items[WRAPPER].local_hash,
      gatheredHash(courseDir),
    );
  });

  it('repoints a ref outside every _files/ folder, and leaves what it names alone', async () => {
    silence();
    // Spelt to look as though it sits in `_files/`, and resolving to the page
    // beside the wrapper: the ref is judged by where it lands, and a pull that
    // followed it would have written a PDF over the author's page.
    const courseDir = tempCourse();
    const page = path.join(courseDir, '01-intro/02-notes.md');
    const notes = '---\ntitle: Notes\n---\n\nThe author’s page.\n';
    fs.writeFileSync(page, notes, 'utf8');
    fs.rmSync(path.join(courseDir, BINARY_REF));
    wrapperNaming(courseDir, '_files/../02-notes.md');
    const state = stateWithFileItem();

    const outcome = await pullOnto(courseDir, state);

    assert.deepEqual(outcome.errors, []);
    assert.equal(fs.readFileSync(page, 'utf8'), notes);
    assert.equal(bytesAt(courseDir), CANVAS_BYTES);
    assert.match(wrapperAt(courseDir), /^file_ref: _files\/handbook\.pdf$/m);
  });

  it('refuses a kept destination that holds uncommitted work', async () => {
    silence();
    // The guard asks about the path the bytes would land on, relative to
    // `course/`: `_files/handbook.pdf`. The `01-intro/_files/handbook.pdf` the
    // fallback would have named is clean, and asking about it would let the
    // download through onto the author's only copy.
    const courseDir = tempCourse();
    const shared = path.join(courseDir, '_files/handbook.pdf');
    fs.mkdirSync(path.dirname(shared), { recursive: true });
    fs.writeFileSync(shared, AUTHOR_BYTES, 'utf8');
    const wrapper = wrapperNaming(courseDir, '../_files/handbook.pdf');
    const state = stateWithFileItem();
    const rowBefore = { ...state.modules['01-intro'].items[WRAPPER] };
    const calls = mockCanvas(pullRoutes());

    const outcome = await run([pullAction()], {
      courseDir,
      state,
      canvasContent: pullContent(),
      gitDirty: {
        available: true,
        paths: new Set(['_files', '_files/handbook.pdf']),
        reason: null,
      },
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(fetchedBytes(calls), false);
    assert.equal(outcome.skipped.length, 1);
    assert.ok(
      outcome.skipped[0].remedy.startsWith('_files/handbook.pdf holds'),
      outcome.skipped[0].remedy,
    );
    assert.equal(fs.readFileSync(shared, 'utf8'), AUTHOR_BYTES);
    assert.equal(wrapperAt(courseDir), wrapper);
    assert.deepEqual(state.modules['01-intro'].items[WRAPPER], rowBefore);
  });

  it('puts a created item’s binary in the wrapper’s own _files/', async () => {
    silence();
    // No wrapper yet, so nothing names a place: the bytes land beside the new
    // wrapper, which for an item in a subsection is the subsection's folder.
    const courseDir = tempCourse();
    fs.rmSync(path.join(courseDir, WRAPPER));
    const state = stateWithFileItem();
    delete state.modules['01-intro'].items[WRAPPER];

    const outcome = await pullOnto(courseDir, state, {
      title: 'Study Pack',
      itemPath: PACK_WRAPPER_PATH,
      displayName: 'pack.md',
      type: 'create-local-item',
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(
      fs.readFileSync(
        path.join(courseDir, '01-intro/04-study-packs/_files/pack.md'),
        'utf8',
      ),
      CANVAS_BYTES,
    );
    assert.equal(fs.existsSync(path.join(courseDir, PACK_REF)), false);
    assert.match(
      wrapperAt(courseDir, PACK_WRAPPER_PATH),
      /^file_ref: _files\/pack\.md$/m,
    );
    assert.ok(state.modules['01-intro'].items[PACK_WRAPPER_PATH]);
  });
});

// ---------------------------------------------------------------------------
// Assets outside course/
// ---------------------------------------------------------------------------

/**
 * Push publishes only what lies under `course/`, as written and as the disk
 * resolves it; pull writes only there. Every test here keeps a secret file in
 * a second temp dir and points at it, by `../` or through a symlink, and the
 * mock's empty route table is half the assertion: an upload or download that
 * slipped through would find no route and fail differently.
 */
describe('assets that resolve outside course/', () => {
  function outsideDir() {
    const dir = tempDir('apply-outside-');
    fs.writeFileSync(path.join(dir, 'answers.pdf'), 'SECRET', 'utf8');
    return dir;
  }

  function quiet(state, courseDir) {
    return {
      state,
      courseDir,
      courseId: COURSE_ID,
      log: { info() {}, warn() {}, error() {}, verbose() {} },
      invalidate() {},
    };
  }

  it('refuses a page embed that walks out of the course, uploading nothing', async () => {
    silence();
    const courseDir = tempCourse();
    const outside = outsideDir();
    const ref = path
      .relative(path.join(courseDir, '01-intro'), outside)
      .split(path.sep)
      .join('/');
    const state = stateWithFileItem();
    const calls = mockCanvas([]);

    await assert.rejects(
      () =>
        uploadEmbeddedFiles(
          quiet(state, courseDir),
          '01-intro/02-welcome.md',
          `![Answers](${ref}/answers.pdf)\n`,
          '01-intro',
        ),
      (err) =>
        err.name === 'RefusalError' &&
        /resolves outside course\//.test(err.message) &&
        /Nothing is pushed/.test(err.message),
    );
    assert.deepEqual(calls, []);
    assert.deepEqual(state.files, {});
  });

  it('refuses a page embed under a symlinked _files folder', async () => {
    silence();
    const courseDir = tempCourse();
    const outside = outsideDir();
    fs.rmSync(path.join(courseDir, '01-intro/_files'), {
      recursive: true,
      force: true,
    });
    fs.symlinkSync(outside, path.join(courseDir, '01-intro/_files'));
    const state = stateWithFileItem();
    const calls = mockCanvas([]);

    await assert.rejects(
      () =>
        uploadEmbeddedFiles(
          quiet(state, courseDir),
          '01-intro/02-welcome.md',
          '[Answers](_files/answers.pdf)\n',
          '01-intro',
        ),
      { name: 'RefusalError' },
    );
    assert.deepEqual(calls, []);
    assert.deepEqual(state.files, {});
  });

  it('refuses a file item whose file_ref leaves the course, and reports it', async () => {
    silence();
    const courseDir = tempCourse();
    const outside = outsideDir();
    const ref = path
      .relative(path.join(courseDir, '01-intro'), outside)
      .split(path.sep)
      .join('/');
    fs.writeFileSync(
      path.join(courseDir, WRAPPER),
      `---\ntitle: Syllabus\ncanvas_type: file\nfile_ref: ${ref}/answers.pdf\n---\n`,
      'utf8',
    );
    const state = stateWithFileItem();
    const calls = mockCanvas([]);

    const outcome = await run([updateAction()], { courseDir, state });

    assert.equal(outcome.errors.length, 1);
    assert.match(outcome.errors[0].error, /resolves outside course\//);
    assert.match(outcome.errors[0].error, /Nothing is uploaded/);
    assert.deepEqual(calls, [], 'no upload may start');
  });

  it('downloads nothing through a symlinked _files folder on pull', async () => {
    silence();
    const courseDir = tempCourse();
    const outside = outsideDir();
    fs.rmSync(path.join(courseDir, '01-intro/_files'), {
      recursive: true,
      force: true,
    });
    fs.symlinkSync(outside, path.join(courseDir, '01-intro/_files'));
    const state = stateWithFileItem();
    const calls = mockCanvas(pullRoutes());

    const outcome = await run([pullAction()], {
      courseDir,
      state,
      canvasContent: pullContent(),
      gitDirty: CLEAN,
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(fetchedBytes(calls), false, 'no bytes may be pulled down');
    assert.equal(outcome.skipped.length, 1);
    assert.equal(outcome.skipped[0].reason, 'outside-course');
    assert.deepEqual(fs.readdirSync(outside), ['answers.pdf']);
    assert.equal(
      fs.readFileSync(path.join(outside, 'answers.pdf'), 'utf8'),
      'SECRET',
    );
  });
});

// ---------------------------------------------------------------------------
// A file item whose binary changes while the run is writing it
// ---------------------------------------------------------------------------

describe('a file item whose binary changes while the run is writing it', () => {
  it('records the bytes the push uploaded, not the ones saved during it', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithFileItem();
    const binary = path.join(courseDir, BINARY_REF);
    const wrapper = path.join(courseDir, WRAPPER);
    const calls = mockCanvas([
      ...uploadRoutes(NEW_FILE_ID, 'handbook.pdf', REPLACEMENT).map((route) =>
        route.path === '/upload/binary'
          ? {
              ...route,
              onMatch: () => fs.writeFileSync(binary, 'PDF-SAVED-LATER'),
            }
          : route,
      ),
      liveItemRoute(NEW_FILE_ID),
    ]);

    const outcome = await run([updateAction()], {
      courseDir,
      state,
      canvasContent: gatheredBeforeUpload(),
    });

    assert.deepEqual(outcome.errors, []);
    const grant = calls.find((call) =>
      call.url.includes(`/courses/${COURSE_ID}/files`),
    );
    assert.equal(grant.body.size, 'PDF-BYTES'.length);
    const row = state.modules['01-intro'].items[WRAPPER];
    assert.equal(
      row.local_hash,
      fileItemHash(fs.readFileSync(wrapper, 'utf8'), wrapper, {
        binaryHash: hashBinaryBytes(Buffer.from('PDF-BYTES')),
      }),
    );
    assert.notEqual(
      row.local_hash,
      localFileHash(wrapper, WRAPPER),
      'the binary saved during the push has not reached Canvas',
    );
  });

  it('leaves a binary changed after the pull read it, and downloads nothing', async () => {
    silence();
    const courseDir = tempCourse();
    const wrapper = path.join(courseDir, WRAPPER);
    const readHash = localFileHash(wrapper, WRAPPER);
    fs.writeFileSync(path.join(courseDir, BINARY_REF), AUTHOR_BYTES, 'utf8');
    const state = stateWithFileItem();
    const rowBefore = { ...state.modules['01-intro'].items[WRAPPER] };
    const calls = mockCanvas(pullRoutes());

    const outcome = await run([{ ...pullAction(), readHash }], {
      courseDir,
      state,
      canvasContent: pullContent(),
      gitDirty: CLEAN,
    });

    assert.equal(fetchedBytes(calls), false);
    assert.equal(bytesAt(courseDir), AUTHOR_BYTES);
    assert.deepEqual(state.modules['01-intro'].items[WRAPPER], rowBefore);
    assert.equal(outcome.skipped.length, 1);
    assert.equal(outcome.skipped[0].reason, 'changed-since-read');
  });

  it('pulls over a file item that is still what the gather read', async () => {
    silence();
    const courseDir = tempCourse();
    const wrapper = path.join(courseDir, WRAPPER);
    const readHash = localFileHash(wrapper, WRAPPER);
    const state = stateWithFileItem();
    const calls = mockCanvas(pullRoutes());

    const outcome = await run([{ ...pullAction(), readHash }], {
      courseDir,
      state,
      canvasContent: pullContent(),
      gitDirty: CLEAN,
    });

    assert.deepEqual(outcome.skipped, []);
    assert.equal(fetchedBytes(calls), true);
    assert.equal(bytesAt(courseDir), CANVAS_BYTES);
  });
});
