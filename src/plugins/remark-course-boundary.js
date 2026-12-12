const path = require('path');

const {
  assetStatus,
  isInside,
  isInsideLexically,
  outsideMessage,
} = require('../../lib/paths/contain');

/** A URL with a scheme, a protocol-relative one or a bare anchor: none of
 *  them names a file on disk. */
const NOT_LOCAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

/** Docusaurus's alias for the site folder, which here is the project. */
const SITE_ALIAS = '@site/';

/** The node types that carry a URL Docusaurus may bundle a file from. */
const LINK_TYPES = new Set(['link', 'image', 'definition']);

/**
 * The path part of a local URL as the filesystem reads it: query and anchor
 * off, `%20` a space. A `%` escape that does not decode is kept as written.
 */
function pathOf(url) {
  const pathname = url.split(/[?#]/)[0];
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

/** Whether `target` is `root` or lies below it, on the paths as written. */
function within(root, target) {
  return (
    path.resolve(root) === path.resolve(target) ||
    isInsideLexically(root, target)
  );
}

/**
 * Whether the file Docusaurus would bundle for `target` lies outside what the
 * site may publish. The three cases are the three ways Docusaurus finds a file
 * (`getLocalFileAbsolutePath` in its link and image transforms), asked of the
 * decoded path as it asks them, so `%40site/` and `/%2e%2e/` are read the way
 * it reads them:
 *
 * - `@site/…` is joined to the project folder, so `@site/evaluations/key.pdf`
 *   names that file from any page. Only `course/` and a static folder, which
 *   is published whole anyway, are places it may point into.
 * - `/…` is joined to each static folder, and `path.join` resolves a `..` in
 *   it, so `/../evaluations/key.pdf` climbs out of `static/`. A path that
 *   stays below the static folder is the site's own and passes.
 * - anything else is relative to the page.
 *
 * @param {string} target - The decoded path of the reference.
 * @param {{ sourceDir: string, courseDir: string, projectDir: string,
 *   staticDirs: string[] }} where
 * @returns {boolean}
 */
function leavesTheSite(
  target,
  { sourceDir, courseDir, projectDir, staticDirs },
) {
  // `course/` itself (`../` from a module page) is a folder, which nothing
  // bundles, and the one path assetStatus calls outside it.
  const inCourse = (resolved) =>
    resolved === path.resolve(courseDir) ||
    assetStatus(courseDir, resolved) !== 'outside';

  if (target.startsWith(SITE_ALIAS)) {
    const resolved = path.resolve(projectDir, target.slice(SITE_ALIAS.length));
    return !(
      inCourse(resolved) ||
      staticDirs.some(
        (dir) => path.resolve(dir) === resolved || isInside(dir, resolved),
      )
    );
  }
  if (path.isAbsolute(target)) {
    const root = path.resolve(projectDir, 'static');
    return !within(root, path.join(root, target));
  }
  return !inCourse(path.resolve(sourceDir, target));
}

/**
 * Remark plugin that fails the build on a link, image or reference definition
 * whose target resolves outside `course/`.
 *
 * Docusaurus bundles the file behind any link or image it can find on disk,
 * wherever it is, so `[notes](../../evaluations/solutions.txt)` in a page put
 * the exam solutions into the public site with exit 0. The question asked is
 * the one validate, push and the exports already ask, `assetStatus` in
 * lib/paths/contain.js, so a `../` path and a symlinked folder are caught
 * alike, and the message is the one validate prints. Every offending reference
 * in the page is listed, with file and line, before the build stops.
 *
 * @param {{ courseDir?: string, projectDir?: string, staticDirs?: string[] }}
 *   [options] - `courseDir` is the tree a reference may point into;
 *   lib/site/create-config.js passes `course/`. Without it (unit tests of
 *   other plugins) nothing is checked. `projectDir` is what the file in the
 *   message is named relative to and what `@site/` stands for. `staticDirs`
 *   are the folders the site serves whole, the one other place an `@site/`
 *   path may name: the project's `static/` unless given, which is the only
 *   one of the two lib/site/create-config.js serves that the alias reaches.
 */
function remarkCourseBoundary(options = {}) {
  const { courseDir } = options;
  const projectDir =
    options.projectDir || (courseDir && path.dirname(courseDir));
  const staticDirs =
    options.staticDirs || (courseDir ? [path.join(projectDir, 'static')] : []);
  return (tree, vfile) => {
    if (!courseDir || !vfile.path) return;
    const where = {
      sourceDir: path.dirname(vfile.path),
      courseDir,
      projectDir,
      staticDirs,
    };
    const file = path
      .relative(projectDir, vfile.path)
      .split(path.sep)
      .join('/');
    const problems = [];

    const walk = (node) => {
      if (LINK_TYPES.has(node.type) && typeof node.url === 'string') {
        const url = node.url.trim();
        const target = url && !NOT_LOCAL.test(url) ? pathOf(url) : '';
        if (target && leavesTheSite(target, where)) {
          const line = node.position ? `:${node.position.start.line}` : '';
          problems.push(`${file}${line}: ${outsideMessage(url)}`);
        }
      }
      for (const child of node.children || []) walk(child);
    };
    walk(tree);

    if (problems.length > 0) {
      throw new Error(
        `A page links to a file outside course/, which the build would ` +
          `publish:\n${problems.map((p) => `  ${p}`).join('\n')}`,
      );
    }
  };
}

module.exports = remarkCourseBoundary;
