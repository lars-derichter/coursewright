const fs = require('fs');
const path = require('path');
const { pad, setCategory } = require('./module-utils');
const { RefusalError } = require('../lib/errors');
const { visible } = require('../lib/visible-text');

/**
 * Update the position field in a _category_.json file inside a directory entry.
 */
function updateCategoryPosition(dirPath, entryName, newPosition) {
  const folder = path.join(dirPath, entryName);
  if (!fs.existsSync(path.join(folder, '_category_.json'))) return;
  setCategory(folder, { position: newPosition });
}

const withNumber = (name, number) => name.replace(/^\d+/, pad(number));

/** The names `renumberSequential` gives entries that are in this order. */
const inSequence = (entries) =>
  entries.map(({ name }, i) => withNumber(name, i + 1));

/**
 * Refuse a renumber that gives an entry a name that something no command
 * numbers already has: what the scanner takes for no item keeps its name, and
 * a rename onto a link replaces it, while a page written to a link is written
 * to the file behind it. Called before the first change to the course.
 *
 * Names are compared as in `refuseTakenName` (cli/module-utils.js).
 *
 * @param {string} dirPath
 * @param {Array<{name: string}>} entries - Every numbered entry there now.
 * @param {string[]} names - The names that are about to be given.
 * @throws {RefusalError}
 */
function refuseKeptNames(dirPath, entries, names) {
  const same = (name) => name.normalize('NFC').toLowerCase();
  const numbered = new Set(entries.map(({ name }) => name));
  const given = new Set(names.map(same));
  const kept = fs
    .readdirSync(dirPath)
    .find((name) => !numbered.has(name) && given.has(same(name)));
  if (!kept) return;
  throw new RefusalError(
    `Error: ${visible(path.basename(dirPath))}/${visible(kept)} is there already and keeps its ` +
      'name, because it is nothing a command numbers (a link, for one), and ' +
      'this would give the same name to something else. Nothing was changed. ' +
      'Rename it by hand first.',
  );
}

/**
 * `refuseKeptNames` for the numbers that close the gap one entry leaves, to be
 * asked before that entry is deleted or moved away.
 */
function refuseClosingGap(dirPath, entries, goneName) {
  const staying = entries.filter(({ name }) => name !== goneName);
  refuseKeptNames(dirPath, entries, inSequence(staying));
}

/**
 * Refuse what `renumberUp` would refuse, and a `newName` for the slot it frees
 * that is taken, before anything is written.
 */
function refuseMakingRoom(dirPath, entries, fromPosition, newName) {
  const names = [...namesUp(entries, fromPosition).keys(), newName];
  refuseKeptNames(dirPath, entries, names);
}

/**
 * Renumber all entries in a directory sequentially (1, 2, 3, ...).
 * Uses a two-pass rename via temp names to avoid collisions.
 *
 * @param {string} dirPath - Directory containing the entries to renumber.
 * @param {Function} getEntries - Function that returns sorted array of { prefix, name, isDirectory }.
 * @returns {Array<{from: string, to: string}>} Array of renames performed.
 */
function renumberSequential(dirPath, getEntries) {
  const items = getEntries(dirPath);
  refuseKeptNames(dirPath, items, inSequence(items));
  const tempPrefix = '__renumber_temp_';
  const renames = [];

  // First pass: rename all to temp names
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const tempName = `${tempPrefix}${pad(i + 1)}-${item.name.replace(/^\d+-/, '')}`;
    fs.renameSync(path.join(dirPath, item.name), path.join(dirPath, tempName));
    items[i] = { ...item, _tempName: tempName };
  }

  // Second pass: rename from temp to final sequential names
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const newPrefix = i + 1;
    const newName = item.name.replace(/^\d+/, pad(newPrefix));
    fs.renameSync(
      path.join(dirPath, item._tempName),
      path.join(dirPath, newName),
    );

    if (item.isDirectory) {
      updateCategoryPosition(dirPath, newName, newPrefix);
    }

    if (newName !== item.name) {
      renames.push({ from: item.name, to: newName });
    }
  }

  return renames;
}

