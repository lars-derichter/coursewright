const fs = require('fs');
const path = require('path');

const { parseJson } = require('../text-form');
const { respell, spelledOnDisk } = require('./sync-paths');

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
 * The schema this version writes. A file of an older one is read through the
 * migrations below; one of a newer one, or of an older one no migration
 * leads up from, is no file this version can use.
 *
 * A field added to the schema needs no new version: the strict loader passes
 * a field it does not know, and a reader that does not know a field ignores
 * it. A new version is for a change an older Coursewright would misread: a
 * renamed or removed field, a field whose meaning changes, rows keyed another
 * way.
 */
const SCHEMA_VERSION = 4;

/**
 * The migrations, keyed by the version each one reads: once the schema is 5,
 * the one under 4 turns a version-4 file into a version-5 one. The table is
 * permanent. Each
 * migration is upgrade code, a module of its own under `sync-migrations/`
 * registered by one line below, and it takes the parsed file and returns it
 * in the next schema, `schema_version` aside, which `migrateSyncFile` sets.
 * None is registered while 4 is current: every release from 1.0.0 on wrote
 * it, and what came before `reset-sync-state` rebuilds.
 *
 * @type {Map<number, (data: object) => object>}
 */
const MIGRATIONS = new Map();

/**
 * Register the migration from schema `from` to `from + 1`. Returns a function
 * that takes it out again, which only tests need.
 *
 * @param {number} from
 * @param {(data: object) => object} migrate
 * @returns {() => void}
 */
function registerMigration(from, migrate) {
  if (!Number.isInteger(from) || from < 1 || from >= SCHEMA_VERSION) {
    throw new Error(
      `A sync-state migration reads a schema below ${SCHEMA_VERSION}, not ${from}.`,
    );
  }
  if (MIGRATIONS.has(from)) {
    throw new Error(`A migration from schema ${from} is registered already.`);
  }
  MIGRATIONS.set(from, migrate);
  return () => MIGRATIONS.delete(from);
}

/**
 * Bring a parsed sync file up to `SCHEMA_VERSION`.
 *
 * - `current`: it is of this schema; `data` is the object it was handed.
 * - `migrated`: it was of the older schema `from`, and `data` is a copy in
 *   this one. The file on disk is unchanged until the next save writes it.
 * - `newer`: a newer Coursewright wrote it. Nothing here can read it, and
 *   nothing may write over it.
 * - `unknown`: no schema this version knows, or an older one no chain of
 *   migrations leads up from.
 *
 * @param {object} data
 * @returns {{status: 'current'|'migrated'|'newer'|'unknown', data?: object,
 *   from?: number}}
 */
function migrateSyncFile(data) {
  const from = data.schema_version;
  if (from === SCHEMA_VERSION) return { status: 'current', data };
  if (!Number.isInteger(from) || from < 1) return { status: 'unknown' };
  if (from > SCHEMA_VERSION) return { status: 'newer' };
  let next = structuredClone(data);
  for (let version = from; version < SCHEMA_VERSION; version++) {
    const migrate = MIGRATIONS.get(version);
    if (!migrate) return { status: 'unknown' };
    next = migrate(next);
    next.schema_version = version + 1;
  }
  return { status: 'migrated', data: next, from };
}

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
 * - `modules`: every module's entry, keyed by its folder.
 * - `items`: every item row, keyed by its path under `course/`. A path in two
 *   modules keeps the later module's row.
 *
 * A key has the Unicode form in which the `course/` beside the file lists the
 * path, whichever form the file has it in (`sync-paths.js`).
 *
 * Null for a file that is missing, cannot be read or parsed, holds no object,
 * or has a `schema_version` that `migrateSyncFile` cannot bring up to this
 * one.
 *
 * @param {string} file - The sync file's path (`syncFilePath(projectDir)`).
 * @returns {{canvasBaseUrl: string, courseId: (number|string|null),
 *   modules: Map<string, object>, items: Map<string, object>}|null}
 */
function readSyncFile(file) {
  let data;
  try {
    data = parseJson(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  const migrated = migrateSyncFile(data);
  if (!migrated.data) return null;
  data = respell(
    migrated.data,
    spelledOnDisk(path.join(path.dirname(file), 'course')),
  );

  const items = new Map();
  const modules = new Map(
    Object.entries(isRecord(data.modules) ? data.modules : {}).filter(
      ([, module]) => isRecord(module),
    ),
  );
  for (const module of modules.values()) {
    if (!isRecord(module.items)) continue;
    for (const [itemPath, row] of Object.entries(module.items)) {
      if (isRecord(row)) items.set(itemPath, row);
    }
  }

  const claimsCourse = data.course_id != null && Number(data.course_id) !== 0;
  return {
    canvasBaseUrl: normaliseBaseUrl(String(data.canvas_base_url || '').trim()),
    courseId: claimsCourse ? data.course_id : null,
    modules,
    items,
  };
}

/** The origin of a Canvas base URL, or null when there is none to read. */
function instanceOriginOf(baseUrl) {
  const normalised = normaliseBaseUrl(baseUrl);
  if (!normalised) return null;
  try {
    return new URL(normalised).origin;
  } catch {
    return null;
  }
}

module.exports = {
  SCHEMA_VERSION,
  SYNC_FILE_NAME,
  instanceOriginOf,
  migrateSyncFile,
  normaliseBaseUrl,
  registerMigration,
  readSyncFile,
  syncFilePath,
};
