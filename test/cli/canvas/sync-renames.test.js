const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const log = require('../../../cli/logger');
const { applyRenames } = require('../../../cli/course-changes');
const {
  dropRowsRenumberedOver,
  recordRenames,
  syncStateListener,
} = require('../../../cli/canvas/sync-renames');
const syncState = require('../../../lib/sync/state');
const {
  attachSyncStateListener,
} = require('../../helpers/sync-state-listener');

// `applyRenames` is core and hears about the sync state only through the
// listener the Canvas module attaches when the CLI starts.
attachSyncStateListener();

/**
 * Every renaming command ends in `recordRenames`, handing it the batches it has
 * just applied to disk. These tests build each command's batch by hand — the
 * commands themselves resolve `course/` and `.canvas-sync.json` from the
 * project root, which a test cannot move — so what is pinned here is the shape
 * each of them passes and what the state looks like afterwards.
 */
describe('recordRenames', () => {
  let root;
  let courseDir;
  let file;

  /** A page row carrying everything a sync writes onto one. */
  function pageRow(canvasId, slug) {
    return {
      canvas_type: 'page',
      canvas_id: canvasId,
      page_url: slug,
      module_item_id: canvasId + 1000,
      local_hash: `local-${canvasId}`,
      canvas_hash: `canvas-${canvasId}`,
      canvas_updated_at: '2026-08-19T09:59:00.000Z',
      synced_at: '2026-08-19T10:00:00.000Z',
    };
  }

  /** Write a state holding the given modules, each `{folder: {id, items}}`. */
  function writeState(modules) {
    const state = {
      schema_version: 4,
      canvas_base_url: '',
      course_id: 0,
      modules: {},
      icons: {},
      files: {},
    };
    for (const [folder, { id, items = {}, files = {} }] of Object.entries(
      modules,
    )) {
      state.modules[folder] = {
        canvas_module_id: id,
        item_order: Object.keys(items),
        items,
      };
      Object.assign(state.files, files);
    }
    fs.writeFileSync(file, JSON.stringify(state, null, 2) + '\n', 'utf8');
    return state;
  }

  function readState() {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  const at = (...parts) => path.join(courseDir, ...parts);

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-renames-'));
    courseDir = path.join(root, 'course');
    file = path.join(root, '.canvas-sync.json');
    fs.mkdirSync(courseDir, { recursive: true });
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const opts = () => ({ courseDir, file });

  it('carries a renamed item to its new path, ids and fingerprints intact', () => {
    // rename-item: one entry, one directory.
    writeState({
      '01-mod': {
        id: 100,
        items: { '01-mod/01-welcome.md': pageRow(1234, 'w') },
      },
    });

    const moved = recordRenames(
      [
        {
          fromDir: at('01-mod'),
          renames: [{ from: '01-welcome.md', to: '01-hello.md' }],
        },
      ],
      opts(),
    );

    assert.equal(moved, 1);
    const items = readState().modules['01-mod'].items;
    assert.deepEqual(items['01-mod/01-hello.md'], pageRow(1234, 'w'));
    assert.equal(items['01-mod/01-welcome.md'], undefined);
  });

  it("carries a renumbered batch that shifts files into each other's slots", () => {
    // delete-item, merge-items, move-item, split-item, new-item: whatever
    // renumberSequential / renumberUp / reorder just did to one directory.
    writeState({
      '01-mod': {
        id: 100,
        items: {
          '01-mod/02-b.md': pageRow(2, 'b'),
          '01-mod/03-c.md': pageRow(3, 'c'),
          '01-mod/04-d.md': pageRow(4, 'd'),
        },
      },
    });

    const moved = recordRenames(
      [
        {
          fromDir: at('01-mod'),
          renames: [
            { from: '02-b.md', to: '01-b.md' },
            { from: '03-c.md', to: '02-c.md' },
            { from: '04-d.md', to: '03-d.md' },
          ],
        },
      ],
      opts(),
    );

    assert.equal(moved, 3);
    const items = readState().modules['01-mod'].items;
    assert.deepEqual(Object.keys(items), [
      '01-mod/01-b.md',
      '01-mod/02-c.md',
      '01-mod/03-d.md',
    ]);
    assert.equal(items['01-mod/01-b.md'].canvas_id, 2);
    assert.equal(items['01-mod/03-d.md'].canvas_id, 4);
  });

  it('carries an item into another module, in the order the move happened', () => {
    // movetomodule-item: make room at the destination, move the file, close
    // the gap at the source — three batches, one command, one write.
    writeState({
      '01-mod': {
        id: 100,
        items: {
          '01-mod/01-stay.md': pageRow(1, 'stay'),
          '01-mod/02-go.md': pageRow(2, 'go'),
        },
      },
      '02-mod': {
        id: 200,
        items: { '02-mod/01-there.md': pageRow(3, 'there') },
      },
    });

    const moved = recordRenames(
      [
        {
          fromDir: at('02-mod'),
          renames: [{ from: '01-there.md', to: '02-there.md' }],
        },
        {
          fromDir: at('01-mod'),
          toDir: at('02-mod'),
          renames: [{ from: '02-go.md', to: '01-go.md' }],
        },
        {
          fromDir: at('01-mod'),
          renames: [{ from: '01-stay.md', to: '01-stay.md' }],
        },
      ],
      opts(),
    );

    assert.equal(moved, 2);
    const state = readState();
    assert.deepEqual(Object.keys(state.modules['01-mod'].items), [
      '01-mod/01-stay.md',
    ]);
    assert.deepEqual(state.modules['01-mod'].item_order, ['01-mod/01-stay.md']);
    assert.equal(state.modules['02-mod'].items['02-mod/01-go.md'].canvas_id, 2);
    assert.equal(
      state.modules['02-mod'].items['02-mod/02-there.md'].canvas_id,
      3,
    );
  });

  it('carries a renamed module, its items and its _files/ rows', () => {
    // rename-module: one folder directly under course/.
    writeState({
      '01-intro': {
        id: 100,
        items: { '01-intro/01-a.md': pageRow(1, 'a') },
        files: { '01-intro/_files/one.png': { canvas_file_id: 501 } },
      },
    });

    const moved = recordRenames(
      [
        {
          fromDir: courseDir,
          renames: [{ from: '01-intro', to: '01-introduction' }],
        },
      ],
      opts(),
    );

    assert.equal(moved, 1);
    const state = readState();
    assert.equal(state.modules['01-intro'], undefined);
    assert.equal(state.modules['01-introduction'].canvas_module_id, 100);
    assert.ok(
      state.modules['01-introduction'].items['01-introduction/01-a.md'],
    );
    assert.ok(state.files['01-introduction/_files/one.png']);
  });

  describe('with a create that got no answer', () => {
    // The mark is by the folder of the module or the path of the item, and is
    // all the state has of one that has no row.
    const withCreates = (modules, marks) => {
      const state = writeState(modules);
      state.unanswered_creates = marks;
      fs.writeFileSync(file, JSON.stringify(state));
    };
    const ONE = {
      '01-intro': { id: 100, items: { '01-intro/01-a.md': pageRow(1, 'a') } },
    };

    it('carries it with an item that has no row, and with one that has', () => {
      withCreates(ONE, {
        '01-intro/01-a.md': true,
        '01-intro/02-link.md': true,
      });
      const moved = recordRenames(
        [
          {
            fromDir: at('01-intro'),
            renames: [
              { from: '02-link.md', to: '03-link.md' },
              { from: '01-a.md', to: '02-a.md' },
            ],
          },
        ],
        opts(),
      );
      assert.ok(moved > 0);
      assert.deepEqual(readState().unanswered_creates, {
        '01-intro/02-a.md': true,
        '01-intro/03-link.md': true,
      });
    });

    it('carries it with a module that has a row, and with one that has none', () => {
      withCreates(ONE, {
        '01-intro/02-link.md': true,
        '02-new': true,
        '03-other': true,
      });
      recordRenames(
        [
          {
            fromDir: courseDir,
            renames: [
              { from: '01-intro', to: '02-intro' },
              { from: '02-new', to: '03-new' },
              { from: '03-other', to: '01-other' },
            ],
          },
        ],
        opts(),
      );
      assert.deepEqual(readState().unanswered_creates, {
        '02-intro/02-link.md': true,
        '03-new': true,
        '01-other': true,
      });
    });
  });

  describe('with an upload that got no answer', () => {
    // The mark is by the path of the binary and has the place it was sent to.
    const place = (name, folder) => ({ name, folder });
    const withMarks = (modules, marks) => {
      const state = writeState(modules);
      state.unanswered_uploads = marks;
      fs.writeFileSync(file, JSON.stringify(state));
    };
    const TWO = {
      '01-intro': { id: 100, items: { '01-intro/01-a.md': pageRow(1, 'a') } },
      '02-setup': { id: 200, items: { '02-setup/01-b.md': pageRow(2, 'b') } },
    };
    const KEY = place('key.pdf', '01-intro/_files');

    it('carries it with a renamed module, and keeps the place', () => {
      withMarks(TWO, { '01-intro/_files/key.pdf': KEY });
      recordRenames(
        [{ fromDir: courseDir, renames: [{ from: '01-intro', to: '01-in' }] }],
        opts(),
      );
      assert.deepEqual(readState().unanswered_uploads, {
        '01-in/_files/key.pdf': KEY,
      });
    });

    // `locked_places`: what goes up at that path is to be locked.
    it('carries the place of a file somebody locked the same way', () => {
      const state = writeState(TWO);
      state.locked_places = { '01-intro/_files/key.pdf': 'key.pdf' };
      fs.writeFileSync(file, JSON.stringify(state));
      recordRenames(
        [{ fromDir: courseDir, renames: [{ from: '01-intro', to: '01-in' }] }],
        opts(),
      );
      assert.deepEqual(readState().locked_places, {
        '01-in/_files/key.pdf': 'key.pdf',
      });
    });

    it('carries it past the one of a module that changes places with it', () => {
      const other = place('key.pdf', '02-setup/_files');
      withMarks(TWO, {
        '01-intro/_files/key.pdf': KEY,
        '02-setup/_files/key.pdf': other,
      });
      recordRenames(
        [
          {
            fromDir: courseDir,
            renames: [
              { from: '02-setup', to: '01-setup' },
              { from: '01-intro', to: '02-intro' },
            ],
          },
        ],
        opts(),
      );
      assert.deepEqual(readState().unanswered_uploads, {
        '02-intro/_files/key.pdf': KEY,
        '01-setup/_files/key.pdf': other,
      });
    });

    it('carries it with a file whose item has no row yet', () => {
      // rename-item and move-item: the run ended before the item was made, so
      // the mark is all the state has of it.
      withMarks(TWO, {
        '01-intro/02-key.pdf': place('02-key.pdf', '01-intro'),
      });
      const moved = recordRenames(
        [
          {
            fromDir: at('01-intro'),
            renames: [{ from: '02-key.pdf', to: '03-answers.pdf' }],
          },
        ],
        opts(),
      );
      assert.equal(moved, 1);
      assert.deepEqual(readState().unanswered_uploads, {
        '01-intro/03-answers.pdf': place('02-key.pdf', '01-intro'),
      });
    });

    it('carries it with a binary that goes to another module', () => {
      // movetomodule-item: the wrapper, then the binary `carry-assets` moves.
      withMarks(TWO, { '01-intro/_files/key.pdf': KEY });
      recordRenames(
        [
          {
            fromDir: at('01-intro'),
            toDir: at('02-setup'),
            renames: [{ from: '02-key.md', to: '02-key.md' }],
          },
          {
            fromDir: at('01-intro'),
            toDir: at('02-setup'),
            renames: [{ from: '_files/key.pdf', to: '_files/key.pdf' }],
          },
        ],
        opts(),
      );
      assert.deepEqual(readState().unanswered_uploads, {
        '02-setup/_files/key.pdf': KEY,
      });
    });

    it('keeps the form of an accent the file has', () => {
      const loose = '01-cafe\u0301';
      withMarks(
        { '01-caf\u00e9': { id: 100 } },
        { '01-caf\u00e9/_files/cle\u0301.pdf': KEY },
      );
      recordRenames(
        [
          {
            fromDir: courseDir,
            renames: [{ from: loose, to: '02-cafe\u0301' }],
          },
        ],
        opts(),
      );
      assert.deepEqual(readState().unanswered_uploads, {
        '02-caf\u00e9/_files/cl\u00e9.pdf': KEY,
      });
    });

    it('loses neither where one would land on another', () => {
      const other = place('key.pdf', '02-setup/_files');
      withMarks(TWO, {
        '01-intro/_files/key.pdf': KEY,
        '02-setup/_files/key.pdf': other,
      });
      recordRenames(
        [
          {
            fromDir: at('01-intro'),
            toDir: at('02-setup'),
            renames: [{ from: '_files/key.pdf', to: '_files/key.pdf' }],
          },
        ],
        opts(),
      );
      assert.deepEqual(readState().unanswered_uploads, {
        '01-intro/_files/key.pdf': KEY,
        '02-setup/_files/key.pdf': other,
      });
    });
  });

  it('carries reordered modules past each other', () => {
    // move-module, and delete-module's gap-closing renumber.
    writeState({
      '01-intro': { id: 100, items: { '01-intro/01-a.md': pageRow(1, 'a') } },
      '02-setup': { id: 200, items: { '02-setup/01-b.md': pageRow(2, 'b') } },
    });

    const moved = recordRenames(
      [
        {
          fromDir: courseDir,
          renames: [
            { from: '02-setup', to: '01-setup' },
            { from: '01-intro', to: '02-intro' },
          ],
        },
      ],
      opts(),
    );

    assert.equal(moved, 2);
    const state = readState();
    assert.equal(state.modules['01-setup'].canvas_module_id, 200);
    assert.equal(state.modules['02-intro'].canvas_module_id, 100);
    assert.ok(state.modules['02-intro'].items['02-intro/01-a.md']);
  });

  it('carries everything under a renamed subsection folder', () => {
    writeState({
      '01-mod': {
        id: 100,
        items: { '01-mod/01-sub/01-a.md': pageRow(1, 'a') },
        files: { '01-mod/01-sub/_files/x.png': { canvas_file_id: 7 } },
      },
    });

    recordRenames(
      [{ fromDir: at('01-mod'), renames: [{ from: '01-sub', to: '02-sub' }] }],
      opts(),
    );

    const state = readState();
    assert.ok(state.modules['01-mod'].items['01-mod/02-sub/01-a.md']);
    assert.ok(state.files['01-mod/02-sub/_files/x.png']);
  });

  it('changes nothing for a file the state never knew, and does not throw', () => {
    writeState({
      '01-mod': { id: 100, items: { '01-mod/01-a.md': pageRow(1, 'a') } },
    });
    const before = fs.readFileSync(file, 'utf8');

    const moved = recordRenames(
      [
        {
          fromDir: at('01-mod'),
          renames: [{ from: '09-untracked.md', to: '08-untracked.md' }],
        },
      ],
      opts(),
    );

    assert.equal(moved, 0);
    assert.equal(
      fs.readFileSync(file, 'utf8'),
      before,
      'a batch that moved nothing does not rewrite the file either',
    );
  });

  it('does nothing on a course that has never been synced', () => {
    const moved = recordRenames(
      [{ fromDir: at('01-mod'), renames: [{ from: 'a.md', to: 'b.md' }] }],
      opts(),
    );

    assert.equal(moved, 0);
    assert.equal(fs.existsSync(file), false, 'and writes no sync state');
  });

  it('does nothing for an empty or absent batch list', () => {
    writeState({ '01-mod': { id: 100 } });
    assert.equal(recordRenames([], opts()), 0);
    assert.equal(recordRenames(undefined, opts()), 0);
    assert.equal(
      recordRenames([{ fromDir: at('01-mod'), renames: [] }], opts()),
      0,
    );
  });

  it('edits a state handed in, in place, and leaves the saving to the caller', () => {
    // delete-module: it holds the state it loaded before deleting anything,
    // and writes it once at the end.
    const state = writeState({
      '02-mod': { id: 200, items: { '02-mod/01-a.md': pageRow(1, 'a') } },
    });
    const before = fs.readFileSync(file, 'utf8');

    const moved = recordRenames(
      [{ fromDir: courseDir, renames: [{ from: '02-mod', to: '01-mod' }] }],
      { ...opts(), state },
    );

    assert.equal(moved, 1);
    assert.equal(state.modules['01-mod'].canvas_module_id, 200);
    assert.ok(state.modules['01-mod'].items['01-mod/01-a.md']);
    assert.equal(state.modules['02-mod'], undefined);
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'nothing written');
  });
});

