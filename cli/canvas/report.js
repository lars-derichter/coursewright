const { firstNames, namedChanges } = require('./named-changes');
const { buildRenameMap } = require('../../lib/convert/relink');
const { describeLosses } = require('../../lib/sync/losses');
const { BACKUP_HINT } = require('./backup-warning');
const log = require('../logger');
const { pathForShell } = require('../../lib/paths/shell');
const { visible } = require('../../lib/visible-text');
const { docPath } = require('../project-root');

/**
 * The closing report `sync`, `push`, `pull` and `status` all print.
 *
 * The four commands are one engine under four policies, and a run's account of
 * itself is the part of them that must not differ: the same sections in the same
 * order, whichever of the four asked for them. So it lives in a module all four
 * import rather than in any one of them. It used to hang off `cli/canvas/sync.js` as
 * `sync._buildReport`, which made the other three commands import a command to
 * print their own output, and made a change to sync's own policy look like a
 * change to everybody's report.
 *
 * Nothing here reaches the network or the disk. `buildReport` is a function of
 * its arguments alone, which is what lets `status` be this over a plan that
 * writes to neither side, and what lets the whole report be tested without
 * running a sync.
 *
 * `plural` is here for the same reason the report is: the counts a command
 * prints outside the report, in a prune listing or an error heading, read as one
 * voice with the ones inside it. There were four copies of that one-liner, in
 * two different signatures.
 *
 * `printErrors` and `checkModuleFilter` are the two things here that print
 * rather than return lines. Both are the runner's (`cli/canvas/run.js`), kept
 * beside the report because their words are part of the same account.
 */

/**
 * `1 page` / `3 pages`, so a count never reads as a stutter.
 *
 * The third argument is for the words that do not take `s`: `plural(1, 'reply',
 * 'replies')`. Left out, the plural is the singular plus `s`, which is what
 * every count in the report itself needs.
 */
function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/**
 * An action type read as its three parts. Every type in the planner's
 * vocabulary is `<verb>-<side>-<object>`, bar the two that name only a side.
 */
function classifyAction(type) {
  const parts = String(type).split('-');
  if (parts.length < 3)
    return { verb: parts[0], side: parts[1], object: 'row' };
  return { verb: parts[0], side: parts[1], object: parts[2] };
}

const SIDE_LABELS = { canvas: 'Canvas', local: 'Locally', base: 'Sync state' };
const VERB_LABELS = {
  create: 'created',
  update: 'updated',
  move: 'moved',
  delete: 'deleted',
  unlink: 'unlinked',
  reorder: 'reordered',
  rekey: 're-keyed',
  link: 'linked',
  lock: 'locked',
  remove: 'removed',
  drop: 'dropped',
};

/**
 * The verb of an action in a summary line. One that a `push` or a `pull` held
 * back was not done, and a publish state says what each side has: `published` is
 * what the other command would write.
 */
function verbLabel(action, { verb, side }, held) {
  const isOfASide = side === 'local' || side === 'canvas';
  if (verb !== 'publish') {
    const label = VERB_LABELS[verb] || verb;
    return held && isOfASide ? `not ${label}` : label;
  }
  const state = stateLabel(action.published);
  if (held) {
    const other = stateLabel(!action.published);
    return side === 'local'
      ? `${state} on Canvas and ${other} here`
      : `${other} on Canvas and ${state} here`;
  }
  // A file is not published by its key; the item is, on Canvas.
  return side === 'local' ? `marked ${state}` : state;
}

/**
 * What takes over the publish states that a `push` or a `pull` held back, for the
 * end of its "Left alone" section.
 */
function otherCommandLines(actions, writes) {
  const states = new Set(
    actions
      .filter(({ type }) =>
        type.startsWith(writes.canvas ? 'publish-local-' : 'publish-canvas-'),
      )
      .map(({ published }) => published),
  );
  if (states.size === 0) return [];
  const [published] = states;
  const key = (value) => `\`published: ${value}\``;
  if (writes.canvas) {
    return [
      '  A `sync` or a `pull` would write ' +
        `${states.size > 1 ? `${key(true)} or ${key(false)}` : key(published)} ` +
        'here, as it is on Canvas.',
    ];
  }
  return ['  Only a `sync` or a `push` changes that on Canvas.'];
}

/** An update from Canvas that changes no file here, only the sync state. */
const ROW_UPDATED = { label: 'updated', object: 'row' };

/** A delete of what Canvas no longer had. */
const ROW_DROPPED = { label: 'dropped', object: 'row' };

const stateLabel = (published) => (published ? 'published' : 'unpublished');

/**
 * The action types no section of the report counts, because none of them is a
 * change the author could see or would have to act on.
 *
 * `refresh-base-hash` is the 1.5.2 migration bridge: it re-records a file
 * item's fingerprint under a new formula after an update, on a run where
 * nothing on either side moved. Counted, the first run after updating would
 * open with "Sync state: 40 hashes refreshed" in every course with file items,
 * and `status` would list the same under "Left alone" as though there were
 * something to sync. `record-base-order` is the same kind of thing: it writes
 * the order local and Canvas already share over a base order an earlier
 * version recorded wrong, and the executor says so under `--verbose`.
 * `record-publish-state` notes whether Canvas has something published. The
 * `forget-…` ones drop a mark of a run that was cut off, once nothing is left of
 * what it names, and the two about an asked rename keep a question that is
 * listed under its own heading. The other base-side actions stay counted: a re-key or a dropped
 * row is a consequence of something the author did.
 */
const UNREPORTED_ACTIONS = new Set([
  'refresh-base-hash',
  'record-base-order',
  'record-publish-state',
  'forget-left-file',
  'forget-left-item',
  'forget-next-file',
  'forget-unlock',
  'forget-unanswered-create',
  'note-asked-rename',
  'forget-asked-rename',
  // Under "Unlocked on Canvas", where it opened a file.
  'unlock-canvas-file',
]);

/** The last part of a path, which is written with `/` everywhere here. */
const baseName = (itemPath) => itemPath.split('/').pop();

/** The object of a row that no module holds, as a question and a line name it. */
const outsideName = ({ canvasType, title }) =>
  title ? `${canvasType} "${title}"` : canvasType;

/** What a run makes for a file that takes no object that is there. */
const madeName = ({ canvasType }) =>
  canvasType === 'file' ? 'file item' : canvasType;

/**
 * "Canvas: 2 items created, 1 module reordered", one line per side, and under
 * it the names (`namedChanges`). A count alone says nothing about *which* and
 * *where*: an author who runs the preview first cannot judge "3 items updated",
 * and issue #4 reported "2 items created" from `status` and a dry run both,
 * while the items were about to land in a folder no module owned.
 *
 * @param {object[]} actions
 * @param {object} run - `lookup` as in `pathsAfter`, `executed`, `verbose`, and
 *   `orphans` of the plan. `hidesRows` for what a push holds back: a change in
 *   Canvas that has no place in a file here (`sameHere`) leaves it nothing.
 *   `held` for what a push or a pull holds back.
 */
