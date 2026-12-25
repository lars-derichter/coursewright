const { RefusalError } = require('../../lib/errors');
const { canvasProblem } = require('../../lib/canvas/problems');

/**
 * A run Canvas or the network ended, told in the words of
 * `lib/canvas/problems.js`. A `RefusalError`, so `cli/index.js` prints the
 * message alone; with `--verbose` it prints the stack, which is that of the
 * error underneath, with the request and Canvas's own answer in it.
 */
class CanvasProblemError extends RefusalError {
  constructor(message, cause) {
    super(message);
    this.name = 'CanvasProblemError';
    this.cause = cause;
    this.stack = `${message}\n${cause.stack}`;
  }
}

/**
 * Wrap a Canvas command's action, so an error Canvas or the network caused
 * ends it with what that means and what to do next. Every command is
 * registered through this (`cli/canvas/index.js`), which makes it the one
 * place that turns such an error into words. Anything else goes on as it was:
 * a refusal keeps its own message, and a defect keeps its stack.
 *
 * @param {string} name - The command, for the tag in front of the message.
 * @param {Function} action
 * @returns {Function}
 */
function explained(name, action) {
  return async (...args) => {
    try {
      return await action(...args);
    } catch (err) {
      const problem = canvasProblem(err);
      if (!problem) throw err;
      throw new CanvasProblemError(
        `[${name}] Error: ${problem.what} ${problem.next}`,
        err,
      );
    }
  };
}

module.exports = { explained };
