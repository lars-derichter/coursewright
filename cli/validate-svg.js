const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const {
  linkedPicture,
  machineNote,
  machinePath,
} = require('../lib/convert/svg-links');
const { toPosixPath } = require('../lib/paths/posix');

const placeOf = (own) =>
  own.fromRoot ? 'a path on your computer' : 'a path that leads out of course/';

const SHOWN_NOWHERE =
  'What is there is shown nowhere, not on the website, on Canvas or in an export';
const ADVICE = 'Embed the picture in the SVG, or save the drawing as a PNG.';

/**
 * What to say of a path a drawing links to, by the element it stands on: what
 * becomes of it, and what to do about it.
 */
function adviceFor(element) {
  if (element === '?xml-stylesheet') {
    return [
      'No reader of the course gets that style sheet',
      'Put its rules in a `<style>` in the drawing, or take the line out.',
    ];
  }
  if (element === 'a') {
    return [
      'It is a link to click, which opens nothing for a reader',
      'Link to an address on the web, or take the link out.',
    ];
  }
  if (element === 'image' || element === 'feImage') {
    return [SHOWN_NOWHERE, ADVICE];
  }
  return [
    SHOWN_NOWHERE,
    'Put what it links to in the drawing itself, or save the drawing as a PNG.',
  ];
}

/** The most a compressed drawing may hold, unpacked: no drawing is this long. */
const MOST_UNPACKED = 64 * 1024 * 1024;

/**
 * The text of a drawing, unpacked where it is compressed (an `.svgz`, or an
 * `.svg` that is one all the same), or null for a file that cannot be read.
 */
function readDrawing(file) {
  try {
    const bytes = fs.readFileSync(file);
    const packed = bytes[0] === 0x1f && bytes[1] === 0x8b;
    return (
      packed
        ? zlib.gunzipSync(bytes, { maxOutputLength: MOST_UNPACKED })
        : bytes
    ).toString('utf8');
  } catch {
    return null;
  }
}

/**
 * What `validate` says of an SVG under `course/` that links to a picture
 * instead of holding it, or that holds a path of the author's own in a note of
 * the program that drew it: one warning per drawing, and a path of the
 * author's own first, since that one is published along with it.
 *
 * Every `.svg` and `.svgz` counts, whether a page shows it or not: a sync
 * uploads it as a file item, and one that nothing shows today is shown
 * tomorrow. A symbolic link is left out, because the file it leads to has its
 * own turn.
 *
 * @param {string} courseDir - Absolute path to the course directory.
 * @returns {string[]}
 */
function svgWarnings(courseDir) {
  const entries = fs
    .readdirSync(courseDir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.svgz?$/i.test(entry.name))
    .map((entry) =>
      toPosixPath(
        path.relative(courseDir, path.join(entry.parentPath, entry.name)),
      ),
    )
    .filter((file) => !file.split('/').some((part) => part.startsWith('.')))
    .sort();

  const warnings = [];
  for (const file of entries) {
    const svg = readDrawing(path.join(courseDir, file));
    if (svg === null) continue;
    const own = machinePath(svg, file);
    if (own) {
      const [becomes, advice] = adviceFor(own.element);
      warnings.push(
        `${file}: the drawing links to ${own.address}, ${placeOf(own)}. ${becomes}, and the path is published with the drawing. ${advice}`,
      );
      continue;
    }
    const note = machineNote(svg, file);
    if (note) {
      warnings.push(
        `${file}: the drawing names ${note.address} in ${note.where}, ${placeOf(note)}. It is published with the drawing, on the website, on Canvas and in a Word export. Save the drawing without the notes of the program that drew it, in Inkscape as "Plain SVG", or take that path out.`,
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
