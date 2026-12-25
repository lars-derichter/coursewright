const fs = require('fs');
const path = require('path');

const { RefusalError } = require('../errors');
const { parseJson } = require('../text-form');
const { isSafeKey } = require('./managed-files');

/**
 * The record `npx coursewright upgrade` keeps of what it wrote into a project,
 * `.coursewright-managed.json` at the project root, committed with the files.
 *
 * Every part has a record of its own, so each says where it stands on its own
 * and no run moves a part it kept:
 *
 * {
 *   "note": "…",
 *   "schema": 2,
 *   "version": "2.1.0",                 // the release that last wrote this file
 *   "files": {
 *     ".github/workflows/deploy.yml": {
 *       "version": "2.0.0",             // the release `hash` came from
 *       "hash": "sha256…",              // what upgrade last wrote there
 *       "shipped": "sha256…"            // what the release last seen ships
 *     }
 *   },
 *   "blocks": { ".gitignore": { … }, "AGENTS.md": { … } }
 * }
 *
 * `hash` and its `version` are the part as upgrade last wrote it: what tells
 * an untouched part from an edited one, and the base a three-way merge of a
 * kept part starts from (`/project-update`). A kept part keeps both, run
 * after run, until a write moves them. `shipped` is the hash of the part in
 * the release that last ran, written on every run: a kept part whose shipped
 * hash differs from it is one this release changed, and only then does
 * `upgrade` say so. It is left out for a part the last release no longer
 * shipped.
 *
 * A record in an older shape is read by the reader registered for its schema
 * (`registerOlderSchema`), or refused; one this module does not know at all
 * is refused, never read as empty, because without its records every part the
 * author removed would be written again and every part the engine wrote would
 * count as edited.
 */

const RECORD_SCHEMA = 2;

/** The record's sets of parts. Both are keyed by a path in the project. */
const SETS = ['files', 'blocks'];

/** Readers of older schemas, by schema number. */
const olderSchemas = new Map();

/**
 * Add a reader for a record of an older schema. Upgrade code registers here.
 *
 * @param {number} schema
 * @param {(file: string) => { version: string|null, files: object, blocks: object }} reader
 *   Reads the file at the path, refusing what it cannot use, and returns the
 *   record in this schema's shape.
 */
function registerOlderSchema(schema, reader) {
  olderSchemas.set(schema, reader);
}

const isPlainObject = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const RESTORE = 'Restore it from git.';

/**
 * Read the record, or null when there is none.
 *
 * @param {string} file
 * @returns {{ version: string|null, files: Object<string, Part>, blocks: Object<string, Part> }|null}
 * @throws {RefusalError} When the file is there and cannot be used.
 */
function readRecord(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    if (err.code === 'EISDIR') {
      throw new RefusalError(
        `${file} is a folder, where the record of what was installed belongs. ` +
          'Move it out of the way and run the command again.',
      );
    }
    throw err;
  }
  let data;
  try {
    data = parseJson(text);
  } catch (err) {
    throw new RefusalError(
      `${file} is not valid JSON (${err.message}). Restore it from git. ` +
        'Deleting it is a last resort: without it, what you removed is ' +
        'written again, and what you edited is no longer told from a file ' +
        'this command never wrote.',
    );
  }
  if (!isPlainObject(data)) {
    throw new RefusalError(`${file} does not hold a JSON object. ${RESTORE}`);
  }
  if (typeof data.schema === 'number' && data.schema > RECORD_SCHEMA) {
    throw new RefusalError(
      `${path.basename(file)} was written by a newer Coursewright (schema ` +
        `${data.schema}). Update Coursewright before running this command.`,
    );
  }
  if (data.schema !== RECORD_SCHEMA && olderSchemas.has(data.schema)) {
    return olderSchemas.get(data.schema)(file);
  }
  if (data.schema !== RECORD_SCHEMA) {
    throw new RefusalError(
      `${file} does not say "schema": ${RECORD_SCHEMA}, so it is not a ` +
        `record this version of Coursewright can read. ${RESTORE}`,
    );
  }
  const record = {
    version: typeof data.version === 'string' ? data.version : null,
  };
  for (const name of SETS) {
    if (data[name] !== undefined && !isPlainObject(data[name])) {
      throw new RefusalError(
        `${file} has a "${name}" that is not an object. ${RESTORE}`,
      );
    }
    record[name] = {};
    for (const [key, part] of Object.entries(data[name] || {})) {
      if (!isSafeKey(key)) {
        throw new RefusalError(
          `${file} lists "${key}" under "${name}", which is not a path ` +
            'inside the project.',
        );
      }
      if (
        !isPlainObject(part) ||
        typeof part.hash !== 'string' ||
        typeof part.version !== 'string' ||
        (part.shipped !== undefined && typeof part.shipped !== 'string')
      ) {
        throw new RefusalError(
          `${file} holds no version and hash for "${key}" under "${name}". ` +
            RESTORE,
        );
      }
      record[name][key] = {
        version: part.version,
        hash: part.hash,
        ...(part.shipped !== undefined ? { shipped: part.shipped } : {}),
      };
    }
  }
  return record;
}

/**
 * The record as it is written: two-space JSON, every set and part sorted by
 * key and each part's fields in one order, with a final newline, which is
 * what Prettier makes of it as well (no arrays, every object expanded).
 *
 * @param {object} record
 * @param {string} record.note
 * @param {string} record.version
 * @param {Object<string, Part>} record.files
 * @param {Object<string, Part>} record.blocks
 * @returns {string}
 */
function serializeRecord({ note, version, files, blocks }) {
  const part = ({ version: v, hash, shipped }) =>
    shipped === undefined
      ? { version: v, hash }
      : { version: v, hash, shipped };
  const sorted = (parts) => {
    const out = {};
    for (const key of Object.keys(parts).sort()) out[key] = part(parts[key]);
    return out;
  };
  const data = {
    note,
    schema: RECORD_SCHEMA,
    version,
    files: sorted(files),
    blocks: sorted(blocks),
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

/**
 * The record of one part after a run.
 *
 * A part whose recorded hash the run leaves as it was keeps its version: it
 * still holds what that release wrote. One the run writes, or adopts as
 * identical to what ships, takes the running version.
 *
 * @param {object} input
 * @param {Part} [input.previous] - The part's record before the run.
 * @param {string} [input.hash] - The hash the plan records, or undefined to
 *   drop the part from the record.
 * @param {string} [input.shipped] - What the release ships, or undefined.
 * @param {string} input.version - The running version.
 * @returns {Part|undefined}
 */
function nextPart({ previous, hash, shipped, version }) {
  if (hash === undefined) return undefined;
  const kept = previous !== undefined && previous.hash === hash;
  return {
    version: kept ? previous.version : version,
    hash,
    ...(shipped !== undefined ? { shipped } : {}),
  };
}

/**
 * Whether the release changed a part since the last run saw it: what ships
 * now differs from what shipped then. A record without a `shipped` (a part
 * the last release no longer shipped) counts what ships now as a change.
 *
 * @param {Part} [previous]
 * @param {string} [shipped] - What the release ships, or undefined.
 */
function releaseChanged(previous, shipped) {
  if (previous === undefined) return shipped !== undefined;
  return previous.shipped !== shipped;
}

/**
 * @typedef {object} Part
 * @property {string} version - The release `hash` came from.
 * @property {string} hash - What upgrade last wrote.
 * @property {string} [shipped] - What the release that last ran ships.
 */

module.exports = {
  RECORD_SCHEMA,
  nextPart,
  readRecord,
  registerOlderSchema,
  releaseChanged,
  serializeRecord,
};
