const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { PROJECT_ROOT } = require('../../cli/project-root');
// The file's name, its schema and the shape of the Canvas address it stores
// are part of the project format, which the core reader owns. Borrowed rather
// than redefined here so each has exactly one definition.
const {
  SCHEMA_VERSION,
  SYNC_FILE_NAME,
  migrateSyncFile,
  normaliseBaseUrl,
} = require('../project/sync-file');
const { composed, respell, spelledOnDisk } = require('../project/sync-paths');
const { RefusalError } = require('../errors');
const { toPosixPath } = require('../paths/posix');
const { parseJson } = require('../text-form');

const SYNC_FILE = path.join(PROJECT_ROOT, SYNC_FILE_NAME);

/**
 * Schema v4: the item's path is the key and the Canvas ids are values — the
 * exact inverse of v3, which keyed every item by its Canvas identity
 * (`page:1234`, `external_url:https://…`) and kept the path as a value.
 *
 * The key is the path **under `course/`**, not from the repository root:
 * `01-introduction/01-welcome.md`, built by `path.relative(courseDir, …)` in
 * `gather.js`. Worth stating because a hand-repaired row is a documented
 * workflow, and a key written with the `course/` prefix matches nothing and
 * fails silently.
 *
 * v3 keyed on Canvas identity so that a local rename could not orphan a row:
 * the identity lived in each file's frontmatter and travelled with the file. v4
 * takes `canvas_id` out of frontmatter and commits this file to git instead,
 * which makes it the single source of truth — and a source of truth has to be
 * legible to the person who owns it. Keyed by path, an author can open the file,
 * recognise their own course in it, and repair a row by hand. Renames no longer
 * orphan anything because every command that renames calls `renamePath`.
 *
 * {
 *   "schema_version": 4,
 *   "canvas_base_url": "https://school.instructure.com",
 *   "course_id": 12345,
 *   "modules": {
 *     "01-introduction": {                          // local folder name
 *       "canvas_module_id": 67890,
 *       "name": "Introduction",
 *       "position": 1,
 *       "item_order": ["01-introduction/01-welcome.md"],
 *       "items": {
 *         "01-introduction/01-welcome.md": {        // under course/, POSIX
 *           "canvas_type": "page",
 *           "canvas_id": 1234,
 *           "page_url": "welcome",
 *           "module_item_id": 5678,
 *           "title": "Welcome",
 *           "indent": 0,
 *           "local_hash": "sha256…",
 *           "canvas_hash": "sha256…",
 *           "canvas_markdown_hash": "sha256…",
 *           "canvas_updated_at": "2026-08-19T09:59:00.000Z",
 *           "synced_at": "2026-08-19T10:00:00.000Z"
 *         }
 *       }
 *     }
 *   },
 *   "icons": { "note": { "canvas_file_id": 1, "preview_url": "…", "theme": "…" } },
 *   "files": {
 *     "01-introduction/_files/diagram.png": {
 *       "canvas_file_id": 222, "canvas_url": "…", "canvas_folder_id": 333,
 *       "sha256": "9f2c…", "canvas_updated_at": "2026-08-19T09:59:00Z"
 *     }
 *   },
 *   "pending_locks": { "222": "diagram.png" },      // mostly not there
 *   "pending_unlocks": { "220": { "name": "key.docx", "updated_at": "…" } }, // too
 *   "left_files": { "221": { "name": "old.docx", "folder_id": 333 } }, // too
 *   "unanswered_uploads": {                                            // too
 *     "01-intro/_files/key.docx": {
 *       "name": "key.docx", "folder": "01-intro/_files", "sha256": "9f2c…"
 *     }
 *   },
 *   "unanswered_creates": {                                            // too
 *     "01-intro/03-link.md": true,
 *     "01-intro/04-page.md": { "type": "page", "title": "Page", "seen": ["12"] }
 *   },
 *   "locked_places": { "01-intro/_files/key.docx": "key.docx" }        // too
 * }
 *
 * A row of `files`, the row of a file item and a mark in `left_files` have
 * `earlier_ids` once the file was replaced: the ids it had, the oldest first,
 * which Canvas goes on answering and a page can go on naming
 * (`lib/project/earlier-ids.js`).
 *
 * `canvas_updated_at` on a row of `files` is the `modified_at` the file had when
 * the bytes with that `sha256` went up or came down. It is not on a row whose
 * file something else replaced, whose hash is of the old bytes, nor on one that
 * an older release wrote, and then nothing says which bytes Canvas has
 * (`heldByARow` in `lib/sync/apply.js`).
 *
 * The row of a page, an assignment or a discussion has `relink: true` from the
 * run that re-keyed it after a move without a command until the item is pushed
 * or pulled, when its links lead to other Canvas files from the folder it is in
 * now than its body on Canvas names (`noteRelinks` in `lib/sync/plan.js`). And
 * from the save after an upload of a file it names, until its body on Canvas
 * names that file (`markUnshown` in `lib/sync/apply.js`). And from the first
 * write of an item that links to one the run has yet to make until the second,
 * which has the address of that one (`noteUnresolved` there). And from the run
 * that gave an item it links to an address on Canvas, a new one or another than
 * it had, when that run did not write the page itself (`markLinkers` there).
 *
 * The row of a file item has `locked_place` from before a run moves a file that
 * somebody had locked in Canvas out of the place of the binary the item goes to,
 * until the item is written: the name of that binary. What the item sends there
 * is closed as the file was (`lockOfPlace` in `lib/sync/apply.js`).
 *
 * `locked_places` has the same for a place that no row is to send: a file item
 * that no run has made yet. By the path of the binary, with the name it had,
 * from before the move until what goes up there is locked (`markLockedPlace`
 * and `forgetLockedPlace` there).
 *
 * A row has `rename_asked: true` from a run that could not ask whether a file
 * in a folder renamed by hand, under the row's file name and another title, is
 * the row's file, until the answer or until that file is gone or has a row
 * (`applyRenames` in `lib/sync/plan.js`). The run follows the rest of the
 * folder, after which nothing else says that the two may be one.
 *
 * Such a row has `canvas_name` when Canvas gave the file another name than it
 * has here, because a file that no row knows had that one where a run moved it
 * to (`lib/sync/moved-name.js`). With `aside: true` beside it that name is only
 * until two files have traded places: the next upload takes both away.
 *
 * `pending_locks` has the Canvas files that were locked before an upload that
 * can open them, by id and with their name for a message, from before that
 * upload until the lock is back (`markLock` in `lib/sync/apply.js`). The key
 * goes with the last of them, so a state without it is a whole one.
 *
 * `pending_unlocks` has the Canvas files that a run took an unpublished file
 * item from, which had closed them, by id: from before it does until the end of
 * the run, which opens the file or finds that it stays closed (`markUnlock` in
 * `lib/sync/apply.js`). `updated_at` is the date the file had then. An unlock
 * moves it, and so does the lock of an open file, so a run that comes back to
 * the file knows by it whether the lock is still the one that item had set.
 *
 * The row of a file item has `next_file` from the answer to the upload of its
 * binary until the item is recorded (`noteSent` in `lib/sync/apply.js`): the id
 * of the file, with the hash of the bytes that went there (`next_sha256`).
 * Mostly not there either. The hash is there alone from before the upload where
 * the file the item was on made way for another one in the same run (`aside`).
 * And `left_item` from then until the module item it had on the old file is
 * deleted: the id of that module item (`removeLeftItem` there). The row of a
 * page, an assignment or a discussion that was gone from Canvas and was made
 * again has it too (`placeMadeAgain` there).
 *
 * Such a row has `lock_found: true` beside `published: false` when the file was
 * locked on Canvas before the item took that state: the lock is not the item's,
 * and it stays when the item goes (`noteFoundLock` in `lib/sync/apply.js`). A
 * row from an older release has none and reads as the item's own.
 *
 * `left_files` has the Canvas files that file items went away from and that no
 * run deleted yet, by id: from the save that has the new file on the row until
 * the old one is deleted, or until something else uses it (`markLeftFile` in
 * `lib/sync/apply.js`). `closed` on one says that an unpublished file item had
 * locked it, so its lock is nobody else's.
 *
 * `unanswered_uploads` has the new files that went up for an unpublished file
 * item, by the path of the binary: from before the upload until its answer is
 * in, which is what gives the file an id to lock it by (`uploadToClose` in
 * `lib/sync/apply.js`). Each has the name and the folder it was sent to, the
 * folder by its path in the Files area (`folder`) or by its id (`folder_id`),
 * and the hash of the bytes, which an older release did not write.
 * A mark can be under the path the binary had when it went up: a command renamed
 * it since, and its new path has a mark of a later upload (`keepEarlierUpload`).
 *
 * `unanswered_creates` has the modules and the items whose create got no answer,
 * by the folder of the module or the path of the item: a module, or the place of
 * an item in one, that Canvas may have made all the same, with no id here to
 * know it by (`noteUnansweredCreate` in `lib/sync/apply.js`). The next run, of
 * any command, takes the one of that name on Canvas for it, and its publish
 * state there for nobody's choice: Canvas makes each unpublished. The mark goes
 * once the row has a publish state, or when nothing is at its path any more.
 * Of a page, an assignment or a discussion itself it is there from before the
 * create until the answer (`createObject` there), with the type and the title
 * that went out and the ids of the objects of that type and title that Canvas had
 * by then (`seen`), none when it would not list them. No module shows such an
 * object, and the next run takes the one that came since (`lostObject` in
 * `lib/sync/plan.js`).
 *
 * `icons` and `files` are unchanged from v3 — same keys, same fields, written by
 * `lib/canvas/icons.js` and by push's embedded-file upload respectively.
 *
 * Two invariants the helpers below maintain, and callers may rely on:
 *
 * - An item path uses forward slashes on every platform, and always begins with
 *   the folder name of the module that holds it. A state written on Windows has
 *   to read the same everywhere, now that it is committed.
 * - A path has the Unicode form the course folder lists it in while the state
 *   is in memory, and the form with each accented letter in one character in
 *   the file: `loadState` and `saveState` see to both, and
 *   `lib/project/sync-paths.js` says why.
 * - `item_order` is the order the module's items were in at the last sync. It is
 *   the base leg of the three-way ordering comparison, so it has to survive a
 *   rename faithfully: a renamed item keeps its slot rather than moving to the
 *   end, which would read as "the author reordered this module".
 *
 * The fingerprint fields (`local_hash`, `canvas_hash`, `canvas_markdown_hash`,
 * `canvas_updated_at`, `synced_at`) are written by the sync engine, and so are `title` and `indent`
 * beside them. Those two are baselines rather than fingerprints: neither is
 * inside `local_hash`, so the row is the only record of where they stood at the
 * last sync, and `hasTitleChanged` and `hasIndentChanged` in `plan.js` have
 * nothing else to compare against. An item pointing at a URL carries the
 * `external_url` Canvas echoed back beside them. This module never computes any
 * of them; it only carries them through a rename or a move untouched.
 */

