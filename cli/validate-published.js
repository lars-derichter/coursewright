const fs = require('fs');
const path = require('path');

const { canvasInUse } = require('../lib/project/canvas-in-use');
const { readPublishState } = require('../lib/project/category-file');
const { publishables, publishedKey } = require('../lib/project/publishables');
const { awaitsCanvasState } = require('../lib/project/publish-state');
const { readSyncFile, syncFilePath } = require('../lib/project/sync-file');

/**
 * What `validate` says about the publish state of a course that uses Canvas: a
 * module or an item without a `published` key is unpublished, and that is
 * seldom what was meant. A warning, so that it never stops a deploy.
 *
 * What a sync has not taken from Canvas yet is no fault of a file. The next one
 * writes the key, so that is one line for the course.
 *
 * @param {Array<object>} modules - From scanCourse().
 * @param {string} courseDir - Absolute path to the scanned course directory.
 * @param {string} projectRoot
 * @returns {string[]}
 */
function publishWarnings(modules, courseDir, projectRoot) {
  if (!canvasInUse({ projectRoot })) return [];
  const syncFile = readSyncFile(syncFilePath(projectRoot));
  const warnings = [];
  let awaiting = 0;

  for (const publishable of publishables(modules)) {
    const { key, kind } = publishable;
    if (awaitsCanvasState(syncFile, key)) {
      awaiting += 1;
      continue;
    }
    if (kind === 'folder') warnings.push(...missingFiles(courseDir, key));
    if (publishedKey(courseDir, publishable) !== null) continue;
    warnings.push(
      kind === 'folder'
        ? `${key}/_category_.json: \`published\` under customProps is ` +
            `neither true nor false, so the ` +
            `${key.includes('/') ? 'subsection' : 'module'} is unpublished.`
        : `${key}: \`published\` is neither true nor false, so the item is ` +
            'unpublished.',
    );
  }

  if (awaiting > 0) {
    warnings.unshift(
      `The publish state of ${awaiting} of the modules and items on Canvas ` +
        'was not taken from there yet. Run `npx coursewright sync` to write ' +
        'it into the files.',
    );
  }
  return warnings;
}

/** The names a folder lists as unpublished files and does not hold. */
function missingFiles(courseDir, folder) {
  const absolute = path.join(courseDir, folder);
  const names = readPublishState(absolute)?.unpublishedFiles ?? [];
  return [...names]
    .filter((name) => !fs.existsSync(path.join(absolute, name)))
    .map(
      (name) =>
        `${folder}/_category_.json: unpublished_files names ${name}, and ` +
        'there is no such file. Name it as it is called now, or take it out.',
    );
}

module.exports = { publishWarnings };
