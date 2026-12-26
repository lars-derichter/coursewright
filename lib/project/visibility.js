const fs = require('fs');
const path = require('path');

const { isInternal } = require('../convert/course-scanner');
const { readPublishState } = require('./category-file');
const { nameIn } = require('../paths/unicode-form');
const { publishedValue } = require('./publish-state');
const { readSyncFile, syncFilePath } = require('./sync-file');

/**
 * What the website and the exports leave out.
 *
 * What the files mark as unpublished is left out of every course: an item that
 * says `published: false`, everything in a module whose `_category_.json` says
 * it, and a file its folder lists under `unpublished_files`. A course that uses
 * Canvas has a publish state for the rest as well, and its website and exports
 * follow it: an item without `published: true` is left out, and so is
 * everything in a module without it. An unpublished subsection hides nothing but
 * its own heading on Canvas, where students still see its items, so it hides
 * nothing here.
 *
 * Whether the course uses Canvas is read from `.canvas-sync.json` alone, which
 * is committed: a site is built on a machine without the `.env`. So a course
 * whose sync file is gone, as right after `reset-sync-state`, reads as one
 * without Canvas, and that is why a mark in the files counts everywhere: a sync
 * writes the key of everything it tracks, so what Canvas hid stays hidden here
 * whatever became of the sync file. The publish state itself is read from the
 * files, never from there. The sync state only says whether something still
 * waits for it (`WAITS`).
 */

/**
 * Rules that say a key that is not there means nothing yet, given what
 * `readSyncFile` returns, a module's folder and an item's path or null.
 */
const WAITS = [];
WAITS.push(require('./legacy-publish-fallback'));

/**
 * @param {object} [options]
 * @param {string} [options.projectDir] - Without it, a course without Canvas.
 * @param {string} [options.courseDir]
 * @returns {{hidesModule: (folder: string) => boolean, hidesItem:
 *   (itemPath: string, frontmatter?: object) => boolean, hidesFile:
 *   (filePath: string) => boolean}} Paths under `course/`, with forward
 *   slashes. Each answer reads the files as they are at that moment, because
 *   the preview asks again after every change. `hidesFile` takes any file a page
 *   names and is true of an unpublished one that is an item of its own; one
 *   under `_files/` goes with the pages that show it.
 */
function createVisibility({ projectDir, courseDir } = {}) {
  const syncFile = projectDir
    ? syncFileOf(projectDir)
    : () => ({ inUse: false, state: null });

  /** What a folder's `_category_.json` says, or null without a course. */
  const folderSays = (folder) =>
    courseDir ? readPublishState(path.join(courseDir, folder)) : null;

  const hidesModule = (folder) => {
    const published = folderSays(folder)?.published;
    if (typeof published === 'boolean') return !published;
    const { inUse, state } = syncFile();
    return inUse && !WAITS.some((waits) => waits(state, folder, null));
  };

  const hidesItem = (itemPath, frontmatter = {}) => {
    const says = publishedValue(frontmatter);
    if (says === false) return true;
    // `course/index.md` is no item, and has no module to be hidden with.
    if (!itemPath.includes('/')) return false;
    const folder = itemPath.split('/')[0];
    if (hidesModule(folder)) return true;
    if (!itemPath.endsWith('.md')) {
      const listed = folderSays(path.posix.dirname(itemPath))?.unpublishedFiles;
      return Boolean(
        listed && nameIn(listed, path.posix.basename(itemPath)) !== undefined,
      );
    }
    const { inUse, state } = syncFile();
    return (
      inUse && says !== true && !WAITS.some((w) => w(state, folder, itemPath))
    );
  };

  const hidesFile = (filePath) =>
    !/\.mdx?$/i.test(filePath) &&
    !filePath.split('/').some(isInternal) &&
    hidesItem(filePath);

  return { hidesFile, hidesItem, hidesModule };
}

/** The sync file, read again only once it changed. */
function syncFileOf(projectDir) {
  const file = syncFilePath(projectDir);
  let seen = null;
  let answer = { inUse: false, state: null };
  return () => {
    let stamp = null;
    try {
      const { mtimeMs, size } = fs.statSync(file);
      stamp = `${mtimeMs} ${size}`;
    } catch {
      // No sync file, so no Canvas.
    }
    if (stamp !== seen) {
      seen = stamp;
      answer = {
        inUse: stamp !== null,
        state: stamp === null ? null : readSyncFile(file),
      };
    }
    return answer;
  };
}

module.exports = { createVisibility };
