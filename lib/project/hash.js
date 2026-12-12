const crypto = require('crypto');
const fs = require('fs');

/**
 * The two content hashes the engine records, one for text and one for bytes.
 *
 * The sync state keeps them as fingerprints (`lib/sync/fingerprint.js` builds
 * the per-item ones on top of these), the managed-file records keep them for
 * the files `npx coursewright skills install` and `upgrade` ship
 * (`lib/project/managed-files.js`), and `npx coursewright validate` compares a
 * binary against a recorded one. One definition, so a hash means the same
 * thing in all of them.
 *
 * The two are separate functions rather than one with a flag because picking
 * the wrong one is a silent-corruption bug rather than an error: normalising a
 * PNG rewrites bytes in the middle of it and yields a hash for a file that
 * does not exist.
 */

/** sha256 in the hex form every record stores. */
function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/**
 * The only two differences allowed to pass without counting as an edit: a
 * leading UTF-8 BOM, which some editors add and drop on their own, and the line
 * ending, which a Windows checkout rewrites wholesale.
 *
 * Nothing else. Trailing whitespace and the final newline are deliberately left
 * alone: an author who added or removed a trailing newline edited their file,
 * and a hash that hid it would leave the two sides quietly out of step — the
 * file would read as unchanged and the edit would never reach Canvas.
 */
function normaliseText(text) {
  let out = text == null ? '' : String(text);
  if (out.charCodeAt(0) === 0xfeff) out = out.slice(1);
  return out.replace(/\r\n?/g, '\n');
}

/**
 * The hash of a **text**: sha256 of it with line endings normalised and a
 * leading BOM stripped, nothing else touched. It is also what turns the
 * canonical Canvas payload in `lib/sync/fingerprint.js` into a `canvas_hash`:
 * one hash function, two baselines.
 *
 * The engine needs it after it writes a file: it has the exact bytes it just
 * wrote, and re-reading the file to fingerprint them would open a window for an
 * editor's autosave to land in between, leaving a row that describes a file the
 * engine never produced.
 *
 * A nullish input hashes as the empty string, matching how an absent body is
 * read everywhere else.
 *
 * @param {string} text
 * @returns {string} sha256 hex of the normalised text.
 */
function hashText(text) {
  return sha256Hex(normaliseText(text));
}

/**
 * The hash of a **binary** file: its raw bytes, exactly as they sit on disk,
 * with none of the text normalisation above.
 *
 * For the embedded assets in `_files/`. A 0x0d byte inside a PNG, a PDF or a zip
 * is data, not a line ending, and rewriting it would produce a fingerprint no
 * uploaded file ever matches.
 *
 * @param {string} filePath
 * @returns {string} sha256 hex of the raw bytes.
 */
function hashBinaryFile(filePath) {
  return hashBinaryBytes(fs.readFileSync(filePath));
}

/**
 * `hashBinaryFile` over bytes the caller already holds: the ones a push has
 * just uploaded, which a second read of the file might no longer match.
 *
 * @param {Buffer} bytes
 * @returns {string} sha256 hex of the raw bytes.
 */
function hashBinaryBytes(bytes) {
  return sha256Hex(bytes);
}

module.exports = { hashBinaryBytes, hashBinaryFile, hashText };
