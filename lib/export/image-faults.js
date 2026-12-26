const crypto = require('crypto');
const fs = require('fs');
const { visible } = require('../visible-text');

/**
 * Pandoc hands Typst a copy of each image, under the SHA-1 of its bytes as a
 * name. An error of Typst's then names a file no author has ever seen.
 */
const COPY = /\b([0-9a-f]{40})\.\w+/g;

/**
 * What an error says, in one line: all of it up to the line with the place in
 * the source. Typst gives some reasons over more lines than one, that of a JPEG
 * that ends too soon for instance, with the closing parenthesis on the last.
 */
function reasonOf(error) {
  const [said, place] = error.split(/\r?\n *┌─/, 2);
  if (place === undefined) return error.split(/\r?\n/, 1)[0];
  return said.replace(/\s*\n\s*(?=\))/g, '').replace(/\s*\n\s*/g, ' ');
}

/**
 * An error's reason without the place Typst looked for a file an SVG links
 * by a relative path: pandoc's copy of the drawing, in the export's temporary
 * folder, which is gone by the time anyone reads the line.
 */
const withoutSearchPath = (reason) =>
  reason.replace(/, searched at .*(?=\)$)/, '');

/**
 * The name of the list the filter keeps of the images it fetched for a PDF,
 * beside the list of the course's own (`fetched` in ./page-content.lua). Typst
 * has such an image under the same kind of name, and no file of the course has
 * its bytes, so this list is what says which address it was, and on which page.
 */
const FETCHED_LIST = 'fetched-images.txt';

/**
 * That list, read: three lines an image, the SHA-1 of its bytes, the title of
 * its page and its address.
 *
 * @param {string} list
 * @returns {Map<string, { page: string, address: string }[]>} By hash. The
 *   same bytes can come from more than one address.
 */
function fetchedImages(list) {
  const byHash = new Map();
  const lines = list.split('\n');
  for (let i = 0; i + 2 < lines.length; i += 3) {
    const [hash, page, address] = lines.slice(i, i + 3);
    // The list of a run that stopped as it wrote one.
    if (!address) continue;
    const known = byHash.get(hash) ?? [];
    if (!known.some((one) => one.page === page && one.address === address)) {
      byHash.set(hash, [...known, { page, address }]);
    }
  }
  return byHash;
}

/**
 * The images that Typst's errors are about.
 *
 * @param {string} output - What pandoc wrote to stderr, Typst's errors in it.
 * @param {Map<string, string>} images - The images the pages embed, path in
 *   the project to absolute path.
 * @param {Map<string, { page: string, address: string }[]>} [fetched] - The
 *   images from the web, by hash (`fetchedImages`).
 * @returns {{ names: string[], fetched: { page: string, address: string }[],
 *   reason: string }[]} For each error that names the copy of one: the files
 *   of the course with those bytes, which can be more than one, the images
 *   from the web with them, and the reason in one line.
 */
function imageFaults(output, images, fetched = new Map()) {
  const faults = output
    .split(/^error: /m)
    .slice(1)
    .map((error) => ({
      hashes: [...error.matchAll(COPY)].map(([, hash]) => hash),
      reason: withoutSearchPath(reasonOf(error)),
    }))
    .filter(({ hashes }) => hashes.length > 0);
  if (faults.length === 0) return [];

  const byHash = new Map();
  for (const [name, file] of images) {
    let bytes;
    try {
      bytes = fs.readFileSync(file);
    } catch {
      // Not there, so not what Typst had.
      continue;
    }
    const hash = crypto.createHash('sha1').update(bytes).digest('hex');
    byHash.set(hash, [...(byHash.get(hash) ?? []), name]);
  }
  return faults
    .map(({ hashes, reason }) => ({
      names: [...new Set(hashes.flatMap((hash) => byHash.get(hash) ?? []))],
      fetched: [...new Set(hashes)].flatMap((hash) => fetched.get(hash) ?? []),
      reason,
    }))
    .filter((fault) => fault.names.length > 0 || fault.fetched.length > 0);
}

/** What to do about an image, by what Typst has against it. */
function advice(reason) {
  if (reason.startsWith('failed to load linked image')) {
    return (
      'A PDF does not show an image that an SVG only links to, and neither ' +
      'does the website. Embed it in the SVG, or save the drawing as a PNG.'
    );
  }
  // A BMP or a TIFF is the format its name says, and Typst reads neither.
  if (reason.startsWith('unknown image format')) {
    return 'A PDF takes no image of this kind: save it as a PNG or a JPEG.';
  }
  return 'Save it again in the format its name says.';
}

/**
 * What to do about an image from the web: the file is not the author's to save
 * again.
 */
const FETCHED_ADVICE =
  'Put a copy that a PDF takes in the course and link that, or leave the ' +
  'image out.';

/**
 * The same for the author: which file, or which address on which page, what
 * Typst has against it, and what to do about it.
 *
 * @param {string} output
 * @param {Map<string, string>} images
 * @param {Map<string, { page: string, address: string }[]>} [fetched]
 * @returns {string} One line per error, or nothing.
 */
function describeImageFaults(output, images, fetched) {
  return imageFaults(output, images, fetched)
    .flatMap(({ names, fetched: fromWeb, reason }) => [
      ...(names.length > 0
        ? [
            `Typst cannot use the image ${visible(names.join(', '))}: ${reason}. ${advice(reason)}`,
          ]
        : []),
      ...fromWeb.map(
        ({ page, address }) =>
          `Typst cannot use the image ${visible(address)}` +
          `${page ? ` of the page "${visible(page)}"` : ''}: ${reason}. ${FETCHED_ADVICE}`,
      ),
    ])
    .join('\n');
}

module.exports = {
  FETCHED_LIST,
  describeImageFaults,
  fetchedImages,
  imageFaults,
};
