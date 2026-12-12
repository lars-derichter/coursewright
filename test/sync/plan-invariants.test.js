const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Offline before anything can fetch: the fake replaces this per world.
global.fetch = async (url) => {
  throw new Error(`network blocked in the invariant test: ${url}`);
};
process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';

const { finalPathsOf } = require('../../lib/sync/paths');
const { INVARIANTS, runSeed } = require('../helpers/sync-fuzz');

/**
 * Invariants of the planner, on random courses.
 *
 * `test/helpers/sync-fuzz.js` builds one course per seed (flat modules and
 * modules with subfolders, from either side, with the sync state kept, missing
 * two rows or emptied, and up to three edits on Canvas or locally), plans it
 * under every command crossed with the prune flags and `-m`, and applies one
 * plan to the stateful Canvas fake before planning again. The invariants are
 * `INVARIANTS` there. A seed is the whole scenario, so a failure names the seed
 * that reproduces it.
 *
 * Today's planner breaks some of them, and each way it does is a known defect
 * with a finding id from the engine's review, or `NEW` where the review has
 * none. `KNOWN` holds one predicate per finding that recognises the situation
 * of that finding and nothing wider; a violation one of them recognises is
 * counted and set aside, any other fails the test. Each predicate names the
 * directed `todo` test in `known-violations.test.js` that shows its finding in
 * the smallest course. The fix of a finding turns that test green and removes
 * its predicate, and the second test below fails until it does, because a
 * predicate nothing matches any more is a tolerance nobody needs.
 */

/** Every seed from 1 to here, the bulk of the run. */
const RANGE = 60;

/**
 * Seeds outside the range that reproduce a finding the range does not reach,
 * so every predicate below is exercised on every run. Each is named once.
 */
const WITNESSES = [
  81, // NEW: a reorder renames a subfolder a delete still names by its old path
  147, // NEW: a file Canvas never had, in a module deleted on Canvas
  238, // S-41: a header indented in Canvas
  253, // S-39: a header deleted in Canvas, the prune and the run after it
  274, // S-44: a create in a module adopted in the same run
  279, // S-44: an item inserted into a folder with an unprefixed name
  282, // S-06: a module emptied into another and deleted in Canvas
  784, // S-44: a subfolder renamed by hand while a file moves out of it
  1336, // NEW: a module folder deleted locally, re-created from Canvas
  2774, // NEW: a create and a delete of one path in one plan
  4105, // S-44: a subfolder deleted here while Canvas adds under its header
];

const SEEDS = [...Array.from({ length: RANGE }, (_, i) => i + 1), ...WITNESSES];

// ---------------------------------------------------------------------------
// Views over a violation's inputs, for the predicates
// ---------------------------------------------------------------------------

const folderOf = (itemPath) => String(itemPath).split('/')[0];
const under = (itemPath, dir) =>
  itemPath === dir || itemPath.startsWith(`${dir}/`);

/** Every base row, by item path. */
function rowsOf(base) {
  const rows = new Map();
  for (const mod of Object.values(base.modules || {})) {
    for (const [itemPath, row] of Object.entries(mod.items || {})) {
      rows.set(itemPath, row);
    }
  }
  return rows;
}

/** Every Canvas module item, by module item id. */
function canvasItems(canvas) {
  const items = new Map();
  for (const mod of canvas.modules) {
    for (const item of mod.items || []) {
      items.set(String(item.moduleItemId), item);
    }
  }
  return items;
}

/** Whether the Canvas module a folder's base row names is gone from Canvas. */
function canvasModuleGone(inputs, folder) {
  const mod = (inputs.base.modules || {})[folder];
  if (!mod || mod.canvas_module_id == null) return false;
  return !inputs.canvas.modules.some(
    (m) => String(m.canvasModuleId) === String(mod.canvas_module_id),
  );
}

const createsModule = (report, folder) =>
  report.actions.some(
    (a) => a.type === 'create-canvas-module' && a.folder === folder,
  );

/**
 * The text header each Canvas item sits under, by the rule the gather reads a
 * module with (`planSuggestedPaths` in `lib/sync/gather.js`): a header opens a
 * block, an indented item inside it belongs to it, an item at indent 0 ends it.
 */
