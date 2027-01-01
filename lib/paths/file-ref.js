const path = require('path');

const { toPosixPath } = require('./posix');

/**
 * What a wrapper's `file_ref` names. It is a path and no address, so a
 * backslash in it stands between folders on every system, as it does for the
 * Windows author who typed it, and a `%` is part of a name. No name under
 * `course/` holds a backslash: a sync refuses one (`backslash-name.js`).
 *
 * Every reader of a `file_ref` takes it through one of those below, in the sync
 * and in `validate` and the item commands alike. When some did and some did
 * not, a file was planned under one path and opened under another.
 * `test/source-hygiene.test.js` holds that, and names who is still to come.
 */

/**
 * The file by its path under `course/`, as the sync state spells it.
 *
 * @param {string} itemPath - The wrapper, by its path under `course/`.
 * @param {string} fileRef - As typed.
 * @returns {string}
 */
const fileRefUnderCourse = (itemPath, fileRef) =>
  path.posix.join(path.posix.dirname(itemPath), toPosixPath(fileRef));

/**
 * The file by its path on this disk, from the folder that the path starts in:
 * the wrapper's for a `file_ref`, the project's for a `quiz_ref`, which is
 * read the same way.
 *
 * @param {string} folder - On this disk.
 * @param {string} ref - As typed.
 * @param {typeof path} [paths] - For a test of another system.
 * @returns {string}
 */
const refFromFolder = (folder, ref, paths = path) =>
  paths.resolve(folder, toPosixPath(ref));

/**
 * The file by its path on this disk.
 *
 * @param {string} wrapper - The wrapper, by its path on this disk.
 * @param {string} fileRef - As typed.
 * @param {typeof path} [paths] - For a test of another system.
 * @returns {string}
 */
const fileRefOnDisk = (wrapper, fileRef, paths = path) =>
  refFromFolder(paths.dirname(wrapper), fileRef, paths);

module.exports = { fileRefOnDisk, fileRefUnderCourse, refFromFolder };
