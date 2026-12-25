const { NOT_LOCAL } = require('../paths/address');
const { decodeSourceEntities, escapeHtml } = require('./entities');

/**
 * The links and images a page holds as HTML, `<a href>` and `<img src>`, found
 * in the text of the page and changed there one address at a time, so every
 * other character of the page stays as it is written.
 *
 * Only these two: they are what markdown has a form for, and a pull that keeps
 * a piece of HTML writes their addresses as it writes those in markdown. A
 * player or a frame keeps the address it has.
 */

/** One attribute, as CommonMark's grammar for raw HTML has it. */
const ATTRIBUTE =
  /\s+([A-Za-z_:][\w.:-]*)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/;
const ATTRIBUTES = `(?:${ATTRIBUTE.source.replace(/\((?!\?)/g, '(?:')})*`;

/**
 * The opening tag of a link or an image, or what may only look as if it holds
 * one: a comment, a script and a style sheet, which match without a name. A
 * backslash makes text of the tag behind it.
 */
const TAG =
  '<!--[\\s\\S]*?-->|<(?:script|style)\\b[\\s\\S]*?</(?:script|style)\\s*>|' +
  `(?<!\\\\)<(?:a|img)(?=[\\s/>])${ATTRIBUTES}\\s*/?>`;

/**
 * `TAG`, made anew for each caller: a search with one shared regex, started
 * inside another, would send the outer one back to the start for ever.
 */
const htmlAddressTag = () => new RegExp(TAG, 'gi');
const OPENING = /^<(a|img)(?=[\s/>])/i;

const ADDRESS_OF = { a: 'href', img: 'src' };

/**
 * Give the address of every link and image in a piece of HTML to `replace`, and
 * write its answer in the place of the address, escaped. Null leaves the tag
 * byte for byte.
 *
 * @param {string} html
 * @param {(found: {element: 'a'|'img', address: string, tag: string}) =>
 *   string|null} replace - `address` is the attribute's value, entities
 *   decoded, and `tag` the whole tag as written.
 * @returns {string}
 */
function mapHtmlAddresses(html, replace) {
  return html.replace(htmlAddressTag(), (tag) => {
    const opening = OPENING.exec(tag);
    if (!opening) return tag;
    const element = opening[1].toLowerCase();
    const attribute = new RegExp(ATTRIBUTE, 'y');
    attribute.lastIndex = opening[0].length;
    for (;;) {
      const start = attribute.lastIndex;
      const match = attribute.exec(tag);
      if (!match) return tag;
      const [whole, name, assigned, double, single, bare] = match;
      if (name.toLowerCase() !== ADDRESS_OF[element]) continue;
      // The first one counts, as in a browser.
      const value = double ?? single ?? bare;
      if (!value) return tag;
      const address = decodeSourceEntities(value);
      const answer = replace({ element, address, tag });
      if (answer == null) return tag;
      const until = start + whole.length - assigned.length;
      return (
        `${tag.slice(0, until)}="${escapeHtml(answer)}"` +
        tag.slice(start + whole.length)
      );
    }
  });
}

/**
 * Every link and image in a piece of HTML, in order.
 *
 * @param {string} html
 * @returns {Array<{element: 'a'|'img', address: string, tag: string}>}
 */
function htmlAddresses(html) {
  const found = [];
  mapHtmlAddresses(html, (address) => {
    found.push(address);
    return null;
  });
  return found;
}

/**
 * Whether an address is a path from the page it is on: no scheme, no other
 * site, no path from the root of this one and no place in the page itself.
 */
function isRelativeAddress(address) {
  const written = address.trim();
  return !NOT_LOCAL.test(written) && !/^(?:[/\\?]|@site\/|$)/.test(written);
}

module.exports = {
  htmlAddresses,
  htmlAddressTag,
  isRelativeAddress,
  mapHtmlAddresses,
};
