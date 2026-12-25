const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { filesCourse } = require('../helpers/files-course');
const markOverwrittenFiles = require('../../lib/sync/legacy-file-folders');

/**
 * `lib/sync/legacy-file-folders.js`, which finds the embedded files a release
 * up to 2.0.0-beta.1 let replace each other on Canvas. Upgrade code: this file
 * goes with the module, from 2.2.0 on, and nothing else may depend on it.
 */

const ROOT = path.resolve(__dirname, '../..');
const THEORY = '03-week/01-theory/_files/diagram.png';
const LABS = '03-week/02-labs/_files/diagram.png';
const OTHER = '03-week/02-labs/_files/setup.png';

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

/** Every JavaScript file of the engine. */
function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(file);
    return entry.name.endsWith('.js') ? [file] : [];
  });
}

/**
 * A course as 2.0.0-beta.1 left it: three embedded files, all sent to the
 * module's folder on Canvas, where the second `diagram.png` replaced the first.
 */
async function overwrittenCourse(t) {
  const course = filesCourse(t, {
    '03-week/01-theory/01-one.md':
      '---\ntitle: One\n---\n\n![d](_files/diagram.png)\n',
    [THEORY]: 'theory',
    '03-week/02-labs/01-two.md':
      '---\ntitle: Two\n---\n\n![d](_files/diagram.png)\n\n![s](_files/setup.png)\n',
    [LABS]: 'labs',
    [OTHER]: 'setup',
  });
  await course.run('push');
  const state = course.state();
  const id = (ref) => state.files[ref].canvas_file_id;
  course.canvas.replaceFile(id(THEORY), id(LABS));
  course.canvas.moveFile(id(LABS), '03-week');
  course.canvas.moveFile(id(OTHER), '03-week');
  for (const row of Object.values(state.files)) delete row.canvas_folder_id;
  course.setState(state);
  assert.deepEqual(course.shown('one'), ['labs'], 'the defect');
  return course;
}

describe('two files an older release let replace each other', () => {
  it('are both right after the next push, which uploads those two alone', async (t) => {
    const course = await overwrittenCourse(t);
    await course.run('push');

    assert.equal(process.exitCode, 0);
    assert.deepEqual(course.shown('one'), ['theory']);
    assert.deepEqual(course.shown('two'), ['labs', 'setup']);
    assert.deepEqual(
      course.canvas.uploads.map(({ folder, name }) => `${folder}/${name}`),
      ['03-week/01-theory/_files/diagram.png', '03-week/diagram.png'],
      'the one that lost its place gets its own, the other keeps the one it has',
    );

    await course.run('push');
    assert.deepEqual(course.canvas.writes(), [], 'and only once');
  });

  it('are named by status before that', async (t) => {
    const course = await overwrittenCourse(t);
    assert.match(await course.run('status'), /2 items updated/);
  });

  it('are left as they are by a pull', async (t) => {
    const course = await overwrittenCourse(t);
    await course.run('pull');
    assert.equal(course.read(THEORY), 'theory');
    assert.equal(course.read(LABS), 'labs');
  });

  it('are told from files that never met', () => {
    const row = (sha256, extra) => ({ canvas_file_id: 1, sha256, ...extra });
    const data = {
      files: {
        // The same picture twice is one file on Canvas, and the right one.
        '01-a/x/_files/same.png': row('s'),
        '01-a/y/_files/same.png': row('s'),
        // Two modules, two folders.
        '01-a/_files/logo.png': row('a'),
        '02-b/_files/logo.png': row('b'),
        // Shared files have always kept their own folders.
        '_files/x/pic.png': row('a'),
        '_files/y/pic.png': row('b'),
        // Uploaded by a release that keeps files apart.
        '03-c/x/_files/new.png': row('a', { canvas_folder_id: 5 }),
        '03-c/y/_files/new.png': row('b', { canvas_folder_id: null }),
        '03-c/z/_files/new.png': row('c'),
      },
    };
    const before = structuredClone(data);
    markOverwrittenFiles(data);
    assert.deepEqual(data, before);
  });

  it('are found by a module one line in lib/sync/state.js registers', () => {
    const mentions = ['cli', 'lib', 'src', 'scripts', 'vscode']
      .flatMap((dir) => sources(path.join(ROOT, dir)))
      .filter((file) => !file.includes(`${path.sep}node_modules${path.sep}`))
      .flatMap((file) =>
        fs
          .readFileSync(file, 'utf8')
          .split('\n')
          .filter((line) => line.includes('legacy-file-folders'))
          .filter((line) => !/^\s*(\*|\/\/)/.test(line))
          .map(
            (line) =>
              `${path.relative(ROOT, file).split(path.sep).join('/')}: ${line.trim()}`,
          ),
      );
    assert.deepEqual(mentions, [
      "lib/sync/state.js: LOAD_HOOKS.push(require('./legacy-file-folders'));",
    ]);
  });
});
