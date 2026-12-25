const path = require('path');

const { decodeSourceEntities } = require('./entities');

/**
 * What a drawing links to instead of holding: `<image href="/Users/you/a.png">`
 * and its like, in an SVG file.
 *
 * No reader of the course sees what is at such an address. A browser loads
 * nothing for an SVG shown as an image, so the website and Canvas leave the
 * place empty, as Word does, and Typst stops at it. The address itself goes
 * along with the file wherever that is published, and one that starts with the
 * author's own folders has their name in it.
 *
 * page-content.lua in lib/export/ asks the same of a drawing it puts in a Word
 * document (`machine_path`), and test/helpers/svg-links.js holds the two to one
 * list of answers.
 */

/** An `href`, with a namespace or without, up to its opening quote. */
const HREF = /(?<=\s)(?:[\w.-]+:)?href\s*=\s*(["'])/g;

/** The elements that show the picture they link to. */
const PICTURES = new Set(['image', 'feImage']);

/** A path on a disk that is an address of nothing else: `C:\`, `file:`. */
const ON_DISK = /^(?:\\|[a-z]:[\\/]|file:)/i;

/**
 * Whether a path from a file of the course leads out of `course/`.
 *
 * @param {string} address - As in an SVG, so with `%20` for a space.
 * @param {string} file - The path of the file under `course/`, posix.
 */
function leavesCourse(address, file) {
  let target = address.replace(/[?#].*$/s, '');
  try {
    target = decodeURIComponent(target);
  } catch {
    // A malformed escape is read as it stands.
  }
  const resolved = path.posix.join(
    path.posix.dirname(file),
    target.replace(/\\/g, '/'),
  );
  return resolved === '..' || resolved.startsWith('../');
}

/**
 * The addresses in an SVG, each with the element it stands on. Not those of a
 * picture the drawing holds (`data:`) or of a part of itself (`#gradient`).
 */
function* addressesIn(svg) {
  const text = svg.replace(/<!--[\s\S]*?-->/g, '');
  HREF.lastIndex = 0;
  for (let match; (match = HREF.exec(text));) {
    const start = HREF.lastIndex;
    const end = text.indexOf(match[1], start);
    if (end === -1) return;
    HREF.lastIndex = end;
    // Before the rest of it is read: a picture is megabytes long.
    if (/^\s*(?:data:|#)/i.test(text.slice(start, Math.min(end, start + 99)))) {
      continue;
    }
    // In a tag, and not in the text of the drawing.
    const open = text.lastIndexOf('<', match.index);
    const before = text.slice(open, match.index);
    if (open === -1) continue;
    if (before.replace(/"[^"]*"|'[^']*'/g, '').includes('>')) continue;
    const address = decodeSourceEntities(text.slice(start, end)).trim();
    if (address === '') continue;
    const element = /^<(?:[\w.-]+:)?([\w.-]+)/.exec(before)?.[1] ?? '';
    yield { element, address };
  }
}

/**
 * The first address of an SVG that is a path of the author's own: from the root
 * of a disk, a `file:` address, or one that leads out of `course/`. An `<a>` is
 * a link to click, where `/about` is a page of the website.
 *
 * @param {string} svg
 * @param {string} file - The path of the SVG under `course/`, posix.
 * @returns {{address: string, fromRoot: boolean}|null}
 */
function machinePath(svg, file) {
  for (const { element, address } of addressesIn(svg)) {
    if (element === 'a' && !ON_DISK.test(address)) continue;
    if (ON_DISK.test(address) || /^\/(?!\/)/.test(address)) {
      return { address, fromRoot: true };
    }
    if (/^(?:\/\/|[a-z][a-z0-9+.-]*:)/i.test(address)) continue;
    if (leavesCourse(address, file)) return { address, fromRoot: false };
  }
  return null;
}

/**
 * The first picture an SVG links to rather than holds, whatever its address.
 *
 * @param {string} svg
 * @returns {string|null}
 */
function linkedPicture(svg) {
  for (const { element, address } of addressesIn(svg)) {
    if (PICTURES.has(element)) return address;
  }
  return null;
}

module.exports = { linkedPicture, machinePath };
