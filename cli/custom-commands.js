const fs = require('fs');
const path = require('path');

const log = require('./logger');
const {
  loadCourseConfig,
  readCommandFiles,
} = require('../lib/config/course-config');
const { scanCourse } = require('../lib/convert/course-scanner');

/**
 * Commands a course adds to `npx coursewright` itself.
 *
 * `commands:` in course.config.yml lists project-relative JavaScript files.
 * Each is loaded with `require` after the built-in commands are registered and
 * exports `register(program, api)`, which adds its commands to the commander
 * program the way `cli/index.js` adds its own. They then run like any built-in:
 * `npx coursewright <name>`, `--help`, and an entry in `checks.extra` gates one in
 * `npx coursewright check` and the pre-push hook.
 *
 * A file that cannot be used is skipped, and the run goes on with the built-in
 * commands and the files that did load: a file that is not there or sits
 * outside the project, one that exports no `register` function, one that
 * throws while it loads or registers, and one that registers a command whose
 * name (or alias) another command already has, built-in or custom. Each is a
 * problem `loadCustomCommands` returns rather than throws, because a slip in a
 * helper script must not stop `npx coursewright sync` or `--help`. `cli/index.js`
 * warns about each one before a command runs, and refuses with the same causes
 * when the command typed is one no file registered.
 *
 * `api` is the whole of what a command is promised, documented in
 * docs/customisation.md and kept small on purpose: anything else in `lib/` is
 * internal and may change in any release. A custom command is never stopped by
 * the sync-state course check, because nothing in `api` reaches the sync
 * state, and takes the project lock only when it asks for it with
 * `api.useProjectLock(command)`.
 */

/** Every command a course file registered, so the hooks can tell them apart. */
const customCommands = new WeakSet();

/** The custom commands that asked for the project lock. */
const lockingCommands = new WeakSet();

/** Whether a command, or a command it is a subcommand of, came from a file. */
function isCustomCommand(command) {
  for (let c = command; c; c = c.parent) {
    if (customCommands.has(c)) return true;
  }
  return false;
}

/** Whether a custom command run skips the project lock: it did not ask. */
function customCommandSkipsLock(command) {
  if (!isCustomCommand(command)) return false;
  for (let c = command; c; c = c.parent) {
    if (lockingCommands.has(c)) return false;
  }
  return true;
}

/**
 * The surface a custom command gets. Frozen, so a command cannot hand the next
 * file a changed one.
 *
 * @param {string} projectRoot
 */
function createApi(projectRoot) {
  return Object.freeze({
    projectRoot,
    log,
    loadCourseConfig: () => loadCourseConfig(projectRoot),
    scanCourse: () => scanCourse(path.join(projectRoot, 'course')),
    useProjectLock(command) {
      lockingCommands.add(command);
      return command;
    },
  });
}

/**
 * @typedef {object} CommandProblem
 * @property {string} message - One sentence naming the file and the cause.
 * @property {string} [stack] - The stack of the error a file threw, if it did.
 * @property {boolean} [config] - True when course.config.yml itself is the
 *   problem. Every command that reads the file reports that already, so only
 *   the refusal of an unknown command repeats it.
 */

/**
 * Take back the commands a file added before it failed, so half a file is
 * never left registered.
 */
function removeCommandsAddedSince(program, before) {
  for (let i = program.commands.length - 1; i >= 0; i--) {
    if (!before.has(program.commands[i])) program.commands.splice(i, 1);
  }
}

/**
 * Load every file `commands:` lists and let it register its commands. Never
 * throws: what could not be loaded comes back as a list of problems, and the
 * commands of every other file are registered.
 *
 * @param {import('commander').Command} program - With the built-ins registered.
 * @param {object} options
 * @param {string} options.projectRoot
 * @param {string[]} [options.files] - Defaults to `commands:` in the config.
 * @param {object} [options.api] - The `api` to hand each file, so the built-in
 *   modules and the custom commands get the one object; made here when absent.
 * @returns {CommandProblem[]} Empty when every file loaded.
 */
function loadCustomCommands(program, { projectRoot, files, api: given }) {
  /** @type {CommandProblem[]} */
  const problems = [];
  let list = files;
  if (!list) {
    try {
      // Not `loadCourseConfig`: this runs before `--quiet` is parsed and for
      // commands that never read the config, and must not print its warnings.
      // What it would have warned about `commands:` is kept as a problem.
      list = readCommandFiles(projectRoot, (message) =>
        problems.push({ message, config: true }),
      );
    } catch (err) {
      // A course.config.yml that does not parse lists no commands this run
      // can trust. Every built-in command that reads the file reports the
      // parse error itself, and `--help` keeps working, as it did before
      // custom commands existed.
      return [{ message: err.message, config: true }];
    }
  }
  const api = given || createApi(projectRoot);

  for (const entry of list) {
    const file = path.resolve(projectRoot, entry);
    const where = `${entry} (commands: in course.config.yml)`;

    const inside = path.relative(projectRoot, file);
    if (
      !inside ||
      inside === '..' ||
      inside.startsWith(`..${path.sep}`) ||
      path.isAbsolute(inside)
    ) {
      problems.push({
        message: `Custom command file ${where} is outside the project. List a file inside it.`,
      });
      continue;
    }
    if (!fs.existsSync(file)) {
      problems.push({
        message: `Custom command file ${where} does not exist.`,
      });
      continue;
    }

    let mod;
    try {
      mod = require(file);
    } catch (err) {
      problems.push({
        message: `Custom command file ${where} failed to load: ${err.message}`,
        stack: err.stack,
      });
      continue;
    }
    if (!mod || typeof mod.register !== 'function') {
      problems.push({
        message: `Custom command file ${where} exports no register(program, api) function.`,
      });
      continue;
    }

    const before = new Set(program.commands);
    try {
      mod.register(program, api);
    } catch (err) {
      removeCommandsAddedSince(program, before);
      // commander refuses a name or alias another command already answers to,
      // built-in or custom, whenever it is added; say which file did it rather
      // than let its message stand alone. test/cli/custom-commands.test.js
      // fails if a commander upgrade rewords it.
      const clash = /cannot add (?:command|alias) '([^']+)'/.exec(err.message);
      problems.push(
        clash
          ? {
              message:
                `Custom command file ${where} registers "${clash[1]}", which ` +
                'another command already has. Rename the custom command.',
            }
          : {
              message: `Custom command file ${where} failed to register: ${err.message}`,
              stack: err.stack,
            },
      );
      continue;
    }

    for (const command of program.commands) {
      if (!before.has(command)) customCommands.add(command);
    }
  }
  return problems;
}

module.exports = {
  createApi,
  customCommandSkipsLock,
  isCustomCommand,
  loadCustomCommands,
};
