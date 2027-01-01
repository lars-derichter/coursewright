const fs = require('fs');
const path = require('path');

const { RefusalError } = require('../lib/errors');

/**
 * Two folders this CLI needs, and the difference between them.
 *
 * `PACKAGE_ROOT` is where Coursewright's own files are: `cli/`, `lib/`, the
 * shipped themes, export styles, templates, docs and skills. It is the folder
 * above `cli/`, always, and anything the package owns is found from it (or
 * through `__dirname`, as `lib/convert/alert-icons.js` does).
 *
 * `PROJECT_ROOT` is the course project this run serves: `course/`,
 * `course.config.yml`, `.canvas-sync.json`, `.env`, `exports/`. Installed as a
 * dependency, the package sits in the project's `node_modules/`; in this
 * repository the project is `starter/`. Either way the two are different
 * folders, and every path has to say which of the two it means.
 *
 * `PROJECT_ROOT` is, in order:
 *
 * 1. `CW_PROJECT_ROOT`, for the test suite alone: a test that drives the CLI in
 *    a child process against a throwaway project has no other way to point it
 *    there, and without it the run would read and write this checkout. Taken as
 *    given, marker or not. Nothing in the tool sets it.
 * 2. The nearest ancestor of `process.cwd()` that holds `course.config.yml`,
 *    the project marker (`docs/architecture.md#distribution`). The marker is
 *    the point: the walk up from `process.cwd()` used to stop at the first
 *    `package.json`, which picked the wrong project whenever there was a nearer
 *    one, such as a lesson's starter code with its own package.json under
 *    `course/<module>/_files/`. Starter code carries no `course.config.yml`.
 * 3. None. Merely loading this module must not throw, because `--help`,
 *    `--version` and `paths` work outside any project, and about twenty modules
 *    build paths from `PROJECT_ROOT` when they load. So `PROJECT_ROOT` is then
 *    the working directory, as a placeholder, `PROJECT_FOUND` is false, and a
 *    `preAction` hook in `cli/index.js` calls `assertProjectFound` before any
 *    command that needs a project runs.
 *
 * There used to be a step between the two: `PACKAGE_ROOT` itself when it held
 * `course.config.yml` or `course/`, for the 1.x layout, where the repository
 * was the tooling and the course at once and a command run from outside it
 * still served it. No package folder holds a course any more (the course moved
 * to `starter/`, in the published package as well, which
 * `npx coursewright new` makes a course from), so it could only ever have
 * answered with the wrong folder. A 1.x course runs its own copy of
 * this file, which still has it.
 */
const PACKAGE_ROOT = path.resolve(__dirname, '..');

const PROJECT_MARKER = 'course.config.yml';

/**
 * Where the project was found: 'env', 'cwd', or null for none.
 * Exported for the tests; code that only needs the folder reads
 * `PROJECT_ROOT`.
 */
const PROJECT_ROOT_SOURCE = resolveSource();

const PROJECT_FOUND = PROJECT_ROOT_SOURCE !== null;

const PROJECT_ROOT = resolveRoot(PROJECT_ROOT_SOURCE);

function resolveSource() {
  if (process.env.CW_PROJECT_ROOT) return 'env';
  if (findMarkerAbove(process.cwd())) return 'cwd';
  return null;
}

function resolveRoot(source) {
  if (source === 'env') return realOrResolved(process.env.CW_PROJECT_ROOT);
  if (source === 'cwd') return realOrResolved(findMarkerAbove(process.cwd()));
  return realOrResolved(process.cwd());
}

/**
 * The nearest folder from `start` upwards that holds the project marker, or
 * null.
 *
 * The marker is a file. A folder of that name marks nothing: taking it for
 * one made a project whose configuration no command could read, and every
 * one of them then died on EISDIR instead of saying there is no project. The
 * VS Code extension reads the marker the same way (`isCourseProject` in
 * `vscode/helpers.js`).
 *
 * @param {string} start
 * @returns {string|null}
 */
function findMarkerAbove(start) {
  let dir = path.resolve(start);
  for (;;) {
    if (isFile(path.join(dir, PROJECT_MARKER))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Whether `file` is a regular file, or a link to one. */
function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Refuse a command that needs a project when this run found none.
 *
 * @throws {RefusalError}
 */
function assertProjectFound() {
  if (PROJECT_FOUND) return;
  throw new RefusalError(
    `No Coursewright project here: no ${PROJECT_MARKER} in ` +
      `${realOrResolved(process.cwd())} or any folder above it. ` +
      'Run the command from inside your course project, the folder that ' +
      `holds ${PROJECT_MARKER} and course/.`,
  );
}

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

/**
 * The starter in the package: in this repository the course project the demo
 * site is built from, and in an installed package the files of it that `npm
 * pack` ships, the source of what `npx coursewright upgrade` keeps current in a
 * project.
 */
const STARTER_DIR = path.join(PACKAGE_ROOT, 'starter');

/**
 * Whether `dir` is the package itself or its own starter: the one project the
 * files `upgrade` and `skills install` copy come from, rather than go to. Only
 * this repository has one, as `starter/`, and only `CW_PROJECT_ROOT` can make
 * the package root a project; copying into either would write the engine's
 * files over themselves, or a second copy of them beside the first.
 *
 * @param {string} dir
 * @returns {boolean}
 */
function isPackageOwnProject(dir) {
  const real = realOrResolved(dir);
  return (
    real === realOrResolved(PACKAGE_ROOT) ||
    real === realOrResolved(STARTER_DIR)
  );
}

/**
 * A page of the docs the package ships, as a message names it: the path from
 * the project to the copy the package carries, so a reader can open it from
 * where they stand. In a course that installs Coursewright that is
 * `node_modules/coursewright/docs/backups.md`, and the page is the one for the
 * version installed; in this repository it is `../docs/backups.md`. On
 * Windows, a package on another drive than the project is named by its
 * absolute path. `page` may carry an anchor, which is kept.
 *
 * @param {string} page - A file under `docs/`, as `troubleshooting.md#x`.
 * @param {string} [projectRoot]
 * @returns {string}
 */
function docPath(page, projectRoot = PROJECT_ROOT) {
  const [file, anchor] = page.split('#');
  const target = path.join(PACKAGE_ROOT, 'docs', file);
  const relative = path.relative(projectRoot, target);
  const shown = path.isAbsolute(relative)
    ? target
    : relative.split(path.sep).join('/');
  return anchor ? `${shown}#${anchor}` : shown;
}

module.exports = {
  PACKAGE_ROOT,
  docPath,
  STARTER_DIR,
  isPackageOwnProject,
  PROJECT_FOUND,
  PROJECT_MARKER,
  PROJECT_ROOT,
  PROJECT_ROOT_SOURCE,
  assertProjectFound,
  findMarkerAbove,
};
