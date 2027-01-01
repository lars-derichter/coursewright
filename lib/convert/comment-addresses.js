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
 * A line that starts as a definition does, in a quote or a list item too, up to
 * the first comment on it.
 */
const DEFINITION_LINE =
  /^(?:[ \t]*(?:>|[-*+]|\d{1,9}[.)]))*[ \t]*\[(?!\^)([^\]\n]+)\]:[^\n]*?<!--/gm;

/** How many definitions a page has to `markdownTokens`. */
function definitionCount(page) {
  let count = 0;
  const walk = (nested) => {
    for (const token of nested || []) {
      if (token.type === 'def') count += 1;
      walk(token.tokens);
      walk(token.items);
    }
  };
  walk(markdownTokens(page));
  return count;
}

/**
 * The lines of a page that are a definition but for the comments on them,
 * `[r]: <!-- old.md --> plan.md`. The website reads no definition there and
 * shows the line as text, the comments hidden, and what uses its label as text
 * as well.
 *
 * @param {string} page - The body, with `\n` for every line end.
 * @param {string} text - The same without its comments (`hideComments`).
 * @param {string} shown - That without its code.
 * @returns {Array<{label: string, comment: string, line: number}>} The first
 *   comment of each, and the line of the body it is on.
 */
function commentedDefinitions(page, text, shown) {
  const lines = [];
  for (const match of page.matchAll(DEFINITION_LINE)) {
    const start = match.index + match[0].indexOf('[');
    const first = match.index + match[0].length - 4;
    // In code or in a comment it is no line of the page, and a `<!--` that
    // starts no comment is still there in the text without comments.
    if (shown[start] !== '[' || text.startsWith('<!--', first)) continue;
    const lineEnd = page.indexOf('\n', first);
    const isOnLine = (at) => at !== -1 && (lineEnd === -1 || at < lineEnd);
    // Every comment that starts on the line, each of them closed.
    const comments = [];
    let at = first;
    while (isOnLine(at)) {
      const close = page.indexOf('-->', at);
      if (close === -1) break;
      comments.push([at, close + 3]);
      at = page.indexOf('<!--', close + 3);
    }
    if (comments.length === 0 || isOnLine(at)) continue;
    lines.push({ start, label: match[1], comments });
  }
  /** How many definitions the page has without the comments of some lines. */
  const countWithout = (some) => {
    let rest = '';
    let from = 0;
    for (const [at, end] of some.flatMap(({ comments }) => comments)) {
      rest += page.slice(from, at);
      from = end;
    }
    return definitionCount(rest + page.slice(from));
  };
  // A line right under another one of these is a definition only when that one
  // is, so each is asked about with the others read as they were meant.
  const all = lines.length > 0 ? countWithout(lines) : 0;
  return lines
    .filter((line) => countWithout(lines.filter((one) => one !== line)) < all)
    .map(({ start, label, comments: [[at, end]] }) => ({
      label: label.replace(/\s+/g, ' ').trim(),
      comment: page.slice(at, end).replace(/\s+/g, ' '),
      line: page.slice(0, start).split('\n').length,
    }));
}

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
 *   comment: string, image: boolean, line: number, isBefore: boolean}>,
 *   definitions: ReturnType<typeof commentedDefinitions>}}
 *   `others` has those that are no link: the address as `inlineAddresses` reads
 *   it, the comment, the line of the body the link starts on, and whether the
 *   comment stands before the address, which is then read as the comment.
 *   `definitions` has the lines that a comment keeps from being a definition.
 */
function commentAddresses(body, mdx) {
  if (!/\]\((?:[\s>]*|[^\n)]*)<!--|\]:(?:[\s>]*|[^\n]*)<!--/.test(body))
    return { links: [], others: [], definitions: [] };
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
  return {
    links,
    others,
    definitions: commentedDefinitions(page, text, shown),
  };
}

module.exports = { commentAddresses, isComment };
