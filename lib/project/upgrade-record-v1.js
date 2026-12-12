const { readManifest } = require('./managed-files');

/**
 * Upgrade code: delete this file and its registration line in
 * `cli/upgrade.js` from version 2.2.0 on. Nothing else may require it
 * (`test/project/upgrade-record-v1.test.js` holds that).
 *
 * Reads the record 2.0.0-beta.1 wrote, schema 1: one `version` for the whole
 * file and one hash per part, under `files` and `blocks`, and the hashes of
 * the starter's scripts under `scripts`, which 2.0.0 no longer manages and
 * which are left out here. Each part gets the file's version, the one thing
 * schema 1 knew, and its hash as both what was written and what last
 * shipped, so the first run after it reports a part as changed by the release
 * only when the release did change it since. The next run writes schema 2.
 *
 * @param {string} file
 * @returns {{ version: string|null, files: object, blocks: object }}
 */
module.exports = function readSchema1(file) {
  const manifest = readManifest(file, { sets: { blocks: 'path' } });
  const parts = (hashes) =>
    Object.fromEntries(
      Object.entries(hashes).map(([key, hash]) => [
        key,
        { version: manifest.version || '2.0.0-beta.1', hash, shipped: hash },
      ]),
    );
  return {
    version: manifest.version,
    files: parts(manifest.files),
    blocks: parts(manifest.blocks),
  };
};
