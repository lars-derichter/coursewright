const fs = require('fs');
const path = require('path');

const {
  isOnSite,
  markdownPages,
  pagesBehindLinks,
} = require('../lib/convert/course-scanner');
const { parseFrontmatter } = require('../lib/convert/frontmatter');
const { idOf, ownPages } = require('../lib/convert/site-routes');

/**
 * What `validate` says of pages the website cannot tell apart. Docusaurus knows
 * a page by its path without the numbers (`idOf` in
 * lib/convert/site-routes.js), so `37-pub.md` and `38-pub.md` in one folder are
 * one page to it, and so are `01-a/01-one.md` and `02-a/01-one.md`. Read off
 * builds with Docusaurus 3.10: it stops with "The docs plugin found docs
 * sharing the same id", also when one of the pages is unpublished or a draft,
 * since it compares them before it leaves any out. Canvas and an export have
 * no such rule.
 *
 * A project with a `docusaurus.config.js` of its own can keep the numbers, so
 * there it is a warning, as the other checks of the website are. A
 * `src/pages` folder changes nothing here: its pages are no docs.
 *
 * @param {string} courseDir
 * @param {string} projectRoot
 * @returns {{errors: string[], warnings: string[]}} One message for each id.
 */
function sameIdProblems(courseDir, projectRoot) {
  const files = [
    ...markdownPages(courseDir),
    // A page behind a symbolic link is one at the name of the link.
    ...pagesBehindLinks(courseDir)
      .filter(({ built }) => built)
      .map(({ file }) => file),
  ].filter(isOnSite);
  const byId = new Map();
  for (const file of new Set(files)) {
    let data = {};
    try {
      const raw = fs.readFileSync(path.join(courseDir, file), 'utf8');
      data = parseFrontmatter(raw).data ?? {};
    } catch {
      // An error of its own, given where the page is read.
    }
    const id = idOf(file, data);
    byId.set(id, [...(byId.get(id) ?? []), file]);
  }
  const messages = [...byId]
    .filter(([, sharing]) => sharing.length > 1)
    .map(
      ([id, sharing]) =>
        `${sharing.sort().join(' and ')}: the website knows a page by its ` +
        `path without the numbers, and these have the same one (${id}), so ` +
        'its build stops.',
    );
  if (messages.length === 0) return { errors: [], warnings: [] };
  const remedy = 'give one of them another name, in the part after the number.';
  const unread = ownPages(projectRoot);
  return unread && unread !== 'src/pages'
    ? {
        errors: [],
        warnings: messages.map(
          (message) =>
            `${message} Yours has a setup of its own (${unread}): unless it ` +
            `keeps the numbers, ${remedy}`,
        ),
      }
    : {
        errors: messages.map(
          (message) =>
            `${message} ${remedy[0].toUpperCase()}${remedy.slice(1)}`,
        ),
        warnings: [],
      };
}

module.exports = { sameIdProblems };
