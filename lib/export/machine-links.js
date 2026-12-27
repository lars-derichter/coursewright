const path = require('path');

const {
  dropAttributes,
  htmlAddressTag,
  htmlOpeningTag,
  mapHtmlAddresses,
  mapSrcset,
} = require('../convert/html-addresses');
const { replaceInView } = require('../convert/link-resolver');
const { NOT_LOCAL, pathOf } = require('../paths/address');
const { maskCode, maskLiteral } = require('./mask');
const { replaceInlineLinks, unlinkTags } = require('./references');

/**
 * The links of a page to a path of the author's own machine, for the three
 * formats of the export: each keeps the text of such a link and leaves its
 * target out, because the path has the name of the author's folders in it and
 * leads nowhere from a document. The export says so, a line for each.
 *
 * To take this back, take out this file, the call of `unlinkMachinePaths` in
 * ./preprocess.js and in ./plain-markdown.js, and `warnMachineLinks` in
 * cli/export.js.
 */

/**
 * What a target of a link is that leads nowhere from a document, or null:
 *
 * - `disk`: a `file:` address, or a path that only a disk has, with a drive
 *   letter (`C:\\notes.md`, `C:notes.md`) or from a backslash (`\\\\server\\a`).
 * - `root`: an address that starts with one slash, `/Users/you/notes.md` or
 *   `/plan.pdf`. The first is a path from the root of a disk and the second a
 *   file or a page from the root of the website, and nothing in the address
 *   says which: only the website knows where its root is.
 *
 * The root itself, `/`, is neither. It holds no name of a folder, and on the
 * website it is the home page, which is a page that only the website has:
 * what a link to one becomes is the rule of ../convert/site-only-links.js.
 *
 * @param {string} address - As the page has it, unescaped.
 * @returns {'disk'|'root'|null}
 */
function machineKind(address) {
  const target = address.trim();
  if (/^file:/i.test(target)) return 'disk';
  if (NOT_LOCAL.test(target)) return null;
  const file = pathOf(target);
  // `C:a.md` too, which `isAbsolute` takes for a path from a folder.
  if (/^(?:[a-z]:|\\)/i.test(file)) return 'disk';
  return path.posix.isAbsolute(file) && file !== '/' ? 'root' : null;
}

/**
 * Whether the target of a link is one this module takes out: a path of a disk,
 * in the spelling of any system, a `file:` address, or an address from the
 * root of the website, which looks the same as a path from the root of a disk.
 *
 * @param {string} address - As the page has it, unescaped.
 * @returns {boolean}
 */
const isMachinePath = (address) => machineKind(address) !== null;

/** An address in angle brackets, which is a link by itself. */
const AUTOLINK = /<([a-z][a-z0-9+.-]{1,31}:[^\s<>]*)>/gi;

