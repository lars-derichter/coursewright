const fs = require('fs');
const path = require('path');
const { isDraft } = require('@docusaurus/utils');

const { isInternal } = require('../../lib/convert/course-scanner');
const { parseFrontmatter } = require('../../lib/convert/frontmatter');
const { isInsideLexically } = require('../../lib/paths/contain');
const { nameIn } = require('../../lib/paths/unicode-form');
const { createVisibility } = require('../../lib/project/visibility');
const { isDraft: saysDraft } = require('../../lib/convert/site-routes');

/** A URL with a scheme, protocol-relative or a bare anchor. */
const NO_FILE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

const SITE_ALIAS = '@site/';

/**
 * The files an address can lead to, where the build looks for them: from the
 * page, from the project through `@site/`, and for a page that starts with `/`
 * from `course/` and from the project. Another address from the root is that of
 * a file in `static/`.
 *
 * @param {string} target - The path of the address, decoded.
 * @param {string} sourceDir - The folder of the page.
 * @param {string} courseDir
 * @returns {string[]}
 */
function filesAt(target, sourceDir, courseDir) {
  const projectDir = path.dirname(courseDir);
  if (target.startsWith(SITE_ALIAS)) {
    return [path.join(projectDir, target.slice(SITE_ALIAS.length))];
  }
  if (!target.startsWith('/')) return [path.resolve(sourceDir, target)];
  if (!/\.mdx?$/i.test(target)) return [];
  return [courseDir, projectDir].map((dir) => path.join(dir, target));
}

/** Whether the site leaves out the page at `file`. */
function isLeftOut(file, courseDir, visibility) {
  const page = path.relative(courseDir, file).split(path.sep).join('/');
  try {
    const { data } = parseFrontmatter(fs.readFileSync(file, 'utf8'), file);
    return visibility.hidesItem(page, data);
  } catch {
    // Missing, unreadable or refused: the build reports that on its own.
    return false;
  }
}

/** Whether the page at `file` says `draft: true`, as Docusaurus reads it. */
function isDraftPage(file) {
  try {
    return saysDraft(
      parseFrontmatter(fs.readFileSync(file, 'utf8'), file).data,
    );
  } catch {
    return false;
  }
}

/**
 * Every page under `courseDir` that says `draft: true`, as sorted paths
 * relative to it with forward slashes. For the options of the plugin, as the
 * list of `unpublishedPages` is and for the same reason: a page that becomes a
 * draft has every page compiled again.
 *
 * @param {string} courseDir
 * @returns {string[]}
 */
function draftPages(courseDir) {
  const found = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.mdx?$/i.test(entry.name) && isDraftPage(full)) {
        found.push(path.relative(courseDir, full).split(path.sep).join('/'));
      }
    }
  };
  walk(courseDir);
  return found.sort();
}

/**
 * Every page under `courseDir` that the site leaves out for being unpublished,
 * as sorted paths relative to it with forward slashes.
 *
 * lib/site/create-config.js hands the list to the plugin as an option, and
 * that is what it is for: Docusaurus keeps the options of the docs plugin in
 * a file every compiled page depends on, so a page that is published or
 * unpublished changes that file and every page is compiled again. The plugin
 * goes by another page's publish state, which the build's cache knows
 * nothing about. Without the list, a page linking to one that had just been
 * unpublished kept its cached link and stopped the next build on a broken
 * link, and a page linking to one that had just been published stayed without
 * its link until something else cleared the cache. That file is in
 * `.docusaurus/`, which nobody publishes; lib/site/preset.js keeps the options
 * out of the site itself.
 *
 * @param {string} courseDir
 * @param {{hidesItem: Function}} [visibility] - From
 *   lib/project/visibility.js; without it, that of a course without Canvas.
 * @returns {string[]}
 */
function unpublishedPages(courseDir, visibility = createVisibility()) {
  const found = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (
        /\.mdx?$/i.test(entry.name) &&
        isLeftOut(full, courseDir, visibility)
      ) {
        found.push(path.relative(courseDir, full).split(path.sep).join('/'));
      }
    }
  };
  walk(courseDir);
  return found.sort();
}

