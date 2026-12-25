const path = require('path');

const { NOT_LOCAL, pathOf } = require('../../lib/paths/address');
const { outsideMessage } = require('../../lib/paths/contain');
const { leavesTheSite } = require('../../lib/paths/site-address');

/** The node types that carry a URL Docusaurus may bundle a file from. */
const LINK_TYPES = new Set(['link', 'image', 'definition']);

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
