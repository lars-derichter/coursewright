const crypto = require('crypto');
const fs = require('fs');

/**
 * The content hashes the engine records: one for a text the engine reads as
 * one, one for a file that travels as bytes, and one for bytes alone.
 *
 * The sync state keeps them as fingerprints (`lib/sync/fingerprint.js` builds
 * the per-item ones on top of these), the managed-file records keep them for
 * the files `npx coursewright skills install` and `upgrade` ship
 * (`lib/project/managed-files.js`), and `npx coursewright validate` finds the
 * identical copies in a course with one of them. One definition, so a hash means the
 * same thing in all of them.
 *
 * They are separate functions rather than one with a flag because picking the
 * wrong one is a silent-corruption bug rather than an error: normalising a PNG
 * rewrites bytes in the middle of it and yields a hash for a file that does
 * not exist.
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
 * with none of the text normalisation above. A 0x0d byte inside a PNG, a PDF or
 * a zip is data, not a line ending.
 *
 * @param {string} filePath
 * @returns {string} sha256 hex of the raw bytes.
 */
function hashBinaryFile(filePath) {
  return hashBinaryBytes(fs.readFileSync(filePath));
}

/**
 * `hashBinaryFile` over bytes the caller already holds.
 *
 * @param {Buffer} bytes
 * @returns {string} sha256 hex of the raw bytes.
 */
function hashBinaryBytes(bytes) {
  return sha256Hex(bytes);
}

const CR = 0x0d;
const CRLF = /\r\n/g;

/**
 * The hash of a file that syncs as a **file**: a bare item, the binary behind a
 * file item, an embedded image. Its bytes go to Canvas as they are, but a text
 * among them (an SVG, a `.csv`, an HTML page) is hashed with CRLF folded to LF,
 * since a Windows checkout and many tools rewrite the one into the other and
 * git calls the result unchanged.
 *
 * A file with a NUL byte in it is binary, which is the test git makes. Git
 * looks at the first 8,000 bytes and this at all of them: a PDF can open with
 * more text than that, and taking it for one would move a hash that a course
 * already has on record. For the same reason nothing but CRLF is folded, so
 * the hash of an LF file is the sha256 of its bytes. A BOM counts.
 *
 * Fed in chunks, so a push can hash the Blob it uploads without holding it.
 *
 * @returns {{update: function(Uint8Array): void, digest: function(): string}}
 */
function createAssetHash() {
  const raw = crypto.createHash('sha256');
  let folded = crypto.createHash('sha256');
  // A CR that ended a chunk, held back until the next byte is known.
  let pendingCr = false;

  return {
    update(chunk) {
      const bytes = Buffer.from(
        chunk.buffer,
        chunk.byteOffset,
        chunk.byteLength,
      );
      raw.update(bytes);
      if (!folded || bytes.length === 0) return;
      if (bytes.includes(0)) {
        folded = null;
        return;
      }
      const endsInCr = bytes[bytes.length - 1] === CR;
      const text =
        (pendingCr ? '\r' : '') +
        bytes.toString('latin1', 0, bytes.length - (endsInCr ? 1 : 0));
      folded.update(text.replace(CRLF, '\n'), 'latin1');
      pendingCr = endsInCr;
    },
    digest() {
      if (!folded) return raw.digest('hex');
      if (pendingCr) folded.update('\r', 'latin1');
      return folded.digest('hex');
    },
  };
}

/** How much of a file `hashAssetFile` reads at a time. */
const PIECE = 1 << 20;

/**
 * `createAssetHash` over a file on disk, read a piece at a time. Handed over
 * whole, a text file is one string while its line endings are folded, and
 * Node.js has none longer than 512 MiB: a larger `.csv` could not be hashed at
 * all, and with it no run could read the course.
 *
 * @param {string} filePath
 * @returns {string} sha256 hex.
 */
function hashAssetFile(filePath) {
  const hash = createAssetHash();
  const piece = Buffer.allocUnsafe(PIECE);
  const file = fs.openSync(filePath, 'r');
  try {
    for (;;) {
      const read = fs.readSync(file, piece, 0, PIECE, null);
      if (read === 0) break;
      hash.update(piece.subarray(0, read));
    }
  } finally {
    fs.closeSync(file);
  }
  return hash.digest();
}

/**
 * `createAssetHash` over a Blob, read as a stream so a large file is never held
 * whole. A push hashes the very Blob it then uploads (`writeFileContent` in
 * `lib/sync/apply.js`), and one `fs.openAsBlob` made refuses to be read once
 * its file has changed, so the hash is of the bytes sent or it throws.
 *
 * @param {Blob} blob
 * @returns {Promise<string>} sha256 hex.
 */
async function hashAssetBlob(blob) {
  const hash = createAssetHash();
  for await (const chunk of blob.stream()) hash.update(chunk);
  return hash.digest();
}

module.exports = {
  createAssetHash,
  hashAssetBlob,
  hashAssetFile,
  hashBinaryBytes,
  hashBinaryFile,
  hashText,
  normaliseText,
};
