const fs = require('fs');
const os = require('os');
const path = require('path');

const { silence } = require('./canvas-mock');
const { fakeCanvasCourse } = require('./canvas-course-fake');
const { ICON_FILES } = require('../../lib/convert/alert-icons');
const { loadTheme, themeFingerprint } = require('../../lib/config/theme');

process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';
process.env.CANVAS_COURSE_ID = '4242';

const {
  canvasFingerprint,
  canvasMarkdownFingerprint,
  hashLocalFile,
} = require('../../lib/sync/fingerprint');
const COMMANDS = {
  sync: require('../../cli/canvas/sync'),
  push: require('../../cli/canvas/push'),
  pull: require('../../cli/canvas/pull'),
  status: require('../../cli/canvas/status'),
};

/**
 * A synced course whose bodies are pages recorded on a live Canvas before and
 * after a save in its editor (`test/fixtures/rce-save/`), for the tests about
 * what such a save looks like to the engine.
 */

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'rce-save');
const recorded = (name) =>
  fs.readFileSync(path.join(FIXTURES, `${name}.html`), 'utf8');
const RESAVED = ['alerts-21', 'markdown-basics-34', 'embeds'];
const EDITED = 'content-types-34';

const PAGE = '01-intro/01-basics.md';
const TASK = '01-intro/02-task.md';
const CLEAN = {
  available: true,
  paths: new Set(),
  files: new Set(),
  reason: null,
};

/**
 * A course in step on both sides: one page and one assignment, each holding a
 * recorded body. `markdownHash: false` leaves the rows as a release before
 * this one wrote them.
 */
function syncedCourse(t, { markdownHash = true, body = RESAVED[1] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-resave-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const courseDir = path.join(dir, 'course');
  const write = (itemPath, text) => {
    const full = path.join(courseDir, itemPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
    return hashLocalFile(full);
  };

  const html = recorded(`before-${body}`);
  const page = {
    page_id: 501,
    url: 'basics',
    title: 'Basics',
    body: html,
    published: true,
    updated_at: '2026-08-20T11:00:00Z',
  };
  const assignment = {
    id: 601,
    name: 'Task',
    description: html,
    points_possible: 10,
    submission_types: ['online_upload'],
    due_at: null,
    unlock_at: null,
    lock_at: null,
    published: true,
    updated_at: '2026-08-20T11:00:00Z',
  };
  const items = [
    {
      id: 91,
      type: 'Page',
      title: 'Basics',
      page_url: 'basics',
      content_id: 501,
      position: 1,
      indent: 0,
    },
    {
      id: 92,
      type: 'Assignment',
      title: 'Task',
      content_id: 601,
      position: 2,
      indent: 0,
    },
  ];

  const row = (type, item, content, localHash, extra) => ({
    canvas_type: type,
    canvas_id: item.content_id,
    module_item_id: item.id,
    title: item.title,
    indent: 0,
    published: true,
    local_hash: localHash,
    canvas_hash: canvasFingerprint({ item, content }, type),
    ...(markdownHash
      ? {
          canvas_markdown_hash: canvasMarkdownFingerprint(
            { item, content },
            type,
          ),
        }
      : {}),
    canvas_updated_at: content.updated_at,
    synced_at: '2026-08-20T12:00:00.000Z',
    ...extra,
  });
  const theme = themeFingerprint(loadTheme());
  const state = {
    schema_version: 4,
    canvas_base_url: 'https://canvas.example.com',
    course_id: 4242,
    modules: {
      '01-intro': {
        canvas_module_id: 10,
        name: 'Intro',
        position: 1,
        item_order: [PAGE, TASK],
        items: {
          [PAGE]: row(
            'page',
            items[0],
            page,
            write(
              PAGE,
              '---\ntitle: Basics\npublished: true\n---\n\nWritten here.\n',
            ),
            { page_url: 'basics' },
          ),
          [TASK]: row(
            'assignment',
            items[1],
            assignment,
            write(
              TASK,
              '---\ntitle: Task\npublished: true\ncanvas_type: assignment\npoints_possible: 10\n---\n\nDo it.\n',
            ),
          ),
        },
      },
    },
    icons: Object.fromEntries(
      Object.keys(ICON_FILES).map((type) => [
        type,
        { canvas_file_id: 900, preview_url: 'https://x/900', theme },
      ]),
    ),
    files: {},
  };
  const syncFile = path.join(dir, '.canvas-sync.json');
  fs.writeFileSync(syncFile, JSON.stringify(state));

  const canvas = fakeCanvasCourse({
    modules: [{ id: 10, name: 'Intro', position: 1, items }],
    pages: [page],
    assignments: [assignment],
    files: [{ id: 900, folder: 'icons', name: 'note.svg', bytes: '<svg/>' }],
  });
  const sinks = silence();

  return {
    canvas,
    read: (itemPath) => fs.readFileSync(path.join(courseDir, itemPath), 'utf8'),
    write,
    append: (itemPath, text) =>
      fs.appendFileSync(path.join(courseDir, itemPath), text),
    remove: (itemPath) => fs.rmSync(path.join(courseDir, itemPath)),
    setRow(itemPath, fields) {
      const saved = JSON.parse(fs.readFileSync(syncFile, 'utf8'));
      Object.assign(saved.modules['01-intro'].items[itemPath], fields);
      fs.writeFileSync(syncFile, JSON.stringify(saved));
    },
    row: (itemPath) =>
      JSON.parse(fs.readFileSync(syncFile, 'utf8')).modules['01-intro'].items[
        itemPath
      ],
    /** Run a command from a clean slate of requests; what it printed. */
    async run(name, options = {}) {
      canvas.reset();
      for (const sink of Object.values(sinks)) sink.mock.resetCalls();
      await COMMANDS[name]({
        courseDir,
        syncFile,
        gitDirty: CLEAN,
        interactive: false,
        ...options,
      });
      return Object.values(sinks)
        .flatMap((sink) => sink.mock.calls.map((c) => c.arguments.join(' ')))
        .join('\n');
    },
  };
}

/** Save both bodies in Canvas the way its editor does, changing nothing. */
function resave(canvas, body = RESAVED[1]) {
  canvas.editPage('basics', { body: recorded(`after-${body}`) });
  canvas.editAssignment(601, { description: recorded(`after-${body}`) });
}

module.exports = {
  EDITED,
  PAGE,
  RESAVED,
  TASK,
  recorded,
  resave,
  syncedCourse,
};
