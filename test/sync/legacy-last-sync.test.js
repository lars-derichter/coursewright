const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * `lib/sync/legacy-last-sync.js`, which drops the `last_sync` stamp every
 * release up to 2.0.0-beta.1 wrote into `.canvas-sync.json`. Upgrade code:
 * this file goes with the module, from 2.2.0 on, and nothing else may depend
 * on it.
 */

const ROOT = path.resolve(__dirname, '../..');
const dropLastSync = require('../../lib/sync/legacy-last-sync');
const { emptyState, loadState, saveState } = require('../../lib/sync/state');

const ENV = {
  CANVAS_COURSE_ID: '45083',
  CANVAS_API_URL: 'https://school.instructure.com',
};

const made = [];
afterEach(() => {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
});

function tempDir() {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cw-last-sync-')),
  );
  made.push(dir);
  return dir;
}

/** Every JavaScript file of the engine. */
function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(file);
    return entry.name.endsWith('.js') ? [file] : [];
  });
}

describe('the last_sync stamp of an older sync state', () => {
  it('is registered by one line in lib/sync/state.js and required nowhere else', () => {
    const mentions = ['cli', 'lib', 'src', 'scripts', 'vscode']
      .flatMap((dir) => sources(path.join(ROOT, dir)))
      .filter((file) => !file.includes(`${path.sep}node_modules${path.sep}`))
      .flatMap((file) =>
        fs
          .readFileSync(file, 'utf8')
          .split('\n')
          .filter((line) => line.includes('legacy-last-sync'))
          .filter((line) => !/^\s*(\*|\/\/)/.test(line))
          .map(
            (line) =>
              `${path.relative(ROOT, file).split(path.sep).join('/')}: ${line.trim()}`,
          ),
      );
    assert.deepEqual(mentions, [
      "lib/sync/state.js: LOAD_HOOKS.push(require('./legacy-last-sync'));",
    ]);
  });

  it('drops the field and nothing else', () => {
    const data = {
      schema_version: 4,
      last_sync: '2026-08-19T10:00:00.000Z',
      modules: { '01-intro': { items: {} } },
    };
    dropLastSync(data);
    assert.deepEqual(data, {
      schema_version: 4,
      modules: { '01-intro': { items: {} } },
    });
    dropLastSync(data);
    assert.equal('last_sync' in data, false);
  });

  it('loads a file that still has it, and the next save writes none', () => {
    // 2.0.0-beta.1 and every 1.x release stamped it on every sync.
    const file = path.join(tempDir(), '.canvas-sync.json');
    const written = emptyState(ENV);
    fs.writeFileSync(
      file,
      JSON.stringify({ ...written, last_sync: '2026-08-19T10:00:00.000Z' }),
    );
    const state = loadState({ file, env: ENV });
    assert.deepEqual(state, written);
    saveState(state, file);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /last_sync/);
  });
});
