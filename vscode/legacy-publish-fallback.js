/**
 * Upgrade code: delete this file and its registration line in `extension.js`
 * from version 2.2.0 on, together with `lib/project/legacy-publish-fallback.js`,
 * of which it is the copy the extension can load. Nothing else may require it
 * (`test/project/legacy-publish-fallback.test.js` holds that, and the two to
 * each other).
 *
 * Until a sync has taken the publish state from Canvas, a key that is not there
 * says nothing: the website and the exports still show the page, so the tree
 * does not mark it.
 *
 * @param {object|null} state - As `readSyncRows` in helpers.js returns it.
 * @param {string} folder - A module's folder.
 * @param {string|null} itemPath - An item in it, or null for the module itself.
 * @returns {boolean} Whether its publish state was not taken from Canvas yet.
 */
module.exports = function waitsForCanvas(state, folder, itemPath) {
  // An accented letter has two forms, and a row can have another than the disk.
  const find = (rows, name) =>
    rows?.get(name) ??
    [...(rows ?? [])].find(
      ([key]) => key.normalize() === name.normalize(),
    )?.[1];
  const row = itemPath === null ? undefined : find(state?.items, itemPath);
  const entry = row ?? find(state?.modules, folder);
  if (entry) return typeof entry.published !== 'boolean';
  const onCanvas = [...(state?.modules.values() ?? [])].filter(
    (module) => module.canvas_module_id != null,
  );
  return (
    onCanvas.length === 0 ||
    onCanvas.some((module) => typeof module.published !== 'boolean')
  );
};
