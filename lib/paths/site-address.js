const fs = require('fs');
const path = require('path');

const {
  assetStatus,
  isInside,
  isInsideLexically,
  outsideMessage,
} = require('./contain');
const { addressOf, backslashNote, diskPathOf, pathOf } = require('./address');
const { diskNames, spellingMessage } = require('./disk-names');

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

/** Docusaurus's alias for the site folder, which here is the project. */
const SITE_ALIAS = '@site/';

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

function isFolder(file) {
  return fs.statSync(file, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

/** Whether Docusaurus makes a page of a markdown file under `course/`. */
function isPage(courseDir, file) {
  if (!isInside(courseDir, file) || !isFile(file)) return false;
  const parts = path.relative(courseDir, file).split(path.sep);
  return !parts.some((part) => part.startsWith('_') || part.startsWith('.'));
}

/**
 * What is wrong with a link or an image that is a site address, or null when
 * the build finds its file, the way `getLocalFileAbsolutePath` in Docusaurus's
 * link and image transforms and `resolveMarkdownLinkPathname` look for it.
 *
 * Those two read a link written inline alone, `[text](/plan.pdf)`. What becomes
 * of the other forms was read off builds with Docusaurus 3.10:
 *
 * - `reference` (`[r]: /plan.pdf`): a page is found, a file is not. A link to
 *   one stops the build as a broken link.
 * - `html` (`<a href>` in a page read as markdown): neither is found.
 * - `new-tab` (the same with a `target`): written with the base address in
 *   front and not looked up, so a file in a static folder opens.
 * - `jsx` (`<a href>` in a page read as MDX) and an image in an HTML tag: the
 *   browser gets the address as it stands (`needsRootSite`). An image behind a
 *   reference is the image written inline to the build
 *   (`src/plugins/remark-reference-images.js`), and is asked about as that.
 *
 * An address without an extension is a route of the website, which only the
 * build knows. It is refused with the way to write the link that works on
 * Canvas and in an export as well.
 *
 * @param {string} address - As the author wrote it (`isSiteAddress`).
 * @param {{ image?: boolean, ofImages?: boolean, courseDir: string,
 *   projectDir: string, form?: 'inline'|'reference'|'html'|'new-tab'|'jsx',
 *   siteOnly?: boolean, names?: ReturnType<typeof diskNames> }} where
 *   `siteOnly` for a page that is on the website alone, which has nothing to do
 *   with Canvas and an export. `ofImages` for an address that images alone have
 *   on the page, and no link: the message calls it an image then.
 * @returns {string|null} The rest of a sentence that starts with the file.
 */
function siteAddressProblem(
  address,
  {
    image = false,
    ofImages = false,
    form = 'inline',
    courseDir,
    projectDir,
    siteOnly = false,
    names = diskNames(),
  },
) {
  const target = diskPathOf(address);
  if (target === '/') return null;
  const staticDirs = staticDirectoriesFor(projectDir);
  const where = { sourceDir: courseDir, courseDir, projectDir, staticDirs };
  // As a build on this system opens it.
  if (leavesTheSite(pathOf(address), where)) return outsideMessage(address);

  const inline = form === 'inline';
  const broken = ofImages ? 'broken image' : 'broken link to';
  const elsewhere = ofImages
    ? 'image would still not show'
    : 'address would still lead nowhere';
  /** What the address names below `prefix`, as it has it on every system. */
  const named = (prefix) => pathOf(address).slice(prefix.length);
  const note = backslashNote(pathOf(address));
  /** The advice to write `other`, whole where the form itself has to go. */
  const write = (other) => {
    if (inline) return `write ${other}`;
    return `write ${image ? '![alt]' : '[text]'}(${other})`;
  };
  const notFollowed = () =>
    `${broken} "${address}": in ` +
    `${form === 'reference' ? 'a reference' : 'an HTML tag'} the website does ` +
    `not follow such an address; ${write(address)}`;

  /** A path as a folder lists it: the slash that ends the name of one is off. */
  const withoutSlash = (relative) =>
    path.posix.normalize(relative).replace(/(?<=[^/])\/+$/, '');
  /** The message about an address that names a folder, which is no file. */
  const folderMessage = (folder) =>
    `${broken} "${address}": ${folder} is a folder and no file; write the ` +
    'address of a file in it';
  /** The message about a file that is there in another spelling, or null. */
  const misspelt = (dirs, prefix, relative) => {
    const wanted = withoutSlash(relative);
    const found = dirs.map((dir) => names(dir, wanted)).filter(Boolean);
    if (found.length === 0) return null;
    // The file as it is written, when a folder has it so: git may still commit
    // that name in another form.
    const onDisk = found.includes(wanted) ? wanted : found[0];
    // A page is looked up by its name, and any other file on disk.
    const opens = (dir) => {
      const file = path.join(dir, relative);
      return isFile(file) && (image || !isPage(courseDir, file));
    };
    return spellingMessage(`${prefix}${wanted}`, `${prefix}${onDisk}`, {
      root: courseDir,
      opens: dirs.some(opens),
      address,
      typed: addressOf(`${prefix}${onDisk}`),
    });
  };

  if (target.startsWith(SITE_ALIAS)) {
    const relative = target.slice(SITE_ALIAS.length);
    const spelled = misspelt([projectDir], SITE_ALIAS, relative);
    if (spelled) return spelled;
    const file = path.join(projectDir, relative);
    if (isFile(file)) {
      const followed =
        inline || (form === 'reference' && !image && isPage(courseDir, file));
      return followed ? null : notFollowed();
    }
    if (isFolder(file)) {
      return folderMessage(`${withoutSlash(relative)} in the project`);
    }
    return `${broken} "${address}": there is no ${named(SITE_ALIAS)} in the project${note}`;
  }

  const relative = target.slice(1);
  if (!image && /\.mdx?$/i.test(target)) {
    const dirs = [courseDir, projectDir];
    const spelled = misspelt(dirs, '/', relative);
    if (spelled) return spelled;
    const found = dirs.some((dir) =>
      isPage(courseDir, path.join(dir, relative)),
    );
    if (found) return inline || form === 'reference' ? null : notFollowed();
    return `${broken} "${address}": course/ has no page ${named('/')}${note}`;
  }
  const spelled = misspelt(staticDirs, '/', relative);
  if (spelled) return spelled;
  if (staticDirs.some((dir) => isFolder(path.join(dir, relative)))) {
    return folderMessage(`static/${withoutSlash(relative)}`);
  }
  // Said at once, or an author puts the file there and has the next problem.
  const missing =
    `${broken} "${address}": static/ has no ${named('/')}${note}` +
    (siteOnly
      ? ''
      : `, and with the file there the ${elsewhere} on Canvas and in an export`);
  const served = staticDirs.some((dir) => isFile(path.join(dir, relative)));
  if (served && (image || form === 'new-tab' || form === 'jsx')) return null;
  if (!image && /\.html$/i.test(target)) {
    return served
      ? `${broken} "${address}": the website takes an address that ends ` +
          `in .html for one of its pages; ${write(`${SITE_ALIAS}static/${relative}`)}`
      : missing;
  }
  if (!image && path.posix.extname(target) === '') {
    return served
      ? `${broken} "${address}": the website takes an address without ` +
          `an extension for one of its pages; ${write(`${SITE_ALIAS}static/${relative}`)}`
      : `${missing}. For a page of the ` +
          "course, link to the page's file, as in " +
          '[text](02-page.md) or [text](../02-module/01-page.md)';
  }
  if (served) return inline ? null : notFollowed();
  return missing;
}

/**
 * Whether the browser gets a site address as it stands, without the folder the
 * website is in when it is not at the root of its address. It works on
 * `https://example.org/` and is dead on `https://example.org/course/`.
 */
function needsRootSite(address, { image = false, form = 'inline' }) {
  if (!address.startsWith('/') || form === 'inline') return false;
  return image || form === 'jsx';
}

module.exports = {
  isSiteAddress,
  leavesTheSite,
  needsRootSite,
  siteAddressProblem,
  staticDirectoriesFor,
};