/**
 * The module folder an item path belongs to: everything before the first slash.
 * Returns '' for a path with no folder segment, which no valid item key has.
 */
function moduleFolderOf(itemPath) {
  const posix = toPosixPath(itemPath);
  const slash = posix.indexOf('/');
  return slash === -1 ? '' : posix.slice(0, slash);
}

/**
 * Rename one key of a plain object without moving it to the end.
 *
 * JSON keeps insertion order, and this file is committed, so a rename that
 * re-keys in place produces a one-line diff instead of a block that vanishes
 * from one spot and reappears at the bottom.
 */
function rekey(map, from, to) {
  const rebuilt = {};
  for (const [key, value] of Object.entries(map || {})) {
    rebuilt[key === from ? to : key] = value;
  }
  return rebuilt;
}

/**
 * A fresh, empty v4 state, taking its identity from the environment so that it
 * agrees with it by construction.
 *
 * @param {object} [env] - Injection point for tests.
 * @returns {object} A state with all four containers present.
 */
function emptyState(env = process.env) {
  return {
    schema_version: SCHEMA_VERSION,
    canvas_base_url: normaliseBaseUrl(env.CANVAS_API_URL),
    course_id: Number(env.CANVAS_COURSE_ID) || 0,
    modules: {},
    icons: {},
    files: {},
  };
}

/**
 * Refuse a sync state that describes a different Canvas course than `.env`
 * names, stamping the environment's identity on one that claims none.
 *
 * The ids in this file are only meaningful against the course they came from,
 * and one of them is not even scoped to a course: Canvas file ids are global, so
 * `DELETE /api/v1/files/:id` reaches a file in whichever course owns it. A sync
 * state left over from another course therefore lets `push --prune-canvas` — or
 * a renamed binary behind a file item, which deletes the Canvas file it
 * replaces — reach into a course this run was never pointed at. Every other
 * delete is scoped to `/courses/:id/`, so it would 404 and push would recreate
 * the content instead, duplicating the whole course rather than damaging
 * another one. Neither is something to do quietly. Now that the file is
 * committed the mismatch has a second way in besides a re-`init`: a clone, or a
 * branch, can arrive already pointing at someone else's course.
 *
 * A file that claims nothing is not a mismatch. Sync state written while
 * `CANVAS_COURSE_ID` was unset holds `course_id: 0`, and nothing later filled it
 * in, so the claim is taken from the environment here instead: the value is
 * written back the next time the caller saves, and from then on the file is
 * protected like any other. An environment that names nothing cannot contradict
 * anything either — the commands that need a course id have their own error for
 * that, and `export` needs neither.
 *
 * @param {object} state - Loaded sync state; annotated in place.
 * @param {object} [env] - Injection point for tests.
 * @throws {RefusalError} When the file and the environment name different courses.
 */
function assertStateMatchesEnv(state, env = process.env) {
  if (!state) return state;

  const envCourse = env.CANVAS_COURSE_ID ? String(env.CANVAS_COURSE_ID) : '';
  const envUrl = normaliseBaseUrl(env.CANVAS_API_URL);
  const fileCourse =
    state.course_id != null && Number(state.course_id) !== 0
      ? String(state.course_id)
      : '';
  const fileUrl = normaliseBaseUrl(state.canvas_base_url);

  const differences = [];
  if (envCourse && fileCourse && envCourse !== fileCourse) {
    differences.push(
      `course ${fileCourse} (\`.env\` names course ${envCourse})`,
    );
  }
  if (envUrl && fileUrl && envUrl !== fileUrl) {
    differences.push(`${fileUrl} (\`.env\` names ${envUrl})`);
  }

  if (differences.length > 0) {
    // A refusal, not a crash: three paragraphs of what happened and which of
    // the two ways out applies, which a stack trace would bury. See
    // `lib/errors.js`.
    throw new RefusalError(
      `${SYNC_FILE} describes ${differences.join(', and ')}.\n` +
        'The Canvas ids in that file mean nothing in another course, and one ' +
        'kind of id is not scoped to a course at all: a file id is global, so ' +
        'a prune, or a renamed binary behind a file item, would delete a ' +
        'file belonging to the course the sync state came from.\n' +
        'Either point `.env` back at the course this project has been pushing ' +
        'to, or, if you meant to switch, run `npx coursewright reset-sync-state` ' +
        'first, after which push creates everything fresh on the new course, ' +
        'so make sure that course does not already hold a copy.',
    );
  }

  // Adopt what the file does not claim, so the next save records it.
  if (!fileCourse && envCourse) state.course_id = Number(envCourse);
  if (!fileUrl && envUrl) state.canvas_base_url = envUrl;

  return state;
}