/** From high to low, so that a rename never lands on the next one's name. */
const toShift = (items, fromPosition) =>
  items
    .filter((i) => i.prefix >= fromPosition)
    .sort((a, b) => b.prefix - a.prefix);

/**
 * The names `renumberUp` gives, each with the name it replaces.
 *
 * @throws {RefusalError} When two entries would get one name.
 */
function namesUp(items, fromPosition) {
  // Highest first keeps every name free but one: `1-a.md` and `01-a.md` have
  // the same number, and would both become `02-a.md`.
  const taking = new Map();
  for (const { name, prefix } of toShift(items, fromPosition)) {
    const newName = withNumber(name, prefix + 1);
    if (taking.has(newName)) {
      throw new RefusalError(
        `Error: ${visible(taking.get(newName))} and ${visible(name)} would both become ` +
          `${visible(newName)}. Rename one of the two first.`,
      );
    }
    taking.set(newName, name);
  }
  return taking;
}

/**
 * Shift entries at or above a given position up by 1 to make room for an insertion.
 *
 * @param {string} dirPath - Directory containing the entries.
 * @param {Array} items - Sorted array of { prefix, name, isDirectory }.
 * @param {number} fromPosition - Position at which to start shifting.
 * @returns {Array<{from: string, to: string}>} Array of renames performed.
 */
function renumberUp(dirPath, items, fromPosition) {
  refuseKeptNames(dirPath, items, [...namesUp(items, fromPosition).keys()]);

  const renames = [];
  for (const item of toShift(items, fromPosition)) {
    const newName = withNumber(item.name, item.prefix + 1);
    if (newName === item.name) continue;
    fs.renameSync(path.join(dirPath, item.name), path.join(dirPath, newName));

    if (item.isDirectory) {
      updateCategoryPosition(dirPath, newName, item.prefix + 1);
    }

    renames.push({ from: item.name, to: newName });
  }
  return renames;
}

/**
 * Reorder entries by moving one to a new position, then renumbering all sequentially.
 * Uses a two-pass rename via temp names.
 *
 * @param {string} dirPath - Directory containing the entries.
 * @param {Array} entries - Sorted array of { prefix, name, isDirectory, folderName? }.
 * @param {string} sourceName - The entry to move, by name: two entries can have
 *   one number, and every entry has to be renumbered, so none is left where
 *   another lands.
 * @param {number} targetPosition - 1-based target position.
 * @returns {Array<{from: string, to: string}>} Array of renames performed.
 */
function reorder(dirPath, entries, sourceName, targetPosition) {
  const source = entries.find((e) => e.name === sourceName);
  const remaining = entries.filter((e) => e !== source);
  remaining.splice(targetPosition - 1, 0, source);
  refuseKeptNames(dirPath, entries, inSequence(remaining));

  const tempPrefix = '__reorder_temp_';
  const renames = [];

  // First pass: rename all to temp names
  for (let i = 0; i < remaining.length; i++) {
    const entry = remaining[i];
    const nameWithoutPrefix = entry.name.replace(/^\d+-/, '');
    const tempName = `${tempPrefix}${pad(i + 1)}-${nameWithoutPrefix}`;
    fs.renameSync(path.join(dirPath, entry.name), path.join(dirPath, tempName));
    remaining[i] = { ...entry, _tempName: tempName };
  }

  // Second pass: rename from temp to final names
  for (let i = 0; i < remaining.length; i++) {
    const entry = remaining[i];
    const newPrefix = i + 1;
    const newName = entry.name.replace(/^\d+/, pad(newPrefix));
    fs.renameSync(
      path.join(dirPath, entry._tempName),
      path.join(dirPath, newName),
    );

    if (entry.isDirectory !== false) {
      updateCategoryPosition(dirPath, newName, newPrefix);
    }

    if (newName !== entry.name) {
      renames.push({ from: entry.name, to: newName });
    }
  }

  return renames;
}

module.exports = {
  updateCategoryPosition,
  inSequence,
  refuseKeptNames,
  refuseClosingGap,
  refuseMakingRoom,
  renumberSequential,
  renumberUp,
  reorder,
};
