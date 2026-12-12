const fs = require('fs');
const path = require('path');
const { isDraft } = require('@docusaurus/utils');

const { parseFrontmatter } = require('../../lib/convert/frontmatter');
const { isInsideLexically } = require('../../lib/paths/contain');

/** A URL with a scheme, protocol-relative, site-absolute or a bare anchor. */
const NOT_RELATIVE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#|@site\/)/i;

/** Whether the page at `file` says `published: false`. */
function saysUnpublished(file) {
  try {
    const { data } = parseFrontmatter(fs.readFileSync(file, 'utf8'), file);
    return Boolean(data) && data.published === false;
  } catch {
    // Missing, unreadable or refused: the build reports that on its own.
    return false;
  }
}

/**
 * Every page under `courseDir` marked `published: false`, as sorted paths
 * relative to it with forward slashes.
 *
 * lib/site/create-config.js hands the list to the plugin as an option, and
 * that is what it is for: Docusaurus keeps the options of the docs plugin in
 * a file every compiled page depends on, so a page that gains or loses
 * `published: false` changes that file and every page is compiled again. The
 * plugin reads another page's frontmatter, which the build's cache knows
 * nothing about. Without the list, a page linking to one that had just been
 * unpublished kept its cached link and stopped the next build on a broken
 * link, and a page linking to one that had just been published stayed without
 * its link until something else cleared the cache.
 *
 * @param {string} courseDir
 * @returns {string[]}
 */
function unpublishedPages(courseDir) {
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
      else if (/\.mdx?$/i.test(entry.name) && saysUnpublished(full)) {
        found.push(path.relative(courseDir, full).split(path.sep).join('/'));
      }
    }
  };
  walk(courseDir);
  return found.sort();
}

/**
 * Remark plugin that turns a link to an unpublished page into its plain text
 * in a production build.
 *
 * `published: false` makes a page a Docusaurus draft (lib/site/create-config.js),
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
 * @param {{ courseDir?: string, unpublished?: string[] }} [options] -
 *   `courseDir` is the tree a page lives in; lib/site/create-config.js passes
 *   `course/`. Without it nothing changes. `unpublished` is the answer of
 *   `unpublishedPages`, when the caller has it; without it each linked page
 *   is read when a link to it is met.
 */
function remarkUnpublishedLinks(options = {}) {
  const { courseDir } = options;
  const listed =
    courseDir && Array.isArray(options.unpublished)
      ? new Set(options.unpublished.map((rel) => path.resolve(courseDir, rel)))
      : null;
  const read = new Map();

  const isUnpublished = (file) => {
    if (listed) return listed.has(file);
    if (!read.has(file)) read.set(file, saysUnpublished(file));
    return read.get(file);
  };

  return (tree, vfile) => {
    if (!courseDir || !vfile.path) return;
    // The same question Docusaurus asks of the draft itself, so the link goes
    // exactly when the page does.
    if (!isDraft({ frontMatter: { draft: true } })) return;
    const sourceDir = path.dirname(vfile.path);

    /** Whether `rawUrl` is a relative link to an unpublished page. */
    const leadsToUnpublished = (rawUrl) => {
      if (typeof rawUrl !== 'string') return false;
      const url = rawUrl.trim();
      const pathname = url.split(/[?#]/)[0];
      if (NOT_RELATIVE.test(url) || !/\.mdx?$/i.test(pathname)) return false;
      let decoded = pathname;
      try {
        decoded = decodeURIComponent(pathname);
      } catch {
        // Kept as written.
      }
      const target = path.resolve(sourceDir, decoded);
      return isInsideLexically(courseDir, target) && isUnpublished(target);
    };

    // A definition can follow the links that use it, so they are found first.
    const dropped = new Set();
    const collect = (node) => {
      if (node.type === 'definition' && leadsToUnpublished(node.url)) {
        dropped.add(node.identifier);
      }
      for (const child of node.children || []) collect(child);
    };
    collect(tree);

    const walk = (node) => {
      if (!Array.isArray(node.children)) return;
      node.children = node.children.flatMap((child) => {
        if (child.type === 'definition' && dropped.has(child.identifier)) {
          return [];
        }
        const unlinked =
          (child.type === 'link' && leadsToUnpublished(child.url)) ||
          (child.type === 'linkReference' && dropped.has(child.identifier));
        if (unlinked) {
          child.children.forEach(walk);
          return child.children;
        }
        walk(child);
        return [child];
      });
    };
    walk(tree);
  };
}

module.exports = remarkUnpublishedLinks;
module.exports.unpublishedPages = unpublishedPages;