function canvasParents(canvas) {
  const parents = new Map();
  for (const mod of canvas.modules) {
    let header = null;
    const items = [...(mod.items || [])].sort(
      (a, b) => a.position - b.position,
    );
    for (const item of items) {
      const id = String(item.moduleItemId);
      if (item.canvasType === 'sub_header') {
        header = item;
        parents.set(id, null);
      } else if ((item.indent || 0) > 0 && header) {
        parents.set(id, String(header.moduleItemId));
      } else {
        header = null;
        parents.set(id, null);
      }
    }
  }
  return parents;
}

/**
 * The module folders in which a linked item sits under one header on Canvas
 * and in another folder locally (or under none on one side only).
 */
function containmentDiffers(inputs) {
  const rows = rowsOf(inputs.base);
  const parents = canvasParents(inputs.canvas);
  const localPaths = new Set(
    inputs.local.modules.flatMap((m) => m.items.map((i) => i.itemPath)),
  );
  const folders = new Set();
  for (const [itemPath, row] of rows) {
    if (row.canvas_type === 'sub_header' || row.module_item_id == null) {
      continue;
    }
    const id = String(row.module_item_id);
    if (!localPaths.has(itemPath) || !parents.has(id)) continue;
    const parts = itemPath.split('/');
    let localParent = null;
    if (parts.length === 3) {
      const headerPath = parts.slice(0, 2).join('/');
      const headerRow = rows.get(headerPath);
      localParent =
        headerRow && headerRow.module_item_id != null
          ? String(headerRow.module_item_id)
          : `unlinked ${headerPath}`;
    }
    if (localParent !== parents.get(id)) folders.add(folderOf(itemPath));
  }
  return folders;
}

/** The base row an action's path had before the plan re-keyed it. */
function rowBefore(v, itemPath) {
  const rekey = v.report.actions.find(
    (a) => a.type === 'rekey-base' && a.to === itemPath,
  );
  return rowsOf(v.inputs.base).get(rekey ? rekey.from : itemPath);
}

const headersDeletedLocally = (report) =>
  report.actions
    .filter(
      (a) => a.type === 'delete-local-item' && a.canvasType === 'sub_header',
    )
    .map((a) => a.itemPath);

/** The action a violation is about: the one it names, or the next run's. */
const actionOf = (v) =>
  v.invariant === 'converges' ? v.extra.nextAction : v.extra.action;

const folderOfAction = (action) =>
  action.toFolder ?? action.folder ?? folderOf(action.itemPath);

// ---------------------------------------------------------------------------
// The known violations, one predicate per finding
// ---------------------------------------------------------------------------

/**
 * A violation carries its `invariant`, the `policy` and `inputs` the plan was
 * made from, the `report` itself (for `converges`, the report that was
 * applied), and in `extra` the action involved; a `converges` violation names
 * the next run's action (`nextAction`), its report (`next`) and the inputs it
 * was planned from (`nextInputs`).
 */
