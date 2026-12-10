/**
 * Checks a built-in module runs before every command's action.
 *
 * `cli/index.js` runs them from one `preAction` hook of its own, in a fixed
 * place among the others: after the logging is configured, the skipped custom
 * command files are reported and a missing project is refused, and before the
 * project lock is taken, so a command a check refuses never takes the lock.
 * Canvas adds the sync-state guard (`cli/canvas/sync-state-guard.js`) and,
 * ahead of it in a course that does not use Canvas, the refusal of the
 * commands it hides there (`cli/canvas/index.js`).
 *
 * Internal, like the other registries `docs/architecture.md` describes under
 * "The Canvas Seam": a built-in module reaches it by `require`, and the public
 * `api` a custom command gets has no member for it.
 */

/** The checks, in the order they were added. */
const beforeCommandHooks = [];

/**
 * Run `hook(command)` before every command's action from here on. A hook
 * refuses a run by throwing; the command whose action would run is handed in,
 * so a hook can classify it (`commandKey` in `cli/command-name.js`) and tell a
 * custom command apart (`isCustomCommand` in `cli/custom-commands.js`).
 *
 * @param {(command: import('commander').Command) => void} hook
 */
function addBeforeCommandHook(hook) {
  beforeCommandHooks.push(hook);
}

/**
 * Run every check for the command about to run, in order. Called by the one
 * `preAction` hook in `cli/index.js` that stands for them.
 *
 * @param {import('commander').Command} command
 */
function runBeforeCommandHooks(command) {
  for (const hook of beforeCommandHooks) hook(command);
}

module.exports = { addBeforeCommandHook, runBeforeCommandHooks };
