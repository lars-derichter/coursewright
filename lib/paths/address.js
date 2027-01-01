const path = require('path');

/**
 * An address on a page as a path: what is left of it on disk, and how a path is
 * spelled as one. The website build decodes `%20` and takes the query and the
 * place in the page off before it looks for a file, so everything here that
 * resolves an address does the same.
 */

/**
 * A URL with a scheme, a protocol-relative one or a bare anchor: none of them
 * names a file of the course. The one rule for it, asked by everything that
 * looks for the file behind an address. A letter and a colon is a drive on
 * Windows and no scheme.
 */
const NOT_LOCAL = /^(?:[a-z][a-z0-9+.-]+:|\/\/|#)/i;

/**
 * The path part of a local URL as the filesystem reads it: query and anchor
 * off, `%20` a space. A `%` escape that does not decode is kept as written.
 */
function pathOf(url) {
  const pathname = url.split(/[?#]/)[0];
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

/**
 * `pathOf` for who looks for the file on this disk. A backslash in an address is
 * a letter of a name to the machine that builds the website, and Windows opens a
 * folder for it. No name there can hold one, so there it is left as the escape
 * it is in the browser, `_files%5Ca.png`, which names no file.
 *
 * @param {string} url
 * @param {string} [separator] - Of the system.
 */
function diskPathOf(url, separator = path.sep) {
  const file = pathOf(url);
  return separator === '\\' ? file.replace(/\\/g, '%5C') : file;
}

/** What to say behind the name of a missing file whose address has a backslash. */
const backslashNote = (address) =>
  address.includes('\\')
    ? ' (a backslash is part of a name in an address, on every system: write / between folders)'
    : '';

/** Whether an address has a `%` escape in its path that does not decode. */
function isMalformed(address) {
  try {
    decodeURIComponent(address.split(/[?#]/)[0]);
    return false;
  } catch {
    return true;
  }
}

/**
 * What `validate` and the build say of one, behind the name of the page.
 *
 * @param {string} address
 * @param {{ ofImages?: boolean }} [options] - Whether images alone have the
 *   address on the page, and no link.
 */
const malformedMessage = (address, { ofImages = false } = {}) =>
  `malformed ${ofImages ? 'image address' : 'link'} "${address}" (a % escape ` +
  'that does not decode; write the sign % itself as %25)';

/** The `#place` an address leads to in its page or file, or an empty string. */
function fragmentOf(url) {
  const at = url.indexOf('#');
  return at === -1 ? '' : url.slice(at);
}

/**
 * A path as an address in markdown that `pathOf` reads back as that path: the
 * characters that mean something else in one are escaped, and no other.
 */
function addressOf(filePath) {
  return filePath.replace(/[%?#<>\s]/g, encodeURIComponent);
}

module.exports = {
  NOT_LOCAL,
  addressOf,
  backslashNote,
  diskPathOf,
  fragmentOf,
  isMalformed,
  malformedMessage,
  pathOf,
};
