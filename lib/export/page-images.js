const crypto = require('crypto');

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
}

module.exports = { PageImages };
