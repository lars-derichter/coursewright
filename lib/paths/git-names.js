const { spawnSync } = require('child_process');

/**
 * The form in which git commits the name of a file with an accented letter.
 *
 * The Finder gives such a name the letter with a loose accent behind it. On a
 * Mac git commits it with the letter as one character all the same, when the
 * repository says `core.precomposeunicode`, which `git init` and `git clone`
 * set there. So the machine that builds the website, which has the names as
 * git keeps them, can have another name than the folder here lists, and an
 * address is right when it is the name over there. On Linux and on Windows git
 * commits a name as the folder lists it.
 */

const answers = new Map();

/**
 * Whether git commits the names under `dir` with each accented letter as one
 * character, whatever form the folder lists them in.
 *
 * @param {string} dir - A folder of the project.
 * @param {string} [platform] - Injection point for tests.
 * @returns {boolean}
 */
function commitsComposed(dir, platform = process.platform) {
  if (platform !== 'darwin') return false;
  if (!answers.has(dir)) answers.set(dir, askGit(dir));
  return answers.get(dir);
}

function askGit(dir) {
  const git = (...args) =>
    spawnSync('git', ['--no-optional-locks', ...args], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  const setting = git(
    'config',
    '--type=bool',
    '--get',
    'core.precomposeunicode',
  );
  if (setting.status === 0) return setting.stdout.trim() === 'true';
  // Not set. In a repository that is git's own default, which composes
  // nothing. A folder that is no repository yet gets the setting on the day it
  // becomes one, and so does every clone of it.
  return setting.error != null || git('rev-parse', '--git-dir').status !== 0;
}

module.exports = { commitsComposed };
