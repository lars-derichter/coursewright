const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

/**
 * Whether a path is on a network share, `\\server\share\…`. Not the `\\?\` that
 * Windows puts before a long path of any kind.
 *
 * @param {string} file - Absolute path.
 */
function isOnShare(file) {
  return /^[\\/]{2}[^\\/?]/.test(file);
}

/**
 * The images one export may embed: the path of each in the project,
 * `course/01-intro/_files/a.png`, to its absolute path.
 *
 * The pages reach pandoc as text, with an image under its path in the project,
 * and a page can spell such a path as well, in a reference definition the
 * exporter does not read for one. By the path alone the two are the same, and
 * the page got an image that the website does not show there. So the exporter
 * writes `mark` before a path (`embedImage` in ./preprocess.js), and
 * page-content.lua takes an image for the exporter's by that. It is drawn anew
 * for every export, which leaves a page nothing to copy.
 */
class PageImages extends Map {
  mark = `export-${crypto.randomBytes(8).toString('hex')}/`;

  /**
   * The same list with a copy in `folder` for each image on a network share.
   *
   * Pandoc reads a path that starts with two slashes, of either kind, as a web
   * address without its `http:`, and asks a server of that name for the image.
   * One that is not there is left out of the list, or it would still ask.
   *
   * @param {string} folder - Made when there is something to put in it.
   * @returns {PageImages} This one, when no image is on a share.
   */
  withoutShares(folder) {
    if (![...this.values()].some(isOnShare)) return this;
    fs.mkdirSync(folder, { recursive: true });
    const local = new PageImages();
    local.mark = this.mark;
    for (const [name, file] of this) {
      if (!isOnShare(file)) {
        local.set(name, file);
        continue;
      }
      // The extension is all pandoc reads in the name of the file.
      const copy = path.join(folder, `${local.size}${path.extname(name)}`);
      try {
        fs.copyFileSync(file, copy);
      } catch {
        continue;
      }
      local.set(name, copy);
    }
    return local;
  }
}

module.exports = { PageImages, isOnShare };
