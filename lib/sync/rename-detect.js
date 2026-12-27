const { toPosixPath } = require('../paths/posix');
const { pairByKeys } = require('./pair-names');

/**
 * Rename detection, the way git does it: by content first, by name second, and
 * never by guess.
 *
 * The sync state keys every item by its path under `course/`, so a file that
 * moves has to be re-keyed or its Canvas ids are lost — and a lost id is not a
 * quiet failure. The base row would read as "deleted locally" and the new path
 * as "new locally", and the next run would offer to delete the Canvas object
 * and create a second copy of the same content beside it.
 *
 * Almost every rename in this project never reaches here at all: `renumber`,
 * `move-item`, `rename-item`, `movetomodule-item`, `move-module` and
 * `rename-module` each call `renamePath` and re-key the row as they go. This
 * module is for the rest — a file renamed by hand in Finder, a folder
 * reorganised in an editor, a branch merged with different numbering.
 *
 * Four steps, in order, and the order is the whole design:
 *
 * 1. **Exact.** A base path is missing locally and exactly one untracked local
 *    path holds a `localHash` equal to that row's stored `local_hash`. The
 *    content is identical, so there is nothing to decide: re-key silently.
 * 2. **The same file in a folder that moved.** No hash match, but the folder the
 *    file was in is one step 1 followed, and a file of that name, type and title
 *    is in it at its new place. It was edited where it is, as a file in a folder
 *    that did not move is, so this is re-keyed silently as well (`movedFolders`).
 *    Under another title it can be that file with a new title, or another file
 *    that got the name of a deleted one. Nothing in the state tells the two
 *    apart, since a row has one hash for the whole file. So that pair is probable
 *    as in step 3 (`movedFolder` on it), and is confirmed before either the
 *    object on Canvas goes to other contents or a second one is made beside it.
 *    A run that cannot ask follows the rest of the folder, after which nothing
 *    reads as moved. It leaves `rename_asked` on the row, and by that the next
 *    run pairs the row again with the one new file of its name and type.
 * 3. **Probable.** No hash match, but an untracked local path sits in the same
 *    directory and carries the same title. That is a file renamed *and* edited,
 *    which is a guess rather than a fact — so it is reported and confirmed,
 *    never applied on its own.
 * 4. **Neither.** A genuine delete and a genuine create, which the planner's
 *    truth table then handles and says out loud before anything destructive
 *    happens.
 *
 * **Ambiguity is refused rather than resolved.** Two untracked local files with
 * identical content genuinely are indistinguishable, and so are two base rows
 * with the same stored hash: nothing in the data says which moved where.
 * Guessing would hand one item another's Canvas ids, which is worse than the
 * delete-and-create the caller falls back to — that one at least announces
 * itself. So a hash, or a directory-plus-title, naming more than one candidate
 * on either side matches nothing at all.
 *
 * Pure: no filesystem, no network. The caller hands in the three sides already
 * gathered, and gets back a description of what moved.
 */

/**
 * The directory part of one of those POSIX paths; `''` for a bare filename.
 *
 * Step 3 is deliberately confined to a single directory: a title is a weak
 * signal, and two modules may well hold a "Summary" each. Step 1 has no such
 * limit, because a content hash is strong enough to follow a file into another
 * module.
 */
function directoryOf(itemPath) {
  const slash = itemPath.lastIndexOf('/');
  return slash === -1 ? '' : itemPath.slice(0, slash);
}

/** The last segment of one. */
function nameOf(itemPath) {
  return itemPath.slice(itemPath.lastIndexOf('/') + 1);
}

/**
 * A title as a comparison sees it: trimmed, and blank read as unknown.
 *
 * A missing title is never equal to another missing title. Two files that both
 * failed to declare one have told us nothing about each other, and matching
 * them on that shared silence is exactly the wrong guess.
 */
function comparableTitle(title) {
  return exactTitle(title)?.normalize() ?? null;
}

/** The same with its Unicode form left as it is, which is compared first. */
function exactTitle(title) {
  if (title == null) return null;
  const trimmed = String(title).trim();
  return trimmed === '' ? null : trimmed;
}

/** Group entries by a key, skipping the ones whose key is nullish or blank. */
function groupBy(entries, keyOf) {
  const groups = new Map();
  for (const entry of entries) {
    const key = keyOf(entry);
    if (key == null || key === '') continue;
    const bucket = groups.get(key);
    if (bucket) bucket.push(entry);
    else groups.set(key, [entry]);
  }
  return groups;
}

/**
 * The titles the Canvas side holds, indexed by the two identities a base row
 * can name it with: the module item, and the object behind it.
 *
 * Steps 2 and 3 read this, and only as a fallback. A base row written before
 * this version stores no `title`, and refusing to look further would turn every
 * pre-existing row into an undetectable rename.
 */
