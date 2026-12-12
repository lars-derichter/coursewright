const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const log = require('./logger');
const { PACKAGE_ROOT, PROJECT_ROOT } = require('./project-root');

/**
 * `npx coursewright hooks install`: install the git hook the package ships, so
 * every `git push` from the project runs `npm run check` first.
 *
 * Copies the package's `scripts/pre-push` to the `hooks/` folder of the
 * project's git folder and makes it executable. Run it again to take a newer
 * copy after an update. A project that is not in a git repository has nothing
 * to install into, which is said and is no failure.
 *
 * Before 2.0.0 this was the script `hooks:install` in the starter's
 * `package.json`, which ran a file inside `node_modules/coursewright/` by
 * path; a command reaches the same file without a path into the package.
 */

/** The hook the package ships. */
const PRE_PUSH = path.join(PACKAGE_ROOT, 'scripts', 'pre-push');

/** The project's git folder, or null when the project is not in one. */
function gitDir(cwd) {
  try {
    const out = execFileSync('git', ['rev-parse', '--git-dir'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return path.resolve(cwd, out);
  } catch {
    return null;
  }
}

/**
 * Install the pre-push hook.
 *
 * @param {object} [options]
 * @param {string} [options.projectRoot] - For tests.
 * @returns {string|null} Where the hook went, or null when there is no git
 *   repository.
 */
function installHooks({ projectRoot = PROJECT_ROOT } = {}) {
  const dir = gitDir(projectRoot);
  if (!dir) return null;
  const hooksDir = path.join(dir, 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  const dest = path.join(hooksDir, 'pre-push');
  fs.copyFileSync(PRE_PUSH, dest);
  fs.chmodSync(dest, 0o755);
  return dest;
}

function installCommand() {
  const dest = installHooks();
  if (!dest) {
    log.info('[hooks] Not a git repository, so there is nothing to install.');
    return;
  }
  log.info(`[hooks] Installed the pre-push hook: ${dest}`);
}

module.exports = { PRE_PUSH, installCommand, installHooks };
