const path = require('path');

/**
 * A path under `course/` in the one shape every record of it is stored and
 * compared in: forward slashes, whatever the platform handed us. The sync
 * state keys its rows this way, and so do the relinker, the exports and the
 * search, so a path written on Windows reads the same everywhere. Callers that
 * build a key with `path.relative` should run it through here first.
 *
 * @param {string} itemPath
 * @returns {string}
 */
function toPosixPath(itemPath) {
  return String(itemPath).replace(/\\/g, '/');
}

/**
 * `toPosixPath` for a path this disk gave (`path.relative`), when it is compared
 * with the addresses on a page. A backslash is a letter of a name but on
 * Windows, where no name can hold one, and it is a letter in an address on
 * every system (`diskPathOf` in `address.js`).
 *
 * @param {string} onDisk
 * @param {string} [separator] - Of the system.
 * @returns {string}
 */
function posixFromDisk(onDisk, separator = path.sep) {
  return separator === '\\' ? toPosixPath(onDisk) : onDisk;
}

module.exports = { posixFromDisk, toPosixPath };
