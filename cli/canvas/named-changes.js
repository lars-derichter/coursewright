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

/** What a module item is without anything of its own behind it. */
const ONLY_IN_MODULE = new Set(['sub_header', 'external_url', 'external_tool']);

const STILL_THERE = 'out of the module, and still in the course';

/**
 * What becomes of an item of a module that is deleted whole. Here its file goes
 * with the folder. On Canvas a page, an assignment, a discussion, a quiz and a
 * file are the course's, and the module only showed them.
 */
const fateInModule = ({ canvasType }, side) =>
  side === 'canvas' && !ONLY_IN_MODULE.has(canvasType)
    ? STILL_THERE
    : `gone with the ${side === 'canvas' ? 'module' : 'folder'}`;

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
 * @param {object} options
 * @param {'canvas'|'local'} options.side
 * @param {boolean} [options.verbose]
 * @returns {string[]}
 */
const namesInModule = (orphans, folder, { side, verbose }) =>
  firstNames(
    itemsOfModule(orphans, folder)
      .sort((a, b) => compareItemPaths(a.itemPath, b.itemPath))
      .map(
        (orphan) =>
          `    - ${orphan.itemPath}` +
          (side === 'canvas' ? `: ${fateInModule(orphan, side)}` : ''),
      ),
    { verbose },
  );

/**
 * What an action does to what it names, in a word or two. `telling` says that
 * the count above does not say it already, whatever else is counted there.
 */
function wordFor(action, { label, object }) {
  if (action.goneThere) {
    return { word: 'gone from Canvas already', telling: true };
  }
  if (action.sameHere) {
    const word = 'changed in Canvas in a way that changes no file here';
    return { word, telling: true };
  }
  if (action.type === 'rekey-base') {
    return { word: `renamed from ${action.from}`, telling: true };
  }
  if (action.type === 'move-canvas-item') {
    // Back to the module of its folder here, when it was moved in Canvas alone.
    // One that a `pull` held back is there still ("not moved").
    const from = action.fromFolder;
    const not = label.startsWith('not ') ? 'not ' : '';
    return from && from !== action.toFolder
      ? { word: `${not}moved from ${from}`, telling: true }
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
  let outOfModule = false;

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
    const [, side] = action.type.match(/^delete-(canvas|local)-module$/) ?? [];
    if (side && !action.goneThere) {
      for (const orphan of itemsOfModule(orphans, action.folder)) {
        const word = fateInModule(orphan, side);
        outOfModule ||= word === STILL_THERE;
        add(orphan.itemPath, { word, telling: true });
      }
    }
  }

  const tellsAll = kinds.size > 1 || [...named.values()].some((e) => e.telling);
  const lines = [...named]
    .sort(([a], [b]) => compareItemPaths(a, b))
    .map(
      ([at, { words }]) => `    - ${at}${tellsAll ? `: ${joined(words)}` : ''}`,
    );
  const names = firstNames(lines, { verbose });
  if (outOfModule) {
    names.push(
      '    No later run names what is still in the course: delete it in Canvas ' +
        'if nobody wants it.',
    );
  }
  return names;
}

module.exports = { firstNames, namedChanges, namesInModule };
