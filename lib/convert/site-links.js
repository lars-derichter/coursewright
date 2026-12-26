const path = require('path');
const { Lexer } = require('marked');

const { pathOf } = require('../paths/address');
const { isSiteAddress } = require('../paths/site-address');
const { parseFrontmatter } = require('./frontmatter');
const { htmlAddresses, playerAddresses } = require('./html-addresses');
const { linkDestination, maskCodeRegions } = require('./link-resolver');

/**
 * `![alt](address)` and `[text](address)`. The text of a link can hold images,
 * `[![alt](image)](address)`, which is how a picture is made a link.
 */
const IMAGE = /!\[[^\]]*\]\(([^)]+)\)/g;
const INLINE = new RegExp(
  `(!?)\\[((?:[^\\][]|${IMAGE.source})*)\\]\\(([^)]+)\\)`,
  'g',
);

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
 * Every link and image of a page, in markdown, in HTML and behind a reference,
 * with the form it is written in.
 *
 * @param {string} raw - The whole file.
 * @param {{ mdx?: boolean }} [options] - Whether the site reads it as MDX.
 * @returns {Array<{address: string, image: boolean,
 *   form: 'inline'|'reference'|'html'|'new-tab'|'jsx'}>}
 */
function linksIn(raw, { mdx = false } = {}) {
  const found = [];
  const scannable = maskCodeRegions(raw);
  const inline = (destination, image) =>
    found.push({
      address: linkDestination(destination),
      image,
      form: 'inline',
    });
  // The fourth group is the address: the third is that of an image in the
  // text, which the search below finds again.
  for (const [, bang, text, , destination] of scannable.matchAll(INLINE)) {
    inline(destination, bang === '!');
    for (const [, inner] of text.matchAll(IMAGE)) inline(inner, true);
  }
  for (const { element, address, tag } of htmlAddresses(scannable)) {
    const form = mdx ? 'jsx' : NEW_TAB.test(tag) ? 'new-tab' : 'html';
    found.push({ address, image: element === 'img', form });
  }
  for (const { address, image } of referenceLinksIn(raw)) {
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
 * @param {string} raw - The whole file.
 * @param {{ mdx?: boolean }} [options] - As `linksIn` takes it.
 * @returns {ReturnType<typeof linksIn>}
 */
function siteLinksIn(raw, options) {
  return linksIn(raw, options).filter(({ address }) => isSiteAddress(address));
}

/**
 * Those of them with a scheme that means nothing on Canvas and in an export:
 * `pathname:`, which is Docusaurus's own for an address of the website it is not
 * to look up (`pathname:///demo.html`), and `file:`, a file on the author's own
 * computer.
 *
 * @param {string} raw - The whole file.
 * @returns {Array<{address: string, image: boolean, onSite: boolean}>} `onSite`
 *   is true of the first kind, which works on the website.
 */
function schemeLinksIn(raw) {
  return linksIn(raw).flatMap(({ address, image }) => {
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
 * @param {Array<{address: string, image: boolean}>} onSite - From `siteLinksIn`.
 * @param {Array<{address: string, image: boolean}>} [withScheme] - From
 *   `schemeLinksIn`, none of which is a page.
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
    // The address of a link around an image, which `linksIn` reads no further
    // than the image of. One too many does no harm here.
    const scannable = maskCodeRegions(raw);
    const around = [...scannable.matchAll(/\]\(([^)]+)\)/g)].map(
      ([, destination]) => linkDestination(destination),
    );
    for (const address of [
      ...siteLinksIn(raw).map((link) => link.address),
      ...around,
      ...playerAddresses(scannable),
    ]) {
      if (!/^\/(?!\/)/.test(address) || written.has(whole(address))) continue;
      written.set(whole(address), address.replace(/\s/g, encodeURIComponent));
    }
  }
  return (address) => written.get(whole(address)) ?? null;
}

module.exports = {
  linksIn,
  referenceLinksIn,
  rootAddressesOf,
  schemeLinksIn,
  siteAddressAdvice,
  siteLinksIn,
};
