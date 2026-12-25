const fs = require('fs');
const os = require('os');
const path = require('path');

const { silence } = require('./canvas-mock');
const { canvasFromCourse, recordCanvas } = require('./canvas-from-course');
const { gatherLocal } = require('../../lib/sync/gather');

process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';
process.env.CANVAS_COURSE_ID = '4242';

const COMMANDS = {
  sync: require('../../cli/canvas/sync'),
  push: require('../../cli/canvas/push'),
  pull: require('../../cli/canvas/pull'),
  status: require('../../cli/canvas/status'),
};
const CLEAN = {
  available: true,
  paths: new Set(),
  files: new Set(),
  reason: null,
};

/** One item of every type, in a module, and a second module beside it. */
const ITEMS = {
  page: '01-intro/01-page.md',
  assignment: '01-intro/02-task.md',
  discussion: '01-intro/03-talk.md',
  link: '01-intro/04-link.md',
  quiz: '01-intro/05-quiz.md',
  tool: '01-intro/06-tool.md',
  wrapped: '01-intro/07-wrapped.md',
  dropped: '01-intro/08-dropped.txt',
  header: '01-intro/09-part',
  inside: '01-intro/09-part/01-inside.md',
  second: '02-more/01-second.md',
};
const INTRO = '01-intro';
const MORE = '02-more';

const category = (label, position) =>
  JSON.stringify({ label, position }, null, 2) + '\n';

const TREE = {
  [`${INTRO}/_category_.json`]: category('Intro', 1),
  [ITEMS.page]: '---\ntitle: Page\n---\n\nRead *this*.\n',
  [ITEMS.assignment]:
    '---\ntitle: Task\ncanvas_type: assignment\npoints_possible: 10\n---\n\nDo it.\n',
  [ITEMS.discussion]:
    '---\ntitle: Talk\ncanvas_type: discussion\n---\n\nSay it.\n',
  [ITEMS.link]:
    '---\ntitle: Link\ncanvas_type: external_url\nexternal_url: https://example.org\n---\n',
  [ITEMS.quiz]: '---\ntitle: Quiz\ncanvas_type: quiz\n---\n',
  [ITEMS.tool]:
    '---\ntitle: Tool\ncanvas_type: external_tool\nexternal_url: https://tool.example.org/launch\n---\n',
  [ITEMS.wrapped]:
    '---\ntitle: Wrapped\ncanvas_type: file\nfile_ref: _files/wrapped.txt\n---\n',
  [`${INTRO}/_files/wrapped.txt`]: 'wrapped\n',
  [ITEMS.dropped]: 'dropped\n',
  [`${ITEMS.header}/_category_.json`]: category('Part', 9),
  [ITEMS.inside]: '---\ntitle: Inside\n---\n\nInside.\n',
  [`${MORE}/_category_.json`]: category('More', 2),
  [ITEMS.second]: '---\ntitle: Second\n---\n\nSecond.\n',
};

/** Every file under a folder, by its path from there. */
function readTree(dir, prefix = '') {
  const files = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = `${prefix}${entry.name}`;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      Object.assign(files, readTree(full, `${relative}/`));
    } else {
      files[relative] = fs.readFileSync(full, 'latin1');
    }
  }
  return files;
}

/**
 * A course in step with a fake Canvas but for the publish state, with one item
 * of every type in it.
 *
 * @param {object} t - The test context, which cleans the folder up.
 * @param {object} [options]
 * @param {object} [options.tree] - Paths under `course/` to contents, over the
 *   ones above; null leaves a file out.
 * @param {object} [options.canvas] - Module folders and item paths to whether
 *   Canvas has them published. All others are.
 * @param {object|null} [options.recorded] - The same, for what the sync state
 *   has recorded, where all others are recorded as published. Null, the
 *   default, is a course synced before the state was recorded: no row has one.
 */
async function publishCourse(
  t,
  { tree = {}, canvas: onCanvas = {}, recorded = null } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-publish-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const courseDir = path.join(dir, 'course');
  const write = (relative, contents) => {
    const full = path.join(courseDir, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  };
  for (const [relative, contents] of Object.entries({ ...TREE, ...tree })) {
    if (contents !== null) write(relative, contents);
  }

  const state = {
    schema_version: 4,
    canvas_base_url: 'https://canvas.example.com',
    course_id: 4242,
    modules: {},
    icons: {},
    files: {},
  };
  let id = 100;
  for (const module of gatherLocal({ courseDir, gitDirty: CLEAN }).modules) {
    const entry = {
      canvas_module_id: (id += 1),
      name: module.name,
      position: module.position,
      item_order: module.items.map((item) => item.itemPath),
      items: {},
    };
    if (recorded) entry.published = recorded[module.folder] ?? true;
    for (const item of module.items) {
      const type = item.canvasType;
      const moduleItemId = (id += 1);
      const own = ['external_url', 'external_tool'].includes(type)
        ? moduleItemId
        : (id += 1);
      entry.items[item.itemPath] = {
        canvas_type: type,
        ...(type === 'sub_header' ? {} : { canvas_id: own }),
        ...(type === 'page' ? { page_url: `page-${own}` } : {}),
        module_item_id: moduleItemId,
        title: item.title,
        indent: item.indent,
        ...(recorded ? { published: recorded[item.itemPath] ?? true } : {}),
        local_hash: item.localHash,
        synced_at: '2026-08-20T12:00:00.000Z',
      };
    }
    state.modules[module.folder] = entry;
  }
  const canvas = canvasFromCourse(courseDir, state, {
    published: (key) => onCanvas[key] ?? true,
  });
  await recordCanvas(state);
  canvas.calls.splice(0);

  const syncFile = path.join(dir, '.canvas-sync.json');
  const setState = (next) => fs.writeFileSync(syncFile, JSON.stringify(next));
  const readState = () => JSON.parse(fs.readFileSync(syncFile, 'utf8'));
  setState(state);
  const sinks = silence();
  const row = (itemPath) =>
    readState().modules[itemPath.split('/')[0]]?.items[itemPath];

  return {
    canvas,
    courseDir,
    write,
    remove: (relative) =>
      fs.rmSync(path.join(courseDir, relative), { recursive: true }),
    rename: (from, to) =>
      fs.renameSync(path.join(courseDir, from), path.join(courseDir, to)),
    read: (relative) => fs.readFileSync(path.join(courseDir, relative), 'utf8'),
    files: () => readTree(courseDir),
    state: readState,
    setState,
    row,
    module: (folder) => readState().modules[folder],
    /** The publish state Canvas has for an item, by its path. */
    published(itemPath) {
      const { canvas_module_id: moduleId } =
        readState().modules[itemPath.split('/')[0]];
      const wanted = row(itemPath).module_item_id;
      return canvas.items(moduleId).find((item) => item.id === wanted)
        ?.published;
    },
    /** Publish or unpublish an item in Canvas, by its path. */
    publish: (itemPath, published) =>
      canvas.publishItem(row(itemPath).module_item_id, published),
    /** Run a command from a clean slate of requests; what it printed. */
    async run(name, options = {}) {
      canvas.reset();
      canvas.uploads.splice(0);
      for (const sink of Object.values(sinks)) sink.mock.resetCalls();
      await COMMANDS[name]({
        courseDir,
        syncFile,
        gitDirty: CLEAN,
        interactive: false,
        yes: true,
        ...options,
      });
      return Object.values(sinks)
        .flatMap((sink) => sink.mock.calls.map((c) => c.arguments.join(' ')))
        .join('\n');
    },
  };
}

module.exports = { INTRO, ITEMS, MORE, publishCourse };
