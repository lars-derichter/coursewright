const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { RefusalError } = require('../errors');
const { hashBinaryBytes, hashText } = require('./hash');
const { isInsideLexically } = require('../paths/contain');
const { parseJson } = require('../text-form');

/**
 * Files the engine ships into a course project and keeps current there,
 * without destroying what the author changed in them.
 *
 * A set of managed files has a source (a folder in the package), a destination
 * (a folder in the project) and a manifest: a JSON file, committed with the
 * copies, that records for every file the engine wrote the hash of what it
 * wrote. That record is what tells the cases apart that a plain comparison of
 * source and destination cannot: a file the author never touched, which an
 * update may replace; a file the author edited, which it must keep; a file the
 * author removed, which it must not bring back; a file the engine never
 * shipped, which is the author's own and none of its business; and a file the
 * engine ships under a name the author already used, which is the author's
 * own as well.
 *
 * The module knows nothing about what the files are. `cli/skills.js` uses it
 * for the skills; the same plan serves any other set the engine maintains in a
 * project. `planManagedFiles` is the whole decision, as a pure function of
 * plain data, the way `lib/sync/plan.js` is for a sync; `readManagedState` and
 * `applyManagedPlan` are the file system on either side of it.
 */

/** Bumped when the manifest's shape changes in a way an older reader misreads. */
const MANIFEST_SCHEMA = 1;

/**
 * The hash a managed file is recorded and compared by. For text, the sync
 * engine's text hash (`lib/project/hash.js`), so a checkout that rewrote
 * every line ending to CRLF, or an editor that added a BOM, does not read as
 * an edit. Everything else counts, a trailing newline included.
 *
 * A binary is hashed by its raw bytes, because normalising a CR byte inside
 * an image would make two different files compare equal. A buffer is binary
 * when it holds a NUL byte or is not valid UTF-8, which no text file a set
 * ships is; a string is always text. The copy itself is byte for byte either
 * way (`applyManagedPlan`), so a set may hold both.
 *
 * @param {string|Buffer} content
 * @returns {string} sha256 hex.
 */
function hashContent(content) {
  if (!Buffer.isBuffer(content)) return hashText(content);
  return isBinary(content)
    ? hashBinaryBytes(content)
    : hashText(content.toString('utf8'));
}

const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** Whether a buffer is binary: a NUL byte, or bytes that are not UTF-8. */
function isBinary(buffer) {
  if (buffer.includes(0)) return true;
  try {
    UTF8.decode(buffer);
    return false;
  } catch {
    return true;
  }
}

/**
 * Stands in for a hash when something other than a regular file (a folder, a
 * symlink) sits at a managed path. It equals no hash, so the plan reads it as
 * edited, and the plan never writes over it or deletes it, with or without
 * `force`: replacing a folder or a link is not a decision to make for the
 * author.
 */
const NOT_A_FILE = 'not-a-file';

