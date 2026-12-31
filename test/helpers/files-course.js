const fs = require('fs');
const os = require('os');
const path = require('path');
const { setTimeout: sleep } = require('node:timers/promises');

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
  'reset-canvas': require('../../cli/canvas/reset-canvas'),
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
    // The fake reads an upload with `arrayBuffer()`, which leaves the file open
    // until the event loop turns once, and Windows renames no folder above an
    // open file: a test that moves one right after a push failed there.
    await sleep(0);
    return Object.values(sinks)
      .flatMap((sink) => sink.mock.calls.map((c) => c.arguments.join(' ')))
      .join('\n');
  }

  /**
   * Run a command that dies once Canvas has carried out its write number `at`:
   * Canvas is left as that write made it, and the course and the sync state as
   * they were when it was sent. With `lost`, it dies as it sends that write,
   * which Canvas never gets: what was saved after the write before it stays.
   * With `read`, it dies as it sends its read number `at` after its first write.
   * With `upload`, `at` counts the uploads alone, and it dies between that one
   * and its answer.
   *
   * @returns {Promise<string|null>} The request, or null when the run made
   *   fewer.
   */
  async function die(
    name,
    at,
    options,
    { lost = false, read = false, upload = false } = {},
  ) {
    const live = global.fetch;
    let writes = 0;
    let reads = 0;
    let died = null;
    let restore = () => {};
    global.fetch = async (url, init = {}) => {
      const { method = 'GET' } = init;
      if (died) return fakeResponse({ message: 'dead' }, { status: 400 });
      if (method === 'GET' && writes > 0) reads += 1;
      const counts = upload
        ? method === 'POST' && new URL(url).pathname.endsWith('/upload')
        : method !== 'GET';
      if (counts) writes += 1;
      if (read ? method === 'GET' && reads === at : counts && writes === at) {
        died = `${method} ${new URL(url).pathname}`;
        const kept = `${dir}-kept`;
        fs.cpSync(dir, kept, { recursive: true });
        restore = () => {
          fs.rmSync(dir, { recursive: true });
          fs.renameSync(kept, dir);
        };
      }
      if (died && (lost || read)) {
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

  /**
   * Run a command that gets no answer to its POST number `at`, which Canvas has
   * carried out, and goes on. A PUT, a DELETE or a GET is sent again then.
   *
   * @returns {Promise<{output: string, upload: number|null}>} What it printed,
   *   and which of `canvas.uploads` it was, where the POST sent a file.
   */
  async function unanswered(name, at, options) {
    const live = global.fetch;
    let posts = 0;
    let upload = null;
    global.fetch = async (url, init = {}) => {
      const answer = await live(url, init);
      if (init.method === 'POST' && (posts += 1) === at) {
        if (new URL(url).pathname.endsWith('/upload')) {
          upload = canvas.uploads.length - 1;
        }
        throw new TypeError('fetch failed');
      }
      return answer;
    };
    try {
      const output = await run(name, options);
      return { output, upload };
    } finally {
      global.fetch = live;
    }
  }

  /**
   * Have Canvas refuse each read whose address matches, until the function that
   * comes back is called.
   */
  function refuseReads(pattern) {
    const live = global.fetch;
    global.fetch = async (url, init = {}) =>
      (init.method ?? 'GET') === 'GET' && pattern.test(url)
        ? fakeResponse({ message: 'not allowed' }, { status: 403 })
        : live(url, init);
    return () => {
      global.fetch = live;
    };
  }

  /**
   * Take from each embedded file the date that says its bytes are still the ones
   * on Canvas, as a state from before 2.0 has none, and have Canvas not say what
   * is in them either: a file item on it then sends them again.
   */
  function forgetDates() {
    canvas.refuseDownloads();
    const kept = state();
    for (const row of Object.values(kept.files)) delete row.canvas_updated_at;
    setState(kept);
  }

  return {
    die,
    unanswered,
    refuseReads,
    forgetDates,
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
    /** The same as it is on disk, for a file that is no text. */
    bytes: (relative) => fs.readFileSync(path.join(courseDir, relative)),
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
