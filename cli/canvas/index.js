const {
  LOCKS,
  LOCKS_UNLESS_DRY_RUN,
  NO_LOCK,
  registerLockPolicies,
} = require('../project-lock');
const { addBeforeCommandHook } = require('../command-hooks');
const { addCourseChangeListener } = require('../course-changes');
const { addSetupStep } = require('../setup');
const { commandKey } = require('../command-name');
const { isCustomCommand } = require('../custom-commands');
const { PROJECT_FOUND } = require('../project-root');
const { RefusalError } = require('../../lib/errors');
const { canvasInUse } = require('../../lib/project/canvas-in-use');
const { explained } = require('./explain');
const { guardCourseMatch } = require('./sync-state-guard');
const { syncStateListener } = require('./sync-renames');

/**
 * Canvas, as a module of the CLI: the seven commands that talk to Canvas or
 * hold its sync state, and what they need from the core, added the way a
 * custom command adds its own (`register(program, api)`).
 *
 * `cli/builtin-modules.js` lists it, and `cli/index.js` registers it after the
 * core commands and before the custom ones. The core never requires anything
 * in this folder, `lib/canvas/` or `lib/sync/`: an ESLint rule holds it to
 * that, and `docs/architecture.md` under "The Canvas Seam" says why. What
 * Canvas needs beyond the public `api` it reaches in the core's own
 * registries, by `require`, which is the allowed direction.
 */

/** The heading the seven commands are listed under in `--help`. */
const HELP_GROUP = 'Canvas:';

/**
 * Which of the seven commands take the project lock, handed to the core's
 * table (`cli/project-lock.js`) when they are registered.
 */
const LOCK_POLICY = {
  sync: LOCKS_UNLESS_DRY_RUN,
  push: LOCKS_UNLESS_DRY_RUN,
  pull: LOCKS_UNLESS_DRY_RUN,
  // Reads the sync state, but a save replaces that file by a rename, so a
  // reader sees one whole version or the other.
  status: NO_LOCK,
  // Write or delete the sync state itself.
  init: LOCKS,
  'reset-sync-state': LOCKS,
  // Deletes from Canvas what a running push may be writing.
  'reset-canvas': LOCKS_UNLESS_DRY_RUN,
};

/**
 * Refuse a command that would edit the wrong course's sync state, before it
 * has done anything. `cli/canvas/sync-state-guard.js` says which commands and
 * why. A custom command is exempt: nothing its `api` offers reaches the sync
 * state (`cli/custom-commands.js`).
 *
 * @param {import('commander').Command} command
 */
function guardSyncState(command) {
  if (isCustomCommand(command)) return;
  guardCourseMatch(commandKey(command));
}

/**
 * The commands a course that does not use Canvas does not see: all but
 * `init`, which is how it starts to. They stay registered, hidden from
 * `--help`, so a typed `npx coursewright sync` gets a refusal that says how to
 * connect rather than "unknown command".
 */
const QUIET_WHEN_UNUSED = new Set([
  'sync',
  'push',
  'pull',
  'status',
  'reset-sync-state',
  'reset-canvas',
]);

/** The one line `--help` ends with in a course that does not use Canvas. */
const NOT_CONNECTED =
  'This course is not connected to Canvas; run `npx coursewright init` to connect it.';

/**
 * A before-command hook for a course that does not use Canvas: refuse the
 * hidden commands, before the guard and the lock, and before anything reaches
 * the network.
 *
 * @param {import('commander').Command} command
 */
function refuseUnconnected(command) {
  if (isCustomCommand(command)) return;
  const key = commandKey(command);
  if (!QUIET_WHEN_UNUSED.has(key)) return;
  throw new RefusalError(
    `This course is not connected to Canvas, so \`npx coursewright ${key}\` has ` +
      'nothing to work with: there is no .canvas-sync.json and no Canvas ' +
      'settings in .env. Run `npx coursewright init` to connect it.',
  );
}

/** The wizard's last question: connect Canvas now, by running `init`. */
const CONNECT_STEP = {
  key: 'canvas',
  question:
    '\nConnect Canvas now? You need the API URL, an access token and the course ID.',
  run: () => require('./init')(),
};

/**
 * Add the Canvas commands to the program, and Canvas's part in the core: the
 * lock rows, the sync-state guard, the listener that carries renames into the
 * sync state, and the wizard's Canvas step.
 *
 * In a course that does not use Canvas (`lib/project/canvas-in-use.js`), every
 * command but `init` is registered hidden and refuses when typed, and `--help`
 * ends with one line saying how to connect.
 *
 * @param {import('commander').Command} program
 * @param {object} api - The public `api` a custom command gets; Canvas reads
 *   `projectRoot` from it.
 */