describe('applyRenames', () => {
  let root;
  let courseDir;
  let file;
  const at = (...parts) => path.join(courseDir, ...parts);

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-renames-'));
    courseDir = path.join(root, 'course');
    file = path.join(root, '.canvas-sync.json');
    fs.mkdirSync(at('01-mod'), { recursive: true });
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('carries one batch into the state it was pointed at and the links under courseDir', async () => {
    fs.writeFileSync(at('01-mod', '02-new.md'), 'Renamed.\n', 'utf8');
    fs.writeFileSync(at('index.md'), 'See [it](01-mod/02-old.md).\n', 'utf8');
    fs.writeFileSync(
      file,
      JSON.stringify({
        schema_version: 4,
        canvas_base_url: '',
        course_id: 0,
        modules: {
          '01-mod': {
            canvas_module_id: 100,
            item_order: ['01-mod/02-old.md'],
            items: {
              '01-mod/02-old.md': { canvas_type: 'page', canvas_id: 7 },
            },
          },
        },
        icons: {},
        files: {},
      }) + '\n',
      'utf8',
    );
    const lines = [];
    const info = log.info;
    log.info = (line) => lines.push(line);
    let result;
    try {
      result = await applyRenames(
        [
          {
            fromDir: at('01-mod'),
            renames: [{ from: '02-old.md', to: '02-new.md' }],
          },
        ],
        { courseDir, file },
      );
    } finally {
      log.info = info;
    }

    assert.deepEqual(result, { moved: 1, relinked: ['course/index.md'] });
    const items = JSON.parse(fs.readFileSync(file, 'utf8')).modules['01-mod']
      .items;
    assert.equal(items['01-mod/02-new.md'].canvas_id, 7);
    assert.equal(
      fs.readFileSync(at('index.md'), 'utf8'),
      'See [it](01-mod/02-new.md).\n',
    );
    assert.deepEqual(lines, ['[relink] course/index.md: 1 link']);
  });

  it('relinks without a state file, and creates none', async () => {
    fs.writeFileSync(at('01-mod', '01-b.md'), 'B.\n', 'utf8');
    fs.writeFileSync(at('01-mod', '02-c.md'), '[b](01-a.md)\n', 'utf8');
    const info = log.info;
    log.info = () => {};
    let result;
    try {
      result = await applyRenames(
        [
          {
            fromDir: at('01-mod'),
            renames: [{ from: '01-a.md', to: '01-b.md' }],
          },
        ],
        { courseDir, file },
      );
    } finally {
      log.info = info;
    }

    assert.equal(result.moved, 0);
    assert.deepEqual(result.relinked, ['course/01-mod/02-c.md']);
    assert.equal(
      fs.readFileSync(at('01-mod', '02-c.md'), 'utf8'),
      '[b](01-b.md)\n',
    );
    assert.equal(fs.existsSync(file), false);
  });
});

