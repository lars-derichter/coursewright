const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { mockCanvas, silence } = require('../../helpers/canvas-mock');
const log = require('../../../cli/logger');

process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';
process.env.CANVAS_COURSE_ID = '4242';

const sync = require('../../../cli/canvas/sync');
const { buildReport } = require('../../../cli/canvas/report');
const { tempDir: tempFolder } = require('../../helpers/temp-dir');

const COURSE_ID = '4242';
const CLEAN = { available: true, paths: new Set(), reason: null };

// The command reports its verdict through `process.exitCode` rather than
// `process.exit`, so a test can read it — and has to put it back afterwards,
// or the first run that legitimately fails would fail the whole suite.
beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function tempDir(tree = {}) {
  const dir = tempFolder('sync-cli-test-');
  for (const [relative, contents] of Object.entries(tree)) {
    const full = path.join(dir, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents, 'utf8');
  }
  return dir;
}

/** A sync state on disk, so the command's own load/save path is exercised. */
function stateFile(state) {
  const file = path.join(tempFolder('sync-state-'), '.canvas-sync.json');
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        schema_version: 4,
        canvas_base_url: 'https://canvas.example.com',
        course_id: Number(COURSE_ID),
        modules: {},
        // Already uploaded, which is what a course looks like after its first
        // sync. `test/sync/apply-plan.test.js` is where the upload itself is
        // tested; here they only have to be out of the way.
        icons: recordedIcons(),
        files: {},
        ...state,
      },
      null,
      2,
    ),
    'utf8',
  );
  return file;
}

/** Alert icons recorded under the theme this repo is configured with. */
function recordedIcons() {
  const { ICON_FILES } = require('../../../lib/convert/alert-icons');
  const { loadTheme, themeFingerprint } = require('../../../lib/config/theme');
  const fingerprint = themeFingerprint(loadTheme());
  const icons = {};
  for (const type of Object.keys(ICON_FILES)) {
    icons[type] = {
      canvas_file_id: 900,
      preview_url: `https://canvas.example.com/recorded/${type}`,
      theme: fingerprint,
    };
  }
  return icons;
}

/**
 * The existence check `ensureIcons` makes on each recorded icon before it
 * trusts the row: one `GET /files/:id` per icon, all answered 200, so the
 * recorded icons stand and no upload follows.
 */
function iconCheckRoutes() {
  return Object.keys(
    require('../../../lib/convert/alert-icons').ICON_FILES,
  ).map(() => ({
    method: 'GET',
    path: '/api/v1/files/900',
    body: { id: 900 },
  }));
}

const PAGE = {
  page_id: 501,
  url: 'welcome',
  title: 'Welcome',
  body: '<p>Hello there.</p>',
  updated_at: '2026-08-20T11:00:00.000Z',
};
const ITEM = {
  id: 91,
  type: 'Page',
  title: 'Welcome',
  page_url: 'welcome',
  content_id: 501,
  position: 1,
  indent: 0,
};

/** The four GETs a page-only course answers, in the order routes must be tried. */
function readRoutes({ items = [ITEM], page = PAGE } = {}) {
  return [
    { method: 'GET', path: '/modules/10/items', body: items },
    {
      method: 'GET',
      path: '/modules',
      body: [{ id: 10, name: 'Intro', position: 1 }],
    },
    { method: 'GET', path: `/pages/${page.url}`, body: page },
    {
      method: 'GET',
      path: '/pages',
      body: [
        {
          page_id: page.page_id,
          url: page.url,
          title: page.title,
          updated_at: page.updated_at,
        },
      ],
    },
  ];
}

/**
 * A synced course: the tree, the state and the Canvas side all agreeing, which
 * is the state every "does this write anything" test starts from.
 */
function syncedFixture({ localBody = 'Hello there.\n' } = {}) {
  const courseDir = tempDir({
    '01-intro/_category_.json': '{ "label": "Intro", "position": 1 }\n',
    '01-intro/01-welcome.md': `---\ntitle: Welcome\n---\n\n${localBody}`,
  });
  const {
    hashLocalFile,
    canvasFingerprint,
    canvasMarkdownFingerprint,
  } = require('../../../lib/sync/fingerprint');
  const file = stateFile({
    modules: {
      '01-intro': {
        canvas_module_id: 10,
        name: 'Intro',
        position: 1,
        item_order: ['01-intro/01-welcome.md'],
        items: {
          '01-intro/01-welcome.md': {
            canvas_type: 'page',
            canvas_id: 501,
            page_url: 'welcome',
            module_item_id: 91,
            title: 'Welcome',
            local_hash: hashLocalFile(
              path.join(courseDir, '01-intro/01-welcome.md'),
            ),
            canvas_hash: canvasFingerprint(
              { item: ITEM, content: PAGE },
              'page',
            ),
            canvas_markdown_hash: canvasMarkdownFingerprint(
              { item: ITEM, content: PAGE },
              'page',
            ),
            canvas_updated_at: PAGE.updated_at,
            synced_at: '2026-08-20T09:00:00.000Z',
          },
        },
      },
    },
  });
  return { courseDir, file };
}

