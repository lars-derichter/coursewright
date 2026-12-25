const fs = require('fs');
const path = require('path');

const { linkedPicture, machinePath } = require('../lib/convert/svg-links');
const { toPosixPath } = require('../lib/paths/posix');

const ADVICE = 'Embed the picture in the SVG, or save the drawing as a PNG.';

/**
 * What `validate` says of an SVG under `course/` that links to a picture
 * instead of holding it: one warning per drawing, and the path of the author's
 * own first, since that one is published along with it.
 *
 * Every `.svg` counts, whether a page shows it or not: a sync uploads it as a
 * file item, and one that nothing shows today is shown tomorrow. A symbolic
 * link is left out, because the file it leads to has its own turn.
 *
 * @param {string} courseDir - Absolute path to the course directory.
 * @returns {string[]}
 */
function svgWarnings(courseDir) {
  const entries = fs
    .readdirSync(courseDir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.svg$/i.test(entry.name))
    .map((entry) =>
      toPosixPath(
        path.relative(courseDir, path.join(entry.parentPath, entry.name)),
      ),
    )
    .filter((file) => !file.split('/').some((part) => part.startsWith('.')))
    .sort();

  const warnings = [];
  for (const file of entries) {
    let svg;
    try {
      svg = fs.readFileSync(path.join(courseDir, file), 'utf8');
    } catch {
      continue;
    }
    const own = machinePath(svg, file);
    if (own) {
      const what = own.fromRoot
        ? 'a path on your computer'
        : 'a path that leads out of course/';
      warnings.push(
        `${file}: the drawing links to ${own.address}, ${what}. What is there is shown nowhere, not on the website, on Canvas or in an export, and the path is published with the drawing. ${ADVICE}`,
      );
      continue;
    }
    const linked = linkedPicture(svg);
    if (linked) {
      warnings.push(
        `${file}: the drawing links to the picture ${linked} instead of holding it. The website, Canvas and a Word export leave its place empty, and a PDF export stops at the drawing. ${ADVICE}`,
      );
    }
  }
  return warnings;
}

module.exports = { svgWarnings };
