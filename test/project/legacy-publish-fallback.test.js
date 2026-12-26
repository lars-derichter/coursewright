const { afterEach, beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const waitsForCanvas = require('../../lib/project/legacy-publish-fallback');
const { createVisibility } = require('../../lib/project/visibility');
const {
  unpublishedPages,
} = require('../../src/plugins/remark-unpublished-links');
const {
  INTRO,
  ITEMS,
  MORE,
  publishCourse,
} = require('../helpers/publish-course');

/**
 * `lib/project/legacy-publish-fallback.js`, which keeps the website of a course
 * from before the publish state as it is until a sync. Upgrade code: this file
 * goes with the module, from 2.2.0 on, and nothing else may depend on it.
 */

const ROOT = path.resolve(__dirname, '../..');

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  process.exitCode = 0;
});

/** Every JavaScript file of the engine. */
function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.name === 'node_modules') return [];
    if (entry.isDirectory()) return sources(file);
    return entry.name.endsWith('.js') ? [file] : [];
  });
}

describe('the website of a course from before the publish state', () => {
  /** The pages it leaves out. */
  const leftOut = ({ courseDir }) =>
    unpublishedPages(
      courseDir,
      createVisibility({ projectDir: path.dirname(courseDir), courseDir }),
    );
  // On Canvas a module, a page and the page that says so are unpublished.
  const options = {
    tree: { [ITEMS.link]: '---\ntitle: Link\npublished: false\n---\n' },
    canvas: { [MORE]: false, [ITEMS.page]: false, [ITEMS.link]: false },
  };

  it('stays as it is until a sync, and follows Canvas from then on', async (t) => {
    const course = await publishCourse(t, options);
    assert.deepEqual(leftOut(course), [ITEMS.link]);
    await course.run('status');
    await course.run('push');
    assert.deepEqual(leftOut(course), [ITEMS.link]);
    await course.run('sync');
    assert.deepEqual(leftOut(course), [ITEMS.page, ITEMS.link, ITEMS.second]);
  });

  it('follows Canvas for the modules of a sync with `-m`, and no others', async (t) => {
    const course = await publishCourse(t, options);
    await course.run('sync', { module: [MORE] });
    assert.deepEqual(leftOut(course), [ITEMS.link, ITEMS.second]);
    await course.run('sync', { module: [INTRO] });
    assert.deepEqual(leftOut(course), [ITEMS.page, ITEMS.link, ITEMS.second]);
  });

  it('stays as it is while the sync file cannot be read', async (t) => {
    const course = await publishCourse(t, options);
    await course.run('sync');
    const syncFile = path.join(
      path.dirname(course.courseDir),
      '.canvas-sync.json',
    );
    fs.writeFileSync(syncFile, '<<<<<<< HEAD');
    // Nothing says a state was taken, so a missing key says nothing: what the
    // files mark is left out, and a page made since is not.
    fs.writeFileSync(
      path.join(course.courseDir, INTRO, '09-new.md'),
      '---\ntitle: New\n---\n',
    );
    assert.deepEqual(leftOut(course), [ITEMS.page, ITEMS.link, ITEMS.second]);
  });
});

describe('what waits for Canvas', () => {
  const state = {
    modules: new Map([
      ['01-old', { canvas_module_id: 1, items: {} }],
      ['02-new', { canvas_module_id: 2, published: false }],
    ]),
    items: new Map([
      ['01-old/01-a.md', {}],
      ['01-old/02-b.md', { published: true }],
      ['02-new/01-a.md', {}],
    ]),
  };

  it('is what has no recorded state, and goes by its module when unknown', () => {
    for (const [folder, itemPath, waits] of [
      ['01-old', null, true],
      ['01-old', '01-old/01-a.md', true],
      ['01-old', '01-old/02-b.md', false],
      ['01-old', '01-old/03-new.md', true],
      ['02-new', null, false],
      ['02-new', '02-new/01-a.md', true],
      ['02-new', '02-new/03-new.md', false],
      ['03-none', null, true],
      ['03-none', '03-none/01-a.md', true],
    ]) {
      assert.equal(waitsForCanvas(state, folder, itemPath), waits, itemPath);
      assert.equal(waitsForCanvas(null, folder, itemPath), true);
    }
  });

  it('finds a row in either form of an accented letter', () => {
    for (const [disk, recorded] of [
      ['NFD', 'NFC'],
      ['NFC', 'NFD'],
    ]) {
      const [folder, page] = ['01-caf\u00e9', '01-caf\u00e9/01-a.md'].map(
        (name) => name.normalize(disk),
      );
      const rows = (published) => ({
        modules: new Map([
          [folder.normalize(recorded), { canvas_module_id: 1, published }],
          ['02-b', { canvas_module_id: 2 }],
        ]),
        items: new Map([[page.normalize(recorded), { published }]]),
      });
      for (const itemPath of [null, page]) {
        assert.equal(waitsForCanvas(rows(true), folder, itemPath), false);
        assert.equal(waitsForCanvas(rows(undefined), folder, itemPath), true);
      }
    }
  });

  it('is no module made since every module on Canvas has its state', () => {
    const modules = (rows) => ({
      modules: new Map(Object.entries(rows)),
      items: new Map(),
    });
    for (const [rows, waits] of [
      // Nothing was synced yet, so nothing says the website ever followed Canvas.
      [{}, true],
      [{ '01-a': { canvas_module_id: 1 } }, true],
      [
        {
          '01-a': { canvas_module_id: 1, published: true },
          '02-b': { canvas_module_id: 2 },
        },
        true,
      ],
      [{ '01-a': { canvas_module_id: 1, published: false } }, false],
      // A row that names no module on Canvas has no state to wait for.
      [{ '01-a': { canvas_module_id: 1, published: true }, '02-b': {} }, false],
    ]) {
      const state = modules(rows);
      const said = JSON.stringify(rows);
      assert.equal(waitsForCanvas(state, '03-none', null), waits, said);
      assert.equal(
        waitsForCanvas(state, '03-none', '03-none/a.md'),
        waits,
        said,
      );
    }
  });
});

describe('the module of upgrade code', () => {
  it('has a copy in the extension that says the same', () => {
    // The extension loads nothing outside its own folder. What each makes of a
    // course is held to the other in test/vscode/publish-state.test.js.
    const bodyOf = (file) =>
      fs
        .readFileSync(path.join(ROOT, file), 'utf8')
        .replace(/^\/\*\*[\s\S]*?\*\/\n/, '');
    const engine = bodyOf('lib/project/legacy-publish-fallback.js');
    assert.match(engine, /^module\.exports = function waitsForCanvas/);
    assert.equal(bodyOf('vscode/legacy-publish-fallback.js'), engine);
  });

  it('is required on one line of one file, there and here', () => {
    const using = ['cli', 'lib', 'src', 'scripts', 'vscode']
      .flatMap((folder) => sources(path.join(ROOT, folder)))
      .flatMap((file) =>
        fs
          .readFileSync(file, 'utf8')
          .split('\n')
          .filter((line) => /require\(.*legacy-publish-fallback/.test(line))
          .map((line) => [path.basename(file), line]),
      );
    assert.deepEqual(using, [
      ['visibility.js', "WAITS.push(require('./legacy-publish-fallback'));"],
      ['extension.js', "    require('./legacy-publish-fallback'),"],
    ]);
  });
});