function register(program, api) {
  // Outside a project there is no course to ask, and `--help` lists
  // everything; a command run there is refused as outside a project first.
  const quiet = PROJECT_FOUND && !canvasInUse({ projectRoot: api.projectRoot });
  const hidden = { hidden: quiet };

  program
    .command('init')
    .helpGroup(HELP_GROUP)
    .description('Interactive setup for Canvas API credentials and sync file')
    .action(explained('init', require('./init')));

  program
    .command('sync', hidden)
    .helpGroup(HELP_GROUP)
    .description('Two-way sync with Canvas: newest wins, nothing is deleted')
    .option('--dry-run', 'Show what would happen without writing anything')
    .option(
      '-m, --module <module...>',
      'Only sync these modules: a folder name, a number (03), a range (03-05) or a list (03,05)',
    )
    .option('--prune-canvas', 'Delete Canvas items and modules gone locally')
    .option('--prune-local', 'Delete local files and folders gone from Canvas')
    .option('--prune', 'Both --prune-canvas and --prune-local')
    .option(
      '--conflict <policy>',
      'Who wins when both sides changed: newest, local, canvas, ask',
      'newest',
    )
    .option(
      '--order <policy>',
      'Who wins when both sides reordered: local, canvas, ask',
      'ask',
    )
    .option(
      '-y, --yes',
      'Never ask: confirm a prune, and skip every other question',
    )
    .action(explained('sync', require('./sync')));

  program
    .command('push', hidden)
    .helpGroup(HELP_GROUP)
    .description('Push local course content to Canvas')
    .option(
      '-m, --module <module...>',
      'Only push these modules: a folder name, a number (03), a range (03-05) or a list (03,05)',
    )
    .option('--dry-run', 'Show what would happen without writing to Canvas')
    .option(
      '--prune-canvas',
      'Delete Canvas modules and items that no longer exist locally',
    )
    .option(
      '--reorder',
      "Put every module's Canvas items in the local order, also where Canvas was reordered",
    )
    // Registered only so the old spelling gets a pointer at the new one; push
    // refuses it. Commander suggests nothing for it on its own.
    .option('--prune', 'Renamed to --prune-canvas')
    .addHelpText(
      'after',
      '\nThe first push to a Canvas course that already holds content asks ' +
        'whether to\ncontinue. No flag answers that; a script does with ' +
        '`echo y | npx coursewright push`.',
    )
    .action(explained('push', require('./push')));

  program
    .command('pull', hidden)
    .helpGroup(HELP_GROUP)
    .description('Pull course content from Canvas into local markdown files')
    .option(
      '-m, --module <module...>',
      'Only pull these modules: a folder name, a number (03), a range (03-05) or a list (03,05)',
    )
    .option('--dry-run', 'Show what would happen without writing anything')
    .option(
      '--prune-local',
      'Delete local files and folders that no longer exist in Canvas',
    )
    .option('-f, --force', 'Write over local files git holds no copy of')
    .addHelpText(
      'after',
      '\nWith --force, the pull asks before it writes over files git holds no ' +
        'copy of.\nNo flag answers that; a script does with ' +
        '`echo y | npx coursewright pull --force`.',
    )
    .action(explained('pull', require('./pull')));

  program
    .command('status', hidden)
    .helpGroup(HELP_GROUP)
    .description('Show what a sync would do, without writing anything')
    .option(
      '-m, --module <module...>',
      'Only report on these modules: a folder name, a number (03), a range (03-05) or a list (03,05)',
    )
    .action(explained('status', require('./status')));

  program
    .command('reset-sync-state', hidden)
    .helpGroup(HELP_GROUP)
    .description(
      'Delete .canvas-sync.json, so the course forgets every Canvas id it holds',
    )
    .action(explained('reset-sync-state', require('./reset-sync-state')));

  program
    .command('reset-canvas', hidden)
    .helpGroup(HELP_GROUP)
    .description(
      'Delete all modules, pages, assignments, and files from the Canvas course',
    )
    .option('--dry-run', 'Show what would be deleted without deleting anything')
    .option(
      '--confirm-course <course>',
      'Delete without asking, if this is the name or the ID of the course',
    )
    .action(explained('reset-canvas', require('./reset-canvas')));

  if (quiet) program.addHelpText('after', `\n${NOT_CONNECTED}`);

  registerLockPolicies(LOCK_POLICY);
  if (quiet) addBeforeCommandHook(refuseUnconnected);
  addBeforeCommandHook(guardSyncState);
  addCourseChangeListener(syncStateListener);
  addSetupStep(CONNECT_STEP);
}

module.exports = { LOCK_POLICY, register };