/**
 * Refuse a sync state file that is on disk but says nothing this version can
 * read, rather than letting it pass for a course that was never synced.
 *
 * That fallthrough was the worst of both. The file is committed and every push
 * changes it, so the usual way in is a merge left half-finished — a file one
 * `git checkout` away from whole. Read as an empty state, it sent push off to
 * adopt by title and to create a second copy of everything whose title had
 * moved since: damage on Canvas, out of a repair nobody was told to make. So
 * the message names the file, names what is wrong with it, and says which
 * markers were found, rather than leaving the author to open the JSON and
 * guess.
 *
 * @param {string} file  - The state file, named in the message.
 * @param {string} raw   - Its bytes, checked for conflict markers.
 * @param {string} fault - What is wrong with it, as a clause after 'but'.
 * @throws {RefusalError} Always.
 */
function refuseUnreadableState(file, raw, fault) {
  const conflicted = /^<{7}/m.test(String(raw));
  throw new RefusalError(
    `${file} exists, but ${fault}.` +
      (conflicted
        ? ' It still holds git conflict markers (`<<<<<<<`): a merge was left ' +
          'half-finished, which is how this usually happens.'
        : ' Nothing in it looks like the conflict markers of an unfinished ' +
          'merge, which is the usual cause.') +
      '\n' +
      'That file is the only record of which Canvas object each of your files ' +
      'is. Taken for a course that had never been synced, it would have the ' +
      'next push claim items back by title and create a second copy of ' +
      'anything whose title has moved since.\n' +
      'If a merge is what left it like this, finish the merge and save the ' +
      'result. Otherwise take the last committed copy back with `git checkout ' +
      '-- .canvas-sync.json` from the project root. Delete the file only if ' +
      'you mean to start over: the next push rebuilds it, claiming back ' +
      'whatever it can still match by title.',
  );
}

/** The item types a row may name: every type the engine fingerprints. */
const ROW_TYPES = new Set([
  'page',
  'assignment',
  'discussion',
  'file',
  'quiz',
  'external_url',
  'external_tool',
  'sub_header',
]);

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** A Canvas id as the file may hold one: an integer, or digits in a string. */
const isCanvasId = (value) =>
  (Number.isInteger(value) && value >= 0) ||
  (typeof value === 'string' && /^\d+$/.test(value));

const isIdList = (value) => Array.isArray(value) && value.every(isCanvasId);

/** The types whose object a create makes before it has a place in a module. */
const MADE_IN_NO_MODULE = new Set(['page', 'assignment', 'discussion']);

/**
 * Why a key is not a path under `course/` in the one shape this file stores,
 * or null when it is. Forward slashes only, relative, and no `.`, `..` or empty
 * segment: anything else either matches no scanned path, which fails silently,
 * or names a place outside `course/`.
 */
function pathKeyFault(key) {
  if (key === '') return 'is empty';
  if (key.includes('\\')) return 'uses a backslash; keys use forward slashes';
  if (key.startsWith('/') || /^[A-Za-z]:/.test(key)) {
    return 'is absolute; keys are paths under course/';
  }
  const segments = key.split('/');
  if (segments.some((segment) => segment === '' || segment === '.')) {
    return 'has an empty or "." segment';
  }
  if (segments.includes('..')) return 'climbs out with ".."';
  return null;
}

/**
 * Every structural fault in a parsed sync state, as one clause each.
 *
 * Checked on load because the file is committed and hand-editable, and a
 * wrong shape does not fail where it is: a row with a mistyped key matches no
 * file and reads as an item deleted locally; one with a stray
 * `module_item_id` claims another item's place; a key under the wrong module
 * folder is planned twice. Every one of those becomes a create, a delete or a
 * move on Canvas several functions later, so the shape is refused here, before
 * any request, with the row and the field named.
 *
 * Deliberately lenient about what may be missing and silent about fields it
 * does not know. A row written by hand to adopt an object needs only
 * `canvas_type` and `canvas_id` (or `page_url`), a row a create recorded
 * before placing it carries no `module_item_id` and no hashes, and an older
 * version's rows carry fewer fields than this one writes. A field that is
 * present has to have its type.
 *
 * @param {object} data - The parsed state, containers already defaulted.
 * @returns {string[]}
 */