function indexCanvasTitles(canvasItems) {
  const titles = new Map();
  for (const item of canvasItems) {
    if (!item) continue;
    const title = exactTitle(item.title);
    if (title == null) continue;
    if (item.moduleItemId != null) {
      titles.set(`item:${item.moduleItemId}`, title);
    }
    if (item.canvasId != null && item.canvasType) {
      titles.set(`${item.canvasType}:${item.canvasId}`, title);
    }
  }
  return titles;
}

/**
 * The title a base row is known by: its own, or that of the Canvas item it
 * points at.
 *
 * @returns {string|null} null when neither side names one.
 */
function titleOfBaseRow(row, canvasTitles) {
  const own = exactTitle(row && row.title);
  if (own != null) return own;
  if (!row) return null;
  if (row.module_item_id != null) {
    const byItem = canvasTitles.get(`item:${row.module_item_id}`);
    if (byItem != null) return byItem;
  }
  if (row.canvas_id != null && row.canvas_type) {
    const byContent = canvasTitles.get(`${row.canvas_type}:${row.canvas_id}`);
    if (byContent != null) return byContent;
  }
  return null;
}

/**
 * Where the folders of the course went that were renamed or moved by hand, as
 * far as what step 1 followed tells.
 *
 * A folder went where the files directly in it did: nothing is left in it, the
 * course knew nothing in the new one yet, and every file that was followed is
 * there under the name it had. A text header is no such file, since its hash
 * covers its title and "Exercises" is one in many a module. Its own subfolder
 * did go with it, though, where the folder it is in is the same one or went the
 * same way. Anything less is a guess, and nothing is followed on a guess.
 *
 * @returns {Map<string, string>} The new place of each, by the old one.
 */
function movedFolders(renames, baseEntries, localEntries) {
  const isHeader = new Set(
    baseEntries
      .filter(({ row }) => row.canvas_type === 'sub_header')
      .map(({ itemPath }) => itemPath),
  );
  const foldersOf = (entries) =>
    new Set(entries.map(({ itemPath }) => directoryOf(itemPath)));
  const before = foldersOf(baseEntries);
  const now = foldersOf(localEntries);

  const folders = new Map();
  for (const folder of before) {
    if (now.has(folder)) continue;
    const files = renames.filter(
      ({ from }) => directoryOf(from) === folder && !isHeader.has(from),
    );
    const [place, ...others] = new Set(files.map(({ to }) => directoryOf(to)));
    if (place == null || others.length > 0 || before.has(place)) continue;
    if (files.some(({ from, to }) => nameOf(from) !== nameOf(to))) continue;
    folders.set(folder, place);
  }
  for (const { from, to } of renames) {
    if (!isHeader.has(from)) continue;
    const [around, aroundNow] = [directoryOf(from), directoryOf(to)];
    if (around === aroundNow || folders.get(around) === aroundNow) {
      folders.set(from, to);
    }
  }
  return folders;
}

/**
 * Work out which of the paths the base knows have merely moved.
 *
 * @param {object} sides
 * @param {Array<{itemPath: string, row: object}>} sides.base - Every item row
 *   the sync state holds, flattened across modules. Flat rather than per-module
 *   on purpose: a file dragged from one module folder to another is a rename
 *   like any other, and its hash follows it there.
 * @param {Array<{itemPath: string, title?: string, localHash?: string, canvasType?: string}>} sides.local -
 *   Every item in the working tree, likewise flattened.
 * @param {Array<{moduleItemId?: number, canvasType?: string, canvasId?: number, title?: string}>} [sides.canvas] -
 *   The Canvas items, read only to supply a title for a base row that stores
 *   none.
 * @returns {{renames: Array<{from: string, to: string, confidence: 'exact'|'probable', movedFolder?: boolean}>,
 *   unmatchedBase: string[], unmatchedLocal: string[]}}
 *   `renames` in detection order, every exact one before any probable one.
 *   `unmatchedBase` are paths the base knows that are gone from the tree and
 *   were not matched — genuine deletions. `unmatchedLocal` are paths in the
 *   tree the base has never seen and that were not matched — genuine additions.
 */
