const fs = require('fs');
const path = require('path');

const {
  markdownPages,
  pagesBehindLinks,
} = require('../lib/convert/course-scanner');
const { parseFrontmatter } = require('../lib/convert/frontmatter');
const { isDraft, routeOf, siteRoutes } = require('../lib/convert/site-routes');
const { createVisibility } = require('../lib/project/visibility');

/** What a file is called whose page is at the root, unless it says otherwise. */
const isHome = (file) => !file.includes('/') && routeOf(file) === '/';

const TO_ROOT =
  'The title in the navigation bar leads there from every page, and the ' +
  'website build stops on it.';

/**
 * What `validate` says of a website that has no page at its root, `/`. Read off
 * builds with Docusaurus 3.10: the home page missing, unpublished, a draft and
 * at an address of its own each stop the build. Any page can be at the root: a
 * `README.md`, one that says `slug: /`, a generated index.
 *
 * A project with a `docusaurus.config.js` of its own or a `src/pages` folder
 * has pages this does not read (`ownPages` in lib/convert/site-routes.js), so
 * there it is a warning.
 *
 * @param {string} courseDir
 * @param {string} projectRoot
 * @returns {{errors: string[], warnings: string[]}} One message at the most.
 */
function homeProblems(courseDir, projectRoot) {
  const none = { errors: [], warnings: [] };
  const { hidesItem } = createVisibility({
    projectDir: projectRoot,
    courseDir,
  });
  const why = new Map();
  for (const file of markdownPages(courseDir).filter(isHome)) {
    let data = {};
    try {
      const raw = fs.readFileSync(path.join(courseDir, file), 'utf8');
      data = parseFrontmatter(raw).data ?? {};
    } catch {
      // An error of its own, given where the page is read.
    }
    const lines = [
      ...(hidesItem(file, data) ? ['`published: false`'] : []),
      ...(isDraft(data) ? ['`draft: true`'] : []),
      ...(routeOf(file, data) === '/' ? [] : [`\`slug: ${data.slug}\``]),
    ];
    if (lines.length === 0) return none;
    why.set(file, lines);
  }
  // Every page is read for it, which a course with a home page is spared.
  const { atRoot, unread } = siteRoutes(courseDir, projectRoot);
  if (atRoot) return none;
  // A home page the build stops on for being a link has an error that says so.
  const behindLink = pagesBehindLinks(courseDir);
  if (behindLink.some(({ file, built }) => !built && isHome(file))) return none;

  const [[file, lines] = ['index.md', null]] = why;
  const problem = lines
    ? `${file}: this page says ${lines.join(' and ')}, so the website has no page at its root.`
    : `${file}: there is no such page, so the website has no page at its root.`;
  const remedy = lines
    ? `Take ${lines.length > 1 ? 'those lines' : 'that line'} out`
    : 'Write a home page in course/index.md';
  const other = 'or give the page that belongs there `slug: /`.';
  return unread
    ? {
        errors: [],
        warnings: [
          `${problem} ${TO_ROOT} Yours has pages that are not read here (${unread}): unless one of them is at the root, ${remedy[0].toLowerCase()}${remedy.slice(1)}, ${other}`,
        ],
      }
    : { errors: [`${problem} ${TO_ROOT} ${remedy}, ${other}`], warnings: [] };
}

module.exports = { homeProblems };