function stateFaults(data) {
  const faults = [];
  const where = (...parts) =>
    parts
      .map((part, i) => (i === 0 ? part : `[${JSON.stringify(part)}]`))
      .join('');

  for (const container of ['modules', 'icons', 'files']) {
    if (!isPlainObject(data[container])) {
      faults.push(
        `${container} is ${Array.isArray(data[container]) ? 'an array' : typeof data[container]}, not an object`,
      );
    }
  }
  if (faults.length > 0) return faults;

  const optional = (value, test) => value == null || test(value);
  const isString = (value) => typeof value === 'string';
  const isBoolean = (value) => typeof value === 'boolean';
  const isIndent = (value) => Number.isInteger(value) && value >= 0;

  const moduleItemOwner = new Map();

  for (const [folder, entry] of Object.entries(data.modules)) {
    const at = where('modules', folder);
    if (
      folder === '' ||
      folder.includes('/') ||
      folder.includes('\\') ||
      folder === '.' ||
      folder === '..'
    ) {
      faults.push(`${at}: a module key is one folder name under course/`);
      continue;
    }
    if (!isPlainObject(entry)) {
      faults.push(`${at} is not an object`);
      continue;
    }
    if (!optional(entry.canvas_module_id, isCanvasId)) {
      faults.push(
        `${at}.canvas_module_id is ${JSON.stringify(entry.canvas_module_id)}, not a Canvas id`,
      );
    }
    if (!optional(entry.name, isString)) {
      faults.push(`${at}.name is not a string`);
    }
    if (!optional(entry.position, Number.isInteger)) {
      faults.push(`${at}.position is not a whole number`);
    }
    if (!optional(entry.published, isBoolean)) {
      faults.push(`${at}.published is not true or false`);
    }
    if (
      entry.item_order != null &&
      !(Array.isArray(entry.item_order) && entry.item_order.every(isString))
    ) {
      faults.push(`${at}.item_order is not a list of paths`);
    }
    if (entry.items == null) continue;
    if (!isPlainObject(entry.items)) {
      faults.push(`${at}.items is not an object`);
      continue;
    }
    for (const [itemPath, row] of Object.entries(entry.items)) {
      const rowAt = `${at}.items[${JSON.stringify(itemPath)}]`;
      const keyFault = pathKeyFault(itemPath);
      if (keyFault) {
        faults.push(`${rowAt}: the key ${keyFault}`);
        continue;
      }
      if (moduleFolderOf(itemPath) !== folder) {
        // Which is also what keeps one path to one module: a key can start
        // with only one folder name.
        faults.push(
          `${rowAt}: the key does not start with its module's folder, "${folder}/"`,
        );
        continue;
      }
      if (!isPlainObject(row)) {
        faults.push(`${rowAt} is not an object`);
        continue;
      }
      if (!ROW_TYPES.has(row.canvas_type)) {
        faults.push(
          `${rowAt}.canvas_type is ${JSON.stringify(row.canvas_type)}, not one of ${[...ROW_TYPES].join(', ')}`,
        );
      }
      for (const field of [
        'canvas_id',
        'module_item_id',
        'next_file',
        'left_item',
      ]) {
        if (!optional(row[field], isCanvasId)) {
          faults.push(
            `${rowAt}.${field} is ${JSON.stringify(row[field])}, not a Canvas id`,
          );
        }
      }
      if (!optional(row.canvas_name, isString)) {
        faults.push(
          `${rowAt}.canvas_name is ${JSON.stringify(row.canvas_name)}, not a string`,
        );
      }
      if (!optional(row.earlier_ids, isIdList)) {
        faults.push(
          `${rowAt}.earlier_ids is ${JSON.stringify(row.earlier_ids)}, not a list of Canvas ids`,
        );
      }
      // A title is whatever the frontmatter's YAML made of it, and the row a
      // create records before placing its object takes it from there:
      // `title: 1984` is a number and `title: yes` a boolean. Refusing one
      // would shut the project over a row this tool wrote itself, and every
      // reader compares titles as strings anyway.
      if (
        !optional(row.title, (value) =>
          ['string', 'number', 'boolean'].includes(typeof value),
        )
      ) {
        faults.push(
          `${rowAt}.title is ${JSON.stringify(row.title)}, not a string`,
        );
      }
      for (const field of [
        'page_url',
        'local_hash',
        'canvas_hash',
        'canvas_markdown_hash',
        'canvas_updated_at',
        'synced_at',
        'external_url',
        'next_sha256',
        'locked_place',
      ]) {
        if (!optional(row[field], isString)) {
          faults.push(
            `${rowAt}.${field} is ${JSON.stringify(row[field])}, not a string`,
          );
        }
      }
      if (!optional(row.published, isBoolean)) {
        faults.push(
          `${rowAt}.published is ${JSON.stringify(row.published)}, not true or false`,
        );
      }
      for (const field of ['relink', 'lock_found', 'rename_asked', 'aside']) {
        if (!optional(row[field], isBoolean)) {
          faults.push(
            `${rowAt}.${field} is ${JSON.stringify(row[field])}, not true or false`,
          );
        }
      }
      if (!optional(row.indent, isIndent)) {
        faults.push(
          `${rowAt}.indent is ${JSON.stringify(row.indent)}, not a whole number of 0 or more`,
        );
      }
      if (row.module_item_id != null && isCanvasId(row.module_item_id)) {
        const key = String(row.module_item_id);
        if (moduleItemOwner.has(key)) {
          faults.push(
            `${rowAt}.module_item_id ${key} is also the module item of ${JSON.stringify(moduleItemOwner.get(key))}; one module item is one row`,
          );
        } else {
          moduleItemOwner.set(key, itemPath);
        }
      }
    }
  }

  for (const [ref, row] of Object.entries(data.files)) {
    const rowAt = where('files', ref);
    const keyFault = pathKeyFault(ref);
    if (keyFault) {
      faults.push(`${rowAt}: the key ${keyFault}`);
      continue;
    }
    if (!isPlainObject(row)) {
      faults.push(`${rowAt} is not an object`);
      continue;
    }
    for (const field of ['canvas_file_id', 'canvas_folder_id']) {
      if (!optional(row[field], isCanvasId)) {
        faults.push(
          `${rowAt}.${field} is ${JSON.stringify(row[field])}, not a Canvas id`,
        );
      }
    }
    if (!optional(row.earlier_ids, isIdList)) {
      faults.push(
        `${rowAt}.earlier_ids is ${JSON.stringify(row.earlier_ids)}, not a list of Canvas ids`,
      );
    }
    if (!optional(row.aside, isBoolean)) {
      faults.push(
        `${rowAt}.aside is ${JSON.stringify(row.aside)}, not true or false`,
      );
    }
    for (const field of [
      'canvas_url',
      'sha256',
      'canvas_name',
      'canvas_updated_at',
    ]) {
      if (!optional(row[field], isString)) {
        faults.push(
          `${rowAt}.${field} is ${JSON.stringify(row[field])}, not a string`,
        );
      }
    }
  }

  for (const [name, icon] of Object.entries(data.icons)) {
    const rowAt = where('icons', name);
    if (!isPlainObject(icon)) {
      faults.push(`${rowAt} is not an object`);
      continue;
    }
    if (!optional(icon.canvas_file_id, isCanvasId)) {
      faults.push(
        `${rowAt}.canvas_file_id is ${JSON.stringify(icon.canvas_file_id)}, not a Canvas id`,
      );
    }
  }

  const pending = data.pending_locks;
  if (!optional(pending, isPlainObject)) {
    faults.push('pending_locks is not an object');
  } else {
    for (const [id, name] of Object.entries(pending || {})) {
      if (isCanvasId(id) && isString(name)) continue;
      faults.push(
        `${where('pending_locks', id)} is ${JSON.stringify(name)}, not the ` +
          'name of a file under its Canvas id',
      );
    }
  }

  const unlocks = data.pending_unlocks;
  if (!optional(unlocks, isPlainObject)) {
    faults.push('pending_unlocks is not an object');
  } else {
    for (const [id, file] of Object.entries(unlocks || {})) {
      if (
        isCanvasId(id) &&
        isPlainObject(file) &&
        isString(file.name) &&
        optional(file.updated_at, isString)
      ) {
        continue;
      }
      faults.push(
        `${where('pending_unlocks', id)} is ${JSON.stringify(file)}, not a ` +
          'file with its name under its Canvas id',
      );
    }
  }

  const left = data.left_files;
  if (!optional(left, isPlainObject)) {
    faults.push('left_files is not an object');
  } else {
    for (const [id, file] of Object.entries(left || {})) {
      if (
        isCanvasId(id) &&
        isPlainObject(file) &&
        isString(file.name) &&
        optional(file.folder_id, isCanvasId) &&
        optional(file.closed, isBoolean) &&
        optional(file.earlier_ids, isIdList)
      ) {
        continue;
      }
      faults.push(
        `${where('left_files', id)} is ${JSON.stringify(file)}, not a file ` +
          'with its name under its Canvas id',
      );
    }
  }

  const unanswered = data.unanswered_uploads;
  if (!optional(unanswered, isPlainObject)) {
    faults.push('unanswered_uploads is not an object');
  } else {
    for (const [ref, place] of Object.entries(unanswered || {})) {
      if (
        isPlainObject(place) &&
        isString(place.name) &&
        optional(place.folder, isString) &&
        optional(place.folder_id, isCanvasId) &&
        optional(place.sha256, isString) &&
        (place.folder != null || place.folder_id != null)
      ) {
        continue;
      }
      faults.push(
        `${where('unanswered_uploads', ref)} is ${JSON.stringify(place)}, ` +
          'not the name and the folder of a file',
      );
    }
  }

  const creates = data.unanswered_creates;
  if (!optional(creates, isPlainObject)) {
    faults.push('unanswered_creates is not an object');
  } else {
    for (const [key, mark] of Object.entries(creates || {})) {
      if (mark === true) continue;
      if (
        isPlainObject(mark) &&
        MADE_IN_NO_MODULE.has(mark.type) &&
        isString(mark.title) &&
        optional(mark.seen, isIdList)
      ) {
        continue;
      }
      faults.push(
        `${where('unanswered_creates', key)} is ${JSON.stringify(mark)}, ` +
          'not `true` and not the type and the title of what was sent',
      );
    }
  }

  const places = data.locked_places;
  if (!optional(places, isPlainObject)) {
    faults.push('locked_places is not an object');
  } else {
    for (const [ref, name] of Object.entries(places || {})) {
      if (isString(name)) continue;
      faults.push(
        `${where('locked_places', ref)} is ${JSON.stringify(name)}, not the ` +
          'name of a file under the path of its binary',
      );
    }
  }

  return faults;
}

