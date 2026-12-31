const path = require('path');
const log = require('./logger');
const { COURSE_DIR } = require('./module-utils');
const { posixFromDisk } = require('../lib/paths/posix');
const { buildRenameMap } = require('../lib/convert/relink');
const { carryUnpublishedFiles } = require('../lib/project/unpublished-files');
const {
  courseRelativeBatches,
  findLinksTo,
  relinkCourse,
} = require('../lib/convert/relink-files');
const { visible } = require('../lib/visible-text');

/**
 * What the item and module commands tell the rest of Coursewright about the
 * paths they changed under `course/`.
 *
 * A rename breaks everything that names a path: every relative link written to
 * the file or, for a moved file, from where it was, and every record keyed by
 * the old path. The links are the core's to repair, and `applyRenames` does it
 * here. The records are not: the sync state is Canvas's, and Canvas attaches a
 * listener (`cli/canvas/sync-renames.js`) that carries each rename into it. So
 * the commands never touch the sync state themselves, and a course that never
 * syncs pays nothing for it.
 *
 * Internal, like the other registries `docs/architecture.md` describes under
 * "The Canvas Seam": a built-in module reaches it by `require`, and the public
 * `api` a custom command gets has no member for it.
 */

/**
 * Who hears about a change. A listener is an object with an optional
 * `renamed(change)`, called once per `applyRenames`, before anything else it
 * does, with `{ batches, courseDir, tag, ...options }` and returning how many
 * records it moved (or a promise of it). It may throw, which stops the command
 * before the link warnings and the relink.
 */
const listeners = [];

/**
 * Hear about every change the commands make from here on.
 *
 * @param {{renamed?: Function}} listener
 * @returns {Function} Stops the listener hearing any more.
 */
function addCourseChangeListener(listener) {
  listeners.push(listener);
  return () => {
    const at = listeners.indexOf(listener);
    if (at !== -1) listeners.splice(at, 1);
  };
}

/**
 * Carry the renames a command has just applied to disk into everything that
 * names a path: the records the listeners keep, then every link and TOC entry
 * in the course.
 *
 * The one entry point for both, so a command cannot do half of it. Called
 * separately, the next command to rename would have to remember both, and the
 * one that forgot would leave a course whose sync state is right and whose
 * pages link to nothing. Every command that renames therefore ends here,
 * including the ones that only renumber, since `renumber` runs as a side effect
 * of creating, deleting, splitting and moving items.
 *
 * Batches rather than one list, because a single command can rename in more
 * than one directory: `movetomodule-item` makes room at the destination, moves
 * the file, then closes the gap at the source. They are in the order they
 * happened on disk. A command that deleted an entry before renumbering names
 * it as the batch's `deleted`, so a listener can tell when the renumber slid a
 * sibling onto the deleted entry's path.
 *
 * One thing more names a file by its path: the list of unpublished files in a
 * folder's `_category_.json`, which follows between the two
 * (`lib/project/unpublished-files.js`).
 *
 * The listeners first, then the links, at the end of the command, once the
 * disk has stopped moving: the relinker walks the course as it is now and
 * works out where each file was from the batches. It reads no record, so a
 * course that has never been pushed is relinked all the same.
 *
 * **The listeners before anything that reads the course.** Once the disk has
 * moved, a record keyed by path is wrong until its listener has run, and the
 * walks below open every markdown file in the course: a file that cannot be
 * read, or a Ctrl-C while they run, ends the command there. For a command
 * that deleted an entry a sibling then slid onto, the record left behind
 * would name the deleted entry's Canvas object at the survivor's path, and
 * the next push would write the survivor into it. So the records are settled
 * first, and what can still fail afterwards costs links and nothing else.
 *
 * A command that removed an entry names it as `removed`, and the files still
 * linking at it are warned about here, between the listeners and the relink
 * (`warnLinksToRemoved` says why not after it).
 *
 * Every file the relinker rewrites is an edit like any other: the next sync
 * sees a changed hash and pushes it, which is what puts the corrected links on
 * Canvas.
 *
 * @param {Array<{fromDir: string, toDir?: string, deleted?: string,
 *   renames: Array<{from: string, to: string}>}>} batches - `fromDir` and
 *   `toDir` are absolute directories; `renames` and `deleted` name entries
 *   inside them.
 * @param {object} [options]
 * @param {string} [options.tag]        - Command name the printed lines carry.
 * @param {string} [options.removed]    - Absolute path of an entry the
 *   command removed, whose remaining links are warned about.
 * @param {string} [options.mergedInto] - Absolute path, before the renumber,
 *   of the file `removed` was merged into.
 * @param {string} [options.courseDir]  - Injection point for tests.
 * @param {...*}   [options.rest]       - Handed to every listener as given:
 *   the sync state file a test points the Canvas listener at (`file`).
 * @returns {Promise<{moved: number, relinked: string[]}>} How many records the
 *   listeners moved, and the files the relinker rewrote, relative to the
 *   repository.
 */
