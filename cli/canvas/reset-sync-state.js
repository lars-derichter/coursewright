const fs = require('fs');
const log = require('../logger');
const { confirm } = require('./backup-warning');
const { SYNC_FILE } = require('../../lib/sync/state');
const { visible } = require('../../lib/visible-text');

/**
 * Forget which Canvas objects this course's files are.
 *
 * The sync state is the single record of identity, so deleting it is the whole
 * reset — after which the next push creates everything fresh in Canvas,
 * alongside whatever is already there. Nothing in `course/` is touched: no
 * markdown file and no `_category_.json` carries a Canvas id, so there is
 * nothing in the tree for this to clear.
 *
 * The question goes through `confirm`, the same one the two pull and push
 * confirmations use. This built its own readline interface and
 * called `rl.question` raw, which is the defect `122bd72` and `cb24bbc` closed
 * everywhere else: the callback never fires once stdin reaches EOF, so a
 * scripted run printed the question, never settled, and exited 0 having deleted
 * nothing and said nothing. `confirm` rather than `prompt` is the right half of
 * that pair here — `prompt` throws, because a run that cannot say which module
 * to create has no safe answer to fall back on, and a destructive confirmation
 * does: not deleting.
 */
async function resetSyncState() {
  for (const line of [
    ...unlockedLines(),
    ...stillClosedLines(),
    ...leftFileLines(),
    ...rowLines(),
  ]) {
    log.info(line);
  }
  const ok = await confirm(
    '[reset] This will delete .canvas-sync.json, so the course forgets every ' +
      'Canvas id it holds. Continue? (y/N)',
  );

  if (!ok) {
    log.info('[reset] Cancelled.');
    return;
  }

  if (fs.existsSync(SYNC_FILE)) {
    fs.unlinkSync(SYNC_FILE);
    log.info('[reset] Deleted .canvas-sync.json');
  } else {
    log.info('[reset] No .canvas-sync.json found.');
  }
}

/**
 * What to say before the question about the files a run could not lock again
 * after an upload (`pending_locks`). The sync state is the only thing that
 * knows the next run is to lock them, and these are files somebody locked in
 * Canvas or that an unpublished file item closes: once the state is gone they
 * stay open, and no run says so. Nothing for a state without one, or one that
 * cannot be read: the reset is what such a state is for.
 */
function unlockedLines() {
  let pending;
  let unanswered;
  try {
    const state = JSON.parse(fs.readFileSync(SYNC_FILE, 'utf8'));
    pending = state.pending_locks;
    unanswered = state.unanswered_uploads;
  } catch {
    return [];
  }
  const entriesOf = (value) =>
    Object.entries(value && typeof value === 'object' ? value : {});
  // A new file whose upload got no answer has no id: the path here names it.
  const files = [
    ...entriesOf(pending).map(([id, name]) => `${name} (Canvas file ${id})`),
    ...entriesOf(unanswered).map(([ref]) => `${ref} (if its upload arrived)`),
  ];
  if (files.length === 0) return [];
  const one = files.length === 1;
  return [
    `[reset] An earlier run could not lock ${one ? 'a file' : 'files'} on ` +
      'Canvas again after an upload:',
    ...files.map((file) => `  - ${visible(file)}`),
    `  Students can open ${one ? 'it' : 'them'} now. The sync state is what ` +
      `makes the next push or sync lock ${one ? 'it' : 'them'}, and this ` +
      `deletes it. Run a sync first, or lock ${one ? 'the file' : 'them'} in ` +
      'the Files area of the course.',
  ];
}

/**
 * The same for the files a run took an unpublished file item from and did not
 * get to open (`pending_unlocks`). These stay closed, so nothing is at stake but
 * the page that shows one: without the state no run opens the file, and none
 * says that it is closed.
 */
function stillClosedLines() {
  let marks;
  try {
    marks = JSON.parse(fs.readFileSync(SYNC_FILE, 'utf8')).pending_unlocks;
  } catch {
    return [];
  }
  const files = Object.entries(
    marks && typeof marks === 'object' ? marks : {},
  ).map(([id, mark]) => `${mark?.name || 'a file'} (Canvas file ${id})`);
  if (files.length === 0) return [];
  const one = files.length === 1;
  return [
    `[reset] An earlier run took an unpublished file item off ` +
      `${one ? 'a file' : 'files'} on Canvas and was cut off before it could ` +
      `open ${one ? 'it' : 'them'}:`,
    ...files.map((file) => `  - ${visible(file)}`),
    `  Students cannot open ${one ? 'it' : 'them'} from a page that shows ` +
      `${one ? 'it' : 'them'}. The sync state is what makes the next push or ` +
      `sync open ${one ? 'it' : 'them'}, and this deletes it. Run a sync ` +
      `first, or publish the ${one ? 'file' : 'files'} in the Files area of ` +
      'the course.',
  ];
}