/**
 * What one managed file is, and what happens to it.
 *
 * `status`:
 * - `missing`: shipped, not in the project, and never recorded: a first
 *   install, a lost manifest, a file new in this release. Written.
 * - `removed-locally`: shipped, recorded in the manifest, and gone from the
 *   project: the author removed it, and that is how a shipped file is opted
 *   out of. Left out, and its record kept so the next run still knows, unless
 *   `force`, which writes it again.
 * - `current`: in the project exactly as shipped. Nothing to do.
 * - `outdated`: in the project as an earlier release shipped it, untouched
 *   since. Replaced.
 * - `edited`: in the project, and different both from what ships now and from
 *   what the manifest recorded (or there is no record of it). Kept, unless
 *   `force`.
 * - `removed`: recorded in the manifest, no longer shipped, and either gone
 *   from the project already or untouched. Deleted when it is there.
 * - `removed-edited`: no longer shipped, and edited since it was written.
 *   Kept, unless `force`.
 * - `taken`: shipped, and part of a group (`groupOf`) the project already holds
 *   under the same name without the engine ever having written it there:
 *   nothing of the group is recorded, and at least one of its files is in the
 *   project and differs from the shipped one. What is there is someone else's
 *   work under a name the engine also uses, so the whole group is left alone,
 *   its identical and its absent files included: nothing is written, adopted
 *   or recorded. Only sets with groups have it. `force` takes the name over:
 *   it replaces the files that differ, which keep this status, and writes the
 *   absent ones.
 *
 * `op` is what applying the plan does: `write` copies the source over the
 * destination, `delete` removes the destination, `none` leaves it.
 *
 * `record` is the hash the next manifest keeps for the file, or undefined to
 * drop it from the manifest. An edited file that is kept keeps its old record,
 * so a later run still knows what the engine wrote, and still reads it as
 * edited rather than adopting the author's version as the engine's. A removed
 * file keeps its record for the same reason: the record is all that tells a
 * file the author removed from one the project never had.
 *
 * @typedef {object} ManagedEntry
 * @property {string} key - The file's path, relative to the set's folder, with
 *   forward slashes.
 * @property {'missing'|'removed-locally'|'current'|'outdated'|'edited'|'removed'|'removed-edited'|'taken'} status
 * @property {'write'|'delete'|'none'} op
 * @property {string|undefined} record
 */

/**
 * The decision for one file.
 *
 * @param {object} input
 * @param {string} [input.source]   - Hash of the shipped file; undefined when
 *   the engine no longer ships it.
 * @param {string} [input.project]  - Hash of the file in the project, or
 *   `NOT_A_FILE`; undefined when there is nothing at the path.
 * @param {string} [input.recorded] - Hash the manifest holds for it; undefined
 *   when there is no manifest or no entry.
 * @param {boolean} [input.force]   - Overwrite or delete edited files too.
 * @returns {{ status: ManagedEntry['status'], op: ManagedEntry['op'], record: string|undefined }}
 */
function decideFile({ source, project, recorded, force = false }) {
  const forced = force && project !== NOT_A_FILE;
  if (source !== undefined) {
    if (project === undefined) {
      if (recorded === undefined) {
        return { status: 'missing', op: 'write', record: source };
      }
      // Whatever ships now, the same file or a newer one: it stays out.
      return force
        ? { status: 'removed-locally', op: 'write', record: source }
        : { status: 'removed-locally', op: 'none', record: recorded };
    }
    if (project === source) {
      // Also the adoption of an identical file the manifest never listed: a
      // repository migrated from the 1.x layout, or a copy made by hand.
      return { status: 'current', op: 'none', record: source };
    }
    if (recorded !== undefined && project === recorded) {
      return { status: 'outdated', op: 'write', record: source };
    }
    return forced
      ? { status: 'edited', op: 'write', record: source }
      : { status: 'edited', op: 'none', record: recorded };
  }
  if (project === undefined) {
    return { status: 'removed', op: 'none', record: undefined };
  }
  if (project === recorded) {
    return { status: 'removed', op: 'delete', record: undefined };
  }
  return forced
    ? { status: 'removed-edited', op: 'delete', record: undefined }
    : { status: 'removed-edited', op: 'none', record: recorded };
}

/**
 * The whole plan for a set of managed files. Pure: no file system, no clock.
 *
 * Only the files the engine ships now or recorded writing are looked at. A file
 * in the project that is neither is the author's own, and no input carries it,
 * so it can be neither touched nor reported.
 *
 * @param {object} input
 * @param {Object<string,string>} input.source - Key to hash, every shipped file.
 * @param {Object<string,string>} input.project - Key to hash (or `NOT_A_FILE`)
 *   of what the project holds at those keys and at the manifest's; a key absent
 *   here is absent from the project.
 * @param {{ files: Object<string,string> }|null} input.manifest - The manifest
 *   as `readManifest` returns it, or null when the project has none.
 * @param {boolean|((key: string) => boolean)} [input.force] - For every
 *   file, or for the files whose key it answers true for.
 * @param {(key: string) => string} [input.groupOf] - Names the group a file
 *   belongs to, for sets whose files come in units (a skill is a folder). Two
 *   rules then read a file by its group. When the author removed every file of
 *   a group, a file the engine adds to that group later is left out with the
 *   rest, where on its own it would count as `missing` and bring a fragment of
 *   the group back. And a group the project holds without any record of it,
 *   with a file that differs from the shipped one, is `taken`: left alone
 *   whole, where file by file its other files would be written into it.
 *   Without `groupOf` the set has no groups and neither rule applies.
 * @returns {{ entries: ManagedEntry[], files: Object<string,string> }} The
 *   entries sorted by key, and the `files` of the manifest to write afterwards.
 */