function readState(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writes(calls) {
  return calls.filter((call) => call.method !== 'GET');
}

function printed(out) {
  return out.log.mock.calls.map((call) => call.arguments.join(' ')).join('\n');
}

/**
 * Run a function with stdin replaced by a readable stream of `input`, so a
 * readline prompt resolves without a terminal.
 */
async function withStdin(input, fn) {
  const { Readable } = require('stream');
  const original = Object.getOwnPropertyDescriptor(process, 'stdin');
  const fake = Readable.from([input]);
  fake.isTTY = false;
  Object.defineProperty(process, 'stdin', { value: fake, configurable: true });
  try {
    return await fn();
  } finally {
    Object.defineProperty(process, 'stdin', original);
  }
}

/**
 * The questions as a user reads them. `console.log` is mocked out by `silence`,
 * so what is left on stdout is what readline itself wrote — which is the only
 * place the text of a prompt exists.
 */
function asked(wrote) {
  return wrote.mock.calls.map((call) => String(call.arguments[0])).join('');
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

describe('npx coursewright sync', () => {
  it('writes nothing when both sides already agree', async () => {
    const out = silence();
    const { courseDir, file } = syncedFixture();
    const calls = mockCanvas(readRoutes());
    const before = fs.readFileSync(file, 'utf8');

    await sync({
      courseDir,
      syncFile: file,
      gitDirty: CLEAN,
      interactive: false,
    });

    assert.deepEqual(writes(calls), [], 'a no-op sync must issue no write');
    assert.equal(
      fs.readFileSync(file, 'utf8'),
      before,
      'and leaves .canvas-sync.json as it was, with nothing to commit',
    );
    // The one run the in-sync sentence is true of, and it still says it.
    assert.match(
      out.log.mock.calls.map((call) => call.arguments.join(' ')).join('\n'),
      /Everything is already in sync\./,
    );
    assert.equal(process.exitCode, 0);
  });

  it('does not report a run in sync when its only action failed', async () => {
    const out = silence();
    // Three commands print a sentence for a bare report, and all three used to
    // print the in-sync one whatever the errors said. This is the third.
    const { courseDir, file } = syncedFixture();
    fs.writeFileSync(
      path.join(courseDir, '01-intro/01-welcome.md'),
      '---\ntitle: Welcome\n---\n\nEdited here.\n',
      'utf8',
    );
    // No PUT route, so the single write this run plans answers 400 and throws.
    mockCanvas([...iconCheckRoutes(), ...readRoutes()]);

    await sync({
      courseDir,
      syncFile: file,
      gitDirty: CLEAN,
      interactive: false,
    });

    const printed = out.log.mock.calls
      .map((call) => call.arguments.join(' '))
      .join('\n');
    assert.doesNotMatch(printed, /already in sync/);
    assert.match(printed, /Nothing was applied\. See the errors below\./);
    assert.match(
      out.error.mock.calls.map((call) => call.arguments.join(' ')).join('\n'),
      /01-intro\/01-welcome\.md/,
    );
    assert.equal(process.exitCode, 1);
  });

  it('pushes a local edit and pulls nothing', async () => {
    silence();
    const { courseDir, file } = syncedFixture();
    fs.writeFileSync(
      path.join(courseDir, '01-intro/01-welcome.md'),
      '---\ntitle: Welcome\n---\n\nEdited here.\n',
      'utf8',
    );
    const calls = mockCanvas([
      ...iconCheckRoutes(),
      ...readRoutes(),
      {
        method: 'PUT',
        path: '/pages/501',
        body: { ...PAGE, body: '<p>Edited here.</p>' },
      },
    ]);

    await sync({
      courseDir,
      syncFile: file,
      gitDirty: CLEAN,
      interactive: false,
    });

    assert.deepEqual(
      writes(calls).map(
        (call) => `${call.method} ${call.url.split('/api/v1')[1]}`,
      ),
      [`PUT /courses/${COURSE_ID}/pages/501`],
    );
  });

  describe('when both sides changed', () => {
    /** A course where the local file and the Canvas page have both moved on. */
    function conflicted() {
      const fixture = syncedFixture();
      fs.writeFileSync(
        path.join(fixture.courseDir, '01-intro/01-welcome.md'),
        '---\ntitle: Welcome\n---\n\nEdited here.\n',
        'utf8',
      );
      const movedPage = {
        ...PAGE,
        body: '<p>Edited in Canvas.</p>',
        updated_at: '2026-08-20T13:00:00.000Z',
      };
      return { ...fixture, movedPage };
    }

    it('--conflict local pushes over the Canvas copy', async () => {
      silence();
      const { courseDir, file, movedPage } = conflicted();
      const calls = mockCanvas([
        ...iconCheckRoutes(),
        ...readRoutes({ page: movedPage }),
        { method: 'PUT', path: '/pages/501', body: movedPage },
      ]);

      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
        conflict: 'local',
      });

      assert.equal(writes(calls).length, 1);
      assert.equal(writes(calls)[0].method, 'PUT');
      assert.match(
        fs.readFileSync(path.join(courseDir, '01-intro/01-welcome.md'), 'utf8'),
        /Edited here/,
        'the local file must not have been overwritten',
      );
    });

    it('--conflict canvas writes the Canvas copy over the file', async () => {
      silence();
      const { courseDir, file, movedPage } = conflicted();
      const calls = mockCanvas(readRoutes({ page: movedPage }));

      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
        conflict: 'canvas',
      });

      assert.deepEqual(writes(calls), []);
      assert.match(
        fs.readFileSync(path.join(courseDir, '01-intro/01-welcome.md'), 'utf8'),
        /Edited in Canvas/,
      );
    });

    it('--conflict ask with no terminal skips and fails the run', async () => {
      silence();
      const { courseDir, file, movedPage } = conflicted();
      const calls = mockCanvas(readRoutes({ page: movedPage }));

      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
        conflict: 'ask',
      });

      assert.deepEqual(writes(calls), []);
      assert.match(
        fs.readFileSync(path.join(courseDir, '01-intro/01-welcome.md'), 'utf8'),
        /Edited here/,
      );
      assert.equal(
        process.exitCode,
        1,
        'a skipped conflict has to fail the run',
      );
    });

    it('refuses to overwrite a file git holds uncommitted work for', async () => {
      const out = silence();
      const { courseDir, file, movedPage } = conflicted();
      const calls = mockCanvas(readRoutes({ page: movedPage }));

      await sync({
        courseDir,
        syncFile: file,
        interactive: false,
        conflict: 'canvas',
        gitDirty: {
          available: true,
          paths: new Set(['01-intro/01-welcome.md']),
          reason: null,
        },
      });

      assert.deepEqual(writes(calls), []);
      assert.match(
        fs.readFileSync(path.join(courseDir, '01-intro/01-welcome.md'), 'utf8'),
        /Edited here/,
        'git is the undo, so a dirty file is never overwritten',
      );
      assert.equal(process.exitCode, 1);

      // Both halves of the refusal reach the same section, and they have to
      // agree: the guard's own line says commit the file, and the conflict line
      // under it used to say run `npx coursewright sync` — which is this command,
      // over a file this guard will refuse again.
      const text = printed(out);
      assert.match(text, /\(git-dirty\): .*Commit or stash the file/);
      assert.match(text, /\(conflict-unwritten\): .*refused \(git-dirty\)/);
      assert.doesNotMatch(text, /Run `npx coursewright sync` to settle it/);
    });

    it('says why the local half did nothing, even under --quiet', async () => {
      // Sync writes both ways, so outside a checkout it is still a run that
      // does something — it reconciles Canvas — while writing not one local
      // byte. That is the shape a `--quiet` run is most easily misread as a
      // full success, which is why the guard goes through `log.refusal`
      // (`cli/logger.js`) rather than `log.warn`.
      const out = silence();
      const { courseDir, file } = syncedFixture();
      mockCanvas(readRoutes());

      log.configure({ quiet: true });
      try {
        await sync({
          courseDir,
          syncFile: file,
          interactive: false,
          gitDirty: {
            available: false,
            paths: new Set(),
            files: new Set(),
            reason: 'the tree is not inside a git repository',
          },
        });
      } finally {
        log.configure({ quiet: false });
      }

      const warned = out.warn.mock.calls
        .map((call) => call.arguments.join(' '))
        .join('\n');
      assert.match(warned, /not inside a git repository/);
      assert.match(warned, /nothing here is overwritten or deleted this run/);
    });

    /**
     * A synced course whose `_files/diagram.png` is the binary of a file item
     * the state tracks as Canvas file 777, so a page embedding file 777 means
     * that very path. The file item itself is gone from Canvas, which leaves
     * it a decision the run reports and acts on nowhere.
     */
    function ownedBinaryFixture(bytes) {
      const fixture = syncedFixture();
      const embedded = '01-intro/_files/diagram.png';
      fs.mkdirSync(path.join(fixture.courseDir, '01-intro/_files'), {
        recursive: true,
      });
      fs.writeFileSync(path.join(fixture.courseDir, embedded), bytes);
      fs.writeFileSync(
        path.join(fixture.courseDir, '01-intro/02-diagram.md'),
        '---\ntitle: Diagram\ncanvas_type: file\nfile_ref: _files/diagram.png\n---\n',
      );
      const state = readState(fixture.file);
      state.modules['01-intro'].items['01-intro/02-diagram.md'] = {
        canvas_type: 'file',
        canvas_id: 777,
        module_item_id: 92,
        title: 'Diagram',
      };
      fs.writeFileSync(fixture.file, JSON.stringify(state, null, 2));
      const embedding = {
        ...PAGE,
        body: '<p><img src="/courses/4242/files/777/preview" alt="Diagram"></p>',
        updated_at: '2026-08-20T13:00:00.000Z',
      };
      const meta = {
        id: 777,
        display_name: 'diagram.png',
        url: 'https://files.example.com/blob/777',
      };
      return { ...fixture, embedded, embedding, meta };
    }

    it('refuses to download an embedded binary over uncommitted work', async () => {
      // The same rule for the one write the planner cannot guard: the binary
      // behind an embedded image, whose destination is not known until Canvas
      // names it and which lands in a `_files/` folder the scanner never reads.
      // The refusal comes from the executor, so this is also the assertion that
      // sync merges those into the report the planner built.
      const out = silence();
      const { courseDir, file, embedded, embedding, meta } =
        ownedBinaryFixture('MY-OWN-DIAGRAM');
      mockCanvas([
        ...readRoutes({ page: embedding }),
        { method: 'GET', path: '/api/v1/files/777', body: meta },
      ]);

      await sync({
        courseDir,
        syncFile: file,
        interactive: false,
        gitDirty: {
          available: true,
          paths: new Set(['01-intro', '01-intro/_files', embedded]),
          reason: null,
        },
      });

      assert.equal(
        fs.readFileSync(path.join(courseDir, embedded), 'utf8'),
        'MY-OWN-DIAGRAM',
      );
      assert.match(printed(out), /_files\/diagram\.png \(git-dirty\)/);
      assert.deepEqual(readState(file).files, {});
      assert.equal(process.exitCode, 1);
    });

    it('downloads an embedded binary over a committed one it owns', async () => {
      // The other half, and the one that proves sync hands the git answer down
      // rather than the executor defaulting to "I cannot tell": a tracked file
      // with no uncommitted changes is one `git checkout` away, so Canvas wins
      // it exactly as it wins a tracked markdown file.
      silence();
      const { courseDir, file, embedded, embedding, meta } =
        ownedBinaryFixture('LAST-YEARS-DIAGRAM');
      mockCanvas([
        ...readRoutes({ page: embedding }),
        { method: 'GET', path: '/api/v1/files/777', body: meta },
        { method: 'GET', path: '/api/v1/files/777', body: meta },
        { method: 'GET', path: '/blob/777', body: 'CANVAS-DIAGRAM' },
      ]);

      await sync({
        courseDir,
        syncFile: file,
        interactive: false,
        gitDirty: CLEAN,
      });

      assert.equal(
        fs.readFileSync(path.join(courseDir, embedded), 'utf8'),
        'CANVAS-DIAGRAM',
      );
      assert.equal(readState(file).files[embedded].canvas_file_id, 777);
      assert.equal(process.exitCode, 0);
    });

    it('lands a Canvas file beside an author’s binary it does not own', async () => {
      // No row and no file item explains the author's diagram, so nothing says
      // it is Canvas file 777: it is kept whatever git says about it, and the
      // Canvas file goes beside it under its own id.
      silence();
      const { courseDir, file } = syncedFixture();
      const embedded = '01-intro/_files/diagram.png';
      fs.mkdirSync(path.join(courseDir, '01-intro/_files'), {
        recursive: true,
      });
      fs.writeFileSync(path.join(courseDir, embedded), 'MY-OWN-DIAGRAM');
      const embedding = {
        ...PAGE,
        body: '<p><img src="/courses/4242/files/777/preview" alt="Diagram"></p>',
        updated_at: '2026-08-20T13:00:00.000Z',
      };
      const meta = {
        id: 777,
        display_name: 'diagram.png',
        url: 'https://files.example.com/blob/777',
      };
      mockCanvas([
        ...readRoutes({ page: embedding }),
        { method: 'GET', path: '/api/v1/files/777', body: meta },
        { method: 'GET', path: '/api/v1/files/777', body: meta },
        { method: 'GET', path: '/blob/777', body: 'CANVAS-DIAGRAM' },
      ]);

      await sync({
        courseDir,
        syncFile: file,
        interactive: false,
        gitDirty: {
          available: true,
          paths: new Set(['01-intro', '01-intro/_files', embedded]),
          reason: null,
        },
      });

      const beside = '01-intro/_files/diagram-777.png';
      assert.equal(
        fs.readFileSync(path.join(courseDir, embedded), 'utf8'),
        'MY-OWN-DIAGRAM',
      );
      assert.equal(
        fs.readFileSync(path.join(courseDir, beside), 'utf8'),
        'CANVAS-DIAGRAM',
      );
      assert.equal(readState(file).files[beside].canvas_file_id, 777);
      assert.equal(process.exitCode, 0);
    });
  });

  it('--dry-run writes to neither side', async () => {
    silence();
    const { courseDir, file } = syncedFixture();
    fs.writeFileSync(
      path.join(courseDir, '01-intro/01-welcome.md'),
      '---\ntitle: Welcome\n---\n\nEdited here.\n',
      'utf8',
    );
    const calls = mockCanvas(readRoutes());
    const before = fs.readFileSync(file, 'utf8');

    await sync({
      courseDir,
      syncFile: file,
      gitDirty: CLEAN,
      interactive: false,
      dryRun: true,
    });

    assert.deepEqual(writes(calls), []);
    assert.equal(
      fs.readFileSync(file, 'utf8'),
      before,
      'a dry run saves nothing',
    );
  });

  it('--dry-run leaves a file a killed renumbering parked where it is', async () => {
    silence();
    const { courseDir, file } = syncedFixture();
    const parked = path.join(courseDir, '01-intro/__cw_order_01-welcome.md');
    fs.renameSync(path.join(courseDir, '01-intro/01-welcome.md'), parked);
    mockCanvas(readRoutes());

    await sync({
      courseDir,
      syncFile: file,
      gitDirty: CLEAN,
      interactive: false,
      dryRun: true,
    });

    assert.equal(fs.existsSync(parked), true, 'a dry run renames nothing');
  });

  describe('--prune-canvas', () => {
    /** A course whose second item was deleted locally but is still on Canvas. */
    function orphaned() {
      const fixture = syncedFixture();
      const state = readState(fixture.file);
      const module = state.modules['01-intro'];
      module.item_order.push('01-intro/02-gone.md');
      module.items['01-intro/02-gone.md'] = {
        canvas_type: 'page',
        canvas_id: 502,
        page_url: 'gone',
        module_item_id: 92,
        title: 'Gone',
        local_hash: 'whatever-it-was',
        canvas_hash: 'stored-gone-hash',
        canvas_updated_at: '2026-08-20T11:00:00.000Z',
        synced_at: '2026-08-20T09:00:00.000Z',
      };
      fs.writeFileSync(fixture.file, JSON.stringify(state, null, 2), 'utf8');

      const gone = {
        id: 92,
        type: 'Page',
        title: 'Gone',
        page_url: 'gone',
        content_id: 502,
        position: 2,
        indent: 0,
      };
      return { ...fixture, gone };
    }

    it('names the orphan and deletes nothing without the flag', async () => {
      silence();
      const { courseDir, file, gone } = orphaned();
      const calls = mockCanvas([
        { method: 'GET', path: '/modules/10/items', body: [ITEM, gone] },
        {
          method: 'GET',
          path: '/modules',
          body: [{ id: 10, name: 'Intro', position: 1 }],
        },
        {
          method: 'GET',
          path: '/pages',
          body: [
            {
              page_id: 501,
              url: 'welcome',
              title: 'Welcome',
              updated_at: PAGE.updated_at,
            },
            {
              page_id: 502,
              url: 'gone',
              title: 'Gone',
              updated_at: '2026-08-20T11:00:00.000Z',
            },
          ],
        },
      ]);

      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
      });

      assert.deepEqual(writes(calls), []);
      // Orphans are informational: a course mid-edit is not a failure.
      assert.equal(process.exitCode, 0);
    });

    it('deletes only the orphan, under the flag', async () => {
      silence();
      const { courseDir, file, gone } = orphaned();
      const calls = mockCanvas([
        { method: 'GET', path: '/modules/10/items', body: [ITEM, gone] },
        {
          method: 'GET',
          path: '/modules',
          body: [{ id: 10, name: 'Intro', position: 1 }],
        },
        {
          method: 'GET',
          path: '/pages',
          body: [
            {
              page_id: 501,
              url: 'welcome',
              title: 'Welcome',
              updated_at: PAGE.updated_at,
            },
            {
              page_id: 502,
              url: 'gone',
              title: 'Gone',
              updated_at: '2026-08-20T11:00:00.000Z',
            },
          ],
        },
        { method: 'DELETE', path: '/pages/502', body: {} },
      ]);

      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
        pruneCanvas: true,
        yes: true,
      });

      assert.deepEqual(
        writes(calls).map(
          (call) => `${call.method} ${call.url.split('/api/v1')[1]}`,
        ),
        [`DELETE /courses/${COURSE_ID}/pages/502`],
        'only the orphan may be deleted',
      );
      const state = readState(file);
      assert.equal(
        state.modules['01-intro'].items['01-intro/02-gone.md'],
        undefined,
      );
      assert.ok(state.modules['01-intro'].items['01-intro/01-welcome.md']);
    });

    it('still lists the orphan when its delete failed', async () => {
      // No DELETE route, so the delete 400s. The planner marked the orphan
      // pruned when it emitted that delete, and reading the flag as truth is
      // what used to drop the item out of the report — while it sat in the
      // Canvas course, unmentioned by the run that failed to remove it.
      const out = silence();
      const { courseDir, file, gone } = orphaned();
      mockCanvas([
        { method: 'GET', path: '/modules/10/items', body: [ITEM, gone] },
        {
          method: 'GET',
          path: '/modules',
          body: [{ id: 10, name: 'Intro', position: 1 }],
        },
        {
          method: 'GET',
          path: '/pages',
          body: [
            {
              page_id: 501,
              url: 'welcome',
              title: 'Welcome',
              updated_at: PAGE.updated_at,
            },
            {
              page_id: 502,
              url: 'gone',
              title: 'Gone',
              updated_at: '2026-08-20T11:00:00.000Z',
            },
          ],
        },
      ]);

      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
        pruneCanvas: true,
        yes: true,
      });

      const printed = out.log.mock.calls
        .map((call) => call.arguments.join(' '))
        .join('\n');
      assert.match(printed, /Orphaned on Canvas/);
      assert.match(printed, /02-gone\.md/);
      assert.doesNotMatch(
        printed,
        /^Applied$/m,
        'nothing ran, so nothing applied',
      );
      assert.equal(process.exitCode, 1);
    });

    it('cancels the prune when it cannot ask', async () => {
      const out = silence();
      const { courseDir, file, gone } = orphaned();
      const calls = mockCanvas([
        { method: 'GET', path: '/modules/10/items', body: [ITEM, gone] },
        {
          method: 'GET',
          path: '/modules',
          body: [{ id: 10, name: 'Intro', position: 1 }],
        },
        {
          method: 'GET',
          path: '/pages',
          body: [
            {
              page_id: 501,
              url: 'welcome',
              title: 'Welcome',
              updated_at: PAGE.updated_at,
            },
            {
              page_id: 502,
              url: 'gone',
              title: 'Gone',
              updated_at: '2026-08-20T11:00:00.000Z',
            },
          ],
        },
      ]);

      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
        pruneCanvas: true,
      });

      assert.deepEqual(writes(calls), [], 'nothing may be deleted unconfirmed');
      assert.ok(
        readState(file).modules['01-intro'].items['01-intro/02-gone.md'],
      );
      // The report follows the answer, not the flag. "Nothing above was
      // deleted; each line says why" is a claim about the plan, and a declined
      // prune leaves a plan with no deletes in it — so no orphan carries a
      // reason and every line would be silent. Nor does it point at the flag,
      // which the run was given: what it lacked was the yes.
      const printed = out.log.mock.calls
        .map((call) => call.arguments.join(' '))
        .join('\n');
      assert.match(
        printed,
        /Nothing was deleted: the prune needs a yes, and this run could not ask for one\./,
      );
      assert.doesNotMatch(printed, /is what deletes these/);
      assert.doesNotMatch(printed, /each line says why/);
    });
  });

  describe('--prune-canvas, over student work', () => {
    const HW = {
      id: 601,
      name: 'Homework',
      description: '<p>Do it.</p>',
      points_possible: 10,
      has_submitted_submissions: true,
      updated_at: '2026-08-20T11:00:00.000Z',
    };
    const HW_ITEM = {
      id: 92,
      type: 'Assignment',
      title: 'Homework',
      content_id: 601,
      position: 2,
      indent: 0,
    };

    /** A graded assignment deleted locally and still sitting in the course. */
    function doomedAssignment() {
      const fixture = syncedFixture();
      const { canvasFingerprint } = require('../../../lib/sync/fingerprint');
      const state = readState(fixture.file);
      const module = state.modules['01-intro'];
      module.item_order.push('01-intro/02-hw.md');
      module.items['01-intro/02-hw.md'] = {
        canvas_type: 'assignment',
        canvas_id: 601,
        module_item_id: 92,
        title: 'Homework',
        local_hash: 'whatever-it-was',
        canvas_hash: canvasFingerprint(
          { item: HW_ITEM, content: HW },
          'assignment',
        ),
        canvas_updated_at: HW.updated_at,
        synced_at: '2026-08-20T09:00:00.000Z',
      };
      fs.writeFileSync(fixture.file, JSON.stringify(state, null, 2), 'utf8');

      return {
        ...fixture,
        routes: [
          // The single fetch the quiz-backed check makes; ahead of the list
          // routes, which its URL would otherwise be matched by.
          { method: 'GET', path: '/assignments/601', body: HW },
          { method: 'GET', path: '/modules/10/items', body: [ITEM, HW_ITEM] },
          {
            method: 'GET',
            path: '/modules',
            body: [{ id: 10, name: 'Intro', position: 1 }],
          },
          // One list for the fingerprints, one for the submission states.
          { method: 'GET', path: '/assignments', body: [HW] },
          { method: 'GET', path: '/assignments', body: [HW] },
          { method: 'GET', path: `/pages/${PAGE.url}`, body: PAGE },
          {
            method: 'GET',
            path: '/pages',
            body: [
              {
                page_id: PAGE.page_id,
                url: PAGE.url,
                title: PAGE.title,
                updated_at: PAGE.updated_at,
              },
            ],
          },
        ],
      };
    }

    it('names the assignment, and names the grades in the question', async () => {
      // The whole of C3. A count and a backup pointer is what this used to say
      // before deleting a gradebook column, in the command an author reaches
      // for most — the same act push has always spelled out item by item.
      const out = silence();
      const { courseDir, file, routes } = doomedAssignment();
      const calls = mockCanvas([
        ...routes,
        { method: 'DELETE', path: '/assignments/601', body: {} },
      ]);
      const wrote = mock.method(process.stdout, 'write', () => true);

      await withStdin('y\n', () =>
        sync({
          courseDir,
          syncFile: file,
          gitDirty: CLEAN,
          interactive: true,
          pruneCanvas: true,
        }),
      );

      assert.match(
        printed(out),
        /01-intro\/02-hw\.md \(assignment\) {2}<-- HAS STUDENT SUBMISSIONS/,
        'the listing has to name the item and what it holds',
      );
      assert.match(
        asked(wrote),
        /including the student submissions and grades/,
        'the last thing read before typing y has to name the student work',
      );
      assert.deepEqual(
        writes(calls).map(
          (call) => `${call.method} ${call.url.split('/api/v1')[1]}`,
        ),
        [`DELETE /courses/${COURSE_ID}/assignments/601`],
      );
    });

    it('lists what it would delete on a dry run too', async () => {
      // A preview drops every orphan the plan means to prune out of the report,
      // so without a listing of its own a dry run was the one place the count
      // was the whole account.
      const out = silence();
      const { courseDir, file, routes } = doomedAssignment();
      const calls = mockCanvas(routes);

      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
        prune: true,
        dryRun: true,
      });

      assert.deepEqual(writes(calls), [], 'a dry run deletes nothing');
      assert.match(printed(out), /01-intro\/02-hw\.md/);
      assert.match(printed(out), /HAS STUDENT SUBMISSIONS/);
    });
  });

  describe('--prune-canvas, over an object placed in a second module', () => {
    /**
     * Two pages deleted locally and still in module Intro on Canvas. A page
     * named in `placedElsewhere` also sits in a second module, Week 9, so the
     * prune only unlinks it from Intro and the page stays. Week 9 is already
     * tracked and in step, so the only thing this run would do is the prune.
     */
    function orphans(placedElsewhere) {
      const fixture = syncedFixture();
      const state = readState(fixture.file);
      const module = state.modules['01-intro'];
      const pages = [PAGE];
      const intro = [ITEM];
      const week9 = [];
      for (const [n, slug, title] of [
        [2, 'gone', 'Gone'],
        [3, 'also-gone', 'Also gone'],
      ]) {
        const itemPath = `01-intro/0${n}-${slug}.md`;
        module.item_order.push(itemPath);
        module.items[itemPath] = {
          canvas_type: 'page',
          canvas_id: 500 + n,
          page_url: slug,
          module_item_id: 90 + n,
          title,
          local_hash: 'whatever-it-was',
          canvas_hash: `stored-${slug}-hash`,
          canvas_updated_at: '2026-08-20T11:00:00.000Z',
          synced_at: '2026-08-20T09:00:00.000Z',
        };
        pages.push({
          page_id: 500 + n,
          url: slug,
          title,
          body: `<p>${title}.</p>`,
          updated_at: '2026-08-20T11:00:00.000Z',
        });
        const placement = {
          type: 'Page',
          title,
          page_url: slug,
          content_id: 500 + n,
          indent: 0,
        };
        intro.push({ ...placement, id: 90 + n, position: n });
        if (placedElsewhere.includes(slug))
          week9.push({ ...placement, id: 190 + n, position: week9.length + 1 });
      }
      fs.writeFileSync(fixture.file, JSON.stringify(state, null, 2), 'utf8');

      return {
        ...fixture,
        routes: [
          { method: 'GET', path: '/modules/10/items', body: intro },
          { method: 'GET', path: '/modules/20/items', body: week9 },
          {
            method: 'GET',
            path: '/modules',
            body: [
              { id: 10, name: 'Intro', position: 1 },
              { id: 20, name: 'Week 9', position: 2 },
            ],
          },
          ...pages.map((page) => ({
            method: 'GET',
            path: `/pages/${page.url}`,
            body: page,
          })),
          {
            method: 'GET',
            path: '/pages',
            body: pages.map((page) => ({
              page_id: page.page_id,
              url: page.url,
              title: page.title,
              updated_at: page.updated_at,
            })),
          },
        ],
      };
    }

    /**
     * Record what readline writes to stdout, and keep it off the terminal. Only
     * strings are kept back: under `node --test` this file runs in a child
     * process that reports each result to the runner as a Buffer on the same
     * stream, and swallowing those drops tests from the count unseen.
     */
    function quietStdout() {
      const write = process.stdout.write.bind(process.stdout);
      return mock.method(process.stdout, 'write', (chunk, ...rest) =>
        typeof chunk === 'string' ? true : write(chunk, ...rest),
      );
    }

    async function answerNo(placedElsewhere) {
      const out = silence();
      const { courseDir, file, routes } = orphans(placedElsewhere);
      const calls = mockCanvas(routes);
      const wrote = quietStdout();
      await withStdin('n\n', () =>
        sync({
          courseDir,
          syncFile: file,
          gitDirty: CLEAN,
          interactive: true,
          pruneCanvas: true,
        }),
      );
      wrote.mock.restore();
      assert.deepEqual(writes(calls), [], 'a no removes nothing from Canvas');
      return { out, question: asked(wrote) };
    }

    it('asks before an unlink, and asks to unlink', async () => {
      // An unlink used to pass the gate unasked: it counted only `delete-`
      // actions, so a plan holding nothing else ran its unlinks unlisted.
      const { out, question } = await answerNo(['gone', 'also-gone']);
      assert.match(
        question,
        /\[sync\] Unlink them from their modules\? \(y\/N\)/,
      );
      assert.doesNotMatch(question, /Delete/);
      assert.match(printed(out), /to unlink from its module only/);
      assert.match(printed(out), /\[sync\] Nothing was unlinked\./);
      assert.match(
        printed(out),
        /Nothing was deleted: you answered no to the prune\./,
      );
    });

    it('asks to delete and unlink when the plan holds both', async () => {
      const { out, question } = await answerNo(['gone']);
      assert.match(question, /\[sync\] Delete and unlink them\? \(y\/N\)/);
      assert.match(printed(out), /\[sync\] Nothing was deleted or unlinked\./);
    });

    it('still asks to delete when every removal is a delete', async () => {
      const { question } = await answerNo([]);
      assert.match(question, /\[sync\] Delete them\? \(y\/N\)/);
    });

    it('says what it would have done when it cannot ask', async () => {
      const out = silence();
      const { courseDir, file, routes } = orphans(['gone']);
      const calls = mockCanvas(routes);
      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
        pruneCanvas: true,
      });
      assert.deepEqual(writes(calls), [], 'nothing may be removed unconfirmed');
      assert.match(
        out.warn.mock.calls.map((call) => call.arguments.join(' ')).join('\n'),
        /\[sync\] 2 things would be deleted or unlinked, and this run cannot ask\./,
      );
    });
  });

  describe('an assignment update that moves grades', () => {
    const ASSIGNMENT = {
      id: 601,
      name: 'Homework',
      description: '<p>Do it.</p>',
      points_possible: 10,
      has_submitted_submissions: true,
      updated_at: '2026-08-20T11:00:00.000Z',
    };
    const HW_ITEM = {
      id: 91,
      type: 'Assignment',
      title: 'Homework',
      content_id: 601,
      position: 1,
      indent: 0,
    };

    /** A course whose one assignment is re-weighted locally and not on Canvas. */
    function reweighted() {
      const courseDir = tempDir({
        '01-intro/_category_.json': '{ "label": "Intro", "position": 1 }\n',
        '01-intro/01-hw.md':
          '---\ntitle: Homework\ncanvas_type: assignment\n' +
          'points_possible: 12\n---\n\nDo it.\n',
      });
      const { canvasFingerprint } = require('../../../lib/sync/fingerprint');
      const file = stateFile({
        modules: {
          '01-intro': {
            canvas_module_id: 10,
            name: 'Intro',
            position: 1,
            item_order: ['01-intro/01-hw.md'],
            items: {
              '01-intro/01-hw.md': {
                canvas_type: 'assignment',
                canvas_id: 601,
                module_item_id: 91,
                title: 'Homework',
                local_hash: 'whatever-it-was',
                canvas_hash: canvasFingerprint(
                  { item: HW_ITEM, content: ASSIGNMENT },
                  'assignment',
                ),
                canvas_updated_at: ASSIGNMENT.updated_at,
                synced_at: '2026-08-20T09:00:00.000Z',
              },
            },
          },
        },
      });
      return {
        courseDir,
        file,
        routes: [
          ...iconCheckRoutes(),
          { method: 'GET', path: '/modules/10/items', body: [HW_ITEM] },
          {
            method: 'GET',
            path: '/modules',
            body: [{ id: 10, name: 'Intro', position: 1 }],
          },
          // One list for the fingerprints, one for the grade-impact check.
          { method: 'GET', path: '/assignments', body: [ASSIGNMENT] },
          { method: 'GET', path: '/assignments', body: [ASSIGNMENT] },
          { method: 'PUT', path: '/assignments/601', body: ASSIGNMENT },
        ],
      };
    }

    it('names the field, both values and the consequence before it writes', async () => {
      // Canvas applies all three of these silently through the API: its web
      // editor warns, its API does not. A sync that pushed the change said
      // nothing at all, in the command an author reaches for most.
      const out = silence();
      const { courseDir, file, routes } = reweighted();
      mockCanvas(routes);

      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
      });

      const warned = out.warn.mock.calls
        .map((call) => call.arguments.join(' '))
        .join('\n');
      assert.match(warned, /\[sync\]/, 'the warning is this command’s');
      assert.match(warned, /"Homework" \(01-intro\/01-hw\.md\)/);
      assert.match(warned, /has student submissions/);
      assert.match(warned, /changes points_possible from 10 to 12/);
      assert.match(warned, /does not rescale the grades already given/);
    });

    it('says nothing when Canvas holds no submissions for it', async () => {
      const out = silence();
      const { courseDir, file, routes } = reweighted();
      mockCanvas(
        routes.map((route) =>
          route.method === 'GET' && route.path === '/assignments'
            ? {
                ...route,
                body: [{ ...ASSIGNMENT, has_submitted_submissions: false }],
              }
            : route,
        ),
      );

      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
      });

      assert.doesNotMatch(
        out.warn.mock.calls.map((call) => call.arguments.join(' ')).join('\n'),
        /points_possible/,
      );
    });
  });

  it('refuses a course whose state links nothing, and fails the run', async () => {
    silence();
    const courseDir = tempDir({
      '01-intro/_category_.json': '{ "label": "Intro", "position": 1 }\n',
      '01-intro/01-welcome.md': '---\ntitle: Welcome\n---\n\nLocal copy.\n',
    });
    const file = stateFile({});
    const calls = mockCanvas(readRoutes());

    await sync({
      courseDir,
      syncFile: file,
      gitDirty: CLEAN,
      interactive: false,
    });

    assert.deepEqual(writes(calls), [], 'a collision executes nothing at all');
    assert.equal(process.exitCode, 1);
  });

  it('refuses a policy it does not know rather than falling back', async () => {
    silence();
    await sync({ conflict: 'newst' });
    assert.equal(process.exitCode, 1);
  });

  describe('-m', () => {
    it('refuses a module name neither side answers to', async () => {
      // A typo used to report a clean course: the name was built into the
      // filter, the filter matched nothing, and a run that touched none of the
      // course said everything agreed.
      const out = silence();
      const { courseDir, file } = syncedFixture();
      const calls = mockCanvas(readRoutes());

      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
        module: '01-intoduction',
      });

      assert.deepEqual(writes(calls), [], 'a refused run writes nothing');
      assert.equal(process.exitCode, 1);
      assert.match(
        out.error.mock.calls.map((call) => call.arguments.join(' ')).join('\n'),
        /no module named 01-intoduction/,
      );
    });

    it('refuses a number neither side answers to', async () => {
      const out = silence();
      const { courseDir, file } = syncedFixture();
      const calls = mockCanvas(readRoutes());

      await sync({
        courseDir,
        syncFile: file,
        gitDirty: CLEAN,
        interactive: false,
        module: '09',
      });

      assert.deepEqual(writes(calls), [], 'a refused run writes nothing');
      assert.equal(process.exitCode, 1);
      assert.match(
        out.error.mock.calls.map((call) => call.arguments.join(' ')).join('\n'),
        /\[sync\] Error: Module not found: 09/,
      );
    });

    for (const [how, selector] of [
      ['by folder name', '02-later'],
      ['by number', '02'],
    ]) {
      it(`accepts a module only Canvas has heard of (${how})`, async () => {
        // Sync writes both ways, so the name may belong to a folder that does not
        // exist yet — push's local-only rule would refuse the very run that
        // creates it. The union is what `pull` and `status` check against.
        const out = silence();
        const { courseDir, file } = syncedFixture();
        mockCanvas([
          { method: 'GET', path: '/modules/10/items', body: [ITEM] },
          { method: 'GET', path: '/modules/20/items', body: [] },
          {
            method: 'GET',
            path: '/modules',
            body: [
              { id: 10, name: 'Intro', position: 1 },
              { id: 20, name: 'Later', position: 2 },
            ],
          },
          { method: 'GET', path: `/pages/${PAGE.url}`, body: PAGE },
          {
            method: 'GET',
            path: '/pages',
            body: [
              {
                page_id: PAGE.page_id,
                url: PAGE.url,
                title: PAGE.title,
                updated_at: PAGE.updated_at,
              },
            ],
          },
        ]);

        await sync({
          courseDir,
          syncFile: file,
          gitDirty: CLEAN,
          interactive: false,
          module: selector,
        });

        assert.doesNotMatch(
          out.error.mock.calls
            .map((call) => call.arguments.join(' '))
            .join('\n'),
          /no module named|Module not found/,
        );
        assert.ok(
          fs.existsSync(path.join(courseDir, '02-later', '_category_.json')),
          'the Canvas-only module is written here, so the filter reached it',
        );
      });
    }
  });
});

