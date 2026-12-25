const fs = require('fs');
const path = require('path');

const { parseFrontmatter } = require('../convert/frontmatter');
const { toPosixPath } = require('../paths/posix');
const { readPublishState } = require('./category-file');
const { publishedValue } = require('./publish-state');

/**
 * Everything in a course that has a publish state, and what the files say of
 * each: a module and a subsection, a markdown item, and a file without a
 * wrapper.
 */

/**
 * @param {Array<object>} modules - As `scanCourse` returns them.
 * @returns {Array<{key: string, kind: 'folder'|'markdown'|'file'}>} By path
 *   under `course/`, in course order.
 */
function publishables(modules) {
  const found = [];
  const addItem = (item) => {
    const key = toPosixPath(item.relativePath);
    found.push({ key, kind: key.endsWith('.md') ? 'markdown' : 'file' });
  };
  for (const mod of modules) {
    found.push({ key: mod.folderName, kind: 'folder' });
    for (const entry of mod.items) {
      if (entry.type !== 'subheader') {
        addItem(entry);
        continue;
      }
      found.push({
        key: `${mod.folderName}/${entry.folderName}`,
        kind: 'folder',
      });
      entry.items.forEach(addItem);
    }
  }
  return found;
}

/**
 * What the files say about one of them.
 *
 * @param {string} courseDir
 * @param {{key: string, kind: string}} publishable
 * @returns {boolean|null|undefined} Null for a key that is not there, which a
 *   file without a wrapper cannot have; undefined when the file that would hold
 *   it cannot be read.
 */
function publishedKey(courseDir, { key, kind }) {
  const absolute = path.join(courseDir, key);
  if (kind === 'folder') return readPublishState(absolute)?.published;
  if (kind === 'file') {
    const folder = readPublishState(path.dirname(absolute));
    return folder
      ? !folder.unpublishedFiles.has(path.basename(key))
      : undefined;
  }
  try {
    return publishedValue(
      parseFrontmatter(fs.readFileSync(absolute, 'utf8')).data,
    );
  } catch {
    return undefined;
  }
}

module.exports = { publishables, publishedKey };
