const path = require('path');

const { htmlAddressTag, htmlAddresses } = require('../convert/html-addresses');
const { replaceInView } = require('../convert/link-resolver');
const { NOT_LOCAL, pathOf } = require('../paths/address');
const { maskCode, maskLiteral } = require('./mask');
const { replaceInlineLinks } = require('./references');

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
 * Whether the target of a link is a path from the root of a disk, in the
 * spelling of any system, or a `file:` address. A path from the root of the
 * website, `/plan.pdf`, looks the same and counts as well: nothing but the
 * website knows where that root is.
 *
 * @param {string} address - As the page has it, unescaped.
 * @returns {boolean}
 */
function isMachinePath(address) {
  const target = address.trim();
  if (/^file:/i.test(target)) return true;
  if (NOT_LOCAL.test(target)) return false;
  const file = pathOf(target);
  // `C:a.md` too, which `isAbsolute` takes for a path from a folder.
  return (
    path.posix.isAbsolute(file) ||
    path.win32.isAbsolute(file) ||
    /^[a-z]:/i.test(file)
  );
}

/** An address in angle brackets, which is a link by itself. */
const AUTOLINK = /<([a-z][a-z0-9+.-]{1,31}:[^\s<>]*)>/gi;

/** A text as markdown that prints as that text. */
const asText = (text) => text.replace(/[\\`*_~&[\]<>]/g, '\\$&');

/**
 * Leave the target out of every link of a page to a path of the machine: one in
 * markdown, one in angle brackets and an `<a href>`. A link by a reference is
 * inline by now (`inlineReferences`).
 *
 * @param {string} md
 * @param {string} page - The path of the page under `course/`, posix.
 * @param {{ page: string, address: string }[]} [found] - Collects them.
 * @returns {string}
 */
function unlinkMachinePaths(md, page, found) {
  const isFound = (address) => {
    if (!isMachinePath(address)) return false;
    found?.push({ page, address });
    return true;
  };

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

  return replaceInView(
    out,
    maskCode(out),
    htmlAddressTag({ a: 'href' }),
    (tag) =>
      htmlAddresses(tag).some(({ address }) => isFound(address)) ? '<a>' : tag,
  );
}

/**
 * A line for each link `unlinkMachinePaths` found, once for one address on one
 * page, worded as that of an image that is left out (`PageImages`).
 *
 * @param {{ page: string, address: string }[]} found
 * @param {Map<string, string>} titles - Path under `course/` to the title of
 *   the page.
 * @returns {string[]} Without a control character of the page's in them.
 */
function machineLinkLines(found, titles) {
  const lines = found.map(({ page, address }) =>
    (
      `Left out the target of a link on the page "${titles.get(page) ?? `course/${page}`}": ` +
      `${address}. A path from the root of a disk or of the website leads nowhere from a document, so the link is plain text.`
    )
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, ''),
  );
  return [...new Set(lines)];
}

module.exports = { isMachinePath, machineLinkLines, unlinkMachinePaths };