function planManagedFiles({
  source,
  project,
  manifest,
  force = false,
  groupOf,
}) {
  const recordedFiles = manifest ? manifest.files : {};
  const forced = typeof force === 'function' ? force : () => force;
  const keys = [
    ...new Set([...Object.keys(source), ...Object.keys(recordedFiles)]),
  ].sort();
  const entries = keys.map((key) => ({
    key,
    ...decideFile({
      source: own(source, key),
      project: own(project, key),
      recorded: own(recordedFiles, key),
      force: forced(key),
    }),
  }));
  if (groupOf) {
    const groups = groupsOf(entries, groupOf);
    leaveOutRemovedGroups(groups);
    leaveTakenGroups(groups, recordedFiles, forced);
  }
  const files = {};
  for (const entry of entries) {
    if (entry.record !== undefined) files[entry.key] = entry.record;
  }
  return { entries, files };
}

/**
 * Turn `missing` into `removed-locally` for a file whose whole group the author
 * removed: nothing of the group is in the project, and at least one of its
 * files is recorded as written there once. The file is recorded as it ships,
 * so the next run reads it as removed without looking at its group again.
 *
 * `force` restores a removed group, new files included: it plans a write for
 * every removed file, and a group with a write planned is not gone.
 */
function leaveOutRemovedGroups(groups) {
  for (const members of groups) {
    const removed = members.some(
      (entry) => entry.status === 'removed-locally' && entry.op === 'none',
    );
    // `removed` with nothing to delete is a file the engine dropped and the
    // project no longer has: it is not there either.
    const nothingThere = members.every(
      (entry) =>
        entry.status === 'missing' ||
        ((entry.status === 'removed-locally' || entry.status === 'removed') &&
          entry.op === 'none'),
    );
    if (!removed || !nothingThere) continue;
    for (const entry of members) {
      if (entry.status !== 'missing') continue;
      entry.status = 'removed-locally';
      entry.op = 'none';
    }
  }
}

/**
 * Leave a `taken` group alone: one the manifest records nothing of, with a
 * file in the project that is not the shipped one. Its files stop being
 * `edited`, `current` or `missing` one by one and become `taken`, with nothing
 * to do and nothing to record, so the next run reads the group the same way.
 *
 * A group whose files in the project all equal the shipped ones is not taken:
 * it is a copy of what ships, adopted as before, its absent files written.
 *
 * `force` takes the name over, when every file that differs can be replaced:
 * those are written and keep the status, so the report can say whose work went,
 * and the absent ones are written as `missing`. A folder or a link in a file's
 * place is never replaced, and one of those keeps the whole group as it is
 * even then, because half a takeover is neither the author's group nor the
 * shipped one.
 */
function leaveTakenGroups(groups, recordedFiles, forced) {
  for (const members of groups) {
    if (members.some((entry) => own(recordedFiles, entry.key) !== undefined)) {
      continue;
    }
    const differing = members.filter((entry) => entry.status === 'edited');
    if (differing.length === 0) continue;
    if (differing.every((entry) => forced(entry.key) && entry.op === 'write')) {
      for (const entry of differing) entry.status = 'taken';
      continue;
    }
    for (const entry of members) {
      entry.status = 'taken';
      entry.op = 'none';
      entry.record = undefined;
    }
  }
}

