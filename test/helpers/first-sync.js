const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * The first `sync` and the first `pull` of a course after an update, offline:
 *
 *     node test/helpers/first-sync.js <project> [--seed <n>] [--synthetic [--earlier]]
 *
 * It copies the project's `course/` folder and its `.canvas-sync.json` to a
 * temporary folder, builds a fake Canvas course from the two with a publish
 * pattern the seed gives, and runs both commands on the copy, as a dry run, for
 * real, and once more. After each it prints what the command said, the files it
 * changed, whether anything but their publish state changed, what it sent, and
 * every module and item it published or unpublished on Canvas, by id.
 *
 * `--synthetic` makes up a sync state for a project that has none, with the
 * hashes this engine records and no publish state. `--earlier` gives it the
 * hashes of a release up to 2.0.0-beta.1 instead, which counted the publish
 * state as content: what a real course's state holds, and what the script
 * assumes of one it is given.
 *
 * Nothing leaves the machine and nothing in the project is written. No other
 * file of the project is read, `.env` and `course.config.yml` included, so the
 * labels and colours are the defaults, on both sides alike.
 *
 * Here and not in `scripts/`, because it is built on the fakes of the tests and
 * is for whoever changes the engine; `first-sync.test.js` runs it.
 */

const [, , project, ...flags] = process.argv;
const seed = flags.includes('--seed')
  ? Number(flags[flags.indexOf('--seed') + 1])
  : 1;
if (!project || !Number.isInteger(seed)) {
  console.error(
    'Usage: node test/helpers/first-sync.js <project> [--seed <n>] [--synthetic [--earlier]]',
  );
  process.exit(2);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-first-sync-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));

// Before anything of the engine is loaded: it reads both at that moment.
global.fetch = async (url) => {
  throw new Error(`No request leaves this script: ${url}`);
};
process.env.CW_PROJECT_ROOT = root;
process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'no-token';
process.env.CANVAS_COURSE_ID = '4242';

const {
  canvasFromCourse,
  recordCanvas,
  stateFromCourse,
} = require('./canvas-from-course');
const { publishedValue } = require('../../lib/project/publish-state');
const { parseFrontmatter } = require('../../lib/convert/frontmatter');
const { allItems } = require('../../lib/sync/state');
const COMMANDS = {
  sync: require('../../cli/canvas/sync'),
  pull: require('../../cli/canvas/pull'),
};
const CLEAN = {
  available: true,
  paths: new Set(),
  files: new Set(),
  reason: null,
};

/** Four in five published, the same ones for a seed. */
function pattern(key) {
  let hash = seed >>> 0;
  for (const char of key) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d) >>> 0;
  return (hash >>> 8) % 5 !== 0;
}

function readTree(dir, prefix = '') {
  const files = new Map();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = `${prefix}${entry.name}`;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const [name, bytes] of readTree(full, `${relative}/`)) {
        files.set(name, bytes);
      }
    } else files.set(relative, fs.readFileSync(full));
  }
  return files;
}

/** What a file holds besides the publish state, to compare two versions by. */
function withoutPublishState(name, bytes) {
  const text = bytes.toString('latin1');
  if (name.endsWith('.md')) return text.replace(/^published:.*\r?\n/m, '');
  if (!name.endsWith('/_category_.json')) return text;
  const { customProps = {}, ...rest } = JSON.parse(bytes.toString('utf8'));
  const { published: _own, unpublished_files: _files, ...props } = customProps;
  return JSON.stringify([rest, props]);
}

/** One line per file a run made, removed or changed. */
function describeChanges(before, after) {
  const lines = [];
  let only = 0;
  for (const [name, bytes] of after) {
    const had = before.get(name);
    if (!had) lines.push(`  made: ${name}`);
    else if (!had.equals(bytes)) {
      const same =
        withoutPublishState(name, had) === withoutPublishState(name, bytes);
      if (same) only += 1;
      lines.push(
        `  changed${same ? ', its publish state alone' : ', AND MORE THAN ITS PUBLISH STATE'}: ${name}`,
      );
    }
  }
  for (const name of before.keys()) {
    if (!after.has(name)) lines.push(`  removed: ${name}`);
  }
  return { lines, only };
}

/**
 * The publish state of every module and of every module item on Canvas, by its
 * id: the order of a list says nothing about it, and a run may well reorder a
 * module.
 *
 * @returns {Map<string, {published: boolean, name: string}>}
 */
function publishStates(canvas, moduleIds) {
  const states = new Map();
  for (const id of moduleIds) {
    let module;
    try {
      module = canvas.module(id);
    } catch {
      // Gone from Canvas, which is said as that.
      continue;
    }
    states.set(`module ${id}`, {
      published: module.published,
      name: `module ${id} "${module.name}"`,
    });
    for (const item of canvas.items(id)) {
      states.set(`item ${item.id}`, {
        published: item.published,
        name: `item ${item.id} "${item.title}" in module ${id}`,
      });
    }
  }
  return states;
}

