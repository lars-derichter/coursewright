const path = require('path');

const { isSitePage } = require('../convert/course-scanner');
const { lossesSaid } = require('./losses');
const { toPosixPath } = require('../paths/posix');
const { quotedForShell } = require('../paths/shell');
const { isNamed } = require('../project/earlier-ids');
const {
  CANVAS_FINGERPRINT_FIELDS,
  REFERENCE_TYPES,
  isIncompleteHash,
} = require('./fingerprint');
const { isCalledAs } = require('./moved-name');
const { pairByKeys } = require('./pair-names');
const { compareItemPaths, finalPathsOf, renumberPath } = require('./paths');
const { UNPUBLISH_REFUSED } = require('./publish-refusal');
const { detectRenames } = require('./rename-detect');
const { IGNORED_WAY_OUT, reasonFor } = require('./unsaved-work');

/**
 * The whole sync decision, as one pure function.
 *
 * Every hard question in this system is the same classification problem: given
 * what was true at the last sync, what is true in the working tree, and what is
 * true on Canvas, what should happen? It used to be answered in fragments
 * scattered through `cli/canvas/push.js` and `cli/canvas/pull.js`, tangled with the HTTP calls
 * that fetched the answer — which is why push once simply overwrote Canvas and
 * pull gated on file mtime. Neither was testable, so neither was ever tested, so
 * neither was right.
 *
 * Here the decision is one function of three plain-data inputs. No `fs`, no
 * `fetch`, no clock, no randomness: the caller gathers hashes, mtimes,
 * fingerprints and a per-file "does git hold uncommitted changes for this",
 * hands them in, and gets back a description of what should happen. It never
 * decides *how* — that is `lib/sync/apply.js` — and it never asks the author
 * anything.
 *
 * ## How `'ask'` stays pure
 *
 * The planner never prompts. When `policy.conflict === 'ask'` and an item
 * genuinely conflicts, the item lands in `pending.conflicts` and produces no
 * action. The command prompts the author and then **calls `plan()` again** with
 * the same three inputs and `policy.resolved.conflicts = { '01-intro/01-a.md':
 * 'local' }`. Same for ordering, keyed by module folder, and for a probable
 * rename, keyed by the path it came from.
 *
 * Re-planning is free — nothing has been fetched again — and it is what keeps
 * the whole thing a pure function of its inputs rather than a coroutine that
 * blocks on a terminal. It also means the second pass sees the *same* course it
 * decided about, so an answer cannot be applied to a state that has moved on.
 * A `resolved` answer wins over the policy for that item, whatever the policy
 * is.
 *
 * ## What comes back
 *
 * `actions` in execution order, plus one section per row of the report the
 * plan calls for, so the reporter (`buildReport` in `cli/canvas/report.js`) is a renderer
 * over this object and nothing more. Every section is present and possibly
 * empty.
 *
 * `status` is not a separate code path: it is `plan()` with
 * `write: {canvas: false, local: false}`, which leaves `actions` empty and
 * every report section fully populated. What the policy forbids is never
 * emitted as an action but is always recorded in `withheld`, so a push can say
 * "Canvas changed here and I left it alone" instead of losing the fact.
 */

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/**
 * Which side each action writes to, which is the only thing `policy.write`
 * needs to know to suppress it.
 *
 * `'base'` is the sync state itself: a re-key or a dropped row changes no
 * content on either side, so it is allowed whenever the run writes anything at
 * all, and suppressed under `status`, which writes nothing. That includes
 * `refresh-base-hash`, which `push` and `pull` must carry out as surely as
 * `sync` does: it writes neither side, only the row.
 */
const ACTION_SIDES = {
  'create-canvas-module': 'canvas',
  'update-canvas-module': 'canvas',
  'delete-canvas-module': 'canvas',
  'create-canvas-item': 'canvas',
  'update-canvas-item': 'canvas',
  'move-canvas-item': 'canvas',
  'publish-canvas-item': 'canvas',
  'publish-canvas-module': 'canvas',
  'delete-canvas-item': 'canvas',
  'unlink-canvas-item': 'canvas',
  'delete-canvas-file': 'canvas',
  'lock-canvas-file': 'canvas',
  'unlock-canvas-file': 'canvas',
  'remove-canvas-item': 'canvas',
  'reorder-canvas-module': 'canvas',
  'create-local-module': 'local',
  'update-local-module': 'local',
  'delete-local-module': 'local',
  'create-local-item': 'local',
  'update-local-item': 'local',
  'delete-local-item': 'local',
  'reorder-local-module': 'local',
  'publish-local-item': 'local',
  'publish-local-module': 'local',
  'rekey-base': 'base',
  'link-base-module': 'base',
  'drop-base-row': 'base',
  'drop-base-module': 'base',
  'refresh-base-hash': 'base',
  'record-base-order': 'base',
  'record-publish-state': 'base',
  'forget-left-file': 'base',
  'forget-left-item': 'base',
  'forget-next-file': 'base',
  'forget-unlock': 'base',
  'forget-unanswered-create': 'base',
  'note-asked-rename': 'base',
  'forget-asked-rename': 'base',
};

/**
 * The execution order, as ranks. Actions are sorted by rank and nothing else,
 * and the sort is stable, so within a rank they run in the order the planner
 * found them — modules in local order, items in module order.
 *
 * The rule, and it is the reason the list is ordered at all:
 *
 * - **Re-keys first.** The state has to name the paths the rest of the run
 *   talks about before the run starts. A `record-base-order` shares the rank
 *   and follows them, since every re-key is emitted before any module is
 *   planned: it carries paths already re-keyed, and a create at rank 3 then
 *   takes its slot in the repaired order rather than in the wrong one.
 * - **A module's link with the modules.** Everything below it addresses Canvas
 *   by a module id, and a link is where a module the run adopted gets one.
 * - **Creates before reorders.** A reorder that names an item Canvas does not
 *   hold yet is meaningless, and Canvas would silently drop it.
 * - **Modules before the items inside them.** An item cannot be created in a
 *   module that does not exist.
 * - **The publish state after the content, before a reorder.** Here it is one
 *   key in a file an update may have just written, and a row an adoption has
 *   just made, both under the path the item has before it is renumbered. On
 *   Canvas an item is then never published with the text it had before. A
 *   `record-publish-state` comes last of these, once a row that had to move or
 *   to be made is there, and still before the module is renumbered.
 * - **Deletes last, items before modules.** A failed delete then cannot strand
 *   a create that was going to replace it, and deleting a module first would
 *   make every item delete inside it fail with a 404.
 *
 * One delete comes before the publishes instead (`rankIn`): that of a
 * file item whose file the publish of another item opens.
 *
 * `refresh-base-hash` runs last of all, after any write that re-records the
 * same row and any delete that removes it. Its executor changes the row only
 * while it still holds the hash the plan read, so a row a write has just
 * recorded, or a module delete has just taken with it, is left as that left it.
 *
 * `delete-canvas-file` shares the module deletes' rank rather than taking one of
 * its own. It names a Canvas file id and reaches no module, but it must come
 * after every write, because the executor asks the state what still points at
 * the file it is about to delete: this run's own uploads have to be recorded by
 * then, and the row of a file item that goes in the same run, by itself or with
 * its module, has to be gone. The sweep that emits it runs after every module,
 * and the sort is stable, so that is where they land.
 *
 * `lock-canvas-file` comes with the first, since the file it closes is open to
 * students until then. So does `remove-canvas-item`, which takes away a module
 * item an earlier run left, before anything reads the positions of its module.
 * `unlock-canvas-file` sends nothing by itself: it notes a file for the end of
 * the run, where the files to open are judged together.
 */
const ACTION_RANK = {
  'rekey-base': 0,
  'record-base-order': 0,
  'lock-canvas-file': 0,
  'unlock-canvas-file': 0,
  'remove-canvas-item': 0,
  'create-canvas-module': 1,
  'create-local-module': 1,
  'link-base-module': 1,
  'update-canvas-module': 2,
  'update-local-module': 2,
  'create-canvas-item': 3,
  'create-local-item': 3,
  'update-canvas-item': 4,
  'update-local-item': 4,
  'move-canvas-item': 5,
  'publish-canvas-item': 5,
  'publish-local-item': 5,
  'publish-canvas-module': 5,
  'publish-local-module': 5,
  'record-publish-state': 6,
  'reorder-canvas-module': 6,
  'reorder-local-module': 6,
  'delete-canvas-item': 7,
  'unlink-canvas-item': 7,
  'delete-local-item': 7,
  'delete-canvas-module': 8,
  'delete-local-module': 8,
  'delete-canvas-file': 8,
  'drop-base-row': 9,
  'drop-base-module': 9,
  'refresh-base-hash': 9,
  'forget-left-file': 9,
  'forget-left-item': 9,
  'forget-next-file': 9,
  'forget-unlock': 9,
  'forget-unanswered-create': 9,
  'note-asked-rename': 9,
  'forget-asked-rename': 9,
};

/**
 * The rank of each action among the others of its list: that of its type, but
 * for the delete of a file item whose file is opened in the same run by the
 * publish of another item on it. Canvas publishes every item on a file that
 * opens, so with the publish first students see the item that is on its way out
 * until the delete. The other way round nothing is open that should not be: the
 * file is closed until the publish, and a run that stops in between leaves the
 * publish to the next one, by the row, which says unpublished still.
 *
 * A file item that goes with its module goes with the module, at the end.
 */
function rankIn(ctx, actions) {
  const opened = new Set(
    actions
      .filter(
        ({ type, canvasType, published }) =>
          type === 'publish-canvas-item' && canvasType === 'file' && published,
      )
      .map(({ itemPath }) => String(ctx.canvasOf.get(itemPath)?.canvasId)),
  );
  const goesBeforePublish = ({ type, canvasType, canvasId }) =>
    (type === 'unlink-canvas-item' || type === 'delete-canvas-item') &&
    canvasType === 'file' &&
    opened.has(String(canvasId));
  return (action) =>
    goesBeforePublish(action)
      ? ACTION_RANK['publish-canvas-item'] - 0.5
      : ACTION_RANK[action.type];
}

const CONFLICT_POLICIES = new Set(['newest', 'local', 'canvas', 'ask']);
const ORDER_POLICIES = new Set(['local', 'canvas', 'ask', 'skip']);
const ADOPT_POLICIES = new Set(['local', 'canvas']);
const RESOLUTIONS = new Set(['local', 'canvas', 'skip']);

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

/** The module folder an item path belongs to: everything before the first slash. */
function folderOf(itemPath) {
  const slash = itemPath.indexOf('/');
  return slash === -1 ? '' : itemPath.slice(0, slash);
}

/**
 * A module name as a pairing compares it: trimmed, case-folded, and with an
 * accented letter as one character.
 */
function comparableName(name) {
  return name == null ? '' : String(name).normalize().trim().toLowerCase();
}

/** A name as a pairing compares it first: only the space around it is off. */
function exactName(name) {
  return name == null ? '' : String(name).trim();
}

