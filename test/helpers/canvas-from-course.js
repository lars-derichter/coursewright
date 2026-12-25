const fs = require('fs');
const path = require('path');

const { fakeCanvasCourse } = require('./canvas-course-fake');
const { ICON_FILES } = require('../../lib/convert/alert-icons');
const { markdownToHtml } = require('../../lib/convert/markdown-to-html');
const { parseFrontmatter } = require('../../lib/convert/frontmatter');
const { loadTheme, themeFingerprint } = require('../../lib/config/theme');
const { hashText } = require('../../lib/project/hash');
const {
  canvasPayload,
  hashPayload,
  markdownPayload,
} = require('../../lib/sync/fingerprint');
const { allItems } = require('../../lib/sync/state');
const {
  CANVAS_TYPES,
  fileItemHash,
  gatherCanvas,
  gatherLocal,
} = require('../../lib/sync/gather');

/**
 * The Canvas course behind a sync state, for a test that has a `course/` tree
 * and its `.canvas-sync.json` and needs the other side: every module and item
 * the state tracks, with the ids it has there and the content the file has here.
 *
 * What Canvas really holds is not in either, so its bodies are the markdown
 * rendered again and its `canvas_hash` in the state is replaced by the one of
 * the course made here (`recordCanvas`). The two sides then agree on all content,
 * and a run has nothing to say but what the test is about.
 */

const TYPE_NAMES = Object.fromEntries(
  Object.entries(CANVAS_TYPES).map(([name, type]) => [type, name]),
);
const UPDATED = '2026-08-20T11:00:00Z';

function readFrontmatter(courseDir, itemPath) {
  try {
    const raw = fs.readFileSync(path.join(courseDir, itemPath), 'utf8');
    return { raw, data: parseFrontmatter(raw).data || {} };
  } catch {
    return { raw: '', data: {} };
  }
}

/** The file behind a file item, as `fakeCanvasCourse` takes it. */
function fileFor(courseDir, itemPath, row) {
  let binary = itemPath;
  if (itemPath.endsWith('.md')) {
    const { data } = readFrontmatter(courseDir, itemPath);
    binary = path.posix.join(
      path.posix.dirname(itemPath),
      String(data.file_ref ?? 'missing'),
    );
  }
  let bytes = Buffer.from('');
  try {
    bytes = fs.readFileSync(path.join(courseDir, binary));
  } catch {
    // The state tracks a file the folder no longer holds.
  }
  return {
    id: row.canvas_id,
    folder: path.posix.dirname(binary),
    name: path.posix.basename(binary),
    bytes,
  };
}

/** What Canvas would hold for a page, an assignment or a discussion. */
function contentFor(courseDir, itemPath, row, title) {
  const { raw, data } = readFrontmatter(courseDir, itemPath);
  const body = markdownToHtml(raw);
  if (row.canvas_type === 'page') {
    const url = row.page_url ?? `page-${row.canvas_id}`;
    return { page_id: row.canvas_id, url, title, body, updated_at: UPDATED };
  }
  if (row.canvas_type === 'assignment') {
    return {
      id: row.canvas_id,
      name: title,
      description: body,
      points_possible: data.points_possible ?? null,
      submission_types: data.submission_types ?? ['none'],
      due_at: data.due_at ?? null,
      unlock_at: data.unlock_at ?? null,
      lock_at: data.lock_at ?? null,
      updated_at: UPDATED,
    };
  }
  return {
    id: row.canvas_id,
    title,
    message: body,
    discussion_type: data.discussion_type ?? 'threaded',
    require_initial_post: data.require_initial_post ?? false,
    delayed_post_at: data.delayed_post_at ?? null,
    lock_at: data.lock_at ?? null,
    updated_at: UPDATED,
  };
}

function earlierLocalHash(courseDir, itemPath) {
  const full = path.join(courseDir, itemPath);
  return fileItemHash(fs.readFileSync(full, 'utf8'), full, {
    textHash: hashText,
  });
}

/**
 * The sync state of a course in step with Canvas, for a `course/` tree that has
 * none: every module and item tracked, with ids made up here. Its Canvas side
 * is filled in by `recordCanvas`.
 *
 * @param {string} courseDir
 * @param {object} [options]
 * @param {((key: string) => boolean)|null} [options.published] - The publish
 *   state recorded for a module folder or an item path. None is, when it is
 *   left out, as in a course synced before the state was recorded.
 * @param {boolean} [options.earlier] - With no recorded state: give each row
 *   the `local_hash` a release up to 2.0.0-beta.1 took, which covered the
 *   `published:` line. For the tests of `lib/sync/legacy-published-hash.js`
 *   and for nothing else, so that no other test needs that module.
 */
function stateFromCourse(
  courseDir,
  { published = null, earlier = false } = {},
) {
  const gitDirty = { available: true, paths: new Set(), files: new Set() };
  const recorded = (key) => (published ? { published: published(key) } : {});
  let id = 100;
  const modules = {};
  for (const module of gatherLocal({ courseDir, gitDirty }).modules) {
    const entry = {
      canvas_module_id: (id += 1),
      name: module.name,
      position: module.position,
      ...recorded(module.folder),
      item_order: module.items.map((item) => item.itemPath),
      items: {},
    };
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
        ...recorded(item.itemPath),
        // An earlier release hashed the `published:` line along with the rest.
        local_hash:
          published || !earlier || !item.itemPath.endsWith('.md')
            ? item.localHash
            : earlierLocalHash(courseDir, item.itemPath),
        synced_at: '2026-08-20T12:00:00.000Z',
      };
    }
    modules[module.folder] = entry;
  }
  return {
    schema_version: 4,
    canvas_base_url: 'https://canvas.example.com',
    course_id: 4242,
    modules,
    icons: {},
    files: {},
  };
}

