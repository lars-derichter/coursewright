const path = require('path');

const { pathOf } = require('../paths/address');
const { isSiteAddress } = require('../paths/site-address');
const { decodeReferences } = require('./entities');
const { parseFrontmatter } = require('./frontmatter');
const { htmlAddresses, playerAddresses } = require('./html-addresses');
const { maskCodeRegions } = require('./link-resolver');
const { destinationAt, inlineAddresses } = require('./link-target');
const { markdownTokens } = require('./markdown-tokens');

/** A `target` that opens an address elsewhere than in the page's own tab. */
const NEW_TAB = /\starget\s*=\s*["']?(?!_self\b)[^\s"'>]/i;

/**
 * Every link and image of a markdown body that takes its address from a
 * definition: `[text][r]`, `[r][]` and `[r]`. Marked keeps the text of the link
 * as `raw`, which ends in a bracket for these alone.
 *
 * @param {Array<object>} tokens - Of the body, from `markdownTokens`.
 * @returns {Array<{address: string, image: boolean}>}
 */
function referencedAddresses(tokens) {
  const found = [];
  const walk = (nested) => {
    for (const token of nested || []) {
      if (/^(link|image)$/.test(token.type) && token.raw.endsWith(']')) {
        found.push({ address: token.href, image: token.type === 'image' });
      }
      walk(token.tokens);
      walk(token.items);
      if (token.type === 'table') [token.header, ...token.rows].forEach(walk);
    }
  };
  walk(tokens);
  return found;
}

/**
 * The images of a markdown body whose address names no file: there is none, as
 * in `![plan]()`, `![plan](<>)` and `![plan][p]` with `[p]: <>`, or it is a
 * fragment or a query alone, `![plan](#top)`. The build of the website stops on
 * each, where it passes a link written so.
 *
 * @param {Array<object>} tokens - Of the body, from `markdownTokens`.
 * @returns {Array<{image: string, address: string}>} Each as it was typed, and
 *   its address as the website reads it.
 */
function imagesWithoutFile(tokens) {
  const found = [];
  const walk = (nested) => {
    for (const token of nested || []) {
      if (token.type === 'image') {
        const address = decodeReferences(token.href);
        if (/^(?:[#?]|$)/.test(address)) {
          found.push({ image: token.raw, address });
        }
      }
      walk(token.tokens);
      walk(token.items);
      if (token.type === 'table') [token.header, ...token.rows].forEach(walk);
    }
  };
  walk(tokens);
  return found;
}

/**
 * The tokens of a whole page, its frontmatter left out, and none for a page
 * whose frontmatter does not parse, which whoever reads the page reports.
 */
function tokensOf(raw) {
  try {
    return markdownTokens(parseFrontmatter(raw).content);
  } catch {
    return [];
  }
}

/**
 * Every link and image of a page, in markdown, in HTML and behind a reference,
 * with the form it is written in.
 *
 * @param {string} raw - The whole file.
 * @param {object} [options]
 * @param {boolean} [options.mdx] - Whether the site reads it as MDX.
 * @param {Array<object>} [options.tokens] - Of its body, from
 *   `markdownTokens`, for a caller that has them.
 * @returns {Array<{address: string, image: boolean,
 *   form: 'inline'|'reference'|'html'|'new-tab'|'jsx'}>}
 */
function linksIn(raw, { mdx = false, tokens = tokensOf(raw) } = {}) {
  const found = [];
  const scannable = maskCodeRegions(raw);
  // Where they begin, so a link before the image in it.
  const inline = [...inlineAddresses(scannable, raw)];
  for (const { dest, image } of inline.sort((a, b) => a.start - b.start)) {
    found.push({ address: dest, image, form: 'inline' });
  }
  for (const { element, address, tag } of htmlAddresses(scannable)) {
    const form = mdx ? 'jsx' : NEW_TAB.test(tag) ? 'new-tab' : 'html';
    found.push({ address, image: element === 'img', form });
  }
  for (const { address, image } of referencedAddresses(tokens)) {
    found.push({ address, image, form: 'reference' });
  }
  return found;
}

/**
 * Those of them that start from the root of the website (`/img/logo.png`) or go
 * through `@site/`. The form decides what the site build makes of one
 * (`siteAddressProblem`). `validate` and a push ask this one, so they speak of
 * the same addresses.
 *
 * @param {ReturnType<typeof linksIn>} links
 * @returns {ReturnType<typeof linksIn>}
 */
function siteLinksAmong(links) {
  return links.filter(({ address }) => isSiteAddress(address));
}

/**
 * Those of them with a scheme that means nothing on Canvas and in an export:
 * `pathname:`, which is Docusaurus's own for an address of the website it is not
 * to look up (`pathname:///demo.html`), and `file:`, a file on the author's own
 * computer.
 *
 * @param {ReturnType<typeof linksIn>} links
 * @returns {Array<{address: string, image: boolean, onSite: boolean}>} `onSite`
 *   is true of the first kind, which works on the website.
 */
function schemeLinksAmong(links) {
  return links.flatMap(({ address, image }) => {
    const scheme = /^(?:pathname|file)(?=:)/i.exec(address)?.[0].toLowerCase();
    return scheme ? [{ address, image, onSite: scheme === 'pathname' }] : [];
  });
}

/**
 * What to do about the addresses of a page that mean nothing on Canvas and in
 * an export, as the sentence `validate` and a push both end with. A page has
 * `.md` or no extension, and is linked to by its own file; everything else is a
 * file to bring along.
 *
 * @param {Array<{address: string, image: boolean}>} onSite - From
 *   `siteLinksAmong`.
 * @param {Array<{address: string, image: boolean}>} [withScheme] - From
 *   `schemeLinksAmong`, none of which is a page.
 * @returns {string}
 */
function siteAddressAdvice(onSite, withScheme = []) {
  const toPage = ({ address, image }) =>
    !image && /^(?:\.mdx?)?$/i.test(path.posix.extname(pathOf(address)));
  const pages = onSite.filter(toPage).length;
  if (pages === onSite.length + withScheme.length) {
    return "Link to the page's own .md file.";
  }
  return (
    'Put the file in a _files/ folder of the course and name it from this ' +
    `page${pages > 0 ? ', and link to the page by its own .md file' : ''}.`
  );
}

/**
 * The other way: Canvas puts its own host in front of an address from the root
 * of the website, in a player or a frame too, so `/img/logo.png` comes back from it as
 * `https://<the Canvas host>/img/logo.png`. Only the page says whether that is
 * its own address or one a colleague wrote in Canvas, so a pull asks the page as
 * it is on disk, before it is written over.
 *
 * An address from the page (`../`, `?q=1`, `#top`) is stored as it was sent and
 * is none of these. Resolved against the host, where it is on no page, `../` was
 * the root itself, and a page that also links to `/` had its `[up](../)`
 * written as `[up](/)`.
 *
 * @param {string|null} raw - The whole file, or null when there is none yet.
 * @param {string|null} origin - Of the Canvas instance.
 * @returns {(address: string) => string|null} An address from Canvas as the
 *   page has it, or null when the page has no such address.
 */
function rootAddressesOf(raw, origin) {
  const written = new Map();
  const whole = (address) => {
    try {
      return new URL(address, origin).href;
    } catch {
      return null;
    }
  };
  if (raw && origin) {
    // Every address behind a `](`, whatever the brackets before it pair with.
    // `linksIn` reads the link around an image itself, so this adds only what
    // it takes for text, the link around another link say. One too many does
    // no harm here.
    const scannable = maskCodeRegions(raw);
    const around = [...scannable.matchAll(/\]\(/g)]
      .map(({ index }) => destinationAt(scannable, index + 1)?.dest)
      .filter((address) => address !== undefined);
    for (const address of [
      ...siteLinksAmong(linksIn(raw)).map((link) => link.address),
      ...around,
      ...playerAddresses(scannable),
    ]) {
      if (!/^\/(?!\/)/.test(address) || written.has(whole(address))) continue;
      written.set(whole(address), address.replace(/\s/g, encodeURIComponent));
    }
  }
  const isFromPage = (address) =>
    !/^\s*(?:\/|[a-z][a-z0-9+.-]*:)/i.test(address);
  return (address) =>
    isFromPage(address) ? null : (written.get(whole(address)) ?? null);
}

module.exports = {
  imagesWithoutFile,
  linksIn,
  rootAddressesOf,
  schemeLinksAmong,
  siteAddressAdvice,
  siteLinksAmong,
};
