const path = require('path');

const { decodeSourceEntities } = require('./entities');
const { mapSrcset } = require('./html-addresses');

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

/**
 * An `href`, with a namespace or without, or an attribute that holds addresses
 * as well: a `srcset`, or what an `<animate>` or a `<set>` makes of an `href`.
 * Up to its opening quote.
 */
const ADDRESSED =
  /(?<=\s)((?:[\w.-]+:)?href|srcset|from|to|values)\s*=\s*(["'])/g;

/** The attributes among them that are no `href`. */
const LISTED = /^(?:srcset|from|to|values)$/;

/** The elements that show the picture they link to. */
const PICTURES = new Set(['image', 'feImage']);

/** A path on a disk that is an address of nothing else: `C:\`, `file:`. */
const ON_DISK = /^(?:\\|[a-z]:[\\/]|file:)/i;

/** A path into the folder of a user or a disk, which no website has as a page. */
const IN_A_HOME = /^\/(?:Users|home|Volumes)\/[^/]+\/[^/]/;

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

/** Each address by itself in the value of an attribute, entities decoded. */
function addressesOf(name, value) {
  if (name === 'values') return value.split(';');
  if (name !== 'srcset') return [value];
  const several = [];
  mapSrcset(value, (address) => {
    several.push(address);
    return null;
  });
  return several;
}

/**
 * The addresses in an SVG, each with the element it stands on. Not those of a
 * picture the drawing holds (`data:`) or of a part of itself (`#gradient`).
 */
function* addressesIn(svg) {
  const text = svg.replace(/<!--[\s\S]*?-->/g, '');
  ADDRESSED.lastIndex = 0;
  for (let match; (match = ADDRESSED.exec(text));) {
    const [, name, quote] = match;
    const start = ADDRESSED.lastIndex;
    const end = text.indexOf(quote, start);
    if (end === -1) return;
    ADDRESSED.lastIndex = end;
    // Before the rest of it is read: a picture is megabytes long.
    const isListed = LISTED.test(name);
    const opening = text.slice(start, Math.min(end, start + 99));
    if (!isListed && /^\s*(?:data:|#)/i.test(opening)) continue;
    // In a tag, and not in the text of the drawing.
    const open = text.lastIndexOf('<', match.index);
    const before = text.slice(open, match.index);
    if (open === -1) continue;
    if (before.replace(/"[^"]*"|'[^']*'/g, '').includes('>')) continue;
    // The name of a processing instruction keeps its `?`: `?xml-stylesheet`.
    const named = /^<(\??)(?:[\w.-]+:)?([\w.-]+)/.exec(before);
    const element = named ? named[1] + named[2] : '';
    const value = decodeSourceEntities(text.slice(start, end));
    for (const written of addressesOf(name, value)) {
      const address = written.trim();
      if (address !== '') yield { element, address, isListed };
    }
  }
}

/**
 * The first address of an SVG that is a path of the author's own: from the root
 * of a disk, a `file:` address, or one that leads out of `course/`. An `<a>` is
 * a link to click, where `/about` is a page of the website and `/Users/you/a` is
 * not.
 *
 * @param {string} svg
 * @param {string} file - The path of the SVG under `course/`, posix.
 * @returns {{address: string, fromRoot: boolean, element: string}|null} With
 *   the name of the element it stands on, `?xml-stylesheet` for a style sheet.
 */
function machinePath(svg, file) {
  for (const { element, address, isListed } of addressesIn(svg)) {
    if (isListed) {
      const own = ownPath(address, file);
      if (own) return { ...own, element };
      continue;
    }
    if (element === 'a' && !ON_DISK.test(address) && !IN_A_HOME.test(address)) {
      continue;
    }
    if (ON_DISK.test(address) || /^\/(?!\/)/.test(address)) {
      return { address, fromRoot: true, element };
    }
    if (/^(?:\/\/|[a-z][a-z0-9+.-]*:)/i.test(address)) continue;
    if (leavesCourse(address, file)) {
      return { address, fromRoot: false, element };
    }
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
  for (const { element, address, isListed } of addressesIn(svg)) {
    if (PICTURES.has(element) && !isListed) return address;
  }
  return null;
}

/**
 * A path from the root of a disk as a program writes one down: `C:\`, a share,
 * `file:`, or `/Users/you/…`. Two folders deep, since a lone `/a` in an
 * attribute is more often a label than a path.
 */
const FROM_ROOT = /^(?:\\\\|[a-z]:[\\/]|file:|\/[^/\s]+\/[^/\s])/i;

/** The attributes beside `href` that hold an address and nothing else. */
const ADDRESS_ATTRIBUTE = /^(?:xml:base|src|data)$/i;

/**
 * What an address outside an `href` is to its author: a path from the root of a
 * disk, one that leads out of `course/`, or null for neither. What an
 * animation goes through can be anything, a colour or a number.
 */
function ownPath(address, file) {
  if (FROM_ROOT.test(address)) return { address, fromRoot: true };
  if (/^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(address)) return null;
  return leavesCourse(address, file) ? { address, fromRoot: false } : null;
}

/** An attribute and its value, which may be a picture of megabytes. */
const ATTRIBUTE =
  /(?<=\s)([\w.-]+(?::[\w.-]+)?)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** The address in each `url()` of a style sheet, and in an `@import "…"`. */
const CSS_ADDRESS =
  /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)|@import\s*(?:"([^"]*)"|'([^']*)')/gi;

/** The style sheets a drawing holds, each `<style>` with its contents. */
const STYLE_ELEMENT =
  /<(?:[\w.-]+:)?style(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?style\s*>/gi;

/**
 * The first such path in the document type of a drawing, which stands before
 * its first element: `<!DOCTYPE svg [<!ENTITY x SYSTEM "/Users/you/a.svg">]>`.
 * Every quoted text there counts, so also an entity with the folder alone.
 */
function ownInDocumentType(text, file) {
  const start = text.search(/<(?:!DOCTYPE\s|[a-z])/i);
  if (start === -1 || text[start + 1] !== '!') return null;
  let inBrackets = false;
  for (const [part, double, single] of text
    .slice(start)
    .matchAll(/"([^"]*)"|'([^']*)'|[[\]>]/g)) {
    if (part === '>' && !inBrackets) return null;
    if (part === '[' || part === ']') inBrackets = part === '[';
    const raw = double ?? single ?? '';
    const address = raw.length > 8192 ? '' : decodeSourceEntities(raw).trim();
    const own = ownPath(address, file);
    if (own) return { ...own, where: 'its document type (`<!DOCTYPE …>`)' };
  }
  return null;
}

/**
 * The first address of a style sheet that is such a path, and where it is. A
 * style may stand in an attribute of its own, as in `fill="url(…)"`.
 */
function ownInStyle(css, file, whose = 'of its styles') {
  for (const [found, ...quoted] of css.matchAll(CSS_ADDRESS)) {
    const own = ownPath(quoted.find((text) => text !== undefined).trim(), file);
    if (!own) continue;
    const form = found.startsWith('@') ? 'an `@import`' : 'a `url()`';
    return { ...own, where: `${form} ${whose}` };
  }
  return null;
}

/**
 * A path from the root of a disk in a run of words, as a program notes where a
 * file was: `file:`, `C:\\`, a share, or the folder of a user or a disk. Not
 * the same letters in an address on the web, or behind a `..`.
 */
const PATH_IN_WORDS =
  /(?<![\w/.:\\-])(?:file:\/|[a-z]:[\\/](?!\/)|\\\\[\w.-]+\\|\/(?:Users|home|Volumes)\/[^/\s<>"'`]+\/)[^\s<>"'`]+/i;

/** What a drawing says of itself, where a program keeps its notes in words. */
const METADATA = /<((?:[\w.-]+:)?metadata)(?:\s[^>]*)?>([\s\S]*?)<\/\1\s*>/gi;

/** The first such path in a run of words, without the full stop behind it. */
function ownInWords(words, where) {
  const address = PATH_IN_WORDS.exec(words)?.[0].replace(/[.,;:)\]]+$/, '');
  return address ? { address, fromRoot: true, where } : null;
}

/**
 * The first path of the author's own that a drawing holds outside an `href`:
 * in a note of the program that drew it, as Inkscape keeps where a linked
 * picture was (`sodipodi:absref`) and where the last export went
 * (`inkscape:export-filename`), in an entity of its document type, or in a
 * `url()` or an `@import` of its styles, or in words: in what it says of
 * itself in `<metadata>` and in a comment. Nothing shows what is there. The path
 * goes along with the file all the same.
 *
 * A path that leads out of `course/` counts where an address stands, so not in
 * a note or in words.
 *
 * Only `validate` asks this. An export says nothing of it.
 *
 * @param {string} svg
 * @param {string} file - The path of the SVG under `course/`, posix.
 * @returns {{address: string, fromRoot: boolean, where: string}|null} The path,
 *   and where it stands, in words for a warning.
 */
function machineNote(svg, file) {
  const text = svg.replace(/<!--[\s\S]*?-->/g, '');
  const declared = ownInDocumentType(text, file);
  if (declared) return declared;
  ATTRIBUTE.lastIndex = 0;
  for (let match; (match = ATTRIBUTE.exec(text));) {
    const [, name, double, single] = match;
    const raw = double ?? single;
    // `machinePath` has the addresses, and no path is this long.
    if (/(?:^|:)href$/i.test(name) || raw.length > 8192) continue;
    const value = decodeSourceEntities(raw).trim();
    const isAddress =
      !LISTED.test(name) &&
      (FROM_ROOT.test(value) || ADDRESS_ATTRIBUTE.test(name));
    const own = isAddress && ownPath(value, file);
    const note = own
      ? { ...own, where: `\`${name}\`` }
      : ownInStyle(
          value,
          file,
          name === 'style' ? undefined : `in \`${name}\``,
        );
    if (!note) continue;
    // In a tag, and not in the text of the drawing.
    const open = text.lastIndexOf('<', match.index);
    if (open === -1) continue;
    const before = text.slice(open, match.index);
    if (before.replace(/"[^"]*"|'[^']*'/g, '').includes('>')) continue;
    return note;
  }
  for (const [, css] of text.matchAll(STYLE_ELEMENT)) {
    const note = ownInStyle(decodeSourceEntities(css), file);
    if (note) return note;
  }
  for (const [, , notes] of text.matchAll(METADATA)) {
    const words = decodeSourceEntities(notes.replace(/<[^>]*>/g, ' '));
    const note = ownInWords(words, 'its `<metadata>`');
    if (note) return note;
  }
  for (const [, words] of svg.matchAll(/<!--([\s\S]*?)-->/g)) {
    const note = ownInWords(words, 'a comment');
    if (note) return note;
  }
  return null;
}

module.exports = { linkedPicture, machineNote, machinePath };
