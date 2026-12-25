/**
 * Upgrade code: delete this file and its registration line in
 * `lib/sync/state.js` from version 2.2.0 on. Nothing else may require it
 * (`test/sync/legacy-file-folders.test.js` holds that).
 *
 * Up to 2.0.0-beta.1 every embedded file of a module went into the one Canvas
 * folder named after the module, so of two files with one name in two of its
 * subfolders the last upload replaced the first. The page with the first one
 * has shown the wrong file since, and both rows say all is well.
 *
 * Such a pair is recognised by what that release would have done with it: two
 * rows without a `canvas_folder_id`, which it never wrote, in one module and
 * under one name, with different contents. Which of the two lost cannot be read
 * off the state, so each gets a hash no file has. Its page then reads as
 * changed, the next push uploads both, and `uploadTarget` in `lib/sync/apply.js`
 * keeps the one whose file it still is in place and gives the other a folder of
 * its own.
 *
 * @param {object} data - The parsed sync state, changed in place.
 */
const PREFIX = 'overwritten:';

module.exports = function markOverwrittenFiles(data) {
  const byUpload = new Map();
  for (const [ref, row] of Object.entries(data.files || {})) {
    if (!row || typeof row.sha256 !== 'string') continue;
    // A shared file has always had a folder that follows its path.
    if ('canvas_folder_id' in row || ref.startsWith('_files/')) continue;
    const parts = ref.split('/');
    const target = `${parts[0]}/${parts.at(-1)}`;
    byUpload.set(target, [...(byUpload.get(target) || []), row]);
  }
  for (const rows of byUpload.values()) {
    if (new Set(rows.map((row) => row.sha256)).size < 2) continue;
    for (const row of rows) {
      if (!row.sha256.startsWith(PREFIX)) row.sha256 = PREFIX + row.sha256;
    }
  }
};
