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
function lacksMarkdownHash(row) {
  return row.canvas_markdown_hash == null;
}

/** The types that have a body, and so such a hash. */
const WITH_BODY = new Set(['page', 'assignment', 'discussion']);

/**
 * What the author is told of it: how many pages this run read for their hash
 * alone, or that a run will, and which items somebody saved in Canvas while
 * their row had none. Whether a word in one of those changed cannot be told, so
 * each counts as changed there once.
 *
 * Asked right after the gather, since a run writes into the rows it reads.
 *
 * @param {object} gathered
 * @param {Array<{itemPath: string, entry: object}>} gathered.rows
 * @param {object[]} gathered.modules - The modules of the course on Canvas.
 * @param {boolean} gathered.recordHashes - Whether this run records the hashes.
 * @returns {Array<{line: string, changed?: string[]}>} What to say. A line with
 *   `changed` is about those of the items that the plan finds changed on Canvas,
 *   and is left out when it finds none.
 */
lacksMarkdownHash.note = ({ rows, modules, recordHashes }) => {
  const items = new Map(
    modules
      .flatMap((mod) => mod.items ?? [])
      .map((item) => [String(item.moduleItemId), item]),
  );
  let pages = 0;
  const saved = new Set();
  for (const { itemPath, entry } of rows) {
    const item = items.get(String(entry.module_item_id));
    if (!item || item.canvasHash == null) continue;
    if (!WITH_BODY.has(entry.canvas_type) || !lacksMarkdownHash(entry)) {
      continue;
    }
    if (item.canvasHash !== entry.canvas_hash) saved.add(itemPath);
    else if (
      entry.canvas_type === 'page' &&
      (!recordHashes || item.canvasMarkdownHash != null)
    ) {
      pages += 1;
    }
  }

  const notes = [];
  if (pages > 0) {
    const read =
      `${pages} page${pages === 1 ? '' : 's'} on Canvas to record what is in ` +
      `${pages === 1 ? 'it' : 'them'}. Later runs read only a page that changed.`;
    notes.push({
      line: recordHashes
        ? `This run read ${read}`
        : 'The next `sync`, `push` or `pull` of the whole course reads ' + read,
    });
  }
  if (saved.size > 0) {
    notes.push({
      line:
        'Saved in Canvas before the update, so counted as changed there ' +
        'once, also when no word in it changed:',
      changed: [...saved],
    });
  }
  return notes;
};

module.exports = lacksMarkdownHash;
