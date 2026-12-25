const zlib = require('zlib');

/**
 * Read a zip archive with Node alone: what a DOCX is, on a system that may
 * have no `unzip` (Windows, Git for Windows included). Stored and deflated
 * entries, which is all Word and pandoc write; no encryption, no zip64.
 *
 * @param {Buffer} buf - The whole archive.
 * @returns {Map<string, Buffer>} Entry name to contents, in archive order.
 */
function readZip(buf) {
  // The end-of-central-directory record: 22 bytes and a comment, at the end.
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('not a zip archive');

  const entries = new Map();
  let at = buf.readUInt32LE(end + 16);
  for (let left = buf.readUInt16LE(end + 10); left > 0; left -= 1) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('damaged zip');
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    const header = buf.readUInt32LE(at + 42);
    // The local header repeats the name and has an extra field of its own.
    const start =
      header +
      30 +
      buf.readUInt16LE(header + 26) +
      buf.readUInt16LE(header + 28);
    const data = buf.subarray(start, start + size);
    if (method !== 0 && method !== 8) {
      throw new Error(`${name}: zip method ${method} is not supported`);
    }
    entries.set(name, method === 8 ? zlib.inflateRawSync(data) : data);
    at +=
      46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return entries;
}

module.exports = { readZip };
