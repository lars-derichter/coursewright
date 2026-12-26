const fs = require('fs');
const path = require('path');

const { createVisibility } = require('../project/visibility');
const { readCategory } = require('../project/category-file');
const { markdownPages } = require('./course-scanner');
const { parseFrontmatter } = require('./frontmatter');

/**
 * The addresses the website gives its pages, for whoever has to know where a
 * link leads that names no file. Docusaurus knows them once it builds; this is
 * its rule for a page under `course/`, with the default settings the site has
 * (`lib/site/create-config.js`), and test/convert/site-routes.test.js holds it
 * to Docusaurus's own functions.
 */

/** `01-intro` without its number, but not a date (`2021-11-foo`) or a version. */
function withoutNumber(name) {
  if (/^\d+[-_.]\d+/.test(name)) return name;
  return /^\d+\s*[-_.]+\s*([^-_.\s].*)$/.exec(name)?.[1] ?? name;
}

/**
 * The address of a page.
 *
 * @param {string} file - Under `course/`, with forward slashes.
 * @param {{slug?: *, id?: *}} [data] - Its frontmatter.
 * @returns {string} `/intro/setup`, and `/intro/` for the page of a folder.
 */
function routeOf(file, data = {}) {
  const slug = typeof data.slug === 'string' ? data.slug : '';
  if (slug.startsWith('/')) return slug;
  const { dir, name } = path.posix.parse(file);
  const folders = dir === '' ? [] : dir.split('/');
  const folder = ['', ...folders.map(withoutNumber), ''].join('/');
  const pageOfFolder = ['index', 'readme', folders.at(-1)?.toLowerCase()];
  if (!slug && pageOfFolder.includes(name.toLowerCase())) return folder;
  const own = slug || (data.id == null ? withoutNumber(name) : String(data.id));
  return path.posix.join(folder, own);
}

/** An address as the build compares one: without a slash at its end. */
const comparable = (route) => route.replace(/(?<=.)\/+$/, '');

/**
 * The pages of the website.
 *
 * @param {string} courseDir
 * @param {string} projectDir
 * @returns {{leadsToPage: (file: string, address: string) => boolean,
 *   unread: string|null}} Whether the address on a page, taken from where that
 *   page is on the website, is the address of a page the website has. `address`
 *   is a path, decoded. `unread` names what gives the website pages this did
 *   not read (`ownPages`), so a "no" is no more than likely there.
 */
function siteRoutes(courseDir, projectDir) {
  const { hidesItem } = createVisibility({ projectDir, courseDir });
  const routes = new Set();
  const pages = new Map();
  for (const file of markdownPages(courseDir)) {
    let data = {};
    try {
      const raw = fs.readFileSync(path.join(courseDir, file), 'utf8');
      data = parseFrontmatter(raw).data ?? {};
    } catch {
      // An error of its own, given where the page is read.
    }
    const route = routeOf(file, data);
    pages.set(file, route);
    // The build leaves out a page below a subfolder of a module, and a draft.
    const built = file.split('/').length <= 3 && data.draft !== true;
    if (built && !hidesItem(file, data)) routes.add(comparable(route));
  }
  for (const slug of indexSlugs(courseDir)) routes.add(comparable(slug));

  return {
    leadsToPage: (file, address) => {
      const from = pages.get(file) ?? routeOf(file);
      const base = from.slice(0, from.lastIndexOf('/') + 1);
      return routes.has(comparable(path.posix.join(base, address)));
    },
    unread: ownPages(projectDir),
  };
}

/**
 * What gives the website of a project pages that are not read here, or null. A
 * `docusaurus.config.js` of its own can give any page any address (keep the
 * numbers of the folders, serve the course below `/docs/`, add a plugin), and
 * a file in `src/pages` is a page at its own name: built with Docusaurus 3.10,
 * `src/pages/02-next.md` is where `[next](../02-next/)` leads.
 *
 * @param {string} projectDir
 * @returns {string|null} Its name, for a message.
 */
function ownPages(projectDir) {
  let names = [];
  try {
    names = fs.readdirSync(projectDir);
  } catch {
    // No project folder to read: nothing of its own either.
  }
  const config = names.find((name) =>
    /^docusaurus\.config\.[cm]?[jt]s$/.test(name),
  );
  if (config) return config;
  const pages = path.join(projectDir, 'src', 'pages');
  const isFolder = fs.statSync(pages, { throwIfNoEntry: false })?.isDirectory();
  return isFolder ? 'src/pages' : null;
}

/** The addresses of the index pages that a `_category_.json` asks for. */
function indexSlugs(courseDir) {
  const slugs = [];
  const walk = (dir, depth) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || /^[_.]/.test(entry.name)) continue;
      const folder = path.join(dir, entry.name);
      let link;
      try {
        link = readCategory(folder)?.data.link;
      } catch {
        // Reported by whoever needs the file.
      }
      if (link?.type === 'generated-index' && typeof link.slug === 'string') {
        slugs.push(path.posix.join('/', link.slug));
      }
      if (depth < 2) walk(folder, depth + 1);
    }
  };
  walk(courseDir, 1);
  return slugs;
}

module.exports = { routeOf, siteRoutes };
