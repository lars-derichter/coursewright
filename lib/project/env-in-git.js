const { spawnSync } = require('child_process');

/**
 * Run git in a project for its answer alone.
 *
 * Git finds the repository from `root`. What git itself sets for a hook, such
 * as the pre-push one that runs `check`, would tell it another folder is the
 * top of the tree, so that stays out.
 *
 * @param {string} root
 * @param {...string} args
 * @returns {{status: number|null, stdout: string}} `status` is null where git
 *   cannot be run.
 */
function askGit(root, ...args) {
  const {
    GIT_DIR: _dir,
    GIT_WORK_TREE: _tree,
    GIT_INDEX_FILE: _index,
    ...env
  } = process.env;
  const { status, stdout } = spawnSync('git', args, {
    cwd: root,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return { status, stdout: stdout || '' };
}

/**
 * Whether git holds the project's `.env`: committed at some point, or staged.
 * No ignore rule changes that. False without git or a repository, and for a
 * folder called `.env`. The file itself is not read.
 *
 * @param {string} root - The project.
 * @returns {boolean}
 */
function envIsTracked(root) {
  const { status, stdout } = askGit(root, 'ls-files', '-z', '--', '.env');
  return status === 0 && stdout.split('\0').includes('.env');
}

/** Whether git ignores the project's `.env`, or null without a repository. */
function envIsIgnored(root) {
  const { status } = askGit(root, 'check-ignore', '--quiet', '--', '.env');
  return status === 0 ? true : status === 1 ? false : null;
}

module.exports = { envIsIgnored, envIsTracked };