// ---------------------------------------------------------------------------
// The reporter
// ---------------------------------------------------------------------------

describe('the sync report', () => {
  /** A plan with every section populated, so the whole report can be read. */
  function fullPlan() {
    return {
      actions: [
        { type: 'create-canvas-item', itemPath: '01-intro/01-new.md' },
        { type: 'update-canvas-item', itemPath: '01-intro/02-edited.md' },
        { type: 'update-local-item', itemPath: '01-intro/03-remote.md' },
      ],
      withheld: [
        { type: 'update-local-item', itemPath: '01-intro/09-held.md' },
      ],
      conflicts: [
        {
          kind: 'item',
          moduleFolder: '01-intro',
          itemPath: '01-intro/04-both.md',
          winner: 'canvas',
          reason: 'newest: Canvas',
          localMtimeMs: Date.parse('2026-08-19T08:00:00.000Z'),
          canvasUpdatedAt: '2026-08-19T09:00:00.000Z',
          applied: true,
        },
      ],
      skipped: [
        {
          kind: 'item',
          reason: 'git-dirty',
          moduleFolder: '01-intro',
          itemPath: '01-intro/05-dirty.md',
          remedy: 'Commit or stash the file, then run sync again.',
        },
      ],
      adopted: [
        {
          moduleFolder: '01-intro',
          itemPath: '01-intro/11-claimed.md',
          title: 'Claimed',
          canvasType: 'page',
          canvasId: 4242,
          moduleItemId: 97,
          direction: 'local',
          applied: true,
        },
      ],
      orphans: {
        canvas: [
          {
            kind: 'item',
            moduleFolder: '01-intro',
            itemPath: '01-intro/06-orphan.md',
            title: 'Orphan',
            canvasType: 'page',
            moduleItemId: 96,
            pruned: false,
          },
        ],
        local: [
          {
            kind: 'item',
            moduleFolder: '01-intro',
            itemPath: '01-intro/07-local.md',
            title: 'Local orphan',
            canvasType: 'page',
            pruned: false,
          },
        ],
      },
      decisions: [
        {
          kind: 'local-deleted-canvas-changed',
          moduleFolder: '01-intro',
          itemPath: '01-intro/08-gone.md',
          summary: 'It was deleted here and changed on Canvas.',
        },
      ],
      unrecognised: [
        {
          moduleFolder: '01-intro',
          rawType: 'Sasquatch',
          title: 'Something new',
        },
      ],
      ordering: [
        {
          folder: '01-intro',
          winner: 'canvas',
          skipped: false,
          reason: 'only this side reordered',
          applied: true,
        },
        {
          folder: '02-next',
          winner: null,
          skipped: true,
          reason: 'both sides reordered and neither was chosen',
          local: ['02-next/01-a.md', '02-next/02-b.md'],
          canvas: ['02-next/02-b.md', '02-next/01-a.md'],
        },
      ],
      pending: {
        conflicts: [],
        order: [],
        renames: [
          {
            from: '01-intro/10-was.md',
            to: '01-intro/10-now.md',
            confidence: 'probable',
          },
        ],
      },
      collision: { modules: [], message: 'Both sides hold items in 03-third.' },
    };
  }

  it('renders every section, in the order the plan document lists them', () => {
    // No `applied`, so this is the preview shape — what `--dry-run` and, at
    // commit 9, `status` both render.
    const lines = buildReport(fullPlan(), {
      baseUrl: 'https://canvas.example.com',
      courseId: COURSE_ID,
    });
    const text = lines.join('\n');

    const headings = lines.filter((line) => line && !line.startsWith(' '));
    assert.deepEqual(headings, [
      'Would apply',
      'Left alone (this command does not write to that side)',
      'Adopted (matched to something already in Canvas)',
      'Orphaned on Canvas (gone locally, still there)',
      'Orphaned locally (gone from Canvas, still here)',
      'Conflicts resolved',
      'Skipped',
      'Ordering',
      'Unrecognised Canvas items',
      'Needs a decision',
      'Possible renames awaiting an answer',
      'Refused',
    ]);

    assert.match(text, /Canvas: 1 item created, 1 item updated/);
    assert.match(text, /Locally: 1 item updated/);
    // The orphan sections name the flag that deletes them, and the backups doc.
    assert.match(text, /`--prune-canvas` is what deletes these/);
    assert.match(text, /`--prune-local` is what deletes these/);
    assert.match(text, /docs\/backups\.md/);
    // A local orphan has a second route, and deleting is not it: the entry
    // comes out of the sync state and the next push creates the object again.
    assert.match(text, /Or put one back on Canvas/);
    assert.match(text, /docs\/frontmatter\.md/);
    // A conflict names the winner, both timestamps, and where the loser went.
    assert.match(text, /04-both\.md: Canvas won, newest: Canvas/);
    assert.match(text, /2026-08-19T08:00:00\.000Z.*2026-08-19T09:00:00\.000Z/);
    assert.match(text, /The version that was here is in git\./);
    // A skip carries its remedy.
    assert.match(text, /05-dirty\.md \(git-dirty\): Commit or stash/);
    // Ordering names the side per module, and prints both orders on a skip.
    assert.match(text, /01-intro: took the Canvas order/);
    assert.match(text, /02-next\/02-b\.md → 02-next\/01-a\.md/);
    // An adoption names the object it claimed, and links to it.
    assert.match(text, /11-claimed\.md: page "Claimed"/);
    assert.match(text, /modules\/items\/97/);
    // The Canvas link is there to click.
    assert.match(text, /modules\/items\/96/);
    assert.match(text, /Sasquatch/);
    assert.match(text, /Both sides hold items in 03-third\./);
  });

  it('renders nothing for a plan with nothing in it', () => {
    assert.deepEqual(
      buildReport({
        actions: [],
        withheld: [],
        conflicts: [],
        skipped: [],
        orphans: { canvas: [], local: [] },
        decisions: [],
        unrecognised: [],
        ordering: [],
        pending: { conflicts: [], order: [], renames: [] },
        collision: null,
      }),
      [],
    );
  });

  /** An otherwise empty plan carrying just these actions. */
  function planOf(actions, extra = {}) {
    return {
      actions,
      withheld: [],
      conflicts: [],
      skipped: [],
      orphans: { canvas: [], local: [] },
      decisions: [],
      unrecognised: [],
      ordering: [],
      pending: { conflicts: [], order: [], renames: [] },
      collision: null,
      ...extra,
    };
  }

  it('reads "Would apply" over the whole plan when nothing was executed', () => {
    const plan = planOf([
      { type: 'create-canvas-item', itemPath: 'a/b.md' },
      { type: 'create-canvas-item', itemPath: 'a/c.md' },
    ]);
    const lines = buildReport(plan);
    assert.equal(lines[1], 'Would apply');
    assert.match(lines[2], /2 items created/);
  });

  it('names where each local create lands, with --verbose only', () => {
    const create = {
      type: 'create-local-item',
      itemPath: '03-short/04-n.md',
      targetPath: '03-short/02-n.md',
    };
    const module = { type: 'create-local-module', folder: '04-new' };
    const plan = planOf([], { withheld: [create, module] });

    const quiet = buildReport(plan);
    assert.equal(
      quiet.some((line) => line.includes('+ ')),
      false,
      'the default report keeps to counts',
    );

    const lines = buildReport(plan, { verbose: true });
    const at = lines.findIndex((line) => line.startsWith('  Locally:'));
    assert.match(lines[at], /1 item created, 1 module created/);
    // The path the item ends at, after this run's renumber, not the free
    // number it is written under first.
    assert.deepEqual(lines.slice(at + 1, at + 3), [
      '    + 03-short/02-n.md',
      '    + 04-new/',
    ]);
  });

  it('counts what ran, not what was planned', () => {
    // The plan is what was decided; only the executor knows what happened. A
    // run where one of two creates failed has to say one.
    const plan = planOf([
      { type: 'create-canvas-item', itemPath: 'a/b.md' },
      { type: 'create-canvas-item', itemPath: 'a/c.md' },
    ]);
    const lines = buildReport(plan, {
      applied: [{ type: 'create-canvas-item', itemPath: 'a/b.md' }],
    });
    assert.equal(lines[1], 'Applied');
    assert.match(lines[2], /Canvas: 1 item created/);
  });

  it('never counts the 1.5.2 fingerprint refresh, in any section', () => {
    // The migration bridge re-records a file item's `canvas_hash` on the
    // first run after updating, in a course where nothing moved. Counted, it
    // would open that run with "Sync state: 12 hashes refreshed" and have
    // `status` list the same under "Left alone".
    const refresh = {
      type: 'refresh-base-hash',
      folder: '01-intro',
      itemPath: '01-intro/01-syllabus.md',
    };
    const plan = planOf([refresh]);

    assert.deepEqual(buildReport(plan), [], 'a preview');
    assert.deepEqual(buildReport(plan, { applied: [refresh] }), [], 'a run');
    assert.deepEqual(
      buildReport(planOf([], { withheld: [refresh] })),
      [],
      'status',
    );

    // The other base-side actions are still the author's to see.
    const rekey = { type: 'rekey-base', from: 'a/b.md', to: 'a/c.md' };
    const lines = buildReport(planOf([rekey, refresh]), {
      applied: [rekey, refresh],
    });
    assert.deepEqual(lines.slice(1), [
      'Applied',
      '  Sync state: 1 row re-keyed',
    ]);
  });

  it('never counts the base order repair, in any section', () => {
    // It records an order both sides already share, so there is nothing for
    // the author to see; the executor says so under `--verbose` instead.
    const repair = {
      type: 'record-base-order',
      folder: '01-intro',
      order: ['01-intro/01-a.md', '01-intro/02-b.md'],
    };
    const plan = planOf([repair]);

    assert.deepEqual(buildReport(plan), [], 'a preview');
    assert.deepEqual(buildReport(plan, { applied: [repair] }), [], 'a run');
    assert.deepEqual(
      buildReport(planOf([], { withheld: [repair] })),
      [],
      'status',
    );
  });

  it('never counts a publish state that was only recorded, in any section', () => {
    // It writes into the sync state what Canvas says already, for an item or
    // for a module, wherever the state says nothing yet or something else.
    // Counted, a run would open with a line about the sync state in a course
    // where nothing moved.
    const item = {
      type: 'record-publish-state',
      folder: '01-intro',
      itemPath: '01-intro/01-syllabus.md',
      published: true,
    };
    const ofModule = {
      type: 'record-publish-state',
      folder: '01-intro',
      published: false,
    };
    const plan = planOf([item, ofModule]);

    assert.deepEqual(buildReport(plan), [], 'a preview');
    assert.deepEqual(
      buildReport(plan, { applied: [item, ofModule] }),
      [],
      'a run',
    );
    assert.deepEqual(
      buildReport(planOf([], { withheld: [item, ofModule] })),
      [],
      'status',
    );
  });

  it('renders no Applied section when every action failed', () => {
    const plan = planOf([{ type: 'create-canvas-item', itemPath: 'a/b.md' }]);
    assert.deepEqual(buildReport(plan, { applied: [] }), []);
  });

  it('names an embedded binary nothing points at any more', () => {
    // The half of this defect the author actually sees. Before the sweep, a
    // renamed image left a second copy live in the course Files area and a dead
    // row in the state, and no run said a word about either. An embedded file
    // is in no module, so the line says which kind of orphan it is and links to
    // the file itself rather than to a module item that does not exist.
    const orphan = {
      kind: 'file',
      itemPath: '01-intro/_files/logo.png',
      title: 'logo.png',
      canvasType: 'file',
      canvasFileId: 500,
      pruned: false,
    };
    const plan = planOf([], { orphans: { canvas: [orphan], local: [] } });

    const text = buildReport(plan, {
      applied: [],
      baseUrl: 'https://canvas.example.com',
      courseId: COURSE_ID,
    }).join('\n');

    assert.match(text, /Orphaned on Canvas/);
    assert.match(
      text,
      /01-intro\/_files\/logo\.png: embedded file "logo\.png", which nothing embeds any more/,
    );
    assert.match(text, /courses\/4242\/files\/500/);
    assert.match(text, /`--prune-canvas` is what deletes these/);

    // And once the delete has landed it stops being reported, like every other
    // orphan: the applied list is what the report believes, not the plan.
    const landed = buildReport(
      planOf(
        [{ type: 'delete-canvas-file', itemPath: '01-intro/_files/logo.png' }],
        { orphans: { canvas: [{ ...orphan, pruned: true }], local: [] } },
      ),
      {
        applied: [
          { type: 'delete-canvas-file', itemPath: '01-intro/_files/logo.png' },
        ],
        pruneCanvas: true,
      },
    ).join('\n');
    assert.doesNotMatch(landed, /Orphaned on Canvas/);
  });

  it('keeps an orphan listed when its delete failed', () => {
    // `pruned` is the planner saying it emitted the delete. A delete that then
    // failed leaves the item in the course, and dropping it from the report
    // would make the summary the thing that stops mentioning it.
    const plan = planOf(
      [
        {
          type: 'delete-canvas-item',
          itemPath: '01-intro/06-orphan.md',
          folder: '01-intro',
        },
      ],
      {
        orphans: {
          canvas: [
            {
              kind: 'item',
              moduleFolder: '01-intro',
              itemPath: '01-intro/06-orphan.md',
              title: 'Orphan',
              canvasType: 'page',
              pruned: true,
            },
          ],
          local: [],
        },
      },
    );

    const failed = buildReport(plan, { applied: [], pruneCanvas: true }).join(
      '\n',
    );
    assert.match(failed, /Orphaned on Canvas/);
    assert.match(failed, /06-orphan\.md/);

    const landed = buildReport(plan, {
      applied: [
        {
          type: 'delete-canvas-item',
          itemPath: '01-intro/06-orphan.md',
          folder: '01-intro',
        },
      ],
      pruneCanvas: true,
    }).join('\n');
    assert.doesNotMatch(landed, /Orphaned on Canvas/);
  });

  it('says so on the line when the delete was attempted and failed', () => {
    // The section closes with "each line says why", and a delete the planner
    // emitted carries no `reason` — the failure happened after planning. This
    // is the one case that would otherwise leave the footer promising a why no
    // line carries.
    const plan = planOf([{ type: 'delete-canvas-module', folder: '02-gone' }], {
      orphans: {
        canvas: [
          {
            kind: 'module',
            moduleFolder: '02-gone',
            title: 'Gone',
            canvasModuleId: 20,
            itemCount: 3,
            pruned: true,
          },
        ],
        local: [],
      },
    });

    const text = buildReport(plan, { applied: [], pruneCanvas: true }).join(
      '\n',
    );
    assert.match(text, /02-gone: module "Gone" \(3 items\)/);
    assert.match(
      text,
      /the delete was attempted and it failed; see the errors below/,
    );
  });

  it('says of an orphan that was gone already that it was', () => {
    const plan = planOf(
      [{ type: 'delete-local-item', itemPath: '01-intro/04-x.md' }],
      {
        orphans: {
          canvas: [],
          local: [
            {
              kind: 'item',
              moduleFolder: '01-intro',
              itemPath: '01-intro/04-x.md',
              canvasType: 'page',
              pruned: true,
            },
          ],
        },
      },
    );

    const text = buildReport(plan, {
      applied: [],
      kept: [
        {
          itemPath: '01-intro/04-x.md',
          why: 'its file was gone already',
          gone: true,
        },
      ],
      pruneLocal: true,
    }).join('\n');
    // Nothing under "Orphaned locally" can be done about it: no file to delete,
    // and no entry left in the sync state to take out.
    assert.doesNotMatch(text, /Orphaned locally|Or put one back|was deleted/);
    assert.match(
      text,
      /Gone on both sides .*\n {2}- 01-intro\/04-x\.md: page "[^"]*"\n {2}The run had nothing to delete for it .*put the file back from git/,
    );
  });

  it('leaves the planner\u2019s own reason for an orphan it declined to delete', () => {
    // A different fact, and the planner is the only one who knows it. It has to
    // survive untouched, and must not be joined by a failure that never
    // happened — nothing was attempted here.
    const plan = planOf([], {
      orphans: {
        canvas: [],
        local: [
          {
            kind: 'module',
            moduleFolder: '03-holding',
            title: 'Holding',
            itemCount: 2,
            pruned: false,
            reason:
              'left alone: this folder still holds local changes that need a decision first',
          },
        ],
      },
    });

    const text = buildReport(plan, { applied: [], pruneLocal: true }).join(
      '\n',
    );
    assert.match(text, /left alone: this folder still holds local changes/);
    assert.doesNotMatch(text, /attempted and it failed/);
  });

  it('counts an item as deleted when the module delete took it along', () => {
    const plan = planOf(
      [{ type: 'delete-canvas-module', folder: '01-intro' }],
      {
        orphans: {
          canvas: [
            {
              kind: 'item',
              moduleFolder: '01-intro',
              itemPath: '01-intro/06-orphan.md',
              title: 'Orphan',
              canvasType: 'page',
              pruned: true,
              coveredByModule: true,
            },
          ],
          local: [],
        },
      },
    );

    const lines = buildReport(plan, {
      applied: [{ type: 'delete-canvas-module', folder: '01-intro' }],
      pruneCanvas: true,
    });
    assert.doesNotMatch(lines.join('\n'), /Orphaned on Canvas/);
  });

  it('does not call a conflict resolved when its write failed', () => {
    const conflict = {
      kind: 'item',
      moduleFolder: '01-intro',
      itemPath: '01-intro/04-both.md',
      winner: 'canvas',
      reason: 'newest: Canvas',
      localMtimeMs: Date.parse('2026-08-19T08:00:00.000Z'),
      canvasUpdatedAt: '2026-08-19T09:00:00.000Z',
      applied: true,
    };
    const plan = planOf(
      [{ type: 'update-local-item', itemPath: '01-intro/04-both.md' }],
      { conflicts: [conflict] },
    );

    const failed = buildReport(plan, { applied: [] }).join('\n');
    assert.doesNotMatch(failed, /Conflicts resolved/);
    assert.match(failed, /04-both\.md \(conflict-unwritten\)/);
    assert.match(failed, /the write failed/);

    const landed = buildReport(plan, {
      applied: [{ type: 'update-local-item', itemPath: '01-intro/04-both.md' }],
    }).join('\n');
    assert.match(landed, /Conflicts resolved/);
    assert.doesNotMatch(landed, /conflict-unwritten/);
  });

  it('does not send the author back to sync over a write sync refused', () => {
    // The two lines are printed in the same section, one after the other, and
    // they used to contradict each other: the git-dirty entry says commit the
    // file, and the conflict entry beneath it said run `npx coursewright sync` — from
    // inside a `sync` run, over a file the same guard will refuse again.
    const itemPath = '01-intro/04-both.md';
    const plan = planOf([], {
      skipped: [
        {
          kind: 'item',
          reason: 'git-dirty',
          moduleFolder: '01-intro',
          itemPath,
          action: 'update-local-item',
          remedy: `${itemPath} has uncommitted changes; Commit or stash it.`,
        },
      ],
      conflicts: [
        {
          kind: 'item',
          moduleFolder: '01-intro',
          itemPath,
          winner: 'canvas',
          reason: 'newest: Canvas',
          localMtimeMs: Date.parse('2026-08-19T08:00:00.000Z'),
          canvasUpdatedAt: '2026-08-19T09:00:00.000Z',
          applied: false,
          refusal: 'git-dirty',
        },
      ],
    });

    const text = buildReport(plan, { applied: [] }).join('\n');
    assert.match(text, /04-both\.md \(conflict-unwritten\)/);
    assert.match(text, /the write was refused \(git-dirty\)/);
    assert.match(text, /The git-dirty line above says what to fix/);
    assert.doesNotMatch(text, /Run `npx coursewright sync` to settle it/);
  });

  it('still sends them there when the direction is what withheld it', () => {
    // The fence for the case above. A pinned run really does leave the other
    // side untouched, and `sync` really is what settles it, so that sentence
    // has to survive.
    const plan = planOf([], {
      withheld: [
        { type: 'update-local-item', itemPath: '01-intro/04-both.md' },
      ],
      conflicts: [
        {
          kind: 'item',
          moduleFolder: '01-intro',
          itemPath: '01-intro/04-both.md',
          winner: 'canvas',
          reason: 'policy canvas',
          localMtimeMs: Date.parse('2026-08-19T08:00:00.000Z'),
          canvasUpdatedAt: '2026-08-19T09:00:00.000Z',
          applied: false,
          refusal: null,
        },
      ],
    });

    const text = buildReport(plan, { applied: [] }).join('\n');
    assert.match(text, /this command does not write to the side that lost/);
    assert.match(text, /Run `npx coursewright sync` to settle it/);
  });

  it('does not call a pair adopted when the write failed', () => {
    // An adoption is an ordinary update in the summary, so the only place the
    // author could learn the claim did not land is this section.
    const adopted = {
      moduleFolder: '01-intro',
      itemPath: '01-intro/11-claimed.md',
      title: 'Claimed',
      canvasType: 'page',
      canvasId: 4242,
      moduleItemId: 97,
      direction: 'local',
      applied: true,
    };
    const plan = planOf(
      [{ type: 'update-canvas-item', itemPath: '01-intro/11-claimed.md' }],
      { adopted: [adopted] },
    );

    const failed = buildReport(plan, { applied: [] }).join('\n');
    assert.match(failed, /Adopted \(matched to something already in Canvas\)/);
    assert.match(failed, /the write failed, so nothing was claimed/);

    const landed = buildReport(plan, {
      applied: [
        { type: 'update-canvas-item', itemPath: '01-intro/11-claimed.md' },
      ],
    }).join('\n');
    assert.match(landed, /11-claimed\.md: page "Claimed"/);
    assert.doesNotMatch(landed, /the write failed/);
  });

  it('names a pair whose write never happened at all', () => {
    // The git guard, and a write the policy forbade: the pair is matched and
    // both sides are still where they were, which is not an adoption.
    const plan = planOf([], {
      adopted: [
        {
          moduleFolder: '01-intro',
          itemPath: '01-intro/11-claimed.md',
          title: 'Claimed',
          canvasType: 'page',
          canvasId: 4242,
          moduleItemId: 97,
          direction: 'canvas',
          applied: false,
        },
      ],
    });

    const text = buildReport(plan, { applied: [] }).join('\n');
    assert.match(text, /11-claimed\.md: page "Claimed"/);
    assert.match(text, /nothing was written, so the two are still unlinked/);
  });

  it('does not call a module reordered when the reorder was withheld', () => {
    // A pinned run writes to one side only, so the reorder the losing side
    // needed is recorded in `withheld` and never runs. Printing "took the
    // Canvas order" over files that are exactly as they were describes a course
    // that does not exist.
    const plan = planOf([], {
      withheld: [{ type: 'reorder-local-module', folder: '01-intro' }],
      ordering: [
        {
          folder: '01-intro',
          winner: 'canvas',
          skipped: false,
          reason: 'only this side reordered',
          applied: false,
        },
      ],
    });

    const text = buildReport(plan, { applied: [] }).join('\n');
    assert.doesNotMatch(text, /took the Canvas order/);
    assert.match(text, /would have taken the Canvas order/);
    assert.match(text, /this command does not write to the local files/);
  });

  it('says the reorder failed when it was attempted and did not land', () => {
    // The planner sets `applied` when it *emits* the reorder, so a failed one
    // is indistinguishable from a withheld one without the applied list — and
    // the two want opposite things from the author.
    const plan = planOf(
      [{ type: 'reorder-canvas-module', folder: '01-intro' }],
      {
        ordering: [
          {
            folder: '01-intro',
            winner: 'local',
            skipped: false,
            reason: 'policy local',
            applied: true,
          },
        ],
      },
    );

    const failed = buildReport(plan, { applied: [] }).join('\n');
    assert.match(failed, /would have taken the local order \(policy local\)/);
    assert.match(failed, /the write failed, so both sides are as they were/);
    assert.doesNotMatch(failed, /does not write to/);

    const landed = buildReport(plan, {
      applied: [{ type: 'reorder-canvas-module', folder: '01-intro' }],
    });
    assert.deepEqual(landed.slice(-2), [
      'Ordering',
      '  - 01-intro: took the local order: policy local.',
    ]);
  });

  it('reads a reorder as taken in a preview, where nothing has run', () => {
    // No applied list means nothing was executed, so the planner's flag is all
    // there is to go on — which is what `--dry-run` and `status` both want.
    const plan = planOf(
      [{ type: 'reorder-canvas-module', folder: '01-intro' }],
      {
        ordering: [
          {
            folder: '01-intro',
            winner: 'local',
            skipped: false,
            reason: 'policy local',
            applied: true,
          },
        ],
      },
    );

    assert.deepEqual(buildReport(plan).slice(-2), [
      'Ordering',
      '  - 01-intro: took the local order: policy local.',
    ]);
  });

  it('leaves an ordering entry the planner skipped exactly as it was', () => {
    // A third thing again: nothing was decided, so there is no write that could
    // have landed, and the entry carries no `applied` for one.
    const plan = planOf([], {
      ordering: [
        {
          folder: '02-next',
          winner: null,
          skipped: true,
          reason: 'both sides reordered and neither was chosen',
          local: ['02-next/01-a.md', '02-next/02-b.md'],
          canvas: ['02-next/02-b.md', '02-next/01-a.md'],
        },
      ],
    });

    const text = buildReport(plan, { applied: [] }).join('\n');
    assert.match(text, /02-next: left as it is: both sides reordered/);
    assert.match(text, /here: {3}02-next\/01-a\.md \u2192 02-next\/02-b\.md/);
    assert.doesNotMatch(text, /would have taken/);
  });

  it('names a conflict the command was never allowed to write', () => {
    // `push` and `pull` pin a direction, so the losing side's write is withheld
    // rather than failed. Different cause, same duty not to call it resolved.
    const plan = planOf([], {
      conflicts: [
        {
          kind: 'item',
          moduleFolder: '01-intro',
          itemPath: '01-intro/04-both.md',
          winner: 'canvas',
          reason: 'policy canvas',
          applied: false,
        },
      ],
    });
    const text = buildReport(plan, { applied: [] }).join('\n');
    assert.match(text, /does not write to the side that lost/);
  });
});
