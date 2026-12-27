const fs = require('fs');
const path = require('path');
const log = require('../../cli/logger');
const { FrontmatterError, parseFrontmatter } = require('./frontmatter');
const { isInsideLexically, realPathOf } = require('../paths/contain');
const { toPosixPath } = require('../paths/posix');
const { CATEGORY_FILE, readCategory } = require('../project/category-file');
const { visible } = require('../visible-text');

/**
 * Walk the course/ directory and produce a structured array of modules with
 * their items, suitable for syncing to Canvas.
 *
 * Conventions:
 *  - Folders directly under coursePath are modules.
 *  - Subfolders within a module become Canvas "SubHeader" items. A folder
 *    inside such a subfolder is one level too deep: it is skipped along with
 *    everything in it, and warned about by name.
 *  - Markdown files are module items; their canvas_type comes from frontmatter
 *    (defaults to 'page').
 *  - Non-markdown files are treated as canvas_type 'file'.
 *  - An `.mdx` file is a page of the website and nothing else, so it is no
 *    item here. See findSitePages.
 *  - Numeric prefixes (00-99) on folders and files control ordering and are
 *    stripped to derive display titles.
 *  - Files and folders prefixed with `_` are internal (e.g. `_files/`,
 *    `_category_.json`) and are skipped, so none is ever synced to Canvas.
 *    Names prefixed with `.` (`.DS_Store`) are skipped the same way. See
 *    isInternal.
 *  - A symbolic link is skipped, whatever it leads to.
 *  - Every item's `relativePath` is its path under course/ with forward
 *    slashes, on every platform. See buildFileItem.
 *
 * A file whose frontmatter cannot be read is an item all the same, with the
 * error as `unreadable`: its type, its title and its publish state are not
 * known, and what the entry says of them is a guess. It is warned about here,
 * unless the caller takes that over with `onUnreadable`.
 *
 * @param {string} coursePath - Absolute path to the course/ directory.
 * @param {object} [options]
 * @param {(problem: {file: string, error: Error}) => void} [options.onUnreadable]
 * @returns {Array<object>} Array of module descriptor objects.
 */
function scanCourse(coursePath, { onUnreadable = warnUnreadable } = {}) {
  const resolved = path.resolve(coursePath);
  const entries = fs.readdirSync(resolved, { withFileTypes: true });

  const modules = [];

  for (const entry of entries) {
    if (whyNoItem(entry.name, entry, 0)) continue;

    const folderName = entry.name;
    const modulePath = path.join(resolved, folderName);

    const module = {
      folderName,
      moduleName: readCategoryLabel(modulePath) || displayTitle(folderName),
      position: extractPosition(folderName),
      items: scanModuleItems(modulePath, folderName, onUnreadable),
    };

    modules.push(module);
  }

  // Sort modules by position
  modules.sort((a, b) => a.position - b.position);

  return modules;
}

/**
 * Why an entry of the tree is no part of the course to a sync, an export and
 * the commands on items and modules, or null when it is. The one place that
 * decides it: `scanCourse` asks it, and so does every command that lists a
 * folder of `course/` itself. The extension has a copy (`isCourseEntry` in
 * vscode/helpers.js), held to this one by test/vscode/tree.live.test.js.
 *
 * @param {string} name
 * @param {fs.Dirent|fs.Stats} entry - Of the entry itself: `lstat`, not `stat`.
 * @param {number} depth - 0 for what lies directly in `course/`, 1 in a module,
 *   2 in a subsection.
 * @returns {null|'internal'|'link'|'too-deep'|'site-page'|'other'} `other` is
 *   a file beside the modules, or neither a file nor a folder.
 */
function whyNoItem(name, entry, depth) {
  if (isInternal(name)) return 'internal';
  if (entry.isSymbolicLink()) return 'link';
  if (entry.isDirectory()) return depth > 1 ? 'too-deep' : null;
  if (depth === 0 || !entry.isFile()) return 'other';
  return isSitePage(name) ? 'site-page' : null;
}

