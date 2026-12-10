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

module.exports = { toPosixPath };
