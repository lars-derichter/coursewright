const { Lexer } = require('marked');

const { isSiteAddress } = require('../paths/site-address');
const { parseFrontmatter } = require('./frontmatter');
const { htmlAddresses } = require('./html-addresses');
const { linkDestination, maskCodeRegions } = require('./link-resolver');

/** `![alt](address)` and `[text](address)`. */
const INLINE = /(!?)\[[^\]]*\]\(([^)]+)\)/g;

/** A `target` that opens an address elsewhere than in the page's own tab. */
const NEW_TAB = /\starget\s*=\s*["']?(?!_self\b)[^\s"'>]/i;

/**
 * Every link and image in a markdown body that takes its address from a
 * definition: `[text][r]`, `[r][]` and `[r]`. Marked keeps the text of the link
 * as `raw`, which ends in a bracket for these alone.
 *
 * @param {string} body - Markdown with the frontmatter already stripped.
 * @returns {Array<{address: string, image: boolean}>}
 */
function referencedAddresses(body) {
  const found = [];
  const walk = (tokens) => {
    for (const token of tokens || []) {
      if (/^(link|image)$/.test(token.type) && token.raw.endsWith(']')) {
        found.push({ address: token.href, image: token.type === 'image' });
      }
      walk(token.tokens);
      walk(token.items);
      if (token.type === 'table') [token.header, ...token.rows].forEach(walk);
    }
  };
  walk(Lexer.lex(body));
  return found;
}

/**
 * The same of a whole page, its frontmatter left out, and nothing for a page
 * that cannot be read that way: lexing may fail on unusual content, and
 * frontmatter that does not parse is reported by whoever reads the page.
 *
 * @param {string} raw - The whole file.
 * @returns {Array<{address: string, image: boolean}>}
 */
function referenceLinksIn(raw) {
  try {
    return referencedAddresses(parseFrontmatter(raw).content);
  } catch {
    return [];
  }
}

/**
 * Every link and image of a page that starts from the root of the website
 * (`/img/logo.png`) or goes through `@site/`, with the form it is written in,
 * which decides what the site build makes of it (`siteAddressProblem`).
 * `validate` and a push ask this one, so they speak of the same addresses.
 *
 * @param {string} raw - The whole file.
 * @param {{ mdx?: boolean }} [options] - Whether the site reads it as MDX.
 * @returns {Array<{address: string, image: boolean,
 *   form: 'inline'|'reference'|'html'|'new-tab'|'jsx'}>}
 */
function siteLinksIn(raw, { mdx = false } = {}) {
  const found = [];
  const scannable = maskCodeRegions(raw);
  for (const [, bang, destination] of scannable.matchAll(INLINE)) {
    const address = linkDestination(destination);
    found.push({ address, image: bang === '!', form: 'inline' });
  }
  for (const { element, address, tag } of htmlAddresses(scannable)) {
    const form = mdx ? 'jsx' : NEW_TAB.test(tag) ? 'new-tab' : 'html';
    found.push({ address, image: element === 'img', form });
  }
  for (const { address, image } of referenceLinksIn(raw)) {
    found.push({ address, image, form: 'reference' });
  }
  return found.filter(({ address }) => isSiteAddress(address));
}

module.exports = { referenceLinksIn, siteLinksIn };