/** A text as markdown that prints as that text. */
const asText = (text) => text.replace(/[\\`*_~&[\]<>]/g, '\\$&');

/** The attributes of HTML that hold one address, on whatever element. */
const ADDRESSED = new Set([
  'action',
  'background',
  'cite',
  'codebase',
  'data',
  'formaction',
  'href',
  'longdesc',
  'manifest',
  'poster',
  'src',
  'xlink:href',
]);

/** An address in a style, as `url(…)`, in quotes or bare. */
const STYLE_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi;

/**
 * The addresses an attribute of HTML holds: one, the several of a `srcset` or
 * of a `ping`, or those in the `url()` of a `style`. None for any other.
 */
function addressesOf(name, value) {
  if (ADDRESSED.has(name)) return [value];
  if (name === 'ping') return value.split(/\s+/).filter(Boolean);
  if (name === 'style') {
    return [...value.matchAll(STYLE_URL)].map(
      ([, double, single, bare]) => double ?? single ?? bare,
    );
  }
  const several = [];
  if (name === 'srcset') {
    mapSrcset(value, (address) => {
      several.push(address);
      return null;
    });
  }
  return several;
}

/**
 * Leave the target out of every link of a page to a path of the machine: one in
 * markdown, one in angle brackets and an `<a href>`. A link by a reference is
 * inline by now (`inlineReferences`).
 *
 * @param {string} md
 * @param {string} page - The path of the page under `course/`, posix.
 * @param {{ page: string, address: string, isPlayer?: boolean,
 *   element?: string, name?: string }[]} [found] - Collects them, an attribute
 *   that went by its `name` and its `element`.
 * @param {Object<string, string>} [elements] - The elements of HTML to look at,
 *   with the attribute of each that holds its address.
 * @param {object} [options]
 * @param {boolean} [options.everyTag] - For a format that keeps the tags of a
 *   page as they are: take the tags off an `<a href>`, whole, and every other
 *   attribute with such a path in it out of its tag, a `poster`, the `data` of
 *   an `<object>`, a `ping`, a `background`, a `srcset` or a `style` with it in
 *   a `url()`.
 * @returns {string}
 */
function unlinkMachinePaths(
  md,
  page,
  found,
  elements = { a: 'href' },
  { everyTag = false } = {},
) {
  const isFound = (address, more) => {
    if (!isMachinePath(address)) return false;
    found?.push({ page, address, ...more });
    return true;
  };
  const isPlayer = { isPlayer: true };

  const inline = replaceInlineLinks(md, ({ image, text, dest }) =>
    !image && isFound(dest) ? text : undefined,
  );

  const literal = maskLiteral(inline);
  let out = '';
  let last = 0;
  for (const { 0: link, 1: address, index } of maskCode(inline).matchAll(
    AUTOLINK,
  )) {
    // In a block of HTML, which the mask makes blank, it is a tag, and behind
    // a backslash it is text.
    if (literal[index] === ' ' || inline[index - 1] === '\\') continue;
    if (!isFound(address)) continue;
    out += inline.slice(last, index) + asText(address);
    last = index + link.length;
  }
  out += inline.slice(last);
  // An `<a>` with nothing to it shows as typed in a file that is read as text.
  if (everyTag) out = unlinkTags(out, (address) => isFound(address));

  out = replaceInView(out, maskCode(out), htmlAddressTag(elements), (tag) => {
    let own = tag;
    mapHtmlAddresses(
      tag,
      ({ element, address }) => {
        if (isFound(address, element !== 'a' && isPlayer)) {
          own = `<${element}>`;
        }
        return null;
      },
      elements,
    );
    return own;
  });
  if (!everyTag) return out;

  return replaceInView(out, maskCode(out), htmlOpeningTag(), (tag) =>
    tag.startsWith('<!--')
      ? tag
      : dropAttributes(tag, ({ element, name, value }) => {
          const own = addressesOf(name, value).filter(isMachinePath);
          for (const address of own) isFound(address, { element, name });
          return own.length > 0;
        }),
  );
}

/** Why each kind leads nowhere, for the line about it. */
const REASONS = {
  disk: 'A path on a computer leads nowhere from a document',
  root: 'An address from the root of the website, or of a disk, leads nowhere from a document',
};

/**
 * A line for each address `unlinkMachinePaths` found, once for one address on one
 * page, worded as that of an image that is left out (`PageImages`). It says
 * what the address is by its kind, and never calls an address that may be one
 * of the website a path of a computer.
 *
 * @param {{ page: string, address: string, isPlayer?: boolean }[]} found
 * @param {Map<string, string>} titles - Path under `course/` to the title of
 *   the page.
 * @returns {string[]} Without a control character of the page's in them.
 */
function machineLinkLines(found, titles) {
  const lines = found.map(({ page, address, isPlayer, element, name }) => {
    const what = name
      ? `attribute \`${name}\` of \`<${element}>\``
      : isPlayer
        ? 'address of a player'
        : 'target of a link';
    const isLink = !name && !isPlayer;
    return (
      (
        `Left out the ${what} on the page "${titles.get(page) ?? `course/${page}`}": ` +
        `${address}. ${REASONS[machineKind(address) ?? 'root']}${isLink ? ', so the link is plain text' : ''}.`
      )
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    );
  });
  return [...new Set(lines)];
}

module.exports = { isMachinePath, machineLinkLines, unlinkMachinePaths };
