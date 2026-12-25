const { BACKUP_HINT } = require('./backup-warning');
const { runCommand } = require('./run');

/**
 * Two-way sync: newest wins, nothing is deleted unless asked.
 *
 * What the command does is `cli/canvas/run.js`, which `push`, `pull` and
 * `status` share. What is here is the part that is sync's: both sides are
 * written, so `--conflict` and `--order` say who wins where both moved, and the
 * questions the planner parks are put to the author. The one about a page that
 * would lose something is the only one another command, `pull`, puts too.
 *
 * `--yes` is also sync's alone. It confirms a prune, and skips every question
 * the way a run without a terminal does.
 */

const CONFLICT_POLICIES = ['newest', 'local', 'canvas', 'ask'];
const ORDER_POLICIES = ['local', 'canvas', 'ask'];

/** Refuse a misspelled policy rather than falling back to one nobody asked for. */
function unknownPolicy(name, value, allowed) {
  if (allowed.includes(value)) return null;
  return `--${name} ${value} is not one of ${allowed.join(', ')}.`;
}

/** @type {import('./run').Command} */
const SYNC = {
  tag: 'sync',
  source: null,
  asks: ['conflicts', 'order', 'renames', 'losses'],
  agreed: 'Everything is already in sync.',
  plan(options) {
    const conflict = options.conflict || 'newest';
    const order = options.order || 'ask';
    const error =
      unknownPolicy('conflict', conflict, CONFLICT_POLICIES) ||
      unknownPolicy('order', order, ORDER_POLICIES);
    if (error) return { error };
    const both = options.prune === true;
    return {
      policy: {
        write: { canvas: true, local: true },
        conflict,
        order,
        pruneCanvas: both || options.pruneCanvas === true,
        pruneLocal: both || options.pruneLocal === true,
      },
    };
  },
  withoutGit: () =>
    'Every local file is treated as holding uncommitted work, so nothing here ' +
    'is overwritten or deleted this run.',
  prune: {
    hint: () => BACKUP_HINT,
    delete: 'Delete them',
    unlink: 'Unlink them from their modules',
    both: 'Delete and unlink them',
    unasked: ', or pass --yes',
  },
};

/** @param {object} options - See `runCommand` in `cli/canvas/run.js`. */
async function sync(options = {}) {
  await runCommand(SYNC, options);
}

module.exports = sync;