describe('the commands that rename', () => {
  // A rename that does not reach the sync state leaves a row addressing a file
  // that is gone: the next push reads it as a deletion at the old path and a
  // create at the new one, and one that does not reach the links leaves every
  // page that pointed at it pointing at nothing. Six commands rename directly,
  // and the rest do it through a renumber as a side effect of creating,
  // deleting, merging or splitting — so the check is on all of them, and on
  // the one entry point that does both halves: a command calling
  // `recordRenames` itself would get the state right and the links wrong.
  const callers = [
    'move-item.js',
    'rename-item.js',
    'movetomodule-item.js',
    'move-module.js',
    'rename-module.js',
    'delete-item.js',
    'merge-items.js',
    'split-item.js',
    'new-item.js',
    'new-module.js',
    'delete-module.js',
  ];

  for (const caller of callers) {
    it(`${caller} carries its renames into the sync state and the links`, () => {
      const source = fs.readFileSync(
        path.join(__dirname, '..', '..', '..', 'cli', caller),
        'utf8',
      );
      assert.match(source, /require\('\.\/course-changes'\)/);
      assert.match(source, /await applyRenames\(/);
      assert.doesNotMatch(source, /recordRenames\(/);
      // The sync state is the Canvas listener's to write: a command that
      // wrote it too would make two writes of one change.
      assert.doesNotMatch(source, /require\([^)]*lib\/sync\//);
      assert.doesNotMatch(source, /dropRowsRenumberedOver\(/);
    });
  }

  for (const caller of [
    'delete-item.js',
    'delete-module.js',
    'merge-items.js',
  ]) {
    it(`${caller} names what it deleted in the batch it hands applyRenames`, () => {
      // The listener can only drop the row a renumber slid a sibling onto when
      // the batch says which entry went.
      const source = fs.readFileSync(
        path.join(__dirname, '..', '..', '..', 'cli', caller),
        'utf8',
      );
      assert.match(source, /deleted: /);
    });
  }
});

describe('the sync state listener', () => {
  let root;
  let courseDir;
  let file;
  const at = (...parts) => path.join(courseDir, ...parts);

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'state-listener-'));
    courseDir = path.join(root, 'course');
    file = path.join(root, '.canvas-sync.json');
    fs.mkdirSync(courseDir, { recursive: true });
  });

  afterEach(() => {
    mock.restoreAll();
    fs.rmSync(root, { recursive: true, force: true });
  });

  function writeState(modules) {
    fs.writeFileSync(
      file,
      JSON.stringify({
        schema_version: 4,
        canvas_base_url: '',
        course_id: 0,
        modules,
        icons: {},
        files: {},
      }) + '\n',
      'utf8',
    );
  }

  it('drops the row renumbered over, then renames, and writes once', () => {
    // delete-module of `01-intro` with `02-intro` behind it: the renumber
    // slides `02-intro` onto the deleted folder's name. The deleted row gives
    // way first, the survivor's row follows its folder, and the state is
    // written once for the whole command, as delete-module always did.
    writeState({
      '01-intro': {
        canvas_module_id: 100,
        item_order: [],
        items: {},
      },
      '02-intro': {
        canvas_module_id: 200,
        item_order: ['02-intro/01-a.md'],
        items: { '02-intro/01-a.md': { canvas_type: 'page', canvas_id: 7 } },
      },
    });
    const saves = mock.method(syncState, 'saveState');
    const error = mock.method(log, 'error', () => {});

    const moved = syncStateListener.renamed({
      batches: [
        {
          fromDir: courseDir,
          deleted: '01-intro',
          renames: [{ from: '02-intro', to: '01-intro' }],
        },
      ],
      courseDir,
      tag: 'delete-module',
      file,
    });

    assert.equal(moved, 1);
    assert.equal(saves.mock.callCount(), 1, 'one write per command');
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(state.modules['01-intro'].canvas_module_id, 200);
    assert.equal(state.modules['02-intro'], undefined);
    assert.equal(
      state.modules['01-intro'].items['01-intro/01-a.md'].canvas_id,
      7,
    );
    assert.ok(
      error.mock.calls.some((call) =>
        /\[delete-module\] Renumbering moved 02-intro onto 01-intro/.test(
          call.arguments[0],
        ),
      ),
    );
  });

  it('loads nothing and writes nothing when no batch renamed anything', () => {
    // A file it cannot read would refuse the command if it were loaded.
    fs.writeFileSync(file, '{ not json', 'utf8');
    const saves = mock.method(syncState, 'saveState');
    const moved = syncStateListener.renamed({
      batches: [{ fromDir: at('01-mod'), deleted: '01-a.md', renames: [] }],
      courseDir,
      tag: 'delete-item',
      file,
    });
    assert.equal(moved, 0);
    assert.equal(saves.mock.callCount(), 0);
  });

  it('writes nothing when the course has never been synced', () => {
    const saves = mock.method(syncState, 'saveState');
    const moved = syncStateListener.renamed({
      batches: [
        {
          fromDir: at('01-mod'),
          renames: [{ from: '01-a.md', to: '01-b.md' }],
        },
      ],
      courseDir,
      tag: 'rename-item',
      file,
    });
    assert.equal(moved, 0);
    assert.equal(saves.mock.callCount(), 0);
    assert.equal(fs.existsSync(file), false);
  });
});

