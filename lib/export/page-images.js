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
   * The images a page names that the export does not embed, because they are
   * no file of the course by a relative path: the page, by its path under
   * `course/`, and the address as the page has it. `rewriteImagePaths` and
   * `rewriteHtmlImages` in ./preprocess.js fill it. An image they do not parse
   * is left out by page-content.lua, which says its own line.
   *
   * @type {{ page: string, address: string }[]}
   */
  leftOut = [];

  /**
   * A line for each of `leftOut`, as page-content.lua words its own.
   *
   * @param {Map<string, string>} titles - Path under `course/` to the title of
   *   the page, which is what the filter knows a page by.
   * @returns {string[]} Without a control character of the page's in them.
   */
  leftOutLines(titles) {
    return this.leftOut.map(({ page, address }) =>
      (
        `Left out an image of the page "${titles.get(page) ?? `course/${page}`}": ` +
        `${address}. It is not a file of the course the page links by a relative path.`
      )
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f-\u009f]/g, ''),
    );
  }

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
    local.leftOut = this.leftOut;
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
