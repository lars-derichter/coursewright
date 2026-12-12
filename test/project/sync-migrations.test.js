const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * The migrations table of `.canvas-sync.json` (`lib/project/sync-file.js`),
 * proved with a migration that exists only here: schema 3 with its rows under
 * `entries` becomes schema 4 with them under `items`. Nothing in the package
 * registers a migration while 4 is current.
 */

const {
  SCHEMA_VERSION,
  migrateSyncFile,
  readSyncFile,
  registerMigration,
} = require('../../lib/project/sync-file');
const { loadState, saveState } = require('../../lib/sync/state');
const { RefusalError } = require('../../lib/errors');

const REPO = path.resolve(__dirname, '..', '..');
const URL = 'https://school.instructure.com';
const ENV = { CANVAS_COURSE_ID: '45083', CANVAS_API_URL: URL };

const ROW = {
  canvas_type: 'page',
  canvas_id: 1234,
  page_url: 'welcome',
  module_item_id: 5678,
  title: 'Welcome',
};

/** A version-3 file as the test-only schema spells it. */
const V3 = {
  schema_version: 3,
  canvas_base_url: URL,
  course_id: 45083,
  modules: {
    '01-intro': {
      canvas_module_id: 10,
      name: 'Intro',
      position: 1,
      item_order: ['01-intro/01-welcome.md'],
      entries: { '01-intro/01-welcome.md': ROW },
    },
  },
};

/** The test-only migration: `entries` becomes `items`. */
function v3ToV4(data) {
  for (const module of Object.values(data.modules || {})) {
    module.items = module.entries || {};
    delete module.entries;
  }
  return data;
}

const undo = [];
const made = [];
afterEach(() => {
  while (undo.length) undo.pop()();
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
});

function fileWith(data) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-migrations-'));
  made.push(dir);
  const file = path.join(dir, '.canvas-sync.json');
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  return file;
}

describe('the migrations of the sync state', () => {
  it('keeps 4 as the current schema, with no migration registered', () => {
    assert.equal(SCHEMA_VERSION, 4);
    assert.equal(migrateSyncFile({ schema_version: 3 }).status, 'unknown');
  });

  it('brings an older file up to the current schema, and saves it so', () => {
    undo.push(registerMigration(3, v3ToV4));
    const file = fileWith(V3);
    const before = fs.readFileSync(file, 'utf8');

    const state = loadState({ file, env: ENV });
    assert.equal(state.schema_version, 4);
    assert.deepEqual(state.modules['01-intro'].items, {
      '01-intro/01-welcome.md': ROW,
    });
    assert.equal('entries' in state.modules['01-intro'], false);
    assert.equal(
      fs.readFileSync(file, 'utf8'),
      before,
      'loading writes nothing',
    );

    saveState(state, file);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(saved.schema_version, 4);
    assert.deepEqual(saved, loadState({ file, env: ENV }));
  });

  it('leaves the object it was handed as it was', () => {
    undo.push(registerMigration(3, v3ToV4));
    const data = structuredClone(V3);
    const result = migrateSyncFile(data);
    assert.equal(result.status, 'migrated');
    assert.equal(result.from, 3);
    assert.deepEqual(data, V3);
  });

  it('lets the lenient reader read an older file too', () => {
    const file = fileWith(V3);
    assert.equal(readSyncFile(file), null, 'without the migration');
    undo.push(registerMigration(3, v3ToV4));
    const read = readSyncFile(file);
    assert.equal(read.courseId, 45083);
    assert.deepEqual(read.items.get('01-intro/01-welcome.md'), ROW);
  });

  it('chains migrations, and refuses an older file a gap leaves behind', () => {
    // With 3 registered, a version-2 file still has no way up.
    undo.push(registerMigration(3, v3ToV4));
    const file = fileWith({ ...V3, schema_version: 2 });
    assert.throws(
      () => loadState({ file, env: ENV }),
      (err) => {
        assert.ok(err instanceof RefusalError);
        assert.match(err.message, /schema_version 2/);
        assert.match(err.message, /npx coursewright reset-sync-state/);
        return true;
      },
    );
    const seen = [];
    undo.push(
      registerMigration(2, (data) => {
        seen.push(data.schema_version);
        return data;
      }),
    );
    const state = loadState({ file, env: ENV });
    assert.deepEqual(seen, [2]);
    assert.equal(state.schema_version, 4);
    assert.ok(state.modules['01-intro'].items['01-intro/01-welcome.md']);
  });

  it('reads a newer file as nothing it can use, and writes nothing over it', () => {
    const file = fileWith({ ...V3, schema_version: 5 });
    assert.equal(migrateSyncFile({ schema_version: 5 }).status, 'newer');
    assert.equal(readSyncFile(file), null);
    assert.throws(() => loadState({ file, env: ENV }), /a newer Coursewright/);
  });

  it('refuses a migration that reads no older schema, or one registered twice', () => {
    assert.throws(() => registerMigration(4, v3ToV4), /below 4, not 4/);
    assert.throws(() => registerMigration(0, v3ToV4), /below 4, not 0/);
    undo.push(registerMigration(3, v3ToV4));
    assert.throws(
      () => registerMigration(3, v3ToV4),
      /from schema 3 is registered already/,
    );
  });

  it('registers each migration by one line in sync-file.js, and nothing else requires one', () => {
    const lines = [];
    const walk = (dir) => {
      for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, dirent.name);
        if (dirent.isDirectory()) {
          if (dirent.name !== 'node_modules') walk(file);
        } else if (/\.(c|m)?js$/.test(dirent.name)) {
          const key = path.relative(REPO, file).split(path.sep).join('/');
          for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
            if (
              /registerMigration\(\d|require\([^)]*sync-migrations\//.test(line)
            ) {
              lines.push(`${key}: ${line.trim()}`);
            }
          }
        }
      }
    };
    for (const dir of ['cli', 'lib', 'src', 'scripts', 'vscode']) {
      walk(path.join(REPO, dir));
    }
    for (const line of lines) {
      assert.match(
        line,
        /^lib\/project\/sync-file\.js: registerMigration\(\d+, require\('\.\/sync-migrations\/[\w-]+'\)\);$/,
      );
      assert.ok(line.length - 'lib/project/sync-file.js: '.length < 80, line);
    }
  });
});