function warnUnreadable({ file, error }) {
  log.warn(`[warn] ${error.describe(`course/${file}`)}`);
}

/**
 * Every markdown file the website reads whose frontmatter cannot be read, the
 * ones outside a module included: `course/index.md`, a page in a folder too
 * deep for Canvas.
 *
 * @param {string} coursePath
 * @returns {Array<{file: string, error: Error}>} `file` relative to `course/`,
 *   with forward slashes.
 */
function findUnreadable(coursePath) {
  const found = [];
  for (const file of markdownPages(coursePath)) {
    try {
      parseFrontmatter(fs.readFileSync(path.join(coursePath, file), 'utf8'));
    } catch (error) {
      if (!(error instanceof FrontmatterError)) throw error;
      found.push({ file, error });
    }
  }
  return found;
}

/**
 * Whether a file name or a path is that of an `.mdx` file: React components in
 * markdown, which only the website can read. It is a page there and exists
 * nowhere else. Canvas gets neither the page nor the file, and an export has
 * no line for it.
 */
function isSitePage(name) {
  return name.endsWith('.mdx');
}

/**
 * Every `.mdx` page the website has.
 *
 * @param {string} coursePath
 * @returns {string[]} Paths relative to `course/`, with forward slashes.
 */
function findSitePages(coursePath) {
  return markdownPages(coursePath).filter(
    (file) => isSitePage(file) && isOnSite(file),
  );
}

/**
 * Every page that is on the website and nowhere else: the `.mdx` pages, and
 * each `.md` page beside the modules, the home page (`course/index.md`) first
 * of all. A sync, an export and the commands on items pass them by.
 *
 * @param {string} coursePath
 * @returns {string[]} Paths relative to `course/`, with forward slashes.
 */
function findSiteOnlyPages(coursePath) {
  return markdownPages(coursePath).filter(
    (file) => isOnSite(file) && (isSitePage(file) || !file.includes('/')),
  );
}

/**
 * Every markdown file under `course/` that is no item, with whether the website
 * has a page for it: what `findSiteOnlyPages` names, and what neither a sync nor
 * the website reads, a file in a folder nested too deep and one with an internal
 * name on the way to it (`_draft-notes.md`). What such a file shows is in use
 * all the same, to whoever is about to delete it.
 *
 * Not in a `_files/`, where a markdown file is a download, nor in a
 * `node_modules/`, which npm writes, nor under a name that starts with a dot.
 *
 * @param {string} coursePath
 * @returns {Array<{file: string, onSite: boolean}>} `file` relative to
 *   `course/`, with forward slashes, sorted.
 */
function pagesBesideItems(coursePath) {
  const found = [];
  const walk = (folder, internal) => {
    for (const entry of fs.readdirSync(path.join(coursePath, folder), {
      withFileTypes: true,
    })) {
      const { name } = entry;
      if (name.startsWith('.') || /^(?:_files|node_modules)$/.test(name)) {
        continue;
      }
      const file = path.posix.join(folder, name);
      const isHidden = internal || isInternal(name);
      if (entry.isDirectory()) walk(file, isHidden);
      if (!entry.isFile() || !/\.mdx?$/.test(name)) continue;
      const onSite = !isHidden && isOnSite(file);
      if (onSite && !isSitePage(name) && file.includes('/')) continue;
      found.push({ file, onSite });
    }
  };
  walk('', false);
  return found.sort((a, b) => (a.file < b.file ? -1 : 1));
}

/**
 * Whether the website has a page for a markdown file: it leaves one out that is
 * nested deeper than a module goes (`docsExclude` in lib/site/create-config.js).
 *
 * @param {string} file - Under `course/`, with forward slashes.
 */
function isOnSite(file) {
  return file.split('/').length <= 3;
}

