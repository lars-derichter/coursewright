const path = require('path');

/**
 * The name Canvas gave a file when a run moved it: `canvas_name` on its row.
 *
 * A run moves a file to the folder its path here has when a new one needs its
 * place. A file the sync knows nothing of can hold the name there, and Canvas
 * then gives the moved one a name that is free: `diagram-1.png` for
 * `diagram.png` (measured on 25 December 2026). An upload under the name the
 * file has here would go over that other file and leave this one behind. So
 * every row on the file keeps the name it got, and what asks whether a file on
 * Canvas is called as a binary here asks this module.
 *
 * Two file items that trade their binaries are another case: each file has the
 * name the other goes to, so the first gets a number until the run deletes it.
 * A run that fails in between leaves it under that number, and nobody else has
 * the name it wants. So its rows say `aside` beside the name, and the next
 * upload gives the file its own name first (`uploadTarget` in
 * `lib/sync/apply.js`).
 *
 * Pure, as the planner asks it too.
 */

/** Whether a name is another with a number behind its stem. */
function isNumbered(name, wanted) {
  const ext = path.posix.extname(wanted);
  const stem = ext ? wanted.slice(0, -ext.length) : wanted;
  return (
    name.startsWith(`${stem}-`) &&
    name.endsWith(ext) &&
    /^-\d+$/.test(name.slice(stem.length, name.length - ext.length))
  );
}

/**
 * Whether a file on Canvas is called as the binary at `ref`: by its name, or by
 * the one Canvas made of that name on a move. Not by the latter once the binary
 * has another name here, since it goes up under that.
 *
 * @param {string|null|undefined} name - Its `display_name`.
 * @param {string} ref - The path of the binary.
 * @param {string|null|undefined} given - `canvas_name` of its row.
 */
function isCalledAs(name, ref, given) {
  const wanted = path.posix.basename(ref);
  if (name == null) return false;
  return name === wanted || (name === given && isNumbered(name, wanted));
}

/** Every row of a state on the Canvas file with this id. */
function rowsOn(state, fileId) {
  const wanted = String(fileId);
  const items = Object.values(state?.modules ?? {}).flatMap((module) =>
    Object.values(module?.items ?? {}).filter(
      (row) => row?.canvas_type === 'file' && String(row.canvas_id) === wanted,
    ),
  );
  const files = Object.values(state?.files ?? {}).filter(
    (row) => row && String(row.canvas_file_id) === wanted,
  );
  return [...files, ...items];
}

/** The name Canvas gave this file on a move, or undefined. */
function givenName(state, fileId) {
  return rowsOn(state, fileId).find((row) => row.canvas_name)?.canvas_name;
}

/** Whether this file has that name only until a trade is through. */
function isAside(state, fileId) {
  return rowsOn(state, fileId).some((row) => row.aside === true);
}

/** Keep it on the rows of a file, or take it off with null. */
function setGivenName(rows, name, { aside = false } = {}) {
  for (const row of rows) {
    if (name) row.canvas_name = name;
    else delete row.canvas_name;
    if (name && aside) row.aside = true;
    else delete row.aside;
  }
}

/**
 * The files that a run left under such a name, each with the path of its row: of
 * the file item, or of the file itself where only a page has it.
 *
 * @param {object} state
 * @param {(fileId: any) => string|undefined} [nameOn] - The name a file has on
 *   Canvas as far as the run read it: one that somebody renamed there since is
 *   not under the number any more.
 * @returns {Array<{path: string, fileId: string|number, name: string}>}
 */
function filesAside(state, nameOn = () => undefined) {
  const items = Object.values(state?.modules ?? {})
    .flatMap((module) => Object.entries(module?.items ?? {}))
    .map(([at, row]) => [at, row, row?.canvas_id]);
  const files = Object.entries(state?.files ?? {}).map(([at, row]) => [
    at,
    row,
    row?.canvas_file_id,
  ]);
  const found = new Map();
  for (const [at, row, fileId] of [...items, ...files]) {
    if (!row?.aside || !row.canvas_name || found.has(String(fileId))) continue;
    // Its bytes are in another file, and this one is deleted.
    if (row.next_file != null && String(row.next_file) !== String(fileId)) {
      continue;
    }
    if ((nameOn(fileId) ?? row.canvas_name) !== row.canvas_name) continue;
    found.set(String(fileId), { path: at, fileId, name: row.canvas_name });
  }
  return [...found.values()];
}

module.exports = {
  filesAside,
  givenName,
  isAside,
  isCalledAs,
  rowsOn,
  setGivenName,
};
