/**
 * Upgrade code: delete this file and its registration line in
 * `lib/sync/state.js` from version 2.2.0 on. Nothing else may require it
 * (`test/sync/legacy-last-sync.test.js` holds that).
 *
 * Up to 2.0.0-beta.1 every `sync`, `push` and `pull` stamped a top-level
 * `last_sync` into `.canvas-sync.json`, which nothing read; from 2.0.0 none
 * does. This drops the field from a state as it is loaded, so a file that
 * still has it loses it at the next save. Without this module such a file
 * loads all the same and keeps the field, as it keeps any field the loader
 * does not know.
 *
 * @param {object} data - The parsed sync state, changed in place.
 */
module.exports = function dropLastSync(data) {
  delete data.last_sync;
};