/** Two path sequences, equal element for element. */
function sameSequence(left, right) {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

// ---------------------------------------------------------------------------
// Input normalisation
// ---------------------------------------------------------------------------

/**
 * The policy, with every default filled in and every unknown value refused.
 *
 * A misspelled policy has to be an error rather than a fallback: `--conflict
 * newst` silently becoming "skip everything" would look like a clean run that
 * reconciled nothing.
 *
 * `adopt` is a flag of its own rather than something read off `write`, and that
 * is deliberate. It looks derivable — adoption is safe exactly when one side is
 * pinned, which is what `push` and `pull` set `write` to — but `status`
 * previews `sync` with both write flags off, so `write.canvas && write.local`
 * would read as "pinned" there and quietly take the collision refusal out of
 * the one command whose whole job is to show it.
 *
 * `order` defaults to `'skip'` rather than `'ask'`, because asking has to be
 * opt-in. `'ask'` parks a contested order in `pending.order` for the caller to
 * put to the author, and a caller that never collects it leaves the author
 * reading "awaiting an answer" about a question nothing will ever pose. Only
 * `sync` asks, and it says so; `push`, `pull` and `status` take the default and
 * report the module as left alone.
 *
 * `imposeLocalOrder` is `push --reorder`, and only push sets it: every module
 * whose two sides hold their shared items in different orders takes the local
 * one, whichever side moved. It is a boolean or nothing, because a truthy
 * string reaching it by accident would revert someone's Canvas drag.
 */
function normalisePolicy(policy = {}) {
  const write = policy.write || {};
  const resolved = policy.resolved || {};
  const conflict = policy.conflict || 'newest';
  const order = policy.order || 'skip';
  const adopt = policy.adopt ?? null;

  if (!CONFLICT_POLICIES.has(conflict)) {
    throw new Error(
      `Unknown conflict policy ${JSON.stringify(conflict)}; ` +
        `expected one of ${[...CONFLICT_POLICIES].join(', ')}.`,
    );
  }
  if (!ORDER_POLICIES.has(order)) {
    throw new Error(
      `Unknown order policy ${JSON.stringify(order)}; ` +
        `expected one of ${[...ORDER_POLICIES].join(', ')}.`,
    );
  }
  if (adopt !== null && !ADOPT_POLICIES.has(adopt)) {
    throw new Error(
      `Unknown adopt policy ${JSON.stringify(adopt)}; ` +
        `expected one of ${[...ADOPT_POLICIES].join(', ')}, or null to ` +
        'adopt nothing.',
    );
  }
  if (
    policy.imposeLocalOrder !== undefined &&
    typeof policy.imposeLocalOrder !== 'boolean'
  ) {
    throw new Error(
      `Unknown imposeLocalOrder ${JSON.stringify(policy.imposeLocalOrder)}; ` +
        'expected true or false.',
    );
  }
  for (const [key, answer] of Object.entries(resolved.conflicts || {})) {
    if (!RESOLUTIONS.has(answer)) {
      throw new Error(
        `Unknown conflict answer ${JSON.stringify(answer)} for ${key}; ` +
          `expected one of ${[...RESOLUTIONS].join(', ')}.`,
      );
    }
  }
  for (const [key, answer] of Object.entries(resolved.order || {})) {
    if (!RESOLUTIONS.has(answer)) {
      throw new Error(
        `Unknown order answer ${JSON.stringify(answer)} for ${key}; ` +
          `expected one of ${[...RESOLUTIONS].join(', ')}.`,
      );
    }
  }

  return {
    write: { canvas: write.canvas !== false, local: write.local !== false },
    conflict,
    order,
    adopt,
    imposeLocalOrder: policy.imposeLocalOrder === true,
    pruneCanvas: policy.pruneCanvas === true,
    pruneLocal: policy.pruneLocal === true,
    modules:
      Array.isArray(policy.modules) && policy.modules.length > 0
        ? new Set(policy.modules)
        : null,
    resolved: {
      conflicts: resolved.conflicts || {},
      order: resolved.order || {},
      renames: resolved.renames || {},
      losses: resolved.losses || {},
      outside: resolved.outside || {},
    },
  };
}

/** The base state, flattened into the two shapes the planner reads it in. */
function normaliseBase(base) {
  const modules = new Map();
  const rows = new Map();

  for (const [folder, entry] of Object.entries((base && base.modules) || {})) {
    if (!entry) continue;
    const order = (entry.item_order || []).map(toPosixPath);
    modules.set(folder, {
      folder,
      canvasModuleId: entry.canvas_module_id ?? null,
      name: entry.name ?? null,
      position: entry.position ?? null,
      published: entry.published ?? null,
      order,
    });
    const items = entry.items || {};
    const seen = new Set();
    const push = (itemPath) => {
      const key = toPosixPath(itemPath);
      if (seen.has(key)) return;
      seen.add(key);
      rows.set(key, { itemPath: key, baseFolder: folder, row: items[key] });
    };
    // Ordered rows first, then any row the base order forgot, so the planner
    // reads a hand-edited state in a defined order too.
    for (const itemPath of order) {
      if (items[itemPath]) push(itemPath);
    }
    for (const itemPath of Object.keys(items)) push(itemPath);
  }

  return { modules, rows };
}

/** One item as the working tree holds it, with every field defaulted. */
function normaliseLocalItem(item, folder) {
  return {
    itemPath: toPosixPath(item.itemPath),
    folder,
    title: item.title ?? null,
    canvasType: item.canvasType ?? null,
    indent: item.indent ?? 0,
    position: item.position ?? 0,
    // True, false, or null for a key that is not there. Undefined when the
    // gather could not tell, and then nothing is decided.
    published: item.published,
    localHash: item.localHash ?? null,
    earlierHashes: item.earlierHashes ?? [],
    localMtimeMs: item.localMtimeMs ?? null,
    dirty: item.dirty === true,
    // Dirty for being ignored by git, which no commit settles.
    ignored: item.ignored === true,
    // The paths this one item embeds, and `null` for "the gather could not read
    // it, so nothing is known" — which is also what every caller written before
    // `hasEmbeddedBinaryChanged` hands over.
    embeds: Array.isArray(item.embeds) ? item.embeds : null,
    // What it shows in a form no push uploads, which a prune asks alone.
    shows: item.shows ?? [],
    // The HTML in its text, for what a pull would take out of it.
    markup: item.markup ?? [],
    // The file under `course/` a file item is for: itself, or what its wrapper
    // names. Null for the other types, and when the gather does not say.
    binaryPath: item.binaryPath ?? null,
  };
}

function normaliseLocal(local) {
  return ((local && local.modules) || []).map((module) => {
    const folder = module.folder;
    const items = (module.items || [])
      .map((item) => normaliseLocalItem(item, folder))
      .sort((a, b) => a.position - b.position);
    return {
      folder,
      name: module.name ?? null,
      position: module.position ?? 0,
      // As for an item: undefined when the gather could not tell.
      published: module.published,
      dirty: module.dirty === true,
      ignored: module.ignored === true,
      // Its `_category_.json` alone, which `dirty` above cannot stand in for:
      // that one is true for anything uncommitted anywhere under the folder,
      // and this guards a write to one file.
      categoryDirty: module.categoryDirty === true,
      categoryIgnored: module.categoryIgnored === true,
      localOnly: module.localOnly || [],
      items,
      byPath: new Map(items.map((item) => [item.itemPath, item])),
    };
  });
}

/**
 * One Canvas module item, normalised into the planner's own record so that
 * nothing here ever mutates the caller's data.
 *
 * `recognised` defaults to "is this a type `lib/sync/fingerprint.js` knows",
 * rather than to `true`. A caller that forgets the flag then gets the cautious
 * answer instead of one that fabricates a local file for a module item type
 * this version has never heard of.
 *
 * A text header (`sub_header`) is a recognised type like any other, and arrives
 * with a path like any other: its `suggestedPath` and the `itemPath` of its
 * base row are the subfolder that produced it, `01-introduction/theory`. The
 * planner needs nothing else about it — the caller owns that mapping.
 */
function normaliseCanvasItem(item, module) {
  const canvasType = item.canvasType ?? null;
  const recognised =
    item.recognised === undefined
      ? canvasType != null &&
        Object.hasOwn(CANVAS_FINGERPRINT_FIELDS, canvasType)
      : item.recognised === true;

  return {
    moduleItemId: item.moduleItemId ?? null,
    canvasType,
    rawType: item.rawType ?? null,
    canvasId: item.canvasId ?? null,
    pageUrl: item.pageUrl ?? null,
    title: item.title ?? null,
    indent: item.indent ?? 0,
    position: item.position ?? 0,
    // Null when the caller does not know it, and then nothing is decided.
    published: item.published ?? null,
    unpublishable: item.unpublishable ?? null,
    canvasHash: item.canvasHash ?? null,
    canvasMarkdownHash: item.canvasMarkdownHash ?? null,
    // What of its body a pull could not write as markdown.
    losses: item.losses ?? [],
    // The ids of the Canvas files its body names, where the gather read it.
    namedFiles: (item.namedFiles ?? []).map(String),
    fileName: item.fileName ?? null,
    canvasUpdatedAt: item.canvasUpdatedAt ?? null,
    // A file item only, and only for `isLegacyFileHash`.
    legacyCanvasHash: item.legacyCanvasHash ?? null,
    // What an earlier release would have recorded for what is there now.
    earlierHashes: item.earlierHashes ?? { canvas: [], markdown: [] },
    // The `localHash` of the file that says what Canvas holds (`noteAlreadySent`
    // in `lib/sync/apply.js`), where that was worth comparing.
    holdsLocalHash: item.holdsLocalHash ?? null,
    hasLinksToCome: item.hasLinksToCome === true,
    // The same of the file whose text alone is what Canvas holds.
    holdsLocalText: item.holdsLocalText ?? null,
    suggestedPath: item.suggestedPath ? toPosixPath(item.suggestedPath) : null,
    recognised,
    canvasModuleId: module.canvasModuleId ?? null,
  };
}

/**
 * The first item of a module whose content Canvas would not return, if any.
 *
 * `gatherCanvas` flags a page it could list and could not fetch (a 404 is not
 * that: it reads as gone, see `fingerprintCanvasItem`). Its fingerprint is
 * missing, so a Canvas edit to it is invisible: a push would write over that
 * edit without the conflict it is owed, a pull would write a page it never
 * read, and a prune would act on a module this run only partly saw. The
 * module is therefore walled exactly as one whose items could not be listed,
 * which is the one fence every part of the planner already honours, rather
 * than through a second, item-sized fence threaded through matching,
 * adoption, creation, ordering and pruning separately.
 */
function firstUnreadableItem(module) {
  return (module.items || []).find((item) => item && item.unreadable != null);
}

function normaliseCanvas(canvas) {
  return ((canvas && canvas.modules) || []).map((module) => {
    const unreadableItem =
      module.unreadable == null ? firstUnreadableItem(module) : null;
    const record = {
      canvasModuleId: module.canvasModuleId ?? null,
      name: module.name ?? null,
      position: module.position ?? 0,
      published: module.published ?? null,
      suggestedFolder: module.suggestedFolder ?? null,
      // The failure message `gatherCanvas` recorded when Canvas would not list
      // this module's items, or null for a module that was read whole. It is
      // the one licence the wall in `planModule` checks. An item Canvas would
      // not return raises the same wall, worded for that item.
      unreadable:
        module.unreadable ??
        (unreadableItem
          ? `its ${unreadableItem.canvasType ?? 'item'} ` +
            `"${unreadableItem.title}" could not be read: ` +
            unreadableItem.unreadable
          : null),
      unreadableItem: unreadableItem
        ? {
            title: unreadableItem.title ?? null,
            canvasType: unreadableItem.canvasType ?? null,
          }
        : null,
      items: [],
      // What Canvas did list behind the wall, by identity alone, so that a row
      // whose item was dragged in here does not read as gone (`outOfSight`).
      // Null for a module that was read, and for one Canvas listed nothing of.
      walledKeys: unreadableItem
        ? new Set(
            module.items.flatMap((item) =>
              canvasItemKeys(normaliseCanvasItem(item, {})),
            ),
          )
        : null,
    };
    // The flag wins over any item list handed in beside it. `gatherCanvas`
    // never produces both, but this is a pure function over caller-built data,
    // and items behind an unreadable module would leak past the wall through
    // the course-wide matching and rename detection, which run before any
    // module context exists to be walled.
    if (record.unreadable == null) {
      record.items = (module.items || [])
        .map((item) => normaliseCanvasItem(item, record))
        .sort((a, b) => a.position - b.position);
    }
    return record;
  });
}

/**
 * Read the file items on a file that an earlier run was to lock (`pending_locks`
 * in the sync state) as unpublished, which is what Canvas had before an upload
 * of that run opened the file. Read as Canvas has them now, a sync would take
 * the upload for somebody's doing and write `published: true` here.
 */
function closePending(canvasModules, base) {
  const pending = (base && base.pending_locks) || {};
  for (const item of canvasModules.flatMap(({ items }) => items)) {
    if (item.canvasType === 'file' && String(item.canvasId) in pending) {
      item.published = false;
    }
  }
}

// ---------------------------------------------------------------------------
// Matching base rows to Canvas items
// ---------------------------------------------------------------------------

/**
 * The identities one Canvas item answers to.
 *
 * A content item is found by its own id; a reference has no object behind it,
 * so the module item id is its whole identity. A page also answers to its URL,
 * because that is the one content id a Canvas author can change from the web
 * interface, and losing the row over it would duplicate the page.
 */
function canvasItemKeys(item) {
  const keys = [];
  if (item.moduleItemId != null) keys.push(`item:${item.moduleItemId}`);
  if (item.canvasId != null && item.canvasType) {
    keys.push(`${item.canvasType}:${item.canvasId}`);
  }
  if (item.canvasType === 'page' && item.pageUrl) {
    keys.push(`page-url:${item.pageUrl}`);
  }
  return keys;
}

/**
 * The content identities a base row answers to: the object behind the module
 * item, which several module items can share. The placement identity,
 * `module_item_id`, is not among them; `matchBaseToCanvas` asks it first and
 * on its own.
 */
function baseRowContentKeys(row) {
  const keys = [];
  const type = row.canvas_type;
  if (row.canvas_id != null && type) keys.push(`${type}:${row.canvas_id}`);
  if (type === 'page' && row.page_url) keys.push(`page-url:${row.page_url}`);
  return keys;
}

/**
 * Whether the module item a row's `module_item_id` found is the object the row
 * says it is.
 *
 * The type has to agree for every type. For a page, an assignment and a
 * discussion the content id has to agree as well, when both sides carry one: a
 * module item cannot be repointed at another object, so a disagreement means
 * the row was edited or merged into naming the wrong item, and the content
 * identity is the better witness. A page's URL is not compared, because it is
 * the one id an author can change from the web interface.
 *
 * A `file` item is compared on its type alone, and that is deliberate. New
 * bytes uploaded under a name Canvas already holds replace the file under a
 * new id and Canvas repoints the module item at it by itself, so the item's
 * content id moves under a row that is still right. A reference has no object
 * of its own: its module item is its identity.
 */
function placementAgrees(row, item) {
  const type = row.canvas_type;
  if (type && item.canvasType && type !== item.canvasType) return false;
  if (REFERENCE_TYPES.has(type) || type === 'file') return true;
  if (row.canvas_id != null && item.canvasId != null) {
    return String(row.canvas_id) === String(item.canvasId);
  }
  return true;
}

/**
 * Match every base row to the Canvas item it names, across the whole course
 * rather than within its module.
 *
 * Course-wide on purpose: an item dragged into another module in Canvas is
 * still the same object, and matching per module would read it as deleted here
 * and created there — which under `--prune-canvas` deletes the author's work
 * and creates a duplicate of it in one run.
 *
 * **The placement is asked before the object, for every type.** One page can
 * sit in two modules, as two module items naming the same content id, and only
 * one of them is the row's. A row that looked its item up by content id first
 * took whichever placement Canvas listed first, so the plan depended on module
 * order: listed one way, the row claimed the untracked placement and a move
 * dragged it into the tracked module; listed the other way, nothing happened.
 * So pass one matches `module_item_id`, and only where `placementAgrees`.
 *
 * Pass two is the content fallback, for a row pass one left unmatched: a row
 * written by hand with only a `canvas_id`, one whose module item was replaced
 * in Canvas, or one recorded before its module item existed. It takes the one
 * unclaimed placement of that object, or failing that the one placement in the
 * module the row is tracked under. Anything else is ambiguous, and an ambiguous
 * row is matched to nothing. It is reported with its candidates in `ambiguous`,
 * and those candidates are claimed all the same, so that none of them reads as
 * an item new on Canvas and is pulled down as a second copy. A placement two
 * rows both arrive at is ambiguous for both.
 *
 * @param {Map} baseRows - `normaliseBase(...).rows`.
 * @param {object[]} canvasItems - Every normalised Canvas item in the course.
 * @param {Map} baseModules - `normaliseBase(...).modules`, for the module a
 *   row is tracked under.
 * @returns {{canvasOf: Map, basePathOf: Map, claimed: Set, ambiguous: Map,
 *   madeFor: Map, leftBy: Map}}
 *   `ambiguous` maps an item path to the Canvas items it could have been, and
 *   `madeFor` the path of a file item to the module item an earlier run made
 *   for it on the file it was going to. That one is not claimed here.
 *   `leftBy` maps it to the module item it had before and Canvas still has.
 */
function matchBaseToCanvas(baseRows, canvasItems, baseModules = new Map()) {
  const byItemId = new Map();
  const byContent = new Map();
  for (const item of canvasItems) {
    for (const key of canvasItemKeys(item)) {
      if (key.startsWith('item:')) {
        if (!byItemId.has(key)) byItemId.set(key, item);
        continue;
      }
      const list = byContent.get(key);
      if (!list) byContent.set(key, [item]);
      else if (!list.includes(item)) list.push(item);
    }
  }

  const canvasOf = new Map();
  const basePathOf = new Map();
  const claimed = new Set();
  const ambiguous = new Map();
  const claim = (entry, item) => {
    claimed.add(item);
    canvasOf.set(entry.itemPath, item);
    basePathOf.set(item, entry.itemPath);
  };

  for (const entry of baseRows.values()) {
    if (!entry.row || entry.row.module_item_id == null) continue;
    const item = byItemId.get(`item:${entry.row.module_item_id}`);
    if (!item || claimed.has(item)) continue;
    if (!placementAgrees(entry.row, item)) continue;
    claim(entry, item);
  }

  // The module item that a file item had before it went to another file, when
  // the run that replaced it ended before it deleted it (`left_item`). The row
  // names the new one, and the old one is nobody's: claimed here, so that it
  // does not read as an item somebody added in Canvas and get a file of its
  // own here, and removed by the next run that writes to Canvas
  // (`planLeftItems`).
  const leftBy = new Map();
  for (const entry of baseRows.values()) {
    if (entry.row?.left_item == null) continue;
    const left = byItemId.get(`item:${entry.row.left_item}`);
    if (!left || claimed.has(left)) continue;
    claimed.add(left);
    leftBy.set(entry.itemPath, left);
  }

  // A file item on its way to another file has a module item there already
  // when the run that made it died before it recorded it (`next_file`). That
  // one is the row's own, so pass two gives it to no other row: one whose
  // module item was deleted in Canvas names the same file and nothing else.
  const madeFor = new Map();
  const reserved = new Set();
  for (const entry of baseRows.values()) {
    const own = canvasOf.get(entry.itemPath);
    if (!own || entry.row.canvas_type !== 'file') continue;
    if (entry.row.next_file == null) continue;
    // There already: a run of an earlier version kept the mark.
    if (String(entry.row.next_file) === String(entry.row.canvas_id)) continue;
    // Or its own item is on it, which followed the file that was replaced.
    if (String(entry.row.next_file) === String(own.canvasId)) continue;
    const made = (byContent.get(`file:${entry.row.next_file}`) || []).find(
      (item) =>
        !claimed.has(item) &&
        !reserved.has(item) &&
        String(item.canvasModuleId) === String(own.canvasModuleId),
    );
    if (!made) continue;
    reserved.add(made);
    madeFor.set(entry.itemPath, made);
  }

  const picks = new Map();
  for (const entry of baseRows.values()) {
    if (!entry.row || canvasOf.has(entry.itemPath)) continue;
    const candidates = [];
    for (const key of baseRowContentKeys(entry.row)) {
      for (const item of byContent.get(key) || []) {
        if (reserved.has(item)) continue;
        if (!claimed.has(item) && !candidates.includes(item)) {
          candidates.push(item);
        }
      }
    }
    if (candidates.length === 0) continue;
    let pick = candidates.length === 1 ? candidates[0] : null;
    if (!pick) {
      const home = baseModules.get(entry.baseFolder);
      const homeId = home ? home.canvasModuleId : null;
      const inHome =
        homeId == null
          ? []
          : candidates.filter(
              (item) => String(item.canvasModuleId) === String(homeId),
            );
      if (inHome.length === 1) pick = inHome[0];
    }
    if (pick) picks.set(entry, pick);
    else ambiguous.set(entry.itemPath, candidates);
  }

  const chosenBy = new Map();
  for (const pick of picks.values()) {
    chosenBy.set(pick, (chosenBy.get(pick) || 0) + 1);
  }
  for (const [entry, pick] of picks) {
    if (chosenBy.get(pick) === 1) claim(entry, pick);
    else ambiguous.set(entry.itemPath, [pick]);
  }
  for (const candidates of ambiguous.values()) {
    for (const item of candidates) claimed.add(item);
  }

  return { canvasOf, basePathOf, claimed, ambiguous, madeFor, leftBy };
}

/**
 * Report a row the content fallback could not place, and plan nothing for it.
 *
 * Matched to nothing, the row would read as "deleted on Canvas", which is an
 * orphan and, under `--prune-local`, a deleted file; matched to a guess, a move
 * would drag a placement the author made on purpose into this module. Neither
 * is this run's to decide, so the author is told which modules hold the
 * candidates and how to settle it.
 */
function reportAmbiguousPlacement(ctx, mc, entry, candidates) {
  const modules = [
    ...new Set(
      candidates.map((item) => {
        const name = ctx.canvasModuleNames.get(String(item.canvasModuleId));
        return name != null
          ? `"${name}"`
          : `module ${item.canvasModuleId ?? '(unknown)'}`;
      }),
    ),
  ];
  const what = `a Canvas ${entry.row.canvas_type ?? 'item'}`;
  const where =
    candidates.length > 1
      ? `${what} that is placed ${candidates.length} times (in ` +
        `${modules.join(', ')}), and its row has no module item id that says ` +
        'which placement is its own'
      : `${what} in ${modules[0]} that another row in the sync state names ` +
        'too, and neither row has a module item id that says whose it is';
  mc.ambiguous = true;
  ctx.report.decisions.push({
    kind: 'ambiguous-placement',
    moduleFolder: mc.folder,
    itemPath: entry.itemPath,
    canvasType: entry.row.canvas_type ?? null,
    canvasId: entry.row.canvas_id ?? null,
    candidates: candidates.map((item) => ({
      canvasModuleId: item.canvasModuleId,
      moduleItemId: item.moduleItemId,
    })),
    summary:
      `${entry.itemPath} names ${where}. Nothing was decided about it. Add ` +
      'the right "module_item_id" to its row in .canvas-sync.json, from the ' +
      '/modules/items/<id> URL of the placement you mean, then run again.',
  });
}

// ---------------------------------------------------------------------------
// Module contexts
// ---------------------------------------------------------------------------

/**
 * Pair the modules neither side has a base row for, by name.
 *
 * Without a base row nothing links a local folder to a Canvas module, and the
 * honest default is to treat each as new. But after `reset-sync-state` against
 * a course that already holds a copy, *every* module looks new on both sides,
 * and "create both" duplicates the course. The name is the one signal left, so
 * it is used — and only when it is unambiguous on both sides, because a name
 * shared by two modules says nothing about which is which.
 *
 * A pairing is not an adoption on its own. When both sides of a paired module
 * hold items, the run refuses (see `collision`); when one side is empty, the
 * pairing is what stops a second copy of the module being created beside the
 * one that is already there.
 */
function pairUnbasedModules(unbasedLocal, unclaimedCanvas) {
  const nameOf = (module) => module.name || module.folder;
  const { pairs } = pairByKeys(unbasedLocal, unclaimedCanvas, [
    (module) => exactName(nameOf(module)),
    (module) => comparableName(nameOf(module)),
  ]);
  return new Map(pairs.map(([local, canvas]) => [local.folder, canvas]));
}

/**
 * Whether a module entry of the state names a Canvas module.
 *
 * One without an id is a folder an item was moved into before any push made its
 * module (`renamePaths` in `lib/sync/state.js`). It is a module still to
 * create, or to pair by name with one Canvas has, exactly like a folder the
 * state does not hold at all, and never one that was deleted on Canvas.
 */
function isLinked(baseModule) {
  return baseModule != null && baseModule.canvasModuleId != null;
}

/**
 * One module seen from all three sides at once, which is the unit everything
 * below reasons about.
 */
function buildModuleContexts(base, localModules, canvasModules) {
  const canvasById = new Map();
  for (const module of canvasModules) {
    if (module.canvasModuleId != null) {
      canvasById.set(String(module.canvasModuleId), module);
    }
  }

  const claimedCanvas = new Set();
  const canvasForFolder = new Map();
  for (const [folder, entry] of base.modules) {
    if (entry.canvasModuleId == null) continue;
    const module = canvasById.get(String(entry.canvasModuleId));
    if (module && !claimedCanvas.has(module)) {
      claimedCanvas.add(module);
      canvasForFolder.set(folder, module);
    }
  }

  const localByFolder = new Map(localModules.map((m) => [m.folder, m]));
  const unbasedLocal = localModules.filter(
    (m) => !isLinked(base.modules.get(m.folder)),
  );
  const unclaimedCanvas = canvasModules.filter((m) => !claimedCanvas.has(m));
  for (const [folder, module] of pairUnbasedModules(
    unbasedLocal,
    unclaimedCanvas,
  )) {
    claimedCanvas.add(module);
    canvasForFolder.set(folder, module);
  }

  const contexts = [];
  const seen = new Set();
  const add = (folder, canvasModule) => {
    contexts.push({
      folder,
      baseModule: folder != null ? base.modules.get(folder) || null : null,
      localModule: folder != null ? localByFolder.get(folder) || null : null,
      canvasModule: canvasModule || null,
      canvasModuleId: canvasModule ? canvasModule.canvasModuleId : null,
      baseRows: [],
      baseOrder: [],
      collided: false,
      remoteChanges: false,
      localChanges: false,
      localDirty: false,
      coveredOrphans: [],
      // Items whose Canvas content could not be read, and the last answer of
      // `outOfSight` for a row here: each keeps the module from a prune.
      unknownContent: [],
      outOfSight: null,
      // Where the files of rows without one were found, too deep to sync.
      heldBelow: [],
      // Items of a folder whose module Canvas no longer has, alive in another.
      liveElsewhere: [],
      // What one side has in a module the other deleted, and the other never
      // had, with what this run does about it (`weighUnseen`).
      unseen: [],
      made: false,
      heldCreates: null,
      // The files without a wrapper and the text headers a local prune would
      // take, held back until the items that stay are known, and what it does
      // take (`planFileDeletes`, `planHeaderDeletes`).
      heldFileDeletes: [],
      heldHeaderDeletes: [],
      localDeletes: new Set(),
      heldFolderDelete: null,
      // The rows whose Canvas item this run deletes.
      prunedRows: new Set(),
      // The rows whose item is gone on both sides. Each is dropped, or taken
      // over by a new item at the same path (`planNewItems`).
      droppedRows: new Set(),
      // Filled on first use by `localPredecessors`.
      localPredecessors: null,
      // The moves and placements `planKnownItem` holds back until
      // `planNewItems` knows the sequence the module ends in.
      heldPlacements: [],
      // The text headers whose folder this run puts back, by its path
      // (`restoreFolders`).
      restored: new Map(),
      // The writes that adopt a pair, for `placeAdopted`.
      adoptions: [],
    });
    if (folder != null) seen.add(folder);
  };

  // Local order first: it is the author's own view of their course, and the
  // report reads better for following it.
  for (const module of localModules) {
    if (seen.has(module.folder)) continue;
    add(module.folder, canvasForFolder.get(module.folder));
  }
  for (const folder of base.modules.keys()) {
    if (seen.has(folder)) continue;
    add(folder, canvasForFolder.get(folder));
  }
  for (const module of canvasModules) {
    if (claimedCanvas.has(module)) continue;
    const suggested = module.suggestedFolder;
    add(suggested && !seen.has(suggested) ? suggested : null, module);
  }

  return contexts;
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

function emptyReport() {
  return {
    actions: [],
    conflicts: [],
    skipped: [],
    adopted: [],
    orphans: { canvas: [], local: [] },
    decisions: [],
    unrecognised: [],
    nothingBehind: [],
    // The items whose create is made again after one that got no answer
    // (`createAfterLost`).
    madeAnyway: [],
    ordering: [],
    pending: { conflicts: [], order: [], renames: [], losses: [], outside: [] },
    collision: null,
    withheld: [],
    unsettled: [],
    unpublished: [],
    sharedFiles: [],
  };
}

/**
 * Emit an action, unless the policy forbids writing to that side — in which
 * case the fact is recorded in `withheld` rather than lost.
 *
 * @returns {boolean} Whether the action was emitted, so the caller can mark its
 *   report entry as applied or not.
 */
function emit(ctx, action) {
  const side = ACTION_SIDES[action.type];
  const allowed =
    side === 'base'
      ? ctx.policy.write.canvas || ctx.policy.write.local
      : ctx.policy.write[side];

  if (!allowed) {
    ctx.report.withheld.push({ ...action, side, reason: 'write-policy' });
    return false;
  }
  ctx.report.actions.push(action);
  return true;
}

// ---------------------------------------------------------------------------
// Conflict resolution
// ---------------------------------------------------------------------------

/**
 * Who wins when both sides of one item changed.
 *
 * `'newest'` compares the local file's mtime against Canvas's `updated_at`, or
 * against the Canvas file's `modified_at` for a `file` item (`canvasTimestamp`
 * in `lib/sync/fingerprint.js` says why). A missing or unparseable timestamp
 * means **local wins**: Canvas has not proved it is newer, and of the two
 * possible mistakes, pushing over a remote edit is the one git can undo. A tie
 * goes to local for the same reason.
 *
 * `untimedReason` is for a caller whose Canvas side was never timed at all, as
 * opposed to one whose timestamp Canvas failed to supply. The outcome is the
 * same local win; the explanation is not, and a caller with nothing to compare
 * must not tell the author their Canvas course returned bad data.
 *
 * @param {string} [untimedReason] Replaces the missing-`updated_at` reason, for
 *   a conflict whose Canvas side carries no timestamp to compare — the module
 *   name in `planModuleMetadata`, and the four types in `UNTIMED_ITEM_REASONS`.
 * @returns {{winner: 'local'|'canvas'|null, reason: string, pending: boolean, skipped: boolean}}
 */
function resolveConflict(
  ctx,
  key,
  localMtimeMs,
  canvasUpdatedAt,
  untimedReason,
) {
  const answer = ctx.policy.resolved.conflicts[key];
  if (answer === 'local' || answer === 'canvas') {
    return {
      winner: answer,
      reason: 'answered',
      pending: false,
      skipped: false,
    };
  }
  if (answer === 'skip') {
    return { winner: null, reason: 'answered', pending: false, skipped: true };
  }

  if (ctx.policy.conflict === 'local' || ctx.policy.conflict === 'canvas') {
    return {
      winner: ctx.policy.conflict,
      reason: `policy ${ctx.policy.conflict}`,
      pending: false,
      skipped: false,
    };
  }
  if (ctx.policy.conflict === 'ask') {
    return {
      winner: null,
      reason: 'awaiting an answer',
      pending: true,
      skipped: false,
    };
  }

  const canvasMs = canvasUpdatedAt == null ? NaN : Date.parse(canvasUpdatedAt);
  if (Number.isNaN(canvasMs)) {
    return {
      winner: 'local',
      reason:
        untimedReason ??
        'newest: Canvas gave no usable timestamp, so it cannot prove it is newer',
      pending: false,
      skipped: false,
    };
  }
  if (localMtimeMs == null) {
    return {
      winner: 'canvas',
      reason: 'newest: the local file gave no usable mtime',
      pending: false,
      skipped: false,
    };
  }
  if (canvasMs > localMtimeMs) {
    return {
      winner: 'canvas',
      reason: 'newest: Canvas',
      pending: false,
      skipped: false,
    };
  }
  return {
    winner: 'local',
    reason: 'newest: local',
    pending: false,
    skipped: false,
  };
}

/**
 * Why `newest` could not time an item of this type, for the types whose module
 * item is the whole of what syncs.
 *
 * `gather` records no `canvasUpdatedAt` for any of them — its `REFERENCE_TYPES`
 * branch returns the module item and asks Canvas nothing further — so every one
 * of them lands in `resolveConflict`'s untimed branch and would otherwise be
 * told "Canvas gave no usable timestamp". That sentence says Canvas failed to
 * supply something it holds, and it is false for all four. It stays exactly
 * right for `page`, `assignment`, `discussion` and `file`, where Canvas really
 * did return an `updated_at` (a `modified_at`, for a file) this run could not
 * read, and those types find nothing here on purpose.
 *
 * One fact underneath all four: **Canvas keeps no timestamp on a module item**,
 * and a module item is the whole of what these four types sync. Nothing here
 * describes a fetch that was skipped, and no wording may suggest one — an author
 * sent looking for a flag that would settle the conflict is as badly served as
 * one sent looking for a Canvas fault.
 *
 * Two shapes all the same, because *what* is untimed differs and the sentence
 * has to name it:
 *
 * - **The item is the thing.** A text header points at nothing at all and an
 *   external URL points out of Canvas, so the item is the whole object and it
 *   is the object that carries no timestamp. Structural, the way a module name
 *   is in `planModuleMetadata` — with one difference that keeps the wording
 *   apart from that one's: an item has a real local mtime (`_category_.json`
 *   for a header, the file for a link), so the absence is on the Canvas side
 *   alone and "on either side" would be untrue here.
 * - **The item is a place, and the place is what is untimed.** A quiz and an
 *   LTI tool are pointed at rather than held, so what syncs is the module item
 *   pointing there and the reason names that rather than the thing pointed at.
 *   Fetching the thing pointed at would settle nothing, and two separate facts
 *   say so. A Classic Quiz object carries no `updated_at` or `created_at` at
 *   all, so "never reads a quiz's timestamp" would invent one. A
 *   `ContextExternalTool` does carry both, but they time the *installation* —
 *   frequently account-level and shared across every course using it — while
 *   every field in this conflict is read off the module item:
 *   `CANVAS_FINGERPRINT_FIELDS.external_tool` is `title`, `indent`,
 *   `external_url` and `new_tab`, and `FIELD_SPECS` marks all four
 *   `from: 'item'` (`lib/sync/fingerprint.js`).
 *
 * Keyed by `canvas_type`. `REFERENCE_TYPES` in `lib/sync/fingerprint.js` is the
 * authority on which types belong here, and the test suite walks that set so a
 * fifth one cannot arrive without a sentence of its own.
 *
 * A `Map` rather than an object literal, because the key is read straight off a
 * base row and `.canvas-sync.json` is a committed file an author can edit by
 * hand: a `canvas_type` of `constructor` looks up an inherited function on a
 * plain object, and this value goes into a line of the report.
 */
const UNTIMED_ITEM_REASONS = new Map([
  [
    'sub_header',
    'newest: Canvas keeps no timestamp on a text header, so it cannot prove ' +
      'it is newer',
  ],
  [
    'external_url',
    'newest: Canvas keeps no timestamp on an external URL, so it cannot ' +
      'prove it is newer',
  ],
  [
    'quiz',
    'newest: a quiz syncs as its place in the module, and Canvas keeps no ' +
      'timestamp on that, so it cannot prove it is newer',
  ],
  [
    'external_tool',
    'newest: an LTI tool syncs as its place in the module, and Canvas keeps ' +
      'no timestamp on that, so it cannot prove it is newer',
  ],
]);

/**
 * Whether this run would really carry out an action of this type, which is the
 * question every refusal below has to ask before it records one.
 *
 * A skip means "this run wanted to do something and would not": it carries a
 * remedy, and it fails the run. Under a pinned direction `emit` suppresses
 * every write to the other side regardless, so a skip recorded for one of those
 * tells the author to repair a write the command was never going to make, and
 * fails the run over it. Those belong in `withheld`, which is where `emit` puts
 * them once the refusal declines to intervene.
 *
 * Named once rather than repeated, because repeating it is how it went missing:
 * the rule arrived with `guardDirty`, and the two other refusals that name a
 * concrete action — the type-changed one below and the module-level twin of
 * `guardDirty` in `planModuleOrphan` — each went without it. A refusal whose
 * `action` is null is a different thing and must not use this: nothing was
 * going to be emitted on either side, so there is nothing for `withheld` to
 * receive and the skip is the only place the fact can live.
 */
function writeLands(ctx, actionType) {
  const side = ACTION_SIDES[actionType];
  return !side || ctx.policy.write[side] === true;
}

/**
 * Whether this run writes to neither side, which is `status` and nothing else.
 *
 * The companion to `writeLands`, and deliberately narrow. `writeLands` answers
 * "would this run really do it", which is the right question for a refusal that
 * protects a write. It is the wrong one for a refusal that describes the Canvas
 * course rather than this run's writes: `status` makes no writes at all, so
 * `writeLands` is false for every one of them, and a run whose only output is a
 * report would then have to leave the fact out of the report. Preview or not, a
 * `sync` over this course refuses — and saying so is the whole of what `status`
 * is for.
 *
 * Not a general licence to record every skip under `status`. `guardDirty` and
 * the module-level twin of it stay gated on `writeLands`, because "committing
 * this file would let the write through" is a claim about a write, and `status`
 * makes none.
 */
function writesNothing(ctx) {
  return ctx.policy.write.canvas !== true && ctx.policy.write.local !== true;
}

/**
 * The refusal that protects a local file whose current contents exist nowhere
 * else.
 *
 * Git is the undo for this whole system, so a write onto a file with
 * uncommitted changes destroys the only copy of them. It applies to every write
 * into the working tree, including one the author's own conflict answer asked
 * for, and never to a write to Canvas — Canvas is not where the undo lives.
 *
 * **A write the policy already forbids is not guarded, it is withheld** — see
 * `writeLands`.
 */
function guardDirty(ctx, localItem, action, what) {
  if (!localItem || !localItem.dirty) return false;
  if (!writeLands(ctx, action.type)) return false;
  ctx.report.skipped.push({
    kind: 'item',
    reason: reasonFor(localItem.ignored),
    moduleFolder: localItem.folder,
    itemPath: localItem.itemPath,
    action: action.type,
    remedy: localItem.ignored
      ? `git ignores ${localItem.itemPath}, or files in it, and holds no copy; ` +
        `${what} would be the only one gone. ${IGNORED_WAY_OUT}`
      : `${localItem.itemPath} has uncommitted changes; ${what} would be the ` +
        'only copy of them gone. Commit or stash the file, then run sync again.',
  });
  return true;
}

/**
 * The question a write to a local file waits for when the Canvas version holds
 * something markdown cannot (`losses`, from `convertHtml`): the file would be
 * written without it, and the next push of that file would take it off Canvas.
 *
 * Only for a file that is there. One that is new here loses nothing it had, and
 * a question for each page would make the first pull of a course built in
 * Canvas an interrogation; its action carries the losses, and the report names
 * them. And not for a file whose text the write leaves as it is (`keepsText`):
 * another title on Canvas for a page with a `<picture>` takes nothing out of
 * the file.
 *
 * @returns {boolean} Whether the write is held back, parked in
 *   `pending.losses` until there is an answer and skipped once that is no.
 */
function guardLosses(ctx, action, canvasItem, { markup }) {
  const { losses } = canvasItem;
  if (losses.length === 0 || !writeLands(ctx, action.type)) return false;
  if (action.keepsText) return false;
  const answer = ctx.policy.resolved.losses[action.itemPath];
  if (answer === true) return false;
  const entry = { moduleFolder: action.folder, itemPath: action.itemPath };
  if (answer === undefined) {
    ctx.report.pending.losses.push({ ...entry, losses, markup });
    return true;
  }
  const { holds, here } = lossesSaid(losses, markup);
  ctx.report.skipped.push({
    ...entry,
    kind: 'item',
    reason: 'would-lose-html',
    action: action.type,
    remedy: here
      ? `${holds}. ${here}, so nothing is written over it. Make the change that ` +
        'somebody made on Canvas in the file by hand and push it, or run this ' +
        'again in a terminal and answer yes to write the file without.'
      : `${holds}, so nothing is written over the file. Run it again in a ` +
        'terminal and answer yes to write the file without, or change the page ' +
        'on Canvas.',
  });
  return true;
}

/** What an action that writes a Canvas body here carries for the report. */
function lossesOf(canvasItem) {
  return canvasItem.losses.length > 0 ? { losses: canvasItem.losses } : {};
}

/**
 * The same refusal for the one file `update-local-module` writes.
 *
 * That action rewrites `<folder>/_category_.json` and nothing else, so it is
 * that file the question has to be about — not the folder. The module-level
 * flag beside it is deliberately not used here: `gitDirtyPaths` adds every
 * ancestor of a dirty path, so a folder reads dirty for one uncommitted lesson
 * anywhere under it, and a guard resting on that would refuse to relabel any
 * module the author happens to be working in. The narrow flag is `gatherLocal`'s
 * `categoryDirty`, which asks about the file by name.
 *
 * `writeLands` for the reason it exists: under `push` the action is withheld
 * rather than emitted, so a skip here would tell the author to repair a write
 * the command was never going to make, and fail the run over it.
 */
function guardCategoryDirty(ctx, folder, localModule, actionType) {
  if (!localModule || !localModule.categoryDirty) return false;
  if (!writeLands(ctx, actionType)) return false;
  ctx.report.skipped.push({
    kind: 'module',
    reason: reasonFor(localModule.categoryIgnored),
    moduleFolder: folder,
    action: actionType,
    remedy: localModule.categoryIgnored
      ? `git ignores ${folder}/_category_.json and holds no copy, and the ` +
        `Canvas name is written into it. ${IGNORED_WAY_OUT}`
      : `${folder}/_category_.json has uncommitted changes, and the Canvas name ` +
        'is written into it; that would be the only copy of them gone. Commit ' +
        'or stash the file, then run again.',
  });
  return true;
}

/**
 * Which refusal, if any, was recorded while a conflict's winning write was
 * being planned.
 *
 * A conflict entry's `applied: false` has two unrelated causes behind it, and
 * the report has to tell them apart. Either the policy pinned the direction and
 * `emit` withheld the write — in which case "run `npx coursewright sync` to settle
 * it" is exactly right, because sync writes to both sides — or a guard refused
 * it, in which case that advice is the one thing that cannot help: sync meets
 * the same guard and refuses again. The guard has already written the real
 * remedy into `skipped`, so the conflict line's job is to point at it rather
 * than contradict it two lines further down the same section.
 *
 * Read off the skip list rather than threaded back through the planners,
 * because every refusal on that path already records one and returns:
 * `guardDirty`, `guardCategoryDirty`, and the type-changed refusal inside
 * `planCanvasUpdate`. A fourth gets this without being told.
 *
 * @param {object} ctx
 * @param {number} mark - `ctx.report.skipped.length` before the write was
 *   planned.
 * @returns {string|null} The `reason` of the refusal, or null if there was none.
 */
function refusalSince(ctx, mark) {
  const recorded = ctx.report.skipped.slice(mark);
  return recorded.length > 0 ? recorded[recorded.length - 1].reason : null;
}

// ---------------------------------------------------------------------------
// Item planning
// ---------------------------------------------------------------------------

/**
 * Whether a side moved since the last sync, with every unknown resolved the
 * same way: **towards local being the truth.**
 *
 * A base row with no `local_hash` reads as changed locally, so the item is
 * pushed and the fingerprint recorded — which is what makes a row repaired by
 * hand, to adopt an existing Canvas object, do something. A base row with no
 * `canvas_hash`, or a Canvas item whose fingerprint could not be computed,
 * reads as *unchanged* remotely, because an unknown must never be grounds for
 * overwriting a local file. Both unknowns therefore point the same way: towards
 * the side git can undo.
 */
function hasLocalChanged(row, localItem) {
  if (!localItem || localItem.localHash == null) return false;
  if (row.local_hash == null) return true;
  return (
    localItem.localHash !== row.local_hash &&
    !localItem.earlierHashes.includes(row.local_hash)
  );
}

function hasCanvasChanged(row, canvasItem) {
  if (!canvasItem || canvasItem.canvasHash == null) return false;
  if (row.canvas_hash == null) return false;
  return (
    canvasItem.canvasHash !== row.canvas_hash &&
    !canvasItem.earlierHashes.canvas.includes(row.canvas_hash)
  );
}

/**
 * **Migration bridge, added in 1.5.2, and it goes with `legacyFileFingerprint`
 * in `lib/sync/fingerprint.js`.** Whether a file item's row was recorded under
 * the 1.5.1 formula and Canvas still holds exactly what it described.
 *
 * Such a row differs from the live `canvasHash` only because the formula
 * changed, so `hasCanvasChanged` answers true about a file nobody touched. The
 * caller reads it as unchanged instead and has `planHashRefresh` record the new
 * hash. A row recorded on 1.5.2 or later never matches, because the two
 * formulas hash different payloads.
 */
function isLegacyFileHash(row, canvasItem) {
  return (
    row.canvas_type === 'file' &&
    canvasItem != null &&
    canvasItem.canvasType === 'file' &&
    canvasItem.canvasHash != null &&
    canvasItem.legacyCanvasHash != null &&
    row.canvas_hash != null &&
    row.canvas_hash === canvasItem.legacyCanvasHash
  );
}

/**
 * Whether Canvas holds the same words, settings and names as at the last sync,
 * in other HTML. That is what a page opened in Canvas's editor and saved
 * without a change looks like (`canvasMarkdownFingerprint` in
 * `lib/sync/fingerprint.js`), and it is no change: a pull would write the file
 * that is there, and an edit made here conflicts with nothing.
 *
 * A row without the hash answers false, and so does one a pull recorded as
 * incomplete, whose page has to read as changed for its download to be tried
 * again.
 */
function isSameMarkdown(row, canvasItem) {
  return (
    canvasItem != null &&
    canvasItem.canvasMarkdownHash != null &&
    row.canvas_hash != null &&
    !isIncompleteHash(row.canvas_hash) &&
    [
      canvasItem.canvasMarkdownHash,
      ...canvasItem.earlierHashes.markdown,
    ].includes(row.canvas_markdown_hash)
  );
}

/**
 * Whether Canvas holds what a push of the file would send, while the row does
 * not say so: a run died once Canvas had carried out its write and before the sync
 * state was saved. The gather compares the two (`noteAlreadySent` in
 * `lib/sync/apply.js`); here the answer counts for the file it was made with.
 */
function isAlreadySent(localItem, canvasItem) {
  return (
    localItem?.localHash != null &&
    canvasItem?.holdsLocalHash === localItem.localHash
  );
}

/**
 * Whether a row that reads as unchanged on Canvas holds fingerprints that are
 * not the live ones: the hash of a file under the 1.5.1 formula, one an earlier
 * release took over other fields, the hash of a body before Canvas's editor
 * rewrote it, or no markdown hash, or one an older converter made.
 *
 * Or a page that moved without changing, as one does when it is published. Its
 * `updated_at` is what tells the gather that it need not read the page, so one
 * left behind would cost a request at every run from here on.
 */
function hasStaleHashes(row, canvasItem) {
  if (canvasItem.canvasHash == null || row.canvas_hash == null) return false;
  return (
    canvasItem.canvasHash !== row.canvas_hash ||
    (canvasItem.canvasType === 'page' &&
      canvasItem.canvasUpdatedAt != null &&
      row.canvas_updated_at != null &&
      canvasItem.canvasUpdatedAt !== row.canvas_updated_at) ||
    (canvasItem.canvasMarkdownHash != null &&
      canvasItem.canvasMarkdownHash !== row.canvas_markdown_hash)
  );
}

/**
 * Record a Canvas item's live fingerprints on a row that is unchanged there
 * (`hasStaleHashes`), and touch nothing else.
 *
 * Bookkeeping on the `base` side, so `emit` lets it through under `sync`,
 * `push` and `pull` alike and withholds it only under `status`, and the report
 * never counts it: nothing changed on either side, and a run that said "1 row
 * refreshed" for every item would read as one that did something.
 *
 * `recordedHash` is what the row held when this run read it. The executor writes
 * only while the row still holds it, so an upload or a pull that records the
 * row later in the same run, or a module delete that removes it, wins.
 */
function planHashRefresh(ctx, mc, itemPath, row, canvasItem, sent = {}) {
  emit(ctx, {
    type: 'refresh-base-hash',
    folder: mc.folder,
    itemPath,
    recordedHash: row.canvas_hash,
    canvasHash: canvasItem.canvasHash,
    ...(canvasItem.canvasMarkdownHash != null
      ? { canvasMarkdownHash: canvasItem.canvasMarkdownHash }
      : {}),
    canvasUpdatedAt: canvasItem.canvasUpdatedAt,
    ...sent,
  });
}

/**
 * Record an item that Canvas already has as it is here (`isAlreadySent`), and
 * answer with the row as that leaves it: both fingerprints, and the title and
 * the indent Canvas has. A title or an indent that did not get there yet is a
 * change of the file still, and the next question sees it.
 */
function planTakenAsSent(ctx, mc, itemPath, row, localItem, canvasItem) {
  const { indent } = canvasItem;
  const title = canvasItem.title ?? row.title;
  // The run ended before its second pass, so the item still has to be sent.
  const relink = canvasItem.hasLinksToCome;
  planHashRefresh(ctx, mc, itemPath, row, canvasItem, {
    sent: { localHash: localItem.localHash, title, indent, relink },
  });
  return { ...row, title, indent, relink };
}

/**
 * Record a file's live `local_hash` on a row that holds the one an earlier
 * release took of the same file (`earlierHashes`). `planHashRefresh`, for the
 * other side.
 */
function planLocalHashRefresh(ctx, mc, itemPath, row, localItem) {
  if (!localItem.earlierHashes.includes(row.local_hash)) return;
  emit(ctx, {
    type: 'refresh-base-hash',
    folder: mc.folder,
    itemPath,
    recordedLocalHash: row.local_hash,
    localHash: localItem.localHash,
  });
}

/**
 * Whether the item's title moved on the local side, which no hash can answer.
 *
 * A title comes from frontmatter `title:` or, failing that, from the filename
 * (`displayTitle` in `lib/convert/course-scanner.js`). Only the first of those
 * is inside `local_hash`. Renaming a file whose title is derived from its name
 * therefore moves the title and not the fingerprint, and the three shapes that
 * take that route are a bare binary, a `file` wrapper, and a markdown item
 * carrying no `title:`. Creating the Canvas object for an item writes one
 * (`writeTitleIfAbsent` in `lib/sync/apply.js`), and so does adopting an
 * existing one (`writeAdoptedTitle`, from the update handler), so the third
 * shape is an item neither has reached yet — or one whose frontmatter that
 * write had to leave alone.
 *
 * **Putting the title into `local_hash` instead is not the fix, and would break
 * the case it is meant to serve.** Rename detection pairs a vanished path with
 * a new one by that hash (`lib/sync/rename-detect.js`), so a hash that moved for
 * a rename alone turns every re-key into a delete plus a create — and it would
 * move the fingerprint of every item in every existing state file besides.
 *
 * The comparison is against the base row rather than against the live Canvas
 * title, for the reason every other comparison here is: the question is "did my
 * side move since the last sync", and the row is the only thing that records
 * where it was. A Canvas-side rename needs no help from this — `title` is in
 * `CANVAS_FINGERPRINT_FIELDS` for every type, so it already reads as a remote
 * change.
 *
 * **A row that records no title concludes nothing.** Reading that silence as
 * "the title changed" would plan an update for every item in the course on the
 * first run after an upgrade, and for the three authored types that update
 * rewrites the Canvas object. The row gains a title the next time anything else
 * about the item is written, and the question is asked again then.
 */
function hasTitleChanged(row, localItem) {
  if (!localItem || localItem.title == null) return false;
  if (row.title == null) return false;
  return String(localItem.title) !== String(row.title);
}

/**
 * Whether the item's indent moved on the local side, which no hash covers
 * either.
 *
 * An indent is not authored, it is read off the item's own path: a file sitting
 * directly in a module folder is indent 0, a file inside a subfolder of one is
 * indent 1, and that is the whole rule (`scanSubfolderItems` in
 * `lib/convert/course-scanner.js`). So dragging `01-intro/03-notes.md` into
 * `01-intro/theory/` without renaming it moves the indent and nothing else. The
 * bytes are the same, so `local_hash` does not move; the basename is the same,
 * so the derived title does not move and `hasTitleChanged` above does not fire.
 * The re-key lands, the text header for the subfolder is created, and the page
 * keeps indent 0 — sitting beside the header it now belongs under instead of
 * beneath it.
 *
 * A move that also crossed modules is a different action and already had one:
 * `move-canvas-item` is emitted above and sends the new indent itself. This is
 * the same-module case, which nothing reached.
 *
 * **The comparison is against the base row, and reading the base indent off the
 * live Canvas item instead does not work.** It looks as though it should:
 * `indent` is in `COMMON_FIELDS` of the Canvas fingerprint, so within this
 * branch `!canvasChanged` ought to prove `canvasItem.indent` is the indent the
 * last sync left there. It proves neither half of that.
 *
 * - `hasCanvasChanged` answers false for a row holding no `canvas_hash` at all,
 *   so "Canvas is where I left it" and "nothing recorded where I left it" are
 *   one answer there — the distinction this whole file is built on collapses.
 * - Worse, on the commonest type the answer is true by construction. A page
 *   whose `updated_at` and title still match its row is never fetched again:
 *   `fingerprintCanvasItem` copies `row.canvas_hash` onto the live item
 *   verbatim (`lib/sync/gather.js`), while the `indent` beside it is read live
 *   off the module item every time. `canvasItem.canvasHash === row.canvas_hash`
 *   is then guaranteed and says nothing whatever about the indent it was
 *   supposed to vouch for. That file names this gap in so many words.
 *
 * **A row that records no indent concludes nothing**, for the reason the title
 * gives above: a state file written before this holds none, and reading that
 * silence as "the indent moved" would plan an update for every item in every
 * course on the first run after an upgrade. The row gains one the next time
 * anything about the item is written, and the question is asked again then.
 *
 * The local side cannot be silent in the same way and is not guarded for it:
 * `normaliseLocalItem` reads an absent indent as 0, which is exactly what an
 * item at the top of its module has.
 */
function hasIndentChanged(row, localItem) {
  if (!localItem || row.indent == null) return false;
  return Number(localItem.indent ?? 0) !== Number(row.indent);
}

/**
 * The three types whose Canvas object has a body, and so the only three that
 * can embed a binary at all. A quiz, a text header and the two link types are
 * module items pointing at something; there is no markdown of theirs to render
 * and no upload to make. A `file` wrapper is markdown, but push sends the
 * binary its `file_ref` names and never the stub, so an image written into that
 * stub reaches nothing — and planning an update for one would be a decision the
 * executor cannot carry out, which is the invariant `lib/sync/fingerprint.js`
 * opens with: the item would report as changed on every run for ever.
 */
const EMBEDDING_TYPES = new Set(['page', 'assignment', 'discussion']);

/**
 * Whether a binary this item embeds was edited in place, which the item's own
 * hash cannot answer either.
 *
 * Open `_files/diagram.png`, redraw it, save, and the page around it is byte
 * for byte what it was: `local_hash` does not move, nothing is planned, and
 * Canvas goes on serving the old image. The upload itself was never the
 * problem — `uploadEmbeddedFiles` in `lib/sync/apply.js` compares the same two
 * hashes this does and re-uploads on a difference — but it runs inside
 * `writeContent`, which runs only when an `update-canvas-item` was planned
 * already. So a redrawn image went up when its page happened to be pushed for
 * some other reason, and never on its own. This is what plans that push.
 *
 * **The binary's hash must not join the page's `local_hash`**, which is what
 * `fileItemHash` does for a `file` wrapper and is right there and wrong here. A
 * wrapper *is* its binary — the stub is addressing, and the bytes are the whole
 * of what Canvas is sent. A page is not: its body is content in its own right,
 * the image is one thing inside it, and folding the two together would make an
 * image edit indistinguishable from a body edit. Canvas editing the body while
 * the author redraws the image would then read as both sides changing and put
 * the conflict machinery in front of an author who has nothing to choose
 * between. It would also move the fingerprint of every page in every state file
 * in existence, so the first run after the upgrade would rewrite the whole
 * course. The comparison belongs here, where it can be answered without moving
 * anything.
 *
 * **Three silences, and each one means "conclude nothing".**
 *
 * - **No hash map** — a gather that could not prove the tree whole, a `local`
 *   that predates this, or a hand-built one in a test. `plan` resolves all
 *   three to null before anything here runs.
 * - **`embeds` absent on the item** — the gather could not read that item, so
 *   what it points at is unknown. This is `complete`'s per-item half, and it is
 *   the precise form of it: the flag is about the tree, this is about the one
 *   item whose answer is actually being used.
 * - **A `null` hash, or a `state.files` row with no `sha256`** — the binary
 *   could not be read, or the state never recorded what it was. Neither is
 *   evidence that anything moved, and `uploadEmbeddedFiles` skips both too, so
 *   claiming a change here would plan a push the run cannot honour.
 *
 * **A row missing altogether, for a binary that is there, is a change.** It
 * used to be a fourth silence, on the reasoning that the next push of the page
 * for some other reason would repair it. Nothing else ever moved, though, for
 * the cases that leave it: an image the author added to `_files/` after the
 * page that embeds it was pushed, or an upload that failed halfway, left the
 * page on Canvas with a dead relative link until somebody happened to edit the
 * text. Since `uploadEmbeddedFiles` uploads any referenced binary with no row
 * and records one, the push this plans is the repair, and the next run finds
 * the row and plans nothing. Two kinds of reference never get a row however
 * often they are pushed, and both arrive here as a `null` hash, so they stay
 * silent rather than plan a push every run: a binary that is not there (or not
 * a file), and one that resolves outside `course/`, which the gather does not
 * hash at all (`embeddedBinaryHash`) because the upload refuses it. A file a
 * pull downloaded from another course's URL has no row on purpose
 * (`downloadReferencedFiles`), and this plans the push that uploads it into
 * this course, which is the repair that comment promises; that upload records
 * the row, so it happens once.
 */
function hasEmbeddedBinaryChanged(ctx, row, localItem) {
  if (!EMBEDDING_TYPES.has(row.canvas_type)) return false;
  if (!ctx.embeddedHashes || !localItem || !Array.isArray(localItem.embeds)) {
    return false;
  }
  // A run before this one followed the move, or uploaded a file the item names,
  // and did not push the item, or ended before it came back for its links.
  if (row.relink === true) return true;
  const shown = fileShownBefore(ctx, localItem.itemPath);
  for (const ref of localItem.embeds) {
    const now = ctx.embeddedHashes.get(ref);
    if (now == null) continue;
    const recorded = ctx.baseFiles[ref];
    if (!recorded) return true;
    if (shown && String(shown(ref)) !== String(recorded.canvas_file_id)) {
      return true;
    }
    if (recorded.sha256 == null) continue;
    if (recorded.sha256 !== now) return true;
  }
  return false;
}

/**
 * Have the re-keying of an item that moved without a command say so where its
 * links lead to other Canvas files than its body on Canvas names
 * (`fileShownBefore`): `relink` on the action, which the executor writes on the
 * row. The move is in the state after this run, whatever the run is, and only
 * a push of the item sends the body. A pull, a run for the module the item
 * left and a push that fails would otherwise leave a page that no later run
 * knows to be showing the files of the folder it came from.
 */
function noteRelinks(ctx, localItems) {
  for (const localItem of localItems) {
    const rekey = ctx.rekeyOf.get(localItem.itemPath);
    const row = ctx.baseRows.get(localItem.itemPath)?.row;
    if (!rekey || !row || !EMBEDDING_TYPES.has(row.canvas_type)) continue;
    if (!Array.isArray(localItem.embeds)) continue;
    const shown = fileShownBefore(ctx, localItem.itemPath);
    const relink = localItem.embeds.some((ref) => {
      const recorded = ctx.baseFiles[ref];
      return (
        recorded != null &&
        String(shown(ref)) !== String(recorded.canvas_file_id)
      );
    });
    if (relink) rekey.relink = true;
  }
}

/**
 * Which Canvas file an item that moved without a command has shown until now for
 * a path it links to, or null for one that did not move. Its text is the same,
 * so the path it had led from the old folder as this one does from the new.
 *
 * Where a file of the same name stood there already, the item goes on to that
 * one, and nothing else about it changed: the text is the same and so may the
 * bytes be. Not pushed, it showed the file of the old folder on Canvas, and with
 * that whatever went over it later.
 */
function fileShownBefore(ctx, itemPath) {
  const from = ctx.movedFrom.get(itemPath);
  if (from === undefined) return null;
  const [there, here] = [from, itemPath].map(path.posix.dirname);
  return (ref) =>
    ctx.filesBefore[path.posix.join(there, path.posix.relative(here, ref))]
      ?.canvas_file_id;
}

/** The 1-based slot an item sits in within its module's local order. */
function localPositions(localModule) {
  const positions = new Map();
  if (!localModule) return positions;
  localModule.items.forEach((item, index) => {
    positions.set(item.itemPath, index + 1);
  });
  return positions;
}

/**
 * The paths before each one in a sequence, in sequence order, so the nearest
 * comes last.
 *
 * What a Canvas create or move carries instead of trusting its `position`.
 * Canvas never closes the gap a deleted module item leaves, so a module can sit
 * at 1, 2, 4, and an item sent to its local index lands one slot early for
 * every gap above it. The executor places the item one past the nearest of
 * these that Canvas holds (`canvasSlotAfter` in `lib/sync/apply.js`). Text
 * headers are in the list like any other item, because they are module items
 * too.
 *
 * @param {string[]} sequence - Item paths in the order the module should end in.
 * @returns {Map<string, string[]>}
 */
function predecessorsIn(sequence) {
  const predecessors = new Map();
  sequence.forEach((itemPath, index) => {
    predecessors.set(itemPath, sequence.slice(0, index));
  });
  return predecessors;
}

/** `predecessorsIn` over a module's local order, worked out once per module. */
function localPredecessors(mc, itemPath) {
  if (!mc.localModule) return [];
  if (!mc.localPredecessors) {
    mc.localPredecessors = predecessorsIn(
      mc.localModule.items.map((item) => item.itemPath),
    );
  }
  return mc.localPredecessors.get(itemPath) ?? [];
}

/**
 * Push the local file's content up to the Canvas object it is already tied to.
 *
 * `contentUnchanged` is a statement of fact rather than an instruction: the
 * planner proved `local_hash` did not move, so whatever this item would send is
 * byte for byte what Canvas was sent last time. Only the executor's `file`
 * branch acts on it, and only because that one branch is expensive and
 * destructive — Canvas keys an upload on the filename, so re-uploading a
 * renamed binary comes back with a *new* file id, and the cleanup then deletes
 * the file every student's existing link points at. The three authored types
 * are left to write their content as they always have: their title lives on the
 * object as well as on the module item (`content_title` in
 * `lib/sync/fingerprint.js`), and a module-item PUT alone would leave a page
 * called one thing in the module list and another on the page itself — which
 * the next pull would then read back over the author's file.
 */
function planCanvasUpdate(
  ctx,
  mc,
  itemPath,
  row,
  localItem,
  canvasItem,
  { contentUnchanged = false } = {},
) {
  const action = {
    type: 'update-canvas-item',
    folder: mc.folder,
    canvasModuleId: mc.canvasModuleId,
    itemPath,
    title: localItem.title,
    canvasType: row.canvas_type,
    canvasId: row.canvas_id ?? null,
    pageUrl: row.page_url ?? null,
    moduleItemId: canvasItem
      ? canvasItem.moduleItemId
      : (row.module_item_id ?? null),
    indent: localItem.indent,
    localHash: localItem.localHash,
    ...publishedAfterUpdate(row.published, localItem, canvasItem),
    ...(contentUnchanged ? { contentUnchanged: true } : {}),
  };

  const madeItemId = claimMadeItem(ctx, itemPath);
  if (madeItemId != null) action.madeItemId = madeItemId;

  const leaves = leavesChangedFile(ctx, row, localItem, canvasItem);
  if (leaves && writesCanvasOnly(ctx)) {
    if (leaves === 'locked') {
      delete action.publishedOnCanvas;
      action.takesLock = true;
    } else {
      action.publishedOnCanvas = false;
    }
    const { withheld } = ctx.report;
    ctx.report.withheld = withheld.filter(
      (each) =>
        each.type !== 'publish-local-item' || each.itemPath !== itemPath,
    );
  } else if (leaves === 'locked') {
    action.carriesLock = true;
  }
  // Open on Canvas against the file here, and nothing above says that the item
  // goes to another file. Whether it does is known once its binary is sent.
  if (
    writesCanvasOnly(ctx) &&
    row.canvas_type === 'file' &&
    localItem.binaryPath !== localItem.itemPath &&
    action.publishedOnCanvas === true &&
    publishedHere(localItem) === false
  ) {
    action.closesAnother = true;
  }
  if (!contentUnchanged && mayMeetLock(row, action)) {
    action.heedsLock = true;
    if (row.published === false && publishedHere(localItem) === true) {
      action.publishes = true;
    }
  }

  // The author changed `canvas_type` in frontmatter. Pushing a page's body into
  // an assignment is not an update, it is a different object — so this stops
  // and says so rather than writing content into the wrong shape.
  //
  // Only where the update is a write this run makes: under `pull` it is
  // withheld whatever the frontmatter says, and the refusal would then be
  // telling the author to repair a Canvas write pull does not make. Same rule
  // as `guardDirty`, and `emit` below records the fact in `withheld` instead.
  if (
    localItem.canvasType &&
    localItem.canvasType !== row.canvas_type &&
    writeLands(ctx, action.type)
  ) {
    ctx.report.skipped.push({
      kind: 'item',
      reason: 'type-changed',
      moduleFolder: mc.folder,
      itemPath,
      action: action.type,
      remedy:
        `${itemPath} is a ${row.canvas_type} on Canvas but its frontmatter now ` +
        `says ${localItem.canvasType}. Changing the type means a new Canvas ` +
        'object: delete the item and add it again, or put the original type back.',
    });
    return false;
  }

  return emit(ctx, action);
}

/**
 * Whether what changed about a file item in Canvas has no place in a file here:
 * the name of its file, or the title of an item without a wrapper. Its contents
 * are as they were where the date of the file is. The executor knows for sure,
 * once it has compared the bytes (`writeLocalItem`), and a preview has this.
 */
function changesNoFile(row, localItem, canvasItem) {
  if (canvasItem.canvasType !== 'file' || localItem.localHash == null) {
    return false;
  }
  const bare = localItem.binaryPath === localItem.itemPath;
  return (
    localItem.localHash === row.local_hash &&
    row.canvas_updated_at != null &&
    row.canvas_updated_at === canvasItem.canvasUpdatedAt &&
    (bare || String(localItem.title) === String(canvasItem.title))
  );
}

/**
 * Whether the text of an item on Canvas is the text of the file here, so that a
 * pull has only its frontmatter to write: a title or a setting changed there,
 * and no word (`noteAlreadySent` in `lib/sync/apply.js`, for the file it was
 * asked with). The text here then stays as its author wrote it, with the
 * comments that Canvas does not store.
 */
function hasTextHere(localItem, canvasItem) {
  return (
    localItem.localHash != null &&
    canvasItem.holdsLocalText === localItem.localHash
  );
}

/** Bring the local file in line with what Canvas holds. */
function planLocalUpdate(ctx, mc, itemPath, row, localItem, canvasItem) {
  const action = {
    type: 'update-local-item',
    folder: mc.folder,
    canvasModuleId: mc.canvasModuleId,
    itemPath,
    title: canvasItem.title,
    canvasType: canvasItem.canvasType,
    canvasId: canvasItem.canvasId,
    pageUrl: canvasItem.pageUrl,
    moduleItemId: canvasItem.moduleItemId,
    indent: canvasItem.indent,
    canvasHash: canvasItem.canvasHash,
    canvasMarkdownHash: canvasItem.canvasMarkdownHash,
    canvasUpdatedAt: canvasItem.canvasUpdatedAt,
    // The file as the gather read it. The executor compares the file on disk
    // with this just before it writes, and leaves a file that moved in between
    // alone: an edit saved after the read is one this plan never saw.
    readHash: localItem.localHash ?? null,
    // The text here stays where it is the text on Canvas, so nothing of it is
    // left out and there is nothing to ask (`guardLosses`).
    ...(!hasTextHere(localItem, canvasItem) && lossesOf(canvasItem)),
    ...(changesNoFile(row, localItem, canvasItem) && { sameHere: true }),
    ...(hasTextHere(localItem, canvasItem) && {
      keepsText: true,
      // The run that sent the text ended before its second pass.
      ...(canvasItem.hasLinksToCome && { linksToCome: true }),
    }),
  };
  if (
    guardDirty(ctx, localItem, action, 'writing the Canvas version over it') ||
    guardLosses(ctx, action, canvasItem, localItem)
  ) {
    return false;
  }
  return emit(ctx, action);
}

/**
 * The types whose module item points at an object a prune would delete, as
 * opposed to a reference, whose module item is all there is.
 */
const OBJECT_TYPES = new Set(['page', 'assignment', 'discussion', 'file']);

/**
 * Why a prune may remove only this module item and must leave the object
 * behind it, or null when nothing says so.
 *
 * Pruning a page, an assignment or a discussion deletes the object, which is
 * the documented `--prune-canvas` behaviour, and a module item is only a link
 * to it. When the same object is linked from another module item as well,
 * deleting it would take that placement with it: a page a colleague also put
 * in week 9, an assignment shared between two modules. So the gathered
 * placements are asked first, across the whole course, and another one turns
 * the delete into an unlink.
 *
 * A `file` item is asked the same question, because a second module item for
 * the same Canvas file is just as visible here. What this cannot see is a link
 * to the object from the body of a page this tool does not track, or from
 * anywhere outside a module: Canvas has no API that answers "what links here"
 * short of reading every body in the course. A module Canvas would not list is
 * the one gap this can name, so its existence is treated as a possible
 * placement: deleting on the strength of a course read only in part is the
 * guess the unreadable wall exists to refuse.
 *
 * Two rows pruned in one run that share one object each see the other's
 * placement and both unlink, which leaves the object in Canvas with no module
 * item. That is the cautious outcome, and the report says what happened.
 *
 * @returns {{modules: string[], unreadable: string[]}|null}
 */
function keptElsewhere(ctx, canvasItem) {
  if (!OBJECT_TYPES.has(canvasItem.canvasType)) return null;
  const others = new Set();
  for (const key of canvasItemKeys(canvasItem)) {
    if (key.startsWith('item:')) continue;
    for (const item of ctx.placements.get(key) || []) {
      if (item !== canvasItem) others.add(item);
    }
  }
  const modules = [
    ...new Set(
      [...others].map(
        (item) =>
          ctx.canvasModuleNames.get(String(item.canvasModuleId)) ??
          `module ${item.canvasModuleId}`,
      ),
    ),
  ];
  const unreadable = ctx.unreadableModuleNames;
  if (modules.length === 0 && unreadable.length === 0) return null;
  return { modules, unreadable };
}

/**
 * Whether a row names a Canvas object that has no module item of its own yet.
 *
 * Creating an item is two requests: the object (a page, an assignment, a
 * discussion, an uploaded file), then the module item that places it. The
 * executor records the object's id the moment the first one succeeds and saves
 * the state before it asks for the second (`createCanvasItem` in
 * `lib/sync/apply.js`), so a placement that fails leaves exactly this row: a
 * content id and no `module_item_id`. A row written by hand to adopt an object
 * (docs/frontmatter.md) has the same shape, and the same answer is right for
 * it.
 *
 * Matched to nothing, such a row used to read as "deleted on Canvas", which
 * leaves the object in Canvas unreachable and, the next time the file
 * changed, asks the author to recreate it, which would be a second copy.
 */
function awaitsPlacement(row) {
  return (
    row.module_item_id == null &&
    OBJECT_TYPES.has(row.canvas_type) &&
    (row.canvas_id != null || (row.canvas_type === 'page' && row.page_url))
  );
}

/**
 * Place the object a row already names, rather than creating a second one.
 *
 * The action is a `create-canvas-item` carrying the row's ids, which is what
 * tells the executor the object exists: it writes the file over that object
 * first, which also proves it is still there (a 404 recreates it, the stale-id
 * recovery every update has), and then creates the module item. Under `pull`
 * and `status` it is withheld like any Canvas write, and in no case is the row
 * an orphan, so no prune can reach the local file over it.
 *
 * Without a recorded publish state the object keeps the one it has, and the file
 * takes it over where the policy lets a file be written (`takePublished`): only
 * the answer to the request says what that state is.
 *
 * Held back rather than emitted, like a move: where it lands is the module's
 * ordering decision, and `planNewItems` gives it its slot once that is made.
 */
function planPlacement(ctx, mc, entry, localItem) {
  const { itemPath, row } = entry;
  mc.localChanges = true;
  mc.heldPlacements.push({
    type: 'create-canvas-item',
    folder: mc.folder,
    canvasModuleId: mc.canvasModuleId,
    itemPath,
    title: localItem.title,
    canvasType: row.canvas_type,
    canvasId: row.canvas_id ?? null,
    pageUrl: row.page_url ?? null,
    indent: localItem.indent,
    ...(row.published == null
      ? publishedOfExisting(ctx, localItem)
      : { published: publishedHere(localItem) ?? row.published }),
    placing: true,
  });
}

/**
 * Where the file of a row without one may be: in a folder nested too deep for
 * the scanner, which is a file the author moved and not one they deleted.
 *
 * Going by the content first and the name second, over the whole course, as a
 * move is made by hand. The content is a fact. The name is a guess, for a file
 * edited after it was moved, so it is held to two rules. A file with the
 * content of another row is that row's, whatever it is called: two modules may
 * each hold an `01-intro.md`, and one moved too deep must not keep the other,
 * deleted, from a prune. And of several files the nearest is taken, the one
 * under the row's own folder before one in its module before any other, so
 * that the report names the right one. What is left is a file of this name
 * that no row's content claims, which may still be another file. Holding a
 * delete back for it costs a prune the author can still have: the reason says
 * that the name is all it went by. A subfolder dragged into another one is
 * looked up by its own name, since a folder has no content to go by.
 *
 * @returns {{path: string, by: 'content'|'name'}|null} The path it has there
 *   now and what found it, or null.
 */
function belowSkippedFolder(ctx, { itemPath, row }) {
  const name = basenameOf(itemPath);
  const named = ({ path }) => basenameOf(path) === name;
  const near = [`${dirOf(itemPath)}/`, `${folderOf(itemPath)}/`];
  const nearest = (candidates) =>
    near
      .map((prefix) => candidates.find(({ path }) => path.startsWith(prefix)))
      .find(Boolean) ||
    candidates[0] ||
    null;

  if (row.canvas_type === 'sub_header') {
    const folder = nearest(ctx.skippedFolders.filter(named));
    return folder ? { path: folder.path, by: 'name' } : null;
  }
  const files = ctx.skippedFolders.flatMap((folder) => folder.files);
  const same = nearest(
    files.filter(({ hash }) => hash != null && hash === row.local_hash),
  );
  if (same) return { path: same.path, by: 'content' };
  const alike = nearest(
    files.filter(
      (file) =>
        named(file) && !(file.hash != null && ctx.rowHashes.has(file.hash)),
    ),
  );
  return alike ? { path: alike.path, by: 'name' } : null;
}

/**
 * Where a row's Canvas item may be, when no module this run read holds it.
 *
 * Absent from every module that was read is not gone while a module was not:
 * an item dragged into that one in Canvas looks the same. `found` is whether
 * the item is known to be there, which it is when Canvas listed the module and
 * failed on something in it; a module whose list failed may hold anything.
 *
 * @returns {{found: boolean, modules: string[]}|null} null when every module
 *   was read, or the ones that were not are known to hold other items.
 */
function outOfSight(ctx, row) {
  if (ctx.walledModules.length === 0) return null;
  const keys = baseRowContentKeys(row);
  if (row.module_item_id != null) keys.push(`item:${row.module_item_id}`);
  const holder = ctx.walledModules.find(
    ({ keys: walled }) => walled && keys.some((key) => walled.has(key)),
  );
  if (holder) return { found: true, modules: [holder.name] };
  const unlisted = ctx.walledModules.filter(({ keys: walled }) => !walled);
  if (unlisted.length === 0) return null;
  return { found: false, modules: unlisted.map(({ name }) => name) };
}

/** The ids of the Canvas modules a row's item is in, or may be in. */
function moduleIdsOf(ctx, { itemPath }) {
  const item = ctx.canvasOf.get(itemPath);
  return (item ? [item] : ctx.ambiguousRows.get(itemPath) || []).map(
    ({ canvasModuleId }) => canvasModuleId,
  );
}

/**
 * The Canvas modules the items of these rows are in, by name, each once.
 * `except` is the id of a module to leave out.
 */
function moduleNamesOf(ctx, entries, except = null) {
  const names = entries
    .flatMap((entry) => moduleIdsOf(ctx, entry))
    .filter((id) => except === null || id !== except)
    .map((id) => ctx.canvasModuleNames.get(String(id)) ?? `module ${id}`);
  return [...new Set(names)];
}

/**
 * Say that a folder's module is gone from Canvas while items of it are not.
 *
 * Nobody but the author can say which of the two was meant, the items leaving
 * the module or the module leaving the course, and no write settles it: the
 * items cannot go back into a module Canvas does not have.
 */
function reportLiveElsewhere(ctx, mc) {
  const itemPaths = mc.liveElsewhere.map(({ itemPath }) => itemPath);
  const names = moduleNamesOf(ctx, mc.liveElsewhere);
  const one = itemPaths.length === 1;
  const held = mc.heldCreates ? mc.heldCreates.itemPaths : [];
  ctx.report.decisions.push({
    kind: 'module-gone-items-live',
    moduleFolder: mc.folder,
    itemPaths,
    summary:
      `${mc.folder}/ has no module on Canvas any more, and ` +
      `${itemPaths.join(', ')} ${one ? 'is' : 'are'} still there, in module ` +
      `${quotedList(names)}. Nothing was decided about ${one ? 'it' : 'them'}. ` +
      `To follow Canvas, move ${one ? 'the file' : 'each file'} to the folder ` +
      'of that module with `npx coursewright movetomodule-item`, which keeps ' +
      'it linked, and run again.' +
      (held.length > 0
        ? ` ${held.join(', ')} ${held.length === 1 ? 'waits' : 'wait'} for ` +
          `that: what is left in ${mc.folder}/ then gets a module of its own.`
        : ''),
  });
}

/**
 * What happens to a module one side deleted while the other holds something in
 * it that the deleting side has never seen.
 *
 * Whoever deleted the module did not know of it, so a prune may not take it
 * along, on either side. Where this run can write to the side that deleted the
 * module, the module comes back there with the new items in it (`made`), and
 * what was deleted stays deleted: its other items are judged one by one, as in
 * a module both sides have. Where it cannot, the module is an orphan like any
 * other, and only the prune is off. `status` writes nothing and describes what
 * a `sync` would do.
 *
 * On Canvas there are three cases in which a module made again would be wrong,
 * and the new files wait (`heldCreates`): a tracked file here has its item in
 * another Canvas module, which the run after this one would move out of there;
 * one may have, in a module that could not be read; and Canvas has a module of
 * the same name that no folder is linked to, which a second one would double.
 */
function weighUnseen(ctx, mc) {
  if (mc.moduleOrphanedOnCanvas) {
    mc.unseen = mc.canvasModule.items.filter(
      (item) => !ctx.claimedCanvas.has(item),
    );
    if (!mc.unseen.some((item) => item.recognised)) return;
    mc.made = true;
    if (ctx.policy.write.local || writesNothing(ctx)) {
      mc.moduleOrphanedOnCanvas = false;
    }
    return;
  }

  if (!mc.moduleOrphanedLocally) return;
  mc.unseen = mc.localModule.items.filter(
    (item) => !ctx.baseRows.has(item.itemPath),
  );
  const tracked = mc.baseRows.filter(({ itemPath }) =>
    mc.localModule.byPath.has(itemPath),
  );
  const placed = ({ itemPath }) =>
    ctx.canvasOf.has(itemPath) || ctx.ambiguousRows.has(itemPath);
  const itemPaths = [
    ...mc.unseen
      .map((item) => item.itemPath)
      .filter((itemPath) => !ctx.pendingRenameTargets.has(itemPath)),
    ...tracked
      .filter((entry) => awaitsPlacement(entry.row) && !placed(entry))
      .map((entry) => entry.itemPath),
  ];
  if (itemPaths.length === 0) return;

  const live = tracked.filter(placed);
  const hidden = tracked
    .filter((entry) => !placed(entry))
    .map(({ row }) => outOfSight(ctx, row))
    .find(Boolean);
  const name = comparableName(mc.localModule.name);
  const namesake = ctx.unlinkedModules.find(
    (module) => comparableName(module.name) === name,
  );
  if (live.length > 0 || hidden || namesake) {
    mc.heldCreates = { itemPaths, live, hidden, namesake };
    return;
  }
  mc.made = true;
  if (ctx.policy.write.canvas || writesNothing(ctx)) {
    mc.moduleOrphanedLocally = false;
  }
}

/** Say why the new files of a folder without its Canvas module wait. */
function reportHeldCreates(ctx, mc) {
  const { itemPaths, live, hidden, namesake } = mc.heldCreates;
  const one = itemPaths.length === 1;
  const them = one ? 'it' : 'them';
  const start =
    `${mc.folder}/ has no module on Canvas any more, and ` +
    `${itemPaths.join(', ')} ${one ? 'is' : 'are'} not on Canvas. `;

  if (live.length === 0 && !namesake) {
    ctx.report.skipped.push({
      kind: 'module',
      reason: 'canvas-unreadable',
      moduleFolder: mc.folder,
      action: null,
      remedy:
        `${start}Nothing was created for ${them}, because Canvas module ` +
        `${quotedList(hidden.modules)} could not be read and may hold the ` +
        'other items of the folder now. Run again once Canvas answers.',
    });
    return;
  }
  ctx.report.decisions.push({
    kind: 'module-gone-new-files',
    moduleFolder: mc.folder,
    itemPaths,
    summary:
      live.length > 0
        ? `${start}Nothing was created for ${them} while it is open where ` +
          `${live.map(({ itemPath }) => itemPath).join(', ')} ` +
          `${live.length === 1 ? 'belongs' : 'belong'}.`
        : `${start}Canvas has a module ${quotedList([namesake.name])} that ` +
          `no folder is linked to, so nothing was created for ${them}: a ` +
          'second module of that name is hard to tell from the first. Give ' +
          `${mc.folder}/ another name with \`npx coursewright rename-module\` ` +
          'first. A pull then brings that module here, if it is where ' +
          `${one ? 'the file belongs' : 'the files belong'}; a push makes a ` +
          `module for ${mc.folder}/.`,
  });
}

const quotedList = (names) => names.map((name) => `"${name}"`).join(', ');

/** The publish state two sides both say an item has, or null. */
const agreedPublished = (localItem, canvasItem) =>
  canvasItem.published != null && localItem.published === canvasItem.published
    ? canvasItem.published
    : null;

/**
 * What the files here say about whether an item or a module is published. A key
 * that is not there says it is not. Undefined when nothing can be said, for a
 * file that could not be read.
 */
const publishedHere = ({ published }) =>
  published === null ? false : published;

/**
 * The publish state a new item takes along to Canvas. What its file does not
 * say, or cannot, goes unpublished: students see nothing by mistake, and what is
 * not published yet can be published afterwards. `keyMissing` is for the
 * report, which says so.
 */
function publishedOfCreate({ published }) {
  return {
    published: published === true,
    ...(published === null ? { keyMissing: true } : {}),
  };
}

/**
 * The same for a new module item of an object that is on Canvas already, and
 * whose publish state there no sync has recorded: it keeps the one it has.
 */
function publishedOfExisting(ctx, { published }) {
  return {
    ...(published == null ? {} : { published }),
    leavePublished: true,
    takePublished: ctx.policy.write.local,
  };
}

/**
 * The publish state an item is to have on Canvas once its content is written,
 * for the two writes that could undo it: a file uploaded under another name,
 * which is a new file to Canvas and published like one, and an object that is
 * gone and is made again.
 */
function publishedAfterUpdate(recorded, localItem, canvasItem) {
  const here = publishedHere(localItem);
  if (canvasItem && isGoneBehindItem(canvasItem)) {
    return here === undefined ? {} : { publishedOnCanvas: here };
  }
  if (canvasItem?.published == null) return {};
  const moved = recorded != null && here !== undefined && here !== recorded;
  return { publishedOnCanvas: moved ? here : canvasItem.published };
}

/**
 * Keep the module item that an earlier run made for a file item, on the file it
 * was going to, from reading as an item new on Canvas, and answer with its id.
 *
 * A file item that goes to another binary gets a new module item, and its row
 * names the old one until that is made. The row says which file it was for
 * (`next_file`, from `makeOnNewFile` in `lib/sync/apply.js`), so a run that
 * died just after the request left a module item on that file, beside the one
 * the row names, that is this item's and nobody else's (`madeFor`, from
 * `matchBaseToCanvas`). The update planned here takes it over, by the id on
 * its action (`madeItemId`). Unclaimed, a sync wrote a second wrapper for it.
 *
 * Only where an update of the item is planned, which is what finishes it. When
 * the file here went back to what it was, nothing does, and the item is shown
 * as what it then is: one more on Canvas.
 */
function claimMadeItem(ctx, itemPath) {
  const made = ctx.madeFor?.get(itemPath);
  if (!made || ctx.claimedCanvas.has(made)) return null;
  ctx.claimedCanvas.add(made);
  return made.moduleItemId ?? null;
}

/**
 * Whether a file item goes to another Canvas file and leaves one that somebody
 * locked in Canvas since the last sync, while its file here still says
 * `published: true` (`'locked'`), or one that somebody opened there while it
 * says `published: false` (`'opened'`). Null when neither is so.
 *
 * On Canvas a lock is the publish state of the file items on the file, so the
 * lock of the old file reads as the item being unpublished there. Under a sync
 * that state goes along: it is written into the file here in the same run, and
 * the author sees it (`carriesLock`, for the report). A push cannot write it
 * here. It would close a file nobody locked, and with it every other file item
 * on that one, against what each of them says here. So under a push the lock
 * stays with the file it was set on, and the item takes the state of the file it
 * goes to (`takesLock`). In the same way a file that was opened stays open and
 * the item closes the one it goes to: only the word of the author opens a file.
 *
 * Which file the binary has is known from the row of a page that embeds it or
 * from its name. Where neither tells another file from this one, the item keeps
 * the state it has on Canvas: a file of the same name in another folder, for one, or a file
 * that somebody renamed in Canvas as well. A file without a wrapper names no
 * other binary, and is the same file under another number.
 *
 * That leaves closed what may be another file. It may not leave one open: the
 * upload says whether the bytes went to another file, and a push closes that
 * one for an item that says `published: false` here (`closesAnother`,
 * `lockUnpublished` in `lib/sync/apply.js`).
 */
function leavesChangedFile(ctx, row, localItem, canvasItem) {
  if (row.canvas_type !== 'file' || !localItem.binaryPath) return null;
  if (localItem.binaryPath === localItem.itemPath) return null;
  const here = publishedHere(localItem);
  if (typeof here !== 'boolean' || row.published !== here) return null;
  if (canvasItem?.published !== !here) return null;
  if (hasCanvasChanged(row, canvasItem)) return null;
  const known = ctx.baseFiles[localItem.binaryPath]?.canvas_file_id;
  const another =
    known != null
      ? ![canvasItem.canvasId, row.canvas_id]
          .map(String)
          .includes(String(known))
      : canvasItem.fileName !== null &&
        !isCalledAs(canvasItem.fileName, localItem.binaryPath, row.canvas_name);
  if (!another) return null;
  return here ? 'locked' : 'opened';
}

/**
 * Whether a file item that is to be open on Canvas may go to a file that somebody
 * locked there. The lock of such a file stays (`heedsLock` on the action,
 * `lockStays` in `lib/sync/apply.js`): what the wrapper says, and what was opened
 * in Canvas, was about the file the item was on. So it is for an item the author
 * publishes in this same run (`publishes`), which opens its file where it stays on
 * it, and one that only file items of the course had closed.
 * One a push closes on its new file whatever it finds there (`closesAnother`) has
 * nothing to heed.
 */
function mayMeetLock(row, { publishedOnCanvas, closesAnother }) {
  return (
    row.canvas_type === 'file' && publishedOnCanvas === true && !closesAnother
  );
}

/**
 * The publish state of an item both sides hold, or of the module when
 * `itemPath` is left out: a three-way merge of a boolean,
 * apart from the content and never in conflict, because two sides that differ
 * cannot both differ from what was recorded. The side that moved wins, and the
 * other one follows with one key in a file, or with one request.
 *
 * Without a recorded state nothing says who published or unpublished it, so
 * Canvas is taken at its word: the file gets the state it has there, whatever
 * the file said, and no plan ever publishes or unpublishes such an item on
 * Canvas. That holds for a course synced before the state was recorded and
 * for a pair adopted after `reset-sync-state` alike. A run that writes no file
 * leaves both sides as they are and says where they differ (`unsettled`).
 *
 * The state is recorded once the file says it too, so that the next change on
 * either side is one somebody made. With a recorded state a file without the
 * key is one that says unpublished, so taking the line out unpublishes.
 *
 * There is no guard on uncommitted work here, because the write is one line: it
 * leaves what else the file holds as it is.
 */
function planPublishState(ctx, mc, itemPath, recorded, localItem, canvasItem) {
  const here =
    recorded == null ? localItem.published : publishedHere(localItem);
  const there = canvasItem.published;
  if (there == null || here === undefined) return;
  if (isGoneBehindItem(canvasItem)) return;
  const object = itemPath ? 'item' : 'module';
  if (here === there) {
    planPublishRecord(ctx, mc, recorded, there, itemPath);
    return;
  }
  if (recorded != null) {
    if (here === recorded) {
      emit(ctx, {
        type: `publish-local-${object}`,
        folder: mc.folder,
        ...(itemPath ? { itemPath, canvasType: canvasItem.canvasType } : {}),
        published: there,
      });
    } else {
      planCanvasPublish(ctx, mc, itemPath, localItem, canvasItem);
    }
    return;
  }
  // Made by a create of this course that got no answer: Canvas made it
  // unpublished, and nobody chose that.
  if (here !== null && isOwnCreate(ctx, itemPath ?? mc.folder)) {
    planCanvasPublish(ctx, mc, itemPath, localItem, canvasItem);
    return;
  }
  if (writesCanvasOnly(ctx)) {
    ctx.report.unsettled.push({
      kind: object,
      moduleFolder: mc.folder,
      ...(itemPath ? { itemPath } : {}),
      local: here,
      canvas: there,
    });
    return;
  }
  emit(ctx, {
    type: `publish-local-${object}`,
    folder: mc.folder,
    ...(itemPath ? { itemPath, canvasType: canvasItem.canvasType } : {}),
    published: there,
    first: true,
    // What the file said for itself, and lost.
    ...(here === null ? {} : { overruled: here }),
  });
}

/**
 * Publish or unpublish one on Canvas, unless Canvas says it will not.
 *
 * `unpublishable: false` in the list of a module's items is how it says so
 * beforehand, for the course's front page and for what students have submitted
 * to. Then no request is planned: how Canvas answers one for a front page was
 * never measured. The file keeps the key its author wrote, and the run says so
 * under "Skipped" and fails, every time, until the key says published again. A
 * `status` says it too, because it is a fact about the course and not about a
 * write of this run; a `pull` holds the action back like any other for Canvas.
 * Publishing is never held back by it.
 */
function planCanvasPublish(ctx, mc, itemPath, localItem, canvasItem) {
  const type = `publish-canvas-${itemPath ? 'item' : 'module'}`;
  const published = publishedHere(localItem);
  if (!published && canvasItem.unpublishable === false) {
    if (writeLands(ctx, type) || writesNothing(ctx)) {
      ctx.report.skipped.push({
        kind: 'item',
        reason: 'cannot-unpublish',
        moduleFolder: mc.folder,
        itemPath,
        action: type,
        remedy: UNPUBLISH_REFUSED,
      });
      return;
    }
  }
  emit(ctx, {
    type,
    folder: mc.folder,
    canvasModuleId: canvasItem.canvasModuleId,
    ...(itemPath
      ? {
          itemPath,
          title: localItem.title,
          canvasType: canvasItem.canvasType,
          moduleItemId: canvasItem.moduleItemId,
        }
      : { name: localItem.name }),
    published,
    ...(localItem.published === null ? { keyMissing: true } : {}),
  });
}

/**
 * The publish state something has once a sync both ways has run, or null where
 * nothing says. What `planPublishState` and the creates come down to.
 */
function publishedAfterSync(recorded, localEntry, canvasEntry) {
  const there = canvasEntry?.published ?? null;
  if (!localEntry) return there;
  const here = publishedHere(localEntry);
  if (there === null) return here ?? null;
  const moved = recorded != null && here !== undefined && here !== recorded;
  return moved ? here : there;
}

/**
 * Settle the publish state of file items here that are for one file and would
 * end with different ones. Canvas has one lock for a file, so the item written
 * last decided for all of them, and the next run read that as a change somebody
 * made to the others in Canvas: an unpublished one could be opened, and be
 * marked published here, for no other reason than its place in the module.
 *
 * **Unpublished wins**, for every one of them and on both sides in the one run.
 * A file closed by mistake is seen and opened in a minute, and the report names
 * the pair. So publishing the file takes publishing each item on it.
 *
 * After the modules are planned, because what an item ends with is in the
 * actions planned for it, on whichever side they are. What is one file here is
 * the binary the items are for, which a pull does not take to Canvas. Two
 * binaries that share a file on Canvas, which a release up to 2.0.0-beta.1 could
 * make of them, count as one while they do: not when the run uploads one of
 * them, which then gets a file of its own.
 *
 * Nor is an item with the others for its binary while it stays on a file that
 * has another name on Canvas: somebody renamed that file there, so the binary
 * goes up beside it under its own name for whichever item sends it
 * (`uploadTarget` in `lib/sync/apply.js`), and the two files have a lock each.
 * A file without a wrapper keeps the name it went up under and is its own
 * binary, so it is never one of two.
 *
 * With an item on the file outside the modules of this run, the file stays
 * closed and the wrappers stay as they are: the item outside may say published
 * by now, and only a run that has them all can weigh them.
 */
function settleSharedFiles(ctx, localItems) {
  const planned = new Map();
  for (const action of [...ctx.report.actions, ...ctx.report.withheld]) {
    if (!action.itemPath) continue;
    if (!planned.has(action.itemPath)) planned.set(action.itemPath, []);
    planned.get(action.itemPath).push(action);
  }
  const plannedFor = (item) => planned.get(item.itemPath) ?? [];
  const lands = (type) => writeLands(ctx, type) || writesNothing(ctx);
  const uploads = (item) =>
    plannedFor(item).some(
      ({ type, contentUnchanged }) =>
        type === 'update-canvas-item' && !contentUnchanged && lands(type),
    );

  const groups = new Map();
  const add = (key, item) => {
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  };
  const staysOnRenamed = (item) => {
    const there = ctx.canvasOf.get(item.itemPath);
    return (
      there?.canvasId != null &&
      !uploads(item) &&
      item.binaryPath !== item.itemPath &&
      (there.fileName ?? null) !== null &&
      !isCalledAs(
        there.fileName,
        item.binaryPath,
        ctx.baseRows.get(item.itemPath)?.row?.canvas_name,
      )
    );
  };
  for (const item of localItems) {
    if (item.canvasType !== 'file') continue;
    if (
      item.binaryPath &&
      lands('update-canvas-item') &&
      !staysOnRenamed(item)
    ) {
      add(`here:${item.binaryPath}`, item);
    }
    const canvasId = ctx.canvasOf.get(item.itemPath)?.canvasId;
    if (canvasId != null && !uploads(item)) add(`there:${canvasId}`, item);
  }
  const shared = [...groups.values()].filter((items) => items.length > 1);

  // Published here since the last run, which a pull leaves to a push.
  const waitsForPush = (item) =>
    !lands('publish-canvas-item') &&
    plannedFor(item).some(
      ({ type, published }) => type === 'publish-canvas-item' && published,
    );
  const endsAs = (item) =>
    ctx.closedWithAnother.has(item.itemPath)
      ? false
      : waitsForPush(item) ||
        publishedAsPlanned(
          ctx,
          plannedFor(item),
          ctx.canvasOf.get(item.itemPath),
        );
  // An item that somebody opened in Canvas and that a push takes to another
  // file reads as published, and closes that one all the same: what it says
  // here is all that a push goes by (`leavesChangedFile`). Where its old file
  // was renamed as well, that it is another file is known by an item that is on
  // that one already (`closesAnother`).
  const fileOf = (item) => ctx.canvasOf.get(item.itemPath)?.canvasId ?? null;
  const closesItsNext = (item, items) =>
    plannedFor(item).some(
      ({ type, publishedOnCanvas, closesAnother }) =>
        type === 'update-canvas-item' &&
        lands(type) &&
        (publishedOnCanvas === false ||
          (closesAnother === true &&
            items.some(
              (other) =>
                other.binaryPath === item.binaryPath &&
                fileOf(other) !== null &&
                String(fileOf(other)) !== String(fileOf(item)),
            ))),
    );
  // A file item outside the modules of this run that is still to be made, and
  // that does not say `published: true`: the run that has it makes it
  // unpublished, which closes the file for the others. Nothing is planned for
  // it here, so only its file says so. It keeps a file closed that is closed
  // now, and closes none: one that students can open stays as it is until the
  // run that makes the item.
  const closedNow = (items) =>
    items.some((item) => ctx.canvasOf.get(item.itemPath)?.published === false);
  const closesOnceMade = (item, items) =>
    !ctx.included(item.folder) &&
    !ctx.baseRows.has(item.itemPath) &&
    !ctx.canvasOf.has(item.itemPath) &&
    item.published !== true &&
    closedNow(items);
  for (const items of shared) {
    const closed = items.find(
      (item) => endsAs(item) === false || closesOnceMade(item, items),
    );
    const closing = closed ?? items.find((item) => closesItsNext(item, items));
    if (!closing) continue;
    const leftOut = items.find((item) => !ctx.included(item.folder));
    for (const item of items) {
      if (endsAs(item) !== true || !ctx.included(item.folder)) continue;
      if (!closed && closesItsNext(item, items)) continue;
      // No push publishes a file that another item closes, so a pull writes here
      // what a sync would. Not for an item that leaves the file with the push.
      const closer = waitsForPush(item)
        ? items.find(
            (other) =>
              other.binaryPath === item.binaryPath &&
              !waitsForPush(other) &&
              endsAs(other) === false,
          )
        : closing;
      if (!closer) continue;
      closeWithAnother(ctx, item, plannedFor(item), leftOut !== undefined);
      ctx.closedWithAnother.add(item.itemPath);
      ctx.report.sharedFiles.push({
        moduleFolder: item.folder,
        itemPath: item.itemPath,
        with: closer.itemPath,
        // Its file here can say published while Canvas closed it, which a
        // push leaves: the report names the side that says so.
        ...(closer.published === true ? { closedOnCanvas: true } : {}),
        ...(leftOut ? { leftOut: leftOut.itemPath } : {}),
        binaryPath: item.binaryPath,
      });
    }
  }
}

/**
 * The publish state a file item has on Canvas after the run, by what is planned
 * for it, or null when nothing says. Under `status` it is after the sync that
 * it previews.
 */
function publishedAsPlanned(ctx, actions, canvasItem) {
  const planned = (type) => actions.find((action) => action.type === type);
  const lands = (type) => writeLands(ctx, type) || writesNothing(ctx);
  const create = planned('create-canvas-item');
  if (create) {
    // An object that is there already keeps a state no sync recorded.
    if (create.leavePublished || !lands(create.type)) return null;
    return create.published ?? null;
  }
  if (planned('delete-local-item')) return null;
  // Of the file it goes to, which is open unless another item closes it.
  if (planned('update-canvas-item')?.takesLock) return true;
  const publish = planned('publish-canvas-item');
  if (publish && lands(publish.type)) return publish.published;
  const taken =
    planned('publish-local-item') ?? planned('record-publish-state');
  return taken?.published ?? canvasItem?.published ?? null;
}

/**
 * Have the plan end with a file item unpublished, on Canvas and here, or on
 * Canvas only with `canvasOnly`.
 */
function closeWithAnother(ctx, item, actions, canvasOnly) {
  const dropped = new Set(
    actions.filter(({ type }) =>
      [
        'publish-canvas-item',
        'publish-local-item',
        'record-publish-state',
      ].includes(type),
    ),
  );
  for (const list of ['actions', 'withheld']) {
    ctx.report[list] = ctx.report[list].filter((each) => !dropped.has(each));
  }
  for (const action of actions) {
    if (action.type === 'create-canvas-item') action.published = false;
    if (action.type !== 'update-canvas-item') continue;
    if (action.takesLock) {
      delete action.takesLock;
      action.publishedOnCanvas = false;
    }
    delete action.heedsLock;
    delete action.publishes;
    if (action.publishedOnCanvas !== undefined) {
      action.publishedOnCanvas = false;
    }
    if (action.published !== undefined) action.published = false;
  }
  // A key that is not there says it already, once an item has a recorded state.
  if (canvasOnly || item.published === false) return;
  emit(ctx, {
    type: 'publish-local-item',
    folder: item.folder,
    itemPath: item.itemPath,
    canvasType: 'file',
    published: false,
  });
}

/**
 * Note what is unpublished in a module, itself included, in its own order. Not
 * a decision: `status` lists it.
 */
function listUnpublished(ctx, mc) {
  const { baseModule, localModule, canvasModule } = mc;
  const note = (entry) =>
    ctx.report.unpublished.push({ moduleFolder: mc.folder, ...entry });
  if (
    publishedAfterSync(baseModule?.published, localModule, canvasModule) ===
    false
  ) {
    note({ kind: 'module', title: (localModule ?? canvasModule).name });
  }
  for (const item of localModule?.items ?? []) {
    const { itemPath, title } = item;
    const recorded = ctx.baseRows.get(itemPath)?.row.published;
    if (
      ctx.closedWithAnother.has(itemPath) ||
      publishedAfterSync(recorded, item, ctx.canvasOf.get(itemPath)) === false
    ) {
      note({ kind: 'item', itemPath, title });
    }
  }
  const empty = new Set(
    ctx.report.nothingBehind.map((entry) => entry.moduleItemId),
  );
  for (const item of canvasModule?.items ?? []) {
    if (ctx.basePathOf.has(item) || item.published !== false) continue;
    if (empty.has(item.moduleItemId)) continue;
    note({ kind: 'item', title: item.title });
  }
}

/**
 * Record what Canvas says about the publish state of an item, or of the module
 * when `itemPath` is left out, where the sync state says something else or
 * nothing yet.
 *
 * Bookkeeping on the `base` side, like `refresh-base-hash`, and never reported:
 * nothing changed on either side.
 */
function planPublishRecord(ctx, mc, recorded, published, itemPath) {
  if (published == null || recorded === published) return;
  emit(ctx, {
    type: 'record-publish-state',
    folder: mc.folder,
    ...(itemPath ? { itemPath } : {}),
    published,
  });
}

/**
 * The one item this whole module exists for: base row, local file and Canvas
 * item, and what should happen to them.
 */
function planKnownItem(ctx, mc, entry, localItem, canvasItem) {
  const { itemPath, row } = entry;

  const hidden = canvasItem ? null : outOfSight(ctx, row);
  if (hidden) mc.outOfSight = hidden;
  if (hidden && hidden.found) {
    // Behind the wall of another module, so as undecided as what that module
    // holds of its own.
    ctx.report.skipped.push({
      kind: 'item',
      reason: 'canvas-unreadable',
      moduleFolder: mc.folder,
      itemPath,
      action: null,
      remedy:
        `on Canvas it is in module ${quotedList(hidden.modules)}, which could ` +
        'not be read whole, so nothing about it was decided, on either side. ' +
        'Run again once Canvas answers.',
    });
    return;
  }

  // yes / gone / gone — converged. Both sides did the same thing, so there is
  // nothing to do and nothing worth telling the author; only the row is stale.
  // Unless a module could not be listed: then the Canvas side is unknown, and
  // dropping the row would throw away the only record of the item's id.
  if (!localItem && !canvasItem) {
    if (hidden) return;
    mc.droppedRows.add(itemPath);
    return;
  }

  const alreadySent = isAlreadySent(localItem, canvasItem);
  const localChanged = !alreadySent && hasLocalChanged(row, localItem);
  // A file item's row recorded under the 1.5.1 formula (the 1.5.2 migration
  // bridge) and a body Canvas's editor rewrote are both unchanged there, and
  // every branch below that keeps the row has `planHashRefresh` record it anew.
  const canvasChanged =
    !alreadySent &&
    hasCanvasChanged(row, canvasItem) &&
    !isLegacyFileHash(row, canvasItem) &&
    !isSameMarkdown(row, canvasItem);
  const staleHashes =
    canvasItem != null && !canvasChanged && hasStaleHashes(row, canvasItem);

  // The folder's module is gone from Canvas and the item is not: somebody moved
  // it to another module there first. There is no module to move it back into,
  // and a content update names the module of the folder too, so nothing is
  // decided about it until the file is in a module both sides have.
  if (localItem && canvasItem && mc.moduleOrphanedLocally) {
    if (staleHashes) planHashRefresh(ctx, mc, itemPath, row, canvasItem);
    mc.liveElsewhere.push({ itemPath, canvasItem });
    return;
  }

  if (localItem && canvasItem) {
    // First, because every branch of this one keeps the row, and several
    // return early. A write later in the run that records the row itself wins
    // over it; see `planHashRefresh`.
    let known = row;
    if (alreadySent) {
      known = planTakenAsSent(ctx, mc, itemPath, row, localItem, canvasItem);
    } else {
      if (staleHashes) planHashRefresh(ctx, mc, itemPath, row, canvasItem);
      planLocalHashRefresh(ctx, mc, itemPath, row, localItem);
    }
    planPublishState(ctx, mc, itemPath, row.published, localItem, canvasItem);

    if (canvasItem.canvasModuleId !== mc.canvasModuleId) {
      // The local path decides which module an item belongs to, because that
      // path is the key of its row. A Canvas-side move is therefore reported
      // and undone rather than followed; under `pull` the write is withheld and
      // named, so nothing reverts silently.
      //
      // Held back until the module's order is decided, which needs every
      // per-item decision first: `planNewItems` gives it its slot.
      mc.heldPlacements.push({
        type: 'move-canvas-item',
        itemPath,
        fromFolder: entry.baseFolder,
        toFolder: mc.folder,
        fromCanvasModuleId: canvasItem.canvasModuleId,
        toCanvasModuleId: mc.canvasModuleId,
        moduleItemId: canvasItem.moduleItemId,
        canvasType: row.canvas_type,
        canvasId: row.canvas_id ?? null,
        title: localItem.title,
        indent: localItem.indent,
      });
    }

    if (!localChanged && !canvasChanged) {
      // Neither side's content moved — and this is the one branch the three
      // local changes no fingerprint covers can hide in. Every other branch
      // below already plans a write that carries all three with it, so this is
      // the whole of the hole. One update settles any of them: the title and
      // the indent both ride on the module item, and the push re-uploads
      // whatever the body embeds.
      if (
        hasTitleChanged(known, localItem) ||
        hasIndentChanged(known, localItem) ||
        hasEmbeddedBinaryChanged(ctx, known, localItem)
      ) {
        planCanvasUpdate(ctx, mc, itemPath, known, localItem, canvasItem, {
          contentUnchanged: true,
        });
        mc.localChanges = true;
      }
      return;
    }
    if (localChanged && !canvasChanged) {
      planCanvasUpdate(ctx, mc, itemPath, row, localItem, canvasItem);
      mc.localChanges = true;
      return;
    }
    if (!localChanged && canvasChanged) {
      planLocalUpdate(ctx, mc, itemPath, row, localItem, canvasItem);
      mc.remoteChanges = true;
      return;
    }

    mc.localChanges = true;
    mc.remoteChanges = true;
    // The row's type, not the local file's: the row is what says which Canvas
    // object this item is, and the frontmatter disagreeing with it is a refusal
    // one branch further on rather than a different conflict. `undefined` for
    // the four content types, which is what leaves `resolveConflict`'s own
    // wording in place — and that wording is right for exactly those four.
    const outcome = resolveConflict(
      ctx,
      itemPath,
      localItem.localMtimeMs,
      canvasItem.canvasUpdatedAt,
      UNTIMED_ITEM_REASONS.get(row.canvas_type),
    );
    if (outcome.pending) {
      ctx.report.pending.conflicts.push({
        kind: 'item',
        moduleFolder: mc.folder,
        itemPath,
        title: localItem.title ?? canvasItem.title,
        canvasType: row.canvas_type,
        localMtimeMs: localItem.localMtimeMs,
        canvasUpdatedAt: canvasItem.canvasUpdatedAt,
      });
      return;
    }
    if (outcome.skipped) {
      ctx.report.skipped.push({
        kind: 'item',
        reason: 'conflict-unresolved',
        moduleFolder: mc.folder,
        itemPath,
        action: null,
        remedy:
          `Both sides of ${itemPath} changed and no winner was chosen. Run ` +
          'again with --conflict local or --conflict canvas, or bring one side ' +
          'back in line by hand.',
      });
      return;
    }

    const mark = ctx.report.skipped.length;
    const applied =
      outcome.winner === 'local'
        ? planCanvasUpdate(ctx, mc, itemPath, row, localItem, canvasItem)
        : planLocalUpdate(ctx, mc, itemPath, row, localItem, canvasItem);
    ctx.report.conflicts.push({
      kind: 'item',
      moduleFolder: mc.folder,
      itemPath,
      title: localItem.title ?? canvasItem.title,
      canvasType: row.canvas_type,
      winner: outcome.winner,
      reason: outcome.reason,
      localMtimeMs: localItem.localMtimeMs,
      canvasUpdatedAt: canvasItem.canvasUpdatedAt,
      applied,
      refusal: refusalSince(ctx, mark),
    });
    return;
  }

  if (!localItem && canvasItem) {
    const below = belowSkippedFolder(ctx, entry);
    if (below) {
      const heldBy = below.path;
      // A header is its folder, and a folder of that name is all there is to
      // find. For a file the name is the weaker of two signs, and is said.
      const byName = below.by === 'name' && row.canvas_type !== 'sub_header';
      mc.heldBelow.push(heldBy);
      if (staleHashes) planHashRefresh(ctx, mc, itemPath, row, canvasItem);
      ctx.report.orphans.canvas.push({
        kind: 'item',
        moduleFolder: mc.folder,
        itemPath,
        title: canvasItem.title ?? row.title ?? null,
        canvasType: canvasItem.canvasType,
        canvasId: canvasItem.canvasId,
        moduleItemId: canvasItem.moduleItemId,
        canvasModuleId: canvasItem.canvasModuleId,
        pruned: false,
        coveredByModule: false,
        heldBy,
        ...(byName ? { heldByName: true } : {}),
        reason: byName
          ? `left alone: ${heldBy} has the same name and is in a folder this ` +
            'run skipped, because a module takes one level of subfolders. ' +
            'Move it up to sync it again, or remove the item in Canvas if ' +
            'that is another file'
          : `left alone: ${heldBy} is still here, in a folder this run ` +
            'skipped, because a module takes one level of subfolders. Move it ' +
            'up to sync it again',
      });
      return;
    }
    if (canvasChanged) {
      // yes / gone / changed — either choice loses something, so neither is made.
      mc.remoteChanges = true;
      ctx.report.decisions.push({
        kind: 'local-deleted-canvas-changed',
        moduleFolder: mc.folder,
        itemPath,
        title: canvasItem.title,
        canvasType: canvasItem.canvasType,
        canvasId: canvasItem.canvasId,
        moduleItemId: canvasItem.moduleItemId,
        summary:
          `${itemPath} was deleted here, and the Canvas copy has changed since ` +
          'the last sync. Deleting it would discard that work; restoring the ' +
          'file would discard the deletion.',
      });
      return;
    }

    // The whole folder was deleted here, and somebody had moved this item to
    // another module on Canvas. Deleting the folder meant the module it was in,
    // which says nothing about an item that is not there any more, and no
    // delete of that module takes it along.
    if (
      !mc.localModule &&
      mc.canvasModule &&
      canvasItem.canvasModuleId !== mc.canvasModuleId
    ) {
      if (staleHashes) planHashRefresh(ctx, mc, itemPath, row, canvasItem);
      const [name] = moduleNamesOf(ctx, [entry]);
      ctx.report.decisions.push({
        kind: 'local-deleted-canvas-moved',
        moduleFolder: mc.folder,
        itemPath,
        title: canvasItem.title,
        canvasType: canvasItem.canvasType,
        canvasId: canvasItem.canvasId,
        moduleItemId: canvasItem.moduleItemId,
        summary:
          `${itemPath} was deleted here with its folder, and on Canvas the ` +
          `item had been moved to module "${name}". Nothing was decided about ` +
          'it. To keep it, put the file back from git into the folder of that ' +
          'module; to drop it, delete the item on Canvas. Then run again.',
      });
      return;
    }

    // yes / gone / unchanged — an orphan, and orphans are never deleted without
    // being asked for. An `.mdx` file that an earlier release uploaded is one
    // while it is still here: it is a page of the website now, and the report
    // has to say so rather than call it gone.
    const sitePage =
      isSitePage(itemPath) && mc.localModule?.localOnly.includes(itemPath)
        ? { sitePage: true }
        : {};
    // The file of a file item that somebody locked in Canvas: the lock is not
    // that of the item, which said `published: true` when it was last in step,
    // or came to a file that was locked already (`lock_found`). A prune deletes
    // the file with the item, so each list of it says so first.
    const lockedByHand =
      canvasItem.canvasType === 'file' &&
      canvasItem.published === false &&
      (row.published !== false || row.lock_found === true)
        ? { lockedInCanvas: true }
        : {};
    const orphan = {
      kind: 'item',
      moduleFolder: mc.folder,
      itemPath,
      title: canvasItem.title ?? row.title ?? null,
      canvasType: canvasItem.canvasType,
      canvasId: canvasItem.canvasId,
      moduleItemId: canvasItem.moduleItemId,
      canvasModuleId: canvasItem.canvasModuleId,
      pruned: false,
      coveredByModule: mc.moduleOrphanedOnCanvas === true,
      ...sitePage,
      ...lockedByHand,
    };
    ctx.report.orphans.canvas.push(orphan);
    if (orphan.coveredByModule) mc.coveredOrphans.push(orphan);
    // Canvas lists the item and returned nothing behind it: whether it changed
    // since the last sync cannot be told, and that is what a prune turns on.
    if (canvasItem.canvasHash == null) {
      mc.unknownContent.push(itemPath);
      if (ctx.policy.pruneCanvas && !orphan.coveredByModule) {
        orphan.reason =
          'left alone: Canvas lists it but returned nothing behind it, so ' +
          'this run cannot tell what a delete would take. Remove it in Canvas ' +
          'if it can go';
      }
      return;
    }
    if (ctx.policy.pruneCanvas && !orphan.coveredByModule) {
      const kept = keptElsewhere(ctx, canvasItem);
      const action = {
        type: kept ? 'unlink-canvas-item' : 'delete-canvas-item',
        folder: mc.folder,
        canvasModuleId: canvasItem.canvasModuleId,
        itemPath,
        moduleItemId: canvasItem.moduleItemId,
        canvasType: canvasItem.canvasType,
        canvasId: canvasItem.canvasId,
        title: canvasItem.title,
        ...(kept ? { keptBecause: kept } : {}),
        ...sitePage,
        ...lockedByHand,
      };
      if (kept) orphan.unlinkOnly = kept;
      orphan.pruned = emit(ctx, action);
      if (orphan.pruned) mc.prunedRows.add(itemPath);
    }
    // Not for a row this run deletes. One covered by its module is refreshed
    // all the same, because whether the module goes is decided after this,
    // and the executor leaves a row the module delete has removed alone.
    if (staleHashes && !orphan.pruned) {
      planHashRefresh(ctx, mc, itemPath, row, canvasItem);
    }
    return;
  }

  // localItem && !canvasItem
  if (awaitsPlacement(row)) {
    planPlacement(ctx, mc, entry, localItem);
    return;
  }
  if (localChanged) {
    // yes / changed / gone — the mirror image, and just as asymmetric.
    mc.localChanges = true;
    ctx.report.decisions.push({
      kind: 'local-changed-canvas-deleted',
      moduleFolder: mc.folder,
      itemPath,
      title: localItem.title,
      canvasType: row.canvas_type,
      summary:
        `${itemPath} changed here, and the Canvas copy is gone. Recreating it ` +
        'on Canvas or deleting the file are both losses; which one is yours. ' +
        'Recreating means taking its row out of the sync state and pushing, ' +
        'once you have checked it is gone and not just outside a module ' +
        '(Adopting an Item You Made by Hand in Canvas, in the frontmatter ' +
        'docs).',
    });
    return;
  }

  const orphan = {
    kind: 'item',
    moduleFolder: mc.folder,
    itemPath,
    title: localItem.title ?? row.title ?? null,
    canvasType: row.canvas_type,
    pruned: false,
    coveredByModule: mc.moduleOrphanedLocally === true,
  };
  ctx.report.orphans.local.push(orphan);
  if (orphan.coveredByModule) mc.coveredOrphans.push(orphan);
  if (ctx.policy.pruneLocal && !orphan.coveredByModule) {
    if (hidden) {
      orphan.reason =
        `left alone: Canvas module ${quotedList(hidden.modules)} could not be ` +
        'read, and may hold it now';
      return;
    }
    const action = {
      type: 'delete-local-item',
      folder: mc.folder,
      itemPath,
      canvasType: row.canvas_type,
    };
    // Here a text header is its whole folder, so whether it can go depends on
    // the files in it, and those are decided one by one like any other.
    if (row.canvas_type === 'sub_header') {
      mc.heldHeaderDeletes.push({ orphan, localItem, action });
      return;
    }
    // A file that is the item itself can be what an item that stays shows, and
    // which items stay is known once each of them is planned.
    if (localItem.binaryPath === itemPath) {
      mc.heldFileDeletes.push({ orphan, localItem, action });
      return;
    }
    if (guardDirty(ctx, localItem, action, 'deleting the file')) {
      orphan.reason = `left alone: ${noCopyOf(localItem)}`;
    } else {
      orphan.pruned = emit(ctx, action);
      mc.localDeletes.add(itemPath);
    }
  }
}

/** Why git could not give a file back, for the line of one a prune leaves. */
const noCopyOf = ({ ignored }) =>
  ignored ? 'git ignores it and holds no copy' : 'it has uncommitted changes';
const noCopyIn = ({ ignored }) =>
  ignored
    ? 'it holds files that git ignores and has no copy of'
    : 'it holds files with uncommitted changes';

/**
 * Delete the files without a wrapper whose items are gone from Canvas, but not
 * one that an item which stays shows, or names in its `file_ref`: that item
 * would lose it (`settleLocalDeletes`).
 */
function planFileDeletes(ctx, mc, usesOf) {
  for (const { orphan, localItem, action } of mc.heldFileDeletes) {
    const { itemPath } = action;
    const [use] = usesOf(itemPath);
    if (use && writeLands(ctx, action.type)) {
      ctx.report.skipped.push({
        kind: 'item',
        reason: 'shown-elsewhere',
        moduleFolder: mc.folder,
        itemPath,
        action: action.type,
        remedy:
          `${use.itemPath} ${use.wraps ? 'names it in `file_ref`' : 'shows it'}, ` +
          'and would lose it. Take it out of there, or move it to a `_files/` ' +
          'folder and point there, then run again.',
      });
      orphan.reason = `left alone: ${use.itemPath} ${use.wraps ? 'names' : 'shows'} it`;
      continue;
    }
    if (guardDirty(ctx, localItem, action, 'deleting the file')) {
      orphan.reason = `left alone: ${noCopyOf(localItem)}`;
    } else {
      orphan.pruned = emit(ctx, action);
      mc.localDeletes.add(itemPath);
    }
  }
}

/**
 * Delete the subfolders whose text header is gone from Canvas, those that are
 * empty once this run's other deletes are done.
 *
 * Deleting a text header in Canvas leaves the items under it in the module, and
 * deleting a folder here takes the files in it along. So a header goes only when
 * every file under it goes in this run too, and after them, which is also the
 * order they are emitted in.
 */
function planHeaderDeletes(ctx, mc, usesOf) {
  for (const { orphan, localItem, action } of mc.heldHeaderDeletes) {
    const kept = mc.localModule.items
      .map((item) => item.itemPath)
      .filter(
        (itemPath) =>
          itemPath.startsWith(`${action.itemPath}/`) &&
          !mc.localDeletes.has(itemPath),
      );
    if (kept.length > 0) {
      orphan.reason =
        'left alone: only the text header is gone from Canvas, and deleting ' +
        `the folder would delete ${kept.join(', ')} too. Move ` +
        `${kept.length === 1 ? 'it' : 'them'} out of the folder first if the ` +
        'folder should go';
      continue;
    }
    // The executor looks into the folder too, before it deletes it: this is what
    // it would find, so that a preview announces no delete it will not make.
    const localOnly = under(action.itemPath, mc.localModule.localOnly);
    if (localOnly.length > 0 && writeLands(ctx, action.type)) {
      const it = localOnly.length === 1 ? 'it' : 'them';
      ctx.report.skipped.push({
        kind: 'item',
        reason: 'folder-not-empty',
        moduleFolder: mc.folder,
        itemPath: action.itemPath,
        action: action.type,
        remedy:
          `${action.itemPath}/ holds ${localOnly.join(', ')}, which no sync ` +
          'reads, so the folder stays. Only its text header is gone from ' +
          `Canvas. Move ${it} out of the folder, or delete ${it}, then run again.`,
      });
      orphan.reason = `left alone: it holds ${localOnly.join(', ')}, which no sync reads`;
      continue;
    }
    // Its `_files/` goes along, and an item that stays may use one of them.
    const shown = usesOf(action.itemPath);
    if (shown.length > 0 && writeLands(ctx, action.type)) {
      skipShownFolder(ctx, action.itemPath, shown, {
        kind: 'item',
        moduleFolder: mc.folder,
        itemPath: action.itemPath,
        action: action.type,
      });
      orphan.reason = usedOutside(shown);
      continue;
    }
    if (guardDirty(ctx, localItem, action, 'deleting the folder')) {
      orphan.reason = `left alone: ${noCopyIn(localItem)}`;
    } else {
      orphan.pruned = emit(ctx, action);
    }
  }
}

/** The paths below a folder. */
const under = (folder, paths) =>
  paths.filter((itemPath) => itemPath.startsWith(`${folder}/`));

/**
 * Say of each subfolder whose text header is gone from Canvas what keeps it
 * here, on a run without `--prune-local`: its report names that flag as the one
 * that deletes what it lists, and `planHeaderDeletes` would leave these.
 */
function nameStayingFolders(ctx) {
  if (ctx.policy.pruneLocal) return;
  const { local: orphans } = ctx.report.orphans;
  const gone = new Set(orphans.map(({ itemPath }) => itemPath));
  for (const orphan of orphans) {
    if (orphan.canvasType !== 'sub_header' || orphan.coveredByModule) continue;
    const { localModule } = ctx.contextOf.get(orphan.moduleFolder);
    const staying = [
      ...localModule.items
        .map(({ itemPath }) => itemPath)
        .filter((itemPath) => !gone.has(itemPath)),
      ...localModule.localOnly,
    ];
    const kept = under(orphan.itemPath, staying);
    if (kept.length === 0) continue;
    orphan.reason =
      'only its text header is gone from Canvas, and `--prune-local` leaves ' +
      `the folder while it holds ${kept.join(', ')}`;
  }
}

// ---------------------------------------------------------------------------
// Adoption
// ---------------------------------------------------------------------------

/**
 * The key a pair is matched on: the type, and the title with case and padding
 * taken out of it. Null for anything that cannot identify an object — an
 * untitled item, or one whose type is unknown.
 *
 * Not `suggestedPath`, which is the obvious candidate and the wrong one: it is
 * built from the title *and* the Canvas position, so the same item sitting
 * third on Canvas and first here gives `03-welcome.md` against `01-welcome.md`
 * and never matches. The numeric prefix is ordering, and ordering is
 * reconciled by `decideOrdering`, on its own evidence.
 *
 * **The separator is a NUL deliberately — do not tidy it to a colon.** The key
 * is only ever compared, never parsed back, so the single property it needs is
 * that two different pairs cannot build the same string. Any printable
 * separator puts that at the mercy of the type vocabulary, because a title may
 * hold any printable character: with a space, `page` + `a b` and `page a` + `b`
 * are one key. NUL is the one byte a Canvas title cannot carry. It is written
 * `\0` rather than as the byte itself because a literal NUL makes the whole
 * file read as binary to `grep` and `file`, which then go quiet instead of
 * failing — the file simply stops being searchable and nobody learns why.
 */
function adoptionKey(canvasType, title, nameOf = comparableName) {
  const name = nameOf(title);
  return name === '' || !canvasType ? null : `${canvasType}\0${name}`;
}

/**
 * Bind one local file to one Canvas object that is already there, instead of
 * creating a second copy of each.
 *
 * There is no base row, so nothing can prove the two agree and there is no
 * conflict to resolve: the pinned side is written unconditionally, which is
 * what `policy.adopt` names. The other side's identity is what the pair is
 * for — `canvasId`, `pageUrl` and `moduleItemId` come from Canvas whichever
 * direction is pinned, because they are the thing being claimed.
 *
 * **`adopted` is what tells the executor this update is not an ordinary one**,
 * on the pattern `contentUnchanged` set: a statement of fact about how the
 * action was reached, not an instruction. `planCanvasUpdate` emits the same
 * type, and nothing else in the two actions tells them apart. It buys one
 * thing — `writeTitleIfAbsent` in `lib/sync/apply.js`, which puts a `title:`
 * into a markdown item that declares none so that its name on Canvas stops
 * depending on its filename. Until now that ran on the create handler alone, so
 * an item this tool adopted rather than created took its name from its filename
 * indefinitely, and `renumber` — which renames files by the dozen — then
 * silently renamed it on Canvas. That is the whole coupling the write exists to
 * break, and creating an object and claiming one are the same moment for it.
 *
 * The flag is deliberately narrower than "any update": writing a title into a
 * file on every ordinary push would be sync editing the author's tree unasked,
 * which is a different and worse thing than the one it fixes. Only the pinned
 * direction that writes to Canvas carries it. Pull needs none — an
 * `update-local-item` writes the whole frontmatter, `title:` included.
 */
function adoptPair(ctx, mc, localItem, canvasItem) {
  // Of a create of this course that got no answer, the file here is the one
  // that was sent.
  const winner = ctx.policy.adopt ?? 'local';
  const action =
    winner === 'local'
      ? {
          type: 'update-canvas-item',
          folder: mc.folder,
          canvasModuleId: mc.canvasModuleId,
          itemPath: localItem.itemPath,
          title: localItem.title,
          canvasType: canvasItem.canvasType,
          canvasId: canvasItem.canvasId,
          pageUrl: canvasItem.pageUrl,
          moduleItemId: canvasItem.moduleItemId,
          indent: localItem.indent,
          localHash: localItem.localHash,
          ...publishedAfterUpdate(null, localItem, canvasItem),
          adopted: true,
        }
      : {
          type: 'update-local-item',
          folder: mc.folder,
          canvasModuleId: mc.canvasModuleId,
          itemPath: localItem.itemPath,
          title: canvasItem.title,
          canvasType: canvasItem.canvasType,
          canvasId: canvasItem.canvasId,
          pageUrl: canvasItem.pageUrl,
          moduleItemId: canvasItem.moduleItemId,
          indent: canvasItem.indent,
          canvasHash: canvasItem.canvasHash,
          canvasMarkdownHash: canvasItem.canvasMarkdownHash,
          canvasUpdatedAt: canvasItem.canvasUpdatedAt,
          readHash: localItem.localHash ?? null,
          ...lossesOf(canvasItem),
        };

  // Registered before the write is even attempted, and whether or not it goes
  // ahead: these two sets are what `planNewItems` reads, and a pair left out of
  // them is created on both sides — the duplication adoption exists to stop.
  ctx.claimedCanvas.add(canvasItem);
  ctx.adoptedLocal.add(localItem.itemPath);

  // A pair is a link between a path and a Canvas item, which is exactly what a
  // matched base row is, and everything downstream reads links through these
  // two maps. `decideOrdering` needs the Canvas sequence in local paths to
  // compare it with anything, and a reorder needs the module item id of every
  // slot it names.
  ctx.canvasOf.set(localItem.itemPath, canvasItem);
  ctx.basePathOf.set(canvasItem, localItem.itemPath);

  const entry = {
    moduleFolder: mc.folder,
    itemPath: localItem.itemPath,
    title: action.title,
    canvasType: canvasItem.canvasType,
    canvasId: canvasItem.canvasId,
    moduleItemId: canvasItem.moduleItemId,
    direction: winner,
    applied: false,
  };
  ctx.report.adopted.push(entry);

  if (
    action.type === 'update-local-item' &&
    (guardDirty(ctx, localItem, action, 'writing the Canvas version over it') ||
      guardLosses(ctx, action, canvasItem, localItem))
  ) {
    return;
  }
  // A pair that agrees on its publish state has it recorded by the write that
  // makes its row. One that does not is settled like any other without one.
  const agreed = agreedPublished(localItem, canvasItem);
  if (agreed !== null) action.published = agreed;
  entry.applied = emit(ctx, action);
  mc.adoptions.push(action);
  if (agreed === null) {
    planPublishState(ctx, mc, localItem.itemPath, null, localItem, canvasItem);
  }
}

/**
 * Pair the items neither side has a base row for, by type and title, so that
 * an object already sitting in Canvas is claimed rather than duplicated.
 *
 * **Only when the direction is pinned.** With both sides writable nothing can
 * say which of the two copies is the newer, and there is no base row to ask;
 * `sync` therefore still refuses the whole module (see `detectCollisions`).
 * With `push` or `pull` there is an answer, and it is the pinned side.
 *
 * Types have to match exactly. A local page does not adopt a Canvas assignment
 * of the same name: that is not an adoption but a conversion, and this tool
 * cannot do one. Every type is eligible otherwise, `sub_header` and the three
 * reference types included — adopting a quiz by title is the general form of
 * the one-type trick `push` already does.
 *
 * The title as it is written pairs first, and one that only compares equal, by
 * its case or its Unicode form, after it.
 *
 * **Ambiguity is never guessed at.** A title carried by two items on either
 * side says nothing about which claims which, so nothing is adopted for it and
 * the author is told; both sides fall through to the create path, exactly as
 * they did before this step existed.
 */
function planAdoptions(ctx, mc) {
  const { pairs, unclear } = adoptablePairs(ctx, mc);
  for (const [local, remote] of pairs) adoptPair(ctx, mc, local, remote);
  for (const [locals, remotes] of unclear) {
    ctx.report.decisions.push({
      kind: 'ambiguous-adoption',
      moduleFolder: mc.folder,
      title: locals[0].title,
      canvasType: locals[0].canvasType,
      localCandidates: locals.length,
      canvasCandidates: remotes.length,
      summary:
        `${mc.folder} holds ${locals.length} local and ${remotes.length} ` +
        `Canvas ${locals[0].canvasType} item(s) titled ` +
        `"${locals[0].title}", and nothing says which claims which. None of ` +
        'them was adopted. Give one of them a different title, or link them ' +
        'by hand in the sync state, then run again.',
    });
  }
}

/**
 * Whether Canvas lists an item and returned nothing behind it: the page, the
 * assignment, the discussion or the file is gone and its item was left. A
 * failure to read one is not this, and walls the module off before.
 */
function hasNothingBehind(item) {
  return item.recognised && item.canvasHash == null;
}

/**
 * The same of a page, an assignment or a discussion, which a push makes again
 * from the file here. What is left of it in the module has no publish state that
 * says anything, so the file's own word stands.
 */
function isGoneBehindItem(item) {
  return EMBEDDING_TYPES.has(item.canvasType) && hasNothingBehind(item);
}

/**
 * Whether an earlier run sent the create of this module or this item and got no
 * answer (`unanswered_creates` in the sync state): Canvas may have made it.
 * What is there under its name and of its type is taken for it, by a run that
 * pins no side as well, with the file here as what it is to hold. And its
 * publish state there is nobody's choice: Canvas makes each unpublished.
 */
function isOwnCreate(ctx, key) {
  return ctx.ownCreates.has(key);
}

/**
 * The type, the title and the ids that an earlier run kept when it sent the
 * create of the page, the assignment or the discussion of an item and got no
 * answer, or null for any other item. The mark of the place of an item in its
 * module is `true`.
 */
function lostCreateOf(ctx, itemPath) {
  const mark = ctx.ownCreates.get(itemPath);
  return mark?.type ? mark : null;
}

/** Whether an item on Canvas was there before such a create of its title. */
function wasThereBefore(ctx, item) {
  return [...ctx.ownCreates.values()].some(
    (mark) =>
      mark?.type === item.canvasType &&
      exactName(mark.title) === exactName(item.title) &&
      (mark.seen ?? [item.canvasId])
        .map(String)
        .includes(String(item.canvasId)),
  );
}

/**
 * What an earlier run made on Canvas for an item without hearing of it
 * (`lostCreateOf`), as far as that can be told: no module shows a page, an
 * assignment or a discussion that has no place in one yet, and a colleague can
 * have one of the same title. So it is the one of that type and title that is in
 * no module, that no row names and that was not there before the create.
 *
 * `object` is that one, where there is exactly one, and the file is of the type
 * that was sent. `candidates` has each that it may be otherwise, and `before` says
 * that the ids of what was there are not known, so that it may be any. With
 * `unreadable` nothing can be told, and the reason is why.
 *
 * @returns {{object?: object, candidates?: object[], before?: boolean,
 *   unreadable?: string}}
 */
function lostObject(ctx, item, mark) {
  const { objects, unreadable } = ctx.objects[mark.type] ?? { objects: [] };
  if (unreadable != null) {
    return { unreadable: `Canvas would not list its ${mark.type}s` };
  }
  if (ctx.unreadableModuleNames.length > 0) {
    const names = ctx.unreadableModuleNames.map((name) => `"${name}"`);
    return {
      unreadable: `Canvas would not say what is in ${names.join(' and ')}`,
    };
  }
  const named = new Set(
    [...ctx.baseRows.values()].flatMap(({ row }) => baseRowContentKeys(row)),
  );
  const candidates = objects.filter((object) => {
    if (exactName(object.title) !== exactName(mark.title)) return false;
    if (mark.seen?.map(String).includes(object.id)) return false;
    const keys = canvasItemKeys({
      canvasType: mark.type,
      canvasId: object.id,
      pageUrl: object.pageUrl,
    });
    return !keys.some(
      (key) =>
        named.has(key) || ctx.placements.has(key) || ctx.takenUp.has(key),
    );
  });
  const isOne = candidates.length === 1 && mark.seen != null;
  if (!isOne || mark.type !== item.canvasType) {
    return { candidates, before: mark.seen == null };
  }
  ctx.takenUp.add(`${mark.type}:${candidates[0].id}`);
  return { object: candidates[0] };
}

/**
 * The create of an item that an earlier run may have made already: of its module
 * item alone, on the object that run made (`lostObject`), which the executor
 * writes the file over as it does for one a row names (`planPlacement`), or the
 * whole create again, with what the author is told of it. None where nothing says
 * which of the two it is to be.
 */
function createAfterLost(ctx, mc, item, mark, action) {
  const isTold = writeLands(ctx, action.type) || writesNothing(ctx);
  const { object, candidates, before, unreadable } = lostObject(
    ctx,
    item,
    mark,
  );
  if (unreadable) {
    if (isTold) {
      ctx.report.skipped.push({
        kind: 'item',
        reason: 'perhaps-made',
        moduleFolder: mc.folder,
        itemPath: item.itemPath,
        action: action.type,
        remedy:
          `an earlier run got no answer when it made this ${mark.type}, and ` +
          `${unreadable}, so nothing says whether it is there. No run makes ` +
          'another before that is known: run it again.',
      });
    }
    return;
  }
  if (!object) {
    emit(ctx, action);
    if (isTold) {
      ctx.report.madeAnyway.push({
        itemPath: item.itemPath,
        canvasType: item.canvasType,
        sentAs: mark.type,
        title: mark.title,
        candidates,
        before,
      });
    }
    return;
  }
  const found = { canvasId: object.id, pageUrl: object.pageUrl };
  const applied = emit(ctx, {
    ...action,
    ...found,
    placing: true,
    takesUp: true,
  });
  if (!isTold) return;
  ctx.report.adopted.push({
    moduleFolder: mc.folder,
    itemPath: item.itemPath,
    title: action.title,
    canvasType: item.canvasType,
    ...found,
    moduleItemId: null,
    direction: 'local',
    takesUp: true,
    applied,
  });
}

/**
 * Which items `planAdoptions` pairs in a module, and which it cannot.
 *
 * A run that pins no side pairs only what an earlier run sent itself
 * (`isOwnCreate`).
 *
 * An item with nothing behind it is none of them. A pull has nothing to write
 * over the file here, and what a push makes for the file is another object:
 * Canvas gives it an id and an address of its own, and an item stays on the
 * object it was made for. The file gets an item of its own (`planNewItems`).
 */
function adoptablePairs(ctx, mc) {
  const pinned = Boolean(ctx.policy.adopt);
  if (
    !(pinned || ctx.ownCreates.size > 0) ||
    !mc.localModule ||
    !mc.canvasModule
  ) {
    return { pairs: [], unclear: [] };
  }
  const here = mc.localModule.items.filter(
    (item) =>
      !ctx.baseRows.has(item.itemPath) &&
      (pinned || isOwnCreate(ctx, item.itemPath)) &&
      // A path the author has not yet confirmed as a rename is held out of
      // the truth table entirely, and binding it to a Canvas object would be
      // deciding the very question that is being asked.
      !ctx.pendingRenameTargets.has(item.itemPath),
  );
  const there = mc.canvasModule.items.filter(
    (item) =>
      item.recognised &&
      !ctx.claimedCanvas.has(item) &&
      !hasNothingBehind(item) &&
      // A run that pins no side takes only what the create of an earlier one
      // made, and a page that was there before that is somebody else's.
      (pinned || !wasThereBefore(ctx, item)),
  );
  return pairByKeys(here, there, [
    (item) => adoptionKey(item.canvasType, item.title, exactName),
    (item) => adoptionKey(item.canvasType, item.title),
  ]);
}

/**
 * Give the row an adoption makes its slot in `item_order`: that of the file in
 * its module, among the files this run creates beside it (`layout`).
 *
 * A row recorded without one goes at the end. The base then differed from two
 * sides that agree, and the next run had a `record-base-order` to carry out:
 * a changed sync state to commit after a run with nothing to do.
 *
 * Not while the module's order is frozen. Nothing compared the two sides then,
 * so the slot here is not known to be the one they share, and recorded as such
 * it would have a later run read the difference as a reorder on Canvas.
 */
function placeAdopted(mc, decision, layout) {
  if (decision.mode === 'frozen') return;
  const landed = layout ? predecessorsIn(layout.landed) : null;
  for (const action of mc.adoptions) {
    action.predecessors =
      landed?.get(action.itemPath) ?? localPredecessors(mc, action.itemPath);
  }
}

// ---------------------------------------------------------------------------
// New items
// ---------------------------------------------------------------------------

/**
 * Where each Canvas item is written locally, re-rooted onto the folders this
 * module is actually bound to.
 *
 * `gatherCanvas` derives every suggested path from the Canvas module's name and
 * position, because it does not read the base: a module called "Classes:
 * ArrayList, Random and String" suggests `03-classes-arraylist-random-and-
 * string/`. The module may well be bound to `03-classes/` instead — a folder
 * renamed or shortened locally, or a module renamed on Canvas after it was
 * first pulled — and `buildModuleContexts` binds it there by its Canvas id.
 * Taken as-is, the suggestion wrote every new item into a second folder that
 * no module owned, while the state filed the rows under the right module with
 * the wrong prefix.
 *
 * The same holds one level down. A text header the state already tracks has a
 * local subfolder, and the items Canvas puts under it belong there, whatever
 * name its Canvas title derives today. A header new on Canvas has no subfolder
 * yet, so its derived name stands, under the module's real folder.
 *
 * The gather's grouping is kept: a suggested path one segment below the
 * suggested folder is a module-level item, two segments is an item inside the
 * header whose own suggested path is the first of them. Only the folders are
 * replaced. A module new here (`create-local-module`), or one whose suggested
 * folder is not known, keeps the suggestions untouched. A module whose folder
 * was deleted here and comes back (`mc.made`) is not new: its rows still name
 * the folder and the subfolders it had.
 *
 * @returns {Map<object, string>} Canvas item to the local path it is written to.
 */
function planCreatedPaths(ctx, mc) {
  const paths = new Map();
  const suggestedFolder = mc.canvasModule && mc.canvasModule.suggestedFolder;
  if (!mc.localModule && !mc.made) return paths;
  if (!suggestedFolder || mc.folder == null) return paths;

  const prefix = `${suggestedFolder}/`;
  const headerDirs = new Map();
  for (const item of mc.canvasModule.items) {
    if (item.canvasType !== 'sub_header' || !item.suggestedPath) continue;
    const tracked = ctx.basePathOf.get(item);
    if (tracked && (mc.made || mc.localModule.byPath.has(tracked))) {
      headerDirs.set(item.suggestedPath, tracked);
    }
  }

  for (const item of mc.canvasModule.items) {
    const suggested = item.suggestedPath;
    if (!suggested || !suggested.startsWith(prefix)) continue;
    const segments = suggested.slice(prefix.length).split('/');
    if (segments.length === 1) {
      paths.set(item, `${mc.folder}/${segments[0]}`);
    } else if (segments.length === 2) {
      const header = `${prefix}${segments[0]}`;
      const dir = headerDirs.get(header) ?? `${mc.folder}/${segments[0]}`;
      paths.set(item, `${dir}/${segments[1]}`);
    }
  }
  return paths;
}

/**
 * Give a text header back its folder, where the folder was deleted here and
 * Canvas has an item under the header that this side never had.
 *
 * That item is written into a subfolder, so the subfolder comes back whatever
 * the run does about the header. Left at that, the folder had no
 * `_category_.json` and no row of its own, under a number that need not be the
 * old one, and with `--prune-canvas` the header it stands for was deleted in
 * the same run: the next one then had a folder to put right or a header to make
 * again. So the header takes part as the folder it was, at the path its row
 * has, and the run writes it (`planNewItems`). What else was in the folder
 * stays deleted here.
 */
function restoreFolders(ctx, mc) {
  if (!mc.canvasModule || (!mc.localModule && !mc.made)) return;
  if (!writeLands(ctx, 'create-local-item') && !writesNothing(ctx)) return;

  const adopted = new Set(
    adoptablePairs(ctx, mc).pairs.map(([, remote]) => remote),
  );
  const isNew = (item) =>
    item.recognised &&
    !hasNothingBehind(item) &&
    !ctx.claimedCanvas.has(item) &&
    !adopted.has(item);
  for (const entry of mc.baseRows) {
    const { itemPath, row } = entry;
    const header = ctx.canvasOf.get(itemPath);
    if (
      row.canvas_type !== 'sub_header' ||
      mc.localModule?.byPath.has(itemPath) ||
      ctx.pendingRenameSources.has(itemPath) ||
      !header?.suggestedPath ||
      header.canvasModuleId !== mc.canvasModuleId ||
      belowSkippedFolder(ctx, entry)
    ) {
      continue;
    }
    const under = `${header.suggestedPath}/`;
    const gains = mc.canvasModule.items.some(
      (item) => item.suggestedPath?.startsWith(under) && isNew(item),
    );
    if (!gains) continue;

    mc.restored.set(itemPath, header);
    // A module whose own folder comes back has no files to find a place among.
    if (!mc.localModule) continue;
    const { items, byPath } = mc.localModule;
    const folder = normaliseLocalItem(
      {
        itemPath,
        title: header.title,
        canvasType: 'sub_header',
        indent: header.indent,
        published: header.published,
        localHash: row.local_hash,
      },
      mc.folder,
    );
    // Where a scan of the module would have it.
    const own = prefixOf(itemPath) ?? 0;
    const after = items.findIndex(
      (item) =>
        dirOf(item.itemPath) === mc.folder &&
        (prefixOf(item.itemPath) ?? 0) > own,
    );
    items.splice(after === -1 ? items.length : after, 0, folder);
    byPath.set(itemPath, folder);
  }
}

/** The numeric prefix of a path's last segment, or null for one without. */
function prefixOf(itemPath) {
  const match = itemPath.slice(itemPath.lastIndexOf('/') + 1).match(/^(\d+)-/);
  return match ? Number(match[1]) : null;
}

/** A path's directory, which for an item path is always POSIX. */
function dirOf(itemPath) {
  const slash = itemPath.lastIndexOf('/');
  return slash === -1 ? '' : itemPath.slice(0, slash);
}

/** A path's last segment with its numeric prefix taken off. */
function slugOf(itemPath) {
  return itemPath.slice(itemPath.lastIndexOf('/') + 1).replace(/^\d+-/, '');
}

/** `slug` numbered `number`, in `dir`, the way `renumberPath` spells it. */
function numbered(dir, number, slug) {
  return `${dir}/${String(number).padStart(2, '0')}-${slug}`;
}

/**
 * Which paths of a module are spoken for by a row without a file: the item is
 * still on Canvas, its file goes in this run, or both are gone.
 *
 * A path is the key of a row, so an item written or renamed to one of these
 * would share its row with another item: the prune that follows deletes the row
 * of the new one, and the next run makes that a second time. `held` answers for
 * the rows that stay or go with a delete, `any` for those this run only drops
 * as well. A folder counts for every row in it. A folder that is here does not:
 * the rows in it move along with it.
 */
function leftoverRows(ctx, mc) {
  const pruned = locallyDeletedPaths(ctx, mc);
  const here = new Set(
    (mc.localModule ? mc.localModule.items : [])
      .map((item) => item.itemPath)
      .filter((itemPath) => !underAny(itemPath, pruned)),
  );
  const rows = mc.baseRows
    .map((entry) => entry.itemPath)
    .filter((itemPath) => !here.has(itemPath));
  const among = (paths) => (itemPath) =>
    !here.has(itemPath) && paths.some((row) => underAny(row, [itemPath]));
  return {
    held: among(rows.filter((itemPath) => !mc.droppedRows.has(itemPath))),
    any: among(rows),
  };
}

/** The first number from `number` on whose path, `at(number)`, is not `taken`. */
function firstFree(number, at, taken) {
  let free = number;
  while (taken(at(free))) free += 1;
  return free;
}

/**
 * The derived paths of the items new on Canvas in a module that has no files
 * here, past every path a row still holds (`leftoverRows`): a module whose
 * folder was deleted here and comes back has such rows. An item after one that
 * moved up moves up as far, so the order stays, and what is under a header goes
 * with it. So does an item after a header that keeps its own folder
 * (`restoreFolders`), where that has the higher number.
 */
function clearOfRows(ctx, mc, fresh, derived) {
  const { held } = leftoverRows(ctx, mc);
  const paths = new Map();
  const moved = new Map();
  const shift = new Map();
  const restored = new Map([...mc.restored].map(([at, item]) => [item, at]));
  for (const item of mc.canvasModule.items) {
    const target = derived.get(item) ?? item.suggestedPath;
    if (!target) continue;
    if (restored.has(item)) {
      const by = prefixOf(restored.get(item)) - prefixOf(target);
      shift.set(mc.folder, Math.max(shift.get(mc.folder) ?? 0, by));
      continue;
    }
    if (!fresh.includes(item)) continue;
    const dir = moved.get(dirOf(target)) ?? dirOf(target);
    const own = prefixOf(target);
    const by = shift.get(dir) ?? 0;
    const at = (number) =>
      number === own
        ? `${dir}/${basenameOf(target)}`
        : numbered(dir, number, slugOf(target));
    const number = own === null ? null : firstFree(own + by, at, held);
    if (number !== null) shift.set(dir, number - own);
    paths.set(item, at(number));
    moved.set(target, at(number));
  }
  return paths;
}

/**
 * Where the items new on Canvas are written, what number each takes, and how
 * the rest of the module moves to make room — so that the local files follow
 * Canvas's order by the end of the run that created them.
 *
 * The number in a suggested path is the item's Canvas position. In a module
 * that already has local files that is the wrong number twice over: the local
 * numbering need not count the way Canvas does (10, 20, 30, or a local item
 * Canvas does not hold), and an item Canvas inserted in the middle takes the
 * number of a file already there. Canvas order A, N, B, C over local 01-a,
 * 02-b, 03-c pulled N as `02-n.md` beside `02-b.md`, which sorts after B; the
 * next run then read both sides as reordered and asked which one won.
 *
 * So the module's desired local sequence is built first, and the numbers are
 * read off it:
 *
 * - **The known items** keep the order the run's decision gives them: Canvas's
 *   when Canvas wins it, each local-only item after its local neighbour
 *   (`canvasWinsSequence`), the local one otherwise. A path this run deletes
 *   locally is left out.
 * - **Each new item** is inserted, in Canvas order, after the nearest item
 *   before it on Canvas that is already in the sequence, by the rule
 *   `moduleTree`'s `slotAfter` keeps for both: after that item and everything
 *   inside it when it is a sibling, at the top of the subfolder when it is the
 *   item's own text header, after the subfolder holding it when it is nested
 *   and the new item is not. Then past any sibling Canvas does not hold (a
 *   local-only file, or a subfolder of them).
 *
 * That last step is the tie rule. Either way of breaking the tie makes a
 * `sync` agree with itself. Under `sync` the local-only items go up to Canvas
 * in the same run, each after the nearest of its predecessors in this
 * sequence that Canvas already holds (`canvasPositions` and the
 * `predecessors` read off it). Before the first of them, Canvas holds this
 * sequence minus them, in this order, and each create keeps it so, so Canvas
 * ends up equal to it whatever order the creates run in. Putting the new item
 * after the local-only items is the choice that renames the fewest of the
 * author's files: in a module whose order nobody changed, they stay where
 * they are.
 *
 * **Numbering** follows the decision:
 *
 * - `canvas`: the existing contract of a Canvas-wins reorder, one number per
 *   item straight through the module (`emitReorder`), new items included.
 * - `none`: as few renames as will do, and only in a directory that receives a
 *   new item. A sibling keeps its number while it is still above the one
 *   before it, otherwise it takes the next; a new item takes the next. A
 *   course numbered 10, 20, 30 stays so, and the common case, an item appended
 *   at the end, renames nothing at all. A directory holding a file with no
 *   numeric prefix is not renumbered, since its order is not the prefixes'.
 * - `local`, `frozen`, and any run that does not write locally: each new item
 *   goes at the end of its directory, numbered after the highest prefix there,
 *   and nothing else moves. When the local order won, Canvas is told the same
 *   sequence, new items included, by the reorder the win already makes.
 *
 * No number is given out that would put an item on the path of a row without a
 * file (`leftoverRows`); the next one is. The exception is the row of an item
 * that is gone on both sides, which a new item written straight to that path
 * takes over: an item deleted on both sides and made again on Canvas then
 * renumbers nothing.
 *
 * A new item is written straight to its final name when no file in its
 * directory holds that number yet, and otherwise to a free number above them
 * all, from which the reorder moves it into place. Paths here are as they
 * stand when the create runs; the reorder renames a renumbered text header and
 * everything in it together.
 *
 * `landed` is the module's order as its files stand once the creates have
 * run, before any reorder: the desired sequence, except that a new item
 * written to a free number above the rest sits at the end of its directory,
 * which is also where every new item goes under `local`, `frozen` and a run
 * that does not write locally. A pull records each create into `item_order`
 * after its predecessors in it (`create-local-item`'s `predecessors`), so a
 * run that renumbers nothing leaves the base order the files are in. A run
 * whose reorder does renumber rewrites `item_order` from the disk anyway.
 *
 * @returns {{createPath: Map<object, string>,
 *   finalPath: (itemPath: string) => string, canvasPositions: Map|null,
 *   landed: string[], reorder: object|null, handled: boolean}} `finalPath`
 *   says where a path is once the reorder has run. `handled` says the ordering
 *   of this module is decided here, and `emitOrdering` takes `reorder` (which
 *   may be null) instead of the decision's own.
 */
function layoutCreatedItems(ctx, mc, decision, fresh) {
  const derived = planCreatedPaths(ctx, mc);
  const willCreate = writeLands(ctx, 'create-local-item') || writesNothing(ctx);
  const mode = willCreate ? decision.mode : 'append';
  const localSeq = mc.localModule.items.map((item) => item.itemPath);
  const canvasHolds = new Set(decision.canvasSeq || []);

  // Every number already taken in each directory, by the files as they stand.
  const held = new Map();
  const hold = (dir, number) => {
    if (number == null) return;
    if (!held.has(dir)) held.set(dir, new Set());
    held.get(dir).add(number);
  };
  for (const itemPath of localSeq) hold(dirOf(itemPath), prefixOf(itemPath));
  const nextFree = (dir) => Math.max(0, ...(held.get(dir) || [])) + 1;
  const leftover = leftoverRows(ctx, mc);

  // Where each new item goes, by directory. A created header's children have
  // to follow it to whatever name the header is written under, which is only
  // known once it is placed: `placeAt` records it, and each branch below reads
  // it back before placing a child.
  const createdDirs = new Map();
  const placements = fresh.map((item) => {
    const target = derived.get(item) ?? item.suggestedPath;
    return {
      item,
      dir: dirOf(target),
      slug: slugOf(target),
      target,
      path: null,
    };
  });
  const placeAt = (placement, number) => {
    placement.path = numbered(placement.dir, number, placement.slug);
    hold(placement.dir, number);
    createdDirs.set(placement.target, placement.path);
  };

  const result = {
    createPath: new Map(),
    finalPath: (itemPath) => itemPath,
    canvasPositions: null,
    landed: [],
    reorder: null,
    handled: false,
  };
  const finish = () => {
    for (const placement of placements) {
      result.createPath.set(placement.item, placement.path);
    }
    return result;
  };

  if (mode !== 'canvas' && mode !== 'none') {
    const sequence = [...localSeq];
    const moduleItemIds = new Map();
    for (const placement of placements) {
      placement.dir = createdDirs.get(placement.dir) ?? placement.dir;
      const at = (number) => numbered(placement.dir, number, placement.slug);
      placeAt(placement, firstFree(nextFree(placement.dir), at, leftover.held));
      sequence.splice(
        endOfDirectory(sequence, placement.dir, mc.folder),
        0,
        placement.path,
      );
      moduleItemIds.set(placement.path, placement.item.moduleItemId);
    }
    result.landed = sequence;
    if (mode === 'local') {
      result.handled = true;
      result.reorder = {
        type: 'reorder-canvas-module',
        folder: mc.folder,
        canvasModuleId: mc.canvasModuleId,
        order: sequence.map((itemPath, index) => ({
          itemPath,
          moduleItemId: moduleItemIds.has(itemPath)
            ? moduleItemIds.get(itemPath)
            : (ctx.canvasOf.get(itemPath)?.moduleItemId ?? null),
          position: index + 1,
          ...(isGoneFromCanvas(ctx, itemPath) ? { gone: true } : {}),
        })),
      };
    }
    return finish();
  }

  // The desired sequence, as paths named the way they will be when the
  // creates have run. Provisional names are settled below, once every new item
  // has its slot; until then a new item stands in under a placeholder key.
  const pruned = locallyDeletedPaths(ctx, mc);
  const known =
    mode === 'canvas'
      ? canvasWinsSequence(ctx, mc, localSeq, decision.canvasSeq)
      : localSeq.filter((p) => !underAny(p, pruned));
  const sequence = known.map((path) => ({ path, placement: null }));
  const keyOf = (entry) => entry.path ?? entry.placement.key;
  const isOnCanvas = new Set(canvasHolds);
  placements.forEach((placement, index) => {
    placement.key = `\0new${index}`;
    isOnCanvas.add(placement.key);
  });

  const items = mc.canvasModule.items;
  // Keys stand for paths in the containment tests below, so a new item's key
  // has to read as living in its directory: that is what `dirKey` gives it.
  const dirKey = new Map();
  const dirOfKey = (key) => (dirKey.has(key) ? dirKey.get(key) : dirOf(key));
  const tree = moduleTree(sequence, keyOf, dirOfKey, mc.folder);
  const indexOfKey = tree.indexOf;
  // A created header's key is the directory its children sit in.
  const headerKey = new Map();

  for (const placement of placements) {
    const dir = headerKey.get(dirOf(placement.target)) ?? placement.dir;
    dirKey.set(placement.key, dir);
    headerKey.set(placement.target, placement.key);

    let anchor = null;
    for (let at = items.indexOf(placement.item) - 1; at >= 0; at -= 1) {
      const earlier = items[at];
      const own = placements.find((p) => p.item === earlier);
      const key = own ? own.key : ctx.basePathOf.get(earlier);
      if (key != null && indexOfKey(key) !== -1) {
        anchor = key;
        break;
      }
    }

    let index = tree.slotAfter(anchor, dir);
    while (index < sequence.length) {
      const top = tree.inside(keyOf(sequence[index]), dir);
      if (top === null || isOnCanvas.has(top)) break;
      index += 1;
    }
    sequence.splice(index, 0, { path: null, placement });
  }

  // The number each entry ends on: the first from `number` on that puts it on
  // no path of a row without a file. `takenOver` holds the numbers under which
  // a new item takes over such a row: no other one may be parked there first.
  const finals = new Map();
  const finalDirs = new Map();
  const takenOver = new Set();
  const settle = (entry, number) => {
    const key = keyOf(entry);
    const dir = finalDirs.get(dirOfKey(key)) ?? dirOfKey(key);
    const slug = entry.placement ? entry.placement.slug : slugOf(entry.path);
    const at = (n) => numbered(dir, n, slug);
    const canTakeOver = (path) =>
      entry.placement !== null && !held.get(dir)?.has(prefixOf(path));
    const final = firstFree(
      number,
      at,
      (path) =>
        leftover.held(path) || (leftover.any(path) && !canTakeOver(path)),
    );
    if (leftover.any(at(final))) takenOver.add(`${dir}/${final}`);
    if (entry.placement) finalDirs.set(key, at(final));
    finals.set(key, final);
    return final;
  };
  if (mode === 'canvas') {
    let previous = 0;
    for (const entry of sequence) previous = settle(entry, previous + 1);
  } else {
    for (const dir of new Set(placements.map((p) => dirKey.get(p.key)))) {
      const children = sequence.filter((e) => dirOfKey(keyOf(e)) === dir);
      if (children.some((e) => e.path !== null && prefixOf(e.path) === null)) {
        continue;
      }
      let previous = 0;
      for (const entry of children) {
        const own = entry.path !== null ? prefixOf(entry.path) : null;
        previous = settle(
          entry,
          own !== null && own > previous ? own : previous + 1,
        );
      }
    }
  }

  // Settle each new item's name, in sequence order so a created header is
  // named before its children are placed under it.
  const nameOf = new Map();
  for (const entry of sequence) {
    if (entry.placement === null) continue;
    const placement = entry.placement;
    const dirAsKey = dirKey.get(placement.key);
    placement.dir = nameOf.get(dirAsKey) ?? dirAsKey;
    const wanted = finals.get(placement.key);
    const taken = held.get(placement.dir);
    placement.inSlot = wanted != null && !(taken && taken.has(wanted));
    const at = (number) => numbered(placement.dir, number, placement.slug);
    placeAt(
      placement,
      placement.inSlot
        ? wanted
        : firstFree(
            nextFree(placement.dir),
            at,
            (path) =>
              leftover.any(path) ||
              takenOver.has(`${placement.dir}/${prefixOf(path)}`),
          ),
    );
    nameOf.set(placement.key, placement.path);
    entry.path = placement.path;
  }

  // Where the files are once the creates have run. A new item that could not
  // take its number sits at the end of its directory, everything inside it
  // with it, until the reorder moves it; in a directory left unnumbered, one
  // holding a file with no prefix, no reorder ever does.
  const landed = sequence.map((entry) => entry.path);
  for (const entry of sequence) {
    if (entry.placement === null || entry.placement.inSlot) continue;
    const own = (p) => p === entry.path || p.startsWith(`${entry.path}/`);
    const block = landed.filter(own);
    const rest = landed.filter((p) => !own(p));
    rest.splice(
      endOfDirectory(rest, entry.placement.dir, mc.folder),
      0,
      ...block,
    );
    landed.splice(0, landed.length, ...rest);
  }
  result.landed = landed;

  const order = [];
  sequence.forEach((entry) => {
    const created = entry.placement !== null || mc.restored.has(entry.path);
    const number = finals.get(entry.placement?.key ?? entry.path);
    if (number == null) return;
    if (mode === 'none' && prefixOf(entry.path) === number) return;
    order.push({
      itemPath: entry.path,
      position: number,
      ...(created ? { created: true } : {}),
    });
  });

  result.handled = true;
  result.finalPath = finalPathsOf(order);
  if (order.length > 0) {
    result.reorder = {
      type: 'reorder-local-module',
      folder: mc.folder,
      canvasModuleId: mc.canvasModuleId,
      order,
    };
  }
  if (writeLands(ctx, 'create-canvas-item') || writesNothing(ctx)) {
    result.canvasPositions = new Map(
      sequence.map((entry, index) => [entry.path, index + 1]),
    );
  }
  return finish();
}

/** The index just past the last path inside `dir`, or past its own entry. */
function endOfDirectory(sequence, dir, moduleFolder) {
  if (dir === moduleFolder) return sequence.length;
  let index = sequence.indexOf(dir);
  if (index === -1) return sequence.length;
  while (
    index + 1 < sequence.length &&
    sequence[index + 1].startsWith(`${dir}/`)
  ) {
    index += 1;
  }
  return index + 1;
}

/**
 * Containment over a module's desired sequence, and the one rule for where an
 * item goes in it: `slotAfter`.
 *
 * Shared by the two places that insert into such a sequence, so they cannot
 * drift apart: `layoutCreatedItems`, placing an item new on Canvas after the
 * nearest item before it on Canvas, and `canvasWinsSequence`, placing a
 * local-only item after the nearest item before it locally. Under `sync` the
 * one sequence names both the local renumber and the Canvas creates, so a
 * second rule would put the two sides out of step.
 *
 * `slotAfter(anchor, dir)` is the index an item in directory `dir` goes in at,
 * `anchor` being the nearest item before it already in the sequence:
 *
 * - no anchor: the start of its directory, right after the directory's text
 *   header, or at the top of the module;
 * - its own text header: the top of that subfolder, right after the header;
 * - a sibling, or anything inside a sibling subfolder: after that sibling and
 *   everything inside it;
 * - anything else, outside its directory: the end of its directory.
 *
 * Entries are read through `keyOf`, and a key's directory through `dirOfKey`,
 * so a caller can hold placeholders for paths not named yet. The sequence is
 * read live, so it may be spliced between calls.
 *
 * @param {Array} sequence
 * @param {(entry: *) => string} keyOf
 * @param {(key: string) => string} dirOfKey
 * @param {string} moduleFolder
 */
function moduleTree(sequence, keyOf, dirOfKey, moduleFolder) {
  const indexOf = (key) => sequence.findIndex((e) => keyOf(e) === key);
  // The ancestor of `key`, or `key` itself, that sits directly in `dir`.
  const inside = (key, dir) => {
    for (let at = key; at && at !== moduleFolder; at = dirOfKey(at)) {
      if (dirOfKey(at) === dir) return at;
    }
    return null;
  };
  const endOfSubtree = (key) => {
    let index = indexOf(key);
    while (
      index + 1 < sequence.length &&
      inside(keyOf(sequence[index + 1]), key) !== null
    ) {
      index += 1;
    }
    return index + 1;
  };
  const slotAfter = (anchor, dir) => {
    if (anchor === null) return dir === moduleFolder ? 0 : indexOf(dir) + 1;
    if (anchor === dir) return indexOf(anchor) + 1;
    const sibling = inside(anchor, dir);
    if (sibling !== null) return endOfSubtree(sibling);
    return dir === moduleFolder ? sequence.length : endOfSubtree(dir);
  };
  return { indexOf, inside, slotAfter };
}

/**
 * Emit the module's reorder: the one `layoutCreatedItems` built when items new
 * on Canvas had to be placed, the decision's own otherwise.
 *
 * A layout that inserted items into a module whose order nobody changed has
 * no ordering entry yet, and gets one here, so the report says why files were
 * renumbered.
 *
 * Otherwise, a decision carrying a `repair` gets a `record-base-order`. Not
 * beside a reorder this run emits: one that runs in full rewrites
 * `item_order` itself, and one that does not has left no order to record.
 */
function emitOrdering(ctx, mc, decision, layout) {
  if (layout && layout.handled) {
    if (layout.reorder) {
      let entry = decision.entry;
      if (!entry) {
        entry = {
          folder: mc.folder,
          winner: 'canvas',
          skipped: false,
          reason: 'new on Canvas, numbered into its Canvas slot',
          base: null,
          local: null,
          canvas: null,
          applied: false,
        };
        ctx.report.ordering.push(entry);
      }
      entry.applied = emit(ctx, layout.reorder);
      if (entry.applied) return;
    }
  } else if (decision.mode === 'canvas' || decision.mode === 'local') {
    decision.entry.applied = emitReorder(
      ctx,
      mc,
      decision.mode,
      decision.localSeq,
      decision.canvasSeq,
    );
    return;
  }
  if (decision.repair) planBaseOrderRepair(ctx, mc, decision.repair);
}

/**
 * Record the order local and Canvas already share as the module's base order,
 * where the base order is the only one of the three out of step.
 *
 * Bookkeeping on the `base` side, like `refresh-base-hash`: `emit` lets it
 * through under `sync`, `push` and `pull` alike, withholds it under `status`,
 * and the report never counts it, since nothing changed on either side.
 *
 * `order` is the shared sequence over the paths base, local and Canvas all
 * hold, already in this run's re-keyed paths (`applyRenames`). A path linked
 * on one side only is left out: its slot is a membership question, and the
 * executor keeps it after the path it follows now.
 */
function planBaseOrderRepair(ctx, mc, order) {
  emit(ctx, { type: 'record-base-order', folder: mc.folder, order });
}

/**
 * The module items of `itemPaths` that Canvas has under an id their rows do not
 * name, by path, or null when there are none.
 *
 * A row lacks the id when the run that made the item was cut off before the
 * answer, and has another when somebody took the item out in Canvas and added
 * it again. The run records the one it found, and does so after the creates,
 * which take their slot by it (`canvasSlotAfter` in `lib/sync/apply.js`).
 */
function itemsFoundAnew(ctx, itemPaths) {
  const found = {};
  for (const itemPath of itemPaths ?? []) {
    const id = ctx.canvasOf.get(itemPath)?.moduleItemId;
    const recorded = ctx.baseRows.get(itemPath)?.row?.module_item_id;
    if (id != null && String(id) !== String(recorded)) found[itemPath] = id;
  }
  return Object.keys(found).length > 0 ? found : null;
}

/**
 * Everything the sync state has never seen, on either side.
 *
 * @returns {object|null} The layout of the items new on Canvas, for
 *   `emitOrdering`; see `layoutCreatedItems`.
 */
function planNewItems(ctx, mc, positions, decision) {
  const unclaimed = mc.canvasModule
    ? mc.canvasModule.items.filter(
        (item) => item.recognised && !ctx.claimedCanvas.has(item),
      )
    : [];
  const fresh = unclaimed.filter((item) => !hasNothingBehind(item));
  for (const item of unclaimed.filter(hasNothingBehind)) {
    ctx.report.nothingBehind.push({
      moduleFolder: mc.folder,
      canvasType: item.canvasType,
      moduleItemId: item.moduleItemId,
      title: item.title,
    });
  }
  const layout =
    mc.localModule && fresh.length > 0
      ? layoutCreatedItems(ctx, mc, decision, fresh)
      : null;
  // The sequence the module ends in, when this run decides one other than the
  // local order: the layout's, or with nothing new on Canvas, the Canvas win's
  // own. Every item this run puts into the module on Canvas follows it rather
  // than the local order, which in a Canvas-wins run would put Canvas out of
  // step with the files the same run renumbers: a create, a placement, and a
  // move in from another module alike. The local order goes wrong there when
  // Canvas reordered a subfolder and the item comes right after it. Its last
  // local predecessor is then the subfolder's last child locally, which on
  // Canvas is not the end of the subfolder.
  let endsIn = null;
  if (layout && layout.canvasPositions) {
    endsIn = [...layout.canvasPositions.keys()];
  } else if (!layout && decision.mode === 'canvas') {
    endsIn = canvasWinsSequence(ctx, mc, decision.localSeq, decision.canvasSeq);
  }
  const canvasPositions = endsIn
    ? new Map(endsIn.map((itemPath, index) => [itemPath, index + 1]))
    : positions;
  const canvasPredecessors = endsIn ? predecessorsIn(endsIn) : null;
  // The item's slot in `item_order` follows the files instead
  // (`basePredecessors`): they keep the local order unless this run's
  // renumber lands, and that rewrites all of `item_order`. Under `push` it
  // never lands, and a row recorded by its Canvas slot split a subfolder
  // Canvas had reordered, so the base differed from both sides and the next
  // run read both as reordered.
  const slotOf = (itemPath) => {
    const slot = {
      position:
        canvasPositions.get(itemPath) ?? positions.get(itemPath) ?? null,
      predecessors: localPredecessors(mc, itemPath),
    };
    if (canvasPredecessors?.has(itemPath)) {
      slot.basePredecessors = slot.predecessors;
      slot.predecessors = canvasPredecessors.get(itemPath);
    }
    const foundAs = itemsFoundAnew(ctx, slot.predecessors);
    return foundAs ? { ...slot, foundAs } : slot;
  };

  for (const action of mc.heldPlacements) {
    if (mc.heldCreates) break;
    emit(ctx, { ...action, ...slotOf(action.itemPath) });
  }

  if (mc.localModule && !mc.heldCreates) {
    for (const item of mc.localModule.items) {
      if (ctx.baseRows.has(item.itemPath)) continue;
      if (ctx.adoptedLocal.has(item.itemPath)) continue;
      if (ctx.pendingRenameTargets.has(item.itemPath)) continue;
      const action = {
        type: 'create-canvas-item',
        folder: mc.folder,
        canvasModuleId: mc.canvasModuleId,
        itemPath: item.itemPath,
        title: item.title,
        canvasType: item.canvasType,
        indent: item.indent,
        // The quiz is there already, and has a state of its own.
        ...(item.canvasType === 'quiz'
          ? publishedOfExisting(ctx, item)
          : publishedOfCreate(item)),
        ...slotOf(item.itemPath),
      };
      const mark = lostCreateOf(ctx, item.itemPath);
      if (mark) createAfterLost(ctx, mc, item, mark, action);
      else emit(ctx, action);
    }
  }

  if (!mc.canvasModule) return layout;
  const created = layout
    ? layout.createPath
    : clearOfRows(ctx, mc, fresh, planCreatedPaths(ctx, mc));
  // Where each create lands among the files, for the slot the executor gives
  // it in `item_order`. A module new on Canvas has no layout and needs none:
  // its creates run in Canvas order, the order its files are numbered in, and
  // each one recorded last is recorded in place. One whose folder comes back
  // has rows of before in that order, among which the files go by their names.
  const toWrite = [
    ...[...mc.restored].map(([itemPath, item]) => [item, itemPath]),
    ...fresh.map((item) => [item, created.get(item) ?? item.suggestedPath]),
  ];
  const sequence =
    layout?.landed ??
    (mc.made
      ? [
          ...mc.baseRows.map((entry) => entry.itemPath),
          ...toWrite.map(([, itemPath]) => itemPath),
        ].sort(compareItemPaths)
      : null);
  const landedPredecessors = sequence ? predecessorsIn(sequence) : null;
  for (const [item, itemPath] of toWrite) {
    // The row of an item that is gone on both sides goes before the new one is
    // written, and not in an action of its own, which would come after it.
    const replacesRow =
      (writeLands(ctx, 'create-local-item') || writesNothing(ctx)) &&
      mc.droppedRows.delete(itemPath);
    emit(ctx, {
      type: 'create-local-item',
      folder: mc.folder,
      itemPath,
      ...(replacesRow ? { replacesRow } : {}),
      // Where the file is once the run is over, which differs from `itemPath`
      // when the module's reorder moves it into its slot. Only the report
      // reads it; the executor writes `itemPath`.
      targetPath: layout ? layout.finalPath(itemPath) : itemPath,
      ...(landedPredecessors
        ? { predecessors: landedPredecessors.get(itemPath) ?? [] }
        : {}),
      canvasModuleId: item.canvasModuleId,
      moduleItemId: item.moduleItemId,
      canvasType: item.canvasType,
      rawType: item.rawType,
      canvasId: item.canvasId,
      pageUrl: item.pageUrl,
      title: item.title,
      indent: item.indent,
      position: item.position,
      published: item.published,
      canvasHash: item.canvasHash,
      canvasMarkdownHash: item.canvasMarkdownHash,
      canvasUpdatedAt: item.canvasUpdatedAt,
      ...lossesOf(item),
    });
  }
  return layout;
}

// ---------------------------------------------------------------------------
// Ordering
// ---------------------------------------------------------------------------

/**
 * The paths a `delete-local-item` planned for this module so far will remove.
 *
 * Every per-item decision runs before the ordering does (`planModule`), so by
 * then the list is complete for the module.
 */
function locallyDeletedPaths(ctx, mc) {
  return ctx.report.actions
    .filter(
      (action) =>
        action.type === 'delete-local-item' && action.folder === mc.folder,
    )
    .map((action) => action.itemPath);
}

/** Whether a path is one of `roots`, or inside one of them (a text header). */
function underAny(itemPath, roots) {
  return roots.some(
    (root) => itemPath === root || itemPath.startsWith(`${root}/`),
  );
}

/**
 * Whether a file here has a row whose item is in no Canvas module this run
 * read. A `reorder-canvas-module` names such a path for its slot in
 * `item_order` alone, and its `gone` tells the executor that there is nothing
 * to move: the order the others end in is still one both sides hold.
 */
function isGoneFromCanvas(ctx, itemPath) {
  const entry = ctx.baseRows.get(itemPath);
  return Boolean(
    entry && !ctx.canvasOf.has(itemPath) && !awaitsPlacement(entry.row),
  );
}

/**
 * Make the losing side's order match the winner's.
 *
 * Shared by the two branches below, because "the local order wins" has to mean
 * the same thing whether a base row or an adoption is what linked the sides.
 */
function emitReorder(ctx, mc, winner, localSeq, canvasSeq) {
  if (winner === 'local') {
    // The full local sequence, not the restricted one: an item created this run
    // has a slot in the module too, and the executor needs to be told which.
    return emit(ctx, {
      type: 'reorder-canvas-module',
      folder: mc.folder,
      canvasModuleId: mc.canvasModuleId,
      order: mc.localModule.items.map((item, index) => ({
        itemPath: item.itemPath,
        moduleItemId: ctx.canvasOf.get(item.itemPath)?.moduleItemId ?? null,
        position: index + 1,
        ...(isGoneFromCanvas(ctx, item.itemPath) ? { gone: true } : {}),
      })),
    });
  }

  // Canvas won: the desired local sequence is the Canvas one, with every path
  // Canvas does not hold kept after its local neighbour; see
  // `canvasWinsSequence`. A number that would put a file on the path of a row
  // without one is passed over, as in `layoutCreatedItems`.
  const leftover = leftoverRows(ctx, mc);
  let previous = 0;
  return emit(ctx, {
    type: 'reorder-local-module',
    folder: mc.folder,
    canvasModuleId: mc.canvasModuleId,
    order: canvasWinsSequence(ctx, mc, localSeq, canvasSeq).map((itemPath) => {
      const at = (number) => renumberPath(itemPath, number);
      previous = firstFree(previous + 1, at, leftover.any);
      return { itemPath, position: previous };
    }),
  });
}

/**
 * The sequence a module ends in when Canvas's order wins it: the paths Canvas
 * holds in Canvas's order, and each path it does not hold after its local
 * neighbour.
 *
 * A local-only path (a file added since the last sync, or one moved in from
 * another module) goes in, in local order, after the nearest path before it
 * locally that is already in the sequence, by `moduleTree`'s `slotAfter`: after
 * that sibling and everything inside it, at the top of its subfolder when the
 * neighbour is its own text header, at the start of its directory when nothing
 * comes before it. A local-only subfolder lands as one block, since each of
 * its items follows the one before it. Local A, P, N, Q, B under Canvas A, Q,
 * P, B gives A, Q, P, N, B.
 *
 * It used to go at the end of the module instead. Under `sync` the same run
 * creates the item on Canvas after its local neighbour, so the files and
 * Canvas disagreed, and the next run read Canvas as reordered and renumbered
 * the file back. `planNewItems` now takes the Canvas slot of every create,
 * placement and move into the module from this same sequence.
 *
 * A path this run deletes locally stays out. Kept, the reorder at rank 6
 * renumbered it; the delete at rank 7 then looked for it under the name it no
 * longer had, and the file and its row both survived under the new one.
 */
function canvasWinsSequence(ctx, mc, localSeq, canvasSeq) {
  const localSet = new Set(localSeq);
  const canvasSet = new Set(canvasSeq);
  const pruned = locallyDeletedPaths(ctx, mc);
  const sequence = canvasSeq.filter((p) => localSet.has(p));
  const placed = new Set(sequence);
  const tree = moduleTree(sequence, (p) => p, dirOf, mc.folder);
  localSeq.forEach((itemPath, index) => {
    if (canvasSet.has(itemPath) || underAny(itemPath, pruned)) return;
    let anchor = null;
    for (let at = index - 1; at >= 0 && anchor === null; at -= 1) {
      if (placed.has(localSeq[at])) anchor = localSeq[at];
    }
    sequence.splice(tree.slotAfter(anchor, dirOf(itemPath)), 0, itemPath);
    placed.add(itemPath);
  });
  return sequence;
}

/**
 * The order of a module whose two sides the base cannot compare.
 *
 * Called wherever the three-way comparison declines to decide, and it decides
 * only for a run that pinned a direction — the same rule, and the same reason,
 * as adoption itself: with no record of what the order was, nothing but the pin
 * can say which of two real orders is the right one.
 *
 * **Leaving it alone is not the neutral choice it looks like.** The run records
 * a base as it goes, and that base takes the order the rows were written in,
 * which is the local one. A Canvas still holding a different order then reads,
 * on the very next run, as though *Canvas* had been reordered and the local
 * files should be renumbered to match — a one-sided change, so nothing prompts
 * and nothing warns. Nobody reordered anything. Only an adoption can produce
 * that state, because before one, items reach Canvas in local order by
 * construction; so deciding here is this step's own mess to clean up.
 *
 * A no-op unless the two sides genuinely disagree, which is what keeps it from
 * emitting a reorder on every module of every pinned run.
 */
function planAdoptedOrdering(ctx, mc, localSeq, canvasSeq) {
  const none = { mode: 'none', localSeq, canvasSeq };
  if (!ctx.policy.adopt) return none;

  const localSet = new Set(localSeq);
  const canvasSet = new Set(canvasSeq);
  const restrictedLocal = localSeq.filter((p) => canvasSet.has(p));
  const restrictedCanvas = canvasSeq.filter((p) => localSet.has(p));

  // One linked item cannot sit in the wrong order relative to nothing, and two
  // that already agree need no write.
  if (restrictedCanvas.length < 2) return none;
  if (sameSequence(restrictedLocal, restrictedCanvas)) return none;

  const entry = {
    folder: mc.folder,
    winner: ctx.policy.adopt,
    skipped: false,
    reason:
      'adopted: no recorded order to compare against, so the side this run ' +
      'pins decided',
    base: null,
    local: restrictedLocal,
    canvas: restrictedCanvas,
    applied: false,
  };
  ctx.report.ordering.push(entry);
  return { mode: ctx.policy.adopt, entry, localSeq, canvasSeq };
}

/**
 * The order of a module that holds an item whose create got no answer
 * (`isOwnCreate`), or null for any other module.
 *
 * Canvas made that item where the create said, and each item made after it took
 * the place the run counted for it, without the one it had no id for. So the
 * item is behind them on Canvas, and nobody put it there: the order here stands,
 * whatever the base says of the items around it. A pull cannot put it there, and
 * leaves the order alone on both sides, so that no file here is numbered after
 * what a cut-off run left behind. The next push or sync does it.
 */
function planOwnCreateOrdering(ctx, mc, localSeq, canvasSeq) {
  const localSet = new Set(localSeq);
  const canvasSet = new Set(canvasSeq);
  if (!localSeq.some((p) => canvasSet.has(p) && isOwnCreate(ctx, p))) {
    return null;
  }
  const restrictedLocal = localSeq.filter((p) => canvasSet.has(p));
  const restrictedCanvas = canvasSeq.filter((p) => localSet.has(p));
  if (sameSequence(restrictedLocal, restrictedCanvas)) return null;

  if (ctx.policy.adopt === 'canvas') {
    ctx.report.ordering.push({
      folder: mc.folder,
      winner: null,
      skipped: true,
      reason:
        'an item whose create got no answer is on Canvas behind the items ' +
        'made after it; `npx coursewright sync` or `npx coursewright push` ' +
        'gives it the place it has here',
    });
    return { mode: 'frozen' };
  }
  const entry = {
    folder: mc.folder,
    winner: 'local',
    skipped: false,
    reason:
      'an item whose create got no answer was found on Canvas, behind the ' +
      'items made after it, and takes the place it has here',
    base: null,
    local: restrictedLocal,
    canvas: restrictedCanvas,
    applied: false,
  };
  ctx.report.ordering.push(entry);
  return { mode: 'local', entry, localSeq, canvasSeq };
}

/**
 * The order of a module under `push --reorder`: the local one, wherever the
 * two sides hold the items they share in different orders.
 *
 * The base plays no part, and that is the point of the flag. A three-way
 * comparison reads a module an earlier run misplaced in Canvas as "only Canvas
 * reordered", and gives it to Canvas, which under push means leaving it. The
 * flag is the author saying the local order is the right one regardless. So
 * the sequences compared are local and Canvas over the paths both hold, which
 * also decides a module whose base has fewer than two of them.
 *
 * Returns null where the two sides already agree, so the ordinary comparison
 * still runs: a base out of step with both gets its `record-base-order`.
 */
function planImposedOrdering(ctx, mc, localSeq, canvasSeq) {
  const localSet = new Set(localSeq);
  const canvasSet = new Set(canvasSeq);
  const restrictedLocal = localSeq.filter((p) => canvasSet.has(p));
  const restrictedCanvas = canvasSeq.filter((p) => localSet.has(p));
  if (sameSequence(restrictedLocal, restrictedCanvas)) return null;

  const entry = {
    folder: mc.folder,
    winner: 'local',
    skipped: false,
    reason: '`--reorder` was given',
    base: mc.baseOrder.filter((p) => localSet.has(p) && canvasSet.has(p)),
    local: restrictedLocal,
    canvas: restrictedCanvas,
    applied: false,
  };
  ctx.report.ordering.push(entry);
  return { mode: 'local', entry, localSeq, canvasSeq };
}

/**
 * Whether this run writes Canvas and leaves the working tree alone, which is
 * `push`. Only the ordering remedies below ask: they name `push --reorder`,
 * the one flag that can put the local order on Canvas against a Canvas
 * reorder, and naming it under any other command would send the author to a
 * flag that command does not take.
 */
function writesCanvasOnly(ctx) {
  return ctx.policy.write.canvas === true && ctx.policy.write.local !== true;
}

/**
 * Reconcile the order of a module's items, the one contested thing `newest` is
 * never offered for: the `--order` flag takes `local`, `canvas` or `ask`, and
 * nothing else. Carrying no timestamp is not what sets an order apart — a
 * module name carries none either, and still goes through the conflict policy,
 * where `newest` falls to local with a reason saying why it could not compare.
 * An order never reaches that policy at all. It has a policy of its own, and a
 * question of its own to park.
 *
 * Three sequences of paths — base, local, Canvas — **restricted to the paths
 * all three hold** before anything is compared. An item added or removed is a
 * membership change, and comparing unrestricted sequences would read every one
 * of them as a reorder of everything below it.
 *
 * It decides and records, and emits nothing: the decision it returns
 * (`canvas`, `local`, `none` or `frozen`) goes to `planNewItems` first, which
 * places the items new on Canvas by it, and then to `emitOrdering`, which
 * writes the one reorder the module gets.
 *
 * A `none` may carry a `repair`: the two sides agree over the paths all three
 * hold and the base alone differs. An item recorded at the end of
 * `item_order` when it sits between two others leaves exactly that: every
 * create did so up to 1.9.0, and a pull's create that renumbered nothing did
 * in 1.9.1 as well. The repair is the shared sequence, and `emitOrdering`
 * records it as the base, so the next real reorder on one side reads as that
 * side's alone.
 *
 * Where that restriction leaves too little to compare, `planAdoptedOrdering`
 * takes over for a run that pinned a direction. It is reached from all three
 * of the points below that decide nothing, because an adopted pair is linked
 * without ever having been in the base, and so is invisible to every one of
 * these comparisons.
 *
 * `push --reorder` (`policy.imposeLocalOrder`) goes before all of that, and
 * after the two freezes: see `planImposedOrdering`. Without the flag, a push
 * that leaves a module out of the local order says how to put it back, in the
 * entry's `remedy`, which the report prints after the reason.
 */
function decideOrdering(ctx, mc, unrecognised) {
  const none = {
    mode: 'none',
    localSeq: mc.localModule
      ? mc.localModule.items.map((item) => item.itemPath)
      : [],
    canvasSeq: [],
  };
  if (!mc.localModule || !mc.canvasModule) return none;
  // A module with no base row at all still has two real orders once a pinned
  // run has adopted its way through it.
  if (!mc.baseModule && !ctx.policy.adopt) return none;

  if (mc.ambiguous) {
    // A row whose placement could not be told apart sits somewhere in this
    // module's order on neither side's terms, so placing the items around it
    // would be a guess about where it belongs.
    ctx.report.ordering.push({
      folder: mc.folder,
      winner: null,
      skipped: true,
      reason:
        'it holds an item whose Canvas placement is ambiguous (see "Needs a ' +
        'decision")',
    });
    return { mode: 'frozen' };
  }

  if (unrecognised.length > 0) {
    // An item this version cannot understand must not be shuffled. Its module
    // gets content and membership reconciled and nothing else.
    ctx.report.ordering.push({
      folder: mc.folder,
      winner: null,
      skipped: true,
      reason:
        `it holds ${unrecognised.length} module ` +
        `${unrecognised.length === 1 ? 'item' : 'items'} of a type this ` +
        'version does not understand, so its order stays exactly as it is ' +
        'on both sides',
      unrecognised: unrecognised.map((item) => item.rawType ?? item.canvasType),
    });
    return { mode: 'frozen' };
  }

  const localSeq = mc.localModule.items.map((item) => item.itemPath);
  const canvasSeq = mc.canvasModule.items
    .map((item) => ctx.basePathOf.get(item))
    .filter((itemPath) => itemPath != null);
  const baseSeq = mc.baseOrder;

  if (ctx.policy.imposeLocalOrder) {
    const imposed = planImposedOrdering(ctx, mc, localSeq, canvasSeq);
    if (imposed) return imposed;
  }
  const own = planOwnCreateOrdering(ctx, mc, localSeq, canvasSeq);
  if (own) return own;

  const localSet = new Set(localSeq);
  const canvasSet = new Set(canvasSeq);
  const common = new Set(
    baseSeq.filter((p) => localSet.has(p) && canvasSet.has(p)),
  );
  if (common.size < 2) {
    return planAdoptedOrdering(ctx, mc, localSeq, canvasSeq);
  }

  const restrictedBase = baseSeq.filter((p) => common.has(p));
  const restrictedLocal = localSeq.filter((p) => common.has(p));
  const restrictedCanvas = canvasSeq.filter((p) => common.has(p));

  const localMoved = !sameSequence(restrictedBase, restrictedLocal);
  const canvasMoved = !sameSequence(restrictedBase, restrictedCanvas);

  if (!localMoved && !canvasMoved) {
    return planAdoptedOrdering(ctx, mc, localSeq, canvasSeq);
  }
  if (localMoved && canvasMoved) {
    if (sameSequence(restrictedLocal, restrictedCanvas)) {
      // Nothing to reorder, but the base is wrong, and left alone it stays
      // wrong: the first real reorder on either side then differs from a
      // base neither side holds, and reads as both sides having moved.
      const adopted = planAdoptedOrdering(ctx, mc, localSeq, canvasSeq);
      if (adopted.mode !== 'none') return adopted;
      return { ...adopted, repair: restrictedLocal };
    }
  }

  let winner;
  let reason;
  if (!canvasMoved) {
    winner = 'local';
    reason = 'only this side reordered';
  } else if (!localMoved) {
    winner = 'canvas';
    reason = 'only this side reordered';
  } else {
    const answer = ctx.policy.resolved.order[mc.folder];
    if (answer === 'local' || answer === 'canvas') {
      winner = answer;
      reason = 'answered';
    } else if (answer === 'skip') {
      ctx.report.ordering.push({
        folder: mc.folder,
        winner: null,
        skipped: true,
        reason: 'both sides reordered and neither was chosen',
        base: restrictedBase,
        local: restrictedLocal,
        canvas: restrictedCanvas,
      });
      return { mode: 'frozen' };
    } else if (ctx.policy.order === 'ask') {
      ctx.report.ordering.push({
        folder: mc.folder,
        winner: null,
        skipped: true,
        reason: 'both sides reordered; awaiting an answer',
        base: restrictedBase,
        local: restrictedLocal,
        canvas: restrictedCanvas,
      });
      ctx.report.pending.order.push({
        folder: mc.folder,
        base: restrictedBase,
        local: restrictedLocal,
        canvas: restrictedCanvas,
      });
      return { mode: 'frozen' };
    } else if (ctx.policy.order === 'skip') {
      // Nothing pending, because nothing will ask: a question filed under a
      // command that never collects it is a question the author never sees.
      // The line names the command that does ask instead, which is the only
      // thing they can act on.
      ctx.report.ordering.push({
        folder: mc.folder,
        winner: null,
        skipped: true,
        reason:
          'both sides reordered, and this command never asks which wins; ' +
          '`npx coursewright sync` is the one that does',
        ...(writesCanvasOnly(ctx)
          ? {
              remedy:
                '`npx coursewright push --reorder` puts the local order on Canvas.',
            }
          : {}),
        base: restrictedBase,
        local: restrictedLocal,
        canvas: restrictedCanvas,
      });
      return { mode: 'frozen' };
    } else {
      winner = ctx.policy.order;
      reason = `policy ${ctx.policy.order}`;
    }
  }

  const entry = {
    folder: mc.folder,
    winner,
    skipped: false,
    reason,
    base: restrictedBase,
    local: restrictedLocal,
    canvas: restrictedCanvas,
    applied: false,
  };
  // A Canvas win under push is a local renumber push withholds, so the module
  // stays in the Canvas order. That is right for a drag the author meant, and
  // wrong for a module a run misplaced, and only the author knows which: the
  // report names the command for each.
  if (winner === 'canvas' && writesCanvasOnly(ctx)) {
    entry.remedy =
      '`npx coursewright sync` renumbers the files to match; ' +
      '`npx coursewright push --reorder` puts the local order back on Canvas.';
  }
  ctx.report.ordering.push(entry);
  return { mode: winner, entry, localSeq, canvasSeq };
}

// ---------------------------------------------------------------------------
// Module planning
// ---------------------------------------------------------------------------

/**
 * The module a new one stands in for: the folder was renamed by hand, so its
 * rows came from one folder that is not there any more, and Canvas still has
 * that folder's module (S-04).
 */
function predecessorOf(ctx, mc) {
  const from = new Set(mc.baseRows.map((entry) => entry.baseFolder));
  from.delete(mc.folder);
  if (from.size !== 1) return null;
  const [folder] = from;
  const old = ctx.contextOf.get(folder);
  return old && !old.localModule && old.canvasModule ? old : null;
}

/**
 * Make a module on Canvas, published or not as its folder says.
 *
 * One made for a folder that was renamed takes over the state of the one it
 * stands in for, by the same merge as a pair both sides hold: students would
 * lose a published module by the rename, or find a hidden one.
 */
function planModuleCreate(ctx, mc) {
  const { baseModule, localModule } = mc;
  const old = predecessorOf(ctx, mc);
  const recorded = (old ? old.baseModule : baseModule)?.published ?? null;
  const there = old?.canvasModule.published ?? null;
  const first = recorded === null && there !== null;
  const here = first ? localModule.published : publishedHere(localModule);
  const moved = here !== undefined && here !== recorded && !first;
  const published = moved ? here : (there ?? recorded ?? null);

  // What the folder says of it, or fails to say, is settled like any other
  // difference: by a write here, or by the first run that can make one.
  const says =
    here === published || (here === undefined && published === recorded);
  emit(ctx, {
    type: 'create-canvas-module',
    folder: mc.folder,
    name: localModule.name,
    position: localModule.position,
    ...(published === null ? {} : { published }),
    ...(says ? {} : { recordPublished: recorded }),
    ...(moved && localModule.published === null ? { keyMissing: true } : {}),
  });
  if (!says && there !== null) {
    planPublishState(
      ctx,
      mc,
      undefined,
      recorded,
      localModule,
      old.canvasModule,
    );
  }
}

/**
 * The module's own name and slot.
 *
 * Positions are reconciled in one direction only, and deliberately: a local
 * position is the folder's numeric prefix, a Canvas position is a 1-based index
 * within the course, and the two count in different spaces. Comparing them
 * would make every course whose folders are numbered 10, 20, 30 report a
 * permanent phantom change. So the Canvas side is watched for a name change,
 * and the local side for either.
 */
function planModuleMetadata(ctx, mc) {
  const { baseModule, localModule, canvasModule } = mc;

  if (!isLinked(baseModule)) {
    if (localModule && !canvasModule) {
      planModuleCreate(ctx, mc);
      return;
    }
    if (!localModule && canvasModule) {
      emit(ctx, {
        type: 'create-local-module',
        folder: mc.folder,
        canvasModuleId: canvasModule.canvasModuleId,
        name: canvasModule.name,
        position: canvasModule.position,
        published: canvasModule.published,
      });
      return;
    }
    if (!localModule || !canvasModule) return;

    // Paired by name with nothing in the state to link them. Writing that link
    // down is a **state** operation, not a Canvas write, and no policy switches
    // it off: that this folder and this Canvas module are the same module is
    // true the moment the pair exists, whoever paired them and whichever side
    // the run writes to. Bookkeeping, not a decision.
    //
    // Nothing else records it. `recordRow` calls `ensureModule(state, folder,
    // {})` on its way past, so the module row does get created — with no
    // `canvas_module_id` in it. `buildModuleContexts` then pairs on that id and
    // falls back to matching by name only for a folder the base does not hold
    // at all, so on the next run the folder pairs with nothing: the module
    // reads as gone from Canvas, every item in it as a local orphan, a
    // `create-local-module` appears for a module that is already there, and
    // `--prune-local` would offer to delete the folder. That happens under
    // plain `sync` as readily as under an adopting run — a pair with items on
    // one side only never trips the collision guard — which is why this is not
    // gated on `policy.adopt`.
    //
    // Emitting it as an `update-canvas-module` would fix `push` and leave
    // `pull` broken in exactly the same way, because `emit` withholds a
    // Canvas-side action under a Canvas-pinned run.
    emit(ctx, {
      type: 'link-base-module',
      folder: mc.folder,
      canvasModuleId: canvasModule.canvasModuleId,
      // The local name and the local slot, because that is the frame the base
      // is compared in: a Canvas position counts within the course and a local
      // one is the folder's numeric prefix. A Canvas-pinned run that wants the
      // Canvas name gets it on the next pass, as an ordinary one-sided change.
      name: localModule.name,
      position: localModule.position,
    });
    planPublishState(ctx, mc, undefined, null, localModule, canvasModule);

    // The module is adopted rather than duplicated, and the local name is what
    // it takes.
    //
    // **This cannot currently fire, and the branch is kept deliberately.**
    // `pairUnbasedModules` buckets both sides through `comparableName`, so a
    // pair only exists when the two names already compare equal — which is
    // exactly when this condition is false. The one way in is a local module
    // whose `name` is null, because that bucket falls back to the folder name,
    // and `gatherLocal` always sets one. Widen the pairing and this is what
    // stops a renamed module being silently adopted under its old Canvas name,
    // so it stays.
    if (
      comparableName(localModule.name) !== comparableName(canvasModule.name)
    ) {
      emit(ctx, {
        type: 'update-canvas-module',
        folder: mc.folder,
        canvasModuleId: canvasModule.canvasModuleId,
        name: localModule.name,
        position: localModule.position,
      });
    }
    return;
  }

  if (mc.made && localModule) {
    planModuleCreate(ctx, mc);
    return;
  }
  if (mc.made && canvasModule) {
    emit(ctx, {
      type: 'create-local-module',
      folder: mc.folder,
      canvasModuleId: canvasModule.canvasModuleId,
      name: canvasModule.name,
      // The slot the folder's own number gives it: the folder keeps the name
      // its rows are keyed by, wherever Canvas has the module now.
      position: baseModule.position ?? canvasModule.position,
      published: canvasModule.published,
    });
    return;
  }

  if (!localModule || !canvasModule) return;
  planPublishState(
    ctx,
    mc,
    undefined,
    baseModule.published,
    localModule,
    canvasModule,
  );

  const localChanged =
    localModule.name !== baseModule.name ||
    localModule.position !== baseModule.position;
  const canvasChanged =
    comparableName(canvasModule.name) !== comparableName(baseModule.name);

  if (!localChanged && !canvasChanged) return;

  const toCanvas = () =>
    emit(ctx, {
      type: 'update-canvas-module',
      folder: mc.folder,
      canvasModuleId: canvasModule.canvasModuleId,
      name: localModule.name,
      position: localModule.position,
    });
  // Only the label in `_category_.json` moves: the folder name is the key of
  // every row in the state, so renaming it here would re-key the whole module
  // behind the author's back.
  const toLocal = () => {
    // A write into the working tree like any other, and it was the one local
    // write with no git guard in front of it: an uncommitted `_category_.json`
    // was overwritten with the Canvas label and the run said nothing. Worse
    // under a conflict, where the entry below would then call it resolved and
    // tell the author the losing version was in git.
    if (
      guardCategoryDirty(ctx, mc.folder, localModule, 'update-local-module')
    ) {
      return false;
    }
    return emit(ctx, {
      type: 'update-local-module',
      folder: mc.folder,
      canvasModuleId: canvasModule.canvasModuleId,
      name: canvasModule.name,
      // The local slot, not the state's and not Canvas's. `_category_.json`
      // holds the Docusaurus sidebar position, which locally is the folder's
      // numeric prefix — `scanCourse` reads it back out of the prefix and
      // `renameModule` writes the prefix into the file. The state's copy is a
      // record of a previous run, and this action fires precisely when the
      // local side may have moved since; a row with no `position` at all made
      // the executor fall back to `0` and renumber the module to the top.
      position: localModule.position,
    });
  };

  if (localChanged && !canvasChanged) {
    toCanvas();
    return;
  }
  if (!localChanged && canvasChanged) {
    toLocal();
    return;
  }

  // Nulls on purpose, and not a gap in what was gathered: a module name is
  // timestamped nowhere. Canvas's module object carries no `updated_at` and the
  // local label lives in `_category_.json`, whose mtime moves for anything else
  // in that file too. So `newest` has nothing to compare here, and the local
  // fallback it lands on is the designed answer rather than a data failure —
  // which is what the reason has to say, or the report blames Canvas for a
  // timestamp it was never asked for.
  const outcome = resolveConflict(
    ctx,
    mc.folder,
    null,
    null,
    'newest: a module name carries no timestamp on either side, so neither ' +
      'can prove it is newer',
  );
  if (outcome.pending) {
    ctx.report.pending.conflicts.push({
      kind: 'module',
      moduleFolder: mc.folder,
      localName: localModule.name,
      canvasName: canvasModule.name,
    });
    return;
  }
  if (outcome.skipped) {
    ctx.report.skipped.push({
      kind: 'module',
      reason: 'conflict-unresolved',
      moduleFolder: mc.folder,
      action: null,
      remedy:
        `${mc.folder} was renamed on both sides and no winner was chosen. Run ` +
        'again with --conflict local or --conflict canvas.',
    });
    return;
  }
  const mark = ctx.report.skipped.length;
  const applied = outcome.winner === 'local' ? toCanvas() : toLocal();
  ctx.report.conflicts.push({
    kind: 'module',
    moduleFolder: mc.folder,
    winner: outcome.winner,
    reason: outcome.reason,
    localName: localModule.name,
    canvasName: canvasModule.name,
    applied,
    refusal: refusalSince(ctx, mark),
  });
}

/**
 * The files at or under a path that something outside it uses, each with the
 * first that does, in the order of their paths: what a page shows or links to,
 * and what the wrapper of a file item names in `file_ref` (`wraps`). An item the
 * gather could not read names none, and one whose file this run deletes
 * (`isGoing`) does not count.
 *
 * A markdown file that is no item counts as a page does (`otherPages`), a draft
 * that neither Canvas nor the website reads as well: it is the author's, and
 * what it shows, or names in `file_ref`, would be gone from under it.
 *
 * Compared without case and in one Unicode form, as some disks do: a page can
 * spell the folder another way than the disk does.
 *
 * Every file a run uploads is one an item here uses, so a folder that nothing
 * outside it uses holds no file this run sends: the items in it are not sent
 * while it goes.
 */
function usedFromOutside(ctx, target, isGoing) {
  const comparable = (ref) => ref.normalize().toLowerCase();
  const root = comparable(target);
  const isUnder = (ref) =>
    comparable(ref) === root || comparable(ref).startsWith(`${root}/`);
  const found = new Map();
  const look = (itemPath, refs, wraps = null) => {
    if (isUnder(itemPath) || isGoing(itemPath)) return;
    for (const ref of refs) {
      if (isUnder(ref) && !found.has(ref)) {
        found.set(ref, { ref, itemPath, wraps: ref === wraps });
      }
    }
  };
  for (const { localModule } of ctx.contextOf.values()) {
    for (const item of localModule?.items ?? []) {
      const { itemPath, embeds, shows, binaryPath } = item;
      const wraps = binaryPath === itemPath ? null : binaryPath;
      const refs = [...(embeds || []), ...shows, ...(wraps ? [wraps] : [])];
      look(itemPath, refs, wraps);
    }
  }
  for (const { path: page, shows, wraps = null } of ctx.otherPages) {
    look(page, wraps ? [...shows, wraps] : shows, wraps);
  }
  return [...found.values()].sort((a, b) => (a.ref < b.ref ? -1 : 1));
}

/** The entry under "Skipped" for a folder `usedFromOutside` keeps. */
function skipShownFolder(ctx, folder, shown, entry) {
  const one = shown.length === 1;
  const it = one ? 'it' : 'them';
  const uses = shown.map(
    ({ ref, itemPath, wraps }) =>
      `${ref}, which ${itemPath} ${wraps ? 'names in `file_ref`' : 'shows'}`,
  );
  const wayOut = !one
    ? 'point to each there'
    : shown[0].wraps
      ? 'name it there'
      : 'point to it there, or take it out of that page';
  ctx.report.skipped.push({
    ...entry,
    reason: 'shown-elsewhere',
    remedy:
      `${folder} holds ${inWords(uses, ', and ')}; deleting the folder would ` +
      `take ${it} along. Move ${it} to a \`_files/\` folder that stays and ` +
      `${wayOut}, then run again.`,
  });
}

/** `a, b and c`, with another last joint where the parts have commas. */
const inWords = (parts, last = ' and ') =>
  parts.length < 2
    ? parts.join('')
    : `${parts.slice(0, -1).join(', ')}${last}${parts.at(-1)}`;

/** The same on the line of the folder. */
const usedOutside = (shown) =>
  `left alone: ${inWords(shown.map(({ ref }) => ref))} ` +
  `${shown.length === 1 ? 'is' : 'are'} used outside it`;

/** A module that is in the state but gone from one side. */
function planModuleOrphan(ctx, mc) {
  const { baseModule, localModule, canvasModule } = mc;
  if (!baseModule) return;
  // Not an orphan for this run, which brings the module back.
  if (mc.made && !mc.moduleOrphanedOnCanvas && !mc.moduleOrphanedLocally) {
    return;
  }
  // Nor is a folder whose module no push has made yet.
  if (localModule && !isLinked(baseModule)) return;

  // The rows of this folder that still name something on Canvas, in a module of
  // another name: matched there, or matched to more than one placement.
  const linked = mc.baseRows.filter(
    ({ itemPath }) =>
      !mc.prunedRows.has(itemPath) &&
      (ctx.canvasOf.has(itemPath) || ctx.ambiguousRows.has(itemPath)),
  );

  if (!localModule && !canvasModule) {
    // Dropping the module drops its rows, and an item without its row reads as
    // new on Canvas and is written back. The rows go when the items do.
    if (linked.length > 0 || mc.outOfSight) return;
    emit(ctx, { type: 'drop-base-module', folder: mc.folder });
    return;
  }

  if (!localModule && canvasModule) {
    const orphan = {
      kind: 'module',
      moduleFolder: mc.folder,
      title: canvasModule.name,
      canvasModuleId: canvasModule.canvasModuleId,
      itemCount: canvasModule.items.length,
      pruned: false,
    };
    ctx.report.orphans.canvas.push(orphan);
    if (!ctx.policy.pruneCanvas) return;
    if (mc.unseen.length > 0) {
      const titles = mc.unseen.map(
        (item) => item.title ?? `a ${item.rawType ?? 'module item'}`,
      );
      orphan.reason =
        `left alone: on Canvas it holds ${quotedList(titles)}, which ` +
        `${titles.length === 1 ? 'was' : 'were'} never here, and deleting ` +
        `the module would take ${titles.length === 1 ? 'it' : 'them'} along`;
      return;
    }
    if (mc.remoteChanges) {
      // Deleting the module would take the changed items with it, and those are
      // exactly the ones the author still has to decide about.
      orphan.reason =
        'left alone: this module still holds Canvas-side changes that need a ' +
        'decision first';
      return;
    }
    if (mc.unknownContent.length > 0) {
      orphan.reason =
        `left alone: Canvas returned nothing behind ` +
        `${mc.unknownContent.join(', ')}, so this run cannot tell what a ` +
        'delete would take';
      return;
    }
    if (mc.heldBelow.length > 0) {
      orphan.reason =
        `left alone: ${mc.heldBelow.join(', ')} ` +
        `${mc.heldBelow.length === 1 ? 'is' : 'are'} still here, in a folder ` +
        'nested too deep to sync';
      return;
    }
    // Nor while a file of it may be one in another folder now: the delete would
    // take its module item before anybody said whether it is.
    const asked = mc.baseRows
      .map(({ itemPath }) => itemPath)
      .filter((itemPath) => ctx.pendingRenameSources.has(itemPath));
    if (asked.length > 0) {
      orphan.reason =
        `left alone: ${asked.join(', ')} may have been renamed, which is ` +
        'asked first';
      return;
    }
    // An item of this folder that is in another module now is not taken by the
    // delete of this one, and its row would be: without the row the item reads
    // as new on Canvas, and the next run writes the deleted file back.
    const elsewhere = linked.filter((entry) =>
      moduleIdsOf(ctx, entry).some((id) => id !== mc.canvasModuleId),
    );
    if (elsewhere.length > 0) {
      const one = elsewhere.length === 1;
      const paths = elsewhere.map(({ itemPath }) => itemPath).join(', ');
      orphan.reason =
        `left alone: ${paths} ${one ? 'is' : 'are'} on Canvas in module ` +
        `${quotedList(moduleNamesOf(ctx, elsewhere, mc.canvasModuleId))}, and ` +
        `what happens to ${one ? 'it' : 'them'} needs a decision first`;
      return;
    }
    // An item whose file now sits in a module `-m` left out is moved by the run
    // that covers that module. Until then it is still in this one on Canvas,
    // and would go with it.
    const movedOut = canvasModule.items
      .map((item) => ctx.basePathOf.get(item))
      .filter((itemPath) => itemPath && !ctx.included(folderOf(itemPath)));
    if (movedOut.length > 0) {
      orphan.reason =
        `left alone: on Canvas it still holds ${movedOut.join(', ')}, which ` +
        'moved to a module outside this run';
      return;
    }
    orphan.pruned = emit(ctx, {
      type: 'delete-canvas-module',
      folder: mc.folder,
      canvasModuleId: canvasModule.canvasModuleId,
      name: canvasModule.name,
    });
    // Deleting the module takes its items with it, which is why they got no
    // delete of their own.
    for (const covered of mc.coveredOrphans) covered.pruned = orphan.pruned;
    return;
  }

  if (localModule && !canvasModule) {
    const orphan = {
      kind: 'module',
      moduleFolder: mc.folder,
      title: localModule.name,
      itemCount: localModule.items.length,
      pruned: false,
    };
    ctx.report.orphans.local.push(orphan);
    if (!ctx.policy.pruneLocal) return;
    if (mc.unseen.length > 0) {
      const one = mc.unseen.length === 1;
      orphan.reason =
        `left alone: ${mc.unseen.map((item) => item.itemPath).join(', ')} ` +
        `${one ? 'was' : 'were'} never on Canvas, and deleting the folder ` +
        `would take ${one ? 'it' : 'them'} along`;
      return;
    }
    if (mc.localChanges) {
      orphan.reason =
        'left alone: this folder still holds local changes that need a ' +
        'decision first';
      return;
    }
    if (linked.length > 0) {
      orphan.reason =
        `left alone: ${linked.length} of its items ` +
        `${linked.length === 1 ? 'is' : 'are'} still on Canvas, in module ` +
        quotedList(moduleNamesOf(ctx, linked));
      return;
    }
    if (mc.outOfSight) {
      orphan.reason =
        `left alone: Canvas module ${quotedList(mc.outOfSight.modules)} could ` +
        'not be read, and may hold what was in this one';
      return;
    }
    // What no sync reads was never on Canvas, and whoever deleted the module
    // there cannot have known of it.
    if (
      localModule.localOnly.length > 0 &&
      writeLands(ctx, 'delete-local-module')
    ) {
      const { localOnly } = localModule;
      const one = localOnly.length === 1;
      ctx.report.skipped.push({
        kind: 'module',
        reason: 'holds-local-only',
        moduleFolder: mc.folder,
        action: 'delete-local-module',
        remedy:
          `${mc.folder} holds ${localOnly.join(', ')}, which no sync reads, ` +
          `so Canvas never had ${one ? 'it' : 'them'}; deleting the folder ` +
          `would take ${one ? 'it' : 'them'} along. Move ` +
          `${one ? 'it' : 'them'} out of the folder, or delete ` +
          `${one ? 'it' : 'them'}, then run again.`,
      });
      orphan.reason = `left alone: it holds ${localOnly.join(', ')}, which no sync reads`;
      return;
    }
    mc.heldFolderDelete = orphan;
  }
}

/**
 * Delete the folder of a module that is gone from Canvas, but not one with a
 * file that an item which stays uses (`settleLocalDeletes`). Whoever deleted the
 * module there cannot have known of that item, which would lose its file.
 */
function planFolderDelete(ctx, mc, usesOf) {
  const { heldFolderDelete: orphan, baseModule, localModule } = mc;
  if (!orphan) return;
  const shown = usesOf(mc.folder);
  if (shown.length > 0 && writeLands(ctx, 'delete-local-module')) {
    skipShownFolder(ctx, mc.folder, shown, {
      kind: 'module',
      moduleFolder: mc.folder,
      action: 'delete-local-module',
    });
    orphan.reason = usedOutside(shown);
    return;
  }
  // The module-level `guardDirty`: one folder standing in for every file
  // under it, and withheld rather than skipped on a run that does not write
  // locally, for the reason `writeLands` gives.
  if (mc.localDirty && writeLands(ctx, 'delete-local-module')) {
    ctx.report.skipped.push({
      kind: 'module',
      reason: reasonFor(localModule.ignored),
      moduleFolder: mc.folder,
      action: 'delete-local-module',
      remedy: localModule.ignored
        ? `${mc.folder} holds files git ignores and has no copy of ` +
          '(`git status --ignored` lists them); deleting the folder would be ' +
          'the only one gone. Move them out of course/ first, then run again.'
        : `${mc.folder} holds files with uncommitted changes; deleting the ` +
          'folder would be the only copy of them gone. Commit or stash them, ' +
          'then run sync again.',
    });
    orphan.reason = `left alone: ${noCopyIn(localModule)}`;
    return;
  }
  orphan.pruned = emit(ctx, {
    type: 'delete-local-module',
    folder: mc.folder,
    canvasModuleId: baseModule.canvasModuleId,
  });
  for (const covered of mc.coveredOrphans) covered.pruned = orphan.pruned;
}

/**
 * Plan the local deletes that a use elsewhere can hold back, once every module
 * is planned: the files that are items themselves, the subfolders of text
 * headers and the folders of whole modules.
 *
 * What uses a file can be going itself, in another module too, and then it holds
 * nothing. Which of them go depends on each other, so all of them are taken to
 * go at first, but for what git has no copy of, and each one that something
 * staying uses is taken off, until a round takes off none. Two modules that use
 * each other's files go in one run that way. What a line names as holding a
 * file is what took it off, so it is neither something the same run deletes nor
 * something that only stays for this file.
 *
 * The order of a module is decided while it is planned, and has to know which
 * of its files and subfolders go: it gives no new number to one of those
 * (`locallyDeletedPaths`). So what is settled here for a file or a subfolder is
 * no plan yet. `plan` goes through the modules a second time with it
 * (`ctx.settled`), and then each such delete is emitted where the order of its
 * module reads it (`planModule`), and only the folders of whole modules are left
 * for here.
 *
 * @returns {Map<string, object[]>|null} What uses each file or folder that was
 *   weighed, by its path, for that second time. Null when no file and no
 *   subfolder was held, or on the second time itself.
 */
function settleLocalDeletes(ctx, contexts) {
  if (ctx.settled) {
    for (const mc of contexts) planFolderDelete(ctx, mc, settledUses(ctx, mc));
    return null;
  }
  const deleted = new Set(contexts.flatMap((mc) => [...mc.localDeletes]));
  const candidates = new Set([
    ...contexts
      .filter((mc) => mc.heldFolderDelete && !mc.localDirty)
      .map((mc) => mc.folder),
    ...contexts
      .flatMap((mc) => mc.heldFileDeletes)
      .filter(({ localItem }) => !localItem.dirty)
      .map(({ action }) => action.itemPath),
  ]);
  const isGoing = (itemPath) =>
    deleted.has(itemPath) ||
    candidates.has(itemPath) ||
    candidates.has(folderOf(itemPath));
  const held = new Map();
  let settled;
  do {
    settled = true;
    for (const target of candidates) {
      const uses = usedFromOutside(ctx, target, isGoing);
      if (uses.length === 0) continue;
      held.set(target, uses);
      candidates.delete(target);
      settled = false;
    }
  } while (!settled);

  const asked = new Map();
  const usesOf = (target) => {
    if (!asked.has(target)) {
      asked.set(
        target,
        held.get(target) ?? usedFromOutside(ctx, target, isGoing),
      );
    }
    return asked.get(target);
  };
  const again = contexts.some(
    (mc) => mc.heldFileDeletes.length + mc.heldHeaderDeletes.length > 0,
  );
  for (const mc of contexts) {
    planFileDeletes(ctx, mc, usesOf);
    planHeaderDeletes(ctx, mc, usesOf);
    planFolderDelete(ctx, mc, usesOf);
  }
  return again ? asked : null;
}

/**
 * What uses a file or a folder, as `settleLocalDeletes` found the first time
 * round. One it did not weigh is asked as before the deletes were weighed
 * together: what this module deletes holds nothing, and anything else does.
 */
function settledUses(ctx, mc) {
  return (target) =>
    ctx.settled.get(target) ??
    usedFromOutside(ctx, target, (itemPath) => mc.localDeletes.has(itemPath));
}

function planModule(ctx, mc) {
  // A module whose items Canvas would not list is a wall: the planner derives
  // nothing from it and decides nothing about it. Every branch below reads
  // "no Canvas item" as "deleted on Canvas" somewhere — the orphan rows, the
  // prune candidates, the local-deleted decisions, the creates a push would
  // make for items that exist but were invisible this run — and each of those
  // is a wrong answer here, because nothing was deleted: nothing was *seen*.
  // So the module's base rows, its local folder and everything in it are all
  // parked, local edits included; refusing loudly beats guessing about a side
  // this run could not read. One skipped entry says so, unconditionally —
  // it names no action on either side, so there is nothing for `withheld` to
  // receive (`writeLands`), and `status` has to report it too: a `sync` over
  // this course refuses the module whoever asks.
  if (mc.canvasModule && mc.canvasModule.unreadable != null) {
    const name = mc.canvasModule.name ?? mc.canvasModuleId;
    ctx.report.skipped.push({
      kind: 'module',
      reason: 'canvas-unreadable',
      moduleFolder:
        mc.folder ?? mc.canvasModule.suggestedFolder ?? String(name),
      canvasModuleId: mc.canvasModuleId,
      action: null,
      remedy: mc.canvasModule.unreadableItem
        ? `Canvas listed module "${name}" but would not return one of its ` +
          `${mc.canvasModule.unreadableItem.canvasType ?? 'item'}s ` +
          `(${mc.canvasModule.unreadable}). An item this run could not ` +
          'read can be neither written over nor written out, and the module ' +
          'around it was only partly seen, so nothing about the module was ' +
          'decided, on either side. Run again once Canvas answers.'
        : `Canvas would not list what module "${name}" holds ` +
          `(${mc.canvasModule.unreadable}), and a module this run cannot read ` +
          'must never read as one that was emptied or deleted. Nothing about ' +
          'it was decided, on either side. Run again once Canvas answers.',
    });
    return;
  }

  const unrecognised = mc.canvasModule
    ? mc.canvasModule.items.filter((item) => !item.recognised)
    : [];
  for (const item of unrecognised) {
    ctx.report.unrecognised.push({
      moduleFolder: mc.folder,
      canvasModuleId: mc.canvasModuleId,
      moduleItemId: item.moduleItemId,
      rawType: item.rawType,
      canvasType: item.canvasType,
      title: item.title,
    });
  }

  // A collided module is refused outright: nothing about it is decided until
  // the author picks a direction.
  if (mc.collided) return;

  // And so is a Canvas module with no folder to land in.
  //
  // `buildModuleContexts` gives an unclaimed Canvas module the folder its name
  // and position derive to, unless another module has taken that name already —
  // in which case the context carries `folder: null`, because there is no
  // second name to guess. Everything below then planned against that null:
  // `create-local-module` reached `path.join(courseDir, null)` and threw a
  // `TypeError` the run reported as an internal error, and the
  // `create-local-item` ranked behind it kept its *real* `suggestedPath` and
  // ran — writing the second module's pages into the first module's folder and
  // filing their rows under a state key of the literal string `"null"`. So it
  // was never only a bad message: the run wrote content into the wrong module
  // and left the state describing a folder that does not exist.
  //
  // `writeLands` for the reason every other refusal here uses it: under `push`
  // no local write is emitted at all, so nothing can throw and nothing can
  // land in the wrong place, and a skip there would fail the run over a
  // Canvas-side name clash the command was never going to act on.
  //
  // **`writesNothing` is why `status` is not `push` here.** Every other
  // refusal in this file is about a write: whether *this run's* write would
  // destroy something. This one is about the Canvas course — two modules
  // deriving one folder name is true of the course whoever asks, and it is not
  // a state a sync works through, because sync refuses it and goes on
  // refusing it until somebody renames a module in Canvas. `status` exists to
  // say what a `sync` would do, and it is the only command that answers *only*
  // by reporting: with both write flags off, everything it can say lives in
  // the report, so a refusal it does not record is a refusal it does not
  // mention. It ran silent on this and exited 0 while `sync --dry-run` — the
  // other preview of the same run, over the same course — exited 1.
  if (mc.folder === null && mc.canvasModule) {
    const wanted = mc.canvasModule.suggestedFolder;
    if (writeLands(ctx, 'create-local-module') || writesNothing(ctx)) {
      ctx.report.skipped.push({
        kind: 'module',
        reason: 'folder-taken',
        moduleFolder: wanted,
        canvasModuleId: mc.canvasModuleId,
        action: 'create-local-module',
        remedy:
          `Canvas module "${mc.canvasModule.name ?? mc.canvasModuleId}" would ` +
          `be pulled into ${wanted ? `${wanted}/` : 'a folder'}, and another ` +
          "module already has that folder: a module's folder name is its " +
          'name and its position, so two modules that agree on both derive ' +
          'the same one. Rename or renumber one of them in Canvas, then run ' +
          'again.',
      });
    }
    return;
  }

  mc.moduleOrphanedOnCanvas = Boolean(
    mc.baseModule && !mc.localModule && mc.canvasModule,
  );
  mc.moduleOrphanedLocally = Boolean(
    isLinked(mc.baseModule) && mc.localModule && !mc.canvasModule,
  );
  // The folder's own answer first, because it is the only one that covers what
  // `delete-local-module` actually removes. That delete is recursive, while the
  // items below are only what `scanCourse` returns — and the scanner never
  // descends into a `_`-prefixed folder, so no item can ever stand for a
  // `_files/` binary or a `_category_.json`. A module whose one piece of
  // uncommitted work was an untracked image therefore planned its own deletion
  // with nothing skipped, and took the image with it. `gitDirtyPaths` adds
  // every ancestor of a dirty path, so the folder flag catches all of it.
  //
  // The per-item scan stays, and is not redundant: `plan` is a pure function of
  // the three sides, and a caller that describes a dirty item without setting
  // the flag on its module must still be guarded.
  mc.localDirty = Boolean(
    mc.localModule &&
    (mc.localModule.dirty || mc.localModule.items.some((item) => item.dirty)),
  );

  weighUnseen(ctx, mc);
  planModuleMetadata(ctx, mc);

  restoreFolders(ctx, mc);

  for (const entry of mc.baseRows) {
    if (ctx.pendingRenameSources.has(entry.itemPath)) continue;
    if (mc.restored.has(entry.itemPath)) continue;
    const candidates = ctx.ambiguousRows.get(entry.itemPath);
    if (candidates) {
      reportAmbiguousPlacement(ctx, mc, entry, candidates);
      continue;
    }
    planKnownItem(
      ctx,
      mc,
      entry,
      mc.localModule ? mc.localModule.byPath.get(entry.itemPath) || null : null,
      ctx.canvasOf.get(entry.itemPath) || null,
    );
  }
  // Before the order of the module, which reads them, and so with what the
  // first time round settled for all modules together (`settleLocalDeletes`).
  if (ctx.settled) {
    planFileDeletes(ctx, mc, settledUses(ctx, mc));
    planHeaderDeletes(ctx, mc, settledUses(ctx, mc));
  }
  if (mc.liveElsewhere.length > 0) reportLiveElsewhere(ctx, mc);
  else if (mc.heldCreates) reportHeldCreates(ctx, mc);
  planAdoptions(ctx, mc);
  // The order is decided before the new items are placed, because where an
  // item new on Canvas lands, and what number it takes, depends on which side
  // the order follows; so is the slot of every item a create, a placement or
  // a move puts into the module on Canvas. It is emitted after, because the
  // reorder has to name the items this run creates.
  const decision = decideOrdering(ctx, mc, unrecognised);
  const positions = localPositions(mc.localModule);
  const layout = planNewItems(ctx, mc, positions, decision);
  placeAdopted(mc, decision, layout);
  for (const itemPath of mc.droppedRows) {
    emit(ctx, { type: 'drop-base-row', folder: mc.folder, itemPath });
  }
  planModuleOrphan(ctx, mc);
  emitOrdering(ctx, mc, decision, layout);
}

// ---------------------------------------------------------------------------
// Embedded files nothing points at any more
// ---------------------------------------------------------------------------

/** The last segment of a path the state keys by, which is always POSIX. */
function basenameOf(refPath) {
  return refPath.slice(refPath.lastIndexOf('/') + 1);
}

/**
 * The items a prune takes, by path: the orphans on Canvas that nothing holds
 * back, of one type or of any. The same under a run without the flag, so that a
 * `status` lists the files that a prune would then delete.
 */
function goingItems(ctx, ofType = null) {
  const { canvas: orphans } = ctx.report.orphans;
  const heldModules = new Set(
    orphans
      .filter((orphan) => orphan.kind === 'module' && orphan.reason)
      .map((orphan) => orphan.moduleFolder),
  );
  const going = new Set();
  for (const orphan of orphans) {
    if (orphan.kind !== 'item') continue;
    if (ofType !== null && orphan.canvasType !== ofType) continue;
    if (orphan.reason) continue;
    if (orphan.coveredByModule) {
      if (heldModules.has(orphan.moduleFolder)) continue;
    } else {
      const canvasItem = ctx.canvasOf.get(orphan.itemPath);
      if (!canvasItem || canvasItem.canvasHash == null) continue;
      if (keptElsewhere(ctx, canvasItem)) continue;
    }
    going.add(orphan.itemPath);
  }
  return going;
}

/**
 * The Canvas files, by id, that something other than an unused row of
 * `state.files` is on: a file item this run leaves, on either side, an alert
 * icon, a row that is itself in use, or an item on Canvas that shows the file
 * (`shownOnCanvas`).
 *
 * A file item here counts for the file of its binary as well as for the one its
 * row names. A new one has no row, and one whose wrapper names another binary
 * by now has a row on the file it leaves: this run puts both on the file that
 * the binary has, and that file was listed as one nothing uses, and planned for
 * deletion, in the same plan.
 *
 * A file item on Canvas counts without a row as well. A colleague can have made
 * it on a file the engine uploaded, and it is as visible here as the others. The
 * row of one that is gone on both sides does not: this run drops it, and counted,
 * it kept the file off the list until the run after.
 */
function filesInUse(ctx, base, localItems, canvasItems, rowInUse) {
  const wrapped = new Set(localItems.map((item) => item.binaryPath));
  const used = new Set();
  const add = (id) => {
    if (id != null) used.add(String(id));
  };
  for (const [refPath, row] of Object.entries((base && base.files) || {})) {
    const ref = toPosixPath(refPath);
    if (row && (rowInUse(ref) || wrapped.has(ref))) add(row.canvas_file_id);
  }
  for (const icon of Object.values((base && base.icons) || {})) {
    add(icon && icon.canvas_file_id);
  }
  const going = goingItems(ctx, 'file');
  const planned = [...ctx.report.actions, ...ctx.report.withheld];
  const dropped = (itemPath) =>
    planned.some(
      ({ type, folder, itemPath: of }) =>
        (type === 'drop-base-row' && of === itemPath) ||
        (type === 'drop-base-module' && folder === folderOf(itemPath)),
    );
  for (const { itemPath, row } of ctx.baseRows.values()) {
    if (row?.canvas_type !== 'file') continue;
    if (!going.has(itemPath) && !dropped(itemPath)) add(row.canvas_id);
  }
  for (const item of canvasItems) {
    if (item.canvasType === 'file' && !going.has(ctx.basePathOf.get(item))) {
      add(item.canvasId);
    }
  }
  for (const id of shownOnCanvas(ctx, canvasItems)) add(id);
  return used;
}

/**
 * The Canvas files, by id, that the body of an item on Canvas names and still
 * will after the run.
 *
 * What `course/` embeds is not all that shows a file. A colleague can have put
 * a link back in Canvas, and a page can be on Canvas alone: the same run pulls
 * it, or leaves it, and deleted the file under it, so the page had a dead link
 * until a later run uploaded the file again.
 *
 * Not the body this run replaces with the one here, whose links the gather of
 * `course/` counted, and not that of an item a prune takes. As for a file item,
 * a run without the flag reads the same, so that `status` lists what a prune
 * would delete.
 */
function shownOnCanvas(ctx, canvasItems) {
  const lands = (type) => writeLands(ctx, type) || writesNothing(ctx);
  const replaced = new Set(
    [...ctx.report.actions, ...ctx.report.withheld]
      .filter(
        ({ type, contentUnchanged }) =>
          type === 'update-canvas-item' && !contentUnchanged && lands(type),
      )
      .map(({ moduleItemId }) => String(moduleItemId)),
  );
  const going = goingItems(ctx);
  const shown = new Set();
  for (const item of canvasItems) {
    if (item.namedFiles.length === 0) continue;
    if (replaced.has(String(item.moduleItemId))) continue;
    if (going.has(ctx.basePathOf.get(item))) continue;
    for (const id of item.namedFiles) shown.add(id);
  }
  return shown;
}

/**
 * The binaries in `state.files` that no markdown in the course embeds any more.
 *
 * A row under `state.files` is created by a path an item points at: push
 * uploads what `extractFileReferences` finds and files the Canvas id under that
 * path, pull downloads what a Canvas body names and does the same. Nothing has
 * ever taken one away. Rename `_files/logo.png` to `_files/brand.png` and fix
 * the `![](…)`, and the run uploads the same bytes a second time under the new
 * path: Canvas keeps two copies, the old one live in the course Files area with
 * nothing pointing at it, and the state keeps a row for a path that no longer
 * exists. This is the sweep that notices.
 *
 * **It is a whole-course question, and the fence around it is the point.** "No
 * item references this file" is only true if every markdown item in `course/`
 * was read, and getting that wrong deletes live images out of a live course. So
 * two things are checked before a single row is looked at:
 *
 * - **A tree the gather could not read whole.** `local.embedded.complete`
 *   answers that, and it is default-deny: absent — which is what a hand-built
 *   `local` hands over — reads as "not proven" exactly like false. This is the
 *   fence that is load-bearing today.
 * - **`-m` scoping**, which is a fence for a different reason. Every call site
 *   hands `gatherLocal` the whole `course/` tree whatever `-m` says, so the set
 *   really is complete on a scoped run too — the restriction is applied here,
 *   in the planner, and nowhere else. It still sweeps nothing, on the same
 *   ground the rest of this file confines a scoped run: `-m` is the author
 *   saying which modules this run may touch, and a Canvas file belonging to a
 *   module they did not name is not this run's to delete. That it also survives
 *   somebody scoping the gather by module later — an obvious optimisation, and
 *   one that would turn every file an unscanned module embeds into an orphan —
 *   is the second reason to keep it.
 *
 * **The row outlives the Canvas file it names, and never the other way round.**
 * Dropping the row is cheap and safe on its own — it is dead local bookkeeping
 * — but it is also the last thing in this repo that knows the orphaned Canvas
 * file exists. Drop it on a run that does not delete the file and the file is
 * stranded for good: unreachable to this sweep, which reads `state.files`, and
 * unreachable to `--prune-canvas`, which only ever considered items. That is
 * the same reason `deleteModule` in `lib/sync/state.js` leaves these rows alone
 * when a module goes. So the row goes only with the delete that empties it, and
 * the executor drops it there.
 *
 * A page that names the Canvas file by its address there uses it as much as one
 * that names the local copy, though that copy reads as unused (`canvasFiles` in
 * `lib/sync/gather.js`), and so does one that names it by an id it had before.
 *
 * **Nor is a file an orphan while something else is on it** (`filesInUse`). A
 * file item that wraps the same binary is on the same Canvas file, and an older
 * release could leave two rows on one. Such a row is not reported and stays: it
 * still says which file on Canvas the one here is, so a page that embeds it
 * again uploads nothing, and the sweep finds it again once the last use goes.
 *
 * Two unused rows on one file are one orphan and one delete, which takes the
 * other rows along (`alsoPaths`).
 *
 * **And none is deleted while Canvas would not list some module.** A file item
 * a colleague made there has no row, so nothing here can see it, and deleting
 * on the strength of a course read only in part is the guess the wall refuses
 * for an item too (`keptElsewhere`). The orphan is listed with that reason.
 */
function planEmbeddedFileOrphans(ctx, base, local, localItems, canvasItems) {
  const rows = (base && base.files) || {};
  const embedded = local && local.embedded;

  if (ctx.policy.modules !== null) return;
  if (!embedded || embedded.complete !== true) return;

  // A row keyed under a folder fenced off behind an unreadable module is
  // left alone with the rest of that module. The sweep's own question is
  // answered from the local tree, but its conclusion is about the Canvas
  // file — and with the module's local folder gone and its Canvas side
  // unlisted, "nothing embeds this any more" is exactly the guess the wall
  // exists to refuse: the unlisted pages may be what embeds it.
  //
  // A page shows a file in more forms than a push uploads, and so does a page of
  // the website that is no item. A file neither of them reads, a draft, keeps no
  // file on Canvas: nobody sees it there, and the copy here stays. The orphan
  // names it.
  const shown = new Set([
    ...localItems.flatMap((item) => item.shows),
    ...ctx.otherPages
      .filter(({ onSite }) => onSite)
      .flatMap(({ shows }) => shows),
  ]);
  const unseenPage = (ref) =>
    ctx.otherPages.find(({ onSite, shows }) => !onSite && shows.includes(ref));
  const rowInUse = (ref) =>
    ctx.unreadableFolders.has(folderOf(ref)) ||
    embedded.refs.has(ref) ||
    shown.has(ref);
  const used = filesInUse(ctx, base, localItems, canvasItems, rowInUse);
  const usesFile = (id) =>
    isNamed(base, used, id) || isNamed(base, embedded.canvasFiles, id);

  // The unused rows, by the file they are on. A row that names no file is on
  // its own.
  const unused = new Map();
  for (const [refPath, row] of Object.entries(rows)) {
    if (!row) continue;
    const ref = toPosixPath(refPath);
    if (rowInUse(ref)) continue;
    const id = String(row.canvas_file_id);
    if (usesFile(id)) continue;
    const key = row.canvas_file_id == null ? ref : `file:${id}`;
    if (unused.has(key)) unused.get(key).alsoPaths.push(ref);
    else unused.set(key, { ref, row, alsoPaths: [] });
  }

  for (const { ref, row, alsoPaths } of unused.values()) {
    const unseen = [ref, ...alsoPaths].map(unseenPage).find(Boolean);
    const shownIn = {
      ...(unseen && { onlyShownIn: unseen.path }),
      // Whether the author still has the file: nothing here goes with it.
      ...(embedded.gone && {
        stillHere: [ref, ...alsoPaths].some((each) => !embedded.gone.has(each)),
      }),
    };
    const orphan = {
      kind: 'file',
      itemPath: ref,
      title: basenameOf(ref),
      canvasType: 'file',
      canvasFileId: row.canvas_file_id ?? null,
      pruned: false,
      ...shownIn,
    };
    ctx.report.orphans.canvas.push(orphan);
    if (!ctx.policy.pruneCanvas) continue;
    if (ctx.unreadableModuleNames.length > 0) {
      const names = ctx.unreadableModuleNames.map((name) => `"${name}"`);
      orphan.reason =
        `left alone: Canvas would not list ${names.join(', ')}, and a file ` +
        'item there may use it';
      continue;
    }

    orphan.pruned = emit(ctx, {
      type: 'delete-canvas-file',
      itemPath: ref,
      canvasFileId: row.canvas_file_id ?? null,
      title: orphan.title,
      ...(alsoPaths.length > 0 ? { alsoPaths } : {}),
      ...shownIn,
    });
  }
}

/**
 * The Canvas files that file items went away from while the run that was to
 * delete them ended first, or was refused it (`left_files` in the sync state).
 * No row names such a file, so nothing else would list it. It is an orphan like
 * an embedded file that nothing embeds, under the same guards, and only a prune
 * deletes it: the run that was to do so knew that it had just left the file, and
 * this one does not know what happened to the file since.
 *
 * Not while something uses the file, and not while a page or a new file item
 * here is for a binary with the name of the file that has none on Canvas yet:
 * its upload may go over this one. One that was renamed in Canvas, or locked by
 * somebody, is somebody's by now: it is listed with that and stays, and the run
 * that says so forgets the mark.
 */
function planLeftFiles(ctx, { base, local, canvas }, localItems, canvasItems) {
  const embedded = local && local.embedded;
  if (ctx.policy.modules !== null) return;
  if (!embedded || embedded.complete !== true) return;

  const leaving = new Set(ctx.leftBy.values());
  const used = filesInUse(
    ctx,
    base,
    localItems,
    canvasItems.filter((item) => !leaving.has(item)),
    () => true,
  );
  const usesFile = (id) =>
    isNamed(base, used, id) || isNamed(base, embedded.canvasFiles, id);
  const coming = new Set(
    [
      ...embedded.refs.keys(),
      ...localItems
        .filter(({ itemPath, binaryPath }) => {
          const row = ctx.baseRows.get(itemPath)?.row;
          return binaryPath && !row;
        })
        .map(({ binaryPath }) => binaryPath),
    ]
      .filter((ref) => !ctx.baseFiles[ref])
      .map(basenameOf),
  );
  const forgets = (orphan) => {
    orphan.forgotten = true;
    emit(ctx, { type: 'forget-left-file', canvasFileId: orphan.canvasFileId });
  };
  for (const [id, { name, closed }] of Object.entries(base?.left_files ?? {})) {
    const { file, unreadable } = canvas.leftFiles?.get(id) ?? {};
    if (isLeftFileOver(id, file, unreadable)) continue;
    if (usesFile(id) || coming.has(name)) continue;
    const orphan = {
      kind: 'file',
      leftByItem: true,
      itemPath: `Canvas file ${id}`,
      title: name,
      canvasType: 'file',
      canvasFileId: id,
      pruned: false,
    };
    ctx.report.orphans.canvas.push(orphan);
    if (unreadable) {
      orphan.reason = `left alone: Canvas would not give it (${unreadable})`;
    } else if (file.name !== name) {
      orphan.reason = `left alone: it is called "${file.name}" on Canvas now`;
      forgets(orphan);
    } else if (file.locked && closed !== true) {
      orphan.reason = 'left alone: somebody locked it in Canvas';
      forgets(orphan);
    } else if (ctx.unreadableModuleNames.length > 0) {
      const names = ctx.unreadableModuleNames.map((each) => `"${each}"`);
      orphan.reason =
        `left alone: Canvas would not list ${names.join(', ')}, and a file ` +
        'item there may use it';
    } else if (ctx.policy.pruneCanvas) {
      orphan.pruned = emit(ctx, {
        type: 'delete-canvas-file',
        leftByItem: true,
        itemPath: orphan.itemPath,
        canvasFileId: id,
        title: name,
      });
    }
  }
}

/** Whether a file an earlier run left is gone, or its id is another file's now. */
function isLeftFileOver(id, file, unreadable) {
  if (unreadable !== null) return false;
  return file === null || file.id !== id;
}

/** What sends the binary of a file item, or goes on where a run stopped. */
const FINISHES_AN_UPLOAD = new Set([
  'create-canvas-item',
  'update-canvas-item',
]);

/**
 * Drop the marks of a run that was cut off once there is nothing left to them.
 * Each says what the next run is to finish, and none of them is of use when
 * that is not there any more.
 *
 * - `left_files`: the file is gone from Canvas, or a row names it.
 * - `left_item`: the module item is gone, or is that of another row.
 * - `next_file`: the row is on that file, or the file here is what it was at the
 *   last sync, so the item goes nowhere, or no module item is on that file. Kept
 *   while the item is to be made or updated, which reads the mark and then
 *   drops it.
 *
 * Nothing is concluded from a module that Canvas would not list.
 */
function forgetDeadMarks(ctx, { base, canvas }, localItems, canvasItems) {
  const named = new Set(
    [
      ...Object.values(ctx.baseFiles).map((row) => row?.canvas_file_id),
      ...[...ctx.baseRows.values()].map(({ row }) => row?.canvas_id),
    ].map(String),
  );
  for (const id of Object.keys(base?.left_files ?? {})) {
    const { file, unreadable } = canvas.leftFiles?.get(id) ?? {};
    if (named.has(id) || isLeftFileOver(id, file, unreadable)) {
      emit(ctx, { type: 'forget-left-file', canvasFileId: id });
    }
  }

  const allListed = ctx.unreadableModuleNames.length === 0;
  const here = new Map(localItems.map((item) => [item.itemPath, item]));
  for (const key of ctx.ownCreates.keys()) {
    const isHere = key.includes('/')
      ? here.has(key)
      : ctx.localFolders.has(key);
    if (!isHere) emit(ctx, { type: 'forget-unanswered-create', key });
  }
  const goes = new Set(
    [...ctx.report.actions, ...ctx.report.withheld]
      .filter(({ type }) => FINISHES_AN_UPLOAD.has(type))
      .map(({ itemPath }) => itemPath),
  );
  for (const { itemPath, row } of ctx.baseRows.values()) {
    const about = { folder: folderOf(itemPath), itemPath };
    if (row?.left_item != null && !ctx.leftBy.has(itemPath)) {
      const listed = canvasItems.some(
        ({ moduleItemId }) => String(moduleItemId) === String(row.left_item),
      );
      if (listed || allListed) {
        const moduleItemId = row.left_item;
        emit(ctx, { type: 'forget-left-item', ...about, moduleItemId });
      }
    }
    if (row?.next_file == null || goes.has(itemPath)) continue;
    const next = String(row.next_file);
    const item = here.get(itemPath);
    const isMade = canvasItems.some(
      ({ canvasType, canvasId }) =>
        canvasType === 'file' && String(canvasId) === next,
    );
    if (
      next === String(row.canvas_id) ||
      (item && !hasLocalChanged(row, item)) ||
      (allListed && !isMade)
    ) {
      emit(ctx, {
        type: 'forget-next-file',
        ...about,
        canvasFileId: row.next_file,
      });
    }
  }
}

/**
 * The locks that an earlier run was to put back and could not (`pending_locks`
 * in the sync state): Canvas opened the file for an upload and refused the
 * request to lock it. Whatever module a run is for, the file is open until then.
 *
 * Not where this run publishes a file item on that file: that is the word of the
 * author, and it takes the mark away (`forgetLock` in `lib/sync/apply.js`). One
 * that comes to the file from another one opens nothing, published in this run or
 * before it (`heedsLock`): of such a publish only the file the item was on counts.
 * Nor does one that its row has as published and that is still to be placed:
 * the run that sent its file meant to leave the lock (`newItemLeavesLock`).
 */
function planPendingLocks(ctx, base, localItems) {
  const files = (base && base.files) || {};
  const binaryOf = new Map(
    localItems.map((item) => [item.itemPath, item.binaryPath]),
  );
  const opened = new Set();
  const openedBinaries = new Set();
  const heeding = new Set(
    [...ctx.report.actions, ...ctx.report.withheld]
      .filter(({ heedsLock }) => heedsLock)
      .map(({ itemPath }) => itemPath),
  );
  for (const action of [...ctx.report.actions, ...ctx.report.withheld]) {
    if (action.canvasType !== 'file') continue;
    if ((action.publishedOnCanvas ?? action.published) !== true) continue;
    if (ACTION_SIDES[action.type] !== 'canvas' || action.heedsLock) continue;
    const row = ctx.baseRows.get(action.itemPath)?.row;
    const ref = binaryOf.get(action.itemPath);
    if (ref != null) openedBinaries.add(ref);
    // Published already when a run stopped before it made the module item.
    if (action.placing && row?.published === true) continue;
    // The file of a new item is on the row of another one when no page has it.
    const others = [...ctx.baseRows]
      .filter(([itemPath]) => ref != null && binaryOf.get(itemPath) === ref)
      .map(([, other]) => other.row?.canvas_id);
    const come = heeding.has(action.itemPath)
      ? []
      : [files[ref]?.canvas_file_id, ...others];
    for (const id of [row?.canvas_id, ...come]) {
      if (id != null) opened.add(String(id));
    }
  }
  for (const [id, name] of Object.entries((base && base.pending_locks) || {})) {
    if (opened.has(id)) continue;
    const isIt = (other) => other != null && String(other) === id;
    const [ref] =
      Object.entries(files).find(([, row]) => isIt(row?.canvas_file_id)) || [];
    const [itemPath] =
      [...ctx.baseRows].find(
        ([, { row }]) => row?.canvas_type === 'file' && isIt(row.canvas_id),
      ) || [];
    emit(ctx, {
      type: 'lock-canvas-file',
      itemPath: ref ?? binaryOf.get(itemPath) ?? name,
      canvasFileId: id,
    });
  }
  // The same for a new file whose upload got no answer, which has no id here.
  const unanswered = (base && base.unanswered_uploads) || {};
  for (const [ref, place] of Object.entries(unanswered)) {
    if (openedBinaries.has(ref)) continue;
    emit(ctx, { type: 'lock-canvas-file', itemPath: ref, place });
  }
}

/**
 * Take up the files that an earlier run took an unpublished file item from and
 * did not get to open (`pending_unlocks` in the sync state), whatever module a
 * run is for. The end of the run judges each as if it had taken the item off
 * itself: the file opens when a page students can see shows it and no file item
 * is on it (`unlockEmbeddedFiles` in `lib/sync/apply.js`).
 *
 * Only while the lock is still the one that item had set (`own`): the id answers
 * with the same file, and with the date it had when the item went, which an
 * unlock and the lock of an open file both move (`isUntouched`). Otherwise
 * somebody may have locked the file since, so it stays closed, and the report
 * names it.
 *
 * A mark goes when the file is gone or open. One that Canvas would not give is
 * left for the next run.
 */
function planPendingUnlocks(ctx, base, closedFiles) {
  for (const [id, mark] of Object.entries(base?.pending_unlocks ?? {})) {
    const { file, unreadable } = closedFiles?.get(id) ?? {};
    if (file === undefined || unreadable) continue;
    if (file === null || !file.locked) {
      emit(ctx, { type: 'forget-unlock', canvasFileId: id });
      continue;
    }
    emit(ctx, {
      type: 'unlock-canvas-file',
      itemPath: mark.name || `Canvas file ${id}`,
      canvasFileId: id,
      file: file.found,
      own: file.id === id && isUntouched(file.found, mark),
    });
  }
}

/**
 * How long after an upload a moved `updated_at` is Canvas's own doing: the date
 * moves by itself within seconds, twice in the first twelve of an upload on 1
 * January 2027, while `modified_at` stays.
 */
const SETTLES_MS = 30000;

/**
 * Whether the date of a file says that nobody touched its lock since a mark: it
 * is the date of the mark, or both are of the first seconds after the upload of
 * the bytes that are there. What a person does in those seconds is not seen.
 */
function isUntouched({ updated_at: now, modified_at: uploaded } = {}, mark) {
  const then = mark.updated_at;
  if (then == null || now == null) return false;
  if (now === then) return true;
  const since = (date) => Date.parse(date) - Date.parse(uploaded);
  return since(then) >= 0 && since(now) >= 0 && since(now) <= SETTLES_MS;
}

/**
 * Have the module items removed that an earlier run replaced and left on
 * Canvas (`leftBy`, from `matchBaseToCanvas`): the run was cut off, or Canvas
 * refused, between the new module item of a file item that went to another
 * file and the delete of the old one. Whatever module a run is for, as far as
 * Canvas listed the item. A `pull` and `status` leave it and say so.
 */
function planLeftItems(ctx) {
  for (const [itemPath, left] of ctx.leftBy) {
    emit(ctx, {
      type: 'remove-canvas-item',
      folder: ctx.baseRows.get(itemPath)?.baseFolder ?? null,
      itemPath,
      title: left.title,
      canvasType: left.canvasType,
      moduleItemId: left.moduleItemId,
      canvasModuleId: left.canvasModuleId,
    });
  }
}

// ---------------------------------------------------------------------------
// Renames and the collision guard
// ---------------------------------------------------------------------------

/**
 * Whether no module on Canvas holds the item of a row, so that a rename has no
 * module item to carry over: no module that Canvas would not list either. The
 * object may be there still, in no module (`outsideOf`), or be one that is to be
 * placed yet (`waitingOf`).
 *
 * Where the module is gone as well, a `--prune-local` asks for the file as
 * before. The new file would have the module made again, and then the prune
 * takes the other files of the folder, which the question held.
 */
function hasNothingToCarry(ctx, modules, { itemPath, row }) {
  const { canvasModuleId } = modules.get(folderOf(itemPath)) ?? {};
  if (
    ctx.policy.pruneLocal &&
    !ctx.canvasModuleNames.has(String(canvasModuleId))
  ) {
    return false;
  }
  return (
    !ctx.canvasOf.has(itemPath) &&
    !ctx.ambiguousRows.has(itemPath) &&
    outOfSight(ctx, row) === null
  );
}

/** The types of which a run makes an object that a second one would double. */
const MADE_TYPES = new Set(['page', 'assignment', 'discussion']);

/**
 * What Canvas said about the object of a row that no module holds, for a file
 * that may be this row's under another name.
 *
 * The plan reads no more of Canvas than its module items, so the command asks
 * for the object, once a run and only here (`findOutside` in
 * `lib/sync/gather.js`), and plans again with the answer in `canvas.outside`.
 * Until then, and while Canvas did not say, the paths are held: in doubt
 * nothing is made.
 *
 * A file item and a reference are left out. The file of the one is found by
 * its place among the files, and the other has no object of its own.
 *
 * @returns {object|null} `{canvasType, canvasId, pageUrl, found, title}`, with
 *   `found` `'there'`, `'unknown'` or undefined before Canvas was asked, or null
 *   for an object that is gone and for a row that names none.
 */
function outsideOf(ctx, { itemPath, row }) {
  if (!MADE_TYPES.has(row.canvas_type)) return null;
  const pageUrl = row.canvas_type === 'page' ? (row.page_url ?? null) : null;
  const canvasId = row.canvas_id ?? null;
  if (pageUrl === null && canvasId === null) return null;
  const answer = ctx.outside[itemPath];
  if (answer?.found === 'gone') return null;
  return {
    canvasType: row.canvas_type,
    canvasId,
    pageUrl,
    found: answer?.found,
    title: answer?.title ?? row.title ?? null,
  };
}

/**
 * The same question about a row that still waits for its module item, answered
 * from the row: its object is on Canvas and in no module by what the row itself
 * says, so nobody has to ask Canvas. One that was deleted since is made again by
 * the write that finds it gone, as for every row that waits.
 *
 * A file item is asked about too: its file is on Canvas as well, and without an
 * answer both wrappers would be held for good in a course that is only pushed.
 *
 * @returns {object|null} As `outsideOf`, with `waits`, or null for a row that
 *   does not wait.
 */
function waitingOf({ row }) {
  if (!awaitsPlacement(row)) return null;
  return {
    canvasType: row.canvas_type,
    canvasId: row.canvas_id ?? null,
    pageUrl: row.canvas_type === 'page' ? (row.page_url ?? null) : null,
    found: 'there',
    waits: true,
    title: row.title ?? null,
  };
}

/**
 * Fold the detected renames into the base index, so that everything downstream
 * classifies the item against the path it actually sits at now.
 *
 * An exact rename is applied here and reported as a `rekey-base` action; the
 * item is then classified normally, against its new path. A probable one is
 * held: both the old path and the new one are taken out of the truth table
 * until the author answers, because letting them through would report a delete
 * of the Canvas object and a create of a second copy of the same content — the
 * exact duplication rename detection exists to prevent.
 *
 * Under `-m` a rename is applied when either of its ends is in scope. From the
 * module the file left, the row follows it and that is all; from the module it
 * reached, the item is moved on Canvas as well.
 */
function applyRenames(ctx, base, localItems, canvasItems) {
  const inScope = (itemPath) => ctx.included(folderOf(itemPath));
  // Over the whole course, whatever `-m` says. A file dragged to another module
  // has one end in each, so a detection that saw only the modules in scope read
  // it as deleted in the one and new in the other: `-m <source>` pruned the
  // Canvas item, and `-m <target>` created a second copy of it.
  const hashes = new Set(
    [...base.rows.values()].map(({ row }) => row && row.local_hash),
  );
  const { renames } = detectRenames({
    base: [...base.rows.values()],
    // A row an earlier release wrote holds the hash that release took.
    local: localItems.map((item) => {
      const earlier = item.earlierHashes.find((hash) => hashes.has(hash));
      return earlier === undefined || hashes.has(item.localHash)
        ? item
        : { ...item, localHash: earlier };
    }),
    canvas: canvasItems,
  });

  const rekeys = new Map();
  const recorded = [];
  // The rows whose question of an earlier run is still open.
  const stillAsked = new Set();
  // Moves this run can follow but not record, by the folder they went to.
  const unrecorded = new Map();
  // The rows that go to a new file with an object no module holds.
  const unplaced = new Set();
  const follow = (rename) => {
    rekeys.set(rename.from, rename.to);
    // The row can only be filed under a module the state links to Canvas.
    // One it does not link is created or paired by the run that covers it,
    // and that run records the move with it.
    const target = base.modules.get(folderOf(rename.to));
    if (!inScope(rename.to) && (!target || target.canvasModuleId == null)) {
      const moved = unrecorded.get(folderOf(rename.to)) || [];
      moved.push(rename);
      unrecorded.set(folderOf(rename.to), moved);
      return;
    }
    recorded.push(rename);
  };
  for (const rename of renames) {
    // One end in scope is enough: the run is about that module, and what it
    // holds or lost cannot be read without the other end. With neither in
    // scope the rename is another run's, and is not asked about either.
    if (!inScope(rename.from) && !inScope(rename.to)) continue;

    // A rename touching a folder fenced off behind an unreadable module is
    // parked whole, without even asking. Following it would put the row where
    // the wall in `planModule` cannot see one end of it: re-keyed *out*, the
    // row lands in a readable context whose Canvas match is missing — the
    // module's items were never listed — and reads as "deleted on Canvas",
    // which under `--prune-local` deletes the file that was just moved.
    // Refusing the pair instead would create the new path as a second Canvas
    // copy of an object that exists, just invisibly. Parking both ends does
    // neither: the sets below take the source out of the truth table and the
    // target out of adoption and creation, and the module's own skipped entry
    // is the one account the author gets.
    if (
      ctx.unreadableFolders.has(folderOf(rename.from)) ||
      ctx.unreadableFolders.has(folderOf(rename.to))
    ) {
      ctx.pendingRenameSources.add(rename.from);
      ctx.pendingRenameTargets.add(rename.to);
      continue;
    }

    const answer = ctx.policy.resolved.renames[rename.from];
    const confirmed = answer === rename.to || answer === true;
    const rejected = answer === false || answer === null;

    if (rename.confidence === 'exact' || confirmed) {
      follow(rename);
      continue;
    }
    if (rejected) continue;
    // Nor is there a question about a row whose object Canvas no longer has. A
    // run that cannot ask would hold the new file for good. The row goes as that
    // of any item gone on both sides.
    //
    // No module holding it is all the plan knows, and a page taken out of its
    // module is still there: the new file would get a second one beside it. So
    // Canvas is asked for the object itself (`outsideOf`), and while it is
    // there, or did not say, both paths are held for another question: that
    // page, or a new one.
    const question = {
      from: rename.from,
      to: rename.to,
      confidence: rename.confidence,
      fromFolder: folderOf(rename.from),
      toFolder: folderOf(rename.to),
      ...(rename.movedFolder ? { movedFolder: true } : {}),
    };
    //
    // A row that waits for its module item is the same question, and `push` has
    // to be able to ask it: it is the run that places the object.
    const left = base.rows.get(rename.from);
    if (hasNothingToCarry(ctx, base.modules, left)) {
      const waiting = waitingOf(left);
      const outside = waiting ?? outsideOf(ctx, left);
      const choice = ctx.policy.resolved.outside[rename.from];
      if (outside === null || choice === 'new') continue;
      if (choice === 'use' && outside.found === 'there') {
        if (!waiting) unplaced.add(rename.from);
        follow(rename);
        continue;
      }
      ctx.report.pending.outside.push({ ...question, ...outside });
    } else {
      ctx.report.pending.renames.push(question);
    }
    ctx.pendingRenameSources.add(rename.from);
    ctx.pendingRenameTargets.add(rename.to);
    // What made this a question is gone once the rest of the folder is
    // followed, so the row keeps it (`detectRenames`, step 2).
    if (rename.movedFolder) {
      stillAsked.add(rename.from);
      if (base.rows.get(rename.from)?.row?.rename_asked !== true) {
        emit(ctx, {
          type: 'note-asked-rename',
          folder: folderOf(rename.from),
          itemPath: rename.from,
        });
      }
    }
  }
  // And loses it with the answer, or with the file it was asked about. A row
  // that went to its new path left it behind there (`rekey-base`).
  for (const [itemPath, { row }] of base.rows) {
    if (row?.rename_asked !== true || stillAsked.has(itemPath)) continue;
    if (!inScope(itemPath) || recorded.some(({ from }) => from === itemPath)) {
      continue;
    }
    if (ctx.unreadableFolders.has(folderOf(itemPath))) continue;
    emit(ctx, {
      type: 'forget-asked-rename',
      folder: folderOf(itemPath),
      itemPath,
    });
  }

  // The row of a subfolder takes along every row that is still under it
  // (`renamePaths` in `lib/sync/state.js`), so what left the subfolder goes
  // first: after it, its row is not where the action says.
  //
  // And one that the file at its new place is not (`stays`) is left where it was:
  // both rows would have that path, and the file has one of its own to come.
  const here = new Set(localItems.map(({ itemPath }) => itemPath));
  const staysUnder = (from, to) =>
    [...base.rows.keys()].filter(
      (itemPath) =>
        itemPath.startsWith(`${from}/`) &&
        !rekeys.has(itemPath) &&
        here.has(`${to}${itemPath.slice(from.length)}`),
    );
  const depth = ({ from }) => from.split('/').length;
  for (const { from, to, confidence } of recorded.sort(
    (a, b) => depth(b) - depth(a),
  )) {
    const rekey = {
      type: 'rekey-base',
      from,
      to,
      fromFolder: folderOf(from),
      toFolder: folderOf(to),
      confidence,
    };
    const stays = staysUnder(from, to);
    if (stays.length > 0) rekey.stays = stays;
    // The module item the row names is gone, and the run may end before the
    // new one: without it the row says that its object is still to be placed.
    if (unplaced.has(from)) rekey.unplaced = true;
    if (emit(ctx, rekey)) ctx.rekeyOf.set(to, rekey);
  }

  for (const [folder, moved] of unrecorded) {
    const [first] = moved;
    const others = moved.length - 1;
    const what =
      others === 0
        ? `${first.from} moved to ${first.to}`
        : `${first.from} and ${others} other ${others === 1 ? 'item' : 'items'} ` +
          `moved to ${folder}/`;
    ctx.report.decisions.push({
      kind: 'move-outside-scope',
      moduleFolder: folder,
      moves: moved.map(({ from, to }) => ({ from, to })),
      summary:
        `${what}, a module the sync state does not link to Canvas and this ` +
        'run does not cover. Nothing was done about the move. Run again ' +
        `without -m, or with -m ${quotedForShell(folder)}, to carry it to Canvas.`,
    });
  }

  for (const [from, to] of rekeys) ctx.movedFrom.set(to, from);
  if (rekeys.size === 0) return;

  const rows = new Map();
  for (const [itemPath, entry] of base.rows) {
    const to = rekeys.get(itemPath);
    // What `awaitsPlacement` goes by: the page is written over and gets its
    // module item (`planPlacement`).
    const row = unplaced.has(itemPath)
      ? { ...entry.row, module_item_id: null }
      : entry.row;
    rows.set(to || itemPath, to ? { ...entry, itemPath: to, row } : entry);
  }
  base.rows = rows;
  for (const module of base.modules.values()) {
    module.order = module.order.map(
      (itemPath) => rekeys.get(itemPath) || itemPath,
    );
  }

  // The Canvas match was made on ids, which a rename does not touch, so it
  // moves with the row rather than being redone.
  for (const [from, to] of rekeys) {
    const candidates = ctx.ambiguousRows.get(from);
    if (candidates) {
      ctx.ambiguousRows.delete(from);
      ctx.ambiguousRows.set(to, candidates);
    }
    const canvasItem = ctx.canvasOf.get(from);
    ctx.canvasOf.delete(from);
    if (!canvasItem) continue;
    ctx.canvasOf.set(to, canvasItem);
    ctx.basePathOf.set(canvasItem, to);
  }
}

/**
 * Fold the binaries that moved without a command (in the editor, with `git mv`)
 * into the rows of `state.files`, as `applyRenames` does for the items: the
 * file on Canvas stays the same one, so nothing is uploaded and no page pushed
 * for it. Whatever needs its old place there moves it, as after
 * `movetomodule-item` (`clearPlace` in `lib/sync/apply.js`).
 *
 * The exact half of `detectRenames`, on the bytes: one recorded binary left its
 * path, and one path without a row holds its contents. More than one on either
 * side is not guessed, and goes up as a new file. A binary has left its path
 * when nothing is there and nothing references it, or when other contents are
 * there and no item from before this run uses them: those are another file. For
 * an item that was there they are the new contents of the file it had.
 *
 * Not for one that has another name now: its file on Canvas would keep the old
 * one, and a new binary of that name would go up over it. Nor for a file that
 * another row is on too, nor to a path that a file item from before is on with
 * another file, nor beside a module Canvas would not list.
 *
 * @returns {object} `base` with the rows under the paths they have now.
 */
function followMovedFiles(ctx, base, local, localItems) {
  if (!ctx.embeddedHashes) return base;
  const refs = ctx.embeddedHashes;
  const gone = local.embedded.gone ?? new Set();
  const rows = Object.entries((base && base.files) || {});
  const known = localItems.filter(({ itemPath }) => ctx.baseRows.has(itemPath));

  const hasLeft = (ref, { sha256 }) => {
    if (!refs.has(ref)) return gone.has(ref);
    const now = refs.get(ref);
    return (
      now != null &&
      now !== sha256 &&
      !known.some(
        ({ embeds, binaryPath }) => embeds?.includes(ref) || binaryPath === ref,
      )
    );
  };
  const left = new Set(
    rows
      .filter(([ref, row]) => row?.sha256 != null && hasLeft(ref, row))
      .map(([ref]) => ref),
  );
  if (left.size === 0) return base;

  const { renames } = detectRenames({
    base: rows.map(([itemPath, row]) => ({
      itemPath,
      row: { local_hash: row?.sha256 },
    })),
    local: [...new Set([...refs.keys(), ...rows.map(([ref]) => ref)])]
      .filter((ref) => !left.has(ref))
      .map((itemPath) => ({ itemPath, localHash: refs.get(itemPath) })),
  });

  const inScope = (ref) => ctx.included(folderOf(ref));
  const moved = new Map();
  for (const { from, to } of renames) {
    if (!inScope(from) && !inScope(to)) continue;
    if (basenameOf(from) !== basenameOf(to)) continue;
    const ends = [folderOf(from), folderOf(to)];
    if (ends.some((folder) => ctx.unreadableFolders.has(folder))) continue;
    const id = base.files[from].canvas_file_id;
    const isIt = (other) => String(other) === String(id);
    if (
      id == null ||
      rows.some(([ref, row]) => ref !== from && isIt(row?.canvas_file_id)) ||
      known.some(
        ({ itemPath, binaryPath }) =>
          binaryPath === to && !isIt(ctx.baseRows.get(itemPath).row?.canvas_id),
      )
    ) {
      continue;
    }
    moved.set(from, to);
    emit(ctx, {
      type: 'rekey-base',
      from,
      to,
      fromFolder: ends[0],
      toFolder: ends[1],
      confidence: 'exact',
    });
  }
  if (moved.size === 0) return base;
  return {
    ...base,
    files: Object.fromEntries(
      rows.map(([ref, row]) => [moved.get(ref) ?? ref, row]),
    ),
  };
}

/**
 * Refuse the one state that cannot be reconciled: the state links nothing in a
 * module to Canvas, and both sides hold content in it.
 *
 * That happens after `reset-sync-state` against a course that already holds a
 * copy, and on a first `sync` against a populated course. Every local item
 * reads as new here and every Canvas item as new there, so the honest plan is
 * to create both — which duplicates the entire course. This is the single most
 * destructive thing the old system did.
 *
 * The trigger is "no base row for this module", not "no base module row": a
 * module entry that names a Canvas module but holds no items — a run that
 * crashed between creating the module and recording what went in it — leads to
 * exactly the same duplication, and the same refusal is the right answer.
 *
 * Judged per module, never for the course: a genuinely new module on one side
 * is an ordinary thing and must not trip it.
 *
 * The refusal's own advice is to pick a direction, and a run that has picked
 * one needs no refusal: `planAdoptions` pairs the two sides by title and the
 * pinned side is written over what it claims. So a pinned run skips this
 * entirely — including the pairs adoption could not make, which fall through
 * to being created and are reported as such.
 */
function detectCollisions(ctx, contexts) {
  if (ctx.policy.adopt) return;

  const collided = [];
  for (const mc of contexts) {
    if (!mc.localModule || !mc.canvasModule) continue;
    // Rows link the two sides, except those of items moved into a folder the
    // state links to no module: they came with their own Canvas items, and say
    // nothing about what else the folder and the module hold.
    if (mc.baseRows.length > 0 && isLinked(mc.baseModule)) continue;
    const localCount = mc.localModule.items.filter(
      (item) => !ctx.baseRows.has(item.itemPath),
    ).length;
    // An item a row claims is no stranger, whichever module that row is keyed
    // under: the file moved to another folder by hand and its item not yet,
    // or the item dragged in here in Canvas. Only what no row knows can be
    // created a second time.
    const canvasCount = mc.canvasModule.items.filter(
      (item) => item.recognised && !ctx.basePathOf.has(item),
    ).length;
    if (localCount === 0 || canvasCount === 0) continue;

    mc.collided = true;
    collided.push({
      folder: mc.folder,
      canvasModuleId: mc.canvasModule.canvasModuleId,
      name: mc.canvasModule.name ?? mc.localModule.name,
      localItems: localCount,
      canvasItems: canvasCount,
    });
  }

  if (collided.length === 0) return;
  const named = collided
    .map(
      (m) =>
        `${m.folder ?? m.name} (${m.localItems} local, ${m.canvasItems} on Canvas)`,
    )
    .join(', ');
  ctx.report.collision = {
    modules: collided,
    message:
      `The sync state links nothing in ${named} to Canvas, yet both sides hold ` +
      'items. Every one of them reads as new on the side it is on, so ' +
      'reconciling would create a second copy of each and duplicate the ' +
      'module. Pick a direction instead (`npx coursewright push` pins the local ' +
      'copy as the winner and `npx coursewright pull` pins Canvas), or clear the ' +
      'side you do not want first.',
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Decide what a sync run should do.
 *
 * @param {object} input
 * @param {object} input.base - Schema-v4 sync state, as `lib/sync/state.js`
 *   produces it: the truth as of the last sync, and the only thing that can
 *   tell "changed" from "new" from "deleted".
 * @param {object} input.local - `{ modules: [{folder, name, position, items:
 *   [{itemPath, title, canvasType, indent, position, localHash, localMtimeMs,
 *   dirty}], localOnly}], skippedFolders: [{path, files: [{path, hash}]}],
 *   otherPages: [{path, shows, onSite, wraps}] }`, `skippedFolders` the folders the
 *   scanner skipped for being nested too deep, `otherPages` what the markdown
 *   files that are no item show or name in `file_ref`, and `localOnly` what a module folder holds that
 *   no sync reads. `dirty` is whether
 *   git holds uncommitted changes for that file, and it is the caller's job to
 *   answer it.
 * @param {object} input.canvas - `{ modules: [{canvasModuleId, name, position,
 *   suggestedFolder, items: [{moduleItemId, canvasType, rawType, canvasId,
 *   pageUrl, title, indent, position, canvasHash, canvasUpdatedAt,
 *   suggestedPath, recognised}]}] }`. A module may carry `unreadable` — the
 *   failure message from a `listModuleItems` that did not answer — in place of
 *   its items; the planner walls such a module off (`planModule`) rather than
 *   reading its missing items as deleted. A file item also carries
 *   `legacyCanvasHash`, its 1.5.1 fingerprint (`legacyFileFingerprint`).
 *   `outside`, by the path of a row, is what Canvas said of an object that no
 *   module holds, where a plan before this one asked for it (`outsideOf`).
 * @param {object} input.policy - `{ write: {canvas, local}, conflict, order,
 *   adopt, pruneCanvas, pruneLocal, modules, resolved }`. `push` is
 *   `write: {canvas: true, local: false}` with `conflict: 'local'` and
 *   `adopt: 'local'`, `pull` the mirror image, `status` writes to neither and
 *   adopts nothing. Only `sync` passes `order: 'ask'`, because only `sync`
 *   collects what that parks in `pending.order`.
 * @returns {object} `{ actions, conflicts, skipped, adopted, orphans,
 *   decisions, unrecognised, nothingBehind, ordering, pending, collision,
 *   withheld }`.
 */
function plan(inputs = {}) {
  const first = planWith(inputs, null);
  // A file or a subfolder that a prune was held on is planned a second time,
  // with what the first time settled: see `settleLocalDeletes`.
  return first.settled ? planWith(inputs, first.settled).report : first.report;
}

/**
 * One time through `plan`. `settled` is null the first time, and the answer of
 * `settleLocalDeletes` the second.
 *
 * @returns {{report: object, settled: Map<string, object[]>|null}}
 */
function planWith({ base, local, canvas, policy }, settled) {
  const normalisedBase = normaliseBase(base);
  const localModules = normaliseLocal(local);
  const canvasModules = normaliseCanvas(canvas);
  closePending(canvasModules, base);

  const ctx = {
    policy: normalisePolicy(policy),
    report: emptyReport(),
    pendingRenameSources: new Set(),
    pendingRenameTargets: new Set(),
    // The path an item had, by the one a rename of this run gives it.
    movedFrom: new Map(),
    // The `rekey-base` of such an item, by its new path (`noteRelinks`).
    rekeyOf: new Map(),
    adoptedLocal: new Set(),
    // The modules and the items whose create got no answer, by folder or path.
    ownCreates: new Map(
      Object.entries((base && base.unanswered_creates) || {}),
    ),
    // What Canvas has of the types that such a create was of (`lostObject`), and
    // what this plan takes of it.
    objects: (canvas && canvas.objects) || {},
    takenUp: new Set(),
    // What Canvas said of the objects no module holds (`outsideOf`).
    outside: (canvas && canvas.outside) || {},
    settled,
  };
  ctx.included = (folder) =>
    ctx.policy.modules === null || ctx.policy.modules.has(folder);

  // The two halves of "was a binary this item embeds edited in place", read
  // from the raw inputs because neither belongs to an item: `state.files` is
  // keyed by a path under `course/` and the hashes are a whole-tree answer.
  //
  // `complete` gates this as it gates the sweep, and on purpose. Nothing forces
  // it to — the question is per item, and an item the gather could read has
  // read its own references whatever went wrong elsewhere. But `complete` is
  // the one licence over this one structure (`createReferenceSet` in
  // `lib/sync/gather.js`), and a second consumer that honours half of it turns
  // a rule into a table of exceptions. It costs a course with an unreadable
  // item its image updates until that item is readable, which the gather
  // already warns about by name on every run. Only a `Map` carries hashes at
  // all: the plain `Set` this used to be, or nothing, says "cannot answer".
  const embedded = (local && local.embedded) || null;
  const refs = embedded && embedded.refs;
  ctx.embeddedHashes =
    refs instanceof Map && embedded.complete === true ? refs : null;
  // A file moved too deep is missing from `modules` and not from the course.
  ctx.skippedFolders = (local && local.skippedFolders) || [];
  // What the markdown files that are no item show.
  ctx.otherPages = (local && local.otherPages) || [];

  const localItems = localModules.flatMap((module) => module.items);
  ctx.localFolders = new Set(localModules.map((module) => module.folder));
  const canvasItems = canvasModules.flatMap((module) => module.items);

  const matched = matchBaseToCanvas(
    normalisedBase.rows,
    canvasItems,
    normalisedBase.modules,
  );
  ctx.canvasOf = matched.canvasOf;
  ctx.basePathOf = matched.basePathOf;
  ctx.claimedCanvas = matched.claimed;
  ctx.madeFor = matched.madeFor;
  ctx.leftBy = matched.leftBy;
  ctx.ambiguousRows = matched.ambiguous;
  ctx.canvasModuleNames = new Map(
    canvasModules
      .filter((module) => module.canvasModuleId != null)
      .map((module) => [String(module.canvasModuleId), module.name]),
  );
  // Every placement of every object, for `keptElsewhere`.
  ctx.placements = new Map();
  for (const item of canvasItems) {
    for (const key of canvasItemKeys(item)) {
      if (key.startsWith('item:')) continue;
      const list = ctx.placements.get(key);
      if (list) list.push(item);
      else ctx.placements.set(key, [item]);
    }
  }
  ctx.walledModules = canvasModules
    .filter((module) => module.unreadable != null)
    .map((module) => ({
      name: module.name ?? `module ${module.canvasModuleId}`,
      keys: module.walledKeys,
    }));
  ctx.unreadableModuleNames = ctx.walledModules.map(({ name }) => name);

  // The folders fenced off behind a module whose items Canvas would not list.
  // The wall itself lives in `planModule`, which reads the flag off the
  // context's own module; this set exists for the two decisions that run
  // outside any context — rename detection below, and the embedded-file sweep
  // at the end — and it can only be seeded from the state's own links,
  // because the name pairing that can also tie a folder to a Canvas module
  // has not happened yet. That is enough for renames: a folder the state does
  // not link holds no base rows, so no rename can start from it, and one
  // ending in it is caught by the wall once the row lands there.
  ctx.unreadableFolders = new Set();
  for (const module of canvasModules) {
    if (module.unreadable == null || module.canvasModuleId == null) continue;
    for (const [folder, entry] of normalisedBase.modules) {
      if (
        entry.canvasModuleId != null &&
        String(entry.canvasModuleId) === String(module.canvasModuleId)
      ) {
        ctx.unreadableFolders.add(folder);
      }
    }
  }

  applyRenames(ctx, normalisedBase, localItems, canvasItems);
  ctx.baseRows = normalisedBase.rows;
  ctx.filesBefore = (base && base.files) || {};
  base = followMovedFiles(ctx, base, local, localItems);
  ctx.baseFiles = (base && base.files) || {};
  noteRelinks(ctx, localItems);
  // The content every row was last synced with, for `belowSkippedFolder`.
  ctx.rowHashes = new Set(
    [...normalisedBase.rows.values()]
      .map(({ row }) => row && row.local_hash)
      .filter((hash) => hash != null),
  );

  const everyContext = buildModuleContexts(
    normalisedBase,
    localModules,
    canvasModules,
  );
  // The Canvas modules nothing here is linked to or paired with.
  ctx.unlinkedModules = everyContext
    .filter((mc) => mc.canvasModule && !mc.baseModule && !mc.localModule)
    .map((mc) => mc.canvasModule);
  // A Canvas module nothing links to a local folder has no folder to restrict
  // on, so `-m` excludes it rather than guessing that it was meant.
  ctx.contextOf = new Map(everyContext.map((mc) => [mc.folder, mc]));
  const contexts = everyContext.filter((mc) =>
    mc.folder === null ? ctx.policy.modules === null : ctx.included(mc.folder),
  );

  // Base rows follow their current path, not the module the state files them
  // under: a rename that crossed a module folder has already moved them.
  const byFolder = new Map(
    contexts.filter((mc) => mc.folder !== null).map((mc) => [mc.folder, mc]),
  );
  for (const entry of normalisedBase.rows.values()) {
    const mc = byFolder.get(folderOf(entry.itemPath));
    if (mc) mc.baseRows.push(entry);
  }
  for (const mc of contexts) {
    if (!mc.baseModule) continue;
    const here = new Set(mc.baseRows.map((entry) => entry.itemPath));
    mc.baseOrder = mc.baseModule.order.filter((itemPath) => here.has(itemPath));
    for (const entry of mc.baseRows) {
      if (!mc.baseOrder.includes(entry.itemPath))
        mc.baseOrder.push(entry.itemPath);
    }
  }

  // The pairing above can tie an unreadable module to a folder the state never
  // linked — by name, or by the folder its own name derives — so the fenced
  // set is completed here, once every link that will exist this run does. Only
  // the embedded-file sweep still reads it after this point.
  for (const mc of contexts) {
    if (
      mc.folder != null &&
      mc.canvasModule &&
      mc.canvasModule.unreadable != null
    ) {
      ctx.unreadableFolders.add(mc.folder);
    }
  }

  detectCollisions(ctx, contexts);
  for (const mc of contexts) planModule(ctx, mc);
  const uses = settleLocalDeletes(ctx, contexts);
  nameStayingFolders(ctx);
  ctx.closedWithAnother = new Set();
  settleSharedFiles(ctx, localItems);
  for (const mc of contexts) listUnpublished(ctx, mc);

  // After every module, and reading the raw inputs rather than the normalised
  // ones: this asks about `state.files`, which is keyed by a path under
  // `course/` and belongs to no module's item list. Last, so that its actions
  // sort behind the writes of the run they clean up after.
  //
  // Not while a file sits in a folder nobody read: what it embeds is unknown,
  // and its Canvas copy, which this run keeps, may show it.
  if (!contexts.some((mc) => mc.heldBelow.length > 0)) {
    planEmbeddedFileOrphans(ctx, base, local, localItems, canvasItems);
    planLeftFiles(ctx, { base, local, canvas }, localItems, canvasItems);
  }
  planPendingLocks(ctx, base, localItems);
  planPendingUnlocks(ctx, base, canvas?.closedFiles);
  planLeftItems(ctx);
  forgetDeadMarks(ctx, { base, canvas }, localItems, canvasItems);

  // Both lists in execution order, and `withheld` for the same reason as
  // `actions`: under `status` it *is* the action list, and a preview whose
  // order differs from the run it previews is not a preview.
  for (const list of [ctx.report.actions, ctx.report.withheld]) {
    const rank = rankIn(ctx, list);
    list.sort((a, b) => rank(a) - rank(b));
  }
  return { report: ctx.report, settled: uses };
}

module.exports = {
  ACTION_RANK,
  ACTION_SIDES,
  plan,
};