/**
 * Every `.md` and `.mdx` file that has no internal name on the way to it, at any
 * depth, sorted and `course/`-relative.
 */
function markdownPages(coursePath) {
  const found = [];
  const walk = (folder) => {
    const entries = fs.readdirSync(path.join(coursePath, folder), {
      withFileTypes: true,
    });
    for (const entry of entries) {
      if (isInternal(entry.name)) continue;
      const file = path.posix.join(folder, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && /\.mdx?$/.test(entry.name)) found.push(file);
    }
  };
  walk('');
  return found.sort();
}

/**
 * The pages under `course/` that the website has through a symbolic link, a
 * link to a file or to a folder. Nothing here reads a page through a link, and
 * the website does. It reads the file the link leads to, though, and knows a
 * page by its file: where that file is no page of the website itself (outside
 * `course/`, under an internal name, nested too deep, no markdown) it gives
 * the link an address and then stops, without a word about the link.
 *
 * @param {string} coursePath
 * @returns {Array<{link: string, file: string, real: string|null,
 *   built: boolean}>} The link and the page behind it, relative to `course/`;
 *   the two are one for a link to a file. `real` is the file the page is read
 *   from, relative to `course/`, or null for one outside it, and `built` says
 *   whether the website has a page for that file as well, so that it builds
 *   this one.
 */
function pagesBehindLinks(coursePath) {
  const root = realPathOf(coursePath);
  const isPage = (file) =>
    /\.mdx?$/.test(file) && isOnSite(file) && !file.split('/').some(isInternal);
  const found = [];
  const walk = (folder) => {
    for (const entry of fs.readdirSync(path.join(coursePath, folder), {
      withFileTypes: true,
    })) {
      if (isInternal(entry.name)) continue;
      const link = path.posix.join(folder, entry.name);
      if (entry.isDirectory()) walk(link);
      if (!entry.isSymbolicLink()) continue;
      const target = path.join(coursePath, link);
      const stat = fs.statSync(target, { throwIfNoEntry: false });
      if (!stat) continue;
      const to = realPathOf(target);
      const behind = isInsideLexically(root, to)
        ? toPosixPath(path.relative(root, to))
        : null;
      const pages = stat.isDirectory()
        ? markdownPages(target).map((page) => [
            path.posix.join(link, page),
            page,
          ])
        : [[link, '']].filter(() => stat.isFile() && /\.mdx?$/.test(link));
      for (const [file, below] of pages.filter(([file]) => isOnSite(file))) {
        const real = behind === null ? null : path.posix.join(behind, below);
        found.push({ link, file, real, built: real !== null && isPage(real) });
      }
    }
  };
  walk('');
  return found;
}

/**
 * Scan the contents of a single module folder, producing items and subheaders.
 */
function scanModuleItems(modulePath, moduleFolder, onUnreadable) {
  const entries = fs.readdirSync(modulePath, { withFileTypes: true });
  const items = [];

  for (const entry of entries) {
    if (whyNoItem(entry.name, entry, 1)) continue;

    const fullPath = path.join(modulePath, entry.name);

    if (entry.isDirectory()) {
      // Subfolder becomes a SubHeader with nested items
      const subItems = scanSubfolderItems(
        fullPath,
        moduleFolder,
        entry.name,
        onUnreadable,
      );
      items.push({
        type: 'subheader',
        folderName: entry.name,
        title: readCategoryLabel(fullPath) || displayTitle(entry.name),
        position: extractPosition(entry.name),
        indent: 0,
        items: subItems,
      });
    } else {
      const item = buildFileItem(
        fullPath,
        entry.name,
        moduleFolder,
        null,
        onUnreadable,
      );
      if (item) items.push(item);
    }
  }

  // Sort by position
  items.sort((a, b) => a.position - b.position);

  return items;
}