/**
 * Install a fake Canvas holding what a state tracks.
 *
 * @param {string} courseDir - The `course/` folder.
 * @param {object} state - The sync state, whose rows need a `canvas_type`, a
 *   `module_item_id` and, but for a link, a tool or a header, a `canvas_id`.
 *   Its icons are recorded as up to date, so no run uploads one.
 * @param {object} [options]
 * @param {(key: string) => boolean} [options.published] - Whether the module
 *   folder or the item path of that name is published on Canvas. All are, when
 *   it is left out.
 * @returns {object} The fake, as `fakeCanvasCourse` returns it.
 */
function canvasFromCourse(courseDir, state, { published = () => true } = {}) {
  const theme = themeFingerprint(loadTheme());
  state.icons = Object.fromEntries(
    Object.keys(ICON_FILES).map((type) => [
      type,
      { canvas_file_id: 900, preview_url: 'https://x/900', theme },
    ]),
  );
  const held = {
    page: [],
    assignment: [],
    discussion: [],
    quiz: [],
    file: [{ id: 900, folder: 'icons', name: 'note.svg', bytes: '<svg/>' }],
  };
  const items = new Map();
  const place = ({ folder, itemPath }) =>
    state.modules[folder].item_order?.indexOf(itemPath) ?? -1;
  const rows = [...allItems(state)].sort((a, b) => place(a) - place(b));
  for (const { folder, itemPath, entry: row } of rows) {
    const type = row.canvas_type;
    const title = String(row.title ?? path.posix.basename(itemPath));
    const is = published(itemPath);
    const list = items.get(folder) ?? [];
    items.set(folder, list);
    const item = {
      id: row.module_item_id,
      type: TYPE_NAMES[type],
      title,
      position: list.length + 1,
      indent: row.indent ?? 0,
    };
    if (type === 'external_url' || type === 'external_tool') {
      const { data } = readFrontmatter(courseDir, itemPath);
      item.external_url = row.external_url ?? data.external_url;
      item.new_tab = type === 'external_url' && data.new_tab !== false;
    }
    if (type === 'file') {
      held.file.push({ ...fileFor(courseDir, itemPath, row), published: is });
    } else if (type === 'quiz') {
      held.quiz.push({ id: row.canvas_id, title, published: is });
    } else if (held[type]) {
      const content = contentFor(courseDir, itemPath, row, title);
      if (type === 'page') item.page_url = content.url;
      held[type].push({ ...content, published: is });
    } else {
      item.published = is;
    }
    if (held[type]) item.content_id = row.canvas_id;
    list.push(item);
  }

  return fakeCanvasCourse({
    modules: Object.entries(state.modules).map(([folder, entry], index) => ({
      id: entry.canvas_module_id,
      name: entry.name ?? folder,
      position: index + 1,
      published: published(folder),
      items: items.get(folder) ?? [],
    })),
    pages: held.page,
    assignments: held.assignment,
    discussions: held.discussion,
    quizzes: held.quiz,
    files: held.file,
  });
}

/**
 * Record in every row what the fake Canvas holds for it now, so that no item
 * reads as changed there. Call it with the fake installed.
 *
 * With `earlier`, a row without a recorded publish state gets the hashes a
 * release up to 2.0.0-beta.1 took, with the publish state in them. That is what
 * the sync state of a real course holds before its first run, and what
 * `lib/sync/legacy-published-hash.js` is for; only its tests and a run on a real
 * state ask for it, so that no other test needs that module.
 *
 * @param {object} state - Changed in place.
 * @param {object} [options]
 * @param {boolean} [options.earlier]
 */
async function recordCanvas(state, { earlier = false } = {}) {
  const canvas = await gatherCanvas({ courseId: state.course_id });
  const byItem = new Map(
    canvas.modules.flatMap((module) =>
      module.items.map((item) => [String(item.moduleItemId), item]),
    ),
  );
  for (const { entry: row } of allItems(state)) {
    const item = byItem.get(String(row.module_item_id));
    if (!item) continue;
    row.canvas_hash = item.canvasHash;
    if (item.canvasMarkdownHash != null) {
      row.canvas_markdown_hash = item.canvasMarkdownHash;
    }
    row.canvas_updated_at = item.canvasUpdatedAt;
    const type = row.canvas_type;
    if (!earlier || row.published !== undefined) continue;
    if (type !== 'assignment' && type !== 'discussion') continue;
    const sources = canvas.content.get(String(row.module_item_id));
    const { published } = sources.content;
    row.canvas_hash = hashPayload({
      ...canvasPayload(sources, type),
      published,
    });
    row.canvas_markdown_hash = hashPayload({
      ...markdownPayload(sources, type).payload,
      published,
    });
  }
}

module.exports = { canvasFromCourse, recordCanvas, stateFromCourse };
