const fs = require('fs');
const path = require('path');

/**
 * `.canvas-sync.json`, read and never written.
 *
 * The sync file is part of the project format: committed, keyed by the path
 * of each file under `course/`, and read by more than the sync. The export
 * footnotes a cross-link with the Canvas id of its target, the preview links a
 * quiz card to its Canvas page, and the VS Code extension reads it on its own.
 * None of them needs the sync engine's rules for it, so this reader is core
 * and asks only what they ask: where the course lives in Canvas, and which
 * row each path has.
 *
 * It is lenient where `loadState` in `lib/sync/state.js` is strict. That
 * loader refuses a file it cannot trust, because a sync that guessed would
 * push duplicates or delete the wrong thing; a reader that only builds links
 * loses nothing by answering null, and a preview or an export is worth
 * finishing without them. `lib/sync/state.js` stays the only writer and the
 * only strict loader.
 */

/** The file's name, in the project folder beside `course.config.yml`. */
const SYNC_FILE_NAME = '.canvas-sync.json';

/**
 * The schema this version reads and writes. There is deliberately no
 * migration between schemas (`loadState` says why), so a file of another one
 * is read here as no file at all.
 */
const SCHEMA_VERSION = 4;

/**
 * A Canvas base URL in the one shape `.env`, `.canvas-sync.json` and every
 * human-facing Canvas link are written in: no trailing slash, no `/api/v1`
 * suffix. `init` writes `.env` through here, so a value that came from `init`
 * already satisfies it; a hand-edited or hand-copied one may not.
 *
 * It lives beside the reader because the sync file stores an address in this
 * shape, and everything that compares or builds one needs the same rule:
 * `lib/sync/state.js` compares `.env` against the sync file, `cli/canvas/init.js`
 * writes both, `lib/canvas/icons.js` and `src/plugins/remark-reference-item.js`
 * put it in front of a site-root-relative path to get a link a human can
 * click.
 *
 * `getConfig` in `lib/canvas/client.js` keeps its own, narrower trim rather
 * than calling this: two jobs on the same string. This one produces the
 * canonical identity a stored URL is compared against and a link is built
 * from; `getConfig` only makes the address safe to concatenate an API path
 * onto, and leaving the two apart is what keeps the HTTP client sending
 * requests to the address it was given.
 *
 * @param {string} url - Any base URL, including a missing or empty one.
 * @returns {string} The normalised URL, or '' when there was nothing to
 *   normalise.
 */
function normaliseBaseUrl(url) {
  if (!url) return '';
  return String(url)
    .replace(/\/+$/, '')
    .replace(/\/api\/v1$/, '')
    .replace(/\/+$/, '');
}

/** The sync file of the project in `projectDir`. */
function syncFilePath(projectDir) {
  return path.join(projectDir, SYNC_FILE_NAME);
}

/** A value that can hold rows or fields: a plain object, not an array. */
function isRecord(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * What the sync file says, or null when it says nothing this version can use.
 *
 * - `canvasBaseUrl`: the course's Canvas address through `normaliseBaseUrl`,
 *   '' when the file names none.
 * - `courseId`: the course id as the file holds it, or null when the file
 *   claims no course. `course_id: 0` is how the file spells that: a sync file
 *   written while `CANVAS_COURSE_ID` was unset carries it, and a URL built
 *   from it (`/courses/0/…`) resolves nowhere.
 * - `items`: every item row, keyed by its path under `course/` as the file
 *   spells it. A path in two modules keeps the later module's row.
 *
 * Null for a file that is missing, cannot be read or parsed, holds no object,
 * or has another `schema_version`.
 *
 * @param {string} file - The sync file's path (`syncFilePath(projectDir)`).
 * @returns {{canvasBaseUrl: string, courseId: (number|string|null),
 *   items: Map<string, object>}|null}
 */
function readSyncFile(file) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  if (!isRecord(data) || data.schema_version !== SCHEMA_VERSION) return null;

  const items = new Map();
  const modules = isRecord(data.modules) ? data.modules : {};
  for (const module of Object.values(modules)) {
    if (!isRecord(module) || !isRecord(module.items)) continue;
    for (const [itemPath, row] of Object.entries(module.items)) {
      if (isRecord(row)) items.set(itemPath, row);
    }
  }

  const claimsCourse = data.course_id != null && Number(data.course_id) !== 0;
  return {
    canvasBaseUrl: normaliseBaseUrl(String(data.canvas_base_url || '').trim()),
    courseId: claimsCourse ? data.course_id : null,
    items,
  };
}

module.exports = {
  SCHEMA_VERSION,
  SYNC_FILE_NAME,
  normaliseBaseUrl,
  readSyncFile,
  syncFilePath,
};
