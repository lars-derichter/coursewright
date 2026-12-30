const { BACKUP_DOC, confirmForcedPull } = require('./backup-warning');
const { runCommand } = require('./run');

/**
 * Pull: `sync` with the direction pinned the other way from push.
 *
 * The same run (`cli/canvas/run.js`) over the same engine, with one policy
 * nothing can change:
 *
 *     { write: { canvas: false, local: true }, conflict: 'canvas',
 *       adopt: 'canvas' }
 *
 * The working tree is written and Canvas is not. A file that changed on both
 * sides takes the Canvas version. A Canvas object already sitting there under
 * the same type and title is claimed by the local file that matches it rather
 * than written out a second time beside it. None of that is lost when the
 * policy forbids a write: the planner records it in `withheld`, and the report
 * names it.
 *
 * ## What `--force` switches off
 *
 * `guardDirty` in the planner refuses to write over, or delete, any file
 * `git status` reports as modified, untracked or ignored, because git holds no
 * copy of whatever is in it. And `gitDirtyPaths` answers `available: false` outside
 * a git checkout or wherever git cannot be run, at which point `gatherLocal`
 * marks **every** file dirty and a pull writes nothing at all. `--force` is the
 * one lever that switches that guard off, for overwrites and deletes alike. It
 * is dangerous exactly in proportion to how much work git has no copy of, so it
 * asks first.
 *
 * ## A Canvas rename does not rename the file
 *
 * The local path is the key of a sync row, so a Canvas title lands in the
 * file's frontmatter and the filename stays as the author left it. The numeric
 * prefix still moves: that is the local order, and a Canvas-side reorder is a
 * `reorder-local-module`.
 */

/**
 * How many files `--force` would override the guard for.
 *
 * Counted from git's own answer, not from the scanned items. The items are what
 * `scanCourse` returns, and it never descends into a `_`-prefixed folder, so a
 * tree whose only uncommitted work is a `_files/` binary or a `_category_.json`
 * would count zero and `--force` would override every guard without asking
 * anything at all. `gitDirty.files` is the raw set git named, without the
 * ancestor directories `paths` adds: those are not files, and counting them
 * would inflate the number the question quotes.
 *
 * **Where git could not answer, the items are what is counted.** There is no
 * file set to read then, so counting it would be counting zero, and the
 * question would vanish for the run that most needs it: outside a checkout
 * `--force` is the only reason anything is written locally at all.
 */
function guardedFiles(gitDirty, local) {
  return gitDirty.available
    ? gitDirty.files.size
    : local.modules.flatMap((module) => module.items).length;
}

/**
 * The whole of what `--force` does: the tree is described as holding nothing
 * that needs protecting.
 *
 * The planner reads `dirty` per item, per folder and per `_category_.json`, so
 * all three are cleared. The folder's flag guards `delete-local-module` against
 * uncommitted work the scanner cannot see, and `--force --prune-local` is
 * exactly the run that is allowed to delete such a folder anyway.
 *
 * The executor needs the same answer said its own way, which is what comes
 * back. Its one guarded write is the binary behind an embedded image, which
 * lands in `_files/`, a folder the scanner never descends into, so no item's
 * `dirty` can speak for it.
 */
function dropGuard(local) {
  for (const module of local.modules) {
    module.dirty = false;
    module.categoryDirty = false;
    for (const item of module.items) item.dirty = false;
  }
  return { available: true, paths: new Set(), files: new Set(), reason: null };
}

/** @type {import('./run').Command} */
const PULL = {
  tag: 'pull',
  source: 'canvas',
  asks: ['losses'],
  agreed: 'course/ already holds everything in Canvas.',
  outside:
    'A pull makes nothing on Canvas and does not ask: `npx coursewright ' +
    'sync` or `npx coursewright push` in a terminal does.',
  plan: (options) => ({
    policy: {
      write: { canvas: false, local: true },
      conflict: 'canvas',
      adopt: 'canvas',
      pruneLocal: options.pruneLocal === true,
    },
  }),
  withoutGit: ({ force }) =>
    'Every local file is treated as holding uncommitted work, so ' +
    (force === true
      ? '--force is the only reason this run writes anything at all.'
      : 'nothing here is overwritten or deleted; --force overrides that.'),
  // Asked before Canvas is read, so a cancelled run costs no request at all:
  // what --force is about is the working tree, and the working tree is already
  // in hand. A course that turns out to hold no modules is the one case where
  // that means asking about a run with nothing to do, and a wasted question is
  // cheaper than a wasted course read.
  async beforeCanvas({ options, dryRun, local, gitDirty }) {
    const force = options.force === true;
    const proceed = await confirmForcedPull({
      force,
      guarded: guardedFiles(gitDirty, local),
      gitReason: gitDirty.available ? null : gitDirty.reason,
      pruneLocal: options.pruneLocal === true,
      dryRun,
    });
    if (!proceed || !force) return { proceed };
    return { proceed, gitDirty: dropGuard(local) };
  },
  prune: {
    // What the undo is, and it is not the same sentence in both cases. Without
    // --force nothing dirty ever reaches this list, so everything on it is
    // committed and git has all of it; with --force the guard that guaranteed
    // that is off, whether or not it was holding anything back this run.
    hint: ({ force }) =>
      force === true
        ? '--force is on, so the git guard is not standing between these ' +
          'files and their deletion. Anything among them git has no copy of ' +
          `is gone for good. See ${BACKUP_DOC}.`
        : 'Nothing above holds uncommitted work (the git guard keeps those ' +
          `out of the list), so git brings all of it back. See ${BACKUP_DOC}.`,
    delete: 'Delete these from course/',
  },
};

/** @param {object} options - See `runCommand` in `cli/canvas/run.js`. */
async function pull(options = {}) {
  await runCommand(PULL, options);
}

module.exports = pull;
