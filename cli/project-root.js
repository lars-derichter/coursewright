const fs = require('fs');
const path = require('path');

/**
 * The project this CLI serves: the folder above `cli/`.
 *
 * Every CLI path (course/, .canvas-sync.json, .env, exports/) is resolved from
 * here. It used to be found by walking up from `process.cwd()` to the first
 * package.json, which picked the wrong project whenever there was a nearer
 * one: a lesson's starter code with its own package.json under
 * `course/<module>/_files/`, or an unrelated checkout the terminal happened to
 * be in. The CLI never runs outside the project it belongs to (`npx course`
 * resolves the project's own `node_modules/.bin/course`, and Node follows that
 * link to this file), so its own location is the answer, from any working
 * directory.
 *
 * `CW_PROJECT_ROOT` overrides it, for the test suite alone: a test that drives
 * the CLI in a child process against a throwaway project has no other way to
 * point it there, and without it the run would read and write this checkout.
 * Nothing in the tool sets it.
 */
const PROJECT_ROOT = process.env.CW_PROJECT_ROOT
  ? realOrResolved(process.env.CW_PROJECT_ROOT)
  : path.resolve(__dirname, '..');

/**
 * The real path, as `__dirname` and `process.cwd()` both give one: a fixture
 * under macOS's `/var/folders`, which is `/private/var/folders` on disk, has
 * to compare equal to the paths the relinker and the containment checks
 * resolve.
 *
 * The JavaScript `realpathSync`, not `.native`: both follow the symlink, but
 * on Windows the native call also expands an 8.3 short name, and the runner's
 * temp folder is one (`C:\Users\RUNNER~1`). The paths a test passes the CLI,
 * and the child's own `process.cwd()`, keep the short spelling, so a root in
 * the long one put every one of them outside `course/`.
 */
function realOrResolved(dir) {
  try {
    return fs.realpathSync(path.resolve(dir));
  } catch {
    return path.resolve(dir);
  }
}

module.exports = { PROJECT_ROOT };
