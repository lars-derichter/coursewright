const { compareItemPaths, finalPathsOf } = require('../../lib/sync/paths');

/**
 * The names under a count of the report: which items, files and modules the
 * "3 items created, 1 item updated" above them are. Every command prints them,
 * for what it did and for what it would do, and this is the one place that
 * makes the list, so that a preview and its run cannot name different things.
 */

/** How many names a count is followed by without `--verbose`. */
const NAMED = 20;

/** `updated, moved and published`. */
const joined = (words) =>
  words.length < 2
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/** The items that go with a module that is deleted whole. */
const itemsOfModule = (orphans, folder) =>
  orphans.filter(
    ({ coveredByModule, moduleFolder }) =>
      coveredByModule && moduleFolder === folder,
  );

/** The first twenty of a list of names, and how to have the rest. */
function firstNames(lines, { verbose } = {}) {
  if (verbose || lines.length <= NAMED) return lines;
  return [
    ...lines.slice(0, NAMED),
    `    and ${lines.length - NAMED} more; \`--verbose\` lists them all`,
  ];
}

/**
 * The names under a module that a prune is about to delete whole, for the list
 * above its question.
 *
 * @param {object[]} orphans - Of the side that the prune is of.
 * @param {string} folder
 * @param {object} [options]
 * @param {boolean} [options.verbose]
 * @returns {string[]}
 */
const namesInModule = (orphans, folder, options) =>
  firstNames(
    itemsOfModule(orphans, folder)
      .map(({ itemPath }) => itemPath)
      .sort(compareItemPaths)
      .map((itemPath) => `    - ${itemPath}`),
    options,
  );

/**
 * What an action does to what it names, in a word or two. `telling` says that
 * the count above does not say it already, whatever else is counted there.
 */
function wordFor(action, { label, object }) {
  if (action.sameHere) {
    const word = 'changed in Canvas in a way that changes no file here';
    return { word, telling: true };
  }
  if (action.type === 'rekey-base') {
    return { word: `renamed from ${action.from}`, telling: true };
  }
  if (action.type === 'move-canvas-item') {
    // Back to the module of its folder here, when it was moved in Canvas alone.
    const from = action.fromFolder;
    return from && from !== action.toFolder
      ? { word: `moved from ${from}`, telling: true }
      : { word: label };
  }
  return { word: object === 'item' ? label : `${object} ${label}` };
}

/** Each file a reorder here gives another number, with both of its paths. */
function renamedBy(action, { executed, lookup }) {
  if (action.type !== 'reorder-local-module') return [];
  const to = executed ? lookup : finalPathsOf(action.order ?? []);
  return (action.order ?? [])
    .filter(({ created }) => !created)
    .map(({ itemPath }) => ({ from: itemPath, to: to(itemPath) }))
    .filter(({ from, to: next }) => from !== next);
}

/**
 * The lines under the count of one side.
 *
 * A path is the one a file has while the author reads the line: before a run
 * that renumbers it the old one, and after it the new one.
 *
 * @param {Array<{action: object, label: string, object: string}>} counted - The
 *   actions of that side, each as the count has it.
 * @param {object} run
 * @param {boolean} run.executed - False for a preview, and for what a run held
 *   back.
 * @param {(itemPath: string) => string} run.lookup - Through what the run
 *   renamed.
 * @param {object[]} [run.orphans] - Of that side, for the items that a deleted
 *   module takes along.
 * @param {boolean} [run.verbose]
 * @returns {string[]}
 */
function namedChanges(counted, { executed, lookup, orphans = [], verbose }) {
  const named = new Map();
  const add = (at, { word, telling = false }) => {
    if (at == null) return;
    const entry = named.get(at) ?? { words: [], telling: false };
    if (!entry.words.includes(word)) entry.words.push(word);
    entry.telling ||= telling;
    named.set(at, entry);
  };
  const kinds = new Set();

  for (const { action, label, object } of counted) {
    kinds.add(`${label}|${object}`);
    const at = action.itemPath ?? action.to ?? action.folder;
    const isNew = action.type === 'create-local-item' && !executed;
    add(
      isNew ? (action.targetPath ?? at) : at && lookup(at),
      wordFor(action, { label, object }),
    );
    for (const { from, to } of renamedBy(action, { executed, lookup })) {
      add(executed ? to : from, {
        word: executed ? `renamed from ${from}` : `renamed to ${to}`,
        telling: true,
      });
    }
    if (/^delete-(?:canvas|local)-module$/.test(action.type)) {
      for (const { itemPath } of itemsOfModule(orphans, action.folder)) {
        add(itemPath, { word: 'in the deleted module', telling: true });
      }
    }
  }

  const tellsAll = kinds.size > 1 || [...named.values()].some((e) => e.telling);
  const lines = [...named]
    .sort(([a], [b]) => compareItemPaths(a, b))
    .map(
      ([at, { words }]) => `    - ${at}${tellsAll ? `: ${joined(words)}` : ''}`,
    );
  return firstNames(lines, { verbose });
}

module.exports = { namedChanges, namesInModule };
