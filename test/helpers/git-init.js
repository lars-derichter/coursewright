const { spawnSync } = require('child_process');

/**
 * Make a repository for a test, with git's background maintenance off in the
 * repository's own config. A commit starts that maintenance in a process of
 * its own, which goes on after the command has answered: it leaves a lock file
 * in `.git/` while a test compares the folder, and one more file while the
 * test's clean-up empties it.
 *
 * @param {string} dir - The folder, which exists.
 */
function gitInit(dir) {
  for (const args of [
    ['init', '--quiet'],
    ['config', '--local', 'gc.auto', '0'],
    ['config', '--local', 'maintenance.auto', 'false'],
  ]) {
    const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    if (result.status !== 0) {
      throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    }
  }
}

module.exports = { gitInit };
