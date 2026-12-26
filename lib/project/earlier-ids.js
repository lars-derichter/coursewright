/**
 * The ids a Canvas file had before: `earlier_ids` on a row of the sync state.
 *
 * An upload of other bytes under a name Canvas holds gives the file a new id,
 * and Canvas answers the old one with the file from then on. A page can go on
 * naming the file by the old id, and Canvas serves a body that did with the new
 * one, so both ids are the same file to whoever asks what a page shows. The
 * state knew the new id alone.
 *
 * The list is on whatever names the file by id: a row of `files`, the row of a
 * file item, a mark in `left_files`. A file can have more than one of them, and
 * what one knows holds for the file, so everything here reads them all. A state
 * from before the field has none, and every id is then only itself.
 */

/** Each id a state names a Canvas file by, with the record that names it. */
function fileRecords(state) {
  const records = Object.values(state?.files ?? {}).map((row) => [
    row?.canvas_file_id,
    row,
  ]);
  for (const module of Object.values(state?.modules ?? {})) {
    for (const row of Object.values(module?.items ?? {})) {
      if (row?.canvas_type === 'file') records.push([row.canvas_id, row]);
    }
  }
  records.push(...Object.entries(state?.left_files ?? {}));
  return records.filter(([id]) => id != null);
}

/** Ids once each, the oldest first: Canvas numbers its files as they come. */
function inOrder(ids) {
  const once = new Map(ids.map((id) => [String(id), id]));
  return [...once.values()].sort((a, b) => {
    const [first, second] = [BigInt(a), BigInt(b)];
    return first < second ? -1 : first > second ? 1 : 0;
  });
}

/**
 * The ids that the file with this one had before, the oldest first.
 *
 * @param {object} state - The sync state.
 * @param {string|number|null} fileId
 * @returns {Array<string|number>}
 */
function earlierIdsOf(state, fileId) {
  const wanted = String(fileId);
  const ids = fileRecords(state)
    .filter(([id]) => String(id) === wanted)
    .flatMap(([, record]) => record?.earlier_ids ?? []);
  return inOrder(ids).filter((id) => String(id) !== wanted);
}

/**
 * Whether one of these ids, as pages name files by their address, is the file:
 * by the id it has or by one it had.
 *
 * @param {object} state
 * @param {Set<string>|undefined} named
 * @param {string|number} fileId
 * @param {Array<string|number>} [more] - Ids it had that no record says.
 */
function isNamed(state, named, fileId, more = []) {
  if (!named || named.size === 0) return false;
  const has = (id) => named.has(String(id));
  return has(fileId) || earlierIdsOf(state, fileId).some(has) || more.some(has);
}

/**
 * Every earlier id in a state against the id its file has now. One that is also
 * a record's own id is left out: that record says what it is.
 *
 * @returns {Map<string, string|number>}
 */
function currentIds(state) {
  const records = fileRecords(state);
  const own = new Set(records.map(([id]) => String(id)));
  const current = new Map();
  for (const [id, record] of records) {
    for (const earlier of record?.earlier_ids ?? []) {
      if (!own.has(String(earlier))) current.set(String(earlier), id);
    }
  }
  return current;
}

/**
 * The first id of every file that had more than one, against each id it had:
 * the one spelling of its address that no replacement changes.
 *
 * @returns {Map<string, string>}
 */
function firstIds(state) {
  const first = new Map();
  for (const [id, record] of fileRecords(state)) {
    if (!record?.earlier_ids?.length) continue;
    const ids = [...earlierIdsOf(state, id), id].map(String);
    for (const each of ids) first.set(each, ids[0]);
  }
  return first;
}

/** Write the ids a file had on a record of it, and no key where it had none. */
function setEarlierIds(record, ids) {
  const own = String(record.canvas_file_id ?? record.canvas_id);
  const earlier = inOrder(ids).filter((id) => String(id) !== own);
  if (earlier.length > 0) record.earlier_ids = earlier;
  else delete record.earlier_ids;
}

/** Add ids that the file with this one had to every record of it. */
function addEarlierIds(state, fileId, ids) {
  const all = [...earlierIdsOf(state, fileId), ...ids];
  for (const [id, record] of fileRecords(state)) {
    if (String(id) === String(fileId)) setEarlierIds(record, all);
  }
}

module.exports = {
  addEarlierIds,
  currentIds,
  earlierIdsOf,
  firstIds,
  isNamed,
  setEarlierIds,
};
