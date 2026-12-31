const path = require('path');

const { toPosixPath } = require('./posix');

/**
 * What a wrapper's `file_ref` names. It is a path and no address, so a
 * backslash in it stands between folders on every system, as it does for the
 * Windows author who typed it, and a `%` is part of a name. No name under
 * `course/` holds a backslash: a sync refuses one (`backslash-name.js`).
 *
 * Every reader of a `file_ref` in the sync takes it through one of the two
 * below. When some did and some did not, a file was planned under one path and
 * opened under another.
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
 * The file by its path on this disk.
 *
 * @param {string} wrapper - The wrapper, by its path on this disk.
 * @param {string} fileRef - As typed.
 * @param {typeof path} [paths] - For a test of another system.
 * @returns {string}
 */
const fileRefOnDisk = (wrapper, fileRef, paths = path) =>
  paths.resolve(paths.dirname(wrapper), toPosixPath(fileRef));

module.exports = { fileRefOnDisk, fileRefUnderCourse };
