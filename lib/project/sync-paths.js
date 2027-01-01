const fs = require('fs');
const path = require('path');

/**
 * The paths `.canvas-sync.json` is keyed by, in the two Unicode forms of an
 * accented letter (`lib/paths/unicode-form.js`).
 *
 * A key is a path as the course folder listed it when the row was written, and
 * every comparison with the state is one of strings. The same folder is not
 * listed in one form everywhere: the Finder writes `é` as an `e` and a loose
 * accent, git on a Mac commits the name with the letter in one character, and
 * a clone has it that way on every system. A state committed with the first
 * form and read beside a folder in the second matched no row, so a sync made
 * every module and item with an accent in its name a second time on Canvas and
 * listed the first as orphaned.
 *
 * So a key has one form in each place. In the file it is the form in one
 * character (NFC), whatever machine saves it, and in memory it is the form the
 * course folder lists, which is what the scan, a write and every other path of
 * a run have. `respell` changes the one into the other, on every load and
 * every save: it is how the file is read, not an upgrade of older files, and a
 * file with keys in either form, or in both, reads the same.
 */

const ASCII = /^[\0-\x7f]*$/;

/** A value that can hold rows: a plain object, not an array. */
const isRecord = (value) =>
  value != null && typeof value === 'object' && !Array.isArray(value);

/**
 * A copy of a parsed sync file with every path in it spelled by `spell`: the
 * keys of `modules`, of each module's `items`, of `files`, of
 * `unanswered_uploads` and of `unanswered_creates`, and the entries of each
 * `item_order`. The rows are the
 * same objects.
 *
 * Returns the object it was given when no path changes, and also when two rows
 * would end up under one key: two names that differ in their form alone can
 * stand in one folder on Linux, and the file then holds what tells them apart.
 *
 * @param {object} data
 * @param {(key: string) => string} spell
 * @returns {object}
 */
function respell(data, spell) {
  if (!isRecord(data)) return data;
  let changed = false;
  let clash = false;
  const spelled = (key) => {
    if (typeof key !== 'string' || ASCII.test(key)) return key;
    const next = spell(key);
    if (next !== key) changed = true;
    return next;
  };
  const rekeyed = (record, each = (row) => row) => {
    const next = {};
    for (const [key, row] of Object.entries(record)) {
      const name = spelled(key);
      if (Object.hasOwn(next, name)) clash = true;
      next[name] = each(row);
    }
    return next;
  };

  const next = { ...data };
  if (isRecord(data.modules)) {
    next.modules = rekeyed(data.modules, (entry) => {
      if (!isRecord(entry)) return entry;
      const module = { ...entry };
      if (isRecord(entry.items)) module.items = rekeyed(entry.items);
      if (Array.isArray(entry.item_order)) {
        module.item_order = entry.item_order.map(spelled);
      }
      return module;
    });
  }
  if (isRecord(data.files)) next.files = rekeyed(data.files);
  if (isRecord(data.unanswered_uploads)) {
    next.unanswered_uploads = rekeyed(data.unanswered_uploads);
  }
  if (isRecord(data.unanswered_creates)) {
    next.unanswered_creates = rekeyed(data.unanswered_creates);
  }
  return changed && !clash ? next : data;
}

/** The spelling the file keeps: each accented letter in one character. */
const composed = (key) => key.normalize();

/**
 * The spelling the folders under `courseDir` list a path in. A path, or the
 * end of one, that is not there in either form stays as it is written.
 *
 * @param {string} courseDir
 * @returns {(key: string) => string}
 */
function spelledOnDisk(courseDir) {
  const listed = new Map();
  const namesIn = (dir) => {
    if (!listed.has(dir)) {
      let names = [];
      try {
        names = fs.readdirSync(path.join(courseDir, dir));
      } catch {
        // No such folder, so nothing under it has a spelling to take.
      }
      listed.set(dir, names);
    }
    return listed.get(dir);
  };
  return (key) => {
    const segments = key.split('/');
    const found = [];
    for (const [index, segment] of segments.entries()) {
      const names = namesIn(found.join('/'));
      let name = segment;
      if (!names.includes(segment)) {
        const form = segment.normalize();
        const alike = names.filter((other) => other.normalize() === form);
        if (alike.length !== 1) {
          return [...found, ...segments.slice(index)].join('/');
        }
        [name] = alike;
      }
      found.push(name);
    }
    return found.join('/');
  };
}

/**
 * The spelling of the paths in `paths`, for a key that is one of them or lies
 * under one. An item command renames a folder before the state hears of it,
 * so the name it had is no longer there to list, and the command's own
 * spelling of it is the one its rows are looked up by.
 *
 * @param {string[]} paths - Paths under `course/`, with forward slashes.
 * @returns {(key: string) => string}
 */
function spelledLike(paths) {
  // The deepest first, so a key takes the spelling of the nearest path over it.
  const known = [...new Set(paths)]
    .filter((named) => !ASCII.test(named))
    .map((named) => ({
      named,
      form: named.normalize(),
      depth: named.split('/').length,
    }))
    .sort((one, other) => other.depth - one.depth);
  return (key) => {
    const segments = key.split('/');
    for (const { named, form, depth } of known) {
      if (segments.length < depth) continue;
      if (segments.slice(0, depth).join('/').normalize() !== form) continue;
      return [named, ...segments.slice(depth)].join('/');
    }
    return key;
  };
}

module.exports = { composed, respell, spelledLike, spelledOnDisk };