/**
 * And for the files that file items went away from and that no run deleted yet
 * (`left_files`). No row names one, so without the state no run lists it under
 * "Orphaned on Canvas" and no prune deletes it.
 */
function leftFileLines() {
  let left;
  try {
    left = JSON.parse(fs.readFileSync(SYNC_FILE, 'utf8')).left_files;
  } catch {
    return [];
  }
  const files = Object.entries(
    left && typeof left === 'object' ? left : {},
  ).map(([id, mark]) => `${mark?.name || 'a file'} (Canvas file ${id})`);
  if (files.length === 0) return [];
  const one = files.length === 1;
  return [
    `[reset] ${one ? 'A file item' : 'File items'} went to ` +
      `${one ? 'another file, and the old one is' : 'other files, and the old ones are'} ` +
      'still on Canvas:',
    ...files.map((file) => `  - ${visible(file)}`),
    `  The sync state is what makes a run list ${one ? 'it' : 'them'} and a ` +
      `prune delete ${one ? 'it' : 'them'}, and this deletes it. Run ` +
      '`npx coursewright sync --prune-canvas` first, or delete ' +
      `${one ? 'the file' : 'them'} in the Files area of the course.`,
  ];
}

/** A value of the state as an object, whatever a hand made of it. */
const asObject = (value) => (value && typeof value === 'object' ? value : {});

/** The types of which a push makes a second object when it knows of none. */
const MADE_TYPES = new Set(['page', 'assignment', 'discussion']);

/**
 * Whether a row knows of no place in a module, now or before: its item is new,
 * and the run that was to add it ended first.
 */
const isNotInModule = (row) =>
  row.module_item_id == null && row.left_item == null;

/**
 * And for what a row of the state knows that nothing on Canvas shows. The other
 * marks on a row cost nothing: `docs/advanced-commands.md` says why for each.
 */
