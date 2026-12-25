const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { mockCanvas, silence } = require('../helpers/canvas-mock');

process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';

const { applyPlan } = require('../../lib/sync/apply');
const { COURSE_DIR } = require('../../cli/module-utils');
const { plan } = require('../../lib/sync/plan');
const { gatherCanvas, gatherLocal } = require('../../lib/sync/gather');
const { seedPrettierConfig } = require('../helpers/prettier-config');
const { ICON_FILES } = require('../../lib/convert/alert-icons');
const { loadTheme, themeFingerprint } = require('../../lib/config/theme');

/**
 * Where the binary behind an embedded image ends up.
 *
 * `downloadReferencedFiles` used to resolve its destination against the
 * module-level `COURSE_DIR` constant, fixed at require time, while the engine
 * resolves everything else against the `courseDir` its caller handed it. A run
 * pointed anywhere else therefore wrote the markdown into one tree and the
 * binary it references into the working repo's `course/`: a wrapper pointing at
 * a `_files/` entry that is not beside it, and an already-downloaded check
 * looking in a tree the file was never in, so every run downloaded it again.
 *
 * Both halves are asserted here, and so is the thing that makes this file safe
 * to run at all: **nothing may be written under the repo's own `course/`.**
 * That assertion is explicit rather than implied by the first one, because its
 * job is to fail loudly the moment somebody reintroduces the constant.
 */

const COURSE_ID = 4242;
const FILE_ID = 777;
const BINARY = 'PNG-BYTES';
const EMBEDDED_PATH = '01-intro/_files/diagram.png';
const PAGE_BODY = `<p><img src="/courses/${COURSE_ID}/files/${FILE_ID}/preview" alt="Diagram"></p>`;

afterEach(() => mock.restoreAll());

function tempCourse() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'apply-embedded-test-'));
}

function stateWithModule() {
  return {
    schema_version: 4,
    canvas_base_url: 'https://canvas.example.com',
    course_id: COURSE_ID,
    modules: {
      '01-intro': { canvas_module_id: 10, item_order: [], items: {} },
    },
    icons: {},
    files: {},
  };
}

/** The page the run writes locally, handed over the way `gatherCanvas` hands it. */
function pageContent() {
  return new Map([
    [
      '91',
      {
        item: { id: 91, type: 'Page', title: 'Welcome', indent: 0 },
        content: {
          page_id: 501,
          url: 'welcome',
          title: 'Welcome',
          body: PAGE_BODY,
          updated_at: '2026-08-20T11:00:00.000Z',
        },
      },
    ],
  ]);
}

function writeAction(type) {
  return {
    type,
    folder: '01-intro',
    itemPath: '01-intro/01-welcome.md',
    canvasModuleId: 10,
    moduleItemId: 91,
    canvasType: 'page',
    canvasId: 501,
    pageUrl: 'welcome',
    title: 'Welcome',
    indent: 0,
    position: 1,
    canvasHash: 'page-hash',
  };
}

/**
 * The metadata read and the byte fetch one download costs. One read: it names
 * the destination and the download URL alike, and a second one would find no
 * route.
 */
function downloadRoutes() {
  const meta = {
    id: FILE_ID,
    display_name: 'diagram.png',
    url: `https://files.example.com/blob/${FILE_ID}`,
  };
  return [
    { method: 'GET', path: `/api/v1/files/${FILE_ID}`, body: meta },
    { method: 'GET', path: `/blob/${FILE_ID}`, body: BINARY },
  ];
}

/**
 * Every path under the `course/` the CLI would default to, so a stray write
 * shows up, or null while there is none: run from the repository root, which
 * is no project, that folder does not exist, and creating it is the stray
 * write.
 */
function realCourseSnapshot() {
  if (!fs.existsSync(COURSE_DIR)) return null;
  return fs.readdirSync(COURSE_DIR, { recursive: true }).sort();
}

function run(actions, options) {
  return applyPlan(
    { actions },
    {
      courseId: COURSE_ID,
      save: () => {},
      now: () => '2026-08-20T12:00:00.000Z',
      canvasContent: pageContent(),
      ...options,
    },
  );
}

describe('embedded files land in the tree the run was pointed at', () => {
  it('downloads the binary under the run’s courseDir, never under the repo’s course/', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    const before = realCourseSnapshot();
    mockCanvas(downloadRoutes());

    const outcome = await run([writeAction('create-local-item')], {
      courseDir,
      state,
    });

    assert.deepEqual(outcome.errors, []);

    // 1. The binary is beside the wrapper that names it.
    assert.equal(
      fs.readFileSync(path.join(courseDir, EMBEDDED_PATH), 'utf8'),
      BINARY,
    );
    const markdown = fs.readFileSync(
      path.join(courseDir, '01-intro/01-welcome.md'),
      'utf8',
    );
    assert.match(markdown, /\.\/_files\/diagram\.png/);

    // 2. Nothing at all reached the repo's own course/ — stated as its own
    //    assertion, not as a consequence of the first.
    assert.equal(
      fs.existsSync(path.join(COURSE_DIR, EMBEDDED_PATH)),
      false,
      'the destination under the repo’s real course/ must not exist',
    );
    assert.deepEqual(
      realCourseSnapshot(),
      before,
      'the repo’s real course/ must be byte-for-byte untouched',
    );

    // 3. The row points at the tree that holds the file.
    assert.equal(state.files[EMBEDDED_PATH].canvas_file_id, FILE_ID);
  });

  it('skips the download on a second run, because it looks in the tree it wrote', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    mockCanvas(downloadRoutes());

    await run([writeAction('create-local-item')], { courseDir, state });

    // The half a single run cannot see: the skip-check resolves the recorded
    // path against the same tree, so the second run finds the file it wrote and
    // asks Canvas for nothing at all.
    mock.restoreAll();
    silence();
    const calls = mockCanvas([]);

    const outcome = await run([writeAction('update-local-item')], {
      courseDir,
      state,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(
      calls,
      [],
      'a file already in the tree must cost no request',
    );
    assert.equal(
      fs.readFileSync(path.join(courseDir, EMBEDDED_PATH), 'utf8'),
      BINARY,
    );
  });

  it('downloads nothing through a module _files/ symlinked out of the course', async () => {
    silence();
    const courseDir = tempCourse();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'embedded-out-'));
    fs.mkdirSync(path.join(courseDir, '01-intro'), { recursive: true });
    fs.symlinkSync(outside, path.join(courseDir, '01-intro/_files'));
    const state = stateWithModule();
    const calls = mockCanvas(downloadRoutes());

    const outcome = await run([writeAction('create-local-item')], {
      courseDir,
      state,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(fs.readdirSync(outside), [], 'nothing written outside');
    assert.equal(
      calls.some((call) => call.url.includes(`/blob/${FILE_ID}`)),
      false,
      'the bytes are never fetched',
    );
    assert.equal(state.files[EMBEDDED_PATH], undefined);
    assert.equal(
      outcome.skipped.some((skip) => skip.reason === 'outside-course'),
      true,
    );
  });

  it('refuses to download anything when no course directory was given', async () => {
    silence();
    const { downloadReferencedFiles } = require('../../lib/sync/local-write');
    await assert.rejects(
      () =>
        downloadReferencedFiles(
          COURSE_ID,
          PAGE_BODY,
          '01-intro',
          stateWithModule(),
          new Map(),
        ),
      /no course directory/,
    );
  });
});

