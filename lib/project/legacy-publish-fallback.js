/**
 * Upgrade code: delete this file and its registration line in
 * `lib/project/visibility.js` from version 2.2.0 on. Nothing else may require it
 * (`test/project/legacy-publish-fallback.test.js` holds that).
 *
 * Up to 2.0.0-beta.1 a file without a `published` key was a page like any other
 * on the website and in the exports, whatever Canvas had. Read as unpublished,
 * nearly every page of such a course would leave its website with the update.
 * So a missing key says nothing until a sync has taken the publish state from
 * Canvas, which writes the key into the files and records it: module by module,
 * for a sync of some of them with `-m`.
 *
 * Without this module a course that comes from such a version has to run
 * `npx coursewright sync` once before it builds its site again.
 *
 * @param {object|null} state - As `readSyncFile` returns it.
 * @param {string} folder - A module's folder.
 * @param {string|null} itemPath - An item in it, or null for the module itself.
 * @returns {boolean} Whether its publish state was not taken from Canvas yet. An
 *   item the sync state does not know goes by its module: in one that was synced
 *   it is new, and in one that was not it can have been there all along. A
 *   module the sync state does not know goes by the course in the same way: it
 *   is new once every module on Canvas has its state recorded, and until then
 *   it can be one that was on the website all along and never pushed.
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
