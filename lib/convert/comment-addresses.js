const { hideComments, maskCode } = require('../export/mask');
const { maskCodeRegions } = require('./link-resolver');
const { inlineAddresses } = require('./link-target');
const { markdownTokens } = require('./markdown-tokens');
const { linksIn } = require('./site-links');

/**
 * An address that was typed as a comment, for `validate` and `check-links`,
 * which say the same of one.
 */

/** Whether an address was typed as a comment, `<!-- todo -->`. */
const isComment = (address) => address.startsWith('!--');

/**
 * The links and images of a page with a comment for an address,
 * `[plan](<!-- todo -->)` or `[plan][p]` with `[p]: <!-- todo -->`. The website
 * takes the angle brackets for those around an address and looks for a file
 * named `!-- todo --`, unless the link is in code or in a comment itself.
 *
 * @param {string} body - Of the page.
 * @param {boolean} mdx
 * @returns {{links: ReturnType<typeof linksIn>, others: Set<string>}} `others`
 *   has the comments behind text in brackets that is no link for what follows
 *   them: `[plan](<!-- old.md --> plan.md)`.
 */
function commentAddresses(body, mdx) {
  const others = new Set();
  if (!/\][(:][\s>]*<!--/.test(body)) return { links: [], others };
  const page = body.replaceAll('\r\n', '\n');
  const { text } = hideComments(page);
  // MDX has no code by indentation, which `maskCode` blanks.
  const shown = mdx ? text : maskCode(text);
  const links = linksIn(shown, { mdx, tokens: markdownTokens(text) }).filter(
    ({ address }) => isComment(address),
  );
  for (const { dest, start } of inlineAddresses(maskCodeRegions(page), page)) {
    const isLink = links.some(({ address }) => address === dest);
    if (isComment(dest) && !isLink && shown[start] === '[') others.add(dest);
  }
  return { links, others };
}

module.exports = { commentAddresses, isComment };
