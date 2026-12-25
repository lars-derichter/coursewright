const crypto = require('crypto');
const fs = require('fs');

/**
 * Pandoc hands Typst a copy of each image, under the SHA-1 of its bytes as a
 * name. An error of Typst's then names a file no author has ever seen.
 */
const COPY = /\b([0-9a-f]{40})\.\w+/g;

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
      reason: error.split(/\r?\n/, 1)[0],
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
        `Typst cannot use the image ${names.join(', ')}: ${reason}. ` +
        'Save it again in the format its name says.',
    )
    .join('\n');
}

module.exports = { describeImageFaults, imageFaults };
