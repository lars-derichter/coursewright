/**
 * Where an export may write, and how it writes there.
 *
 * Every format goes through the same two steps. `validateExportDestination`
 * refuses a destination that is one of the export's own inputs: the TOC file
 * it read its list from, a course item, the style sample. A reused `-o` used
 * to replace a page or a recipe with the document built from it, and only the
 * markdown export checked even the TOC, by comparing spellings. The check is
 * on the path the filesystem would open (`realPathOf`), so a symlink or a
 * relative spelling cannot slip past it, and case-insensitive where the
 * default filesystem is (macOS, Windows): there `Toc.md` and `toc.md` are one
 * file. A case-sensitive volume on a Mac gets a refusal it did not strictly
 * need, which costs a different `-o`.
 *
 * `writeThroughTemp` then writes to a hidden sibling and renames it into
 * place only once the writer succeeded, so a pandoc run that fails half-way
 * leaves the previous export as it was instead of a truncated file.
 *
 * A file item's binary is not an input. An `-f md` study pack written to
 * `course/<module>/_files/pack.md`, behind a file item whose `file_ref` names
 * it, is the documented way to ship a pack, and the export only prints that
 * item's name.
 */

const fs = require('fs');
const path = require('path');

const { RefusalError } = require('../errors');
const { realPathOf } = require('../paths/contain');

/** Whether path comparison ignores case on this platform's default disk. */
function caseInsensitive(platform = process.platform) {
  return platform === 'darwin' || platform === 'win32';
}

/**
 * The key two paths compare by: the real path, lowercased where the
 * filesystem folds case.
 *
 * @param {string} p - Absolute or cwd-relative path.
 * @param {string} [platform]
 * @returns {string}
 */
function comparisonKey(p, platform) {
  const real = realPathOf(p);
  return caseInsensitive(platform) ? real.toLowerCase() : real;
}

/**
 * Refuse a destination that is one of the export's inputs, or a folder.
 *
 * @param {string} output - The destination, absolute or cwd-relative.
 * @param {Array<{path: string, what: string}>} inputs - Every file the export
 *   reads that a write must not land on. `what` names it in the refusal: "the
 *   TOC file", "a course item".
 * @param {object} [opts]
 * @param {string} [opts.platform] - Injection point for tests.
 * @returns {string} The destination, absolute.
 * @throws {RefusalError} When the destination is an input or a folder.
 */
function validateExportDestination(output, inputs, opts = {}) {
  const abs = path.resolve(output);
  let stat = null;
  try {
    stat = fs.statSync(abs);
  } catch {
    // Nothing there yet: the usual case.
  }
  if (stat && stat.isDirectory()) {
    throw new RefusalError(
      `${output} is a folder; pass -o a file name to write to.`,
    );
  }
  const key = comparisonKey(abs, opts.platform);
  for (const input of inputs) {
    if (!input || !input.path) continue;
    if (comparisonKey(input.path, opts.platform) === key) {
      const shown =
        path.relative(process.cwd(), path.resolve(input.path)) || input.path;
      throw new RefusalError(
        `That would overwrite ${input.what} ${shown}; pass -o to write elsewhere.`,
      );
    }
  }
  return abs;
}

/**
 * The hidden sibling an export writes to before it is renamed into place.
 * Same folder, so the rename never crosses a filesystem; same extension,
 * because pandoc reads the output format from it.
 *
 * @param {string} output - Absolute destination.
 * @returns {string}
 */
function tempSibling(output) {
  const dir = path.dirname(output);
  const ext = path.extname(output);
  const stem = path.basename(output, ext);
  return path.join(dir, `.${stem}.tmp-${process.pid}-${Date.now()}${ext}`);
}

/**
 * Create the destination's folder, let `write` produce the file at a
 * temporary sibling, and rename it into place once `write` resolves. On a
 * failure the temporary file is removed and the error passed on; whatever was
 * at the destination before is untouched.
 *
 * @param {string} output - Absolute destination.
 * @param {(tmp: string) => (void|Promise<void>)} write
 * @returns {Promise<void>}
 */
async function writeThroughTemp(output, write) {
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const tmp = tempSibling(output);
  try {
    await write(tmp);
    fs.renameSync(tmp, output);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

module.exports = {
  tempSibling,
  validateExportDestination,
  writeThroughTemp,
};