const KNOWN = [
  {
    // S-01: rename detection is filtered by the `-m` scope, so a file moved
    // between modules reads as deleted in the source and new in the target
    // when only one of them is in scope. Recognised: a create or delete only
    // the scoped run plans, at one end of a re-key the whole-course run
    // makes, whose other end is outside the scope.
    // Todo test: 'S-01: a rename is applied when either end is in the scope of -m' in known-violations.test.js.
    finding: 'S-01',
    invariants: ['scope'],
    matches(v) {
      const scope = new Set(v.policy.modules);
      const action = v.extra.action;
      const isEnd = (p) =>
        action.itemPath != null
          ? p === action.itemPath
          : folderOf(p) === action.folder;
      return v.extra.whole.actions.some(
        (a) =>
          a.type === 'rekey-base' &&
          ((isEnd(a.from) && !scope.has(folderOf(a.to))) ||
            (isEnd(a.to) && !scope.has(folderOf(a.from)))),
      );
    },
  },
  {
    // S-03: the duplication guard only trips for a module with no rows at all,
    // so under `sync` a local file and a Canvas item of one type and title
    // with no row between them are both created on the other side.
    // Recognised: a run that adopts nothing, in a module that holds rows.
    // Todo test: 'S-03: sync creates neither side of a pair unlinked on both sides' in known-violations.test.js.
    finding: 'S-03',
    invariants: ['pair'],
    matches(v) {
      const folder = v.extra.action.folder;
      const holdsRows =
        [...rowsOf(v.inputs.base).keys()].some((p) => folderOf(p) === folder) ||
        v.report.actions.some(
          (a) => a.type === 'rekey-base' && folderOf(a.to) === folder,
        );
      return !v.policy.adopt && holdsRows;
    },
  },
  {
    // S-06: a module deleted on Canvas whose items live on in another module.
    // The plan holds a move with no target module, and a local prune deletes
    // the folder anyway; the next run rebuilds the items from Canvas.
    // Recognised: an action that keeps an item in a folder whose Canvas
    // module is gone while the item is alive in another, next to that
    // folder's local delete or failing for want of the module; and the next
    // run's local create of such an item.
    // Todo test: 'S-06: a local prune keeps a module folder whose items live on in another Canvas module' in known-violations.test.js.
    finding: 'S-06',
    invariants: ['deletedModule', 'executor', 'converges'],
    matches(v) {
      const intoGoneModule = (inputs, report, action) => {
        if (
          action.type !== 'move-canvas-item' &&
          action.type !== 'update-canvas-item'
        ) {
          return false;
        }
        const folder = folderOfAction(action);
        return (
          canvasModuleGone(inputs, folder) &&
          !createsModule(report, folder) &&
          canvasItems(inputs.canvas).has(String(action.moduleItemId))
        );
      };
      const action = actionOf(v);
      if (v.invariant === 'executor') {
        return intoGoneModule(v.inputs, v.report, action);
      }
      if (v.invariant === 'converges') {
        if (intoGoneModule(v.extra.nextInputs, v.extra.next, action)) {
          return true;
        }
        // The rebuild: the next run creates locally an item whose row the
        // pruned folder held, and reorders the module it lands in.
        const pruned = v.report.actions
          .filter((a) => a.type === 'delete-local-module')
          .map((a) => a.folder);
        const rebuilds = (next) =>
          next.type === 'create-local-item' &&
          [...rowsOf(v.inputs.base)].some(([itemPath, row]) => {
            const rekey = v.report.actions.find(
              (a) => a.type === 'rekey-base' && a.from === itemPath,
            );
            const landed = rekey ? rekey.to : itemPath;
            return (
              String(row.module_item_id) === String(next.moduleItemId) &&
              pruned.some((folder) => under(landed, folder))
            );
          });
        if (action.type === 'reorder-local-module') {
          return v.extra.next.actions.some(
            (a) => rebuilds(a) && a.folder === action.folder,
          );
        }
        // Or the run that met the module gone on both sides dropped the row
        // of an item alive in another module, which the next run pulls in as
        // new.
        const rows = rowsOf(v.inputs.base);
        const live = canvasItems(v.inputs.canvas);
        const rowPath = [...rows].find(
          ([, row]) =>
            String(row.module_item_id) === String(action.moduleItemId),
        )?.[0];
        const dropped =
          rowPath != null &&
          live.has(String(action.moduleItemId)) &&
          v.report.actions.some(
            (a) =>
              (a.type === 'drop-base-row' && a.itemPath === rowPath) ||
              (a.type === 'drop-base-module' && a.folder === folderOf(rowPath)),
          );
        return (
          rebuilds(action) || (action.type === 'create-local-item' && dropped)
        );
      }
      const folder = folderOfAction(action);
      const pruned = v.report.actions.some(
        (a) => a.type === 'delete-local-module' && a.folder === folder,
      );
      if (!pruned) return false;
      const live = canvasItems(v.inputs.canvas);
      if (action.type === 'move-canvas-item') {
        return live.has(String(action.moduleItemId));
      }
      const row =
        action.type === 'rekey-base'
          ? rowsOf(v.inputs.base).get(action.from)
          : rowBefore(v, action.itemPath);
      return Boolean(row && live.has(String(row.module_item_id)));
    },
  },
  {
    // S-39: `--prune-local` deletes a subfolder recursively when only its text
    // header was deleted in Canvas, files and all, and the next prune deletes
    // those files' items on Canvas. Recognised: the header's own local delete,
    // what else the same plan does to paths under it, the files it takes, and
    // the next run's actions on paths under it.
    // Todo test: 'S-39: --prune-local keeps a subfolder whose text header alone was deleted in Canvas' in known-violations.test.js.
    finding: 'S-39',
    invariants: ['subfolderDelete', 'samePath', 'vanished', 'converges'],
    matches(v) {
      const headers = headersDeletedLocally(v.report);
      if (headers.length === 0) return false;
      switch (v.invariant) {
        case 'subfolderDelete':
          return v.extra.action.canvasType === 'sub_header';
        case 'samePath':
          return headers.includes(v.extra.deleted);
        case 'vanished':
          return (
            v.extra.path != null &&
            headers.some((header) => under(v.extra.path, header))
          );
        default: {
          const action = v.extra.nextAction;
          return (
            action.itemPath != null &&
            headers.some(
              (header) =>
                action.itemPath !== header && under(action.itemPath, header),
            )
          );
        }
      }
    },
  },
  {
    // S-40: a Canvas order that puts an item under another text header than
    // its folder cannot be reached by renumbering, and the engine has no local
    // move, so every run plans the same reorder again. Recognised: the next
    // run reorders (or re-records the order of) a module in which a linked
    // item sits under different headers on the two sides.
    // Todo test: 'S-40: after an item moved to another text header in Canvas, a second sync plans nothing' in known-violations.test.js.
    finding: 'S-40',
    invariants: ['converges'],
    matches(v) {
      const action = v.extra.nextAction;
      return (
        (action.type === 'reorder-local-module' ||
          action.type === 'record-base-order') &&
        containmentDiffers(v.extra.nextInputs).has(action.folder)
      );
    },
  },
  {
    // S-41: the local indent is read off the path, a pull records the Canvas
    // indent in the row, and the next run reads the difference as a local
    // change and sets the indent back on Canvas. Recognised: the next run's
    // update of a Canvas item that differs from Canvas in its indent alone;
    // and the same baseline the other way round, an item moved back into its
    // folder's module at its path's indent in the run that recorded the
    // Canvas indent, which the next run takes as a Canvas change.
    // Todo test: 'S-41: an indent changed in Canvas is not set back by the next sync' in known-violations.test.js.
    finding: 'S-41',
    invariants: ['converges'],
    matches(v) {
      const action = v.extra.nextAction;
      if (action.type === 'update-local-item') {
        const of = (type) =>
          v.report.actions.find(
            (a) =>
              a.type === type &&
              String(a.moduleItemId) === String(action.moduleItemId),
          );
        const taken = of('update-local-item');
        const moved = of('move-canvas-item');
        return Boolean(
          taken && moved && (taken.indent || 0) !== (moved.indent || 0),
        );
      }
      if (action.type !== 'update-canvas-item') return false;
      const item = canvasItems(v.extra.nextInputs.canvas).get(
        String(action.moduleItemId),
      );
      const row = rowsOf(v.extra.nextInputs.base).get(action.itemPath);
      return Boolean(
        item &&
        row &&
        (row.indent || 0) === (item.indent || 0) &&
        (item.indent || 0) !== (action.indent || 0) &&
        item.title === action.title,
      );
    },
  },
  {
    // S-44, first case: a create in a module adopted in the same run finds no
    // recorded predecessor and lands at the top, so the next push moves it.
    // Recognised: the next run reorders on Canvas a module the applied run
    // both adopted items in and created items in.
    // Todo test: 'S-44: after reset-sync-state, a new subfolder lands in its slot in one push' in known-violations.test.js.
    finding: 'S-44',
    case: 'a create in a module adopted in the same run',
    invariants: ['converges'],
    matches(v) {
      const action = v.extra.nextAction;
      return (
        action.type === 'reorder-canvas-module' &&
        v.report.adopted.some((e) => e.moduleFolder === action.folder) &&
        v.report.actions.some(
          (a) => a.type === 'create-canvas-item' && a.folder === action.folder,
        )
      );
    },
  },
  {
    // S-44, second case: in a folder holding an entry with no numeric prefix,
    // an item inserted in Canvas is appended rather than renumbered into its
    // slot, and the next run reads the difference as a Canvas reorder.
    // Recognised: the next run reorders locally a module the applied run
    // created an item in, which holds an unprefixed name.
    // Todo test: 'S-44: an item inserted in Canvas beside an unprefixed file settles in one sync' in known-violations.test.js.
    finding: 'S-44',
    case: 'an unprefixed name in the folder',
    invariants: ['converges'],
    matches(v) {
      const action = v.extra.nextAction;
      if (action.type !== 'reorder-local-module') return false;
      const created = v.report.actions.some(
        (a) => a.type === 'create-local-item' && a.folder === action.folder,
      );
      const unprefixed = v.extra.nextInputs.local.modules.some(
        (m) =>
          m.folder === action.folder &&
          m.items.some((item) =>
            item.itemPath
              .split('/')
              .slice(1)
              .some((segment) => !/^\d+-/.test(segment)),
          ),
      );
      return created && unprefixed;
    },
  },
  {
    // S-44, third case: a subfolder renamed by hand while a file moves out of
    // it leaves a row under a path that never existed, which the next run
    // drops. Recognised: the next run drops a row under the new name of a
    // header the applied run re-keyed.
    // Todo test: 'S-44: a subfolder renamed by hand while a file moves out of it settles in one push' in known-violations.test.js.
    finding: 'S-44',
    case: 'a subfolder renamed while a file moves out',
    invariants: ['converges'],
    matches(v) {
      const action = v.extra.nextAction;
      if (action.type !== 'drop-base-row') return false;
      const rows = rowsOf(v.inputs.base);
      return v.report.actions.some(
        (a) =>
          a.type === 'rekey-base' &&
          rows.get(a.from)?.canvas_type === 'sub_header' &&
          action.itemPath.startsWith(`${a.to}/`),
      );
    },
  },
  {
    // S-44, fourth case: a subfolder gone locally while Canvas adds an item
    // under its header. `sync --prune-canvas` deletes the header and writes
    // the new item into a subfolder no header owns, and the next run creates
    // the header again; a pull writes the item into the deleted subfolder and
    // leaves the module's order unrecorded. Recognised: any next action in a
    // module where the applied run created a file in a subfolder that neither
    // existed nor was created, and either deleted a header on Canvas or the
    // subfolder is one whose header row the state holds.
    // Todo test: 'S-44: a subfolder deleted here while Canvas adds an item under its header settles in one sync' in known-violations.test.js.
    finding: 'S-44',
    case: 'a header deleted while Canvas adds under it',
    invariants: ['converges'],
    matches(v) {
      const folder = folderOfAction(v.extra.nextAction);
      const deletedHeader = v.report.actions.some(
        (a) =>
          a.type === 'delete-canvas-item' &&
          a.canvasType === 'sub_header' &&
          folderOf(a.itemPath) === folder,
      );
      const rows = rowsOf(v.inputs.base);
      const headers = new Set([
        ...v.inputs.local.modules.flatMap((m) =>
          m.items
            .filter((item) => item.canvasType === 'sub_header')
            .map((item) => item.itemPath),
        ),
        ...v.report.actions
          .filter(
            (a) =>
              a.type === 'create-local-item' && a.canvasType === 'sub_header',
          )
          .map((a) => a.itemPath),
      ]);
      return v.report.actions.some((a) => {
        if (a.type !== 'create-local-item') return false;
        const parts = a.itemPath.split('/');
        if (parts.length !== 3 || parts[0] !== folder) return false;
        const subfolder = parts.slice(0, 2).join('/');
        if (headers.has(subfolder)) return false;
        return (
          deletedHeader || rows.get(subfolder)?.canvas_type === 'sub_header'
        );
      });
    },
  },
  {
    // NEW (not in the review): a file Canvas never had, in a module deleted on
    // Canvas. The plan creates it in the deleted module, which fails, and a
    // local prune of the module deletes the file with the folder.
    // Recognised: a Canvas create into a folder whose Canvas module is gone,
    // with no module create in the same plan.
    // Todo test: 'NEW: a file Canvas never had, in a module deleted on Canvas, is neither pruned nor pushed into the deleted module' in known-violations.test.js.
    finding: 'NEW: unsynced file in a module deleted on Canvas',
    invariants: ['deletedModule', 'executor', 'converges'],
    matches(v) {
      const action = actionOf(v);
      const inputs =
        v.invariant === 'converges' ? v.extra.nextInputs : v.inputs;
      const report = v.invariant === 'converges' ? v.extra.next : v.report;
      return (
        action.type === 'create-canvas-item' &&
        canvasModuleGone(inputs, action.folder) &&
        !createsModule(report, action.folder)
      );
    },
  },
  {
    // NEW (not in the review): a run that adopts items, or whose Canvas
    // reorder stops at a row whose Canvas item is gone, ends without recording
    // the module's order, so the next run, with nothing changed, rewrites the
    // sync state. Recognised: the next run's `record-base-order` of a module
    // the applied run adopted in, or reordered on Canvas while one of its rows
    // had no Canvas item.
    // Todo test: 'NEW: a push that adopts an item records the module order' in known-violations.test.js.
    finding: 'NEW: module order left unrecorded',
    invariants: ['converges'],
    matches(v) {
      const action = v.extra.nextAction;
      if (action.type !== 'record-base-order') return false;
      if (v.report.adopted.some((e) => e.moduleFolder === action.folder)) {
        return true;
      }
      const live = canvasItems(v.inputs.canvas);
      const orphaned = [...rowsOf(v.inputs.base)].some(
        ([itemPath, row]) =>
          folderOf(itemPath) === action.folder &&
          row.module_item_id != null &&
          !live.has(String(row.module_item_id)),
      );
      return (
        orphaned &&
        v.report.actions.some(
          (a) =>
            a.type === 'reorder-canvas-module' && a.folder === action.folder,
        )
      );
    },
  },
  {
    // NEW (not in the review): a module folder deleted locally while Canvas
    // holds items in it that the state does not know. The plan re-creates the
    // folder for them, and with `--prune-canvas` deletes the Canvas module in
    // the same run. Recognised: a local create into a folder the plan deletes
    // on Canvas, and the next run's actions in a folder the applied run
    // created files in although the folder was gone.
    // Todo test: 'NEW: sync --prune-canvas never deletes a Canvas module in the plan that pulls a new item out of it' in known-violations.test.js.
    finding: 'NEW: deleted module folder re-created from Canvas',
    invariants: ['deletedModule', 'converges'],
    matches(v) {
      const action = actionOf(v);
      const folder = folderOfAction(action);
      if (v.invariant === 'deletedModule') {
        return (
          action.type === 'create-local-item' &&
          v.report.actions.some(
            (a) => a.type === 'delete-canvas-module' && a.folder === folder,
          )
        );
      }
      const wasGone = !v.inputs.local.modules.some((m) => m.folder === folder);
      return (
        wasGone &&
        folder in (v.inputs.base.modules || {}) &&
        v.report.actions.some(
          (a) => a.type === 'create-local-item' && a.folder === folder,
        )
      );
    },
  },
  {
    // NEW (not in the review): a local reorder renames a subfolder (and
    // re-keys its rows), and a delete later in the same plan names a file in
    // it by its old path: the local delete removes nothing, the Canvas delete
    // leaves the re-keyed row behind. Recognised: such a delete, and the next
    // run's action on the same file under the folder's new name.
    // Todo test: 'NEW: a prune in the run that renumbers its subfolder deletes the file' in known-violations.test.js.
    finding: 'NEW: reorder renames a subfolder a delete names',
    invariants: ['samePath', 'converges'],
    matches(v) {
      const isDelete = (a) =>
        [
          'delete-local-item',
          'delete-canvas-item',
          'unlink-canvas-item',
        ].includes(a.type);
      if (v.invariant === 'samePath') {
        return v.extra.renamed != null && isDelete(v.extra.action);
      }
      const action = v.extra.nextAction;
      if (action.itemPath == null) return false;
      const deletes = v.report.actions.filter(isDelete);
      return v.report.actions
        .filter((a) => a.type === 'reorder-local-module')
        .some((reorder) => {
          const finalOf = finalPathsOf(reorder.order);
          return reorder.order.some((entry) => {
            const renamed = finalOf(entry.itemPath);
            return (
              renamed !== entry.itemPath &&
              action.itemPath.startsWith(`${renamed}/`) &&
              deletes.some((d) => d.itemPath.startsWith(`${entry.itemPath}/`))
            );
          });
        });
    },
  },
  {
    // NEW (not in the review): one plan creates an item at a path and deletes
    // another at the same path, as when a subfolder deleted locally frees a
    // name that a new Canvas header with the old title then takes. The delete
    // removes the row the create has just written; under a pull, which deletes
    // nothing, the new header takes the path of the old one's row, which the
    // next run then creates under another name. The same goes for a row the
    // plan only drops: an item deleted on both sides and added again in Canvas
    // under its old title is created at the row's path, and the drop that
    // follows removes the row of the new item. Recognised: that pair, and the
    // next run's actions in a module where the applied run held one or
    // created an item at the path of another item's row.
    // Todo tests: 'NEW: one plan never creates and deletes the same path' and
    // 'NEW: a sync never drops the row of the item it has just created at that
    // path' in known-violations.test.js.
    finding: 'NEW: a create and a delete of one path',
    invariants: ['samePath', 'converges'],
    matches(v) {
      if (v.invariant === 'samePath') return v.extra.create != null;
      const folder = folderOfAction(v.extra.nextAction);
      const creates = v.report.actions.filter(
        (a) =>
          (a.type === 'create-local-item' || a.type === 'create-canvas-item') &&
          folderOf(a.itemPath) === folder,
      );
      const rows = rowsOf(v.inputs.base);
      return creates.some(
        (create) =>
          v.report.actions.some(
            (a) =>
              a !== create &&
              /^(delete|unlink)-/.test(a.type) &&
              a.itemPath === create.itemPath,
          ) ||
          (create.type === 'create-local-item' &&
            rows.has(create.itemPath) &&
            String(rows.get(create.itemPath).module_item_id) !==
              String(create.moduleItemId)),
      );
    },
  },
];