// ---------------------------------------------------------------------------
// The git guard on an embedded download
// ---------------------------------------------------------------------------

/**
 * What stops a download landing on bytes git holds no copy of.
 *
 * The destination starts as the Canvas file's `display_name`, slugged, under
 * the module's `_files/`, so an author's own `diagram.png` and a Canvas file
 * called `diagram.png` want the same path. Two rules keep the author's bytes.
 *
 * - **A path is written only for the file that owns it.** An owner is a row
 *   in `state.files`, a `file` item that names the path, or this run's own
 *   earlier write (`createBinaryClaims` in `lib/sync/local-write.js`). A file
 *   on disk that none of them explains is the author's: the same bytes are
 *   reused, and different ones send the Canvas file to `<stem>-<id><ext>`
 *   beside it, whatever git says.
 * - **An owned path is written under the git guard.** Git is the undo for
 *   everything this tool writes, so an untracked or modified binary is the
 *   case where the local copy is the only copy, and the refusal is shaped like
 *   `guardDirty`: a `skipped` entry with a reason and a remedy.
 *
 * The planner cannot make either call: the destination is not known until
 * Canvas has answered `GET /files/:id` with a `display_name`, and the planner
 * never touches the network. A clean tree still downloads, and a destination
 * that does not exist yet is never guarded: a guard that quietly turned
 * embedded images off would pass every test below.
 */

const AUTHOR_BYTES = 'MY-OWN-DIAGRAM';

const CLEAN = { available: true, paths: new Set(), reason: null };
const NO_GIT = {
  available: false,
  paths: new Set(),
  reason: 'the tree is not inside a git repository',
};
/** What `gitDirtyPaths` returns for a dirty `_files/` binary: ancestors too. */
const DIRTY_BINARY = {
  available: true,
  paths: new Set(['01-intro', '01-intro/_files', EMBEDDED_PATH]),
  reason: null,
};

/** A course tree that already holds the author's own file at the collision. */
function courseHolding(bytes) {
  const courseDir = tempCourse();
  const destination = path.join(courseDir, EMBEDDED_PATH);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, bytes, 'utf8');
  return courseDir;
}

/** Whether the run went past the metadata read to fetch the bytes. */
function fetchedBytes(calls) {
  return calls.some((call) => call.url.includes(`/blob/${FILE_ID}`));
}

