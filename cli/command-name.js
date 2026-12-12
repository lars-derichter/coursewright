/**
 * The name a command is classified by in the tables of `cli/project-lock.js`
 * and `cli/canvas/sync-state-guard.js`, and in `RUNS_WITHOUT_PROJECT`.
 *
 * Commander hands a hook the command whose action runs, and its `name()` is the
 * leaf: `npx coursewright skills status` reports `status`, the sync command's name.
 * Looked up by the leaf, a nested command would borrow the classification of
 * whichever top-level command shares its last word. Custom commands met this
 * first, where a `games build` that asked for the lock got `build`'s answer,
 * none, and it was settled by identity (`isCustomCommand` in
 * `cli/custom-commands.js`, and the `always` option of `lockForCommand`). A
 * built-in nested
 * command has no such marker, so the tables key it by its whole path instead:
 * `skills status`, not `status`. A top-level command's key is its name, as
 * before.
 *
 * @param {import('commander').Command} command - The command whose action runs.
 * @returns {string} Its name and the names of its parents below the program,
 *   outermost first, joined by spaces.
 */
function commandKey(command) {
  const names = [];
  for (let c = command; c && c.parent; c = c.parent) names.unshift(c.name());
  return names.join(' ') || command.name();
}

module.exports = { commandKey };
