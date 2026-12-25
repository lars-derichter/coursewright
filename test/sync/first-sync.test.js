const { it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { stateFromCourse } = require('../helpers/canvas-from-course');

/**
 * `test/helpers/first-sync.js`, on the starter with a made-up sync state: the
 * script a real course is tried on, offline, before an engine that changes its
 * first run goes out.
 */

const ROOT = path.resolve(__dirname, '../..');

/** Run the script on a project; what it printed. */
function firstSync(project, ...flags) {
  const { stdout, stderr, status } = spawnSync(
    process.execPath,
    [path.join(ROOT, 'test/helpers/first-sync.js'), project, ...flags],
    { encoding: 'utf8' },
  );
  assert.equal(status, 0, stderr);
  return stdout;
}

/** What the script said after one run of a command. */
function stage(stdout, name, label) {
  const [, rest] = stdout.split(`--- ${name}, ${label}: what it did ---`);
  return rest.split(/\n(?:===|sync:|pull:) /)[0];
}

it('a first sync and a first pull of the starter change the publish state alone', () => {
  const stdout = firstSync(
    path.join(ROOT, 'starter'),
    '--synthetic',
    '--seed',
    '7',
  );
  assert.doesNotMatch(stdout, /AND MORE THAN|ON CANVAS CHANGED|made:|removed:/);
  assert.match(stdout, /changed, its publish state alone/);
  for (const name of ['sync', 'pull']) {
    const [, again] = stdout.split(`--- ${name}, once more: what it did ---`);
    assert.match(again, /^\n0 files written/);
    assert.match(
      stdout,
      new RegExp(`${name}: \\d+ markdown items, 0 that do not say`),
    );
  }
});

it('takes a reordered module and a new item for no change of the publish state', (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-first-order-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const courseDir = path.join(project, 'course');
  const write = (relative, text) => {
    fs.mkdirSync(path.dirname(path.join(courseDir, relative)), {
      recursive: true,
    });
    fs.writeFileSync(path.join(courseDir, relative), text);
  };
  write('01-intro/_category_.json', '{ "label": "Intro", "position": 1 }\n');
  for (const [number, name] of ['one', 'two', 'three', 'four'].entries()) {
    write(
      `01-intro/0${number + 1}-${name}.md`,
      `---\ntitle: ${name}\n---\n\nPage ${name}.\n`,
    );
  }
  const link = '01-intro/05-link.md';
  write(
    link,
    '---\ntitle: Link\ncanvas_type: external_url\nexternal_url: https://example.org\n---\n',
  );

  // Canvas and the sync state have the pages in another order than the folder,
  // and neither knows the link, which has no key: the run reorders the module
  // and makes the item, unpublished.
  const state = stateFromCourse(courseDir);
  const module = state.modules['01-intro'];
  delete module.items[link];
  module.item_order = module.item_order
    .filter((itemPath) => itemPath !== link)
    .reverse();
  fs.writeFileSync(
    path.join(project, '.canvas-sync.json'),
    JSON.stringify(state, null, 2),
  );

  // This seed has the module unpublished on Canvas and its pages published.
  const stdout = firstSync(project, '--seed', '3');
  assert.doesNotMatch(stdout, /ON CANVAS CHANGED|AND MORE THAN/);

  const real = stage(stdout, 'sync', 'for real');
  assert.match(real, /PUT \S+\/modules\/\d+\/items\/\d+\n/);
  assert.match(real, /POST \S+\/modules\/\d+\/items\n/);
  assert.match(real, /\nNothing was published or unpublished on Canvas\n/);
  assert.match(
    real,
    /\n {2}new on Canvas, unpublished: item \d+ "Link" in module \d+\n/,
  );
  assert.match(
    stdout,
    /sync: 5 markdown items, 0 that do not say what Canvas has, 0 rows without/,
  );
  assert.match(real, /changed, its publish state alone: 01-intro\/0\d-\w+\.md/);
  // What is new was made by the run before, and is no news to the next one.
  assert.doesNotMatch(stage(stdout, 'sync', 'once more'), /new on Canvas/);
});