/**
 * Every file under `courseDir` that is an item of its own, dropped into a
 * module without a wrapper, and that the site leaves out for being unpublished:
 * one its folder lists under `unpublished_files`, and every one in an
 * unpublished module. Sorted paths relative to `courseDir`, with forward
 * slashes.
 *
 * Docusaurus builds such a file into the site only when a page links to it or
 * shows it. On Canvas that link leads to the file's own item, which students
 * cannot open while it is unpublished, so here the link goes too, and so does
 * the image. A file under `_files/` is no item and has no publish state: it is
 * published through whatever page shows it, on Canvas as here.
 *
 * @param {string} courseDir
 * @param {{hidesFile: Function}} visibility - From lib/project/visibility.js.
 * @returns {string[]}
 */
function unpublishedFiles(courseDir, visibility) {
  const found = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (isInternal(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      const item = path.relative(courseDir, full).split(path.sep).join('/');
      if (visibility.hidesFile(item)) found.push(item);
    }
  };
  walk(courseDir);
  return found.sort();
}

/**
 * Remark plugin that turns a link to an unpublished page into its plain text
 * in a production build.
 *
 * An unpublished page is a Docusaurus draft (lib/site/create-config.js),
 * which a production build leaves out. A published page that links to it, a
 * solutions page saying "the homework is here", would then hold a link to a
 * page that is not there, and `onBrokenLinks: 'throw'` would stop the build.
 * So the link goes and its words stay, the way an export unlinks a page it
 * does not hold. The preview keeps the draft and the link alike.
 *
 * A reference-style link goes the same way: `[the task][task]`, `[task][]`
 * and `[task]` become their words, and the definition they share is dropped,
 * since Docusaurus resolves a definition as it does a link.
 *
 * And so does one that starts from the root of the site or goes through
 * `@site/`. The build stopped on the first, and gave the second the page's own
 * markdown for a download, which published it.
 *
 * A link to an unpublished file that is an item of its own goes the same way,
 * and with it the file, which the build takes along for its link alone. Such a
 * file shown as an image leaves its alt text: on Canvas the image is the same
 * file as the item and closed with it. `validate` warns about the page that
 * shows one (`closedFiles` in cli/validate-published.js), since a page misses
 * an image where it still has the words of a link.
 *
 * A page that says `draft: true`, Docusaurus's own key, is left out by the
 * build as well, and a link to it stops the build, which `validate` reports
 * (`draftProblems` in cli/validate.js). Two forms do not stop it and gave the
 * markdown of the draft away instead: an inline link through `@site/`, which
 * got the file for a download, and the page shown as an image, which put its
 * text in the page that shows it. Both go the way of an unpublished page here.
 * No other link to a draft changes: the build stops on it, as before.
 *
 * @param {{ courseDir?: string, unpublished?: string[], unpublishedFiles?:
 *   string[], drafts?: string[] }} [options] - `courseDir` is the tree a page
 *   lives in; lib/site/create-config.js passes `course/`. Without it nothing
 *   changes. `unpublished` is the answer of `unpublishedPages`, when the
 *   caller has it; without it each linked page is read when a link to it is
 *   met, as in a course without Canvas. `unpublishedFiles` is the answer of
 *   `unpublishedFiles`; without it no link to a file and no image changes.
 *   `drafts` is the answer of `draftPages`, read the same way without it.
 */
