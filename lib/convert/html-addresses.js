const { NOT_LOCAL } = require('../paths/address');
const { decodeSourceEntities, escapeHtml } = require('./entities');

/**
 * The links and images a page holds as HTML, `<a href>` and `<img src>` with
 * the other versions of it in its `srcset`, found
 * in the text of the page and changed there one address at a time, so every
 * other character of the page stays as it is written.
 *
 * Only these two: they are what markdown has a form for, and a pull that keeps
 * a piece of HTML writes their addresses as it writes those in markdown. A
 * player or a frame keeps the address it has, but for one from the root of the
 * website, which Canvas puts its host in front of there too
 * (`playerAddresses`).
 */

/** One attribute, as CommonMark's grammar for raw HTML has it. */
const ATTRIBUTE =
  /\s+([A-Za-z_:][\w.:-]*)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/;
const ATTRIBUTES = `(?:${ATTRIBUTE.source.replace(/\((?!\?)/g, '(?:')})*`;

/** The attribute that holds the address of each element. */
const ADDRESS_OF = { a: 'href', img: 'src' };

/**
 * The same for what plays or frames something. Canvas keeps these, and gives
 * their `src` as it gives that of an image. It drops `<object>` and `<embed>`,
 * and leaves a `poster` as it is.
 */
const PLAYED = {
  audio: 'src',
  iframe: 'src',
  source: 'src',
  track: 'src',
  video: 'src',
};

/**
 * The opening tag of a link or an image, or of the elements given, or what may
 * only look as if it holds one: a comment, a script and a style sheet, which
 * match without a name. A backslash makes text of the tag behind it.
 *
 * Made anew for each caller: a search with one shared regex, started inside
 * another, would send the outer one back to the start for ever.
 */
const htmlAddressTag = (elements = ADDRESS_OF) =>
  new RegExp(
    '<!--[\\s\\S]*?-->|<(?:script|style)\\b[\\s\\S]*?</(?:script|style)\\s*>|' +
      `(?<!\\\\)<(?:${Object.keys(elements).join('|')})(?=[\\s/>])${ATTRIBUTES}\\s*/?>`,
    'gi',
  );
const OPENING = /^<([a-z]+)(?=[\s/>])/i;

/**
 * Give each address in a `srcset` to `replace` and write its answer in its
 * place, before the descriptor behind it (`2x`, `480w`), which stays. Null when
 * it answers none of them.
 *
 * An address ends at white space, and a comma ends it only at its end, so an
 * answer holds neither there.
 *
 * @param {string} value - Entities decoded.
 * @param {(address: string) => string|null} replace
 * @returns {string|null}
 */
function mapSrcset(value, replace) {
  const ADDRESS = /[\s,]*([^\s,]\S*)/y;
  const DESCRIPTOR = /(?:\([^)]*\)?|[^,(])*/y;
  let written = '';
  let copied = 0;
  for (;;) {
    ADDRESS.lastIndex = DESCRIPTOR.lastIndex;
    const match = ADDRESS.exec(value);
    if (!match) break;
    const address = match[1].replace(/,+$/, '');
    const start = ADDRESS.lastIndex - match[1].length;
    const answer = replace(address);
    if (answer != null) {
      const spelt = answer
        .replace(/\s/g, encodeURIComponent)
        .replace(/^,|,$/g, '%2C');
      written += value.slice(copied, start) + spelt;
      copied = start + address.length;
    }
    DESCRIPTOR.lastIndex = ADDRESS.lastIndex;
    // A comma right behind the address: the next one follows, no descriptor.
    if (address === match[1]) DESCRIPTOR.exec(value);
  }
  return copied > 0 ? written + value.slice(copied) : null;
}

/**
 * Give the address of every link and image in a piece of HTML to `replace`, and
 * write its answer in the place of the address, escaped. Null leaves the tag
 * byte for byte. Each address in the `srcset` of an image is one as well.
 *
 * @param {string} html
 * @param {(found: {element: 'a'|'img', address: string, tag: string, at:
 *   number}) => string|null} replace - `address` is the attribute's value,
 *   entities decoded, `tag` the whole tag as written and `at` its place in the
 *   HTML.
 * @param {Object<string, string>} [elements] - The elements to look at instead,
 *   with the attribute of each.
 * @returns {string}
 */
function mapHtmlAddresses(html, replace, elements = ADDRESS_OF) {
  return html.replace(htmlAddressTag(elements), (tag, at) => {
    const opening = OPENING.exec(tag);
    const element = opening?.[1].toLowerCase();
    if (!Object.hasOwn(elements, element ?? '')) return tag;
    const ask = (address) => replace({ element, address, tag, at });
    const answers = new Map([[elements[element], ask]]);
    if (element === 'img') {
      answers.set('srcset', (value) => mapSrcset(value, ask));
    }
    const attribute = new RegExp(ATTRIBUTE, 'y');
    attribute.lastIndex = opening[0].length;
    let written = '';
    let copied = 0;
    while (answers.size > 0) {
      const start = attribute.lastIndex;
      const match = attribute.exec(tag);
      if (!match) break;
      const [whole, name, assigned, double, single, bare] = match;
      const answerTo = answers.get(name.toLowerCase());
      if (!answerTo) continue;
      // The first one counts, as in a browser.
      answers.delete(name.toLowerCase());
      const value = double ?? single ?? bare;
      const answer = value ? answerTo(decodeSourceEntities(value)) : null;
      if (answer == null) continue;
      const until = start + whole.length - assigned.length;
      written += `${tag.slice(copied, until)}="${escapeHtml(answer)}"`;
      copied = start + whole.length;
    }
    return written + tag.slice(copied);
  });
}

/**
 * Every link and image in a piece of HTML, in order.
 *
 * @param {string} html
 * @returns {Array<{element: 'a'|'img', address: string, tag: string, at:
 *   number}>}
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
 * What every player and frame in a piece of HTML plays or frames, in order.
 *
 * @param {string} html
 * @returns {string[]}
 */
function playerAddresses(html) {
  const found = [];
  const note = ({ address }) => {
    found.push(address);
    return null;
  };
  mapHtmlAddresses(html, note, PLAYED);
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
  PLAYED,
  htmlAddresses,
  htmlAddressTag,
  isRelativeAddress,
  mapHtmlAddresses,
  mapSrcset,
  playerAddresses,
};
