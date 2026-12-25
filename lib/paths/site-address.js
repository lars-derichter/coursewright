const fs = require('fs');
const path = require('path');

const {
  assetStatus,
  isInside,
  isInsideLexically,
  outsideMessage,
} = require('./contain');

/**
 * Where an address on a page leads when it does not start from the page: one
 * from the root of the site (`/img/logo.png`), which Docusaurus looks up in the
 * static folders, and one through its `@site/` alias, which is the project
 * folder. The plugin that keeps a build inside `course/`
 * (`src/plugins/remark-course-boundary.js`) and `validate`, which runs before
 * the build, read them here, so the two agree.
 */

/** The package's own folder, which holds the `static/` it ships. */
const PACKAGE_DIR = path.join(__dirname, '..', '..');

/**
 * The static folders the site serves: the package's own (the favicon), then
 * the project's `static/` when it has one, so a course can add files of its
 * own. Add, not replace: for a name both folders hold, the dev server answers
 * from the first listed, and the build keeps whichever copy its copy plugin
 * finishes reading first, whatever the order here. A thin project's
 * `static/img/favicon.ico` therefore does not reliably replace the shipped
 * one; `favicon:` in course.config.yml is how a project uses an icon of its
 * own (`faviconFor` in `lib/site/create-config.js`). Docusaurus resolves each
 * entry against the site dir and skips one that is missing or empty, so
 * absolute paths are fine. In the 1.x layout the two are the same folder,
 * listed once.
 *
 * @param {string} projectDir
 * @returns {string[]}
 */
function staticDirectoriesFor(projectDir) {
  const packageStatic = path.join(PACKAGE_DIR, 'static');
  const projectStatic = path.join(projectDir, 'static');
  const dirs = [packageStatic];
  if (
    path.resolve(projectStatic) !== path.resolve(packageStatic) &&
    fs.existsSync(projectStatic)
  ) {
    dirs.push(projectStatic);
  }
  return dirs;
}

/** A URL with a scheme, a protocol-relative one or a bare anchor: none of
 *  them names a file on disk. */
const NOT_LOCAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

/** Docusaurus's alias for the site folder, which here is the project. */
const SITE_ALIAS = '@site/';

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

/** Whether an address starts from the site or the project, not from the page. */
function isSiteAddress(address) {
  return (
    address.startsWith(SITE_ALIAS) ||
    (address.startsWith('/') && !address.startsWith('//'))
  );
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Whether Docusaurus makes a page of a markdown file under `course/`. */
function isPage(courseDir, file) {
  if (!isInside(courseDir, file) || !isFile(file)) return false;
  const parts = path.relative(courseDir, file).split(path.sep);
  return !parts.some((part) => part.startsWith('_') || part.startsWith('.'));
}

/**
 * What is wrong with a link or an image in markdown that is a site address, or
 * null when the build finds its file, the way `getLocalFileAbsolutePath` in
 * Docusaurus's link and image transforms and `resolveMarkdownLinkPathname` look
 * for it.
 *
 * An address without an extension is a route of the website, which only the
 * build knows. It is refused with the way to write the link that works on
 * Canvas and in an export as well.
 *
 * @param {string} address - As the author wrote it (`isSiteAddress`).
 * @param {{ image?: boolean, courseDir: string, projectDir: string }} where
 * @returns {string|null} The rest of a sentence that starts with the file.
 */
function siteAddressProblem(address, { image = false, courseDir, projectDir }) {
  const target = pathOf(address);
  if (target === '/') return null;
  const staticDirs = staticDirectoriesFor(projectDir);
  const where = { sourceDir: courseDir, courseDir, projectDir, staticDirs };
  if (leavesTheSite(target, where)) return outsideMessage(address);

  if (target.startsWith(SITE_ALIAS)) {
    const relative = target.slice(SITE_ALIAS.length);
    if (isFile(path.join(projectDir, relative))) return null;
    return `broken link to "${address}": there is no ${relative} in the project`;
  }

  const relative = target.slice(1);
  if (!image && /\.mdx?$/i.test(target)) {
    const found = [courseDir, projectDir].some((dir) =>
      isPage(courseDir, path.join(dir, relative)),
    );
    if (found) return null;
    return `broken link to "${address}": course/ has no page ${relative}`;
  }
  const served = staticDirs.some((dir) => isFile(path.join(dir, relative)));
  if (!image && /\.html$/i.test(target)) {
    return served
      ? `broken link to "${address}": the website takes an address that ends ` +
          `in .html for one of its pages; write ${SITE_ALIAS}static/${relative}`
      : `broken link to "${address}": static/ has no ${relative}`;
  }
  if (!image && path.posix.extname(target) === '') {
    return served
      ? `broken link to "${address}": the website takes an address without ` +
          `an extension for one of its pages; write ${SITE_ALIAS}static/${relative}`
      : `broken link to "${address}": static/ has no ${relative}. For a page ` +
          "of the course, link to the page's file, as in " +
          '[text](02-page.md) or [text](../02-module/01-page.md)';
  }
  return served
    ? null
    : `broken link to "${address}": static/ has no ${relative}`;
}

module.exports = {
  NOT_LOCAL,
  isSiteAddress,
  leavesTheSite,
  pathOf,
  siteAddressProblem,
  staticDirectoriesFor,
};
