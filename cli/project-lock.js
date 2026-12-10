const {
  acquireLock,
  releaseLock,
  lockFileFor,
} = require('../lib/project/lock');

/**
 * Which commands take the project lock (`lib/project/lock.js` says what it is
 * and why), asked once for every command from a `preAction` hook in
 * `cli/index.js`, the way `cli/sync-state-guard.js` asks its own question.
 */

/** Takes the lock: it writes the sync state, the course tree or Canvas. */
const LOCKS = 'locks';

/**
 * Takes the lock unless run with `--dry-run`. A dry run writes nothing, so a
 * preview beside a running push does no harm, and refusing it would only stop
 * an author from looking.
 */
const LOCKS_UNLESS_DRY_RUN = 'locks-unless-dry-run';

/**
 * Takes the lock only with `--apply`: `migrate`, whose plain run is the dry
 * run and writes nothing.
 */
const LOCKS_WITH_APPLY = 'locks-with-apply';

/**
 * Never takes it. Either it writes nothing a sync reads or saves (`status`,
 * `validate`, `search`, the checks, the exports), or what it writes is markdown
 * content, the same as an edit in the editor, which no lock covers either
 * (`build-glossary`). `status` reads the sync state, but a save replaces that
 * file by a rename, so a reader sees one whole version or the other.
 */
const NO_LOCK = 'no-lock';

/**
 * Every registered command, classified. `test/cli/index.test.js` fails when a
 * command in `cli/index.js` is missing here; a name missing anyway takes the
 * lock, which is the safe answer.
 */
const COMMAND_LOCK_POLICY = {
  sync: LOCKS_UNLESS_DRY_RUN,
  push: LOCKS_UNLESS_DRY_RUN,
  pull: LOCKS_UNLESS_DRY_RUN,
  status: NO_LOCK,

  // Rename, move or delete files a sync gathers, and record it in the state.
  'new-module': LOCKS,
  'delete-module': LOCKS,
  'move-module': LOCKS,
  'rename-module': LOCKS,
  'new-item': LOCKS,
  'move-item': LOCKS,
  'movetomodule-item': LOCKS,
  'rename-item': LOCKS,
  'delete-item': LOCKS,
  'merge-items': LOCKS,
  'split-item': LOCKS,

  // Write or delete the sync state itself; `setup` calls `init` as a function.
  setup: LOCKS,
  init: LOCKS,
  'reset-sync-state': LOCKS,
  // Deletes from Canvas what a running push may be writing.
  'reset-canvas': LOCKS_UNLESS_DRY_RUN,

  export: NO_LOCK,
  'export-toc': NO_LOCK,
  validate: NO_LOCK,
  search: NO_LOCK,
  'build-glossary': NO_LOCK,
  check: NO_LOCK,
  'check-links': NO_LOCK,
  paths: NO_LOCK,
  // Write build/ and .docusaurus/, which nothing in a sync reads.
  preview: NO_LOCK,
  build: NO_LOCK,
  // Read or delete those same two folders.
  serve: NO_LOCK,
  clear: NO_LOCK,
  // Write .agents/skills/ and .claude/skills, which a sync neither gathers nor
  // saves. Taking the lock would stop an install for as long as a push runs
  // and protect nothing. Keyed by the whole path (`cli/command-name.js`), so
  // `skills status` is not `status`; `update` is an alias of `install`.
  'skills status': NO_LOCK,
  'skills install': NO_LOCK,
  // Writes the workflows, .gitignore, AGENTS.md, package.json and the skills,
  // none of which a sync gathers or saves, for the reason the skills have.
  upgrade: NO_LOCK,
  // Removes the 1.x tooling of a course made from the template, `cli/` and
  // `lib/` among it, which a 1.x sync running beside it would be executing.
  // The 1.x CLI holds this same lock file while it writes, so taking it makes
  // the migration wait for none and refuse while one runs. Its dry run reads.
  migrate: LOCKS_WITH_APPLY,
};

/**
 * Whether this run of a command takes the lock.
 *
 * @param {string} commandName - As `commandKey` in `cli/command-name.js`
 *   reports it: `skills status` for a nested command.
 * @param {object} [opts]      - The command's parsed options.
 * @returns {boolean}
 */
function takesLock(commandName, opts = {}) {
  const policy = COMMAND_LOCK_POLICY[commandName] || LOCKS;
  if (policy === NO_LOCK) return false;
  if (policy === LOCKS_UNLESS_DRY_RUN) return !opts.dryRun;
  if (policy === LOCKS_WITH_APPLY) return Boolean(opts.apply);
  return true;
}

/**
 * Take the lock for a command that needs it. Returns a release function, or
 * null when this run takes none.
 *
 * @param {string} commandName
 * @param {object} [opts]
 * @param {object} [options]
 * @param {string} [options.file] - Injection point for tests.
 * @param {boolean} [options.always] - Take it whatever the table says of the
 *   name: a custom command that asked for the lock. The table classifies the
 *   built-ins, and a custom subcommand may share a name with one (`games
 *   build`, `games status`) that takes none.
 * @returns {Function|null}
 * @throws {RefusalError} When another live command holds it.
 */
function lockForCommand(commandName, opts = {}, options = {}) {
  if (!options.always && !takesLock(commandName, opts)) return null;
  return acquireLock({
    command: commandName,
    file: options.file || lockFileFor(),
  });
}

module.exports = {
  COMMAND_LOCK_POLICY,
  LOCKS,
  LOCKS_UNLESS_DRY_RUN,
  LOCKS_WITH_APPLY,
  NO_LOCK,
  lockForCommand,
  releaseLock,
  takesLock,
};