/** How many faults a refusal lists before it says how many more there are. */
const FAULTS_SHOWN = 5;

/**
 * Refuse a state whose shape is wrong, naming the row and the field, through
 * the same message as an unparseable one (`refuseUnreadableState`): the usual
 * cause is the same half-finished merge, and the way back is the same.
 */
function refuseMalformedState(file, raw, faults) {
  const shown = faults.slice(0, FAULTS_SHOWN);
  const more = faults.length - shown.length;
  refuseUnreadableState(
    file,
    raw,
    `its contents do not have the shape a sync state has:\n` +
      shown.map((fault) => `  - ${fault}`).join('\n') +
      (more > 0 ? `\n  - and ${more} more` : '') +
      '\nFix those rows by hand, or restore the file as below',
  );
}

/**
 * What `loadState` runs on a state it has read, after the schema's migrations
 * and before the check of its shape. Each hook is upgrade code: a module of
 * its own that takes the parsed state and changes it in place, registered by
 * one line below and required nowhere else. With none registered a file loads
 * as it is.
 *
 * @type {Array<(data: object) => void>}
 */
const LOAD_HOOKS = [];
LOAD_HOOKS.push(require('./legacy-last-sync'));
LOAD_HOOKS.push(require('./legacy-file-folders'));

/**
 * Load the sync state. Returns the parsed object, or a fresh empty state when
 * the file is missing. Pass `{ allowNull: true }` to get null instead of that
 * default, which is how a command tells a first run from a synced course.
 *
 * Missing is the only absence there is. A file that is on disk and unreadable is
 * refused instead — see `refuseUnreadableState`. A file of an older schema is
 * brought up to this one by the migrations in `lib/project/sync-file.js`, in
 * memory, and the next save writes it; one no migration leads up from is
 * refused rather than guessed at, because two schemas that key items
 * differently make a wrong guess push duplicates to Canvas, and
 * `reset-sync-state` followed by a push is its way back. A file a newer
 * Coursewright wrote is refused naming the way to that version, and never a
 * reset: this version would write over what it cannot read. A state describing
 * a different Canvas course is refused as well — see `assertStateMatchesEnv` —
 * except under `{ skipEnvCheck: true }`, which `init` passes because it is the
 * command that repairs exactly that mismatch. What only reads the ids to build links, the
 * export and the preview, does not come through here at all: `readSyncFile` in
 * `lib/project/sync-file.js` is their reader, and it refuses nothing.
 *
 * @param {object}  [options]
 * @param {boolean} [options.allowNull]    - Return null rather than an empty state.
 * @param {boolean} [options.skipEnvCheck] - Skip the course-identity refusal.
 * @param {string}  [options.file]         - Injection point for tests.
 * @param {string}  [options.courseDir]    - The course folder, whose spelling
 *   of a path the keys take. The `course/` beside the file when not given.
 * @param {object}  [options.env]          - Injection point for tests.
 * @returns {object|null}
 */
function loadState(options = {}) {
  const {
    allowNull = false,
    skipEnvCheck = false,
    file = SYNC_FILE,
    courseDir = path.join(path.dirname(file), 'course'),
    env = process.env,
  } = options;

  if (fs.existsSync(file)) {
    // Read outside the try on purpose: a file this process cannot open at all
    // is an environment fault with a stack worth keeping, not a decision this
    // tool made about the sync state's contents.
    const raw = fs.readFileSync(file, 'utf8');
    let data;
    try {
      data = parseJson(raw);
    } catch {
      refuseUnreadableState(file, raw, 'it could not be parsed as JSON');
    }
    // A 0-byte file never gets this far: nothing is not JSON either, so the
    // parse above throws on it. `null` and the other falsy literals do parse,
    // and say the same thing — the file is there and states nothing — so they
    // stop in the same place rather than at the containers below.
    if (!data || typeof data !== 'object') {
      refuseUnreadableState(file, raw, 'it holds no sync state');
    }
    const migrated = migrateSyncFile(data);
    if (migrated.status === 'newer') {
      throw new RefusalError(
        `${file} has schema_version ${data.schema_version}, which a newer ` +
          'Coursewright wrote; this version reads up to ' +
          `${SCHEMA_VERSION}. Run \`npm install\` if package.json already ` +
          'names a newer Coursewright; if it does not, install the version ' +
          'that wrote the file (`npm install coursewright@<version>`), or ' +
          'use the clone of this course that runs it. Do not reset the sync ' +
          'state: the newer file holds the Canvas ids of every item.',
      );
    }
    if (migrated.status === 'unknown') {
      // The next deliberate stop in this file, and the same kind: the author is
      // told which schema they have and the one command that upgrades it.
      throw new RefusalError(
        `${file} has schema_version ${JSON.stringify(data.schema_version)}, ` +
          `but this version only reads ${SCHEMA_VERSION}. ` +
          'Run `npx coursewright reset-sync-state` and push again to rebuild it.',
      );
    }
    data = migrated.data;
    // The file is committed and hand-editable, so a container someone trimmed
    // comes back present rather than as an undefined every caller must guard.
    if (!data.modules) data.modules = {};
    if (!data.icons) data.icons = {};
    if (!data.files) data.files = {};
    for (const hook of LOAD_HOOKS) hook(data);
    const faults = stateFaults(data);
    if (faults.length > 0) refuseMalformedState(file, raw, faults);
    data = respell(data, spelledOnDisk(courseDir));
    if (skipEnvCheck) return data;
    return assertStateMatchesEnv(data, env);
  }

  if (allowNull) return null;

  return emptyState(env);
}

/**
 * Write the sync state atomically (write to a temp file, then rename), so an
 * interrupted run leaves the previous state intact rather than half a file.
 *
 * The temp name is this write's own, pid and random suffix both: with one
 * fixed `.tmp` name, two processes saving at once wrote into the same temp
 * file, and the rename could put one's half-written bytes in place. The project
 * lock (`lib/project/lock.js`) keeps two writing commands apart; this keeps a save
 * whole even without it. A temp file the rename never took is removed.
 *
 * The file gets every path with its accented letters in one character each,
 * whatever form the folders of this machine list them in, so two authors do
 * not rewrite each other's keys. `state` itself is left as it is.
 *
 * @param {object} state
 * @param {string} [file] - Injection point for tests.
 */