function remarkUnpublishedLinks(options = {}) {
  const { courseDir } = options;
  const absolute = (list) =>
    courseDir && Array.isArray(list)
      ? new Set(list.map((rel) => path.resolve(courseDir, rel)))
      : null;
  const listed = absolute(options.unpublished);
  const files = absolute(options.unpublishedFiles) ?? new Set();
  const drafts = absolute(options.drafts);
  const read = new Map();
  const readDrafts = new Map();
  const visibility = createVisibility();

  const isDraftAt = (file) => {
    if (drafts) return nameIn(drafts, file) !== undefined;
    if (!readDrafts.has(file)) readDrafts.set(file, isDraftPage(file));
    return readDrafts.get(file);
  };

  const isUnpublished = (file) => {
    // In either Unicode form of an accented letter, as for a file below.
    if (listed) return nameIn(listed, file) !== undefined;
    if (!read.has(file)) read.set(file, isLeftOut(file, courseDir, visibility));
    return read.get(file);
  };

  return (tree, vfile) => {
    if (!courseDir || !vfile.path) return;
    // The same question Docusaurus asks of the draft itself, so the link goes
    // exactly when the page does.
    if (!isDraft({ frontMatter: { draft: true } })) return;
    const sourceDir = path.dirname(vfile.path);

    /** The path of an address that can name a file, decoded, or null. */
    const pathOf = (rawUrl) => {
      if (typeof rawUrl !== 'string') return null;
      const url = rawUrl.trim();
      const pathname = url.split(/[?#]/)[0];
      if (NO_FILE.test(url) || pathname === '') return null;
      try {
        return decodeURIComponent(pathname);
      } catch {
        // Kept as written.
        return pathname;
      }
    };

    /** Whether the address is that of a file in the course that `is` holds of. */
    const leadsTo = (decoded, is) =>
      filesAt(decoded, sourceDir, courseDir).some(
        (file) => isInsideLexically(courseDir, file) && is(file),
      );

    /** Whether `rawUrl` is an address of an unpublished page or file. */
    const leadsToUnpublished = (rawUrl) => {
      const decoded = pathOf(rawUrl);
      if (decoded === null) return false;
      return leadsTo(
        decoded,
        /\.mdx?$/i.test(decoded)
          ? isUnpublished
          : (file) => nameIn(files, file) !== undefined,
      );
    };

    /**
     * Whether the build would give away the markdown of a draft page for
     * `rawUrl`: shown as an image, or linked inline through `@site/`.
     */
    const givesDraftAway = (rawUrl, { image }) => {
      const decoded = pathOf(rawUrl);
      if (decoded === null || !/\.mdx?$/i.test(decoded)) return false;
      if (!image && !decoded.startsWith(SITE_ALIAS)) return false;
      return leadsTo(decoded, isDraftAt);
    };

    // A definition can follow the links that use it, so they are found first.
    const dropped = new Set();
    // The definitions an image must not show, which a link may still use.
    const drafted = new Set();
    const collect = (node) => {
      if (node.type === 'definition' && leadsToUnpublished(node.url)) {
        dropped.add(node.identifier);
      }
      if (
        node.type === 'definition' &&
        givesDraftAway(node.url, { image: true })
      ) {
        drafted.add(node.identifier);
      }
      for (const child of node.children || []) collect(child);
    };
    collect(tree);

    /** What is left of a node: itself, the words of a link, or nothing. */
    const left = (node) => {
      const named = dropped.has(node.identifier);
      if (node.type === 'definition' && named) return [];
      if (
        (node.type === 'image' &&
          (leadsToUnpublished(node.url) ||
            givesDraftAway(node.url, { image: true }))) ||
        (node.type === 'imageReference' &&
          (named || drafted.has(node.identifier)))
      ) {
        const { alt, position } = node;
        return alt ? [{ type: 'text', value: alt, position }] : [];
      }
      if (Array.isArray(node.children)) {
        node.children = node.children.flatMap(left);
      }
      const unlinked =
        (node.type === 'link' &&
          (leadsToUnpublished(node.url) ||
            givesDraftAway(node.url, { image: false }))) ||
        (node.type === 'linkReference' && named);
      return unlinked ? node.children : [node];
    };
    left(tree);
  };
}

module.exports = remarkUnpublishedLinks;
module.exports.unpublishedPages = unpublishedPages;
module.exports.unpublishedFiles = unpublishedFiles;
module.exports.draftPages = draftPages;
