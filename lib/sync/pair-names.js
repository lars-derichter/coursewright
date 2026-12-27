/**
 * Pair the entries of two lists that have a key in common, one key after the
 * other, the strictest first.
 *
 * A pair is made only where one entry on each side has the key: one that more
 * of them share says nothing about which belongs to which. What a strict key
 * pairs is out of the way of the next one, so "Café" in one Unicode form and
 * "Café" in the other each find their own twin, and only an entry without an
 * exact one is compared more loosely.
 *
 * @param {Array<object>} left
 * @param {Array<object>} right
 * @param {Array<function(object): (string|null)>} keys - Null for an entry that
 *   a key cannot name.
 * @returns {{pairs: Array<[object, object]>,
 *   unclear: Array<[Array<object>, Array<object>]>}} The pairs in the order of
 *   `left`, and the entries the last key leaves shared.
 */
function pairByKeys(left, right, keys) {
  const paired = new Map();
  const taken = new Set();
  let unclear = [];
  for (const keyOf of keys) {
    const here = bucket(left, keyOf, paired);
    const there = bucket(right, keyOf, taken);
    unclear = [];
    for (const [key, ours] of here) {
      const theirs = there.get(key);
      if (!theirs) continue;
      if (ours.length > 1 || theirs.length > 1) {
        unclear.push([ours, theirs]);
        continue;
      }
      paired.set(ours[0], theirs[0]);
      taken.add(theirs[0]);
    }
  }
  return {
    pairs: left
      .filter((entry) => paired.has(entry))
      .map((entry) => [entry, paired.get(entry)]),
    unclear,
  };
}

/** The entries that are not in `done`, by their key. */
function bucket(entries, keyOf, done) {
  const map = new Map();
  for (const entry of entries) {
    if (done.has(entry)) continue;
    const key = keyOf(entry);
    if (key == null || key === '') continue;
    const list = map.get(key);
    if (list) list.push(entry);
    else map.set(key, [entry]);
  }
  return map;
}

module.exports = { pairByKeys };
