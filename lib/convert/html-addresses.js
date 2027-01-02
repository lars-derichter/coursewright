const { NOT_LOCAL } = require('../paths/address');
const { decodeReferences, escapeHtml } = require('./entities');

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
 * What a push writes the Canvas address of a file in: those two, and the
 * versions of a picture in a `<picture>`. Canvas keeps the `srcset` of a
 * `<source>` when it holds a full address, and drops one that holds a relative
 * one, and the `srcset` of an `<img>` whatever it holds.
 */
const SENT = { ...ADDRESS_OF, source: 'srcset' };

/** The attribute with the file of what plays: a film, a sound, its captions. */
const MEDIA = { audio: 'src', source: 'src', track: 'src', video: 'src' };

/**
 * The same for what plays or frames something. Canvas keeps these, and gives
 * their `src` as it gives that of an image. It drops `<object>` and `<embed>`,
 * and leaves a `poster` as it is.
 */
const PLAYED = { ...MEDIA, iframe: 'src' };

/**
 * The attribute with which an element beside `<img>` shows a picture: a version
 * of it in a `<picture>`, and the still of a video. The website takes these
 * files along, as it does those of `MEDIA`, and `validate` looks for them
 * (`carriedAddresses`). A push does so for the first alone (`SENT`): Canvas gets
 * the address of a still, and of what plays, as it is. What a frame shows is not
 * among them, since that may be a page of the website.
 */
const PICTURED = { source: 'srcset', video: 'poster' };

/**
 * Every table above that names a file the website takes along, for what goes
 * through a page one table after another: a rename, which respells each address
 * once. So no element stands with one attribute in two of them: the `srcset` of
 * a `<source>` is in `SENT`, and is left out of the second.
 */
const FOLLOWED = [
  SENT,
  Object.fromEntries(
    Object.entries(PICTURED).filter(([element, own]) => SENT[element] !== own),
  ),
  MEDIA,
];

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
const OPENING_ANY = /^<([a-z][a-z0-9-]*)(?=[\s/>])/i;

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
 * byte for byte. Each address in the `srcset` of an image is one as well, and
 * so is each in the attribute of an element given with `srcset`.
 *
 * @param {string} html
 * @param {(found: {element: 'a'|'img', attribute: string, address: string,
 *   tag: string, at: number, typed: string}) => string|null} replace -
 *   `address` is the attribute's value, entities decoded, `typed` that value
 *   as it is written, `attribute` the name of the attribute in lower case,
 *   `tag` the whole tag as written and `at` its place in the HTML.
 * @param {Object<string, string>} [elements] - The elements to look at instead,
 *   with the attribute of each.
 * @returns {string}
 */
function mapHtmlAddresses(html, replace, elements = ADDRESS_OF) {
  return html.replace(htmlAddressTag(elements), (tag, at) => {
    const opening = OPENING.exec(tag);
    const element = opening?.[1].toLowerCase();
    if (!Object.hasOwn(elements, element ?? '')) return tag;
    // `typed` is the value of the attribute as it is written, references and
    // all, and for an address in a `srcset` the whole of that.
    let typed;
    let named;
    const ask = (address) =>
      replace({ element, attribute: named, address, tag, at, typed });
    const askEach = (value) => mapSrcset(value, ask);
    const own = elements[element];
    const answers = new Map([[own, own === 'srcset' ? askEach : ask]]);
    if (element === 'img') answers.set('srcset', askEach);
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
      typed = value;
      named = name.toLowerCase();
      const answer = value ? answerTo(decodeReferences(value)) : null;
      if (answer == null) continue;
      const until = start + whole.length - assigned.length;
      written += `${tag.slice(copied, until)}="${escapeHtml(answer)}"`;
      copied = start + whole.length;
    }
    return written + tag.slice(copied);
  });
}

/**
 * The opening tag of any element, or what may only look as if it holds one: a
 * comment. A backslash makes text of the tag behind it. Made anew for each
 * caller, as `htmlAddressTag` is.
 */
const htmlOpeningTag = () =>
  new RegExp(
    `<!--[\\s\\S]*?-->|(?<!\\\\)<[a-z][a-z0-9-]*(?=[\\s/>])${ATTRIBUTES}\\s*/?>`,
    'gi',
  );

/**
 * Take attributes out of an opening tag, each with its value, and leave every
 * other character of the tag as it is written.
 *
 * @param {string} tag - As `htmlOpeningTag` finds one.
 * @param {(found: {element: string, name: string, value: string}) => boolean}
 *   drops - Whether this one goes. `name` is in lower case and `value` has its
 *   entities decoded; an attribute without a value is not asked about.
 * @returns {string}
 */
function dropAttributes(tag, drops) {
  const opening = OPENING_ANY.exec(tag);
  if (!opening) return tag;
  const element = opening[1].toLowerCase();
  const attribute = new RegExp(ATTRIBUTE, 'y');
  attribute.lastIndex = opening[0].length;
  let written = '';
  let copied = 0;
  for (;;) {
    const start = attribute.lastIndex;
    const match = attribute.exec(tag);
    if (!match) break;
    const [whole, name, , double, single, bare] = match;
    const value = double ?? single ?? bare;
    if (value === undefined) continue;
    const found = { element, name: name.toLowerCase(), value };
    if (!drops({ ...found, value: decodeReferences(value) })) continue;
    written += tag.slice(copied, start);
    copied = start + whole.length;
  }
  return written + tag.slice(copied);
}

/**
 * Every link and image in a piece of HTML, in order.
 *
 * @param {string} html
 * @param {Object<string, string>} [elements] - As `mapHtmlAddresses` takes them.
 * @returns {Array<{element: string, attribute: string, address: string,
 *   tag: string, at: number, typed: string}>}
 */
function htmlAddresses(html, elements) {
  const found = [];
  const note = (address) => {
    found.push(address);
    return null;
  };
  mapHtmlAddresses(html, note, elements);
  return found;
}

/**
 * Every file that a piece of HTML shows or plays beside its images: first the
 * pictures of `PICTURED`, then what `MEDIA` plays, each in order.
 *
 * @param {string} html
 * @returns {ReturnType<typeof htmlAddresses>}
 */
function carriedAddresses(html) {
  return [...htmlAddresses(html, PICTURED), ...htmlAddresses(html, MEDIA)];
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
  FOLLOWED,
  MEDIA,
  PICTURED,
  PLAYED,
  SENT,
  carriedAddresses,
  dropAttributes,
  htmlAddresses,
  htmlAddressTag,
  htmlOpeningTag,
  isRelativeAddress,
  mapHtmlAddresses,
  mapSrcset,
  playerAddresses,
};
