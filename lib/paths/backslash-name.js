const fs = require('fs');
const path = require('path');

const { visible } = require('../visible-text');

/**
 * The files and folders under `course/` with a backslash in their name, which
 * macOS and Linux allow and Windows does not. A sync makes a `/` of it in every
 * path it keeps (`toPosixPath`): it looked for a page in a folder that is not
 * there, and for a binary it wrote a sync state that the next run refuses to
 * load. A zip made on Windows and opened on another system leaves such names.
 *
 * A hidden name and what is in it are left out, as `npx coursewright validate`
 * does, and a symbolic link is not followed.
 *
 * @param {string} courseDir
 * @param {object} [disk] - For a test of another system, whose names this one
 *   may not be able to hold.
 * @param {(dir: string) => fs.Dirent[]} [disk.read]
 * @param {typeof path} [disk.paths]
 * @returns {string[]} Under `course/`, with `/` between folders.
 */
function backslashNames(courseDir, { read = readEntries, paths = path } = {}) {
  const found = [];
  const walk = (dir, folders) => {
    for (const entry of read(dir)) {
      const { name } = entry;
      if (name.startsWith('.')) continue;
      const at = [...folders, name];
      if (name.includes('\\')) found.push(at.join('/'));
      if (entry.isDirectory()) walk(paths.join(dir, name), at);
    }
  };
  walk(courseDir, []);
  return found.sort();
}

function readEntries(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** How many names a refusal gives before it counts the rest. */
const NAMED = 10;

/**
 * What a refusal says of such names, in the words of `validate`'s error.
 *
 * @param {string[]} names - As `backslashNames` gives them, one or more.
 * @returns {string}
 */
function backslashNameMessage(names) {
  const named = names.slice(0, NAMED).map((name) => visible(`course/${name}`));
  const more = names.length - named.length;
  const one = names.length === 1;
  return (
    named.join(', ') +
    (more > 0
      ? ` and ${more} more (\`npx coursewright validate\` names them all)`
      : '') +
    `: a backslash in the ${one ? 'name' : 'names'}. A sync reads it as the / ` +
    'between two folders and does not find what is here, and no file on ' +
    `Windows can have such a name. Rename ${one ? 'it' : 'them'}, then run again.`
  );
}

module.exports = { backslashNameMessage, backslashNames };