function saveState(state, file = SYNC_FILE) {
  const tmpFile =
    `${file}.tmp-${process.pid}-` + crypto.randomBytes(4).toString('hex');
  try {
    const written = respell(state, composed);
    fs.writeFileSync(tmpFile, JSON.stringify(written, null, 2) + '\n', {
      encoding: 'utf8',
      flag: 'wx',
    });
    fs.renameSync(tmpFile, file);
  } catch (err) {
    fs.rmSync(tmpFile, { force: true });
    throw err;
  }
}

/**
 * Get or create the module entry for a local folder, shallow-merging `fields`
 * (`canvas_module_id`, `name`, `position`) over what is already there.
 *
 * Keys whose value is `undefined` are skipped, so a caller assembling `fields`
 * from a partial Canvas response cannot blank out a name it simply did not ask
 * for. `items` and `item_order` are always present afterwards.
 *
 * @param {object} state
 * @param {string} folder - Local module folder name, e.g. '01-introduction'.
 * @param {object} [fields]
 * @returns {object} The module entry.
 */
function ensureModule(state, folder, fields = {}) {
  if (!state.modules) state.modules = {};

  let entry = state.modules[folder];
  if (!entry) {
    // Seeded in reading order: what the module is, then its order, then the bulk.
    entry = {};
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) entry[key] = value;
    }
    entry.item_order = [];
    entry.items = {};
    state.modules[folder] = entry;
    return entry;
  }

  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) entry[key] = value;
  }
  if (!Array.isArray(entry.item_order)) entry.item_order = [];
  if (!entry.items) entry.items = {};
  return entry;
}

/**
 * The module entry for a local folder, or null.
 */
function getModule(state, folder) {
  const entry = state.modules && state.modules[folder];
  return entry || null;
}

/**
 * Remove a module and everything it holds.
 *
 * Deliberately asymmetric with `renameFolder`: the rows in `state.files` for
 * binaries that lived in this folder are left alone. Removal is not relocation
 * — the Canvas files behind those rows are still live, and dropping the rows
 * silently would strand them, unreachable to any later prune.
 *
 * **Call this only where the Canvas module is already gone or goes in the same
 * action**: `drop-base-module`, `delete-canvas-module` and
 * `delete-local-module` in `lib/sync/apply.js`. The module row is what tells a
 * later run "the author deleted this" from "this tool has never seen it" —
 * drop it while the Canvas module is still there and `planModuleMetadata`
 * emits `create-local-module`, writing the folder back to disk, while
 * `planModuleOrphan` returns before it can offer the module to
 * `--prune-canvas`. `cli/delete-module.js` used to call this unconditionally
 * and clear the matching `state.files` rows on the way past, and did exactly
 * that damage on every run.
 *
 * There is one caller that breaks the rule knowingly: `dropRowsRenumberedOver`
 * in `cli/canvas/sync-renames.js`, for the single case where the renumber that follows
 * a deletion is about to move another module onto this one's folder name. Two
 * modules cannot share a key, so one of the two Canvas identities has to go
 * unrecorded, and stranding the deleted module's is the lesser harm — the
 * alternative hands the surviving folder the dead module's ids. It is the only
 * place in this repository that strands a Canvas object on purpose, and the
 * only one that prints what it stranded.
 *
 * @returns {object|null} The removed entry, or null when the folder had none.
 */
function deleteModule(state, folder) {
  const entry = state.modules && state.modules[folder];
  if (!entry) return null;
  delete state.modules[folder];
  return entry;
}

/**
 * Rename a module folder, rewriting the paths of every item inside it.
 *
 * The module's own key changes and so does the leading segment of each item
 * path, because an item path always starts with the folder that holds it. Both
 * `item_order` and the `items` map keep their existing order, so the rename does
 * not read as a reorder in the next three-way comparison.
 *
 * Merging two modules is refused rather than done silently: the destination's
 * Canvas ids would survive and the source's would be lost, leaving live Canvas
 * objects that nothing in this file points at any more.
 *
 * `state.files` is keyed by the same kind of path too, and its rows for embedded
 * binaries under this folder are re-keyed along with everything else. Nothing
 * moved on Canvas — only the local address of those files changed — so a row
 * left behind would name an address that no longer exists, and the next push
 * would upload the binary again under its new path and leave a live Canvas file
 * that nothing reconciles or prunes.
 *
 * @returns {boolean} True when something moved; false when `from` is unknown.
 * @throws {Error} When `to` already names a module.
 */
function renameFolder(state, from, to) {
  if (!state.modules) state.modules = {};
  if (from === to) return false;

  const entry = state.modules[from];
  if (!entry) return false;

  if (state.modules[to]) {
    throw new Error(
      `Cannot rename module folder ${from} to ${to}: the sync state already ` +
        'holds a module there. Merging the two would drop one set of Canvas ' +
        'ids and leave the objects behind them unreachable.',
    );
  }

  const rewrite = (itemPath) => {
    const posix = toPosixPath(itemPath);
    return posix.startsWith(`${from}/`)
      ? `${to}/${posix.slice(from.length + 1)}`
      : posix;
  };

  if (entry.items) {
    const items = {};
    for (const [itemPath, row] of Object.entries(entry.items)) {
      items[rewrite(itemPath)] = row;
    }
    entry.items = items;
  }
  if (Array.isArray(entry.item_order)) {
    entry.item_order = entry.item_order.map(rewrite);
  }

  if (state.files) {
    const files = {};
    for (const [filePath, row] of Object.entries(state.files)) {
      files[rewrite(filePath)] = row;
    }
    state.files = files;
  }
  moveUploadMarks(state, rewrite);
  moveMarks(state, 'locked_places', rewrite);
  moveMarks(state, 'unanswered_creates', (key) =>
    key === from ? to : rewrite(key),
  );

  state.modules = rekey(state.modules, from, to);
  return true;
}

/**
 * Find the row for an item path in whichever module holds it.
 *
 * Callers rarely know the module: they have a path from the working tree, or
 * from a Canvas item they just matched, and the module is what they are trying
 * to learn.
 *
 * @returns {{folder: string, entry: object}|null}
 */
function getItem(state, itemPath) {
  const wanted = toPosixPath(itemPath);
  for (const [folder, entry] of Object.entries(state.modules || {})) {
    if (entry && entry.items && entry.items[wanted]) {
      return { folder, entry: entry.items[wanted] };
    }
  }
  return null;
}

/**
 * Put a path into a module's base order right after the nearest of its
 * predecessors the order already holds, taking out any slot it had first.
 *
 * `predecessors` is every path before this one in the order the module ends
 * in, nearest last (`predecessorsIn` in `lib/sync/plan.js`). The nearest one
 * the order holds decides; one it does not hold, such as a create that failed
 * earlier in the run, is passed over for the one before it. When none of them
 * is in the order, the path goes first, and that holds for an empty list and a
 * list with nothing ordered in it alike: either way every path the order holds
 * comes after this one in the module's order. That is all the planner reads
 * off it, because `decideOrdering` compares only the paths base, local and
 * Canvas share, so only where this path sits relative to the ordered ones has
 * to be right.
 *
 * @param {string[]} order - A module's `item_order`, changed in place.
 * @param {string} key - The path, already in POSIX form.
 * @param {string[]} predecessors
 * @returns {string[]} `order`.
 */