/** The entries by group, in the order their first file comes. */
function groupsOf(entries, groupOf) {
  const groups = new Map();
  for (const entry of entries) {
    const group = groupOf(entry.key);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(entry);
  }
  return [...groups.values()];
}

/** A property of a plain object, never one it inherits (`constructor`). */
function own(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key)
    ? object[key]
    : undefined;
}

// --- The manifest -------------------------------------------------------------

/**
 * Whether a manifest key names a file inside the set's folder. The manifest is
 * committed content, so a key is checked before it is ever joined to a path:
 * an absolute path or a `..` segment would carry a delete out of the folder.
 */
function isSafeKey(key) {
  if (typeof key !== 'string' || key === '' || key.includes('\\')) return false;
  if (key.startsWith('/') || /^[A-Za-z]:/.test(key)) return false;
  return key
    .split('/')
    .every((part) => part !== '' && part !== '.' && part !== '..');
}

/** What every refusal of a manifest that cannot be used ends on. */
const RESTORE_MANIFEST = 'Restore it from git.';

/** A JSON object: not null, not an array, not a string or a number. */
function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Read a manifest, or null when there is none.
 *
 * A manifest always records `files`, the whole files of the set, keyed by path.
 * A user that keeps parts of files as well (a block in a file the author also
 * writes, a member of a JSON object) records them in sets of its own beside
 * it, named in `sets` with the kind of key each holds: `path`, held to the
 * same rule as a file's key, or `name`, any non-empty string. A set named
 * there and missing from the file reads as empty; one not named is dropped.
 *
 * @param {string} file
 * @param {object} [options]
 * @param {Object<string,'path'|'name'>} [options.sets] - The sets besides
 *   `files`, by name, with the kind of their keys.
 * @returns {{ schema: number, version: string|null, files: Object<string,string> }|null}
 * @throws {RefusalError} When the file is there and cannot be used: it is a
 *   folder, does not parse, was written by a newer schema, is not the shape
 *   this schema has (`schema` the number, `files` an object of path to hash),
 *   or names a path outside its folder. Guessing past any of those could
 *   replace or delete the author's work.
 */
function readManifest(file, { sets = {} } = {}) {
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
  const where = path.basename(file);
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
    throw new RefusalError(
      `${file} does not hold a JSON object. ${RESTORE_MANIFEST}`,
    );
  }
  if (typeof data.schema === 'number' && data.schema > MANIFEST_SCHEMA) {
    throw new RefusalError(
      `${where} was written by a newer Coursewright (schema ${data.schema}). ` +
        'Update Coursewright before running this command.',
    );
  }
  // A manifest that is not in the one shape this reader knows is refused, not
  // read as empty: without its records every file the author removed would be
  // written again, and every file the engine wrote would count as edited.
  if (data.schema !== MANIFEST_SCHEMA) {
    throw new RefusalError(
      `${file} does not say "schema": ${MANIFEST_SCHEMA}, so it is not a ` +
        `record this command wrote. ${RESTORE_MANIFEST}`,
    );
  }
  if (!isPlainObject(data.files)) {
    throw new RefusalError(
      `${file} has no "files" object. ${RESTORE_MANIFEST}`,
    );
  }
  const manifest = {
    schema: MANIFEST_SCHEMA,
    version: typeof data.version === 'string' ? data.version : null,
    files: readSet(file, 'files', data.files, 'path'),
  };
  for (const [name, kind] of Object.entries(sets)) {
    if (data[name] === undefined) {
      manifest[name] = {};
      continue;
    }
    if (!isPlainObject(data[name])) {
      throw new RefusalError(
        `${file} has a "${name}" that is not an object. ${RESTORE_MANIFEST}`,
      );
    }
    manifest[name] = readSet(file, name, data[name], kind);
  }
  return manifest;
}