function rowLines() {
  let state;
  try {
    state = asObject(JSON.parse(fs.readFileSync(SYNC_FILE, 'utf8')));
  } catch {
    return [];
  }
  const rows = Object.values(asObject(state.modules)).flatMap((entry) =>
    Object.entries(asObject(asObject(entry).items)).map(([itemPath, row]) => [
      itemPath,
      asObject(row),
    ]),
  );
  const named = [
    ...Object.entries(asObject(state.files)).map(([ref, row]) => [
      ref,
      asObject(row),
    ]),
    ...rows,
  ];
  return [
    ...block(
      rows
        .filter(([, row]) => row.next_file != null || row.left_item != null)
        .filter(([, row]) => !isNotInModule(row))
        .map(([itemPath]) => itemPath),
      (one) => [
        'An earlier run was cut off while it replaced ' +
          `${one ? 'an item' : 'items'} on Canvas, and ${one ? 'it' : 'they'} ` +
          'can be in the module twice:',
        `The sync state is what makes the next push or sync finish that, and ` +
          `this deletes it: the next push cannot tell ${one ? 'the two' : 'them'} ` +
          'apart and can add another. Run a sync first, or take the old ' +
          `${one ? 'one' : 'ones'} out of the module in Canvas.`,
      ],
    ),
    ...block(
      rows
        .filter(([, row]) => row.next_file != null && isNotInModule(row))
        .map(([itemPath, row]) => `${itemPath} (Canvas file ${row.next_file})`),
      (one) => [
        `An earlier run sent the file of ${one ? 'this new item' : 'these new items'} ` +
          `to Canvas and was cut off before it had the ${one ? 'item' : 'items'} ` +
          `in the module:`,
        'The sync state is what makes the next push or sync finish that, and ' +
          `this deletes it: the next push adds ${one ? 'the item' : 'each item'} ` +
          `without knowing whether ${one ? 'it' : 'one'} is there. Run a sync ` +
          `first, or look in the module in Canvas and take ${one ? 'the item' : 'them'} ` +
          `out if ${one ? 'it is' : 'they are'} there.`,
      ],
    ),
    ...block(
      rows
        .filter(
          ([, row]) =>
            MADE_TYPES.has(row.canvas_type) &&
            row.module_item_id == null &&
            (row.canvas_id ?? row.page_url) != null,
        )
        .map(
          ([itemPath, row]) =>
            `${itemPath}: ${row.canvas_type} "${row.title ?? row.page_url ?? row.canvas_id}"`,
        ),
      (one) => [
        `An earlier run made ${one ? 'this' : 'these'} on Canvas and could not ` +
          `put ${one ? 'it' : 'them'} in the module:`,
        `The sync state is what knows ${one ? 'it is' : 'they are'} there, and ` +
          `this deletes it: the next push makes ${one ? 'a second one' : 'second ones'}. ` +
          `Run a sync first, or delete ${one ? 'it' : 'them'} in Canvas.`,
      ],
    ),
    ...block(
      Object.entries(asObject(state.unanswered_creates))
        .filter(([, mark]) => MADE_TYPES.has(mark?.type))
        .map(
          ([itemPath, { type, title }]) => `${itemPath}: ${type} "${title}"`,
        ),
      (one) => [
        `An earlier run got no answer when it made ${one ? 'this' : 'these'} ` +
          `on Canvas, so ${one ? 'it' : 'each'} may be there, in no module:`,
        'The sync state is what makes the next push or sync look for ' +
          `${one ? 'it' : 'them'}, and this deletes it: the next push makes ` +
          `${one ? 'a second one' : 'second ones'}. Run a sync first, or delete ` +
          `what is there under ${one ? 'that title' : 'those titles'} and in no ` +
          'module in Canvas.',
      ],
    ),
    ...block(
      rows
        .filter(([, row]) => row.lock_found === true)
        .map(([itemPath, row]) => `${itemPath} (Canvas file ${row.canvas_id})`),
      (one) => [
        `${one ? 'The file of this unpublished file item was' : 'The files of these unpublished file items were'} ` +
          `locked in Canvas before the ${one ? 'item' : 'items'} came to ` +
          `${one ? 'it' : 'them'}:`,
        `The sync state is what says that the ${one ? "lock is not the item's" : "locks are not the items'"} ` +
          'own, and this deletes it. When a later run takes such an item off ' +
          'its file, it can open the file to students. Lock the file again in ' +
          'the Files area of the course then, if it should stay closed.',
      ],
    ),
    ...block(
      [
        ...Object.keys(asObject(state.locked_places)),
        ...rows
          .filter(([, row]) => typeof row.locked_place === 'string')
          .map(([itemPath, row]) => `${row.locked_place}, for ${itemPath}`),
      ],
      (one) => [
        'An earlier run was cut off before it sent ' +
          `${one ? 'a file' : 'files'} to the place of ${one ? 'one' : 'ones'} ` +
          'that somebody had locked in Canvas:',
        'The sync state is what makes the next push or sync lock what goes ' +
          'up there, and this deletes it: students could open it then. Run a ' +
          `sync first, or lock ${one ? 'that file' : 'those files'} in the ` +
          'Files area of the course after the next push.',
      ],
    ),
    ...block(
      named
        // Not one that made way in a trade: nobody else has its name.
        .filter(([, row]) => row.canvas_name != null && !row.aside)
        .map(([at, row]) => `${at}: "${row.canvas_name}" on Canvas`),
      (one) => [
        `Canvas has ${one ? 'a file' : 'files'} of the course under another ` +
          `name, because a file of somebody else has ${one ? 'its own' : 'their own'}:`,
        'The sync state is what says so, and this deletes it. The next push ' +
          `sends ${one ? 'the file' : 'each file'} under its own name, over the ` +
          'file of somebody else. Give that one another name in the Files area ' +
          'of the course first.',
      ],
    ),
  ];
}

/** The lines about some names: what is so, the names, and what to do first. */
function block(names, sayOf) {
  if (names.length === 0) return [];
  const [title, advice] = sayOf(names.length === 1);
  return [
    `[reset] ${title}`,
    ...names.map((name) => `  - ${visible(name)}`),
    `  ${advice}`,
  ];
}

module.exports = resetSyncState;