const stateName = (published) => (published ? 'published' : 'unpublished');

/**
 * What a run did to the publish state on Canvas: every module and item whose
 * state flipped, by name. One the run made is no change of anything that was
 * there, so it is listed apart with the state it was made in, and so is one
 * that is gone.
 */
function describePublishStates(before, after) {
  const flipped = [];
  const others = [];
  for (const [id, { published, name }] of after) {
    const had = before.get(id);
    if (!had) others.push(`  new on Canvas, ${stateName(published)}: ${name}`);
    else if (had.published !== published) {
      flipped.push(
        `  ${name}: was ${stateName(had.published)}, is ${stateName(published)}`,
      );
    }
  }
  for (const [id, { name }] of before) {
    if (!after.has(id)) others.push(`  gone from Canvas: ${name}`);
  }
  return [
    flipped.length === 0
      ? 'Nothing was published or unpublished on Canvas'
      : 'THE PUBLISH STATE ON CANVAS CHANGED',
    ...flipped,
    ...others,
  ];
}

async function run(name) {
  const courseDir = path.join(root, 'course');
  const syncFile = path.join(root, '.canvas-sync.json');
  fs.rmSync(courseDir, { recursive: true, force: true });
  fs.cpSync(path.join(project, 'course'), courseDir, { recursive: true });

  const synthetic = flags.includes('--synthetic');
  const earlier = !synthetic || flags.includes('--earlier');
  const state = synthetic
    ? stateFromCourse(courseDir, { earlier })
    : JSON.parse(
        fs.readFileSync(path.join(project, '.canvas-sync.json'), 'utf8'),
      );
  process.env.CANVAS_API_URL = state.canvas_base_url;
  process.env.CANVAS_COURSE_ID = String(state.course_id);
  const canvas = canvasFromCourse(courseDir, state, { published: pattern });
  await recordCanvas(state, { earlier });
  fs.writeFileSync(syncFile, JSON.stringify(state, null, 2));

  const modulesOf = () =>
    Object.values(JSON.parse(fs.readFileSync(syncFile, 'utf8')).modules)
      .map((entry) => entry.canvas_module_id)
      .filter((id) => id != null);

  for (const [label, options] of [
    ['dry run', { dryRun: true }],
    ['for real', {}],
    ['once more', {}],
  ]) {
    canvas.reset();
    const before = readTree(courseDir);
    const onCanvas = publishStates(canvas, modulesOf());
    process.exitCode = 0;
    console.log(`\n=== ${name}, ${label} ===`);
    await COMMANDS[name]({
      courseDir,
      syncFile,
      gitDirty: CLEAN,
      interactive: false,
      yes: true,
      ...options,
    });
    const { lines, only } = describeChanges(before, readTree(courseDir));
    const writes = canvas.writes();
    console.log(`\n--- ${name}, ${label}: what it did ---`);
    console.log(
      `${lines.length} files written, ${only} of them in their publish state alone`,
    );
    for (const line of lines) console.log(line);
    console.log(
      `${canvas.count('GET', /./)} requests read, ${writes.length} wrote`,
    );
    for (const { method, url } of writes) console.log(`  ${method} ${url}`);
    for (const line of describePublishStates(
      onCanvas,
      publishStates(canvas, modulesOf()),
    )) {
      console.log(line);
    }
    console.log(`exit code ${process.exitCode}`);
  }

  // What every tracked item says at the end, against what Canvas has for it by
  // then. A file without the key says unpublished.
  const now = JSON.parse(fs.readFileSync(syncFile, 'utf8'));
  const held = publishStates(canvas, modulesOf());
  let unrecorded = 0;
  let wrong = 0;
  let files = 0;
  for (const { itemPath, entry } of allItems(now)) {
    if (entry.published === undefined) unrecorded += 1;
    if (!itemPath.endsWith('.md')) continue;
    const full = path.join(courseDir, itemPath);
    const there = held.get(`item ${entry.module_item_id}`);
    if (!fs.existsSync(full) || !there) continue;
    files += 1;
    const { data } = parseFrontmatter(fs.readFileSync(full, 'utf8'));
    if ((publishedValue(data) ?? false) !== there.published) wrong += 1;
  }
  console.log(
    `\n${name}: ${files} markdown items, ${wrong} that do not say what Canvas has, ` +
      `${unrecorded} rows without a recorded publish state`,
  );
}

async function main() {
  await run('sync');
  await run('pull');
  process.exitCode = 0;
}

main();