function placeAfterPredecessors(order, key, predecessors) {
  const own = order.indexOf(key);
  if (own !== -1) order.splice(own, 1);
  for (let index = predecessors.length - 1; index >= 0; index -= 1) {
    const at = order.indexOf(toPosixPath(predecessors[index]));
    if (at !== -1) {
      order.splice(at + 1, 0, key);
      return order;
    }
  }
  order.unshift(key);
  return order;
}

/**
 * Write the row for an item path into a module, and make sure it lives in
 * exactly one.
 *
 * A path is unique across the whole state, so writing it here removes any row
 * the same path had in another module — the v4 equivalent of v3's
 * `removeItemFromOtherModules`, and what makes "the author moved this item to
 * another module" a single call. The path joins the module's `item_order` when
 * it is not in it yet; an item already ordered keeps its slot.
 *
 * Where it joins is the caller's to say. With `predecessors`, the paths before
 * it in the order the module ends in, it goes in after the nearest one already
 * ordered (`placeAfterPredecessors`): what a sync engine create records, so
 * that an item added between two others is not recorded as the module's last
 * and read on the next run as a reorder. Without them it goes at the end. With
 * `reposition` as well, an item already ordered is moved to that slot too,
 * which is what a move into this module needs: the rename that brought its row
 * here put it at the end.
 *
 * The module has to exist. Creating one here would give it no
 * `canvas_module_id`, and a module row that names no Canvas module is a row the
 * next push cannot reconcile.
 *
 * @param {object} state
 * @param {string} folder
 * @param {string} itemPath
 * @param {object} entry
 * @param {{predecessors?: string[], reposition?: boolean}} [placement]
 * @returns {object} The stored entry.
 * @throws {Error} When `folder` names no module.
 */
function setItem(state, folder, itemPath, entry, placement = {}) {
  const target = state.modules && state.modules[folder];
  if (!target) {
    throw new Error(
      `Cannot record ${toPosixPath(itemPath)}: the sync state has no module ` +
        `${folder}. Call ensureModule first, with the Canvas module id.`,
    );
  }

  const key = toPosixPath(itemPath);
  for (const [otherFolder, other] of Object.entries(state.modules)) {
    if (otherFolder === folder) continue;
    if (other && other.items && other.items[key]) {
      delete other.items[key];
      if (Array.isArray(other.item_order)) {
        other.item_order = other.item_order.filter((p) => p !== key);
      }
    }
  }

  if (!target.items) target.items = {};
  if (!Array.isArray(target.item_order)) target.item_order = [];
  target.items[key] = entry;
  const ordered = target.item_order.includes(key);
  if (
    Array.isArray(placement.predecessors) &&
    (!ordered || placement.reposition)
  ) {
    placeAfterPredecessors(target.item_order, key, placement.predecessors);
  } else if (!ordered) {
    target.item_order.push(key);
  }
  return entry;
}

/**
 * Remove an item row, and its slot in the base order, from whichever module
 * holds it.
 *
 * @returns {object|null} The removed entry, or null when no module held it.
 */
function deleteItem(state, itemPath) {
  const key = toPosixPath(itemPath);
  for (const entry of Object.values(state.modules || {})) {
    if (entry && entry.items && entry.items[key]) {
      const removed = entry.items[key];
      delete entry.items[key];
      if (Array.isArray(entry.item_order)) {
        entry.item_order = entry.item_order.filter((p) => p !== key);
      }
      return removed;
    }
  }
  return null;
}

/**
 * Move an item's row from one path to another, keeping its Canvas ids and its
 * place in the base order.
 *
 * Every command that renames a file calls this — `renumber`, `move-item`,
 * `rename-item`, `movetomodule-item`, `move-module`, `rename-module` — so that
 * the common case never reaches the hash-based rename detection at all. Within a
 * module the row is re-keyed and `item_order` is edited in place at the same
 * index, because the base order has to describe the same sequence it did before
 * the rename. Across modules the row leaves the source order and joins the end
 * of the destination's: this helper knows nothing of the destination's other
 * items. The sync engine moves it to its slot afterwards, when the Canvas move
 * that follows records its row (`moveCanvasItem` in `lib/sync/apply.js`).
 *
 * A path that was never synced is not an error: the tool renames untracked files
 * all the time, and there is simply nothing to move. Renaming onto a path the
 * state already knows is an error, though — the row underneath would be
 * overwritten, one item would inherit another's Canvas ids, and the next push
 * would duplicate content rather than update it.
 *
 * This helper only ever moves a single item. Directories are `renameFolder`'s
 * job, deliberately kept separate: guessing which of the two a caller meant is
 * how a folder rename ends up half-applied.
 *
 * @returns {boolean} True when a row moved; false when `from` is unknown.
 * @throws {Error} When `to` is already taken, or its module does not exist.
 */
function renamePath(state, from, to) {
  const fromPath = toPosixPath(from);
  const toPath = toPosixPath(to);
  if (fromPath === toPath) return false;

  const found = getItem(state, fromPath);
  if (!found) return false;

  if (getItem(state, toPath)) {
    throw new Error(
      `Cannot rename ${fromPath} to ${toPath}: the sync state already holds a ` +
        'row for that path. Overwriting it would hand one item the Canvas ids ' +
        'of another, and the next push would duplicate content instead of ' +
        'updating it.',
    );
  }

  const source = state.modules[found.folder];

  if (moduleFolderOf(fromPath) === moduleFolderOf(toPath)) {
    source.items = rekey(source.items, fromPath, toPath);
    if (Array.isArray(source.item_order)) {
      // In place, at the same index: a rename is not a reorder. A row that had
      // no slot in the base order does not gain one here.
      const index = source.item_order.indexOf(fromPath);
      if (index !== -1) source.item_order[index] = toPath;
    }
    return true;
  }

  const destFolder = moduleFolderOf(toPath);
  const destination = state.modules[destFolder];
  if (!destination) {
    throw new Error(
      `Cannot move ${fromPath} to ${toPath}: the sync state has no module ` +
        `${destFolder}. Create it with ensureModule and its Canvas module id ` +
        'first, so the moved item lands in a module push can reconcile.',
    );
  }

  delete source.items[fromPath];
  if (Array.isArray(source.item_order)) {
    source.item_order = source.item_order.filter((p) => p !== fromPath);
  }

  if (!destination.items) destination.items = {};
  if (!Array.isArray(destination.item_order)) destination.item_order = [];
  destination.items[toPath] = found.entry;
  if (!destination.item_order.includes(toPath)) {
    destination.item_order.push(toPath);
  }
  return true;
}

/**
 * The key a row is parked under while a batch of renames is half applied.
 *
 * Underscore-prefixed because no synced path is: files and folders starting
 * with `_` are internal and never reach Canvas, so this can never collide with
 * a real one.
 */
const RENAME_TEMP_KEY = '__cw_rename_';

/**
 * Re-key the marks of `unanswered_uploads` or of `locked_places`, which are by
 * the path of a binary,
 * or those of `unanswered_creates`, by the path of an item or a module folder.
 * The place in a mark stays as it is: the upload went to the name and the folder
 * the file had then, and that is where the next run looks. A mark that would land
 * on another one keeps its old key, so that neither is lost.
 *
 * @returns {number} How many moved.
 */
