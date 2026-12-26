const crypto = require('crypto');
const fs = require('fs');
const { visible } = require('../visible-text');

/**
 * Pandoc hands Typst a copy of each image, under the SHA-1 of its bytes as a
 * name. An error of Typst's then names a file no author has ever seen.
 */
const COPY = /\b([0-9a-f]{40})\.\w+/g;

/**
 * An error's first line without the place Typst looked for a file an SVG links
 * by a relative path: pandoc's copy of the drawing, in the export's temporary
 * folder, which is gone by the time anyone reads the line.
 */
const withoutSearchPath = (reason) =>
  reason.replace(/, searched at .*(?=\)$)/, '');

/**
 * The images of the course that Typst's errors are about.
 *
 * @param {string} output - What pandoc wrote to stderr, Typst's errors in it.
 * @param {Map<string, string>} images - The images the pages embed, path in
 *   the project to absolute path.
 * @returns {{ names: string[], reason: string }[]} For each error that names
 *   the copy of one: the files with those bytes, which can be more than one,
 *   and the error's first line.
 */
function imageFaults(output, images) {
  const faults = output
    .split(/^error: /m)
    .slice(1)
    .map((error) => ({
      hashes: [...error.matchAll(COPY)].map(([, hash]) => hash),
      reason: withoutSearchPath(error.split(/\r?\n/, 1)[0]),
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
      reason,
    }))
    .filter(({ names }) => names.length > 0);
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
 * The same for the author: which file, what Typst has against it, and what to
 * do about it.
 *
 * @param {string} output
 * @param {Map<string, string>} images
 * @returns {string} One line per error, or nothing.
 */
function describeImageFaults(output, images) {
  return imageFaults(output, images)
    .map(
      ({ names, reason }) =>
        `Typst cannot use the image ${visible(names.join(', '))}: ${reason}. ${advice(reason)}`,
    )
    .join('\n');
}

module.exports = { describeImageFaults, imageFaults };
