const path = require('path');
const { PROJECT_ROOT } = require('./project-root');

/**
 * The machine-readable line an item command prints about what it did, for a
 * caller that has to act on the result, such as Course Manager opening the
 * item New Item created or revealing the row a rename or a move left behind.
 *
 * The human output names entries the way a reader wants them (`Renamed
 * 03-loops.md -> 03-while-loops.md`), relative to wherever the terminal
 * happens to be, and reading paths back out of it would tie the extension to
 * the wording of every message. So the result goes out once more, on a line of
 * its own: `CW_RESULT ` and one JSON object, with every path relative to the
 * project root and written with forward slashes, on every platform.
 *
 *   CW_RESULT {"created":["course/03-loops/04-arrays.md"]}
 *   CW_RESULT {"renamed":{"from":"course/…/03-loops.md","to":"course/…/03-while.md"}}
 *   CW_RESULT {"moved":{"from":"course/…/03-loops.md","to":"course/…/01-loops.md"}}
 *
 * Only when `CW_RESULT=1` is set in the environment, which a caller sets for
 * the child it runs and a terminal does not, so an author never sees the line.
 */
const RESULT_ENV = 'CW_RESULT';
const RESULT_PREFIX = 'CW_RESULT ';

/** A path relative to the project root, with forward slashes. */
function projectRelative(absPath) {
  return path.relative(PROJECT_ROOT, absPath).split(path.sep).join('/');
}

/**
 * Print the result line, when the environment asks for one.
 *
 * @param {{created?: string[], renamed?: {from: string, to: string}, moved?: {from: string, to: string}}} result
 *   Absolute paths; they are made project-relative here.
 * @param {object} [env] - Injection point for tests.
 */
function reportResult(result, env = process.env) {
  if (env[RESULT_ENV] !== '1') return;
  const out = {};
  if (result.created) out.created = result.created.map(projectRelative);
  for (const key of ['renamed', 'moved']) {
    if (result[key]) {
      out[key] = {
        from: projectRelative(result[key].from),
        to: projectRelative(result[key].to),
      };
    }
  }
  console.log(RESULT_PREFIX + JSON.stringify(out));
}

module.exports = { reportResult, projectRelative, RESULT_ENV, RESULT_PREFIX };