/** One set of a manifest, every key and hash checked. */
function readSet(file, name, entries, kind) {
  const out = {};
  for (const [key, hash] of Object.entries(entries)) {
    if (kind === 'path' ? !isSafeKey(key) : key === '') {
      throw new RefusalError(
        `${file} lists "${key}" under "${name}", which is not a path ` +
          'inside its folder.',
      );
    }
    if (typeof hash !== 'string') {
      throw new RefusalError(
        `${file} holds no hash for "${key}". ${RESTORE_MANIFEST}`,
      );
    }
    out[key] = hash;
  }
  return out;
}

/**
 * The manifest as it is written: two-space JSON with the keys sorted and a
 * final newline, which is also exactly what Prettier makes of it, so a course
 * repository that runs `format:check` passes on a manifest nobody edited. That
 * holds because the shape has no arrays (Prettier would fold a short one onto
 * one line, where `JSON.stringify` expands it) and every object is written
 * expanded. `test/project/managed-files.test.js` holds the two to it.
 *
 * @param {object} manifest
 * @param {string} [manifest.note] - One sentence for a person who opens the
 *   file and wonders what it is.
 * @param {string|null} manifest.version - The version the files came from.
 * @param {Object<string,string>} manifest.files
 * @param {Object<string,Object<string,string>>} [manifest.sets] - Further
 *   sets of key to hash, written after `files` in the order given, which
 *   `readManifest` reads back when it is told their names.
 * @returns {string}
 */
function serializeManifest({ note, version, files, sets = {} }) {
  const sorted = (entries) => {
    const out = {};
    for (const key of Object.keys(entries).sort()) out[key] = entries[key];
    return out;
  };
  const data = {};
  if (note) data.note = note;
  data.schema = MANIFEST_SCHEMA;
  data.version = version;
  data.files = sorted(files);
  for (const [name, entries] of Object.entries(sets)) {
    data[name] = sorted(entries);
  }
  return `${JSON.stringify(data, null, 2)}\n`;
}

// --- The file system on either side of the plan ----------------------------

/**
 * Every file below `dir`, as keys with forward slashes, sorted. Folders and
 * files whose name starts with a dot are skipped (`.DS_Store`, an editor's
 * swap file), and so is anything in `exclude` (the manifest, when it sits in
 * the folder it describes). A set that ships a dot-named file has to make its
 * source the folder inside the dot-named one.
 *
 * @param {string} dir
 * @param {object} [options]
 * @param {string[]} [options.exclude] - Keys to leave out.
 * @returns {string[]}
 */