function knownFindingOf(violation) {
  return KNOWN.find(
    (known) =>
      known.invariants.includes(violation.invariant) &&
      known.matches(violation),
  );
}

const nameOf = (known) =>
  known.case ? `${known.finding} (${known.case})` : known.finding;

function describeViolation(v) {
  return (
    `seed ${v.seed}, ${v.variant}, ${v.label}: ${INVARIANTS[v.invariant]}` +
    ` (${v.detail}); edits: ${v.log.join('; ') || 'none'}`
  );
}

describe('planner invariants on random courses', () => {
  const caught = new Map(KNOWN.map((known) => [known, 0]));
  let ran = false;

  it(`hold on ${SEEDS.length} seeds, except where a known finding explains the break`, async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-invariants-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const unexplained = [];
    for (const seed of SEEDS) {
      for (const violation of await runSeed(root, seed)) {
        const known = knownFindingOf(violation);
        if (known) caught.set(known, caught.get(known) + 1);
        else unexplained.push(describeViolation(violation));
      }
    }
    ran = true;
    for (const [known, count] of caught) {
      t.diagnostic(`${nameOf(known)}: ${count} violations set aside`);
    }
    assert.deepEqual(
      unexplained.slice(0, 20),
      [],
      `${unexplained.length} violations no known finding explains`,
    );
  });

  it('sets aside nothing a finding no longer explains', (t) => {
    if (!ran) {
      t.skip('the run above did not finish');
      return;
    }
    const idle = [...caught]
      .filter(([, count]) => count === 0)
      .map(([known]) => nameOf(known));
    assert.deepEqual(
      idle,
      [],
      'remove each of these predicates along with the fix of its finding',
    );
  });
});