/**
 * Scan files inside a subfolder (SubHeader). These items get indent: 1.
 *
 * A directory found here is a sub-subfolder, one level deeper than Canvas item
 * indent goes, so it is skipped along with everything in it. It is warned about
 * rather than dropped in silence: a whole folder of pages that never reached
 * Canvas and said nothing about it was the sharpest edge in the tool.
 * Internal names are filtered out first, so `_files/` inside a subfolder
 * stays silent. That one is internal by design, not a mistake.
 *
 * The warning fires once per dropped folder per run: every module folder is
 * read once, every subfolder inside it is read once, and the walk stops here
 * instead of descending, so a deeper tree is announced by its topmost dropped
 * folder alone.
 */
function scanSubfolderItems(
  subfolderPath,
  moduleFolder,
  subfolderName,
  onUnreadable,
) {
  const entries = fs.readdirSync(subfolderPath, { withFileTypes: true });
  const items = [];

  for (const entry of entries) {
    const why = whyNoItem(entry.name, entry, 2);
    if (why === 'too-deep') {
      log.warn(
        `[warn] Skipping ${visible(moduleFolder)}/${visible(subfolderName)}/${visible(entry.name)}/ and everything in it: a module takes one level of subfolders and this is one deeper. Move its files into ${visible(moduleFolder)}/${visible(subfolderName)}/, or make it a subfolder of ${visible(moduleFolder)}/.`,
      );
    }
    if (why) continue;

    const fullPath = path.join(subfolderPath, entry.name);
    const item = buildFileItem(
      fullPath,
      entry.name,
      moduleFolder,
      subfolderName,
      onUnreadable,
    );
    if (item) {
      item.indent = 1;
      items.push(item);
    }
  }

  items.sort((a, b) => a.position - b.position);
  return items;
}

/**
 * Build a single item descriptor for a file.
 *
 * `relativePath` is the item's path under course/ with forward slashes on every
 * platform. Two consumers take it as it comes and resolve against it with
 * `path.posix`: `cli/validate.js`, for the internal-link check and the
 * referenced-file check, and `cli/export.js`, through assemble and preprocess,
 * for image paths and cross-links. A native separator reaches both as a path
 * with no directory part, so they resolve from the course root instead of the
 * item's folder. Sync is not one of them, which is why it never saw this:
 * `lib/sync/gather.js` runs the value through `toPosixPath` at its own
 * boundary, before it becomes a `.canvas-sync.json` key or reaches the link
 * resolver.
 *
 * `path.posix.join` rather than `path.join(...).replace(/\\/g, '/')`: the parts
 * joined are directory entry names, and POSIX allows a backslash inside one, so
 * joining posix-wise leaves a file honestly named `a\b.md` intact where the
 * blind replace would split it into folders. That is a property of this
 * function, not a promise the pipeline keeps — `toPosixPath` is that same blind
 * replace, and downstream it is applied to this very value — but posix-joining
 * costs nothing and is strictly the better of the two here.
 */
function buildFileItem(
  fullPath,
  fileName,
  moduleFolder,
  subfolderName,
  onUnreadable,
) {
  const isMarkdown = fileName.endsWith('.md');

  const relativePath = subfolderName
    ? path.posix.join(moduleFolder, subfolderName, fileName)
    : path.posix.join(moduleFolder, fileName);

  let frontmatter = {};
  let unreadable = null;
  if (isMarkdown) {
    try {
      const raw = fs.readFileSync(fullPath, 'utf8');
      frontmatter = parseFrontmatter(raw).data;
    } catch (err) {
      if (err instanceof FrontmatterError) {
        unreadable = err;
        onUnreadable({ file: relativePath, error: err });
      } else {
        log.warn(
          `[warn] Could not read course/${visible(relativePath)}: ${visible(err.message)}`,
        );
      }
    }
  }

  const canvasType = isMarkdown ? frontmatter.canvas_type || 'page' : 'file';

  return {
    type: 'item',
    file: fileName,
    relativePath,
    title: frontmatter.title || displayTitle(fileName.replace(/\.md$/, '')),
    position: extractPosition(fileName),
    canvasType,
    indent: 0,
    frontmatter,
    ...(unreadable ? { unreadable } : {}),
  };
}

