const fs = require('fs');
const os = require('os');
const path = require('path');

const { silence } = require('./canvas-mock');
const {
  dropFrontmatterKey,
  setFrontmatterKey,
} = require('../../lib/convert/frontmatter');
const {
  setFilePublished,
  setFolderPublished,
} = require('../../lib/project/category-file');
const {
  canvasFromCourse,
  recordCanvas,
  stateFromCourse,
} = require('./canvas-from-course');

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
 * @param {boolean} [options.earlier] - Without `recorded`: the hashes of the
 *   sync state are the ones a release up to 2.0.0-beta.1 took. Only the tests
 *   of `lib/sync/legacy-published-hash.js` ask for it.
 * @param {object} [options.canvas] - Module folders and item paths to whether
 *   Canvas has them published. All others are. What is recorded, when it is
 *   left out.
 * @param {object|null} [options.recorded] - The same, for what the sync state
 *   has recorded, where all others are recorded as published. Null, the
 *   default, is a course synced before the state was recorded: no row has one,
 *   and the files say nothing but what `tree` has them say.
 * @param {object} [options.here] - With `recorded`, the module folders and
 *   items whose file says something else than what is recorded.
 */
async function publishCourse(
  t,
  {
    tree = {},
    canvas: onCanvas,
    recorded = null,
    here = {},
    earlier = false,
  } = {},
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
  const full = (relative) => path.join(courseDir, relative);
  /**
   * Say in the files whether an item or a module is published; null takes the
   * key out.
   */
  const say = (itemPath, published) => {
    if (itemPath.endsWith('.md')) {
      const text = fs.readFileSync(full(itemPath), 'utf8');
      write(
        itemPath,
        published === null
          ? dropFrontmatterKey(text, 'published')
          : setFrontmatterKey(text, 'published', published),
      );
    } else if (fs.statSync(full(itemPath)).isDirectory()) {
      setFolderPublished(full(itemPath), published ?? undefined);
    } else {
      setFilePublished(
        path.dirname(full(itemPath)),
        path.basename(itemPath),
        published,
      );
    }
  };
  if (recorded) {
    for (const itemPath of [INTRO, MORE, ...Object.values(ITEMS)]) {
      if (tree[itemPath] === null) continue;
      say(itemPath, here[itemPath] ?? recorded[itemPath] ?? true);
    }
  }

  const state = stateFromCourse(courseDir, {
    published: recorded && ((key) => recorded[key] ?? true),
    earlier,
  });
  const canvas = canvasFromCourse(courseDir, state, {
    published: (key) => (onCanvas ?? recorded ?? {})[key] ?? true,
  });
  await recordCanvas(state, { earlier });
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
    say,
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
    /** What a folder's `_category_.json` says about itself. */
    key: (folder) =>
      JSON.parse(
        fs.readFileSync(path.join(full(folder), '_category_.json'), 'utf8'),
      ).customProps?.published,
    /** The publish state Canvas has for a module, by its folder. */
    modulePublished: (folder) =>
      canvas.module(readState().modules[folder].canvas_module_id).published,
    publishModule: (folder, published) =>
      canvas.publishModule(
        readState().modules[folder].canvas_module_id,
        published,
      ),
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