function moveMarks(state, field, rewrite) {
  const marks = Object.entries(state[field] || {});
  const goes = marks.filter(([ref]) => rewrite(ref) !== ref);
  if (goes.length === 0) return 0;
  const next = Object.fromEntries(
    marks.filter(([ref]) => rewrite(ref) === ref),
  );
  let moved = 0;
  for (const [ref, place] of goes) {
    const isTaken = next[rewrite(ref)] !== undefined;
    next[isTaken ? ref : rewrite(ref)] = place;
    if (!isTaken) moved += 1;
  }
  state[field] = next;
  return moved;
}
const moveUploadMarks = (state, rewrite) =>
  moveMarks(state, 'unanswered_uploads', rewrite);

/**
 * Carry a batch of local renames into the state: the item row at each path, and
 * everything under a path that is a directory, `state.files` rows included.
 *
 * The renaming commands hand this the list they have just applied to disk.
 * Applying them one at a time would not do — `renumber` routinely shifts
 * several files into each other's slots, and `renamePath` refuses to overwrite
 * a live row, rightly, since the destination's Canvas ids would be lost. So
 * every row goes to a temporary key inside its own module first and on to its
 * destination second: the same two passes the filesystem renames already use.
 *
 * The marks of uploads without an answer go along (`moveUploadMarks`), also of a
 * file whose item has no row, because the run ended before it had one.
 *
 * A `from` the state never knew moves nothing and is not an error — the tool
 * renames untracked files all the time. A destination still held by a row this
 * batch did not move is a different matter: that is a rename onto a file that
 * was already there, and the row goes back where it came from rather than stay
 * parked under a temporary key in a file that is committed to git.
 *
 * Module folders are `renameFolders`' job. A module has a key of its own in
 * `state.modules`, and it has to move together with the paths inside it.
 *
 * @param {object} state
 * @param {Array<{from: string, to: string, stays?: string[]}>} moves -
 *   Repo-relative paths. `stays` are items under a directory whose rows keep
 *   their paths: another file is at the new place of each.
 * @returns {number} How many rows of items and of files moved, and how many
 *   marks.
 */
function renamePaths(state, moves) {
  const itemMoves = [];
  const fileMoves = new Map();
  const markMoves = new Map();

  for (const move of moves || []) {
    const from = toPosixPath(move.from);
    const to = toPosixPath(move.to);
    if (from === to) continue;

    const under = `${from}/`;
    const rewrite = (p) => (p === from ? to : `${to}/${p.slice(under.length)}`);

    if (getItem(state, from)) itemMoves.push({ from, to });
    for (const { itemPath } of allItems(state)) {
      if (itemPath.startsWith(under) && !move.stays?.includes(itemPath)) {
        itemMoves.push({ from: itemPath, to: rewrite(itemPath) });
      }
    }
    for (const filePath of Object.keys(state.files || {})) {
      if (filePath === from || filePath.startsWith(under)) {
        fileMoves.set(filePath, rewrite(filePath));
      }
    }
    for (const ref of [
      ...Object.keys(state.unanswered_uploads || {}),
      ...Object.keys(state.locked_places || {}),
      ...Object.keys(state.unanswered_creates || {}),
    ]) {
      if (ref === from || ref.startsWith(under)) {
        markMoves.set(ref, rewrite(ref));
      }
    }
  }

  // A flat map has no half-applied state to collide with, so one pass does it.
  if (fileMoves.size > 0) {
    const files = {};
    for (const [filePath, row] of Object.entries(state.files)) {
      files[fileMoves.get(filePath) || filePath] = row;
    }
    state.files = files;
  }

  // An item dragged into a module folder that has never been pushed needs
  // somewhere to land. The module is recorded without a Canvas id; the next
  // push creates it on Canvas and fills the id in.
  for (const { to } of itemMoves) {
    const folder = moduleFolderOf(to);
    if (folder && !(state.modules && state.modules[folder])) {
      ensureModule(state, folder);
    }
  }

  const parked = [];
  itemMoves.forEach(({ from, to }, index) => {
    const temp = `${moduleFolderOf(from)}/${RENAME_TEMP_KEY}${index}`;
    if (renamePath(state, from, temp)) parked.push({ temp, from, to });
  });

  // The rows of the files count: a binary can move without an item whose row
  // moves, with a page that is merged into one of another module, and a caller
  // saves the state only for a move that was counted.
  let moved = fileMoves.size;
  moved += moveUploadMarks(state, (ref) => markMoves.get(ref) ?? ref);
  moved += moveMarks(
    state,
    'locked_places',
    (ref) => markMoves.get(ref) ?? ref,
  );
  // Counted as well: an item whose create got no answer has no row, and its
  // mark is all the state has of it.
  moved += moveMarks(
    state,
    'unanswered_creates',
    (key) => markMoves.get(key) ?? key,
  );
  for (const { temp, from, to } of parked) {
    try {
      renamePath(state, temp, to);
      moved++;
    } catch {
      renamePath(state, temp, from);
    }
  }
  return moved;
}

/**
 * Carry a batch of module-folder renames into the state, in the same two passes
 * and for the same reason: renumbering the modules moves each of them into the
 * slot its neighbour is still occupying.
 *
 * @param {object} state
 * @param {Array<{from: string, to: string}>} moves - Module folder names.
 * @returns {number} How many modules moved.
 */
function renameFolders(state, moves) {
  const parked = [];
  const bare = [];
  (moves || []).forEach((move, index) => {
    const from = toPosixPath(move.from);
    const to = toPosixPath(move.to);
    if (from === to) return;
    const temp = `${RENAME_TEMP_KEY}${index}`;
    if (renameFolder(state, from, temp)) parked.push({ temp, from, to });
    else bare.push({ from, to });
  });

  // A module whose create got no answer has no row, and its mark is all the
  // state has of it (`unanswered_creates`). All at once, since two folders can
  // change places.
  let moved = moveMarks(state, 'unanswered_creates', (key) => {
    const move = bare.find(
      ({ from }) => key === from || key.startsWith(`${from}/`),
    );
    return move ? `${move.to}${key.slice(move.from.length)}` : key;
  });
  for (const { temp, from, to } of parked) {
    try {
      renameFolder(state, temp, to);
      moved++;
    } catch {
      renameFolder(state, temp, from);
    }
  }
  return moved;
}

/**
 * Every item row in the state, flattened.
 *
 * Order carries no meaning to a caller, but it is deterministic anyway — modules
 * in the order the file lists them, items in `item_order`, then any row the
 * order does not mention — so that a report built from this reads the same twice
 * running.
 *
 * @returns {Array<{folder: string, itemPath: string, entry: object}>}
 */
function allItems(state) {
  const rows = [];
  for (const [folder, entry] of Object.entries(state.modules || {})) {
    if (!entry || !entry.items) continue;
    const seen = new Set();
    for (const itemPath of entry.item_order || []) {
      if (entry.items[itemPath] && !seen.has(itemPath)) {
        seen.add(itemPath);
        rows.push({ folder, itemPath, entry: entry.items[itemPath] });
      }
    }
    for (const [itemPath, row] of Object.entries(entry.items)) {
      if (!seen.has(itemPath)) rows.push({ folder, itemPath, entry: row });
    }
  }
  return rows;
}

module.exports = {
  SYNC_FILE,
  allItems,
  assertStateMatchesEnv,
  deleteItem,
  deleteModule,
  emptyState,
  ensureModule,
  getItem,
  getModule,
  loadState,
  placeAfterPredecessors,
  renameFolder,
  renameFolders,
  renamePath,
  renamePaths,
  saveState,
  setItem,
};