function detectRenames({ base = [], local = [], canvas = [] } = {}) {
  const baseEntries = base.map((entry) => ({
    itemPath: toPosixPath(entry.itemPath),
    row: entry.row || {},
  }));
  const localEntries = local.map((entry) => ({
    itemPath: toPosixPath(entry.itemPath),
    title: entry.title,
    localHash: entry.localHash,
    canvasType: entry.canvasType,
  }));

  const localPaths = new Set(localEntries.map((entry) => entry.itemPath));
  const basePaths = new Set(baseEntries.map((entry) => entry.itemPath));

  // The only two sets a rename can be drawn from. A base path that still has a
  // file, or a local path the base already knows, is where it always was.
  const missingBase = baseEntries.filter(
    (entry) => !localPaths.has(entry.itemPath),
  );
  const untrackedLocal = localEntries.filter(
    (entry) => !basePaths.has(entry.itemPath),
  );

  const renames = [];
  const matchedBase = new Set();
  const matchedLocal = new Set();

  // Step 1 — identical content, wherever it landed.
  const baseByHash = groupBy(missingBase, (entry) => entry.row.local_hash);
  const localByHash = groupBy(untrackedLocal, (entry) => entry.localHash);
  for (const [hash, candidates] of localByHash) {
    if (candidates.length !== 1) continue;
    const owners = baseByHash.get(hash);
    if (!owners || owners.length !== 1) continue;
    renames.push({
      from: owners[0].itemPath,
      to: candidates[0].itemPath,
      confidence: 'exact',
    });
    matchedBase.add(owners[0].itemPath);
    matchedLocal.add(candidates[0].itemPath);
  }

  // Step 2 — the same name in a folder that moved: edited where it is.
  const canvasTitles = indexCanvasTitles(canvas);
  const folders = movedFolders(renames, baseEntries, localEntries);
  const untrackedAt = new Map(
    untrackedLocal
      .filter((entry) => !matchedLocal.has(entry.itemPath))
      .map((entry) => [entry.itemPath, entry]),
  );
  // The ones of this step that are to be confirmed, behind every exact one.
  const asked = [];
  for (const { itemPath, row } of missingBase) {
    const folder = folders.get(directoryOf(itemPath));
    if (folder == null || matchedBase.has(itemPath)) continue;
    const there = untrackedAt.get(`${folder}/${nameOf(itemPath)}`);
    if (!there || matchedLocal.has(there.itemPath)) continue;
    // A row of `state.files` has no type and is followed on its bytes alone.
    if (!row.canvas_type || there.canvasType !== row.canvas_type) continue;
    // A text header is its folder, which went there with what is in it.
    const title = comparableTitle(titleOfBaseRow(row, canvasTitles));
    const isSame =
      folders.get(itemPath) === there.itemPath ||
      (title != null && title === comparableTitle(there.title));
    (isSame ? renames : asked).push({
      from: itemPath,
      to: there.itemPath,
      confidence: isSame ? 'exact' : 'probable',
      ...(isSame ? {} : { movedFolder: true }),
    });
    matchedBase.add(itemPath);
    matchedLocal.add(there.itemPath);
  }
  // A run that could not ask re-keyed what it was sure of, and with that the
  // folder is known at its new place and no longer reads as moved. The row it
  // asked about says so (`rename_asked`), and the question stays while one file
  // of its name and type has no row. Two of them, or two such rows of one name,
  // and nothing says which is whose.
  const askedKey = (itemPath, type) => `${type}\0${nameOf(itemPath)}`;
  const askedBefore = groupBy(
    missingBase.filter(
      ({ itemPath, row }) =>
        row.rename_asked === true &&
        row.canvas_type &&
        !matchedBase.has(itemPath),
    ),
    ({ itemPath, row }) => askedKey(itemPath, row.canvas_type),
  );
  const unclaimed = groupBy(
    untrackedLocal.filter(
      ({ itemPath, canvasType }) => canvasType && !matchedLocal.has(itemPath),
    ),
    ({ itemPath, canvasType }) => askedKey(itemPath, canvasType),
  );
  for (const [key, rows] of askedBefore) {
    const files = unclaimed.get(key);
    if (rows.length !== 1 || !files || files.length !== 1) continue;
    asked.push({
      from: rows[0].itemPath,
      to: files[0].itemPath,
      confidence: 'probable',
      movedFolder: true,
    });
    matchedBase.add(rows[0].itemPath);
    matchedLocal.add(files[0].itemPath);
  }

  // Step 3 — same directory, same title: renamed and edited in one go.
  const stillMissing = missingBase.filter(
    (entry) => !matchedBase.has(entry.itemPath),
  );
  const stillUntracked = untrackedLocal.filter(
    (entry) => !matchedLocal.has(entry.itemPath),
  );
  // NUL joins the two halves, for the reason `adoptionKey` in `plan.js`
  // gives at length: a title may hold any printable character, and this key
  // only ever has to be unique. Written `\0`, never as the byte itself, or
  // the whole file reads as binary to `grep` and `file`.
  const placeKey = (itemPath, title) => `${directoryOf(itemPath)}\0${title}`;

  const { pairs } = pairByKeys(
    stillUntracked,
    stillMissing.map((entry) => ({
      ...entry,
      title: titleOfBaseRow(entry.row, canvasTitles),
    })),
    [exactTitle, comparableTitle].map((read) => (entry) => {
      const title = read(entry.title);
      return title == null ? null : placeKey(entry.itemPath, title);
    }),
  );
  for (const [candidate, owner] of pairs) {
    renames.push({
      from: owner.itemPath,
      to: candidate.itemPath,
      confidence: 'probable',
    });
    matchedBase.add(owner.itemPath);
    matchedLocal.add(candidate.itemPath);
  }
  renames.push(...asked);

  return {
    renames,
    unmatchedBase: missingBase
      .filter((entry) => !matchedBase.has(entry.itemPath))
      .map((entry) => entry.itemPath),
    unmatchedLocal: untrackedLocal
      .filter((entry) => !matchedLocal.has(entry.itemPath))
      .map((entry) => entry.itemPath),
  };
}

module.exports = {
  detectRenames,
};
