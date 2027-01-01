const { definitionsIn, hideComments } = require('../export/mask');
const { parseFrontmatter } = require('./frontmatter');
const { markdownTokens } = require('./markdown-tokens');
const { linksIn } = require('./site-links');

/**
 * The address of each definition that a link or an image of a page uses,
 * `[plan][p]`, `[p][]` or `[p]`, once, with the line of the definition: that is
 * where it is written. One that nothing uses is no link, on the website and to
 * `validate` as well, and neither is a footnote, or one in code or in a comment.
 *
 * @param {string} content
 * @returns {Array<{ target: string, line: number }>}
 */
function definedTargets(content) {
  if (!content.includes(']:')) return [];
  let page;
  try {
    page = parseFrontmatter(content).content;
  } catch {
    return []; // `validate` says of such a page that it cannot be read.
  }
  const above = content
    .slice(0, content.length - page.length)
    .split('\n').length;
  const { text } = hideComments(page.replaceAll('\r\n', '\n'));
  const used = new Set(
    linksIn(text, { tokens: markdownTokens(text) })
      .filter(({ form }) => form === 'reference')
      .map(({ address }) => address),
  );
  const found = [];
  for (const block of definitionsIn(text)) {
    const written = block.map(({ from, to }) => text.slice(from, to));
    const [{ type, href } = {}] = markdownTokens(written.join('\n'));
    // By its address, so of two definitions with one label that of the link.
    if (type !== 'def' || !used.delete(href)) continue;
    const line = above + text.slice(0, block[0].from).split('\n').length - 1;
    found.push({ target: href, line });
  }
  return found;
}

module.exports = { definedTargets };
