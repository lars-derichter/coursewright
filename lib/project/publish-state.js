/**
 * The publish state of an item and of a module as the course's own files say
 * it: the `published` key of a markdown item's frontmatter, and
 * `customProps.published` in a folder's `_category_.json`
 * (`lib/project/category-file.js`).
 */

/**
 * What a `published` value says: true, false, or null for a key that is not
 * there. Anything but the two booleans is no answer, so it reads as absent.
 *
 * @param {object} [data] - Parsed frontmatter, or the `customProps`.
 * @returns {boolean|null}
 */
function publishedValue(data) {
  const value = data ? data.published : undefined;
  return typeof value === 'boolean' ? value : null;
}

/**
 * Whether Canvas still has the last word on the publish state of something: it
 * is there, and the sync state has not recorded whether it is published. The
 * next `sync` or `pull` writes the state Canvas has over what the files say
 * (`planPublishState` in `lib/sync/plan.js`).
 *
 * @param {object|null} syncFile - As `readSyncFile` returns it.
 * @param {string} key - A module's folder, or an item's path under `course/`.
 * @returns {boolean} False for what the sync state does not know, which is not
 *   on Canvas yet.
 */
function awaitsCanvasState(syncFile, key) {
  const entry = key.includes('/')
    ? syncFile?.items.get(key)
    : syncFile?.modules.get(key);
  if (!entry) return false;
  if (!key.includes('/') && entry.canvas_module_id == null) return false;
  return typeof entry.published !== 'boolean';
}

module.exports = { awaitsCanvasState, publishedValue };
