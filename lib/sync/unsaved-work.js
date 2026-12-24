/**
 * What the author can do about a local file a run would not write over or
 * delete, by why git holds no copy of it.
 *
 * The planner refuses a write to an item with this, and the executor the
 * binaries only it knows the destination of. The two reasons need different
 * advice: `git commit` and `git stash` both pass over a file git ignores, so
 * telling its author to commit it sends them round in a circle.
 */

/** The reason a skipped entry carries, and the report prints in brackets. */
const reasonFor = (ignored) => (ignored ? 'git-ignored' : 'git-dirty');

/** The way out for a file git ignores. */
const IGNORED_WAY_OUT =
  'Take it out of .gitignore and commit it, or keep a copy outside course/ and ' +
  'run `npx coursewright pull --force`, which overrides this guard for every ' +
  'file.';

module.exports = { IGNORED_WAY_OUT, reasonFor };
