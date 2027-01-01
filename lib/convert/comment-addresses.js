const { hideComments, maskCode } = require('../export/mask');
const { maskCodeRegions } = require('./link-resolver');
const { inlineAddresses } = require('./link-target');
const { markdownTokens } = require('./markdown-tokens');
const { linksIn } = require('./site-links');

/**
 * A comment where the address of a link belongs, or beside it in the
 * parentheses, for `validate` and `check-links`, which say the same of one.
 */

/** Whether an address was typed as a comment, `<!-- todo -->`. */
const isComment = (address) => address.startsWith('!--');

/**
 * The links and images of a page with a comment for an address,
 * `[plan](<!-- todo -->)` or `[plan][p]` with `[p]: <!-- todo -->`. The website
 * takes the angle brackets for those around an address and looks for a file
 * named `!-- todo --`, unless the link is in code or in a comment itself.
 *
 * With an address beside the comment, before it or behind it, the website makes
 * no link: of `[plan](<!-- old.md --> plan.md)` the page shows
 * `[plan]( plan.md)`, and of `[plan](plan.md <!-- old.md -->)` it shows
 * `[plan](plan.md )`, the comment hidden.
 *
 * @param {string} body - Of the page.
 * @param {boolean} mdx
 * @returns {{links: ReturnType<typeof linksIn>, others: Array<{address: string,
 *   comment: string, image: boolean, line: number, isBefore: boolean}>}}
 *   `others` has those that are no link: the address as `inlineAddresses` reads
 *   it, the comment, the line of the body the link starts on, and whether the
 *   comment stands before the address, which is then read as the comment.
 */
function commentAddresses(body, mdx) {
  if (!/\][(:](?:[\s>]*|[^\n)]*)<!--/.test(body))
    return { links: [], others: [] };
  const page = body.replaceAll('\r\n', '\n');
  const { text } = hideComments(page);
  // MDX has no code by indentation, which `maskCode` blanks.
  const shown = mdx ? text : maskCode(text);
  const links = linksIn(shown, { mdx, tokens: markdownTokens(text) }).filter(
    ({ address }) => isComment(address),
  );
  const others = [];
  for (const found of inlineAddresses(maskCodeRegions(page), page)) {
    const { dest, image, start, open, end, from } = found;
    // What the website's parser reads as a link has a `from`, and so has one
    // with a comment for its whole address, which is among `links`.
    if (from !== undefined) continue;
    const at = page.indexOf('<!--', open);
    if (at === -1 || at >= end) continue;
    // One in code or in a comment is no link. A `<!--` that starts no comment
    // is still there in the text without comments.
    if (shown[start] !== '[' || text.startsWith('<!--', at)) continue;
    const close = page.indexOf('-->', at);
    if (close === -1) continue;
    others.push({
      address: dest,
      comment: page.slice(at, close + 3).replace(/\s+/g, ' '),
      image,
      line: page.slice(0, start).split('\n').length,
      isBefore: page.slice(open + 1, at).trim() === '',
    });
  }
  return { links, others };
}

module.exports = { commentAddresses, isComment };
