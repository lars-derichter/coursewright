const { listModules } = require('../../lib/canvas/modules');
const { listPages } = require('../../lib/canvas/pages');
const { listAssignments } = require('../../lib/canvas/assignments');
const { BACKUP_HINT, confirmFirstPush } = require('./backup-warning');
const { runCommand } = require('./run');

/**
 * Push: `sync` with the direction pinned.
 *
 * The same run (`cli/canvas/run.js`) over the same engine, with one policy
 * nothing can change:
 *
 *     { write: { canvas: true, local: false }, conflict: 'local',
 *       adopt: 'local' }
 *
 * Canvas is written and the working tree is not. A file that moved on both
 * sides is pushed rather than pulled. A Canvas object already sitting there
 * under the same type and title is claimed by the local file rather than
 * duplicated. None of that is lost when the policy forbids a write: the planner
 * records it in `withheld`, and the report names it.
 *
 * By default a Canvas-only reorder is left alone. `policy.order` bites only
 * when both sides moved; when only Canvas moved the planner gives it to Canvas,
 * which under push is a local write, so it is withheld and reported. Old push
 * imposed the local order on every run because it rebuilt every item list, and
 * that silently reverted anyone who reordered a module in the Canvas UI.
 * Settling a contested order is `sync`'s job, so push takes no `--order` flag.
 *
 * `--reorder` is the explicit override, and the only one: every module whose
 * two sides disagree takes the local order on Canvas, whichever side moved
 * (`policy.imposeLocalOrder`). It exists for a module an earlier run put out
 * of order in Canvas, which reads as "only Canvas reordered" and so is exactly
 * what the default leaves. Opt-in, because on any other module it reverts a
 * drag somebody made.
 */

/** What the course already holds, for the first push's question. */
async function countContents(courseId) {
  const [modules, pages, assignments] = await Promise.all([
    listModules(courseId),
    listPages(courseId),
    listAssignments(courseId),
  ]);
  return {
    modules: modules.length,
    pages: pages.length,
    assignments: assignments.length,
    files: 0,
  };
}

/** @type {import('./run').Command} */
const PUSH = {
  tag: 'push',
  source: 'local',
  agreed: 'Canvas already holds everything in course/.',
  plan(options) {
    // Registered in `cli/canvas/index.js` only so the old spelling gets a
    // pointer rather than commander's bare "unknown option".
    if (options.prune === true) {
      return {
        error:
          '--prune is now --prune-canvas. Push writes to one side, so it ' +
          'prunes one side; `npx coursewright sync --prune-local` is what ' +
          'deletes local files.',
      };
    }
    return {
      policy: {
        write: { canvas: true, local: false },
        conflict: 'local',
        adopt: 'local',
        imposeLocalOrder: options.reorder === true,
        pruneCanvas: options.pruneCanvas === true,
      },
    };
  },
  withoutGit: () =>
    'Git is the undo for everything this writes, so there is nothing to fall ' +
    'back on if a push goes wrong.',
  // The first push to a course that already holds content is the moment this
  // tool starts managing something it did not create. A cancelled run costs
  // three list requests and nothing else, and on a course this project already
  // tracks the question costs none.
  beforeCanvas: async ({ courseId, state, dryRun }) => ({
    proceed: await confirmFirstPush({
      courseId,
      syncData: state,
      dryRun,
      fetchCounts: () => countContents(courseId),
    }),
  }),
  prune: {
    hint: () => BACKUP_HINT,
    delete: 'Delete these from Canvas',
    unlink: 'Unlink these from their modules',
    both: 'Delete and unlink these in Canvas',
  },
};

/** @param {object} options - See `runCommand` in `cli/canvas/run.js`. */
async function push(options = {}) {
  await runCommand(PUSH, options);
}

module.exports = push;
