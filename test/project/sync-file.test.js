const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  SCHEMA_VERSION,
  SYNC_FILE_NAME,
  normaliseBaseUrl,
  readSyncFile,
  syncFilePath,
} = require('../../lib/project/sync-file');
const { loadState } = require('../../lib/sync/state');

describe('readSyncFile', () => {
  let dir;
  let file;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-sync-file-'));
    file = syncFilePath(dir);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(data) {
    fs.writeFileSync(
      file,
      typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      'utf8',
    );
  }

  const state = (overrides = {}) => ({
    schema_version: SCHEMA_VERSION,
    canvas_base_url: 'https://school.instructure.com/api/v1/',
    course_id: 4242,
    modules: {
      '01-intro': {
        canvas_module_id: 9,
        name: 'Intro',
        position: 1,
        item_order: ['01-intro/01-welcome.md'],
        items: {
          '01-intro/01-welcome.md': { canvas_type: 'page', canvas_id: 77 },
          '01-intro/02-quiz.md': { canvas_type: 'quiz', canvas_id: 12 },
        },
      },
      '02-next': { items: {} },
    },
    icons: {},
    files: {},
    ...overrides,
  });

  it('is the file beside course.config.yml', () => {
    assert.equal(SYNC_FILE_NAME, '.canvas-sync.json');
    assert.equal(file, path.join(dir, '.canvas-sync.json'));
  });

  it('reads the address, the course and every row by path', () => {
    write(state());
    const read = readSyncFile(file);
    assert.deepEqual([...read.modules.keys()], ['01-intro', '02-next']);
    assert.equal(read.modules.get('01-intro').canvas_module_id, 9);
    assert.equal(read.canvasBaseUrl, 'https://school.instructure.com');
    assert.equal(read.courseId, 4242);
    assert.deepEqual(
      [...read.items.keys()],
      ['01-intro/01-welcome.md', '01-intro/02-quiz.md'],
    );
    assert.deepEqual(read.items.get('01-intro/02-quiz.md'), {
      canvas_type: 'quiz',
      canvas_id: 12,
    });
  });

  it('reads no course from course_id 0, the file that claims none', () => {
    write(state({ course_id: 0 }));
    assert.equal(readSyncFile(file).courseId, null);
    write(state({ course_id: '0' }));
    assert.equal(readSyncFile(file).courseId, null);
    write(state({ course_id: undefined, canvas_base_url: undefined }));
    const read = readSyncFile(file);
    assert.equal(read.courseId, null);
    assert.equal(read.canvasBaseUrl, '');
  });

  it('answers null for a missing file', () => {
    assert.equal(readSyncFile(file), null);
  });

  it('answers null for a file it cannot parse or that holds no object', () => {
    write('{ not json');
    assert.equal(readSyncFile(file), null);
    write('<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> theirs\n');
    assert.equal(readSyncFile(file), null);
    write('null');
    assert.equal(readSyncFile(file), null);
    write('[]');
    assert.equal(readSyncFile(file), null);
  });

  it('answers null for another schema, as the strict loader refuses it', () => {
    write(state({ schema_version: SCHEMA_VERSION - 1 }));
    assert.equal(readSyncFile(file), null);
    write(state({ schema_version: SCHEMA_VERSION + 1 }));
    assert.equal(readSyncFile(file), null);
    assert.throws(() => loadState({ file, skipEnvCheck: true }));
  });

  it('skips containers and rows that are not objects', () => {
    write(
      state({
        modules: {
          '01-intro': {
            items: { 'a.md': 'nonsense', 'b.md': { canvas_id: 1 } },
          },
          '02-odd': 'nonsense',
          '03-odd': { items: [] },
        },
      }),
    );
    assert.deepEqual([...readSyncFile(file).items.keys()], ['b.md']);
    write(state({ modules: 'nonsense' }));
    assert.equal(readSyncFile(file).items.size, 0);
  });

  it('agrees with the strict loader on a file both read', () => {
    write(state());
    const strict = loadState({ file, skipEnvCheck: true });
    const read = readSyncFile(file);
    assert.equal(read.canvasBaseUrl, normaliseBaseUrl(strict.canvas_base_url));
    assert.equal(read.courseId, strict.course_id);
    for (const [folder, mod] of Object.entries(strict.modules)) {
      for (const [itemPath, row] of Object.entries(mod.items || {})) {
        assert.deepEqual(read.items.get(itemPath), row, folder);
      }
    }
  });
});

describe('normaliseBaseUrl', () => {
  const BASE = 'https://school.instructure.com';

  it('strips trailing slashes and an /api/v1 suffix', () => {
    assert.equal(normaliseBaseUrl(`${BASE}/`), BASE);
    assert.equal(normaliseBaseUrl(`${BASE}/api/v1`), BASE);
    assert.equal(normaliseBaseUrl(`${BASE}/api/v1/`), BASE);
  });

  it('leaves no slash behind when the two forms are combined', () => {
    // The cases that separate this from a bare `/api/v1` trim: each of them
    // ends in a slash after that trim alone, and anything built by putting a
    // site-root-relative path behind it then carries `//` in the middle.
    assert.equal(normaliseBaseUrl(`${BASE}//api/v1`), BASE);
    assert.equal(normaliseBaseUrl(`${BASE}///`), BASE);
  });

  it('handles a missing value', () => {
    assert.equal(normaliseBaseUrl(undefined), '');
    assert.equal(normaliseBaseUrl(''), '');
    assert.equal(normaliseBaseUrl(null), '');
  });
});