function listFiles(dir, { exclude = [] } = {}) {
  const skip = new Set(exclude);
  const out = [];
  const walk = (folder, prefix) => {
    let dirents;
    try {
      dirents = fs.readdirSync(folder, { withFileTypes: true });
    } catch (err) {
      if (err.code === 'ENOENT') return;
      throw err;
    }
    for (const dirent of dirents) {
      if (dirent.name.startsWith('.')) continue;
      const key = prefix ? `${prefix}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) walk(path.join(folder, dirent.name), key);
      else if (dirent.isFile() && !skip.has(key)) out.push(key);
    }
  };
  walk(dir, '');
  return out.sort();
}

/**
 * The hash of what sits at `key` under `dir`: undefined when nothing does, and
 * `NOT_A_FILE` for a folder or a symlink in the file's place.
 *
 * Every folder on the way has to be a real folder as well. A symlink among
 * them carries the path somewhere else, out of `dir` or into another folder
 * below it, the author's own skill for one, and a file among them leaves
 * nowhere to write. Both answer `NOT_A_FILE`, so nothing is ever written or
 * deleted through one, with or without `force`.
 */
function hashAt(dir, key) {
  const kind = entryAt(dir, key);
  if (kind === 'missing') return undefined;
  if (kind === 'other') return NOT_A_FILE;
  return hashContent(fs.readFileSync(path.join(dir, ...key.split('/'))));
}

/**
 * What sits at `key` under `dir`: a regular file, nothing, or something that
 * is never read or written through (`other`): a folder or a link in the
 * file's place, a link or a file among the folders on the way, or a key that
 * leads out of `dir`. The rule `hashAt` reads by, for a user that reads and
 * writes the file itself.
 *
 * @param {string} dir
 * @param {string} key - With forward slashes.
 * @returns {'file'|'missing'|'other'}
 */
function entryAt(dir, key) {
  const parts = key.split('/');
  if (!isInsideLexically(dir, path.join(dir, ...parts))) return 'other';
  let current = dir;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return 'missing';
      throw err;
    }
    const last = index === parts.length - 1;
    if (last ? !stat.isFile() : !stat.isDirectory()) return 'other';
  }
  return 'file';
}

/**
 * Whether the nearest path above `dir` that exists is a folder, links
 * followed. A link to nowhere counts as not there, so the walk goes on above
 * it and creating the folder is what refuses.
 */
function nearestExistingIsFolder(dir) {
  for (let up = path.dirname(dir); ; up = path.dirname(up)) {
    try {
      return fs.statSync(up).isDirectory();
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
      if (up === path.dirname(up)) return false;
    }
  }
}

/**
 * Refuse a destination that is there and is not a folder: a file in its place
 * or in a parent's, or a link that leads nowhere. Every path below it would
 * fail one by one, the first of them halfway through a run.
 *
 * A link to a folder is the author's layout and is followed: the destination
 * is then wherever it leads.
 */
function assertUsableFolder(dir) {
  try {
    fs.lstatSync(dir);
  } catch (err) {
    // Nothing there yet is fine, as long as it can be created. Windows
    // answers ENOENT, where POSIX answers ENOTDIR, for a path below a file,
    // so the nearest thing above it that exists has to be a folder.
    if (err.code === 'ENOENT' && nearestExistingIsFolder(dir)) return;
    if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
  }
  try {
    if (fs.statSync(dir).isDirectory()) return;
  } catch (err) {
    if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
  }
  throw new RefusalError(
    `${dir} is not a folder, so nothing can be read from it or written to ` +
      'it. Move what is there out of the way and run the command again.',
  );
}

/**
 * Everything `planManagedFiles` needs, read from disk.
 *
 * The shipped files are every file below `sourceDir` that `listFiles` finds,
 * or exactly `keys` when given: the way to ship a file `listFiles` skips for
 * its dot name, or a few files out of a folder that holds more.
 *
 * @param {object} input
 * @param {string} input.sourceDir   - The shipped files.
 * @param {string} input.destDir     - Their copies in the project.
 * @param {string} [input.manifestFile] - Read for the manifest, unless
 *   `manifest` is given.
 * @param {string[]} [input.keys]    - The shipped files, by key, instead of
 *   every file below `sourceDir`. One that is not there is not shipped.
 * @param {ReturnType<typeof readManifest>} [input.manifest] - The manifest,
 *   already read; null for none.
 * @returns {{ source: Object<string,string>, project: Object<string,string>, manifest: ReturnType<typeof readManifest> }}
 */
function readManagedState({
  sourceDir,
  destDir,
  manifestFile,
  keys: shippedKeys,
  manifest: givenManifest,
}) {
  assertUsableFolder(destDir);
  const source = {};
  if (shippedKeys) {
    for (const key of shippedKeys) {
      const hash = hashAt(sourceDir, key);
      if (hash !== undefined && hash !== NOT_A_FILE) source[key] = hash;
    }
  } else {
    const exclude = manifestKeyIn(sourceDir, manifestFile);
    // Nor is a temp file an interrupted write of the manifest left there one
    // of the files it describes.
    const isManifestTemp = (key) =>
      exclude.some((manifestKey) => key.startsWith(manifestKey + TEMP_INFIX));
    for (const key of listFiles(sourceDir, { exclude })) {
      if (isManifestTemp(key)) continue;
      source[key] = hashContent(fs.readFileSync(path.join(sourceDir, key)));
    }
  }
  const manifest =
    givenManifest !== undefined ? givenManifest : readManifest(manifestFile);
  const project = {};
  const keys = new Set([
    ...Object.keys(source),
    ...Object.keys(manifest ? manifest.files : {}),
  ]);
  for (const key of keys) {
    const hash = hashAt(destDir, key);
    if (hash !== undefined) project[key] = hash;
  }
  return { source, project, manifest };
}

/** The manifest's key when it sits inside `dir`, as an exclude list. */
function manifestKeyIn(dir, manifestFile) {
  const relative = path.relative(dir, manifestFile);
  if (!isInsideLexically(dir, manifestFile)) return [];
  return [relative.split(path.sep).join('/')];
}

/**
 * Carry out a plan: copy, delete, then write the manifest, atomically. Folders
 * a delete leaves empty are removed, up to but not including `destDir`.
 *
 * @param {{ entries: ManagedEntry[], files: Object<string,string> }} plan
 * @param {object} options
 * @param {string} options.sourceDir
 * @param {string} options.destDir
 * @param {string|null} options.manifestFile - Null to write no manifest,
 *   for a user that records the plan's `files` in one of its own.
 * @param {string|null} options.version - Recorded in the manifest.
 * @param {string} [options.note] - Recorded in the manifest.
 * @returns {{ written: string[], deleted: string[] }}
 */
function applyManagedPlan(
  plan,
  { sourceDir, destDir, manifestFile, version, note },
) {
  const written = [];
  const deleted = [];
  assertUsableFolder(destDir);
  try {
    fs.mkdirSync(destDir, { recursive: true });
  } catch (err) {
    // A parent that is a file or a link to nowhere: the same refusal, one
    // folder up.
    if (!['EEXIST', 'ENOENT', 'ENOTDIR'].includes(err.code)) throw err;
    throw new RefusalError(`${destDir} cannot be created (${err.message}).`);
  }
  for (const entry of plan.entries) {
    const target = path.join(destDir, ...entry.key.split('/'));
    if (!isInsideLexically(destDir, target)) {
      throw new RefusalError(`${entry.key} is not a path inside ${destDir}.`);
    }
    if (entry.op === 'write') {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(sourceDir, ...entry.key.split('/')), target);
      written.push(entry.key);
    } else if (entry.op === 'delete') {
      fs.rmSync(target, { force: true });
      removeEmptyParents(destDir, path.dirname(target));
      deleted.push(entry.key);
    }
  }
  if (manifestFile) {
    fs.mkdirSync(path.dirname(manifestFile), { recursive: true });
    writeManifest(
      manifestFile,
      serializeManifest({ note, version, files: plan.files }),
    );
  }
  return { written, deleted };
}

/** What a manifest's temp file is called: the manifest's name and this. */
const TEMP_INFIX = '.tmp-';

/**
 * Write the manifest atomically: to a temp file beside it, then a rename, the
 * way `saveState` in `lib/sync/state.js` writes the sync state and for the
 * same reason. A run interrupted halfway leaves the previous manifest whole,
 * where half a file would be refused on the next run, and deleting it to get
 * past that would bring back every file the author removed.
 *
 * The temp name is this write's own, pid and random suffix both. One the
 * rename never took is removed; one a killed process left is never read
 * (`readManagedState`) and never in the way of the next write.
 */
function writeManifest(file, text) {
  const tmpFile =
    `${file}${TEMP_INFIX}${process.pid}-` +
    crypto.randomBytes(4).toString('hex');
  try {
    fs.writeFileSync(tmpFile, text, { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(tmpFile, file);
  } catch (err) {
    fs.rmSync(tmpFile, { force: true });
    throw err;
  }
}

/** Remove `folder` and its parents while they are empty, stopping at `root`. */
function removeEmptyParents(root, folder) {
  let current = folder;
  while (isInsideLexically(root, current)) {
    try {
      fs.rmdirSync(current);
    } catch {
      return;
    }
    current = path.dirname(current);
  }
}

module.exports = {
  MANIFEST_SCHEMA,
  NOT_A_FILE,
  applyManagedPlan,
  decideFile,
  entryAt,
  hashContent,
  isSafeKey,
  listFiles,
  planManagedFiles,
  readManagedState,
  readManifest,
  serializeManifest,
  writeManifest,
};
