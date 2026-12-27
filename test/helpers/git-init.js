const { spawnSync } = require('child_process');
const path = require('path');

/**
 * Git without the settings of whoever runs the tests, for every git that a file
 * requiring this helper starts, the ones the CLI runs included. A commit signed
 * because the author signs theirs costs a gpg each time, which fails under
 * load, and a hooks folder or an ignore file of theirs changes what a test sees.
 */
process.env.GIT_CONFIG_GLOBAL = path.join(
  __dirname,
  '..',
  'fixtures',
  'empty.gitconfig',
);
process.env.GIT_CONFIG_NOSYSTEM = '1';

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
