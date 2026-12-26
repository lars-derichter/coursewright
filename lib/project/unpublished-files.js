const fs = require('fs');
const path = require('path');

const { buildRenameMap } = require('../convert/relink');
const { nameIn } = require('../paths/unicode-form');
const {
  CATEGORY_FILE,
  readPublishState,
  updateUnpublishedFiles,
} = require('./category-file');

/**
 * Keep every folder's list of unpublished files right after a rename, a move or
 * a delete under `course/`.
 *
 * A file without a wrapper has no place of its own to say that it is not
 * published, so its folder's `_category_.json` names it
 * (`lib/project/category-file.js`). A file renamed without its name there would
 * read as published, and the next push would publish it on Canvas. The item
 * and module commands call this through `applyRenames`
 * (`cli/course-changes.js`), and a run that renumbers a module to the order on
 * Canvas calls it itself (`lib/sync/apply.js`).
 *
 * @param {Array<Array<{from: string, to: string}>>} batches - The renames as
 *   they landed, in course-relative POSIX paths; see `buildRenameMap`.
 * @param {object} options
 * @param {string} options.courseDir
 * @param {string} [options.removed] - The course-relative path a command
 *   deleted before those renames. A sibling may have its name by now.
 * @throws {Error} When a `_category_.json` that has to change cannot be read.
 */
function carryUnpublishedFiles(batches, { courseDir, removed = null }) {
  const { lookup, reverse } = buildRenameMap(batches);
  const lists = new Map();
  const listOf = (folder) => {
    if (!lists.has(folder)) lists.set(folder, new Set());
    return lists.get(folder);
  };
  const isGone = (itemPath) =>
    removed !== null &&
    (itemPath === removed || itemPath.startsWith(`${removed}/`));

  for (const folder of categoryFolders(courseDir)) {
    const state = readPublishState(path.join(courseDir, folder));
    if (!state || state.unpublishedFiles.size === 0) continue;
    listOf(folder);
    for (const name of state.unpublishedFiles) {
      // The list moved along with its folder and still has the old names.
      const was = path.posix.join(reverse(folder), name);
      if (isGone(was)) continue;
      const now = lookup(was);
      listOf(path.posix.dirname(now)).add(path.posix.basename(now));
    }
  }

  for (const [folder, names] of lists) {
    updateUnpublishedFiles(path.join(courseDir, folder), (held) => {
      // A list keeps the form it has of an accented letter.
      const isIn = (list, name) => nameIn(list, name) !== undefined;
      const kept = held.filter((name) => isIn(names, name));
      const listed = new Set(held);
      const added = [...names].filter((name) => !isIn(listed, name));
      return added.length > 0 ? [...kept, ...added].sort() : kept;
    });
  }
}

/** The modules and subfolders with a `_category_.json`, course-relative. */
function categoryFolders(courseDir) {
  const found = [];
  const look = (folder, depth) => {
    for (const entry of fs.readdirSync(path.join(courseDir, folder), {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory() || /^[_.]/.test(entry.name)) continue;
      const inner = path.posix.join(folder, entry.name);
      if (fs.existsSync(path.join(courseDir, inner, CATEGORY_FILE))) {
        found.push(inner);
      }
      if (depth < 2) look(inner, depth + 1);
    }
  };
  if (fs.existsSync(courseDir)) look('', 1);
  return found;
}

module.exports = { carryUnpublishedFiles };
