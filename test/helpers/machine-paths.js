const fs = require('fs');
const zlib = require('zlib');

/**
 * Looks for a folder of this machine in a document an export wrote, for the
 * tests that hold an export to naming none.
 */

/** Every way a document could spell a folder, in lower case. */
function spellings(folder) {
  const real = fs.existsSync(folder) ? fs.realpathSync.native(folder) : folder;
  const slashed = [folder, real].map((dir) => dir.replace(/\\/g, '/'));
  return new Set(
    slashed
      .flatMap((dir) => [
        dir,
        dir.replace(/\//g, '\\'),
        dir.replace(/\//g, '\\\\'),
      ])
      .map((dir) => dir.toLowerCase()),
  );
}

/** Text with the entities of XML and the percent escapes of a URL undone. */
function unescaped(text) {
  return text
    .replace(/&#(\d+);/g, (m, code) => String.fromCodePoint(code))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/(?:%[0-9a-f]{2})+/gi, (escapes) => {
      try {
        return decodeURIComponent(escapes);
      } catch {
        return escapes;
      }
    });
}

/** Text without its white space: a page breaks a long path over lines. */
const tight = (text) => text.replace(/\s+/g, '');

/**
 * The first place where one of `folders` stands in `data`, with some of what
 * is around it, or null: in either spelling of the separators, in any case, as
 * UTF-8 or as the UTF-16 a PDF uses for some of its text, and broken over
 * lines as the text of a page is.
 *
 * @param {Buffer} data
 * @param {string[]} folders - Absolute paths, or the start of a folder's name.
 * @returns {string|null}
 */
function machinePath(data, folders) {
  const wanted = folders.flatMap((folder) => [...spellings(folder)]);
  const raw = data.toString('utf8');
  for (const [text, spelled] of [
    [raw, wanted],
    [unescaped(raw), wanted],
    [raw.replace(/\0/g, ''), wanted],
    [tight(raw), wanted.map(tight)],
  ]) {
    const lower = text.toLowerCase();
    for (const spelling of spelled) {
      const at = lower.indexOf(spelling);
      if (at !== -1) {
        return text.slice(Math.max(0, at - 20), at + spelling.length + 60);
      }
    }
  }
  return null;
}

/**
 * What a PDF holds, as name to bytes: the file as it is, and each compressed
 * stream inflated, where the objects of the document are. That is its
 * metadata, its outline and the addresses of its links, and not the text on
 * its pages: Typst writes that as the numbers of glyphs in a font, which only
 * a program that reads PDF turns back into letters (`pdftotext`).
 *
 * @param {Buffer} pdf
 * @returns {Map<string, Buffer>}
 */
function pdfParts(pdf) {
  const parts = new Map([['the file', pdf]]);
  const text = pdf.toString('latin1');
  for (const { index, 0: open } of text.matchAll(/(?<!end)stream\r?\n/g)) {
    const start = index + open.length;
    const end = text.indexOf('endstream', start);
    try {
      parts.set(
        `the stream at ${start}`,
        zlib.inflateSync(pdf.subarray(start, end)),
      );
    } catch {
      // Not compressed this way, and then read with the file.
    }
  }
  return parts;
}

module.exports = { machinePath, pdfParts };