/**
 * Whether a directory entry is internal to the tree rather than course
 * content. Two prefixes qualify. `_` is this tool's convention: `_files/`,
 * `_category_.json`, and anything an author wants kept out of every output.
 * `.` is the platform's convention for a hidden file, and it is here for
 * `.DS_Store` and its relatives (`._page.md` on an SMB share or a USB stick),
 * which Finder drops into any folder it has shown. `.gitignore` hides those
 * from git, not from a directory read: without this check a `.DS_Store` scans
 * as a `file` item, the planner sees a local-only item, and the next push
 * uploads it to Canvas. No course item can start with a dot under the naming
 * convention, so the skip is silent, like the underscore's.
 */
function isInternal(name) {
  return name.startsWith('_') || name.startsWith('.');
}

/**
 * Read the `label` field from a folder's `_category_.json`, if present.
 * Returns null when the file is missing, unparseable, or has no label.
 */
function readCategoryLabel(folderPath) {
  try {
    const label = readCategory(folderPath)?.data.label;
    return typeof label === 'string' && label.length > 0 ? label : null;
  } catch (err) {
    log.warn(
      `[warn] Failed to read ${visible(path.join(folderPath, CATEGORY_FILE))}: ` +
        visible(err.message),
    );
    return null;
  }
}

/**
 * Extract the numeric prefix from a name like "01-introduction" -> 1.
 * Returns 0 if there is no numeric prefix.
 */
function extractPosition(name) {
  const match = name.match(/^(\d+)/);
  return match ? parseInt(match[1], 10) : 0;
}

/**
 * Derive a human-readable display title from a filename or folder name.
 * Strips numeric prefix, replaces hyphens with spaces, and capitalises the
 * first word only.
 *
 * "01-welcome" -> "Welcome"
 * "02-getting-started" -> "Getting started"
 *
 * Sentence case rather than title case, because title case is a rule of one
 * language and this derivation runs on every course. Capitalising every word
 * of a Dutch or French folder name is wrong there, and it mangles a name that
 * is not a phrase at all ("15-e2e-sub" -> "E2e Sub"). Letters the author
 * already capitalised are left alone, so "01-rest-API" stays "Rest API". A
 * title that wants different capitalisation gets it from frontmatter `title:`
 * or from a `_category_.json` label, both of which win over this.
 *
 * An accented letter comes out as one character. The Finder writes it as two
 * and git as one, so the same folder has a name in either form, and Canvas
 * would get a new title each time the other one pushes.
 */
function displayTitle(name) {
  // Strip numeric prefix (e.g. "01-" or "99-")
  const stripped = name.normalize().replace(/^\d+-/, '');
  // Replace hyphens and underscores with spaces
  const spaced = stripped.replace(/[-_]+/g, ' ').trim();
  // Sentence case: only the first character is raised
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * Flatten a module's items list, expanding each subheader into the subheader
 * itself followed by its child items. Preserves order.
 *
 * @param {Array<object>} items - Items from a scanned module.
 * @returns {Array<object>} Flat list of items and subheaders.
 */
function flattenItems(items) {
  const result = [];
  for (const item of items) {
    if (item.type === 'subheader') {
      result.push(item);
      if (item.items) {
        for (const child of item.items) result.push(child);
      }
    } else {
      result.push(item);
    }
  }
  return result;
}

module.exports = {
  scanCourse,
  markdownPages,
  findSiteOnlyPages,
  findSitePages,
  findUnreadable,
  isSitePage,
  isInternal,
  isOnSite,
  pagesBehindLinks,
  pagesBesideItems,
  whyNoItem,
  extractPosition,
  displayTitle,
  flattenItems,
};