describe('an embedded download onto a file it does not own', () => {
  // The author's file at the slug has no row and no file item names it, so
  // nothing says it is Canvas file 777. It is never written over, whatever
  // git says about it: the Canvas file goes beside it, under its own id.
  const SUFFIXED = '01-intro/_files/diagram-777.png';

  for (const [label, gitDirty] of [
    ['untracked', DIRTY_BINARY],
    ['committed', CLEAN],
    ['outside git', NO_GIT],
    ['with no git answer at all', undefined],
  ]) {
    it(`keeps an author’s binary (${label}) and lands the Canvas file beside it`, async () => {
      silence();
      const courseDir = courseHolding(AUTHOR_BYTES);
      const state = stateWithModule();
      mockCanvas(downloadRoutes());

      const outcome = await run([writeAction('create-local-item')], {
        courseDir,
        state,
        ...(gitDirty ? { gitDirty } : {}),
      });

      assert.deepEqual(outcome.errors, []);
      assert.deepEqual(outcome.skipped, []);
      assert.equal(
        fs.readFileSync(path.join(courseDir, EMBEDDED_PATH), 'utf8'),
        AUTHOR_BYTES,
        'the author’s bytes must survive',
      );
      assert.equal(
        fs.readFileSync(path.join(courseDir, SUFFIXED), 'utf8'),
        BINARY,
      );
      assert.deepEqual(Object.keys(state.files), [SUFFIXED]);
      assert.equal(state.files[SUFFIXED].canvas_file_id, FILE_ID);
      const markdown = fs.readFileSync(
        path.join(courseDir, '01-intro/01-welcome.md'),
        'utf8',
      );
      assert.match(markdown, /_files\/diagram-777\.png/);
      // No temporary download is left behind.
      assert.deepEqual(
        fs
          .readdirSync(path.join(courseDir, '01-intro/_files'))
          .filter((name) => name.startsWith('.')),
        [],
      );
    });
  }

  it('reuses the path when the bytes on disk are already Canvas’s', async () => {
    silence();
    // A binary an earlier pull brought down for a page embedded from another
    // course has no row by design, and the same bytes are the same file.
    const courseDir = courseHolding(BINARY);
    const state = stateWithModule();
    mockCanvas(downloadRoutes());

    const outcome = await run([writeAction('create-local-item')], {
      courseDir,
      state,
      gitDirty: DIRTY_BINARY,
    });

    assert.deepEqual(outcome.skipped, []);
    assert.deepEqual(Object.keys(state.files), [EMBEDDED_PATH]);
    assert.equal(
      fs.existsSync(path.join(courseDir, '01-intro/_files/diagram-777.png')),
      false,
    );
  });

  it('downloads into a clean tree, so the guard has not turned the feature off', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    mockCanvas(downloadRoutes());

    const outcome = await run([writeAction('create-local-item')], {
      courseDir,
      state,
      gitDirty: CLEAN,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(outcome.skipped, []);
    assert.equal(
      fs.readFileSync(path.join(courseDir, EMBEDDED_PATH), 'utf8'),
      BINARY,
    );
    assert.equal(state.files[EMBEDDED_PATH].canvas_file_id, FILE_ID);
  });

  it('still downloads a file that is not there at all when git cannot answer', async () => {
    silence();
    // "I cannot tell" is a reason to protect what exists, and nothing more.
    // Refusing to create a file that is not there destroys nothing and would
    // disable embedded images entirely outside a checkout — which is also the
    // default `applyPlan` falls back to when no git answer is handed in.
    const courseDir = tempCourse();
    const state = stateWithModule();
    mockCanvas(downloadRoutes());

    const outcome = await run([writeAction('create-local-item')], {
      courseDir,
      state,
      gitDirty: NO_GIT,
    });

    assert.deepEqual(outcome.skipped, []);
    assert.equal(
      fs.readFileSync(path.join(courseDir, EMBEDDED_PATH), 'utf8'),
      BINARY,
    );
  });
});

describe('an embedded download onto uncommitted work it owns', () => {
  // A file item already names `_files/diagram.png` as Canvas file 777, so the
  // embed is the same file and the same path. Writing it is an overwrite, and
  // the git guard decides, as it does for any write into the tree.
  function courseOwning(bytes) {
    const courseDir = courseHolding(bytes);
    fs.writeFileSync(
      path.join(courseDir, '01-intro/02-diagram.md'),
      '---\ntitle: Diagram\ncanvas_type: file\nfile_ref: _files/diagram.png\n---\n',
      'utf8',
    );
    const state = stateWithModule();
    state.modules['01-intro'].items['01-intro/02-diagram.md'] = {
      canvas_type: 'file',
      canvas_id: FILE_ID,
      module_item_id: 92,
    };
    return { courseDir, state };
  }

  for (const [label, gitDirty] of [
    ['untracked or modified', DIRTY_BINARY],
    ['outside git', NO_GIT],
    ['with no git answer at all', undefined],
  ]) {
    it(`leaves it alone (${label}) and reports the download it did not make`, async () => {
      silence();
      const { courseDir, state } = courseOwning(AUTHOR_BYTES);
      const calls = mockCanvas(downloadRoutes());

      const outcome = await run([writeAction('update-local-item')], {
        courseDir,
        state,
        ...(gitDirty ? { gitDirty } : {}),
      });

      assert.deepEqual(outcome.errors, []);
      assert.equal(
        fs.readFileSync(path.join(courseDir, EMBEDDED_PATH), 'utf8'),
        AUTHOR_BYTES,
      );
      assert.equal(fetchedBytes(calls), false, 'no bytes may be pulled down');
      assert.equal(outcome.skipped.length, 1);
      assert.equal(outcome.skipped[0].reason, 'git-dirty');
      assert.equal(outcome.skipped[0].itemPath, EMBEDDED_PATH);
      assert.match(outcome.skipped[0].remedy, /Commit or stash/);
      // No row, and the page keeps the Canvas URL.
      assert.deepEqual(Object.keys(state.files), []);
      const markdown = fs.readFileSync(
        path.join(courseDir, '01-intro/01-welcome.md'),
        'utf8',
      );
      assert.match(markdown, /\/courses\/4242\/files\/777\/preview/);
    });
  }

  it('names git ignoring it as the reason, with what helps for that', async () => {
    silence();
    const { courseDir, state } = courseOwning(AUTHOR_BYTES);
    const calls = mockCanvas(downloadRoutes());

    const outcome = await run([writeAction('update-local-item')], {
      courseDir,
      state,
      gitDirty: { ...DIRTY_BINARY, ignored: new Set([EMBEDDED_PATH]) },
    });

    assert.equal(fetchedBytes(calls), false, 'no bytes may be pulled down');
    assert.equal(outcome.skipped[0].reason, 'git-ignored');
    assert.match(outcome.skipped[0].remedy, /\.gitignore/);
    assert.doesNotMatch(outcome.skipped[0].remedy, /stash/);
  });

  it('writes over a committed one, because git can put that one back', async () => {
    silence();
    const { courseDir, state } = courseOwning('LAST-YEARS-DIAGRAM');
    mockCanvas(downloadRoutes());

    const outcome = await run([writeAction('update-local-item')], {
      courseDir,
      state,
      gitDirty: CLEAN,
    });

    assert.deepEqual(outcome.skipped, []);
    assert.equal(
      fs.readFileSync(path.join(courseDir, EMBEDDED_PATH), 'utf8'),
      BINARY,
    );
    assert.deepEqual(Object.keys(state.files), [EMBEDDED_PATH]);
  });
});

// ---------------------------------------------------------------------------
// What the binary is called on disk
// ---------------------------------------------------------------------------

/**
 * One Canvas file, one local name, whichever route reaches it.
 *
 * A Canvas file can arrive here two ways: embedded in a page's HTML, which is
 * this module's `downloadReferencedFiles`, or as a `file` module item, which is
 * `writeLocalFileItem` in `lib/sync/apply.js`. The second slugs Canvas's
 * `display_name` and the first took it raw, so a file reachable both ways
 * landed twice under two names — `Week 1 Handout.PDF` beside
 * `week-1-handout.pdf`, each with its own row.
 *
 * The slug is the one to keep: every other path this tool writes is lowercase
 * and hyphenated, and `toFileSlug` returns a name that already follows that
 * convention unchanged, so nothing that was already right moves.
 */

const RAW_NAME = 'Week 1 Handout.PDF';
const SLUGGED = '01-intro/_files/week-1-handout.pdf';
const AWKWARD_ID = 778;

function awkwardRoutes() {
  const meta = {
    id: AWKWARD_ID,
    display_name: RAW_NAME,
    url: `https://files.example.com/blob/${AWKWARD_ID}`,
  };
  return [
    { method: 'GET', path: `/api/v1/files/${AWKWARD_ID}`, body: meta },
    { method: 'GET', path: `/api/v1/files/${AWKWARD_ID}`, body: meta },
    { method: 'GET', path: `/blob/${AWKWARD_ID}`, body: BINARY },
  ];
}

/** The same page, embedding the awkwardly named file instead. */
function awkwardPageContent() {
  return new Map([
    [
      '91',
      {
        item: { id: 91, type: 'Page', title: 'Welcome', indent: 0 },
        content: {
          page_id: 501,
          url: 'welcome',
          title: 'Welcome',
          body: `<p><img src="/courses/${COURSE_ID}/files/${AWKWARD_ID}/preview"></p>`,
          updated_at: '2026-08-20T11:00:00.000Z',
        },
      },
    ],
  ]);
}

describe('an embedded binary takes the same name as a file item would', () => {
  it('slugs the Canvas display_name rather than writing it raw', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    mockCanvas(awkwardRoutes());

    const outcome = await run([writeAction('create-local-item')], {
      courseDir,
      state,
      gitDirty: CLEAN,
      canvasContent: awkwardPageContent(),
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(fs.readdirSync(path.join(courseDir, '01-intro/_files')), [
      'week-1-handout.pdf',
    ]);
    assert.equal(state.files[SLUGGED].canvas_file_id, AWKWARD_ID);

    // The page points at the name that is really there.
    const markdown = fs.readFileSync(
      path.join(courseDir, '01-intro/01-welcome.md'),
      'utf8',
    );
    assert.match(markdown, /\.\/_files\/week-1-handout\.pdf/);
  });

  it('renames nothing in a course that already holds the raw name', async () => {
    // The migration question, and the answer is that there is none. A file the
    // state already tracks and that is on disk short-circuits before the
    // metadata read, so an existing course keeps the names and the rows it has;
    // only a file being downloaded for the first time takes the new one.
    silence();
    const courseDir = tempCourse();
    const raw = `01-intro/_files/${RAW_NAME}`;
    fs.mkdirSync(path.join(courseDir, '01-intro/_files'), { recursive: true });
    fs.writeFileSync(path.join(courseDir, raw), BINARY, 'utf8');

    const state = stateWithModule();
    state.files[raw] = {
      canvas_file_id: AWKWARD_ID,
      canvas_url: `/courses/${COURSE_ID}/files/${AWKWARD_ID}/preview`,
      sha256: 'recorded-by-an-earlier-run',
    };
    const calls = mockCanvas([]);

    const outcome = await run([writeAction('update-local-item')], {
      courseDir,
      state,
      gitDirty: CLEAN,
      canvasContent: awkwardPageContent(),
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(calls, [], 'a tracked file on disk costs no request');
    assert.deepEqual(fs.readdirSync(path.join(courseDir, '01-intro/_files')), [
      RAW_NAME,
    ]);
    assert.deepEqual(Object.keys(state.files), [raw]);
  });
});

// ---------------------------------------------------------------------------
// A file whose URL names another course
// ---------------------------------------------------------------------------

/**
 * Content copied over from another Canvas course keeps file URLs that point at
 * the source course. The binary is worth downloading — the author wants the
 * content — but the id in that URL is not this course's to record: a row would
 * file it under a this-course preview URL, and the next push would rewrite the
 * embed to that URL, a link students not enrolled in the source course cannot
 * open.
 *
 * So the contract under test is: bytes on disk, a `_files/` link in the
 * markdown, one warning naming the foreign course — and **no row**. The
 * missing row is the healing half: `uploadEmbeddedFiles` uploads any
 * referenced binary `state.files` has no row for, so the next push of the
 * embedding page uploads these bytes into this course and records the id they
 * really have here.
 */

const FOREIGN_COURSE_ID = 9999;
const FOREIGN_FILE_ID = 888;
const FOREIGN_PATH = '01-intro/_files/imported-chart.png';
const FOREIGN_URL = `/courses/${FOREIGN_COURSE_ID}/files/${FOREIGN_FILE_ID}/preview`;

/** The same three requests a download costs, aimed at the foreign file. */
function foreignRoutes() {
  const meta = {
    id: FOREIGN_FILE_ID,
    display_name: 'imported-chart.png',
    url: `https://files.example.com/blob/${FOREIGN_FILE_ID}`,
  };
  return [
    { method: 'GET', path: `/api/v1/files/${FOREIGN_FILE_ID}`, body: meta },
    { method: 'GET', path: `/api/v1/files/${FOREIGN_FILE_ID}`, body: meta },
    { method: 'GET', path: `/blob/${FOREIGN_FILE_ID}`, body: BINARY },
  ];
}

/** Every warning that names the foreign course, however it is worded. */
function foreignWarnings(silenced) {
  return silenced.warn.mock.calls.filter((call) =>
    call.arguments.join(' ').includes(`course ${FOREIGN_COURSE_ID}`),
  );
}

describe('a file embedded from another course', () => {
  it('downloads the binary but records no row, and says whose it is', async () => {
    const silenced = silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    mockCanvas([...downloadRoutes(), ...foreignRoutes()]);

    const content = pageContent();
    content.get('91').content.body =
      `<p><img src="/courses/${COURSE_ID}/files/${FILE_ID}/preview" alt="Diagram">` +
      `<img src="${FOREIGN_URL}" alt="Chart"></p>`;

    const outcome = await run([writeAction('create-local-item')], {
      courseDir,
      state,
      gitDirty: CLEAN,
      canvasContent: content,
    });

    assert.deepEqual(outcome.errors, []);

    // Both binaries land; only the course's own file gets a row. The foreign
    // id under this course's preview URL is the exact lie under test.
    assert.equal(
      fs.readFileSync(path.join(courseDir, FOREIGN_PATH), 'utf8'),
      BINARY,
    );
    assert.deepEqual(Object.keys(state.files), [EMBEDDED_PATH]);

    // The page still points at the local copy of both, so Docusaurus serves
    // them and the next push finds the unrecorded reference to upload.
    const markdown = fs.readFileSync(
      path.join(courseDir, '01-intro/01-welcome.md'),
      'utf8',
    );
    assert.match(markdown, /\.\/_files\/diagram\.png/);
    assert.match(markdown, /\.\/_files\/imported-chart\.png/);
    assert.doesNotMatch(markdown, /\/courses\/9999\//);

    assert.equal(foreignWarnings(silenced).length, 1);
  });

  it('downloads and warns once when two pages embed the same foreign file', async () => {
    const silenced = silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    const calls = mockCanvas(foreignRoutes());

    const body = `<p><img src="${FOREIGN_URL}" alt="Chart"></p>`;
    const updated_at = '2026-08-20T11:00:00.000Z';
    const content = new Map([
      [
        '91',
        {
          item: { id: 91, type: 'Page', title: 'Welcome', indent: 0 },
          content: {
            page_id: 501,
            url: 'welcome',
            title: 'Welcome',
            body,
            updated_at,
          },
        },
      ],
      [
        '92',
        {
          item: { id: 92, type: 'Page', title: 'Second', indent: 0 },
          content: {
            page_id: 502,
            url: 'second',
            title: 'Second',
            body,
            updated_at,
          },
        },
      ],
    ]);
    const second = {
      ...writeAction('create-local-item'),
      itemPath: '01-intro/02-second.md',
      moduleItemId: 92,
      canvasId: 502,
      pageUrl: 'second',
      title: 'Second',
      position: 2,
    };

    // After the first page's download the binary is untracked, which is what
    // git really reports mid-run. Only the run's own memory of the foreign
    // file stops the second page from walking into the guard — there is no
    // row for the rebuilt maps to remember it by.
    const outcome = await run([writeAction('create-local-item'), second], {
      courseDir,
      state,
      gitDirty: {
        available: true,
        paths: new Set(['01-intro', '01-intro/_files', FOREIGN_PATH]),
        reason: null,
      },
      canvasContent: content,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(outcome.skipped, [], 'the guard must not fire');
    assert.equal(
      calls.filter((call) => call.url.includes(`/blob/${FOREIGN_FILE_ID}`))
        .length,
      1,
      'one download per local path',
    );
    assert.equal(foreignWarnings(silenced).length, 1, 'one warning per file');

    // Both pages point at the one local copy, and still no row.
    for (const page of ['01-intro/01-welcome.md', '01-intro/02-second.md']) {
      const markdown = fs.readFileSync(path.join(courseDir, page), 'utf8');
      assert.match(markdown, /\.\/_files\/imported-chart\.png/);
    }
    assert.deepEqual(Object.keys(state.files), []);
  });

  it('leaves the user-files form alone: no course id, no download, no row', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    const calls = mockCanvas([]);

    const content = pageContent();
    content.get('91').content.body =
      '<p><a href="/files/555/download">handout</a></p>';

    const outcome = await run([writeAction('create-local-item')], {
      courseDir,
      state,
      gitDirty: CLEAN,
      canvasContent: content,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(calls, [], 'a URL naming no course costs no request');
    assert.deepEqual(Object.keys(state.files), []);

    const markdown = fs.readFileSync(
      path.join(courseDir, '01-intro/01-welcome.md'),
      'utf8',
    );
    assert.match(markdown, /\/files\/555\/download/);
  });
});

// ---------------------------------------------------------------------------
// Deleting an embedded binary nothing points at any more
// ---------------------------------------------------------------------------

/**
 * What `delete-canvas-file` does, and — mostly — what it refuses to do.
 *
 * The planner has already proved the hard part: it read every markdown item in
 * `course/` and none of them names this row's path
 * (`planEmbeddedFileOrphans` in `lib/sync/plan.js`). What is left here is a
 * delete nobody typed the file's name into, so the executor asks Canvas one
 * question first — is this still the file the row describes — and it holds to
 * one rule throughout: **the row is never dropped while the file it names is
 * still there.** The row is the only record that the file exists, so a row
 * dropped without its file strands that file for good.
 *
 * The route table is the assertion, as in `apply-file-items.test.js`: a call
 * the code should not make finds no route and fails the action rather than
 * passing quietly.
 */

const ORPHAN_REF = '01-intro/_files/logo.png';
const ORPHAN_ID = 500;

/** A state whose only embedded row is the orphan, plus whatever else is given. */
function stateWithOrphan(extra = {}) {
  const state = stateWithModule();
  state.files[ORPHAN_REF] = {
    canvas_file_id: ORPHAN_ID,
    canvas_url: `/courses/${COURSE_ID}/files/${ORPHAN_ID}/preview`,
    sha256: 'abc123',
  };
  return { ...state, ...extra };
}

function sweepAction(ref = ORPHAN_REF) {
  return {
    type: 'delete-canvas-file',
    itemPath: ref,
    canvasFileId: ORPHAN_ID,
    title: path.posix.basename(ref),
  };
}

/** Every DELETE aimed at a Canvas file, which is the number under test. */
function fileDeletes(calls) {
  return calls.filter(
    (call) =>
      call.method === 'DELETE' && /\/api\/v1\/files\/\d+/.test(call.url),
  );
}

describe('an embedded binary nothing points at any more', () => {
  it('deletes the Canvas file and drops the row with it', async () => {
    silence();
    const state = stateWithOrphan();
    const calls = mockCanvas([
      {
        method: 'GET',
        path: `/api/v1/files/${ORPHAN_ID}`,
        body: { id: ORPHAN_ID, display_name: 'logo.png' },
      },
      { method: 'DELETE', path: `/api/v1/files/${ORPHAN_ID}`, body: {} },
    ]);

    const outcome = await run([sweepAction()], {
      courseDir: tempCourse(),
      state,
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(fileDeletes(calls).length, 1);
    assert.deepEqual(Object.keys(state.files), []);
  });

  it('leaves a file Canvas calls something else alone, and keeps its row', async () => {
    silence();
    // The caution `46906ee` insisted on, pointed the other way. There it proved
    // a file had been orphaned; here it proves nobody has taken it over. An
    // upload goes up under the local basename, so a Canvas file wearing a
    // different name is one somebody renamed by hand — and the row stays too,
    // so the next run asks again instead of forgetting the question exists.
    const state = stateWithOrphan();
    const calls = mockCanvas([
      {
        method: 'GET',
        path: `/api/v1/files/${ORPHAN_ID}`,
        body: { id: ORPHAN_ID, display_name: 'course-logo-final.png' },
      },
    ]);

    const outcome = await run([sweepAction()], {
      courseDir: tempCourse(),
      state,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(fileDeletes(calls), [], 'a renamed file must survive');
    assert.deepEqual(Object.keys(state.files), [ORPHAN_REF]);
  });

  it('keeps the file but drops the row when something else names it', async () => {
    silence();
    // A second row, an alert icon or a `file` item can carry the same id, and
    // the file is reachable through that one. Only this row's dead bookkeeping
    // goes: nothing is stranded, because the holder is still pointing at it.
    const state = stateWithOrphan();
    state.icons.note = {
      canvas_file_id: ORPHAN_ID,
      preview_url: 'https://canvas.example.com/icons/note',
      theme: 'whatever',
    };
    const calls = mockCanvas([
      {
        method: 'GET',
        path: `/api/v1/files/${ORPHAN_ID}`,
        body: { id: ORPHAN_ID, display_name: 'logo.png' },
      },
    ]);

    const outcome = await run([sweepAction()], {
      courseDir: tempCourse(),
      state,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(fileDeletes(calls), []);
    assert.deepEqual(Object.keys(state.files), []);
  });

  it('drops the row when Canvas no longer holds the file', async () => {
    silence();
    const state = stateWithOrphan();
    const calls = mockCanvas([
      {
        method: 'GET',
        path: `/api/v1/files/${ORPHAN_ID}`,
        body: { message: 'not found' },
        status: 404,
      },
    ]);

    const outcome = await run([sweepAction()], {
      courseDir: tempCourse(),
      state,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(fileDeletes(calls), []);
    assert.deepEqual(
      Object.keys(state.files),
      [],
      'a row for a file that is gone would be reported for ever',
    );
  });

  it('keeps the row when the delete fails, so the file is not stranded', async () => {
    silence();
    const state = stateWithOrphan();
    mockCanvas([
      {
        method: 'GET',
        path: `/api/v1/files/${ORPHAN_ID}`,
        body: { id: ORPHAN_ID, display_name: 'logo.png' },
      },
      {
        method: 'DELETE',
        path: `/api/v1/files/${ORPHAN_ID}`,
        body: { message: 'forbidden' },
        status: 403,
      },
    ]);

    const outcome = await run([sweepAction()], {
      courseDir: tempCourse(),
      state,
    });

    assert.equal(outcome.errors.length, 1, 'the failure must reach the report');
    assert.equal(outcome.errors[0].action.type, 'delete-canvas-file');
    assert.deepEqual(
      Object.keys(state.files),
      [ORPHAN_REF],
      'the row is the only thing that knows the file is still there',
    );
  });

  it('does nothing at all on a second run', async () => {
    silence();
    const state = stateWithOrphan();
    mockCanvas([
      {
        method: 'GET',
        path: `/api/v1/files/${ORPHAN_ID}`,
        body: { id: ORPHAN_ID, display_name: 'logo.png' },
      },
      { method: 'DELETE', path: `/api/v1/files/${ORPHAN_ID}`, body: {} },
    ]);
    await run([sweepAction()], { courseDir: tempCourse(), state });

    // The row is gone, so a replayed action costs no request whatsoever — not
    // even the metadata read that would otherwise precede the refusal.
    mock.restoreAll();
    silence();
    const calls = mockCanvas([]);
    const outcome = await run([sweepAction()], {
      courseDir: tempCourse(),
      state,
    });

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(calls, [], 'a swept row must cost nothing to re-sweep');
  });
});

// ---------------------------------------------------------------------------
// Which Canvas folder an embedded binary goes up into
// ---------------------------------------------------------------------------

/**
 * A binary under a module uploads into that module's folder, as always. A
 * shared one — under the root `course/_files/` — has no module, and taking the
 * referencing page's would take a different one depending on which page pushed
 * first: a later edit re-uploaded from another module's page then lands in
 * another folder, where `on_duplicate=overwrite` cannot see the previous
 * upload, so Canvas mints a new id and the old file is stranded for good. The
 * folder must come from the ref's own path — `shared/`, mirroring the tree
 * under `course/_files/` — so every push resolves it alike.
 */

describe('the Canvas folder an embedded binary uploads into', () => {
  it('is the file’s own under course/, and under shared/ for a shared one', async () => {
    silence();
    const courseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-files-'));
    seedPrettierConfig(courseDir);
    const tree = {
      '01-intro/_category_.json': '{ "label": "Intro", "position": 1 }\n',
      '01-intro/01-welcome.md':
        '---\ntitle: Welcome\n---\n\n' +
        '![Local](./_files/local.png)\n\n' +
        '![Shared](../_files/logo.png)\n\n' +
        '![Nested](../_files/aias/n1.png)\n',
      '01-intro/_files/local.png': 'module-local bytes',
      '_files/logo.png': 'shared bytes',
      '_files/aias/n1.png': 'nested shared bytes',
    };
    for (const [relative, contents] of Object.entries(tree)) {
      const full = path.join(courseDir, relative);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, contents, 'utf8');
    }

    // Icons already uploaded under the current theme, so the push at hand is
    // the only upload traffic in the route table.
    const fingerprint = themeFingerprint(loadTheme());
    const state = stateWithModule();
    for (const type of Object.keys(ICON_FILES)) {
      state.icons[type] = {
        canvas_file_id: 900,
        preview_url: `https://canvas.example.com/recorded/${type}`,
        theme: fingerprint,
      };
    }
    state.modules = {};

    mockCanvas([{ method: 'GET', path: '/modules', body: [] }]);
    const canvas = await gatherCanvas({ courseId: COURSE_ID, base: state });
    const planned = plan({
      base: state,
      local: gatherLocal({ courseDir, gitDirty: CLEAN }),
      canvas,
    });
    assert.deepEqual(
      planned.actions.map((action) => action.type),
      ['create-canvas-module', 'create-canvas-item'],
    );

    mock.restoreAll();
    silence();
    const uploads = [];
    for (const [index, name] of ['local', 'logo', 'n1'].entries()) {
      uploads.push({
        method: 'POST',
        path: `/api/v1/courses/${COURSE_ID}/files`,
        body: {
          upload_url: `https://canvas.example.com/upload/${name}`,
          upload_params: {},
        },
      });
      uploads.push({
        method: 'POST',
        path: `/upload/${name}`,
        body: { id: 700 + index, display_name: `${name}.png` },
      });
    }
    const item = {
      id: 91,
      type: 'Page',
      title: 'Welcome',
      page_url: 'welcome',
      content_id: 501,
      position: 1,
      indent: 0,
    };
    const calls = mockCanvas([
      // The existence check `ensureIcons` makes on each recorded icon, all
      // answered 200, so the recorded icons stand.
      ...Object.keys(ICON_FILES).map(() => ({
        method: 'GET',
        path: '/api/v1/files/900',
        body: { id: 900 },
      })),
      { method: 'POST', path: '/modules/10/items', body: item },
      {
        method: 'POST',
        path: '/modules',
        body: { id: 10, name: 'Intro', position: 1 },
      },
      // The files the course holds, asked for before the first of the uploads.
      { method: 'GET', path: `/api/v1/courses/${COURSE_ID}/files`, body: [] },
      ...uploads,
      {
        method: 'POST',
        path: '/pages',
        body: {
          page_id: 501,
          url: 'welcome',
          title: 'Welcome',
          body: '<p>rendered</p>',
          updated_at: '2026-08-20T11:00:00.000Z',
        },
      },
    ]);

    const outcome = await run(planned.actions, {
      courseDir,
      state,
      gitDirty: CLEAN,
      canvasContent: canvas.content,
    });
    assert.deepEqual(outcome.errors, []);

    // The grant names the destination folder; one per binary, in page order.
    const grants = calls.filter(
      (call) =>
        call.method === 'POST' &&
        call.url.includes(`/courses/${COURSE_ID}/files`) &&
        call.body &&
        call.body.parent_folder_path,
    );
    assert.deepEqual(
      grants.map((call) => call.body.parent_folder_path),
      ['01-intro/_files', '/shared', '/shared/aias'],
    );

    // And the rows are keyed by the paths the pages resolve, module-less for
    // the shared pair.
    assert.deepEqual(Object.keys(state.files).sort(), [
      '01-intro/_files/local.png',
      '_files/aias/n1.png',
      '_files/logo.png',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Two Canvas files that slug to one name
// ---------------------------------------------------------------------------

/**
 * `Study Guide.pdf` and `study-guide.pdf` are two Canvas files and one slug.
 * The second used to land on the first: both ids mapped to the same path for
 * the run, the second download replaced the bytes, and only its row survived.
 * A path now belongs to one Canvas file, and the other goes to
 * `<stem>-<id><ext>`; the same Canvas file reached two ways keeps one path.
 */
describe('two Canvas files whose names slug alike', () => {
  const GUIDE = '01-intro/_files/study-guide.pdf';

  function fileRoutes(id, displayName, bytes) {
    const meta = {
      id,
      display_name: displayName,
      url: `https://files.example.com/blob/${id}`,
    };
    return [
      { method: 'GET', path: `/api/v1/files/${id}`, body: meta },
      { method: 'GET', path: `/api/v1/files/${id}`, body: meta },
      { method: 'GET', path: `/blob/${id}`, body: bytes },
    ];
  }

  function embeddingPage(moduleItemId, ids, { as = 'link' } = {}) {
    const reference = (id) =>
      as === 'image'
        ? `<img src="/courses/${COURSE_ID}/files/${id}/preview" alt="f">`
        : `<a href="/courses/${COURSE_ID}/files/${id}/preview">f</a>`;
    return {
      item: { id: moduleItemId, type: 'Page', title: 'Welcome', indent: 0 },
      content: {
        page_id: 500 + moduleItemId,
        url: `page-${moduleItemId}`,
        title: `Page ${moduleItemId}`,
        body: ids.map((id) => `<p>${reference(id)}</p>`).join(''),
        updated_at: '2026-08-20T11:00:00.000Z',
      },
    };
  }

  function pageAction(moduleItemId, file) {
    return {
      ...writeAction('create-local-item'),
      itemPath: `01-intro/${file}`,
      moduleItemId,
      canvasId: 500 + moduleItemId,
      pageUrl: `page-${moduleItemId}`,
      title: `Page ${moduleItemId}`,
    };
  }

  it('keeps both, with a row each, when one page embeds the two', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    mockCanvas([
      ...fileRoutes(801, 'Study Guide.pdf', 'GUIDE-801'),
      ...fileRoutes(802, 'study-guide.pdf', 'GUIDE-802'),
    ]);

    const outcome = await run([pageAction(91, '01-welcome.md')], {
      courseDir,
      state,
      gitDirty: CLEAN,
      canvasContent: new Map([['91', embeddingPage(91, [801, 802])]]),
    });

    assert.deepEqual(outcome.errors, []);
    const second = '01-intro/_files/study-guide-802.pdf';
    assert.equal(
      fs.readFileSync(path.join(courseDir, GUIDE), 'utf8'),
      'GUIDE-801',
    );
    assert.equal(
      fs.readFileSync(path.join(courseDir, second), 'utf8'),
      'GUIDE-802',
    );
    assert.equal(state.files[GUIDE].canvas_file_id, 801);
    assert.equal(state.files[second].canvas_file_id, 802);
    const markdown = fs.readFileSync(
      path.join(courseDir, '01-intro/01-welcome.md'),
      'utf8',
    );
    assert.match(markdown, /_files\/study-guide\.pdf/);
    assert.match(markdown, /_files\/study-guide-802\.pdf/);
  });

  it('keeps both across two pulls, the first path staying the first file’s', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    mockCanvas(fileRoutes(801, 'Study Guide.pdf', 'GUIDE-801'));
    await run([pageAction(91, '01-welcome.md')], {
      courseDir,
      state,
      gitDirty: CLEAN,
      canvasContent: new Map([['91', embeddingPage(91, [801])]]),
    });

    mock.restoreAll();
    silence();
    mockCanvas(fileRoutes(802, 'study-guide.pdf', 'GUIDE-802'));
    const outcome = await run([pageAction(92, '02-other.md')], {
      courseDir,
      state,
      gitDirty: CLEAN,
      canvasContent: new Map([['92', embeddingPage(92, [802])]]),
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(
      fs.readFileSync(path.join(courseDir, GUIDE), 'utf8'),
      'GUIDE-801',
    );
    assert.equal(state.files[GUIDE].canvas_file_id, 801);
    assert.equal(
      state.files['01-intro/_files/study-guide-802.pdf'].canvas_file_id,
      802,
    );
  });

  it('gives one Canvas file one path as an embed and as a file item', async () => {
    for (const order of ['item first', 'page first']) {
      mock.restoreAll();
      silence();
      const courseDir = tempCourse();
      const state = stateWithModule();
      const meta = {
        id: 801,
        display_name: 'Study Guide.pdf',
        url: 'https://files.example.com/blob/801',
      };
      mockCanvas([
        // The file item's download, then the embed's metadata read and
        // download: the same bytes, so nothing is rewritten.
        { method: 'GET', path: '/api/v1/files/801', body: meta },
        { method: 'GET', path: '/blob/801', body: 'GUIDE-801' },
        { method: 'GET', path: '/api/v1/files/801', body: meta },
        { method: 'GET', path: '/api/v1/files/801', body: meta },
        { method: 'GET', path: '/blob/801', body: 'GUIDE-801' },
      ]);
      const fileItem = {
        type: 'create-local-item',
        folder: '01-intro',
        itemPath: '01-intro/02-guide.md',
        canvasModuleId: 10,
        moduleItemId: 95,
        canvasType: 'file',
        canvasId: 801,
        title: 'Study Guide',
        indent: 0,
        position: 2,
        canvasHash: 'file-hash',
      };
      const actions =
        order === 'item first'
          ? [fileItem, pageAction(91, '01-welcome.md')]
          : [pageAction(91, '01-welcome.md'), fileItem];

      const outcome = await run(actions, {
        courseDir,
        state,
        gitDirty: CLEAN,
        // An image: a link to a file item is a link to the item, and pulls
        // back as one to the wrapper without a download of its own.
        canvasContent: new Map([
          ['91', embeddingPage(91, [801], { as: 'image' })],
          [
            '95',
            {
              item: { id: 95, type: 'File', title: 'Study Guide', indent: 0 },
              content: { id: 801, display_name: 'Study Guide.pdf' },
            },
          ],
        ]),
      });

      assert.deepEqual(outcome.errors, [], order);
      assert.deepEqual(
        fs.readdirSync(path.join(courseDir, '01-intro/_files')),
        ['study-guide.pdf'],
        order,
      );
      assert.match(
        fs.readFileSync(path.join(courseDir, '01-intro/02-guide.md'), 'utf8'),
        /file_ref: _files\/study-guide\.pdf/,
      );
      assert.equal(state.files[GUIDE].canvas_file_id, 801);
    }
  });

  it('leaves no partial file behind when a download fails', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    const meta = {
      id: 801,
      display_name: 'Study Guide.pdf',
      url: 'https://files.example.com/blob/801',
    };
    mockCanvas([
      { method: 'GET', path: '/api/v1/files/801', body: meta },
      { method: 'GET', path: '/api/v1/files/801', body: meta },
      { method: 'GET', path: '/blob/801', body: 'gone', status: 500 },
    ]);

    await run([pageAction(91, '01-welcome.md')], {
      courseDir,
      state,
      gitDirty: CLEAN,
      canvasContent: new Map([['91', embeddingPage(91, [801])]]),
    });

    assert.deepEqual(
      fs.readdirSync(path.join(courseDir, '01-intro/_files')),
      [],
    );
    assert.deepEqual(state.files, {});
  });
});

// ---------------------------------------------------------------------------
// An embedded download that fails
// ---------------------------------------------------------------------------

/**
 * A failed download used to be one log line: the run exited 0, the page's row
 * recorded it as in step with Canvas, and nothing asked for the file again.
 */
describe('an embedded download that fails', () => {
  const PAGE = '01-intro/01-welcome.md';

  function failingRoutes(status) {
    return [
      {
        method: 'GET',
        path: `/api/v1/files/${FILE_ID}`,
        status,
        body: { message: 'user not authorized to perform that action' },
      },
    ];
  }

  it('is reported as skipped, against the page that embeds it', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    mockCanvas(failingRoutes(403));

    const outcome = await run([writeAction('create-local-item')], {
      courseDir,
      state,
      gitDirty: CLEAN,
    });

    assert.deepEqual(outcome.errors, []);
    assert.equal(outcome.skipped.length, 1);
    const [skip] = outcome.skipped;
    assert.equal(skip.reason, 'download-failed');
    assert.equal(skip.itemPath, PAGE);
    assert.match(skip.remedy, new RegExp(`Canvas file ${FILE_ID}`));
    assert.match(skip.remedy, /status 403/);
    // The page is written all the same, with the Canvas link standing in.
    assert.match(
      fs.readFileSync(path.join(courseDir, PAGE), 'utf8'),
      new RegExp(`/courses/${COURSE_ID}/files/${FILE_ID}`),
    );
    assert.equal(fs.existsSync(path.join(courseDir, EMBEDDED_PATH)), false);
    assert.deepEqual(state.files, {});
  });

  it('leaves the page reading as changed on Canvas, so the next run retries', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    mockCanvas(failingRoutes(403));

    await run([writeAction('create-local-item')], {
      courseDir,
      state,
      gitDirty: CLEAN,
    });

    const row = state.modules['01-intro'].items[PAGE];
    assert.ok(row, 'the row still records which Canvas object the file is');
    assert.equal(row.module_item_id, 91);
    assert.notEqual(row.canvas_hash, 'page-hash');
    assert.equal(row.canvas_hash, 'incomplete:page-hash');

    // The next plan, against the same Canvas page and the file as written.
    const local = gatherLocal({ courseDir, gitDirty: CLEAN });
    const item = local.modules[0].items[0];
    assert.equal(item.localHash, row.local_hash, 'nothing moved locally');
    const next = plan({
      base: state,
      local,
      canvas: {
        modules: [
          {
            canvasModuleId: 10,
            name: 'Intro',
            position: 1,
            items: [
              {
                moduleItemId: 91,
                canvasType: 'page',
                rawType: 'Page',
                canvasId: 501,
                pageUrl: 'welcome',
                title: 'Welcome',
                indent: 0,
                position: 1,
                canvasHash: 'page-hash',
                canvasUpdatedAt: '2026-08-20T11:00:00.000Z',
                suggestedPath: PAGE,
                recognised: true,
              },
            ],
          },
        ],
      },
      policy: { write: { canvas: false, local: true }, conflict: 'canvas' },
    });
    assert.deepEqual(
      next.actions
        .filter((action) => action.itemPath === PAGE)
        .map((action) => action.type),
      ['update-local-item'],
    );
  });

  it('records the page as in step once the download goes through', async () => {
    silence();
    const courseDir = tempCourse();
    const state = stateWithModule();
    mockCanvas(downloadRoutes());

    const outcome = await run([writeAction('create-local-item')], {
      courseDir,
      state,
      gitDirty: CLEAN,
    });

    assert.deepEqual(outcome.skipped, []);
    assert.equal(
      state.modules['01-intro'].items[PAGE].canvas_hash,
      'page-hash',
    );
  });
});
