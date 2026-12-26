const fs = require('fs');
const path = require('path');

const { createVisibility } = require('../project/visibility');
const { readCategory } = require('../project/category-file');
const {
  isOnSite,
  markdownPages,
  pagesBehindLinks,
} = require('./course-scanner');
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

/**
 * What Docusaurus knows a page by: its path without the numbers and without
 * the extension, or the `id` of its frontmatter in place of its own name. Two
 * pages with one id stop the build, whatever their addresses are.
 *
 * @param {string} file - Under `course/`, with forward slashes.
 * @param {{id?: *}} [data] - Its frontmatter.
 * @returns {string} `intro/setup` for `01-intro/02-setup.md`.
 */
function idOf(file, data = {}) {
  const { dir, name } = path.posix.parse(file);
  const folders = dir === '' ? [] : dir.split('/').map(withoutNumber);
  const own = data.id == null ? withoutNumber(name) : String(data.id);
  return [...folders, own].join('/');
}

/**
 * Whether a page says `draft: true`, a key of Docusaurus's own: it leaves the
 * page out of a production build. It takes the word in quotes for the value.
 */
const isDraft = (data) => /^true$/i.test(String(data?.draft));

/** An address as the build compares one: without a slash at its end. */
const comparable = (route) => route.replace(/(?<=.)\/+$/, '');

/**
 * The pages of the website.
 *
 * @param {string} courseDir
 * @param {string} projectDir
 * @returns {{leadsToPage: (file: string, address: string) => boolean,
 *   atRoot: boolean, unread: string|null}} Whether the address on a page, taken
 *   from where that page is on the website, or from the root when it starts
 *   there, is the address of a page the website has. `address` is a path,
 *   decoded. `atRoot` says whether there is a page at the root. `unread`
 *   names what gives the website pages this did not read (`ownPages`), so a
 *   "no" is no more than likely there.
 */
function siteRoutes(courseDir, projectDir) {
  const { hidesItem } = createVisibility({ projectDir, courseDir });
  const routes = new Set();
  const pages = new Map();
  const add = (file) => {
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
    const built = isOnSite(file) && !isDraft(data);
    if (built && !hidesItem(file, data)) routes.add(comparable(route));
  };
  for (const file of markdownPages(courseDir)) add(file);
  // A page behind a symbolic link has the address of the link.
  for (const { file, built } of pagesBehindLinks(courseDir)) {
    if (built) add(file);
  }
  for (const slug of indexSlugs(courseDir)) routes.add(comparable(slug));

  return {
    leadsToPage: (file, address) => {
      const from = pages.get(file) ?? routeOf(file);
      const base = from.slice(0, from.lastIndexOf('/') + 1);
      return routes.has(comparable(path.posix.resolve(base, address)));
    },
    atRoot: routes.has('/') || hasOwnHome(projectDir),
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

/** Whether the project has a home page of its own in `src/pages`. */
function hasOwnHome(projectDir) {
  const pages = path.join(projectDir, 'src', 'pages');
  try {
    return fs
      .readdirSync(pages)
      .some((name) => /^index\.(?:[jt]sx?|mdx?)$/.test(name));
  } catch {
    return false;
  }
}

/**
 * The addresses of the index pages that a `_category_.json` asks for. One that
 * names no address gets `/category/` and its label made into a slug, the name
 * of the folder without its number where it has none, and a number behind that
 * for a second one of the same name: `normalizeCategoryLink` in the docs plugin
 * of Docusaurus, whose slugger is asked here, and only by a course that has
 * such an index.
 */
function indexSlugs(courseDir) {
  const slugs = [];
  let slugger = null;
  const slugOf = (label) => {
    slugger ??= require('@docusaurus/utils').createSlugger();
    return `/category/${slugger.slug(label)}`;
  };
  const walk = (dir, depth) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    // In the order of the sidebar, which is the one the numbers are given in.
    entries.sort((one, other) => (one.name < other.name ? -1 : 1));
    for (const entry of entries) {
      if (!entry.isDirectory() || /^[_.]/.test(entry.name)) continue;
      const folder = path.join(dir, entry.name);
      let data;
      try {
        data = readCategory(folder)?.data;
      } catch {
        // Reported by whoever needs the file.
      }
      const link = data?.link;
      if (link?.type === 'generated-index') {
        const label =
          typeof data.label === 'string'
            ? data.label
            : withoutNumber(entry.name);
        const slug = typeof link.slug === 'string' ? link.slug : slugOf(label);
        slugs.push(path.posix.join('/', slug));
      }
      if (depth < 2) walk(folder, depth + 1);
    }
  };
  walk(courseDir, 1);
  return slugs;
}

module.exports = { idOf, isDraft, ownPages, routeOf, siteRoutes };
