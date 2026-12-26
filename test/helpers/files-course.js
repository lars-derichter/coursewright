const fs = require('fs');
const os = require('os');
const path = require('path');

const { fakeResponse, silence } = require('./canvas-mock');
const { fakeCanvasCourse } = require('./canvas-course-fake');
const { ICON_FILES } = require('../../lib/convert/alert-icons');
const { loadTheme, themeFingerprint } = require('../../lib/config/theme');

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

/**
 * A course folder and an empty Canvas course beside it, for the tests about
 * which Canvas file a page or a file item ends up with. `run` runs a command
 * as the CLI does; `state` and `setState` reach the sync state between two runs.
 *
 * @param {object} t - The test context, which cleans the folder up.
 * @param {object} tree - Paths under `course/` to contents.
 * @param {object} [onCanvas] - What the Canvas course holds from the start, as
 *   `fakeCanvasCourse` takes it.
 */
function filesCourse(t, tree, onCanvas = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const courseDir = path.join(dir, 'course');
  const write = (relative, contents) => {
    const full = path.join(courseDir, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  };
  fs.mkdirSync(courseDir);
  for (const [relative, contents] of Object.entries(tree)) {
    write(relative, contents);
  }

  const theme = themeFingerprint(loadTheme());
  const syncFile = path.join(dir, '.canvas-sync.json');
  const setState = (state) => fs.writeFileSync(syncFile, JSON.stringify(state));
  const state = () => JSON.parse(fs.readFileSync(syncFile, 'utf8'));
  setState({
    schema_version: 4,
    canvas_base_url: 'https://canvas.example.com',
    course_id: 4242,
    modules: {},
    icons: Object.fromEntries(
      Object.keys(ICON_FILES).map((type) => [
        type,
        { canvas_file_id: 900, preview_url: 'https://x/900', theme },
      ]),
    ),
    files: {},
  });

  const canvas = fakeCanvasCourse({
    ...onCanvas,
    files: [
      { id: 900, folder: 'icons', name: 'note.svg', bytes: '<svg/>' },
      ...(onCanvas.files || []),
    ],
  });
  const sinks = silence();

  async function run(name, options = {}) {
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
  }

  /**
   * Run a command that dies once Canvas has carried out its write number `at`:
   * Canvas is left as that write made it, and the course and the sync state as
   * they were when it was sent. With `lost`, it dies as it sends that write,
   * which Canvas never gets: what was saved after the write before it stays.
   *
   * @returns {Promise<string|null>} The write, or null when the run made fewer.
   */
  async function die(name, at, options, { lost = false } = {}) {
    const live = global.fetch;
    let writes = 0;
    let died = null;
    let restore = () => {};
    global.fetch = async (url, init = {}) => {
      const { method = 'GET' } = init;
      if (died) return fakeResponse({ message: 'dead' }, { status: 400 });
      if (method !== 'GET' && (writes += 1) === at) {
        died = `${method} ${new URL(url).pathname}`;
        const kept = `${dir}-kept`;
        fs.cpSync(dir, kept, { recursive: true });
        restore = () => {
          fs.rmSync(dir, { recursive: true });
          fs.renameSync(kept, dir);
        };
      }
      if (lost && died && method !== 'GET' && writes === at) {
        return fakeResponse({ message: 'dead' }, { status: 400 });
      }
      return live(url, init);
    };
    try {
      await run(name, options);
    } finally {
      global.fetch = live;
      restore();
    }
    process.exitCode = 0;
    return died;
  }

  return {
    die,
    canvas,
    write,
    path: (relative) => path.join(courseDir, relative),
    remove: (relative) =>
      fs.rmSync(path.join(courseDir, relative), { recursive: true }),
    move: (from, to) =>
      fs.renameSync(path.join(courseDir, from), path.join(courseDir, to)),
    /** The module folders, in order. */
    folders: () => fs.readdirSync(courseDir).sort(),
    /** What a folder under `course/` holds, in order. */
    entries: (relative) =>
      fs.readdirSync(path.join(courseDir, relative)).sort(),
    read: (relative) => fs.readFileSync(path.join(courseDir, relative), 'utf8'),
    has: (relative) => fs.existsSync(path.join(courseDir, relative)),
    state,
    setState,
    /** The bytes a page shows on Canvas, for each file it embeds. */
    shown: (url) =>
      [...canvas.page(url).body.matchAll(/\/files\/(\d+)/g)].map(([, id]) => {
        const file = canvas.file(id);
        return file ? file.bytes.toString() : null;
      }),
    run,
  };
}

module.exports = { filesCourse };
