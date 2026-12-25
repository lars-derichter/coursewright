/**
 * Upgrade code: delete this file and its registration line in
 * `lib/sync/gather.js` from version 2.2.0 on. Nothing else may require it
 * (`test/sync/legacy-markdown-hash.test.js` holds that).
 *
 * Up to 2.0.0-beta.1 a row recorded no `canvas_markdown_hash`, the fingerprint
 * that tells a page saved unchanged in Canvas's editor from an edited one. An
 * assignment or a discussion gains it for free, because its body is in the list
 * every run reads. A page's is not, and a page that has not moved is never
 * fetched, so its row would stay without one until the first save in the
 * editor, which is the save it is needed for. This has the first run that
 * writes read each such page once, and the plan records the hash.
 *
 * Without this module such a row is read as it was before: a save in the editor
 * is a change on Canvas once, and the row gains the hash when that is settled.
 *
 * @param {object} row - The sync state's row for a page that has not moved.
 * @returns {boolean} Whether the page has to be read all the same.
 */
module.exports = function lacksMarkdownHash(row) {
  return row.canvas_markdown_hash == null;
};