function summariseActions(actions, { orphans, hidesRows, held, ...run }) {
  const sides = new Map(['canvas', 'local', 'base'].map((side) => [side, []]));
  const ifHeld = (label) => (held ? `not ${label}` : label);
  for (const action of actions) {
    if (UNREPORTED_ACTIONS.has(action.type)) continue;
    if (action.sameHere) {
      if (!hidesRows) sides.get('base').push({ action, ...ROW_UPDATED });
      continue;
    }
    // Nothing was there to delete, so only its row goes.
    if (action.goneThere) {
      sides.get('base').push({ action, ...ROW_DROPPED });
      continue;
    }
    const parts = classifyAction(action.type);
    // The module item and the file behind it go, and the page here stays:
    // "1 item deleted" would say less than that and more.
    const kind = action.sitePage
      ? { label: ifHeld('removed'), object: 'old upload' }
      : action.type === 'remove-canvas-item'
        ? // Of an item that is in the module still, on another file.
          { label: ifHeld('removed'), object: 'old module item' }
        : action.takesUp
          ? // The page is there, and gets what the file here says.
            { label: ifHeld('updated'), object: 'item' }
          : { label: verbLabel(action, parts, held), object: parts.object };
    sides.get(parts.side)?.push({ action, ...kind });
  }

  return [...sides].flatMap(([side, counted]) => {
    if (counted.length === 0) return [];
    const counts = new Map();
    for (const { label, object } of counted) {
      const key = `${label}|${object}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const parts = [...counts].map(([key, count]) => {
      const [label, object] = key.split('|');
      return `${plural(count, object)} ${label}`;
    });
    return [
      `  ${SIDE_LABELS[side]}: ${parts.join(', ')}`,
      ...namedChanges(counted, { ...run, orphans: orphans?.[side] }),
    ];
  });
}

/** Where an orphaned Canvas item is, so it can be opened and looked at. */
function canvasItemUrl({ baseUrl, courseId }, orphan) {
  if (!baseUrl || !courseId) return '';
  if (orphan.kind === 'module' && orphan.canvasModuleId != null) {
    return `, at ${baseUrl}/courses/${courseId}/modules#module_${orphan.canvasModuleId}`;
  }
  // An embedded binary is in the course Files area and in no module at all, so
  // a module-item URL would point at nothing.
  if (orphan.kind === 'file' && orphan.canvasFileId != null) {
    return `, at ${baseUrl}/courses/${courseId}/files/${orphan.canvasFileId}`;
  }
  if (orphan.moduleItemId != null) {
    return `, at ${baseUrl}/courses/${courseId}/modules/items/${orphan.moduleItemId}`;
  }
  return '';
}

/** Where the object behind an item is, for one that no module shows. */
function objectUrl({ baseUrl, courseId }, { canvasType, canvasId, pageUrl }) {
  if (!baseUrl || !courseId) return '';
  const at = {
    page: `pages/${pageUrl ?? canvasId}`,
    assignment: `assignments/${canvasId}`,
    discussion: `discussion_topics/${canvasId}`,
  }[canvasType];
  return `, at ${baseUrl}/courses/${courseId}/${at}`;
}

/** A timestamp as a report reads it, with an unparseable one left verbatim. */
function stamp(value) {
  if (value == null) return 'unknown';
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

/**
 * How the report writes a path of the plan: as the run left it, with the old
 * one beside it where a reorder of the run renamed it (`at`). An author looks a
 * path up when the run is over, and nothing is at the old name then.
 *
 * @param {Array<Array<{from: string, to: string}>>} [renames] - `applyPlan`'s,
 *   and none for a preview.
 */
function pathsAfter(renames) {
  const { lookup } = buildRenameMap(renames);
  return {
    lookup,
    at: (itemPath) => {
      const now = lookup(itemPath);
      return now === itemPath ? itemPath : `${now} (was ${itemPath})`;
    },
  };
}

/** The same for an action. A file the run made itself had no name before. */
function whereIs(action, run) {
  if (action.type !== 'create-local-item') return run.at(action.itemPath);
  return run.executed
    ? run.lookup(action.itemPath)
    : (action.targetPath ?? action.itemPath);
}

/**
 * The actions that actually ran, as a set of `type|where` keys.
 *
 * The plan says what should happen; only the executor knows what did. Crossing
 * the two is what stops the report claiming a delete that 404'd or a write that
 * failed — and it is done here, from the applied list, rather than by threading
 * a second flag back through the planner, which is pure and has to stay a
 * function of its three inputs.
 */
function appliedIndex(applied) {
  const keys = new Set();
  for (const action of applied || []) {
    const where = action.itemPath || action.folder;
    if (where != null) keys.add(`${action.type}|${where}`);
  }
  return keys;
}

/**
 * What a module that is gone here still holds on Canvas.
 *
 * The plan counted its items before anything moved, and a renamed folder leaves
 * its old module behind with nothing in it: the line says so, and where the
 * items went, because an empty module is the one an author can delete without a
 * second look.
 *
 * @param {object} orphan
 * @param {object[]} moves - The `move-canvas-item` actions that ran, or that a
 *   preview plans.
 * @param {boolean} executed
 * @returns {string}
 */
function moduleHolds({ canvasModuleId, itemCount = 0 }, moves, executed) {
  const left = moves.filter(
    (move) => String(move.fromCanvasModuleId) === String(canvasModuleId),
  );
  if (itemCount === 0) return 'empty';
  if (left.length === 0) return plural(itemCount, 'item');
  const to = [...new Set(left.map(({ toFolder }) => toFolder))].join(', ');
  const rest = itemCount - left.length;
  const moved = `${left.length} ${executed ? 'went' : 'would go'} to ${to}`;
  if (rest > 0)
    return `${plural(executed ? rest : itemCount, 'item')}; ${moved}`;
  const items = itemCount === 1 ? 'its item' : `its ${itemCount} items`;
  return executed
    ? `empty now: ${items} went to ${to}`
    : `would be empty: ${items} would go to ${to}`;
}

/**
 * Whether an orphan was really deleted, rather than merely planned for deletion.
 *
 * The planner sets `pruned` when it *emits* the delete, which is the only thing
 * a pure function can know. A delete that then failed leaves the item exactly
 * where it was, so reading that flag as truth drops it out of the report — and
 * the run's own summary becomes the thing that stops mentioning the item still
 * sitting in the course.
 */
function orphanDeleted(orphan, side, run) {
  if (orphan.pruned !== true) return false;
  if (!run.executed) return true;

  const where =
    orphan.kind === 'module' ? orphan.moduleFolder : orphan.itemPath;
  if (run.landed.has(`delete-${side}-${orphan.kind}|${where}`)) return true;
  if (run.landed.has(`unlink-${side}-${orphan.kind}|${where}`)) return true;
  // An item inside a module being deleted never gets a delete of its own: the
  // module's takes it along, so the module's is the one to look for.
  if (orphan.kind === 'item' && orphan.coveredByModule) {
    return run.landed.has(`delete-${side}-module|${orphan.moduleFolder}`);
  }
  return false;
}

/**
 * What prunes a side, for the command that prints it: its own flag, or `sync`
 * with that flag under a command that never writes there.
 */
const pruneOf = (side, writes) =>
  writes?.[side] ? `--prune-${side}` : `npx coursewright sync --prune-${side}`;

/**
 * The line under an orphan listing, saying why nothing in it was deleted.
 *
 * A run that still prunes has a reason on every line. One that was not given
 * the flag is pointed at it. One that was given the flag and stopped at the
 * question is not: the flag is already there, and what the run lacked was the
 * yes, either because it had no terminal to ask in or because the author said
 * no.
 *
 * @param {boolean} pruning           - Whether the run still prunes this side.
 * @param {string} [unconfirmed]      - 'cannot-ask' or 'declined', when the
 *                                      flag was given and the prune stopped.
 * @param {string} flag               - What prunes this side (`pruneOf`).
 * @param {object[]} orphans          - What is listed above the line. One with
 *   a `reason` is not deleted by the flag alone.
 * @returns {string}
 */
function orphanFooter(pruning, unconfirmed, flag, orphans) {
  const held = orphans.filter(({ reason }) => reason).length;
  if (pruning) return '  Nothing above was deleted; each line says why.';
  if (unconfirmed === 'cannot-ask')
    return (
      '  Nothing was deleted: the prune needs a yes, and this run could not ' +
      'ask for one.'
    );
  if (unconfirmed === 'declined')
    return '  Nothing was deleted: you answered no to the prune.';
  if (held === orphans.length) {
    return '  Nothing was deleted; each line says why.';
  }
  const but = held > 0 ? ', but not one that a line gives a reason for' : '';
  return `  Nothing was deleted. \`${flag}\` is what deletes these${but}.`;
}

/**
 * Why an orphan is still listed, when there is anything to say.
 *
 * Two different facts, and the planner can only know one of them. It sets
 * `reason` when it declined to emit a delete at all — a module still holding
 * remote changes, a folder with uncommitted work. A delete it *did* emit and
 * that then failed is invisible to it, because the failure happened after
 * planning. So is an embedded file the executor found in use after all, which it
 * hands over in `kept`. Both are read off what ran, and have to be said here:
 * the section closes with "each line says why", and this is the one case where
 * no line would carry a why.
 *
 * Called only for orphans that survived the filter, so `pruned` still true on
 * an executed run means exactly "attempted, and it did not land".
 */
function orphanNotes(orphan, side, run) {
  const notes = [];
  const here = side === 'canvas' && hereNote(orphan);
  if (here) notes.push(here);
  if (orphan.goneThere) {
    notes.push(
      'gone from Canvas already, so a prune only takes its entry out of the ' +
        'sync state',
    );
  }
  if (orphan.reason) notes.push(orphan.reason);
  const held = run.heldBack.get(orphan.itemPath);
  if (orphan.coveredByModule && run.heldModules.has(orphan.moduleFolder)) {
    notes.push(`left alone with its ${side === 'local' ? 'folder' : 'module'}`);
  } else if (run.executed && orphan.pruned === true && held) {
    notes.push(`left alone: ${held}`);
  } else if (
    run.executed &&
    orphan.pruned === true &&
    !run.gone.has(orphan.itemPath)
  ) {
    const why = run.kept.get(orphan.itemPath);
    notes.push(
      why ?? 'the delete was attempted and it failed; see the errors below',
    );
  }
  return notes.length > 0 ? ` (${notes.join('; ')})` : '';
}

/**
 * What a prune takes from Canvas for an `.mdx` file that an earlier release
 * uploaded. A file another item or a page is on stays.
 */
const OLD_UPLOAD =
  'its module item there, and its file unless something else uses it';

/**
 * What uses an embedded file that a prune deletes from Canvas: nothing, or a
 * markdown file that neither Canvas nor the website has (`onlyShownIn`).
 */
const unusedBut = ({ onlyShownIn }) =>
  onlyShownIn
    ? `only ${onlyShownIn} shows, and neither Canvas nor the website has ` +
      'that page'
    : 'nothing embeds any more';

/**
 * Whether what is orphaned on Canvas is here as well. Of an embedded file the
 * gather looked, unless it could not. A file that a file item was on and an item
 * that something else is said of have no answer here.
 */
function hereNote(orphan) {
  if (orphan.leftByItem || orphan.heldBy || orphan.sitePage) return '';
  if (orphan.onlyShownIn || orphan.stillHere) return 'the file here stays';
  if (orphan.kind === 'file' && orphan.stillHere !== false) return '';
  return 'gone here';
}

/**
 * That such a file is locked in Canvas, by somebody who may have meant to keep
 * it. A prune deletes it all the same, so each list of them says so before. And
 * so for a file item whose file somebody locked, which goes with its item.
 */
const lockedNote = ({ lockedInCanvas, kind, type }) =>
  !lockedInCanvas
    ? ''
    : kind === 'item' || type === 'delete-canvas-item'
      ? '; its file is locked in Canvas'
      : '; it is locked in Canvas';

/** The file items that are closed because another one on their file is. */
function sharedFileLines(entries, at) {
  if (entries.length === 0) return [];
  return [
    ...entries.map(
      ({ itemPath, with: other, closedOnCanvas, binaryPath }) =>
        `  - ${at(itemPath)}: ${at(other)} ` +
        `${closedOnCanvas ? 'is unpublished on Canvas' : 'says `published: false`'}` +
        `${binaryPath ? `, and both are for ${at(binaryPath)}` : ''}`,
    ),
    '  A file on Canvas is open or closed for every file item on it, so ' +
      'students can open it from none of them, and a sync writes ' +
      '`published: false` into the others. To open the file, publish every ' +
      'file item on it. To open it in one place only, give that item a copy ' +
      'of the file under another name.',
  ];
}

/** The files whose items a run with `-m` cannot weigh, one line for each. */
function leftOutFileLines(entries, at) {
  if (entries.length === 0) return [];
  const byFile = new Map();
  for (const entry of entries) {
    const key = `${entry.binaryPath}\n${entry.leftOut}`;
    byFile.set(key, [...(byFile.get(key) ?? []), entry]);
  }
  return [
    ...[...byFile.values()].map(
      ([{ binaryPath, leftOut }, ...more]) =>
        `  - ${at(binaryPath ?? leftOut)}: ${at(leftOut)} is on this file ` +
        `too, and this run leaves it out (${plural(more.length + 1, 'file item')} ` +
        'left as they are)',
    ),
    '  A file on Canvas is open or closed for every file item on it, so only ' +
      'a run that has them all settles them. Until then it stays closed. Run ' +
      'without `-m`.',
  ];
}

/** Each line says whether its file is gone here, or what else left it there. */
const ORPHANS_THERE_TITLE =
  'Orphaned on Canvas (nothing in course/ uses it any more)';

/** Said by one run only, so under `--quiet` as well. */
const ORPHAN_FORGOTTEN_TITLE =
  'Orphaned on Canvas (left there, as somebody renamed, replaced or locked it)';

const UNLOCKED_TITLE =
  'Unlocked on Canvas (a page shows the file, and no file item is on it)';
// Two titles, because the run found the one lock and stands behind the other.
const RESOLVED_TITLE = 'Conflicts resolved';
const WOULD_RESOLVE_TITLE = 'Conflicts that would be resolved';
const LEFT_LOCKED_TITLE = 'Locked on Canvas, and left locked';
const WOULD_LEAVE_LOCKED_TITLE = 'Locked on Canvas, and would be left locked';
const LEFT_LOCKED_ITEM_TITLE = `${LEFT_LOCKED_TITLE} with a file item on it`;
const WOULD_LEAVE_LOCKED_ITEM_TITLE = `${WOULD_LEAVE_LOCKED_TITLE} with a file item on it`;
const OPENED_TITLE = 'Opened on Canvas for a published file item here';
const WOULD_OPEN_TITLE =
  'Would be opened on Canvas for a published file item here';
const CLOSED_TITLE = 'Locked on Canvas for an unpublished file item';

const WOULD_LEAVE_RENAMED_TITLE =
  'Would be left on Canvas (renamed there while a file item is on it)';
const LEFT_RENAMED_TITLE =
  'Left on Canvas (renamed there while a file item was on it)';
const OTHER_FOLDER_TITLE = 'In another folder on Canvas than here';
const WOULD_BE_IN_OTHER_TITLE =
  'Would be in another folder on Canvas than here';
const KEPT_BESIDE_TITLE = 'Kept here beside another file of that name';
const WRITTEN_OVER_TITLE = 'Written over here with the file on Canvas';
const WOULD_WRITE_OVER_TITLE =
  'Would be written over here with the file on Canvas';
const WOULD_KEEP_BESIDE_TITLE =
  'Would be kept here beside another file of that name';
// What the command holds back: a push, a pull, and `status`, which writes to
// neither side and says what a sync would do.
const LEFT_HERE_TITLE =
  'Left alone in course/ (this command writes to Canvas only)';
const LEFT_THERE_TITLE =
  'Left alone on Canvas (this command writes to course/ only)';
const A_SYNC_TITLE = 'A sync would apply';
const MADE_PLACE_TITLE = 'Moved to another folder on Canvas';
const WOULD_MAKE_PLACE_TITLE = 'Would be moved to another folder on Canvas';
const LOST_COMMENTS_TITLE = 'Comments not brought back (Canvas keeps none)';
const WOULD_LOSE_COMMENTS_TITLE =
  'Comments that would not come back (Canvas keeps none)';
const RENAMED_THERE_TITLE = 'Given another name on Canvas';
const WOULD_RENAME_THERE_TITLE = 'Would be given another name on Canvas';
const NAMED_BACK_TITLE = 'Given its own name back on Canvas';
const WOULD_NAME_BACK_TITLE = 'Would be given its own name back on Canvas';
// One that did not get it, because a file of somebody else has the name by now.
const KEPT_NUMBER_TITLE =
  'Kept under a number on Canvas (another file has its name)';
const WOULD_KEEP_NUMBER_TITLE =
  'Would be kept under a number on Canvas (another file has its name)';
const ASIDE_TITLE = 'Left under a number on Canvas';
const WOULD_STAY_ASIDE_TITLE = 'Would be left under a number on Canvas';
const BESIDE_RENAMED_TITLE =
  'Open on Canvas beside a file somebody renamed and locked there';
const LEFT_OPEN_TITLE = 'Open on Canvas with an unpublished file item here';
const NAMESAKE_TITLE = 'A file of that name was on Canvas already';
const IS_NAMESAKE_TITLE = 'A file of that name is on Canvas already';
const ADOPTED_TITLE = 'Adopted (matched to something already in Canvas)';
const WOULD_ADOPT_TITLE =
  'Would be adopted (matched to something already in Canvas)';
const MADE_ANYWAY_TITLE = 'Made after an earlier run got no answer';
const WOULD_MAKE_ANYWAY_TITLE =
  'Would be made after an earlier run got no answer';
// A question no run answers for the author (`askOutside` in `cli/canvas/run.js`).
const OUTSIDE_TITLE = 'Still on Canvas, in no module';
const RENAMES_TITLE = 'Possible renames awaiting an answer';
// The same two in a preview.
const WOULD_CLOSE_TITLE =
  'Would be locked on Canvas for an unpublished file item';
const WOULD_LEAVE_OPEN_TITLE =
  'Open on Canvas, and would be left open, with an unpublished file item here';
const WOULD_BE_BESIDE_TITLE =
  'Would be open on Canvas beside a file somebody renamed and locked there';
const LOCKED_LATE_TITLE =
  'Locked on Canvas after all (an earlier run could not)';

/** The id of a file in its line; one that a run is still to make has none. */
const idOf = (fileId) => (fileId == null ? '' : ` (Canvas file ${fileId})`);

/**
 * What a line of a preview hangs on (`foreseeLocks` in `lib/sync/apply.js`): the
 * run compares the contents of a locked file on Canvas with those here, and a
 * preview does not.
 */
const onlyIf = (maybe) =>
  maybe === undefined
    ? ''
    : maybe === 'same'
      ? ', if that file has the contents of here already'
      : ', if that file has other contents than here';

/**
 * Who had a file locked, in its line: the unpublished file items of the course
 * that are off it now, or will be, as far as the run knows them (`hadLocked`
 * of `applyPlan`).
 */
const lockedBy = ({ hadLocked }, { ahead = false } = {}) => {
  if (!hadLocked) return '';
  const has = hadLocked.length === 1 ? 'has' : 'have';
  return `; ${hadLocked.join(' and ')} ${ahead ? has : 'had'} it locked`;
};

/** The locked files a run opens by publishing a file item on them. */
function openedLines(files, { ahead = false, verbose } = {}) {
  if (files.length === 0) return [];
  const it = files.length === 1 ? 'it' : 'them';
  const names = files.map(
    ({ ref, fileId, pages, itemPath, maybe }) =>
      `  - ${ref}${idOf(fileId)}${onPages(pages)}` +
      `${itemPath === ref ? '' : `; ${itemPath} opens it`}${onlyIf(maybe)}`,
  );
  return [
    ...firstNames(names, { verbose }),
    `  A file item that says \`published: true\` opens its file, so students ` +
      `${ahead ? 'could' : 'can'} open ${it} ${ahead ? 'then' : 'now'}. ` +
      `If they should not have ${it}, unpublish the file item: ` +
      '`npx coursewright unpublish <path>`, then sync.',
  ];
}

/** The files a run uploaded that are open against what a file item here says. */
function leftOpenLines(files, { ahead = false } = {}) {
  if (files.length === 0) return [];
  const one = files.length === 1;
  const it = one ? 'it' : 'them';
  return [
    ...files.map(
      ({ ref, fileId, itemPath, maybe }) =>
        `  - ${ref}${idOf(fileId)}; ${itemPath} says \`published: false\`` +
        onlyIf(maybe),
    ),
    (ahead
      ? '  The run would leave that as it is, because'
      : `  ${one ? 'It was' : 'They were'} open on Canvas before this run, which ` +
        'left that as it is, because') +
      ` somebody may have opened ${it} there on ` +
      `purpose. Students can open ${it}. The next \`sync\` writes \`published: true\` into the ` +
      `file ${one ? 'item' : 'items'}. If students should not have ${it}, ` +
      `lock ${it} in the Files area of the course first.`,
  ];
}

/** The files that file items went away from and that somebody renamed. */
function leftRenamedLines(files, { ahead = false } = {}) {
  if (files.length === 0) return [];
  return [
    ...files.map(
      ({ itemPath, fileId, name, nameBefore }) =>
        `  - "${name}" (Canvas file ${fileId}), which ${itemPath} ` +
        `${ahead ? 'is on now; it was' : 'was on as'} "${nameBefore}"`,
    ),
    '  The run deletes the file an item leaves, but one that has another name ' +
      "in Canvas is taken for somebody's own. No later run lists it: delete " +
      'it in the Files area of the course if nobody wants it.',
  ];
}

/**
 * The files a page sent that are open beside the one it showed, which somebody
 * renamed and locked in Canvas: one line for each, naming both.
 */
function besideRenamedLines(files, { ahead = false } = {}) {
  return files.map(
    ({ ref, fileId, itemPath, renamedId, renamedName, maybe }) =>
      `  - ${ref}${idOf(fileId)} ${ahead ? 'would go' : 'went'} up as a new ` +
      `file that students can open, for ${itemPath}${onlyIf(maybe)}. The file ` +
      `it ${ahead ? 'is now' : 'was'}, "${renamedName}" (Canvas file ` +
      `${renamedId}), has another name in Canvas and is locked there, and ` +
      `${ahead ? 'would stay' : 'stays'} as it is. ` +
      (ahead
        ? 'Lock the new one in the Files area of the course after the run if ' +
          'students should not have it.'
        : 'Lock the new one in the Files area of the course if students ' +
          'should not have it.'),
  );
}

/**
 * That the contents here went over those of a file nobody here knew of, in the
 * line of a file that was locked. In a preview the id in the line is the one that
 * file has now.
 */
const goesOverIt = ({ wentOver, was }, { ahead = false } = {}) => {
  if (!wentOver) return '';
  if (!ahead) {
    return (
      ', and the contents here went over it' +
      (was == null ? '' : ` (it was Canvas file ${was})`)
    );
  }
  const others = wentOver === 'maybe' ? ' if it has others' : '';
  return `, and the contents here would go over it${others}`;
};

/**
 * The files that were on Canvas in the place of one here and that no row here
 * named, each with the id it had and with what sent the upload: one that the
 * contents here went over, and a locked one that had them already.
 */
function namesakeLines(files, { ahead = false, verbose } = {}) {
  if (files.length === 0) return [];
  const one = files.length === 1;
  const it = one ? 'it' : 'them';
  const names = files.map(
    ({ ref, fileId, was, itemPath, closed, wentOver, maybe }) => {
      const start = `  - ${ref}${ahead ? '' : idOf(fileId)}, for ${itemPath}; `;
      const there = `Canvas file ${was}`;
      const locks = { now: 'be locked', stays: 'stay locked' }[closed];
      if (ahead && locks && wentOver !== true) {
        return (
          `${start}${there} would ${locks}` +
          (wentOver
            ? goesOverIt({ wentOver }, { ahead })
            : ', and has the contents of here already') +
          onlyIf(maybe)
        );
      }
      const isLocked = closed === 'now' ? 'is locked now' : 'stays locked';
      if (!wentOver) {
        return `${start}it had the contents of here already, and ${isLocked}`;
      }
      return (
        `${start}it ${ahead ? 'would take' : 'took'} the place of ${there}` +
        (locks ? `, and ${ahead ? `would ${locks}` : isLocked}` : '') +
        onlyIf(wentOver === 'maybe' ? 'others' : maybe)
      );
    },
  );
  const over = files.some(({ wentOver }) => wentOver);
  const loses =
    `Canvas keeps one file of a name in a folder: the links to ${it} ` +
    (ahead
      ? `would lead to the contents here, and what ` +
        `${one ? 'it holds' : 'they hold'} would be gone from Canvas. To keep ` +
        `${it}, give ${it} another name in the Files area of the course before ` +
        'the run.'
      : `lead to the contents here now, and what ${one ? 'it' : 'they'} held ` +
        'is gone from Canvas. If somebody needs that, upload it there again ' +
        'under another name.');
  return [
    ...firstNames(names, { verbose }),
    `  Nothing here ${ahead ? 'has' : 'had'} a record of ${it}, so somebody ` +
      `else may have put ${it} there.${over ? ` ${loses}` : ''}`,
  ];
}

/**
 * The files from Canvas that came down for a new file item where another file of
 * their name is, each under the name it got for that. Neither side won: both
 * files are here, and both are on Canvas once a run has sent the one that was
 * here.
 */
function keptBesideLines(files, { ahead = false, whereIsItem }) {
  if (files.length === 0) return [];
  const one = files.length === 1;
  return [
    ...files.map(
      ({ ref, beside, itemPath, fileId, name, maybe }) =>
        `  - ${ref}, for ${whereIsItem(itemPath)}: ` +
        `${ahead ? 'would be ' : ''}"${name}" from Canvas (Canvas file ` +
        `${fileId}), beside ${beside}${onlyIf(maybe)}`,
    ),
    `  The ${one ? 'file' : 'files'} here ${ahead ? 'would stay' : 'stayed'} as ` +
      `${one ? 'it is' : 'they are'}: a file that is new from Canvas is not ` +
      'written over another one of its name. Compare the two. To be rid of one, ' +
      'take out the page link or the file item that names it, and the file ' +
      'with it.',
  ];
}

/**
 * The files of file items here that got the contents of the one on Canvas. The
 * list of changes above names a file item by its wrapper, which nothing was
 * written to then.
 */
function writtenOverLines(files, { ahead = false, whereIsItem, isUnsaved }) {
  if (files.length === 0) return [];
  const isLost = ({ ref }) => isUnsaved?.(ref) === true;
  const saved = files.filter((file) => !isLost(file));
  const version = `the version that ${ahead ? 'is here now' : 'was here'}`;
  return [
    ...files.map((file) => {
      const { ref, itemPath, fileId, name, maybe } = file;
      const own = ref === itemPath;
      return (
        `  - ${own ? whereIsItem(ref) : ref}` +
        `${own ? '' : `, for ${whereIsItem(itemPath)}`}: with "${name}" ` +
        `(Canvas file ${fileId})${onlyIf(maybe)}` +
        (isLost(file) ? `; git has no copy of ${version}` : '')
      );
    }),
    ...(saved.length > 0
      ? [
          `  The last commit has ${version}` +
            `${saved.length < files.length ? ' of the others' : ''}.`,
        ]
      : []),
  ];
}

/** The files of file items that are in the folder of another module there. */
function otherFolderLines(files, { ahead = false } = {}) {
  if (files.length === 0) return [];
  // A preview does not ask for the folder, and can know only what else is in it.
  const where = ({ folder, beside }) => {
    if (folder !== undefined) return folder === '' ? 'the top folder' : folder;
    return beside === undefined
      ? 'the folder it is in now'
      : `the folder that ${beside} is in`;
  };
  return [
    ...files.map(
      (file) =>
        `  - ${file.ref}${idOf(file.fileId)}: ${ahead ? 'would stay ' : ''}in ` +
        `${where(file)}, for ${file.itemPath}` +
        (file.folder === undefined && file.beside === undefined
          ? `, unless that is ${file.own}`
          : '') +
        onlyIf(file.maybe),
    ),
    '  A file item that goes to a file in another module has it in the folder ' +
      'on Canvas that its old file was in. Where the two have one name, it is ' +
      'the same file there, with the links to it and a lock somebody set. A ' +
      'later run moves it when that place is needed.',
  ];
}

/**
 * The files here whose text was replaced by the one on Canvas, or would be, and
 * the comments that went with it. Only a note of the author's own is lost there,
 * and no later run knows of it.
 *
 * @param {object[]} actions
 * @param {Map<string, number>} [counts] - By the path the plan has.
 */
function lostCommentsLines(actions, counts = new Map(), run) {
  const written = actions.filter(
    ({ type, itemPath }) =>
      type === 'update-local-item' && counts.has(itemPath),
  );
  if (written.length === 0) return [];
  return [
    ...written.map(
      (action) =>
        `  - ${whereIs(action, run)}: ` +
        plural(counts.get(action.itemPath), 'comment'),
    ),
    '  Canvas stores no comment (`<!-- … -->`), so the text that ' +
      (run.executed
        ? 'came down has none. The last commit has the ones that were in it: ' +
          '`git diff` shows them.'
        : 'would come down has none. The last commit has the ones that are in ' +
          'it: `git diff` would show them after the run.'),
  ];
}

/**
 * The files that a run moves on Canvas, to the folder and the name that their
 * path here has, so that a file of the same name does not replace them there
 * (`madePlace`). One that is in that folder already gets another name and stays:
 * those have a section of their own (`renamed`).
 */
function madePlaceLines(files, { ahead = false, renamed = false } = {}) {
  const listed = files.filter(({ from, to }) => (from === to) === renamed);
  if (listed.length === 0) return [];
  const went = ahead ? 'would go' : 'went';
  const how = ({ ref, forRef, from, to, name }) => {
    const [file, own] = [forRef, ref].map(baseName);
    return renamed
      ? `${went} from the name ${file} to ${name ?? own} there, because ` +
          `${forRef} goes up under that name`
      : `${went} from ${from} to ${to} there` +
          `${name === undefined ? '' : `, as ${name}`}, because ${forRef} ` +
          `goes up where it ${ahead ? 'is' : 'was'}`;
  };
  return [
    ...listed.map(
      (file) =>
        `  - ${file.ref}: ${how(file)}${onlyIf(file.maybe)}` +
        (file.outside
          ? `. ${file.outside} is not in this run: nothing but the ` +
            `${renamed ? 'name' : 'folder'} of this file changes there`
          : ''),
    ),
    '  Two files of one name do not fit in one folder on Canvas, so the file ' +
      (renamed ? 'gets another there. ' : 'goes to the folder it has here. ') +
      (listed.some(({ isUnseen }) => isUnseen)
        ? `Where a file of ${renamed ? 'that' : 'its'} name is in that folder ` +
          'already, it gets a number behind its name. '
        : '') +
      'The links to it keep working.',
  ];
}

/**
 * The files that an earlier run left under a number, because it stopped while two
 * files changed places, and that this one gives the name they have here
 * (`nameBack` in `lib/sync/apply.js`). Canvas gives another number where somebody
 * has put a file of that name there since, and such a file is under a heading
 * of its own (`kept`): it did not get its name back.
 */
function namedBackLines(all = [], { ahead = false, kept = false } = {}) {
  const isOwn = ({ ref, to }) => to === baseName(ref);
  const files = all.filter((file) => isOwn(file) !== kept);
  if (files.length === 0) return [];
  return [
    ...files.map((file) => {
      const { ref, from, to } = file;
      const own = baseName(ref);
      return (
        `  - ${ref}: ` +
        (isOwn(file)
          ? `${ahead ? 'would go' : 'went'} from the name ${from} to ${to} ` +
            `there${onlyIf(file.maybe)}`
          : `${ahead ? 'would be' : 'is'} called ${to} there, because another ` +
            `file has the name ${own}${onlyIf(file.maybe)}. To give it its own, ` +
            'rename or delete the other one in the Files area of the course, ' +
            'then rename this one')
      );
    }),
    '  An earlier run stopped while two files changed places, and left a number ' +
      'behind the name. The links to the file keep working.' +
      (ahead && !kept
        ? ' If another file has the name there by then, it keeps a number.'
        : ''),
  ];
}

/** The files still under such a number once a run is through (`filesAside`). */
function asideLines(files = [], run) {
  if (files.length === 0) return [];
  return [
    ...files.map(
      ({ path: at, fileId, name }) =>
        `  - ${run.executed ? at : run.at(at)}: its file is called "${name}" ` +
        `there${idOf(fileId)}`,
    ),
    '  A run stopped while two files changed places, and students download the ' +
      'file under that name. The next `npx coursewright push` or ' +
      '`npx coursewright sync` that uploads it gives it the name it has here. ' +
      'Or rename it in the Files area of the course.',
  ];
}

/**
 * The files a run locks, or would, because an earlier one could not: Canvas
 * refused the lock, or the upload of a new file got no answer (`place`), and a
 * run that has not looked yet does not know which file that is.
 */
function lockedLateLines(actions, { executed }) {
  const refused = actions.filter(({ place }) => !place);
  const unanswered = actions.filter(({ place }) => place);
  const lines = [];
  if (refused.length > 0) {
    const it = refused.length === 1 ? 'it' : 'them';
    lines.push(
      ...refused.map(
        ({ itemPath, canvasFileId }) =>
          `  - ${itemPath} (Canvas file ${canvasFileId})`,
      ),
      `  That run was to lock ${it} after an upload, for an unpublished file ` +
        `item or because somebody had locked ${it} before, and Canvas ` +
        'refused. ' +
        (executed
          ? `This run locked ${it}.`
          : `Unless somebody locked ${it} since, students can open ${it} ` +
            `now. The run would lock ${it}; until then, lock ${it} in the ` +
            'Files area of the course.') +
        ` If students should have ${it}, publish ${it} in the Files area of ` +
        'the course.',
    );
  }
  if (unanswered.length > 0) {
    const it = unanswered.length === 1 ? 'it' : 'them';
    lines.push(
      ...unanswered.map(
        ({ itemPath, canvasFileId }) => `  - ${itemPath}${idOf(canvasFileId)}`,
      ),
      `  That run sent ${it} for an unpublished file item and got no answer ` +
        `to the upload, so it had no file to lock. ` +
        (executed
          ? `The upload had arrived, and this run locked ${it}.`
          : unanswered.every(({ canvasFileId }) => canvasFileId != null)
            ? `The upload had arrived, and students can open ${it} now. The run ` +
              `would lock ${it}; until then, lock ${it} in the Files area of ` +
              'the course.'
            : `If the upload reached Canvas, students can open ${it} now. The ` +
              `run would look for ${it} in the Files area and lock ${it}; until ` +
              `then, look in the Files area of the course and lock ${it} there.`) +
        ` If students should have ${it}, publish the file item: ` +
        '`npx coursewright publish <path>`, then sync.',
    );
  }
  return lines;
}

/** What takes a file from students, under a list of files a run opens to them. */
const KEEP_CLOSED =
  'To keep a file from students, give it a file item that says ' +
  '`published: false`, or lock it in the Files area of the course.';

/**
 * The same ahead of the run. The file is locked then, by the item that is off
 * it, so a lock set in the Files area before the run changes nothing: it is the
 * one the run takes off.
 */
const KEEP_CLOSED_AHEAD =
  'To keep a file from students, give it a file item that says ' +
  '`published: false`, or lock it in the Files area of the course after the ' +
  'run: the lock it has now is the one the run would take off.';

/** The files a run would unlock, in a preview of it. */
function wouldUnlockLines(files) {
  if (files.length === 0) return [];
  const why =
    files.length === 1
      ? 'An unpublished file item has it locked on Canvas, and that item is ' +
        'off the file or would be. Canvas keeps the lock then, so the run ' +
        'would unlock the file, and students could open it.'
      : 'An unpublished file item has each of them locked on Canvas, and ' +
        'those items are off the files or would be. Canvas keeps the lock ' +
        'then, so the run would unlock the files, and students could open them.';
  return [
    ...files.map(
      (file) =>
        `  - ${file.ref}${lockedBy(file, { ahead: true })}${onlyIf(file.maybe)}`,
    ),
    `  ${why} ${KEEP_CLOSED_AHEAD}`,
  ];
}

/** The files a run unlocked, and why it did. */
function unlockedLines(files) {
  if (files.length === 0) return [];
  const why =
    files.length === 1
      ? 'An unpublished file item had it locked on Canvas, and that item is ' +
        'off the file now. Canvas keeps the lock then, so the run unlocked ' +
        'the file, and students can open it now.'
      : 'An unpublished file item had each of them locked on Canvas, and ' +
        'those items are off the files now. Canvas keeps the lock then, so ' +
        'the run unlocked the files, and students can open them now.';
  return [
    ...files.map((file) => `  - ${file.ref}${lockedBy(file)}`),
    `  ${why} ${KEEP_CLOSED}`,
  ];
}

/**
 * The files a page shows that were locked before a run and still are, with the
 * pages. The run may have locked one again itself, after an upload opened it.
 * No failure: somebody may have locked each on purpose. A pull names the ones
 * whose unpublished file item is gone (`itemGone`), which a push would unlock.
 * And one that only a page students cannot see shows (`hidden`). One that a file
 * item came to has a list of its own (`leftLockedItemLines`).
 */
function leftLockedLines(files) {
  return [
    ...leftLockedGroup(
      files.filter(
        ({ itemGone, closedBy, closes, hidden }) =>
          !itemGone && !closedBy && !closes && !hidden,
      ),
    ),
    ...leftLockedGroup(files.filter(({ itemGone }) => itemGone)),
    ...hiddenLocked(
      files.filter(({ hidden, closedBy }) => hidden && !closedBy),
    ),
  ];
}

/**
 * And those with a file item on them (`closes`), which is unpublished on Canvas
 * because of it, whatever it says here.
 */
function leftLockedItemLines(files) {
  return [false, true].flatMap((marked) => {
    const found = files.filter(
      (file) => file.closes && (file.marked === true) === marked,
    );
    return [
      ...foundLocked(
        found.filter(
          (file) => !file.closers && !file.closerOff && !file.forContents,
        ),
      ),
      ...closedWithContents(found.filter((file) => file.forContents)),
      ...foundClosed(found.filter((file) => file.closers)),
      ...foundClosed(found.filter((file) => file.closerOff)),
    ];
  });
}

/**
 * The ones the run took an unpublished file item from, which only pages that
 * students cannot see show (`hidden`). No later run names them: the one that
 * publishes the page reads no file.
 */
function hiddenLocked(files, { ahead = false } = {}) {
  if (files.length === 0) return [];
  const one = files.length === 1;
  const it = one ? 'it' : 'them';
  const pages = thosePages(files);
  return [
    ...files.map(
      ({ ref, fileId, pages: shown, maybe, hadLocked }) =>
        `  - ${ref}${idOf(fileId)}, on ${shown.join(', ')}` +
        lockedBy({ hadLocked }, { ahead }) +
        onlyIf(maybe),
    ),
    (ahead
      ? `  No student can see ${pages} now, so the run would leave ${it} ` +
        `locked. An unpublished file item has ${it} locked, that item would ` +
        `be off the ${one ? 'file' : 'files'}, and Canvas keeps the lock. No later `
      : `  No student can see ${pages} now, so the run left ${it} locked. An ` +
        `unpublished file item had ${it} locked, that item is off the ` +
        `${one ? 'file' : 'files'} now, and Canvas keeps the lock. No later `) +
      `run knows that the lock was that of the item, and none opens ${it}: ` +
      `when you publish ${pages === 'that page' ? 'the page' : 'such a page'}, ` +
      'publish the file in the Files area of the course as well.',
  ];
}

/**
 * The files that an unpublished file item here closes, whether the run locked
 * them or they were: the run that uploads one names it (`closedBy`), and one
 * closed by a lock that came along with its item (`movedLock`).
 */
function closedForItemLines(files, { ahead = false } = {}) {
  return [
    ...closedUploads(
      files.filter(({ closedBy, movedLock }) => closedBy && !movedLock),
      { ahead },
    ),
    ...movedLocks(
      files.filter(({ movedLock, kept }) => movedLock && !kept),
      { ahead },
    ),
    ...movedLocks(
      files.filter(({ kept }) => kept),
      { kept: true, ahead },
    ),
  ];
}

const onPages = (pages) => (pages.length > 0 ? `, on ${pages.join(', ')}` : '');

/**
 * The ones a file item closed by a lock from the file it was on before. The
 * author reads `published: true` in that item, so its line says where it is not. A sync
 * writes that lock here. With `kept` it was a push, which does not, and which
 * could not tell that the item goes to another file.
 */
function movedLocks(files, { kept = false, ahead = false } = {}) {
  if (files.length === 0) return [];
  const one = files.length === 1;
  const lock =
    `  ${one ? 'It was' : 'Those items were'} on another file, which was ` +
    'locked in Canvas since the last sync. On Canvas that unpublishes the ' +
    'item, so ';
  return [
    ...files.map(
      ({ ref, fileId, pages, closedBy, maybe }) =>
        `  - ${ref}${idOf(fileId)}${onPages(pages)}; ${closedBy[0]} ` +
        `${ahead ? 'would close' : 'closes'} it${onlyIf(maybe)}. That item ` +
        // A sync has written it here by now.
        `${ahead || kept ? 'is' : 'was'} unpublished on Canvas, and ` +
        'published here.',
    ),
    kept
      ? `${lock}${one ? 'its new file' : 'their new files'} ` +
        `${ahead ? 'would be' : one ? 'is' : 'are'} closed as ` +
        'well. The next `sync` writes `published: false` here. If students ' +
        `should have ${one ? 'it' : 'them'}, publish ` +
        `${one ? 'it' : 'them'} in the Files area of the course.`
      : (ahead
          ? `${lock}a \`sync\` writes \`published: false\` here and closes ` +
            `${one ? 'its new file' : 'their new files'}`
          : `${lock}${one ? 'it says' : 'they say'} \`published: false\` ` +
            `here now, and ${one ? 'its new file is' : 'their new files are'} ` +
            'closed') +
        '. If students should have ' +
        `${one ? 'it' : 'them'}, publish the file item: ` +
        '`npx coursewright publish <path>`, then sync.',
  ];
}

/**
 * The locked ones that a file item came to which says `published: true`, or was
 * opened in Canvas. After a sync it says `published: false` here (`marked`).
 */
function foundLocked(files) {
  if (files.length === 0) return [];
  const one = files.length === 1;
  const it = one ? 'it' : 'them';
  return [
    ...files.map(
      ({ ref, fileId, pages, closes, ...over }) =>
        `  - ${ref} (Canvas file ${fileId})${onPages(pages)}; ${closes} is ` +
        `on it now${goesOverIt(over)}`,
    ),
    `  ${one ? 'It was' : 'They were'} locked before this run, which left ` +
      `${it} locked: somebody may have locked ${it} in Canvas on purpose. ` +
      itemsAre(one) +
      (files[0].marked
        ? 'and here as well'
        : `whatever ${one ? 'it says' : 'they say'} here`) +
      '. If ' +
      `students should have ${it}, publish ${it} in the Files area of the ` +
      'course.',
  ];
}

/**
 * What became of the file items on the files a group names, each of which has
 * one of its own: "the file item is", and "the file items are" for several.
 */
const itemsAre = (one, { ahead = false } = {}) =>
  `So the file ${one ? 'item' : 'items'} ` +
  `${ahead ? 'would be' : one ? 'is' : 'are'} unpublished on Canvas, `;

/**
 * The ones that the run locked itself: somebody had locked another file in
 * Canvas with these contents in it, which the run deleted, or which has the
 * contents of another binary since. The contents stay closed with the file they
 * are in now (`lockForPlace` in `lib/sync/apply.js`).
 */
function closedWithContents(files, { ahead = false } = {}) {
  if (files.length === 0) return [];
  const one = files.length === 1;
  const it = one ? 'it' : 'them';
  const marked = files[0].marked && !ahead;
  return [
    ...files.map(
      ({ ref, fileId, pages, closes, maybe }) =>
        `  - ${ref}${idOf(fileId)}${onPages(pages)}; ${closes} ` +
        `${ahead ? 'would be on it' : 'is on it now'}${onlyIf(maybe)}`,
    ),
    `  Somebody had locked ${one ? 'this file' : 'these files'} in Canvas. ` +
      (ahead
        ? `The run would send ${it} to another place there, and lock ${it} ` +
          'in the request after that. '
        : `The run sent ${it} to another place there, and locked ${it} in ` +
          'the request after that. ') +
      itemsAre(one, { ahead }) +
      (ahead
        ? 'and a `sync` writes that here'
        : marked
          ? 'and here as well'
          : `whatever ${one ? 'it says' : 'they say'} here`) +
      `. If students should have ${it}, publish ${it} in the Files area of ` +
      'the course.',
  ];
}

/**
 * The ones that another file item of the course, unpublished, had closed: it is
 * on the file in Canvas still (`closers`), or the run took it off (`closerOff`).
 * The file stays closed either way, so this says how it opens. With `ahead` in a
 * preview, and with `marked` after a sync that wrote the state here.
 */
function foundClosed(files, { ahead = false } = {}) {
  if (files.length === 0) return [];
  const one = files.length === 1;
  const it = one ? 'it' : 'them';
  const { closerOff } = files[0];
  const marked = files[0].marked && !ahead;
  const itemPath = one ? pathForShell(files[0].closes) : '<path>';
  const lineOf = ({
    ref,
    fileId,
    pages,
    closes,
    closers,
    maybe,
    hadLocked,
    wentOver,
    was,
  }) =>
    `  - ${ref}${idOf(fileId)}${onPages(pages)}; ${closes} ` +
    (closers
      ? `${ahead ? 'would be' : 'is'} on it${ahead ? '' : ' now'}, and ` +
        `${[...closers].sort().join(' and ')} ${closers.length === 1 ? 'closes' : 'close'} it`
      : closerOff !== 'came'
        ? 'is on it'
        : (ahead ? 'would be on it' : 'is on it now') +
          goesOverIt({ wentOver, was }, { ahead })) +
    (closers ? '' : lockedBy({ hadLocked }, { ahead })) +
    onlyIf(maybe);
  const why = closerOff
    ? `An unpublished file item of this course had ${it} locked. That item ` +
      `${ahead ? 'would be' : 'is'} off the ${one ? 'file' : 'files'} ` +
      `${ahead ? 'then' : 'now'}, Canvas keeps the lock, and no later run ` +
      `opens ${it} by itself.`
    : `An unpublished file item of this course has ${it} locked and is still ` +
      `on ${it} in Canvas. ` +
      (ahead
        ? 'Only a run that takes that item off as it brings the other one ' +
          `there opens ${it}: add \`--prune-canvas\` when it is gone here.`
        : `A later run that takes that item off leaves ${it} locked.`);
  const state =
    itemsAre(one, { ahead }) +
    (marked
      ? `and ${one ? 'says' : 'say'} \`published: false\` here now`
      : `whatever ${one ? 'it says' : 'they say'} here`) +
    '.';
  const again = `publish the file ${one ? 'item' : 'items'} again`;
  const publish = `\`npx coursewright publish ${itemPath}\`, then sync`;
  return [
    ...files.map(lineOf),
    `  ${why} ${state} If students should have ${it}, ` +
      (marked
        ? `${again}: ${publish}.`
        : `let a \`sync\` write \`published: false\` here and ${again}: ` +
          `${publish}.`),
  ];
}

/** What `leftLockedLines` names, in a preview. */
function wouldLeaveLockedLines(files) {
  return [
    ...leftLockedGroup(
      files.filter(({ closes, hidden }) => !closes && !hidden),
      { ahead: true },
    ),
    ...hiddenLocked(
      files.filter(({ hidden }) => hidden),
      { ahead: true },
    ),
  ];
}

/** And what `leftLockedItemLines` names. */
function wouldLeaveItemLockedLines(files) {
  return [
    ...wouldLeaveFoundLines(
      files.filter(
        ({ closes, closers, closerOff, forContents }) =>
          closes && !closers && !closerOff && !forContents,
      ),
    ),
    ...closedWithContents(
      files.filter(({ forContents }) => forContents),
      { ahead: true },
    ),
    ...foundClosed(
      files.filter(({ closers }) => closers),
      { ahead: true },
    ),
    ...foundClosed(
      files.filter(({ closerOff }) => closerOff),
      { ahead: true },
    ),
  ];
}

function wouldLeaveFoundLines(files) {
  if (files.length === 0) return [];
  const one = files.length === 1;
  const it = one ? 'it' : 'them';
  return [
    ...files.map(
      ({ ref, fileId, pages, closes, wentOver, maybe }) =>
        `  - ${ref}${idOf(fileId)}${onPages(pages)}; ${closes} would be on it` +
        goesOverIt({ wentOver }, { ahead: true }) +
        (wentOver === 'maybe' ? '' : onlyIf(maybe)),
    ),
    `  The run would leave ${it} locked: somebody may have locked ${it} in ` +
      `Canvas on purpose. ${itemsAre(one, { ahead: true })}` +
      `and a \`sync\` writes that here. If students should have ${it}, publish ${it} in ` +
      'the Files area of the course.',
  ];
}

const thosePages = (files) =>
  files.length === 1 && files[0].pages.length === 1
    ? 'that page'
    : 'those pages';

/**
 * The ones this run uploaded, closed by the author's own word. Those whose file
 * item is gone on Canvas (`closerGone`) stand apart: to publish that item here
 * opens nothing, because no run writes into it before the author has said what
 * becomes of it. Of those, the ones that no student can see a page with
 * (`hidden`) and the ones the item came to after it was gone (`closerCame`),
 * which a run opens by other steps, each have their own words.
 */
function closedUploads(files, { ahead = false } = {}) {
  const groups = new Map();
  for (const file of files) {
    const { closerGone, closerCame, hidden } = file;
    const key = closerGone ? (hidden ? 2 : 0) + (closerCame ? 1 : 0) + 1 : 0;
    groups.set(key, [...(groups.get(key) ?? []), file]);
  }
  return [...groups.keys()]
    .sort((a, b) => a - b)
    .flatMap((key) => closedUploadGroup(groups.get(key), { ahead }));
}

function closedUploadGroup(files, { ahead }) {
  const one = files.length === 1;
  const it = one ? 'it' : 'them';
  const { closerGone, hidden } = files[0];
  const pages = thosePages(files);
  const shown = hidden
    ? `No student can see ${pages} now, and ${one ? 'the file stays' : 'the files stay'} ` +
      `closed when you publish ${pages === 'that page' ? 'it' : 'one'}.`
    : `Students cannot open ${it} from ${pages}, new contents and all.`;
  const what = closerGone
    ? whatOpensForGoneItem(files)
    : `If students should have ${it}, publish ` +
      (files.some(({ closedBy }) => closedBy.length > 1)
        ? `each file item named with ${it}: ` +
          '`npx coursewright publish <path…>`'
        : 'the file item: `npx coursewright publish <path>`') +
      ', then sync. If not, take the link off the page.';
  return [
    ...files.map(
      ({ ref, fileId, pages: on, closedBy, maybe, ...over }) =>
        `  - ${ref}${idOf(fileId)}, on ${on.join(', ')}; ` +
        `${[...closedBy].sort().join(' and ')} ` +
        `${closedBy.length === 1 ? 'closes' : 'close'} it` +
        `${goesOverIt(over, { ahead })}${onlyIf(maybe)}`,
    ),
    `  ${shown} A file item that says \`published: false\` closes its file ` +
      `wherever it is shown. ${what}`,
  ];
}

/**
 * What opens a file that an item closed which is gone on Canvas. To delete the
 * item here does, where a page that students can see shows the file by then; not
 * where the item was on another file when Canvas lost it (`closerCame`), as the
 * lock it takes along is that one's. To publish the item here never does, while
 * it is gone. Said as what to do, in as few sentences as that takes: an author
 * reads this under a file that students cannot open.
 */
function whatOpensForGoneItem(files) {
  const one = files.length === 1;
  const { hidden, closerCame } = files[0];
  const [item, file] = one ? ['the item', 'the file'] : ['its item', 'a file'];
  const back =
    `put ${item} back on Canvas with \`published: true\` in it (the report ` +
    'says how, under "Needs a decision" or "Orphaned locally")';
  return (
    `${one ? 'This one is' : 'These are'} gone on Canvas, so publishing ` +
    `${one ? 'it' : 'one'} here opens nothing. To open ${file}, ` +
    (closerCame
      ? `${back}. Deleting ${item} here does not open it, because the item ` +
        'was on another file when it went from Canvas: publish the file in ' +
        'the Files area of the course as well then. '
      : `delete ${item} here${hidden ? ', publish the page' : ''} and sync, ` +
        `or ${back}. `) +
    `If students should not have ${one ? 'it' : 'them'}, take the link off ` +
    'the page.'
  );
}

function leftLockedGroup(files, { ahead = false } = {}) {
  if (files.length === 0) return [];
  const one = files.length === 1;
  const it = one ? 'it' : 'them';
  const why = files[0].itemGone
    ? ahead
      ? `An unpublished file item has ${it} locked. That item is gone, Canvas ` +
        'keeps the lock, and a pull changes nothing on Canvas. No run after ' +
        'the pull knows that the lock was that of the item. A `push` or a ' +
        `\`sync\` in its place would unlock the ${one ? 'file' : 'files'}. `
      : `An unpublished file item had ${it} locked. That item is gone, Canvas ` +
        'keeps the lock, and a pull changes nothing on Canvas. No later run ' +
        'knows that the lock was that of the item. '
    : ahead
      ? `The run would leave ${it} locked: somebody may have locked ${it} in ` +
        'Canvas on purpose. '
      : `${one ? 'It was' : 'They were'} locked before this run, which left ` +
        `${it} locked: somebody may have locked ${it} in Canvas on purpose. `;
  return [
    ...files.map(
      ({ ref, fileId, pages, maybe, hadLocked, ...over }) =>
        `  - ${ref}${idOf(fileId)}, on ${pages.join(', ')}` +
        (files[0].itemGone ? lockedBy({ hadLocked }, { ahead }) : '') +
        goesOverIt(over, { ahead }) +
        onlyIf(maybe),
    ),
    `  Students cannot open ${it} from ${thosePages(files)}. ${why}` +
      `If students should have ${it}, publish ${it} in the Files area of the ` +
      'course.',
  ];
}

/**
 * Whether the write that claims an existing Canvas object actually landed.
 *
 * An adoption emits an ordinary update, so a failed one is indistinguishable
 * from any other failed update in the summary — and calling it adopted anyway
 * would tell the author their file is tied to a Canvas object it is not tied
 * to, which is worse than saying nothing.
 */
function adoptionLanded(entry, run) {
  if (entry.applied !== true) return false;
  if (!run.executed) return true;
  const type = entry.takesUp
    ? 'create-canvas-item'
    : entry.direction === 'local'
      ? 'update-canvas-item'
      : 'update-local-item';
  return run.landed.has(`${type}|${entry.itemPath}`);
}

/**
 * What is true of every page, assignment and discussion taken for one that an
 * earlier run made without getting an answer. That run kept the ids of what had
 * the title before its request, and nothing tells its own page from one that
 * somebody made under the title after that, when the request never arrived.
 *
 * @param {object[]} entries - Those of `adopted` that the run takes up.
 */
function takenUpLines(entries, { ahead }) {
  if (entries.length === 0) return [];
  const isPage = ({ canvasType }) => canvasType === 'page';
  const one = entries.length === 1;
  const same =
    `  ${one ? withArticle(entries[0].canvasType).replace(/^a/, 'A') : 'One'} ` +
    'that somebody else made in Canvas under that title after that run would ' +
    'look the same.';
  if (ahead) {
    return [
      `${same} Open ${one ? 'it' : 'each'} before the run, which writes the ` +
        `file here over it: if it is somebody else's, give it another title in ` +
        'Canvas first.',
    ];
  }
  const kept = entries.some(isPage)
    ? ' The history of a page in Canvas keeps the text it had before.'
    : '';
  const lost = entries.every(isPage)
    ? ''
    : ' Canvas shows no earlier text of an assignment or a discussion, so ask ' +
      'the colleagues who work in the course.';
  return [`${same} The file here was written over it.${kept}${lost}`];
}

/** What the menu of a course in Canvas calls where the objects of a type are. */
const MENU_OF = {
  page: 'Pages',
  assignment: 'Assignments',
  discussion: 'Discussions',
};

/**
 * The items that an earlier run sent the create of and got no answer for, and
 * that this one makes whether they are there or not: with what there is under
 * that title and in no module, and why none of it was taken for the item.
 *
 * @param {object[]} entries - `madeAnyway` of the plan.
 */
function madeAnywayLines(entries, { options, run }) {
  const made = entries.filter(
    ({ itemPath }) =>
      !run.executed || run.landed.has(`create-canvas-item|${itemPath}`),
  );
  const lines = made.flatMap((entry) => {
    const { canvasType, sentAs, title, candidates, before } = entry;
    const makes = run.executed ? 'this run made' : 'the run makes';
    const start = `  - ${run.at(entry.itemPath)}: `;
    const another = `${makes} another`;
    if (candidates.length === 0) {
      return [
        `${start}Canvas has no ${sentAs} "${title}" that the earlier run can ` +
          `have made, so ${makes} it.`,
      ];
    }
    const one = candidates.length === 1;
    const why =
      sentAs !== canvasType
        ? `it was sent as ${withArticle(sentAs)} then, and the file here is ` +
          `${withArticle(canvasType)} now, so ${makes} that`
        : before
          ? 'Canvas did not say then what it had under that title, so nothing ' +
            `says whether ${one ? 'this is' : 'one of these is'} what that run ` +
            `made, and ${another}`
          : `nothing says which of these that run made, so ${another}`;
    return [
      `${start}${why}. Delete what nobody wants under ${MENU_OF[sentAs]} in ` +
        'Canvas:',
      ...candidates.map(
        ({ id, pageUrl }) =>
          `      ${sentAs} "${title}", in no module` +
          objectUrl(options, { canvasType: sentAs, canvasId: id, pageUrl }),
      ),
    ];
  });
  return lines;
}

const withArticle = (type) => `${type === 'assignment' ? 'an' : 'a'} ${type}`;

/**
 * What became of the side that lost a conflict. For a file item that went to
 * another file, of the one it was on (`old`, of `oldFiles` in `applyPlan`).
 */
function settledBy(conflict, { old, ahead, over, isUnsaved }) {
  const { winner } = conflict;
  if (conflict.kind === 'module') {
    const name = winner === 'local' ? conflict.localName : conflict.canvasName;
    return `It ${ahead ? 'would be' : 'is'} called "${name}" on both sides${ahead ? '' : ' now'}.`;
  }
  if (winner === 'canvas') {
    const where = over?.ref ?? conflict.itemPath;
    const version = `version ${over ? `of ${over.ref} ` : ''}that ${ahead ? 'is' : 'was'} here`;
    return isUnsaved?.(where)
      ? `Git has no copy of the ${version}.`
      : `The ${version} is in git.`;
  }
  if (!old) {
    return `What was changed in Canvas ${ahead ? 'would be' : 'was'} overwritten there.`;
  }
  const file = `"${old.name}" (Canvas file ${old.fileId})`;
  const fate = old.deleted ? 'deleted' : 'left as it is';
  return ahead
    ? `It would go to another file on Canvas, and the one it is on, ${file}, ` +
        `would be ${fate} there.`
    : `It is on another file on Canvas now, and the one it was on, ${file}, ` +
        `was ${fate} there.`;
}

/**
 * Whether the write that settles a conflict actually landed, or would in the run
 * that this is a preview of. A `status` writes to neither side and stands for a
 * sync, which writes to both: only a refusal keeps one from it.
 */
function conflictLanded(conflict, run) {
  if (run.isStatus && !conflict.refusal) return true;
  if (conflict.applied !== true) return false;
  if (!run.executed) return true;
  const where = conflict.itemPath || conflict.moduleFolder;
  const object = conflict.kind === 'module' ? 'module' : 'item';
  const type =
    conflict.winner === 'local'
      ? `update-canvas-${object}`
      : `update-local-${object}`;
  return run.landed.has(`${type}|${where}`);
}

/**
 * Whether the reorder that settles a module's order actually landed.
 *
 * The winner is the side that keeps its order, so the write goes to the other
 * one: a local winner is a `reorder-canvas-module`. One reorder covers a whole
 * module, so its line in the report is the only account the author gets of what
 * happened to that module's order — nothing in the summary above is per-item
 * enough to contradict it.
 */
function reorderLanded(entry, run) {
  if (run.isStatus) return true;
  if (entry.applied !== true) return false;
  if (!run.executed) return true;
  const type =
    entry.winner === 'local' ? 'reorder-canvas-module' : 'reorder-local-module';
  return run.landed.has(`${type}|${entry.folder}`);
}

/** How many files without a `published` key are named rather than counted. */
const NAMED_AT_MOST = 10;

/**
 * The files a run sent to Canvas unpublished for want of a `published` key: a
 * count, their names where there are few, and the command that adds the key. A
 * first push of a course written before the key is mostly this.
 */
function keyMissingLines(actions, run) {
  if (actions.length === 0) return [];
  const modules = actions.filter((action) => action.itemPath === undefined);
  const items = actions.length - modules.length;
  const what = [
    ...(modules.length > 0 ? [plural(modules.length, 'module')] : []),
    ...(items > 0 ? [plural(items, 'item')] : []),
  ].join(' and ');
  return [
    `  ${what} ${run.executed ? 'went' : 'would go'} unpublished, so ` +
      `students do not see ${actions.length === 1 ? 'it' : 'them'}.`,
    ...(actions.length <= NAMED_AT_MOST
      ? actions.map(
          (action) => `  - ${run.at(action.itemPath ?? action.folder)}`,
        )
      : []),
    '  `npx coursewright publish <path>` marks one published, and `npx ' +
      'coursewright publish --all` everything in the course, also what says ' +
      '`published: false`. The next push or sync carries it to Canvas.',
  ];
}

/**
 * What `status` adds below the report: every module and item that is
 * unpublished, once a sync has run.
 *
 * @param {object[]} unpublished - `unpublished` of the plan.
 * @returns {string[]} Lines, or none when everything is published.
 */
function unpublishedLines(unpublished) {
  if (unpublished.length === 0) return [];
  return [
    '',
    `Unpublished (${unpublished.length}, hidden from students)`,
    ...unpublished.map((entry) =>
      entry.itemPath == null && entry.kind === 'item'
        ? `  - "${entry.title}", on Canvas only`
        : entry.kind === 'module'
          ? `  - ${entry.moduleFolder}: the module, with everything in it`
          : `  - ${entry.itemPath}`,
    ),
  ].map(visible);
}

/**
 * Render a plan as the run's closing report — the same sections in the same
 * order for every command that owns a plan, each omitted when it is empty.
 *
 * It is a function of its arguments alone, so it can be tested without running
 * anything, and so `status` is this over a plan that writes to neither side.
 *
 * **`applied` is what separates a report from a preview.** Given it, the report
 * describes what happened: the summary counts the actions that ran, an orphan
 * whose delete failed is still listed as sitting in the course, and a conflict
 * whose write failed is not called resolved. Without it the report describes
 * what *would* happen, which is what a dry run and `status` both want. There is
 * no separate dry-run flag, because two parameters that have to agree with each
 * other are one too many.
 *
 * @param {object} report - What `plan()` returned.
 * @param {object} [options]
 * @param {object[]} [options.applied]    - The actions `applyPlan` actually
 *   ran. Absent means "nothing was executed": report the plan as a preview.
 * @param {Array<{itemPath: string, why: string, gone?: boolean}>}
 *   [options.kept] - The Canvas files `applyPlan` left where a delete was
 *   planned, with what kept each, and the local ones that were gone before it.
 * @param {Array<Array<{from: string, to: string}>>} [options.renames] - What
 *   the reorders of the run renamed (`pathsAfter`).
 * @param {Array<{ref: string, fileId: number, itemPath: string,
 *   pages: string[]}>} [options.opened] - The locked files that `applyPlan`
 *   opened by publishing a file item; `options.wouldOpen` in a preview.
 * @param {Map<string, string[]>} [options.hadLocked] - By the path of a file,
 *   the unpublished file items that had it locked and are off it.
 * @param {string[]} [options.unlocked] - The embedded files `applyPlan`
 *   unlocked on Canvas, by path.
 * @param {Array<{ref: string, fileId: number, pages: string[],
 *   itemGone?: boolean, hidden?: boolean, closes?: string,
 *   marked?: boolean}>} [options.leftLocked] - The locked ones a page shows that it left alone.
 * @param {Array<{itemPath: string, fileId: number, name: string,
 *   nameBefore: string}>} [options.leftRenamed] - The files that file items
 *   went away from and that somebody had renamed in Canvas, left there;
 *   `options.wouldLeaveRenamed` in a preview.
 * @param {Array<{itemPath: string, fileId: number, name: string,
 *   deleted?: boolean}>} [options.oldFiles] - Every file on Canvas that a file
 *   item went away from, for the line of a conflict.
 * @param {Array<{ref: string, fileId: number, itemPath: string,
 *   folder: string}>} [options.otherFolder] - The files sent for a file item
 *   that are in the folder of another module on Canvas.
 * @param {Array<{ref: string, fileId: number, itemPath: string,
 *   renamedId: number, renamedName: string}>} [options.besideRenamed] - The
 *   files a page sent that are open beside the one it showed, which somebody
 *   renamed and locked in Canvas.
 * @param {Map<string, number>} [options.lostComments] - How many comments the
 *   files here have that a write would take out, by the path in the plan.
 * @param {Array<{ref: string, forRef: string, from: string, to: string,
 *   name?: string, outside?: string}>} [options.madePlace] - The files the run
 *   moved to another folder on Canvas, `outside` naming the module of one that
 *   `-m` left out; and `options.wouldMakePlace`, what a preview has of them.
 * @param {boolean} [options.pruneCanvas] - Whether `--prune-canvas` was given
 *   and the run still prunes: false after a prune that was not confirmed.
 * @param {boolean} [options.pruneLocal]  - The same for `--prune-local`.
 * @param {string}  [options.pruneCanvasUnconfirmed] - Why a given
 *   `--prune-canvas` did not prune: 'cannot-ask' or 'declined'.
 * @param {string}  [options.pruneLocalUnconfirmed]  - The same for
 *   `--prune-local`.
 * @param {string}  [options.baseUrl]     - For linking Canvas objects.
 * @param {string|number} [options.courseId]
 * @param {{canvas: boolean, local: boolean}} [options.writes] - The sides the
 *   command writes to: neither for `status`, and when it is left out.
 * @param {boolean} [options.sendsToCanvas] - False for a run that only writes
 *   here.
 * @param {boolean} [options.verbose]     - Name everything under a count, and
 *   not the first twenty.
 * @returns {string[]} Lines, ready to print one per call.
 */
function buildReport(report, options = {}) {
  const lines = [];
  const section = (title, body) => {
    if (body.length === 0) return;
    lines.push('');
    lines.push(title);
    lines.push(...body);
  };

  const writes = options.writes ?? { canvas: false, local: false };
  const run = {
    executed: Array.isArray(options.applied),
    // It stands for the sync, which it withholds whole.
    isStatus:
      !Array.isArray(options.applied) && !writes.canvas && !writes.local,
    ...pathsAfter(options.renames),
    landed: appliedIndex(options.applied),
    // The folders whose module or whose own delete the plan held back, by which
    // an item in one of them stays as well.
    heldModules: new Set(
      [...(report.orphans.canvas || []), ...(report.orphans.local || [])]
        .filter(({ kind, reason }) => kind === 'module' && reason)
        .map(({ moduleFolder }) => moduleFolder),
    ),
    // What only the executor could refuse, in the words for the line itself.
    heldBack: new Map(
      (report.skipped || [])
        .filter(({ itemPath, why }) => itemPath && why)
        .map(({ itemPath, why }) => [itemPath, why]),
    ),
    kept: new Map(
      (options.kept || [])
        .filter(({ gone }) => !gone)
        .map(({ itemPath, why }) => [itemPath, `left there: ${why}`]),
    ),
    gone: new Set(
      (options.kept || [])
        .filter(({ gone }) => gone)
        .map(({ itemPath }) => itemPath),
    ),
    forgotten: new Set(
      (options.kept || [])
        .filter(({ forgotten }) => forgotten)
        .map(({ itemPath }) => itemPath),
    ),
  };

  // --- Applied -------------------------------------------------------------
  // An empty list renders no section at all, which is right for a run where
  // every action failed as much as for one that planned nothing. Those are not
  // the same thing to say, and this cannot tell them apart: a report is a
  // function of the plan and what ran, and the difference between the two is in
  // the errors, which are neither. So the runner reads the `errors`
  // before it decides what a bare report means. Every command used to
  // answer both cases with the sentence for the second, and a run that refused
  // its only action therefore reported the two sides as agreeing.
  const named = { verbose: options.verbose, orphans: report.orphans };
  section(
    run.executed ? 'Applied' : 'Would apply',
    summariseActions(run.executed ? options.applied : report.actions || [], {
      ...run,
      ...named,
    }),
  );

  const isOneWay = Boolean(writes.canvas) !== Boolean(writes.local);
  // Under `status`, and under a pinned-direction run, the plan records what the
  // policy forbade rather than losing it — so it can still be named.
  section(
    writes.canvas
      ? LEFT_HERE_TITLE
      : writes.local
        ? LEFT_THERE_TITLE
        : A_SYNC_TITLE,
    [
      ...summariseActions(report.withheld || [], {
        ...run,
        ...named,
        executed: false,
        hidesRows: writes.canvas,
        held: isOneWay,
      }),
      ...(isOneWay ? otherCommandLines(report.withheld || [], writes) : []),
    ],
  );

  // --- Left out by the conversion -------------------------------------------
  const written = run.executed ? options.applied : report.actions || [];
  section(
    'Left out of the files here (markdown has no form for it)',
    [...written, ...(report.withheld || [])]
      .filter((action) => action.losses)
      .map(
        (action) =>
          `  - ${whereIs(action, run)}: ` + describeLosses(action.losses),
      ),
  );

  section(
    run.executed ? LOST_COMMENTS_TITLE : WOULD_LOSE_COMMENTS_TITLE,
    lostCommentsLines(
      run.executed ? written : [...written, ...(report.withheld || [])],
      options.lostComments,
      run,
    ),
  );

  // --- The publish state ----------------------------------------------------
  const taken = [...written, ...(report.withheld || [])].filter(
    (action) => action.type.startsWith('publish-local-') && action.first,
  );
  if (taken.length > 0) {
    section('Publish state taken from Canvas (none was recorded yet)', [
      ...taken
        .filter((action) => action.overruled !== undefined)
        .map(
          (action) =>
            `  - ${run.at(action.itemPath ?? action.folder)}: said ` +
            `\`published: ${action.overruled}\` here, and is ` +
            `${stateLabel(action.published)} on Canvas`,
        ),
      '  A module or an item with no publish state in the sync state gets the ' +
        'one Canvas has. Nothing was published or unpublished there.',
      ...(taken.some((action) => !action.published)
        ? ['  What is unpublished is left out of the website and the exports.']
        : []),
    ]);
  }

  const unsettled = report.unsettled || [];
  if (unsettled.length > 0) {
    const said = unsettled.filter((entry) => entry.local !== null);
    const silent = unsettled.filter((entry) => entry.local === null);
    const modules = silent.filter((entry) => entry.kind === 'module').length;
    const items = silent.length - modules;
    section('Publish state left as it is (none was recorded yet)', [
      ...said.map(
        (entry) =>
          `  - ${run.at(entry.itemPath ?? entry.moduleFolder)}: ` +
          `\`published: ${entry.local}\` here, ` +
          `${stateLabel(entry.canvas)} on Canvas`,
      ),
      ...(silent.length > 0
        ? [
            `  ${[
              ...(modules > 0 ? [plural(modules, 'module')] : []),
              ...(items > 0 ? [plural(items, 'item')] : []),
            ].join(' and ')} without a \`published\` key here`,
          ]
        : []),
      '  This command writes no file, so it left the publish state of ' +
        `${unsettled.length === 1 ? 'this one' : 'these'} alone on both ` +
        'sides. `npx coursewright sync` or `npx coursewright pull` writes ' +
        "Canvas's state into the files.",
    ]);
  }

  section(
    'Closed with another file item on the same file',
    sharedFileLines(
      (report.sharedFiles || []).filter(({ leftOut }) => !leftOut),
      run.at,
    ),
  );
  section(
    'Publish state left as it is, for a file item outside the run',
    leftOutFileLines(
      (report.sharedFiles || []).filter(({ leftOut }) => leftOut),
      run.at,
    ),
  );

  // A `status` writes to neither side, so what it holds back is what a sync
  // would do. A pull holds these back too, and sends nothing to Canvas.
  if (options.sendsToCanvas !== false) {
    const silent = (
      run.executed ? written : [...written, ...(report.withheld || [])]
    ).filter((action) => action.keyMissing);
    section(
      'Unpublished on Canvas (no `published` key here)',
      keyMissingLines(silent, run),
    );
  }

  section(
    WOULD_MAKE_PLACE_TITLE,
    madePlaceLines(options.wouldMakePlace || [], { ahead: true }),
  );
  section(
    WOULD_RENAME_THERE_TITLE,
    madePlaceLines(options.wouldMakePlace || [], {
      ahead: true,
      renamed: true,
    }),
  );
  section(MADE_PLACE_TITLE, madePlaceLines(options.madePlace || []));
  section(
    RENAMED_THERE_TITLE,
    madePlaceLines(options.madePlace || [], { renamed: true }),
  );
  section(
    run.executed ? NAMED_BACK_TITLE : WOULD_NAME_BACK_TITLE,
    namedBackLines(options.namedBack, { ahead: !run.executed }),
  );
  section(
    run.executed ? KEPT_NUMBER_TITLE : WOULD_KEEP_NUMBER_TITLE,
    namedBackLines(options.namedBack, { ahead: !run.executed, kept: true }),
  );
  if (options.sendsToCanvas !== false) {
    section(
      run.executed ? ASIDE_TITLE : WOULD_STAY_ASIDE_TITLE,
      asideLines(options.aside, run),
    );
  }

  const locked = (files = []) =>
    files.map((file) => ({
      ...file,
      hadLocked: options.hadLocked?.get(file.ref),
    }));
  section(
    WOULD_OPEN_TITLE,
    openedLines(options.wouldOpen || [], {
      ahead: true,
      verbose: options.verbose,
    }),
  );
  section(
    OPENED_TITLE,
    openedLines(options.opened || [], { verbose: options.verbose }),
  );
  // What students can open changed without a word about it in any file here.
  section(
    'Would unlock on Canvas (a page shows the file, and no file item would be on it)',
    wouldUnlockLines(locked(options.wouldUnlock)),
  );
  const lockedLate = (
    run.executed ? written : [...written, ...(report.withheld || [])]
  ).filter((action) => action.type === 'lock-canvas-file');
  if (run.executed || options.sendsToCanvas !== false) {
    section(
      run.executed
        ? LOCKED_LATE_TITLE
        : 'Would lock on Canvas after all (an earlier run could not)',
      lockedLateLines(lockedLate, run),
    );
  }
  section(
    WOULD_LEAVE_LOCKED_TITLE,
    wouldLeaveLockedLines(locked(options.wouldLeaveLocked)),
  );
  section(
    WOULD_LEAVE_LOCKED_ITEM_TITLE,
    wouldLeaveItemLockedLines(locked(options.wouldLeaveLocked)),
  );
  section(
    WOULD_CLOSE_TITLE,
    closedForItemLines(options.wouldClose || [], { ahead: true }),
  );
  section(
    WOULD_LEAVE_OPEN_TITLE,
    leftOpenLines(options.wouldLeaveOpen || [], { ahead: true }),
  );
  section(
    WOULD_BE_BESIDE_TITLE,
    besideRenamedLines(options.wouldBeBeside || [], { ahead: true }),
  );
  section(
    UNLOCKED_TITLE,
    unlockedLines(locked((options.unlocked || []).map((ref) => ({ ref })))),
  );
  section(LEFT_OPEN_TITLE, leftOpenLines(options.leftOpen || []));
  section(
    WOULD_LEAVE_RENAMED_TITLE,
    leftRenamedLines(options.wouldLeaveRenamed || [], { ahead: true }),
  );
  section(LEFT_RENAMED_TITLE, leftRenamedLines(options.leftRenamed || []));
  section(
    WOULD_BE_IN_OTHER_TITLE,
    otherFolderLines(options.wouldBeInOther || [], { ahead: true }),
  );
  section(OTHER_FOLDER_TITLE, otherFolderLines(options.otherFolder || []));
  section(
    run.executed ? WRITTEN_OVER_TITLE : WOULD_WRITE_OVER_TITLE,
    writtenOverLines(options.writtenOver || [], {
      ahead: !run.executed,
      whereIsItem: run.executed ? run.lookup : (itemPath) => itemPath,
      isUnsaved: options.isUnsaved,
    }),
  );
  section(
    WOULD_KEEP_BESIDE_TITLE,
    keptBesideLines(options.wouldKeepBeside || [], {
      ahead: true,
      whereIsItem: (itemPath) => itemPath,
    }),
  );
  section(
    KEPT_BESIDE_TITLE,
    keptBesideLines(options.keptBeside || [], { whereIsItem: run.lookup }),
  );
  section(
    IS_NAMESAKE_TITLE,
    namesakeLines(options.wouldGoOver || [], {
      ahead: true,
      verbose: options.verbose,
    }),
  );
  section(
    NAMESAKE_TITLE,
    namesakeLines(options.wentOver || [], { verbose: options.verbose }),
  );
  section(
    BESIDE_RENAMED_TITLE,
    besideRenamedLines(options.besideRenamed || []),
  );
  section(CLOSED_TITLE, closedForItemLines(options.leftLocked || []));
  section(LEFT_LOCKED_TITLE, leftLockedLines(locked(options.leftLocked)));
  section(
    LEFT_LOCKED_ITEM_TITLE,
    leftLockedItemLines(locked(options.leftLocked)),
  );

  const { isStatus } = run;

  // --- Adopted -------------------------------------------------------------
  // An adoption is an ordinary update in the summary above, so without this
  // section the author reads "1 item updated" and never learns that the item
  // in question was an object already sitting in Canvas, now claimed by a
  // local file. That is the whole fact worth telling them.
  const isClaimed = (entry) => isStatus || adoptionLanded(entry, run);
  section(run.executed ? ADOPTED_TITLE : WOULD_ADOPT_TITLE, [
    ...(report.adopted || []).map((entry) => {
      const claimed = isClaimed(entry);
      const why = claimed
        ? ''
        : entry.applied === true
          ? ' (the write failed, so nothing was claimed; see the errors below)'
          : ' (nothing was written, so the two are still unlinked)';
      return (
        `  - ${run.at(entry.itemPath)}: ${entry.canvasType} "${entry.title}"` +
        (entry.takesUp
          ? `, taken for the one an earlier run made without getting an answer` +
            objectUrl(options, entry)
          : canvasItemUrl(options, entry)) +
        why
      );
    }),
    ...takenUpLines(
      (report.adopted || []).filter(
        (entry) => entry.takesUp && isClaimed(entry),
      ),
      { ahead: !run.executed },
    ),
  ]);

  // --- Made after a create without an answer -------------------------------
  section(
    run.executed ? MADE_ANYWAY_TITLE : WOULD_MAKE_ANYWAY_TITLE,
    madeAnywayLines(report.madeAnyway || [], { options, run }),
  );

  // --- Orphaned on Canvas --------------------------------------------------
  const canvasOrphans = (report.orphans.canvas || []).filter(
    (orphan) => !orphanDeleted(orphan, 'canvas', run),
  );
  if (canvasOrphans.length > 0) {
    const moves = (
      isStatus ? [...written, ...(report.withheld || [])] : written
    ).filter(({ type }) => type === 'move-canvas-item');
    // A run writes the state it plans; a preview leaves the next run to say it.
    const isForgotten = (orphan) =>
      run.executed && (orphan.forgotten || run.forgotten.has(orphan.itemPath));
    const lineOf = (orphan) => {
      // A `file` orphan is a binary in the course Files area that no page
      // embeds any more, not a module item, so it says which of the two it is.
      const what =
        orphan.kind === 'module'
          ? `module "${orphan.title}" (${moduleHolds(orphan, moves, run.executed)})`
          : orphan.kind === 'file'
            ? orphan.leftByItem
              ? `"${orphan.title}", which a file item was on and nothing uses ` +
                'any more; an earlier run was to delete it and could not'
              : `embedded file "${orphan.title}", which ` +
                `${unusedBut(orphan)}${lockedNote(orphan)}`
            : `${orphan.canvasType} "${orphan.title || orphan.itemPath}"` +
              lockedNote(orphan);
      const why = orphanNotes(orphan, 'canvas', run);
      const site = orphan.sitePage
        ? `. An .mdx file is a page of the website and no longer goes to ` +
          `Canvas; \`${pruneOf('canvas', options.writes)}\` removes ` +
          `${OLD_UPLOAD}, and ` +
          'the page here stays'
        : '';
      return `  - ${run.at(orphan.itemPath || orphan.moduleFolder)}: ${what}${canvasItemUrl(options, orphan)}${why}${site}`;
    };
    const list = (title, orphans) => {
      if (orphans.length === 0) return;
      const body = orphans.map(lineOf);
      body.push(
        orphanFooter(
          options.pruneCanvas,
          options.pruneCanvasUnconfirmed,
          pruneOf('canvas', options.writes),
          orphans,
        ),
      );
      // Only a prune and a `status` ask Canvas for the lock of each.
      if (
        options.asksOfLocks === false &&
        orphans.some(
          ({ kind, leftByItem, goneThere }) =>
            kind === 'file' && !leftByItem && !goneThere,
        )
      ) {
        body.push(
          '  This run did not ask Canvas whether somebody locked one of these ' +
            'files there. `npx coursewright status` says which, before you ' +
            'delete any.',
        );
      }
      // A pull deletes nothing on Canvas, and has no flag that does.
      const pulls = options.writes?.local && !options.writes.canvas;
      if (!options.pruneCanvas && !pulls) body.push(`  ${BACKUP_HINT}`);
      section(title, body);
    };
    list(
      ORPHANS_THERE_TITLE,
      canvasOrphans.filter(
        (orphan) => !orphan.sitePage && !isForgotten(orphan),
      ),
    );
    const forgotten = canvasOrphans.filter(isForgotten).map(lineOf);
    if (forgotten.length > 0) {
      section(ORPHAN_FORGOTTEN_TITLE, [
        ...forgotten,
        '  No later run lists it: delete it in the Files area of the course ' +
          'if nobody wants it.',
      ]);
    }
    list(
      'Orphaned on Canvas (still here, as a page of the website only)',
      canvasOrphans.filter((orphan) => orphan.sitePage),
    );
  }

  // --- Orphaned locally ----------------------------------------------------
  const localOrphans = (report.orphans.local || []).filter(
    (orphan) => !orphanDeleted(orphan, 'local', run),
  );
  const localOrphanLine = (orphan) => {
    const what =
      orphan.kind === 'module'
        ? `folder "${orphan.moduleFolder}" (${plural(orphan.itemCount || 0, 'item')})`
        : `${orphan.canvasType} "${orphan.title || orphan.itemPath}"`;
    const why = orphanNotes(orphan, 'local', run);
    return `  - ${run.at(orphan.itemPath || orphan.moduleFolder)}: ${what}${why}`;
  };
  const isGone = (orphan) =>
    orphan.kind === 'item' &&
    orphan.pruned === true &&
    run.gone.has(orphan.itemPath);
  const orphansHere = localOrphans.filter((orphan) => !isGone(orphan));
  if (orphansHere.length > 0) {
    const body = orphansHere.map(localOrphanLine);
    body.push(
      orphanFooter(
        options.pruneLocal,
        options.pruneLocalUnconfirmed,
        pruneOf('local', options.writes),
        orphansHere,
      ),
    );
    // Deleting is one of two routes, and the only one a flag covers. The other
    // is the sync state: an entry taken out of it leaves a file nothing links
    // to Canvas any more, which is a new file, so the next push creates the
    // object again. Named here because nothing else in the report says it, and
    // an author who wants the item back rather than gone would otherwise read
    // the deleting flag as the whole answer.
    //
    // No word here of Canvas having no undo: `--prune-local` deletes files in
    // `course/`, and Canvas has lost the object already.
    //
    // It carries a precondition: this section is built from what Canvas listed in
    // the modules, so an object dragged out of every module reads here exactly
    // like a deleted one, and pushing a row-less file at that state creates a
    // second copy of an object that was never gone.
    body.push(
      '  Or put one back on Canvas: check it is really gone rather than ' +
        'sitting outside every module, then take its entry out of the sync ' +
        'state and push, and it is created fresh; see ' +
        `${docPath('frontmatter.md#adopting-an-item-you-made-by-hand-in-canvas')}.`,
    );
    section('Orphaned locally (in no module on Canvas now, still here)', body);
  }
  // Under a heading of its own: there is no file left to delete, and no entry
  // in the sync state to take out, so none of the advice above fits.
  const goneBefore = localOrphans.filter(isGone);
  if (goneBefore.length > 0) {
    const one = goneBefore.length === 1;
    section('Gone on both sides (the file here was gone before the prune)', [
      ...goneBefore.map(localOrphanLine),
      `  The run had nothing to delete for ${one ? 'it' : 'them'} and took ` +
        `${one ? 'its entry' : 'their entries'} out of the sync state. To ` +
        `have ${one ? 'it' : 'one'} back, put the file back from git or a ` +
        'backup: the next push makes a new item of it on Canvas.',
    ]);
  }

  // --- Conflicts resolved --------------------------------------------------
  const conflicts = report.conflicts || [];
  const resolved = conflicts.filter((conflict) =>
    conflictLanded(conflict, run),
  );
  const unwritten = conflicts.filter(
    (conflict) => !conflictLanded(conflict, run),
  );

  section(
    run.executed ? RESOLVED_TITLE : WOULD_RESOLVE_TITLE,
    resolved.map((conflict) => {
      const where = conflict.itemPath || conflict.moduleFolder;
      const won = conflict.winner === 'local' ? 'local' : 'Canvas';
      const when =
        conflict.kind === 'item'
          ? ` (local ${stamp(conflict.localMtimeMs)}, Canvas ${stamp(conflict.canvasUpdatedAt)})`
          : '';
      const old = (options.oldFiles || []).find(
        ({ itemPath }) => itemPath === conflict.itemPath,
      );
      return (
        `  - ${run.at(where)}: ${won} ${run.executed ? 'won' : 'would win'}, ` +
        `${conflict.reason}.${when} ` +
        settledBy(conflict, {
          old,
          ahead: !run.executed,
          over: (options.writtenOver || []).find(
            ({ itemPath, maybe }) =>
              itemPath === conflict.itemPath && maybe === undefined,
          ),
          isUnsaved: options.isUnsaved,
        })
      );
    }),
  );

  // --- Conflicts skipped ---------------------------------------------------
  // A conflict whose write never landed belongs here rather than above: it was
  // decided, but both sides are still as they were, and calling that resolved
  // is the report telling the author their course is in a state it is not.
  section('Skipped', [
    ...(report.skipped || []).map(
      (skip) =>
        `  - ${run.at(skip.itemPath || skip.moduleFolder)} (${skip.reason}): ${skip.remedy}`,
    ),
    ...unwritten.map((conflict) => {
      const where = conflict.itemPath || conflict.moduleFolder;
      const won = conflict.winner === 'local' ? 'local' : 'Canvas';
      // Three reasons a decided write is not on disk, and only one of them is
      // answered by running `sync`. The pinned direction is: sync writes to
      // both sides, so it settles what a one-directional command left. A guard
      // is not: sync meets the same guard and refuses again, and the author was
      // being sent to do the one thing that cannot help — while the guard's own
      // skip entry, printed a few lines above in this very section, carried the
      // remedy that works. `refusal` is which guard it was, and it is the same
      // word that line is tagged with.
      const remedy =
        conflict.applied === true
          ? 'the write failed; the errors below say what came of it. Then ' +
            'run again.'
          : conflict.refusal
            ? `the write was refused (${conflict.refusal}), so nothing ` +
              `changed. The ${conflict.refusal} line above says what to fix; ` +
              'running again settles this only once it is fixed.'
            : 'this command does not write to the side that lost, so nothing ' +
              'changed. Run `npx coursewright sync` to settle it.';
      return `  - ${run.at(where)} (conflict-unwritten): ${won} would have won, but ${remedy}`;
    }),
  ]);

  // --- Ordering ------------------------------------------------------------
  section(
    'Ordering',
    (report.ordering || []).flatMap((entry) => {
      if (entry.skipped) {
        const orders =
          entry.local && entry.canvas
            ? [
                `      here:   ${entry.local.join(' → ')}`,
                `      Canvas: ${entry.canvas.join(' → ')}`,
              ]
            : [];
        // `remedy` is the planner's, and only push carries one: see
        // `decideOrdering` in `lib/sync/plan.js`.
        const remedy = entry.remedy ? ` ${entry.remedy}` : '';
        return [
          `  - ${entry.folder}: left as it is: ${entry.reason}.${remedy}`,
          ...orders,
        ];
      }
      const from =
        entry.winner === 'local' ? 'the local order' : 'the Canvas order';
      if (reorderLanded(entry, run)) {
        const took = run.executed ? 'took' : 'would take';
        return `  - ${entry.folder}: ${took} ${from}: ${entry.reason}.`;
      }
      // Decided but never carried out, which is not the same as undecided: the
      // two sides are still in different orders, and this line is the only
      // place that says so. The losing side is named rather than called "that
      // side", because the sentence has just named the winning one.
      const loser = entry.winner === 'local' ? 'Canvas' : 'the local files';
      const why =
        entry.applied === true
          ? 'the write failed, so both sides are as they were; see the ' +
            'errors below'
          : `this command does not write to ${loser}, so nothing moved`;
      // A failed write has its own remedy in the errors; the planner's is for
      // the write this command never makes.
      const remedy =
        entry.remedy && entry.applied !== true ? ` ${entry.remedy}` : '';
      return `  - ${entry.folder}: would have taken ${from} (${entry.reason}), but ${why}.${remedy}`;
    }),
  );

  // --- Unrecognised --------------------------------------------------------
  section(
    'Unrecognised Canvas items',
    (report.unrecognised || []).map(
      (item) =>
        `  - ${item.moduleFolder || '(unmatched module)'}: "${item.title}" is a ` +
        `${item.rawType}, which this version does not understand. It was left ` +
        'alone, and the order of its module was not touched either.',
    ),
  );

  // --- Nothing behind the item ---------------------------------------------
  section(
    'On Canvas with nothing behind it',
    (report.nothingBehind || []).map(
      (item) =>
        `  - ${item.moduleFolder}: ${item.canvasType} "${item.title}" left ` +
        'alone: Canvas lists it but returned nothing behind it. Remove it ' +
        'from the module in Canvas if it can go.',
    ),
  );

  // --- Needs a decision ----------------------------------------------------
  section(
    'Needs a decision',
    (report.decisions || []).map((decision) => `  ! ${decision.summary}`),
  );

  // --- Renames awaiting an answer -----------------------------------------
  section(
    RENAMES_TITLE,
    (report.pending.renames || []).map(
      (rename) =>
        `  ! ${rename.from} may have been renamed to ${rename.to}. Neither ` +
        'was touched. Run sync interactively to confirm, or put the row back ' +
        'under the right path in the sync state by hand.',
    ),
  );

  // --- A page in no module, for a file that may be its own -----------------
  section(
    OUTSIDE_TITLE,
    (report.pending.outside || []).map((entry) => {
      const files = `  ! ${entry.from} is gone here and ${entry.to} is new, and `;
      const old = baseName(entry.from);
      if (entry.found !== 'there') {
        return (
          `${files}Canvas did not say whether the ${entry.canvasType} of ` +
          `${old} is still there, in no module. Neither file's row was ` +
          'touched and nothing was made. Run it again.'
        );
      }
      const where = entry.waits
        ? 'is on Canvas and waits for its place in a module'
        : 'is still on Canvas, in no module';
      return (
        `${files}the ${outsideName(entry)} of ${old} ${where}. The new file ` +
        `takes that ${entry.canvasType} or gets ` +
        `${entry.canvasType === 'file' ? 'a file item' : 'one'} ` +
        "of its own: until that is said, neither file's row was touched and " +
        `nothing was made. ${options.outsideNext || ''}`.trimEnd()
      );
    }),
  );

  // --- The refusal ---------------------------------------------------------
  if (report.collision) {
    lines.push('');
    lines.push('Refused');
    lines.push(`  ${report.collision.message}`);
  }

  // Each entry is one line, so a line break in the name of a file is shown as
  // its escape and does not start a line of its own.
  return lines.map(visible);
}

// ---------------------------------------------------------------------------
// The errors
// ---------------------------------------------------------------------------

/**
 * What failed, under a heading that counts it, after the report has said what
 * the run did.
 *
 * Separate from `buildReport` rather than a section of it, because the report is
 * built from the plan and what ran, and an error is neither: it is what
 * `applyPlan` handed back. Keeping it out is also what lets the runner read
 * the `errors` first and decide what a bare report means — "nothing was
 * applied, see the errors below" rather than "everything is already in sync".
 *
 * @param {object[]} errors    - `applyPlan`'s `outcome.errors`, each `{action,
 *   error, next, maybe}`, where `next` is what to do about an error Canvas or
 *   the network caused, and `maybe` what Canvas may have made all the same. An
 *   empty list prints nothing at all.
 * @param {object} options
 * @param {string} options.tag - The calling command's log tag.
 * @param {object[][]} [options.renames] - As `buildReport` takes them.
 * @param {string} [options.metBy] - For a preview, the command whose run would
 *   meet them.
 */
function printErrors(errors, { tag, renames, metBy }) {
  if (errors.length === 0) return;
  const { at } = pathsAfter(renames);
  const count = plural(errors.length, 'error');
  log.error(
    `\n[${tag}] ${count}${metBy ? ` that a ${metBy} would meet` : ''}:`,
  );
  for (const failure of errors) {
    const { itemPath, folder } = failure.action;
    const name = itemPath ? at(itemPath) : folder;
    log.error(
      // A failure of the whole run, the upload of the icons, is about no path
      // and no folder, and says itself what it is about.
      `  - ${name ? `${visible(name)}: ` : ''}${failure.error}` +
        `${failure.maybe ? `${/[.!?]$/.test(failure.error) ? '' : '.'} ${failure.maybe}` : ''}`,
    );
  }
  // What to do about it once, and not under each of forty items that met the
  // same refused token.
  const nexts = new Set(errors.map((failure) => failure.next).filter(Boolean));
  for (const next of nexts) log.error(`[${tag}] ${next}`);
  if (nexts.size > 0) {
    log.error(
      `[${tag}] What this run did is recorded, and the next run does the rest.`,
    );
  }
}

// ---------------------------------------------------------------------------
// The `-m` refusal
// ---------------------------------------------------------------------------

/**
 * Refuse a `-m` that names a module nothing has heard of, rather than scoping
 * the run to nothing and reporting a course in perfect agreement.
 *
 * The set it checks against is the union of three sources rather than the local
 * folders alone, because a module may exist only in Canvas and be about to be
 * written here for the first time: that is what a `pull` does by definition,
 * what a `sync` does whenever Canvas is ahead, and what `status` previews.
 * Refusing those would refuse the very run that creates the folder. A typo, on
 * the other hand, matches none of the three.
 *
 * `push` deliberately does not use this. It writes to Canvas out of local
 * folders, so a name no folder answers to is a name it cannot push whatever
 * Canvas holds, and it says exactly that in its own refusal.
 *
 * @param {string[]|null} modules - The names `-m` was given, or null when the
 *   flag was absent, which is nothing to check.
 * @param {object} sources
 * @param {object} sources.local  - What `gatherLocal` returned.
 * @param {object} sources.canvas - What `gatherCanvas` returned.
 * @param {object} sources.state  - The sync state, which knows the folders
 *   neither side is showing this run.
 * @param {string} sources.tag    - The calling command's log tag.
 * @returns {boolean} Whether the run may go on. A false has already said why.
 */
function checkModuleFilter(modules, { local, canvas, state, tag }) {
  if (!modules) return true;

  const known = new Set([
    ...local.modules.map((mod) => mod.folder),
    ...Object.keys(state.modules || {}),
    ...canvas.modules.map((mod) => mod.suggestedFolder).filter(Boolean),
  ]);
  const missing = modules.filter((name) => !known.has(name));
  if (missing.length === 0) return true;

  log.error(
    `[${tag}] Error: no module named ${visible(missing.join(', '))}. Nothing under ` +
      'course/ and nothing in the Canvas course answers to it.',
  );
  return false;
}

/**
 * The sections of the report a run under `--quiet` prints: the two that fail
 * it, the five that say what students can open on Canvas since, or cannot, the
 * four that no later run has, and the two with a question that a run could not
 * ask, which every later run without a terminal holds as well.
 */
const QUIET_SECTIONS = new Set([
  'Skipped',
  'Refused',
  UNLOCKED_TITLE,
  LOCKED_LATE_TITLE,
  LEFT_OPEN_TITLE,
  CLOSED_TITLE,
  LEFT_LOCKED_TITLE,
  LEFT_LOCKED_ITEM_TITLE,
  ORPHAN_FORGOTTEN_TITLE,
  LEFT_RENAMED_TITLE,
  BESIDE_RENAMED_TITLE,
  NAMESAKE_TITLE,
  LOST_COMMENTS_TITLE,
  OUTSIDE_TITLE,
  RENAMES_TITLE,
]);

/**
 * What of a report a run under `--quiet` still prints, out of the lines
 * `buildReport` returned. The report is not printed there, so a run that
 * skipped an item would exit non-zero without a word, and one that opened a
 * file to students would not say so at all.
 *
 * @param {string[]} lines
 * @returns {string[]} Each such section, title first, without the blank lines.
 */
function quietSections(lines) {
  const kept = [];
  let printing = false;
  for (const line of lines) {
    if (line === '') continue;
    // A title starts at the margin; what is under it is indented.
    if (!line.startsWith(' ')) printing = QUIET_SECTIONS.has(line);
    if (printing) kept.push(line);
  }
  return kept;
}

module.exports = {
  baseName,
  buildReport,
  madeName,
  outsideName,
  checkModuleFilter,
  OLD_UPLOAD,
  hereNote,
  unusedBut,

  lockedNote,
  pathsAfter,
  plural,
  printErrors,
  quietSections,
  // `cli/canvas/run.js` prints the same timestamps in the questions it asks about a
  // conflict as the report prints in its answer, so both read them off this.
  stamp,
  unpublishedLines,
};
