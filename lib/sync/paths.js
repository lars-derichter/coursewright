/**
 * The path arithmetic a local reorder runs on, shared by the planner, which
 * has to say where a reorder will leave each file, and the executor, which
 * moves them there. One copy, so the two cannot disagree about a name.
 */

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

module.exports = { finalPathsOf, renumberPath, throughRemap };