async function applyRenames(batches, options = {}) {
  const {
    courseDir = COURSE_DIR,
    tag = 'sync-state',
    removed,
    mergedInto,
    ...rest
  } = options;
  let moved = 0;
  for (const listener of [...listeners]) {
    if (typeof listener.renamed !== 'function') continue;
    moved +=
      (await listener.renamed({ ...rest, batches, courseDir, tag })) || 0;
  }
  try {
    carryUnpublishedFiles(courseRelativeBatches(batches, courseDir), {
      courseDir,
      removed: removed
        ? posixFromDisk(path.relative(courseDir, removed))
        : undefined,
    });
  } catch (err) {
    log.warn(
      `[${tag}] Could not carry the list of unpublished files along: ` +
        `${visible(err.message)}. A renamed file that is not published on Canvas has ` +
        'to be named again under customProps.unpublished_files in the ' +
        '_category_.json of its folder.',
    );
  }
  if (removed) {
    warnLinksToRemoved(removed, batches, { tag, mergedInto, courseDir });
  }
  const relinked = await relinkCourse(
    courseRelativeBatches(batches, courseDir),
    { courseDir, log },
  );
  return { moved, relinked };
}

/**
 * Warn about every file still linking at an entry a command has just removed.
 *
 * `delete-item`, `delete-module` and `merge-items` remove a file, and the
 * relinker cannot follow a link to something that is no longer anywhere. Those
 * links are left as they are, on purpose: deleting one would take the author's
 * sentence around it with it, and for a merge the right new target is a
 * heading in the merged file that only the author can choose. So the command
 * says where they are, one line per linking file, and the author decides.
 *
 * **Before the relink, not after.** `findLinksTo` explains why: once the
 * relinker has run, a link at a deleted `02-alerts.md` and a link at the
 * `03-alerts.md` renumbered onto its name read the same. And after the
 * listeners, which is why `applyRenames` calls this and no command does: see
 * there.
 *
 * @param {string} removedPath - Absolute path of the removed entry.
 * @param {Array<{fromDir: string, toDir?: string,
 *   renames: Array<{from: string, to: string}>}>} batches - The renames the
 *   command made after the removal, as `applyRenames` received them.
 * @param {object} [options]
 * @param {string} [options.tag]        - Command name the lines carry.
 * @param {string} [options.mergedInto] - Absolute path, before the renumber,
 *   of the file the removed one was merged into.
 * @param {string} [options.courseDir]  - Injection point for tests.
 * @returns {Array<{file: string, count: number}>} What was reported.
 */
function warnLinksToRemoved(
  removedPath,
  batches,
  { tag = 'sync-state', mergedInto, courseDir = COURSE_DIR } = {},
) {
  const removed = posixFromDisk(path.relative(courseDir, removedPath));
  const relBatches = courseRelativeBatches(batches, courseDir);
  const found = findLinksTo([removed], { courseDir, batches: relBatches });
  if (found.length === 0) return found;

  let why = `${visible(removed)}, which was deleted`;
  if (mergedInto) {
    const target = buildRenameMap(relBatches).lookup(
      posixFromDisk(path.relative(courseDir, mergedInto)),
    );
    why = `${visible(removed)}, whose content now lives in ${visible(target)}`;
  }
  for (const { file, count } of found) {
    log.warn(
      `[${tag}] ${visible(file)}: ${count} link${count === 1 ? '' : 's'} to ${why}`,
    );
  }
  return found;
}

module.exports = {
  addCourseChangeListener,
  applyRenames,
};
