/**
 * The path arithmetic a local reorder runs on, shared by the planner, which
 * has to say where a reorder will leave each file, and the executor, which
 * moves them there. One copy, so the two cannot disagree about a name.
 */

const { extractPosition } = require('../convert/course-scanner');

/** The same basename under a different two-digit prefix. */
function renumberPath(itemPath, position) {
  const slash = itemPath.lastIndexOf('/');
  const dir = slash === -1 ? '' : itemPath.slice(0, slash + 1);
  const base = itemPath.slice(slash + 1).replace(/^\d+-/, '');
  return `${dir}${String(position).padStart(2, '0')}-${base}`;
}

/** A path rewritten through the renames already decided for its parents. */
function throughRemap(itemPath, remap) {
  let best = itemPath;
  for (const [from, to] of remap) {
    if (itemPath === from) return to;
    if (itemPath.startsWith(`${from}/`)) {
      best = `${to}${itemPath.slice(from.length)}`;
    }
  }
  return best;
}

/**
 * Where a `reorder-local-module` will leave each path, if every rename lands.
 *
 * The same walk `reorderLocalModule` in `lib/sync/apply.js` makes: one depth
 * at a time, shallowest first, each entry read through the renames its parents
 * already took. A path the order does not name still moves when a folder above
 * it does.
 *
 * @param {Array<{itemPath: string, position: number}>} order
 * @returns {(itemPath: string) => string}
 */
function finalPathsOf(order) {
  const remap = new Map();
  const depths = [...new Set(order.map((e) => e.itemPath.split('/').length))];
  for (const depth of depths.sort((a, b) => a - b)) {
    for (const entry of order) {
      if (entry.itemPath.split('/').length !== depth) continue;
      const current = throughRemap(entry.itemPath, remap);
      remap.set(entry.itemPath, renumberPath(current, entry.position));
    }
  }
  return (itemPath) => throughRemap(itemPath, remap);
}

/**
 * Two item paths in the order the scanner reads them out of the tree.
 *
 * Segment by segment on the numeric prefix, with the shorter path first where
 * one is a prefix of the other — which is what puts a text header ahead of the
 * items inside it, the same arrangement `flattenScannedItems` produces. The
 * prefix itself comes from `extractPosition`, so there is one definition of
 * what a numbering means rather than a second one here.
 *
 * Needed because `item_order` has to describe the tree as it now stands, and a
 * renumber that could not happen leaves its item at the number it already had.
 * Two siblings under one prefix is a numbering the author has to fix either
 * way; the tie-break on the name only keeps the answer the same twice running.
 */
function compareItemPaths(a, b) {
  const left = a.split('/');
  const right = b.split('/');
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    if (left[i] === right[i]) continue;
    const byPosition = extractPosition(left[i]) - extractPosition(right[i]);
    if (byPosition !== 0) return byPosition;
    return left[i] < right[i] ? -1 : 1;
  }
  return left.length - right.length;
}

module.exports = {
  compareItemPaths,
  finalPathsOf,
  renumberPath,
  throughRemap,
};