/**
 * The one place in this repository that drops a base row while the Canvas
 * object behind it is still live. It exists because a renumber can slide a
 * sibling onto the exact path a command has just deleted, and the state keys
 * one row per path: without this, `renamePaths` refuses the move, rolls the
 * mover back, and the two swap Canvas ids in silence.
 */
describe('dropRowsRenumberedOver', () => {
  let root;
  let courseDir;
  let file;
  let warned;
  let errored;
  let realWarn;
  let realError;

  function pageRow(canvasId, title) {
    return {
      canvas_type: 'page',
      canvas_id: canvasId,
      page_url: `p${canvasId}`,
      module_item_id: canvasId + 1000,
      title,
      local_hash: `local-${canvasId}`,
      canvas_hash: `canvas-${canvasId}`,
    };
  }

  function writeState(modules, files = {}) {
    const state = {
      schema_version: 4,
      canvas_base_url: '',
      course_id: 0,
      modules: {},
      icons: {},
      files,
    };
    for (const [folder, { id, name, items = {} }] of Object.entries(modules)) {
      state.modules[folder] = {
        canvas_module_id: id,
        name,
        item_order: Object.keys(items),
        items,
      };
    }
    fs.writeFileSync(file, JSON.stringify(state, null, 2) + '\n', 'utf8');
    return state;
  }

  const readState = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const at = (...parts) => path.join(courseDir, ...parts);
  const opts = () => ({ courseDir, file, tag: 'delete-item' });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'drop-rows-'));
    courseDir = path.join(root, 'course');
    file = path.join(root, '.canvas-sync.json');
    fs.mkdirSync(courseDir, { recursive: true });
    warned = [];
    errored = [];
    // The logger, not console: what this pins is which of its sinks each line
    // goes through, because that is what decides whether `--quiet` keeps it.
    // A console swap would pass either way. Both are captured, so a line that
    // changes channel fails a test rather than quietly moving.
    realWarn = log.warn;
    realError = log.error;
    log.warn = (...args) => warned.push(args.join(' '));
    log.error = (...args) => errored.push(args.join(' '));
  });

  afterEach(() => {
    log.warn = realWarn;
    log.error = realError;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('leaves everything alone when no rename lands on the deleted entry', () => {
    // The overwhelmingly common case: the renumber shifts siblings whose slugs
    // differ, so nothing wants the dead path. A command that dropped a row here
    // would undo the whole point of keeping it.
    writeState({
      '01-mod': {
        id: 100,
        items: {
          '01-mod/01-welcome.md': pageRow(501, 'Welcome'),
          '01-mod/02-alerts.md': pageRow(502, 'Alerts'),
        },
      },
    });
    const before = fs.readFileSync(file, 'utf8');

    const stranded = dropRowsRenumberedOver(
      [
        {
          fromDir: at('01-mod'),
          deleted: '02-alerts.md',
          renames: [{ from: '03-loops.md', to: '02-loops.md' }],
        },
      ],
      opts(),
    );

    assert.deepEqual(stranded, []);
    assert.deepEqual(warned, [], 'and it says nothing, because nothing went');
    assert.deepEqual(errored, [], 'on either channel');
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  });

  it('drops the row a rename is about to land on, and names what it stranded', () => {
    writeState({
      '01-mod': {
        id: 100,
        items: {
          '01-mod/02-alerts.md': pageRow(502, 'Alerts'),
          '01-mod/03-alerts.md': pageRow(604, 'More alerts'),
        },
      },
    });

    const stranded = dropRowsRenumberedOver(
      [
        {
          fromDir: at('01-mod'),
          deleted: '02-alerts.md',
          renames: [{ from: '03-alerts.md', to: '02-alerts.md' }],
        },
      ],
      opts(),
    );

    assert.deepEqual(stranded, [
      '01-mod/02-alerts.md: page "Alerts" (Canvas id 502)',
    ]);
    assert.deepEqual(Object.keys(readState().modules['01-mod'].items), [
      '01-mod/03-alerts.md',
    ]);
    assert.deepEqual(readState().modules['01-mod'].item_order, [
      '01-mod/03-alerts.md',
    ]);
    // Silence is the failure mode here: the row is gone and the Canvas page is
    // still live, so an author who is not told can never find it again. Which
    // is why the whole block goes out on the error channel — `--quiet` closes
    // the warning one, and this listing is the only record of page 502 left.
    const said = errored.join('\n');
    assert.match(said, /Renumbering moved 03-alerts\.md onto 02-alerts\.md/);
    assert.match(said, /Delete them in Canvas by hand/);
    assert.match(said, /page "Alerts" \(Canvas id 502\)/);
    assert.deepEqual(warned, [], 'and nothing about it is left where it drops');
  });

  it('takes a deleted subsection whole, header row included', () => {
    writeState({
      '01-mod': {
        id: 100,
        items: {
          '01-mod/02-deep': {
            canvas_type: 'sub_header',
            module_item_id: 93,
            title: 'Deep',
          },
          '01-mod/02-deep/01-one.md': pageRow(601, 'One'),
        },
      },
    });

    const stranded = dropRowsRenumberedOver(
      [
        {
          fromDir: at('01-mod'),
          deleted: '02-deep',
          renames: [{ from: '03-deep', to: '02-deep' }],
        },
      ],
      opts(),
    );

    assert.deepEqual(stranded, [
      '01-mod/02-deep: sub_header "Deep" (Canvas module item 93)',
      '01-mod/02-deep/01-one.md: page "One" (Canvas id 601)',
    ]);
    assert.deepEqual(Object.keys(readState().modules['01-mod'].items), []);
  });

  it('takes a module with its items and its embedded-file rows', () => {
    // `deleteModule` deliberately leaves `state.files` alone. Here they have to
    // go too: the folder name is about to belong to another module, and
    // `renameFolder` rebuilds `state.files` as a flat map with no collision
    // check, so a row left behind would be overwritten without a word.
    writeState(
      {
        '01-intro': {
          id: 10,
          name: 'Intro',
          items: { '01-intro/01-welcome.md': pageRow(501, 'Welcome') },
        },
      },
      {
        '01-intro/_files/diagram.png': { canvas_file_id: 555 },
        '02-intro/_files/diagram.png': { canvas_file_id: 777 },
      },
    );

    const stranded = dropRowsRenumberedOver(
      [
        {
          fromDir: courseDir,
          deleted: '01-intro',
          renames: [{ from: '02-intro', to: '01-intro' }],
        },
      ],
      { ...opts(), tag: 'delete-module' },
    );

    assert.deepEqual(stranded, [
      '01-intro: module "Intro" (Canvas module id 10)',
      '01-intro/01-welcome.md: page "Welcome" (Canvas id 501)',
      '01-intro/_files/diagram.png: embedded file (Canvas file id 555)',
    ]);
    const after = readState();
    assert.deepEqual(Object.keys(after.modules), []);
    assert.deepEqual(
      Object.keys(after.files),
      ['02-intro/_files/diagram.png'],
      "the arriving module's own binary must survive to be re-keyed",
    );
  });

  it('says nothing about a row that was never pushed, but still clears it', () => {
    // A row with no Canvas id strands nothing — there is no object out there to
    // go and delete — so warning about it would be noise. It still has to go, or
    // the rename it blocks is refused all the same. The row it gave up is still
    // worth a word, and that word is a warning: nothing survived this that
    // `--quiet` would have to carry.
    writeState({
      '01-mod': {
        id: 100,
        items: { '01-mod/02-draft.md': { canvas_type: 'page' } },
      },
    });

    const stranded = dropRowsRenumberedOver(
      [
        {
          fromDir: at('01-mod'),
          deleted: '02-draft.md',
          renames: [{ from: '03-draft.md', to: '02-draft.md' }],
        },
      ],
      opts(),
    );

    assert.deepEqual(stranded, []);
    assert.deepEqual(Object.keys(readState().modules['01-mod'].items), []);
    assert.doesNotMatch(warned.join('\n'), /Delete them in Canvas/);
    assert.match(warned.join('\n'), /the deleted one gave way/);
    assert.deepEqual(errored, [], 'and nothing is raised to the error channel');
  });

  it('does not invent a sync state for a course nobody has pushed', () => {
    const stranded = dropRowsRenumberedOver(
      [
        {
          fromDir: at('01-mod'),
          deleted: '02-alerts.md',
          renames: [{ from: '03-alerts.md', to: '02-alerts.md' }],
        },
      ],
      opts(),
    );

    assert.deepEqual(stranded, []);
    assert.equal(fs.existsSync(file), false);
  });

  it('edits a handed-in state in place and leaves the writing to its caller', () => {
    // `cli/delete-module.js` holds the state from before the first question and
    // saves once at the end. A save here would land under that one and be lost.
    const state = writeState({
      '01-intro': {
        id: 10,
        name: 'Intro',
        items: { '01-intro/01-welcome.md': pageRow(501, 'Welcome') },
      },
    });
    const onDisk = fs.readFileSync(file, 'utf8');

    const stranded = dropRowsRenumberedOver(
      [
        {
          fromDir: courseDir,
          deleted: '01-intro',
          renames: [{ from: '02-intro', to: '01-intro' }],
        },
      ],
      { ...opts(), state, tag: 'delete-module' },
    );

    assert.equal(stranded.length, 2);
    assert.deepEqual(Object.keys(state.modules), [], 'edited in place');
    assert.equal(
      fs.readFileSync(file, 'utf8'),
      onDisk,
      'and not written: the caller owns the one save',
    );
  });
});
