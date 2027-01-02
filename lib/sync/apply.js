const fs = require('fs');
const os = require('os');
const path = require('path');

const { CanvasApiError, LIST_PAGE_SIZE } = require('../canvas/client');
const {
  canvasProblem,
  mayBeThere,
  shortReason,
} = require('../canvas/problems');
const { instanceOriginOf } = require('../project/sync-file');
const {
  createModule,
  createModuleItem,
  deleteModule: deleteCanvasModule,
  deleteModuleItem,
  getModuleItem,
  listModuleItems,
  updateModule,
  updateModuleItem,
} = require('../canvas/modules');
const { deletePage, getPage } = require('../canvas/pages');
const { deleteAssignment, getAssignment } = require('../canvas/assignments');
const {
  deleteDiscussion,
  getDiscussion,
  gradedDiscussionWarning,
} = require('../canvas/discussions');
const {
  createFolder,
  deleteFile,
  detectContentType,
  filePreviewPath,
  findFolder,
  downloadFile,
  getFile,
  getFolder,
  listFiles,
  lockFile,
  moveFile,
  unlockFile,
  uploadFile,
} = require('../canvas/files');
const { ensureIcons, getIconUrls } = require('../canvas/icons');
const { loadCourseConfig } = require('../config/course-config');
const { markdownToHtml } = require('../convert/markdown-to-html');
const { isWebUrl } = require('../convert/web-url');
const { canvasItemToMarkdown } = require('../convert/html-to-markdown');
const { displayTitle } = require('../convert/course-scanner');
const {
  insertFrontmatterKey,
  parseFrontmatter,
  replaceBody,
  serializeFrontmatter,
  setFrontmatterKey,
} = require('../convert/frontmatter');
const {
  CATEGORY_FILE,
  setFilePublished,
  setFolderPublished,
} = require('../project/category-file');
const { formatMarkdown, writeMarkdown } = require('../convert/format-markdown');
const { inFormOf, withoutMark } = require('../text-form');
const { buildRenameMap, relinkHref } = require('../convert/relink');
const { carryUnpublishedFiles } = require('../project/unpublished-files');
const { publishedValue } = require('../project/publish-state');
const { RefusalError } = require('../errors');
const { couldNot, uploading } = require('./failures');
const { UNPUBLISH_REFUSED } = require('./publish-refusal');
const { backslashNote, diskPathOf, pathOf } = require('../paths/address');
const {
  PICTURED,
  PLAYED,
  SENT,
  htmlAddresses,
} = require('../convert/html-addresses');
const {
  assetStatus,
  isInside,
  linkOnTheWay,
  outsideMessage,
} = require('../paths/contain');
const { openable } = require('../paths/disk-names');
const { fileRefOnDisk, fileRefUnderCourse } = require('../paths/file-ref');
const { nameIn } = require('../paths/unicode-form');
const { visible } = require('../visible-text');
const {
  buildFileMap,
  buildLinkMap,
  extractFileReferences,
  maskCodeRegions,
  resolveCanvasLink,
  resolveRelativeLink,
} = require('../convert/link-resolver');
const {
  BODY_FIELDS,
  INCOMPLETE_PREFIX,
  REFERENCE_TYPES,
  canvasFingerprint,
  canvasMarkdownFingerprint,
  canvasTimestamp,
  normaliseBoolean,
  hashItemText,
  isIncompleteHash,
  markupFingerprint,
} = require('./fingerprint');
const {
  linksIn,
  rootAddressesOf,
  schemeLinksAmong,
  siteAddressAdvice,
  siteLinksAmong,
} = require('../convert/site-links');
const {
  siteOnlyKind,
  siteOnlyMessages,
} = require('../convert/site-only-links');
const { hashAssetBlob, hashAssetFile, hashText } = require('../project/hash');
const {
  assignmentStrategy,
  buildFileResolver,
  discussionStrategy,
  pageStrategy,
  pushExternalTool,
  pushQuiz,
  refuseQuizBackedDelete,
} = require('./canvas-write');
const {
  ORDER_TEMP_PREFIX,
  fileItemHash,
  firstFileIn,
  localFileHash,
  settledBy,
  subHeaderHash,
} = require('./gather');
const {
  createBinaryClaims,
  createPullFileResolver,
  downloadReferencedFiles,
  isAnothersBinary,
  isLink,
  linkRemedy,
  placeCanvasFile,
  suffixedPath,
  wouldDestroyUnsavedWork,
  writeCategoryFile,
} = require('./local-write');
const { IGNORED_WAY_OUT } = require('./unsaved-work');
const { compareItemPaths, renumberPath, throughRemap } = require('./paths');
const { insideCourse, relinkCourse } = require('../convert/relink-files');
const {
  deleteItem,
  deleteModule: deleteModuleFromState,
  ensureModule,
  getItem,
  getModule,
  placeAfterPredecessors,
  renamePaths,
  saveState,
  setItem,
} = require('./state');
const { toPosixPath } = require('../paths/posix');
const { toFileSlug } = require('../../cli/naming');
const { SHARED_FOLDER } = require('../project/shared-folder');
const { renameWhenFree } = require('./held-rename');
const {
  filesAside,
  givenName,
  isAside,
  isCalledAs,
  rowsOn,
  setGivenName,
} = require('./moved-name');
const {
  rehearsedCanvas,
  rememberedHashes,
  rememberedReads,
} = require('./rehearsal');
const {
  addEarlierIds,
  earlierIdsOf,
  isNamed,
  setEarlierIds,
} = require('../project/earlier-ids');

/**
 * The *how* of a sync: everything `lib/sync/plan.js` decided, carried out.
 *
 * The planner is a pure function of three plain-data inputs, and it answers one
 * question — given what was true at the last sync, what is true in the working
 * tree and what is true on Canvas, what should happen? Every consequence of
 * that answer lives here: the HTTP calls, the files written, the renames, and
 * the state row recorded for each one.
 *
 * Nothing in this file re-decides what the planner decided. There is no second
 * opinion here about which side wins an item, about what a module should
 * contain, or about where in it an item sits; an action is carried out as it
 * was given, or it fails and names itself. That is what lets the two halves be
 * tested apart — the planner with no network and no disk anywhere near it, this
 * file against a mocked Canvas and a temporary course tree.
 */

// ---------------------------------------------------------------------------
// Executing a plan
// ---------------------------------------------------------------------------

/**
 * Run the action list `lib/sync/plan.js` produced, in the order it was given.
 *
 * The order is not a suggestion and this never re-sorts it: the planner's ranks
 * already encode every dependency there is — re-keys before anything names a
 * path, creates before the reorder that places them, item deletes before the
 * module delete that would 404 them, base rows dropped last. Reordering here
 * would silently undo all of that.
 *
 * **The invariant that governs the whole rework lives in this file**: after any
 * write, in either direction, the resulting fingerprint is recorded for *both*
 * sides — `canvas_hash` from the API response to the write, `local_hash` from
 * the bytes that were written, never from a re-read. Record one and not the
 * other and the two sides ping-pong forever, each reading the other's write as
 * a change it has to answer. Every write path below ends in `recordRow`, and
 * the test that matters is that a second `plan()` over the state this leaves
 * behind produces an empty action list.
 *
 * Failures are collected per action and the run carries on: one that fails
 * costs that action and nothing else. A sync that dies in the middle would
 * leave Canvas half written and the state describing neither side, so the
 * state is saved after every applied action and after every failure, as well
 * as at the end: however a run stops, an error or an outright kill alike, the
 * state on disk describes everything that landed except at most the action in
 * flight.
 */

/** Canvas's own name for each of this project's types. */
const CANVAS_ITEM_TYPES = {
  page: 'Page',
  assignment: 'Assignment',
  discussion: 'Discussion',
  quiz: 'Quiz',
  sub_header: 'SubHeader',
  external_url: 'ExternalUrl',
  external_tool: 'ExternalTool',
  file: 'File',
};

/** The three types whose body is authored markdown, and so can hold a callout. */
const CONTENT_TYPES = new Set(['page', 'assignment', 'discussion']);

/**
 * Whether this run will render markdown into Canvas HTML, which is the only
 * thing the alert icons are for.
 *
 * A pull-only or local-only run must issue no upload at all: the icons are
 * files in the Canvas course, and a run that writes nothing there has no
 * business putting anything in it. Only the three authored types go through
 * `markdownToHtml` — a link, a quiz, a text header and a file never do.
 */
function needsAlertIcons(plan) {
  return (plan.actions || []).some(
    (action) =>
      (action.type === 'create-canvas-item' ||
        action.type === 'update-canvas-item') &&
      CONTENT_TYPES.has(action.canvasType),
  );
}

/** What this tool sends Canvas for each of the three authored types. */
const CONTENT_STRATEGIES = {
  page: pageStrategy,
  assignment: assignmentStrategy,
  discussion: discussionStrategy,
};

/**
 * Whether Canvas answered 404: the object an id names is not there, so the
 * caller may take its already-gone or recreate path. Read off the typed error
 * rather than the message, because a message can contain "404" for any number
 * of reasons — a port in a network error, an id, a body fragment — and none of
 * those is Canvas saying the object is absent.
 */
function isNotFound(err) {
  return err instanceof CanvasApiError && err.status === 404;
}

/**
 * Whether Canvas refused to unpublish something, as it does once there are
 * submissions. Which of these it answers with was not measured; none of them is
 * a request worth sending again. A rate limit is not among them: the client
 * retries that 403 itself and reports it as what it is.
 */
function isRefusal(err) {
  return (
    err instanceof CanvasApiError && [400, 403, 409, 422].includes(err.status)
  );
}

/**
 * The files an unpublished file item has closed, by id, each with the module
 * items that did: by the row of the item and by what Canvas lists for it.
 */
function closersOf({ state, canvasContent }) {
  const closers = new Map();
  for (const [, row] of fileItemRows(state)) {
    if (!closedItsFile(row) || row.module_item_id == null) continue;
    const id = String(row.module_item_id);
    const listed = canvasContent?.get(id)?.item?.content_id;
    for (const file of new Set([row.canvas_id, listed].map(String))) {
      closers.set(file, [...(closers.get(file) ?? []), id]);
    }
  }
  return closers;
}

/**
 * The requests of a run about files and the module items on them. A preview has
 * others under the same names, which keep to themselves what they are to write
 * (`rehearsedCanvas`), so every function that a preview goes through as well
 * makes these by `ctx.canvas`.
 */
const CANVAS = {
  createFolder,
  createModuleItem,
  deleteFile,
  deleteModuleItem,
  findFolder,
  getFile,
  getFolder,
  getModuleItem,
  listFiles,
  lockFile,
  moveFile,
  unlockFile,
  updateModuleItem,
  uploadFile,
};

/** Everything one run of `applyPlan` carries around, assembled once. */
function createContext(plan, options) {
  const ctx = {
    plan,
    canvas: CANVAS,
    // The hash of a binary here. A run makes it anew from the bytes it sends or
    // is about to, since a file can change after the gather. A preview sends
    // none and has those of the gather (`rememberedHashes`).
    hashFile: hashAssetFile,
    // Set while the plan is only looked ahead at (`foreseeLocks`): nothing is
    // written here either then.
    rehearses: null,
    // What the file items say here once a preview would have written it, by path
    // (`publishLocalItem`).
    toSay: new Map(),
    courseId: options.courseId,
    courseDir: options.courseDir,
    // Where `exports/` and `sources/` live, for the TOC files the relinker
    // keeps in step with a renumber. Resolved when it is needed, since a run
    // that renames nothing has no use for it and some tests pass no course.
    repoDir: options.repoDir || null,
    state: options.state,
    // The run's one `git status`, for the writes the planner could not guard
    // because it does not know their destinations. Absent means "I cannot
    // tell", which protects every file already on disk — the same default
    // `gatherLocal` takes.
    gitDirty: options.gitDirty || null,
    canvasContent: options.canvasContent || new Map(),
    // What the course has of a type, as the gather lists it (`markCreate`).
    listObjects: options.listObjects || null,
    // The Canvas files a page here names by their address (`gatherLocal`),
    // which no row can say.
    namedFiles: options.namedFiles || new Set(),
    // The binaries a page that students can see links to or shows, by path,
    // each with those pages (`shownToStudents`). A row under `files` outlives
    // the last link to its file, so it does not say this.
    shownBy: options.shownBy || new Map(),
    // And the binaries that only pages they cannot see show (`shownHidden`).
    hiddenBy: options.hiddenBy || new Map(),
    // The binaries that any page links to or shows, published or not, and
    // whether every page could be read to say so (`gatherLocal`).
    linked: options.linked || new Map(),
    allPagesRead: options.allPagesRead !== false,
    // Whether the gather listed the items of every module on Canvas.
    allItemsListed: options.allItemsListed !== false,
    // False for a pull, which never changes the lock of a file.
    // The command that runs, which a line of this run starts with.
    tag: options.tag ?? 'sync',
    writesCanvas: options.writesCanvas !== false,
    // Whether the run writes files here, which only a `sync` does beside Canvas
    // (`settleFoundLocks`).
    writesLocal: options.writesLocal === true,
    // Who wins where both sides changed, for the one conflict the plan cannot
    // see: a binary that is here already under a file item new from Canvas
    // (`settledBinary`).
    conflict: options.conflict || 'newest',
    // Folders of the Files area by path, as far as this run asked for one
    // (`folderIdFor`).
    canvasFolders: new Map(),
    // How many files a folder had when the run asked for it, by its id
    // (`listRequests`).
    folderSizes: new Map(),
    // The folder Canvas gave a file in, by the id of the file, as far as this
    // run asked for one or moved one (`rivalsIn`).
    filePlaces: new Map(),
    // What Canvas answered to the last move of a file, by id (`asItIsNow`).
    movedFiles: new Map(),
    // The files of the course, once this run asked for them, or why Canvas
    // would not give them, or that there are too many to read (`filesInPlace`).
    courseFiles: null,
    // The files of a folder by its id, or why Canvas would not give them, and
    // the paths at which there was no folder, as far as this run asked what is
    // in the place an upload goes to (`filesInPlace`).
    folderFiles: new Map(),
    absentFolders: new Set(),
    save: ((save) => (state) => {
      forgetAnsweredCreates(state);
      return save(state);
    })(options.save || ((state) => saveState(state))),
    now: options.now || (() => new Date().toISOString()),
    log: options.log || {
      info: () => {},
      warn: () => {},
      verbose: () => {},
      error: () => {},
    },
    applied: [],
    errors: [],
    // Writes this run declined to make, in the shape `report.skipped` holds.
    // The planner owns every refusal it can reach; these are the ones only the
    // executor can see, and the commands merge them into the same section.
    skipped: [],
    // Canvas files a prune was to delete and left, with what kept each one
    // (`deleteCanvasFile`). None of them is a failure, so they are not in
    // `skipped`.
    kept: [],
    // Canvas files that may be locked with no file item left to say so, each
    // with `own` when this run took the file item from it, then the ones the
    // run unlocked, by path, and the ones it found locked and left
    // (`unlockEmbeddedFiles`).
    perhapsLocked: [],
    // The module items of the file items that were unpublished at the last sync
    // and had closed their file themselves, as the state says it before this run
    // changes a row (`lockWasOf`).
    closedAtStart: new Set(
      fileItemRows(options.state)
        .filter(([, row]) => closedItsFile(row) && row.module_item_id != null)
        .map(([, row]) => String(row.module_item_id)),
    ),
    // The files, by id, that the run was to open and could not (`settleUnlocks`).
    stillToUnlock: new Set(),
    unlocked: [],
    leftLocked: [],
    // The uploads whose file was open and stayed so under a file item here that
    // says `published: false` (`nameClosedUploads`).
    leftOpen: [],
    // The files file items went away from that somebody renamed in Canvas.
    leftRenamed: [],
    // What became of the file on Canvas that a file item went away from.
    oldFiles: [],
    // The files of file items that stayed in the folder they were in, where the
    // binary here is in another module (`nameOtherFolders`).
    otherFolder: [],
    // The files that made place for one of their name (`moveToOwnPlace`).
    madePlace: [],
    // The files that got their own name back (`nameBack`).
    namedBack: [],
    // The files from Canvas that came down beside another file of their name.
    keptBeside: [],
    // The files of file items here that the one on Canvas was written over.
    writtenOver: [],
    // The files Canvas would not return, by id, as against one that is gone.
    unreadFiles: new Set(),
    // The files this run deleted on Canvas, by id (`stillThere`).
    deletedFiles: new Set(),
    // The files a page sent that went up beside the one it showed, which
    // somebody renamed and locked in Canvas (`noteBesideRenamed`).
    besideRenamed: [],
    // The file items that say `published: true` here, or that somebody opened in
    // Canvas, and that came to a file that is locked, each with whether the
    // item brought the lock along (`carriesLock`) or found it there
    // (`takesLock`, `heedsLock`), with the publish of it that was therefore not
    // made (`publish`). And those whose new bytes went over the locked file
    // they are on (`stayed`).
    closedByMove: [],
    // The files that an unpublished file item had closed when the run began, by
    // its row or by the item Canvas lists: by id, with those module items
    // (`closersGone`).
    closedByItems: closersOf(options),
    // The same by the id of what went over such a file in this run.
    closersBefore: new Map(),
    // The path of each file item when the run began, by its module item, and by
    // the path of a binary the items that had closed its file and are off it
    // now (`nameClosers`): the report names them.
    pathsAtStart: new Map(
      fileItemRows(options.state).map(([itemPath, row]) => [
        String(row.module_item_id),
        itemPath,
      ]),
    ),
    hadLocked: new Map(),
    // The files that were locked and that this run opened by publishing a file
    // item on them (`noteOpened`).
    opened: [],
    // Every item the run unlinked, with its file where that was locked, for the
    // line that says where its object is by the end of the run (`sayUnlinked`).
    unlinked: [],
    // The locked files, by id, that no row named and that this run found in the
    // list of the course's files in the place of a binary, with the id each has
    // once the binary went over it (`newItemLeavesLock`).
    foundLocked: new Set(),
    // The places, by the path of a binary, that a file went out of in this run
    // which somebody had locked in Canvas, each with that file (`lockOfPlace`),
    // and the files, by id, that the run locked in such a place
    // (`lockForPlace`).
    lockedPlaces: new Map(),
    lockedForPlace: new Set(),
    // The file in the place of a binary that no row names, locked or open, as it
    // was before the upload, by the path of the binary (`lockedInPlace`), and
    // what became of each (`noteNamesake`).
    inTheWay: new Map(),
    namesakes: new Map(),
    // The files, by id, that the sync state named when the run began: a row moves
    // on to another file in the run, and the one it was on is no stranger.
    knownAtStart: knownFiles(options.state),
    // The ones that no line about a lock names (`nameNamesakes`).
    wentOver: [],
    // The files, by id, that this run locked for an unpublished file item
    // (`noteFoundLock`).
    lockedForItems: new Set(),
    // The module items this run deleted, which `canvasContent` still has.
    goneItems: new Set(),
    // The module items the state names and Canvas no longer has. None when it
    // would not list them all.
    missingItems: new Set(
      options.allItemsListed === false
        ? []
        : Object.values(options.state?.modules ?? {})
            .flatMap(({ items }) => Object.values(items ?? {}))
            .filter(({ module_item_id: id }) => id != null)
            .map(({ module_item_id: id }) => String(id))
            .filter((id) => !options.canvasContent?.has(id)),
    ),
    // The files an upload for a page made beside the one the page was on, by the
    // path of the binary (`uploadEmbeddedFiles`).
    copies: new Map(),
    // The unpublished file items whose file was locked once it was uploaded
    // (`lockUnpublished`), by path.
    lockedItems: new Set(),
    // The ids of the files an upload of this run replaced, and those it found
    // replaced before (`repointReplacedFile`).
    replacedFiles: new Set(),
    // Items whose markdown referenced a page that did not exist yet when they
    // were written; revisited once the run has created everything.
    unresolved: new Map(),
    // What was said about a link a page keeps as written, so the second
    // rendering of a page with an unresolved link does not say it again.
    linkWarnings: new Set(),
    // Binaries a pull downloaded whose URL named another course: preview-URL
    // pattern to local path. These get no `state.files` row on purpose — a row
    // would vouch for a file id this course does not own — so the rebuilt link
    // maps cannot know them, and this is where they live for the run instead
    // (`downloadReferencedFiles` in `lib/sync/local-write.js`).
    foreignEmbeds: new Map(),
    // The hash of the bytes Canvas has for the binary of a file item that this
    // run wrote here without them, by the path of the item (`settledBinary`).
    keptBinaries: new Map(),
    // Which Canvas file owns each binary path this run writes or the state
    // already names, so two files whose names slug alike never land on one
    // path (`createBinaryClaims` in `lib/sync/local-write.js`).
    binaryClaims: createBinaryClaims(options.state, options.courseDir),
    // The markdown items this run wrote into the working tree from Canvas, by
    // the path each has now: a renumber later in the run carries them along.
    // A relink of one of these is the only rewrite whose row may take the new
    // hash, because the file holds nothing the author wrote since the last
    // sync (`relinkAfterReorder`).
    localWrites: new Set(),
    // The items whose contents this run sent, by the same paths.
    sentItems: new Set(),
    // The items that link to one that got its address on Canvas in this run,
    // by the same paths (`markLinkers`).
    linkedLate: new Set(),
    // Live module-item positions, by module id and then module item id, for
    // the creates and moves that place an item after its neighbour
    // (`canvasSlotAfter`). Read once per module on first use, kept in step
    // with this run's own creates, and dropped for a module whenever any other
    // write may have moved its items.
    modulePositions: new Map(),
    // Where the reorders of this run have put each path of the plan
    // (`whereItIsNow`).
    renamed: (itemPath) => itemPath,
    // The batches of renames behind it, which the report reads.
    renames: [],
    // The module items this run made again, by the id each one had.
    replacedItems: new Map(),
    // The module items a push adopts, by path. Their rows are written after the
    // creates, which take their slot by these too (`canvasSlotAfter`).
    adoptedItems: new Map(
      (plan.actions || [])
        .filter((action) => action.adopted)
        .map(({ itemPath, moduleItemId }) => [itemPath, moduleItemId]),
    ),
    // What this run uploaded for a binary, by its path: the hash of the bytes
    // and the file as Canvas last gave it (`sentAlready`, `noteLock`), or the
    // file a page took over with the bytes already in it (`heldByAnItem`).
    uploads: new Map(),
    // The unpublished file items, by path, whose rows say published from an
    // upload until the lock of the file is back (`keepLocked`,
    // `keepUnpublished`).
    halfway: new Set(),
    // The locked files, by id, that an upload is under way over, until Canvas
    // answers it (`keepLocked`).
    uploading: new Set(),
    // The file items that say `published: false` here and were open on Canvas,
    // whose bytes went to another file, which this run closed (`lockUnpublished`).
    closedAnother: new Set(),
    // The files, by id, that this run opened by publishing a file item on them
    // (`publishCanvasItem`), as long as it did not lock them again.
    published: new Set(),
    // The files this run locked for an earlier one (`lockAgain`), by id, and the
    // ids of the ones it unlocked for a page (`takenOffAgain`).
    lockedAgain: new Map(),
    // The file items, by path, whose own file is among those: an earlier run sent
    // it while they were unpublished.
    ownLate: new Set(),
    // The files an earlier run sent and got no answer about, by the path the
    // binary has now, each with the hash of its bytes (`keepUnanswered`).
    earlierUploads: new Map(),
    unlockedFiles: new Set(),
    maps: null,
    // The files each item here names, by its path (`markUnshown`).
    named: null,
  };

  // The link map is derived from the state, and the state changes under every
  // create, so it is rebuilt on demand rather than held. Cheap: it walks rows
  // already in memory.
  ctx.invalidate = () => {
    ctx.maps = null;
  };
  ctx.linkMaps = () => {
    if (!ctx.maps) {
      ctx.maps = {
        ...buildLinkMap(ctx.state),
        ...buildFileMap(ctx.state),
      };
      // Re-overlay the foreign embeds: they have no row for the rebuild to
      // find, and without them a second page embedding the same foreign file
      // would download it again and keep the cross-course URL. A row, should
      // one ever appear for the same pattern, wins — a row means the file is
      // genuinely this course's.
      for (const [canvasUrl, localPath] of ctx.foreignEmbeds) {
        if (!ctx.maps.canvasToLocal.has(canvasUrl)) {
          ctx.maps.canvasToLocal.set(canvasUrl, localPath);
        }
      }
    }
    return ctx.maps;
  };
  // The Canvas instance this run talks to, so a pulled link on another host
  // is left as it is rather than resolved by its path alone. Null when no
  // address is configured, which leaves every link judged by its path, as
  // before.
  ctx.instanceOrigin = instanceOriginOf(
    process.env.CANVAS_API_URL || (ctx.state && ctx.state.canvas_base_url),
  );
  ctx.iconUrls = getIconUrls(ctx.state);
  ctx.labels = loadCourseConfig().labels;
  // A course that reads `.md` as MDX (`markdown.mdx: true`) needs the braces
  // in pulled text escaped, or a `{...}` someone typed on Canvas runs during
  // the build. Read from the project around `course/`; a run with no course
  // (some tests) writes nothing it could matter for.
  ctx.escapeBraces =
    options.escapeBraces !== undefined
      ? options.escapeBraces
      : Boolean(
          options.courseDir &&
          loadCourseConfig(path.dirname(options.courseDir)).markdown.mdx,
        );
  return ctx;
}

/** The absolute path of an item path, which is stored relative to `course/`. */
function absolutePath(ctx, itemPath) {
  return path.join(ctx.courseDir, itemPath);
}

/**
 * The Canvas module id an action should be issued against.
 *
 * The planner fills in what it knew when it planned, which for a module created
 * in this same run is nothing — the id did not exist yet. The state is what
 * learned it, a few actions ago, so it answers whatever the plan could not.
 */
function moduleIdFor(ctx, action) {
  if (action.canvasModuleId != null) return action.canvasModuleId;
  const entry = getModule(ctx.state, action.folder);
  return entry && entry.canvas_module_id != null
    ? entry.canvas_module_id
    : null;
}

/**
 * The module item an action is about: the one the plan names, or the one this
 * run made in its place (`updateCanvasItem`). For an action planned before the
 * item existed, the one recorded for its path.
 *
 * The recorded one never goes first. A row can name an item somebody deleted
 * and made again in Canvas, and the plan has the id of the new one.
 */
function moduleItemIdFor(ctx, action) {
  if (action.moduleItemId != null) {
    return (
      ctx.replacedItems.get(String(action.moduleItemId)) ?? action.moduleItemId
    );
  }
  const found = getItem(ctx.state, action.itemPath);
  return found && found.entry.module_item_id != null
    ? found.entry.module_item_id
    : null;
}

/**
 * The module a module item is in on Canvas at this moment: the one the gather
 * found it in, or `fallback` for an item it did not list.
 *
 * Not the module of the action. A file that moved to another folder here is
 * updated before its item is moved (`ACTION_RANK`), so its item is still in the
 * module it came from, and asked for under the other one Canvas answers 404,
 * which reads as an item that is gone.
 */
function homeModuleOf(ctx, moduleItemId, fallback) {
  const cached =
    moduleItemId == null ? null : ctx.canvasContent.get(String(moduleItemId));
  return cached?.item?.module_id ?? fallback;
}

/**
 * The live positions of one module's items, read once and then kept.
 *
 * @returns {Promise<Map<string, number>>} Position by module item id.
 */
async function liveModulePositions(ctx, moduleId) {
  const key = String(moduleId);
  if (ctx.modulePositions.has(key)) return ctx.modulePositions.get(key);
  const positions = new Map();
  for (const item of (await listModuleItems(ctx.courseId, moduleId)) || []) {
    if (item && item.id != null && Number.isFinite(Number(item.position))) {
      positions.set(String(item.id), Number(item.position));
    }
  }
  ctx.modulePositions.set(key, positions);
  return positions;
}

/**
 * The position to send for an item that belongs right after `predecessors`.
 *
 * Canvas never closes the gap a deleted module item leaves: items at 1, 2, 3
 * read 1, 3 once the second is gone, and a create at position `p` goes in at
 * `p`, moving what holds `p` and everything after it up one, or nothing when
 * `p` is a gap. An item sent to its local index therefore landed one slot
 * early for every gap above it. So the slot is
 * read off the live module instead: one past the nearest predecessor whose row
 * names a module item Canvas holds in this module, or whose item this run
 * adopts or finds under another id, and 1 when none does. A predecessor whose
 * create failed earlier in the run has no module item, and one that sits in
 * another module has no position here, so both are passed over for the one
 * before them.
 *
 * @param {object} ctx
 * @param {string|number} moduleId
 * @param {string[]} predecessors - Item paths in module order, nearest last
 *   (`predecessorsIn` in `lib/sync/plan.js`).
 * @param {object} [foundAs] - The module item of a predecessor whose row does
 *   not name it yet, by path (`itemsFoundAnew` in `lib/sync/plan.js`).
 * @returns {Promise<number>}
 */
async function canvasSlotAfter(ctx, moduleId, predecessors, foundAs = {}) {
  const positions = await liveModulePositions(ctx, moduleId);
  for (let index = predecessors.length - 1; index >= 0; index -= 1) {
    const itemPath = predecessors[index];
    const found = getItem(ctx.state, itemPath);
    const position =
      positions.get(
        String(found?.entry.module_item_id ?? ctx.adoptedItems.get(itemPath)),
      ) ?? positions.get(String(foundAs[itemPath]));
    if (position != null) return position + 1;
  }
  return 1;
}

/**
 * The predecessors a Canvas create or move takes its slot in `item_order` by.
 *
 * The same as the ones its Canvas slot is read off, unless the plan names
 * `basePredecessors`: in a module whose Canvas order wins, Canvas is told the
 * sequence the module ends in while the files keep theirs until the run's
 * renumber lands, and the base has to describe the files (`planNewItems` in
 * `lib/sync/plan.js`).
 */
function baseSlotOf(action) {
  return action.basePredecessors ?? action.predecessors;
}

/**
 * Where to send a create or a move: after its neighbour when the plan names
 * one, at the planned position otherwise.
 *
 * The planned position is also what a module that cannot be listed falls back
 * to. That is the old placement, which is right in a module without gaps, and
 * a list that failed is not a reason to fail a create that would otherwise
 * land.
 */
async function placementFor(ctx, moduleId, action) {
  const planned = action.position ?? undefined;
  if (ctx.rehearses || !Array.isArray(action.predecessors)) return planned;
  try {
    return await canvasSlotAfter(
      ctx,
      moduleId,
      action.predecessors,
      action.foundAs,
    );
  } catch (err) {
    forgetModulePositions(ctx, moduleId);
    ctx.log.warn(
      `  [${ctx.tag}] Could not list the items of Canvas module ${moduleId} ` +
        `(${err.message}), so ${visible(action.itemPath)} goes to position ` +
        `${planned ?? 'last'} as planned. A gap in the module's positions ` +
        'can put it a slot early; the next status shows it.',
    );
    return planned;
  }
}

/**
 * Do to the cached positions what Canvas did on a create. When an item held the
 * new item's position, it and everything after it moved up one; when the
 * position was a gap, nothing moved (probed on a live Canvas, 2026-12-09).
 */
function noteCreatedModuleItem(ctx, moduleId, item, sent) {
  const key = String(moduleId);
  const positions = ctx.modulePositions.get(key);
  if (!positions) return;
  const at = Number.isFinite(Number(item && item.position))
    ? Number(item.position)
    : sent;
  if (!item || item.id == null || !Number.isFinite(at)) {
    ctx.modulePositions.delete(key);
    return;
  }
  if ([...positions.values()].includes(at)) {
    for (const [id, position] of positions) {
      if (position >= at) positions.set(id, position + 1);
    }
  }
  positions.set(String(item.id), at);
}

/** Any write but this run's own creates: the next create reads the module again. */
function forgetModulePositions(ctx, moduleId) {
  if (moduleId != null) ctx.modulePositions.delete(String(moduleId));
}

/**
 * Write one item's row, stamping both fingerprints and the moment.
 *
 * Every write in this file ends here. Fields the caller did not resolve keep
 * whatever the previous sync recorded — blanking a hash this run never computed
 * would make the next one call the item changed. `placement` says where a path
 * new to the module's `item_order` goes (`setItem` in `lib/sync/state.js`).
 */
function recordRow(ctx, folder, itemPath, fields, placement) {
  ensureModule(ctx.state, folder, {});
  const previous = getItem(ctx.state, itemPath);
  const entry = previous ? { ...previous.entry } : {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) entry[key] = value;
  }
  // On another file, which had ids of its own or none.
  if (
    entry.canvas_type === 'file' &&
    String(previous?.entry.canvas_id) !== String(entry.canvas_id)
  ) {
    setEarlierIds(entry, earlierIdsOf(ctx.state, entry.canvas_id));
    setGivenName([entry], givenName(ctx.state, entry.canvas_id), {
      aside: isAside(ctx.state, entry.canvas_id),
    });
  }
  entry.synced_at = ctx.now();
  const stored = setItem(ctx.state, folder, itemPath, entry, placement);
  ctx.invalidate();
  return stored;
}

/** The local file's fingerprint, chosen by extension the way `gather` chooses it. */
function localHashOf(ctx, itemPath) {
  try {
    return localFileHash(absolutePath(ctx, itemPath), itemPath, ctx.hashFile);
  } catch {
    return undefined;
  }
}

/**
 * The `local_hash` of the bytes a push sent, rather than of the file as it is
 * once the push is done.
 *
 * Re-reading the file to fingerprint it, after the upload and the module item
 * writes, recorded an edit saved during that window as already pushed: the row
 * described bytes Canvas never received, the next run saw nothing changed
 * locally, and the edit never went up. So the hash is built from the text the
 * write read and sent, and from the binary bytes it uploaded, and the one
 * change this run made to the file afterwards, the `title:` line
 * `writeTitleIfAbsent` may add, is applied to that same text rather than read
 * back. When the file did not move in between, this equals what the next
 * `gatherLocal` computes; when it did, the two differ and the next run pushes
 * the edit.
 *
 * Returns undefined when it has nothing to go on (a bare binary that was not
 * uploaded this run), and `recordCanvasWrite` falls back to reading the file.
 *
 * @param {object} ctx
 * @param {string} itemPath
 * @param {object} sent
 * @param {string|null} [sent.text]       - The markdown the write read.
 * @param {string} [sent.binaryHash]      - The hash of the bytes uploaded.
 * @param {boolean} [sent.titleWritten]   - Whether a `title:` was added since.
 * @param {string} [sent.title]           - The title that was added.
 * @returns {string|undefined}
 */
function sentHashOf(ctx, itemPath, { text, binaryHash, titleWritten, title }) {
  if (!itemPath.endsWith('.md')) return binaryHash;
  if (text == null) return undefined;
  let sent = text;
  if (titleWritten) {
    const withTitle = insertFrontmatterKey(text, 'title', title);
    if (withTitle !== null && frontmatterOfText(text).title == null) {
      sent = withTitle;
    }
  }
  try {
    return fileItemHash(sent, absolutePath(ctx, itemPath), { binaryHash });
  } catch {
    return undefined;
  }
}

/** A markdown item's text, or null when it is not markdown or cannot be read. */
function readItemText(ctx, itemPath) {
  if (!itemPath.endsWith('.md')) return null;
  return textOf(ctx, itemPath);
}

/** The frontmatter of markdown text already in hand, or an empty object. */
function frontmatterOfText(text) {
  if (text == null) return {};
  try {
    return parseFrontmatter(text).data || {};
  } catch {
    return {};
  }
}

/**
 * The text of a local markdown item, or null when there is none. In a preview
 * also of one that the run would write (`rehearseFromCanvas`).
 */
function textOf(ctx, itemPath) {
  const written = ctx.rehearses?.written.get(itemPath);
  if (written !== undefined) return written;
  try {
    return fs.readFileSync(absolutePath(ctx, itemPath), 'utf8');
  } catch {
    return null;
  }
}

/** The frontmatter of a local markdown item, or an empty object. */
function frontmatterOf(ctx, itemPath) {
  return frontmatterOfText(textOf(ctx, itemPath));
}

/**
 * Write `title:` into a markdown item's frontmatter when it has none.
 *
 * This is what makes "the filename is the address, `title:` is the display
 * name" true rather than aspirational. Without it the scanner falls back to the
 * de-prefixed filename, so renaming a file silently renames the Canvas item it
 * created — and `renumber` renames files by the dozen. Writing the title once,
 * at the moment sync creates or adopts the Canvas object, breaks that coupling
 * for good.
 *
 * A file that already declares one is left exactly as it is: the author's title
 * is the author's, and rewriting it would be sync deciding what their item is
 * called.
 *
 * It runs *after* the content write and before the row is recorded, so the
 * `local_hash` on that row describes the file including the line this just
 * added. The other order would leave every created item reading as changed
 * locally on the very next run. It is safe to run after the push because
 * `markdownToHtml` strips frontmatter, so the byte this adds never reaches the
 * HTML Canvas was handed.
 *
 * **The line is spliced in as text, and that is the whole of the write.** It
 * used to go through `serializeFrontmatter`, which re-serialises the parsed
 * object: a YAML comment in the author's block was deleted, odd spacing was
 * normalised and an inline list was rewritten as a block one, all silently, on
 * a file the run had otherwise only read. `insertFrontmatterKey` in
 * `lib/convert/frontmatter.js` adds the line and touches nothing else, so this
 * is additive in fact and not only in the sentence above.
 *
 * **Nothing is formatted here either, and that follows from the same rule.**
 * `f3d46b1` routes everything the engine *writes* through `writeMarkdown` so
 * that a pulled page matches what `npm run format` would leave — but the two
 * callers below run over a file the author wrote and this run has not touched,
 * and reformatting that is the same unasked edit as dropping their comment. It
 * costs nothing against `prettier --check`: `.prettierrc.json` sets
 * `embeddedLanguageFormatting: "off"`, so Prettier does not format frontmatter
 * at all, and a file that was clean before this is still clean after it.
 *
 * That leaves nothing asynchronous in here. It stays `async`, and both callers
 * keep their `await`, because the ordering the paragraph above depends on is
 * worth keeping visible at the call site.
 *
 * @returns {Promise<boolean>} Whether a title was written.
 */
async function writeTitleIfAbsent(ctx, itemPath, title) {
  if (ctx.rehearses) return false;
  if (!itemPath.endsWith('.md') || title == null) return false;
  const absolute = absolutePath(ctx, itemPath);
  try {
    const raw = fs.readFileSync(absolute, 'utf8');
    const { data } = parseFrontmatter(raw);
    if (data && data.title != null) return false;
    const updated = insertFrontmatterKey(raw, 'title', title);
    if (updated === null) {
      // An opening `---` with no closing one, or a `---js` block. Both are
      // files this cannot add a line to without rewriting what is already
      // there, which is the thing it exists not to do.
      ctx.log.warn(
        `  [${ctx.tag}] Left the frontmatter of ${visible(itemPath)} alone: its opening ` +
          '"---" has no closing fence this could read, so there is nowhere ' +
          'to add a title. Add one by hand, or the Canvas item keeps taking ' +
          'its name from the filename.',
      );
      return false;
    }
    fs.writeFileSync(absolute, updated, 'utf8');
    ctx.log.verbose(`Wrote title "${visible(title)}" to ${visible(itemPath)}`);
    return true;
  } catch (err) {
    ctx.log.warn(
      `  [${ctx.tag}] Could not write the title into ${visible(itemPath)}: ${visible(err.message)}`,
    );
    return false;
  }
}

/**
 * The same write, on the one update that is allowed to make it.
 *
 * `update-canvas-item` reaches the executor from two planners.
 * `planCanvasUpdate` sends an item the author edited, and writing a `title:`
 * into that file would be sync editing the author's tree unprompted — on every
 * ordinary push, for every item that never asked for one. `adoptPair` sends an
 * item this tool has just claimed an existing Canvas object for, and that is
 * the same moment as a create: from here on the object's name is this file's to
 * decide, and leaving it derived from the filename means `renumber` renames it
 * on Canvas the next time it renumbers the module. Only the second carries
 * `adopted`.
 *
 * Ordering is the caller's to get right, and it is the same constraint the
 * create handler documents: after the content write, and **before the row is
 * recorded**, so that the `local_hash` on that row describes the file including
 * the line this just added. Every caller below therefore sits immediately above
 * a `recordCanvasWrite`, and hands it `sentHashOf` over the text it sent with
 * this return value saying whether the line went in, so the added line lands
 * in that hash too, exactly as the next `gatherLocal` will compute it from an
 * unchanged file. For a `file` wrapper the binary's half is the hash of the
 * bytes uploaded (`fileItemHash` in `lib/sync/gather.js`). Get the order wrong
 * and every adopted item reads as changed locally on the very next run.
 *
 * @returns {Promise<boolean>} Whether a title was written.
 */
async function writeAdoptedTitle(ctx, action) {
  if (!action.adopted) return false;
  return writeTitleIfAbsent(ctx, action.itemPath, action.title);
}

// ---------------------------------------------------------------------------
// Canvas-side writes
// ---------------------------------------------------------------------------

/**
 * The Canvas folder a file goes up into the first time: the folder it is in
 * under `course/`.
 *
 * Canvas keeps one file per folder and name, and a second upload under a name
 * replaces the first and takes over its id. With the file's own path as its
 * Canvas path no two files of a course can meet there. Up to 2.0.0-beta.1 the
 * folder was the module's, whatever subfolder the file was in, and two
 * `_files/diagram.png` in one module became one.
 *
 * A shared file, in the root `course/_files/`, has no module folder to be in.
 * It goes under `shared/`, with the tree below `course/_files/` mirrored, and no
 * module folder can have that name (`meetsOwnFolder`).
 */
function canvasFolderFor(ref) {
  const dir = path.posix.dirname(ref);
  if (dir !== '_files' && !dir.startsWith('_files/')) return dir;
  return path.posix.join(
    `/${SHARED_FOLDER}`,
    dir.slice('_files'.length + 1) || '',
  );
}

/**
 * The file under `course/` an item of type `file` puts on Canvas, by its path
 * there: what a wrapper's `file_ref` names, or the item itself when it is bare.
 * Null for a wrapper that cannot be read or names nothing.
 */
function binaryRefOf(ctx, itemPath) {
  if (!itemPath.endsWith('.md')) return itemPath;
  const { file_ref: fileRef } = frontmatterOf(ctx, itemPath);
  if (!fileRef) return null;
  return fileRefUnderCourse(itemPath, fileRef);
}

/**
 * Whether the lock on the file of a file item is the item's own, by its row:
 * unpublished at the last sync, and not on a file that was locked before the
 * item took that state (`noteFoundLock`).
 */
function closedItsFile(row) {
  return row.published === false && row.lock_found !== true;
}

/** The ids of the files on Canvas that a sync state names, now or before. */
function knownFiles(state) {
  const known = [
    ...Object.values(state?.files ?? {}).map((row) => [
      row?.canvas_file_id,
      row,
    ]),
    ...fileItemRows(state ?? {}).map(([, row]) => [row.canvas_id, row]),
    ...Object.entries(state?.left_files ?? {}),
  ].flatMap(([id, row]) => [id, row?.next_file, ...(row?.earlier_ids ?? [])]);
  return new Set(known.filter((id) => id != null).map(String));
}

/** Every row of a file item, with its path. */
function fileItemRows(state) {
  return Object.values(state.modules || {}).flatMap((module) =>
    Object.entries((module && module.items) || {}).filter(
      ([, row]) => row && row.canvas_type === 'file',
    ),
  );
}

/**
 * The id of the Canvas folder at a path, or null when there is none. Asked once
 * a run; an absent folder is asked for again, since an upload may have made it.
 */
async function folderIdFor(ctx, folderPath) {
  const known = ctx.canvasFolders.get(folderPath);
  if (known != null) return known;
  const folder = await ctx.canvas.findFolder(ctx.courseId, folderPath);
  if (folder == null) return null;
  ctx.canvasFolders.set(folderPath, folder.id);
  ctx.folderSizes.set(String(folder.id), folder.files_count);
  return folder.id;
}

/**
 * How many requests the list of a folder takes, one for every page. A folder
 * that was found by its path said how many files it has; one that a file is in
 * is asked for by its id. Infinity when Canvas will not say.
 */
async function listRequests(ctx, folderId) {
  const id = String(folderId);
  if (!ctx.folderSizes.has(id)) {
    const folder = await ctx.canvas.getFolder(folderId).catch(() => null);
    ctx.folderSizes.set(id, folder?.files_count);
  }
  const size = ctx.folderSizes.get(id);
  return Number.isFinite(size)
    ? Math.max(1, Math.ceil(size / LIST_PAGE_SIZE))
    : Infinity;
}

/**
 * What a pull calls a Canvas file of this name here: as it does now, and as it
 * did up to 2.0.0-beta.1, when an accented letter was dropped. A file pulled
 * then keeps its name (`n.png` for `één.png`).
 */
function pulledNames(name) {
  return [toFileSlug(name), toFileSlug(name.replace(/[^\0-\x7f]+/g, '-'))];
}

/** Whether a Canvas file has the name of the binary at `ref` (`isCalledAs`). */
function isCalled(ctx, ref, file) {
  if (!file) return false;
  return isCalledAs(file.display_name, ref, givenName(ctx.state, file.id));
}

/**
 * The Canvas files the state holds for other paths than this one that may carry
 * its name on Canvas: the rows whose filename is that name, or that name with
 * the id a pull adds to tell two files apart. Compared as a pull would write
 * the name here, and only a first cut: what a file is called and which folder it
 * is in is Canvas's to say.
 *
 * For a file item Canvas has said so already, in the gather: a file without a
 * wrapper keeps the name it went up under, number and all (`03-guide.pdf`),
 * while a move or a reorder gives it another number here. So its name on Canvas
 * counts beside the one it has here. So does the name Canvas gave a file when it
 * was moved.
 */
function sameNamedFiles(ctx, ref) {
  const name = path.posix.basename(ref);
  const found = new Map();
  const add = (other, fileId, row, canvasName) => {
    if (fileId == null || other == null || other === ref) return;
    const otherName = toFileSlug(path.posix.basename(other));
    const pulled = pulledNames(name).concat(
      pulledNames(suffixedPath(name, fileId)),
    );
    if (!pulled.includes(otherName) && canvasName !== name) return;
    if (found.has(String(fileId))) return;
    found.set(String(fileId), { ref: other, fileId, row });
  };
  for (const [other, row] of Object.entries(ctx.state.files || {})) {
    if (row) add(other, row.canvas_file_id, row, row.canvas_name);
  }
  for (const [itemPath, row] of fileItemRows(ctx.state)) {
    if (row.canvas_id == null) continue;
    const cached = ctx.canvasContent.get(String(row.module_item_id));
    add(
      binaryRefOf(ctx, itemPath),
      row.canvas_id,
      undefined,
      cached?.content?.display_name,
    );
  }
  return [...found.values()];
}

/**
 * The folder a file is in on Canvas, when this run has it from Canvas: it asked
 * for the file, moved it or sent it. Undefined when it does not know.
 */
function folderThisRunSaw(ctx, fileId) {
  const id = String(fileId);
  const sent = [...ctx.uploads.values()].find(
    ({ file }) => String(file?.id) === id,
  );
  return ctx.filePlaces.get(id) ?? sent?.file.folder_id;
}

/**
 * How many files of this name may still have to ask what is in the place they go
 * to, this one included: those a page here shows that no row knows, and those of
 * the file items this run writes. Rather too many than too few (`rivalsIn`).
 */
function uploadsOfThisName(ctx, ref) {
  const name = path.posix.basename(ref);
  const refs = new Set([ref]);
  for (const other of ctx.linked.keys()) {
    if (!ctx.state.files?.[other]) refs.add(other);
  }
  for (const { type, canvasType, itemPath } of ctx.plan.actions ?? []) {
    if (!/^(?:create|update)-canvas-item$/.test(type)) continue;
    if (canvasType === 'file') refs.add(binaryRefOf(ctx, itemPath));
  }
  return [...refs].filter(
    (other) =>
      other === ref ||
      (other != null &&
        path.posix.basename(other) === name &&
        !ctx.uploads.has(other)),
  ).length;
}

/**
 * The ones of `sameNamedFiles` that are in this folder under this very name.
 *
 * Each has to be asked of Canvas, also when its row has it in another folder:
 * somebody can have moved it here in the Files area since, and the upload would
 * replace it. Not one of which this run has the place already.
 *
 * One request for each, or the list of this folder, which says which of them are
 * in it and takes one for every hundred files there. The list says nothing about
 * the next folder, while a file that was asked for has its place for the rest of
 * the run. So it is read where that takes fewer requests than there are files to
 * ask for, with the folders to come counted as large as this one. When Canvas
 * will not give it, each file is asked for after all.
 */
async function rivalsIn(ctx, ref, folderId) {
  const name = path.posix.basename(ref);
  const isHere = (id) => String(id) === String(folderId);
  const candidates = sameNamedFiles(ctx, ref).filter(({ fileId }) => {
    const seen = folderThisRunSaw(ctx, fileId);
    return seen == null || isHere(seen);
  });
  const folders = uploadsOfThisName(ctx, ref);
  // Asking how large the folder is has to be worth it as well.
  const toAskForSize = ctx.folderSizes.has(String(folderId)) ? 0 : 1;
  let listed = null;
  if (
    folders + toAskForSize < candidates.length &&
    folders * (await listRequests(ctx, folderId)) < candidates.length
  ) {
    try {
      const files = await ctx.canvas.listFiles(ctx.courseId, folderId);
      listed = new Map(files.map((file) => [String(file.id), file]));
      ctx.folderFiles.set(String(folderId), { files });
    } catch (err) {
      ctx.log.verbose(
        `Canvas folder ${folderId} could not be listed (${err.message}).`,
      );
    }
  }
  const rivals = [];
  for (const candidate of candidates) {
    let file;
    if (listed) {
      file = listed.get(String(candidate.fileId));
    } else {
      try {
        file = await ctx.canvas.getFile(candidate.fileId);
      } catch (err) {
        if (isNotFound(err)) continue;
        throw new Error(
          `${visible(ref)} was not uploaded: Canvas would not say whether ` +
            `${visible(candidate.ref)} is where it goes (${err.message}).`,
          { cause: err },
        );
      }
    }
    if (file?.folder_id != null) {
      ctx.filePlaces.set(String(file.id), file.folder_id);
    }
    if (
      file &&
      String(file.id) === String(candidate.fileId) &&
      isHere(file.folder_id) &&
      file.display_name === name
    ) {
      rivals.push({ ...candidate, file });
    }
  }
  return rivals;
}

/**
 * See to it that a file going up into the folder its path mirrors replaces no
 * other file of the course.
 *
 * A file is replaced in the folder it is in, so one that moved here is still in
 * its old folder on Canvas, and a new file at its old path would go up under
 * its name into that folder. Canvas would replace the moved one, and the page
 * that shows it would show the new one. So the moved file goes to the folder
 * its own path mirrors now, and Canvas matches the tree again. Its id does not
 * change, so no page and no module item has to be written for it.
 *
 * The place it goes to can hold another moved file, which goes first. That ends:
 * each step is another path, and no two paths mirror one place but those of a
 * module named `shared` and of `course/_files/` (`moveToOwnPlace`). A file
 * nobody here recorded stays, and the moved one gets a free name beside it.
 *
 * @param {object} ctx
 * @param {string} ref - The file's path under `course/`.
 * @param {Set<string>} [seen] - The paths whose place was cleared already.
 * @param {boolean} [forPage] - Whether a page sends the file. Only then does
 *   one that is this binary's own after all stay: its lock stays with it. A
 *   file item sets the lock of its file, and the item that is leaving would be
 *   closed or opened with it until its own turn. One that a page has a row on
 *   stays for both: under another name it would be the wrong one to students.
 * @returns {Promise<object|null>} The file in that place that is this binary's
 *   own after all (`leftByItems`), which stays and is uploaded over, or null.
 */
async function clearPlace(ctx, ref, seen = new Set(), forPage = false) {
  seen.add(ref);
  if (sameNamedFiles(ctx, ref).length === 0) return null;
  const folderId = await folderIdFor(ctx, canvasFolderFor(ref));
  // No folder, so nothing in it.
  if (folderId == null) return null;
  let own = null;
  for (const rival of await rivalsIn(ctx, ref, folderId)) {
    // The row of a page says so itself: only an item that is to leave the file
    // names another binary for it.
    const isRecorded =
      String(ctx.state.files?.[ref]?.canvas_file_id) === String(rival.fileId);
    if ((forPage || isRecorded) && leftByItems(ctx, ref, rival.fileId)) {
      own = rival.file;
      continue;
    }
    // The file in the place that one goes to is itself on its way out of it.
    const trades = seen.has(rival.ref);
    if (!trades) await clearPlace(ctx, rival.ref, seen);
    await moveToOwnPlace(ctx, rival, ref, { trades });
  }
  return own;
}

/**
 * Whether a Canvas file in the place of a binary is still that binary's: only
 * rows of file items name it, and each of those items was changed since its
 * last write and wraps another binary now. The item gets its new file in its
 * own turn, and the row names the old one until then.
 *
 * Taken for a file of the other binary, it was moved to that one's place, and a
 * page that came to show this binary in the same run sent it as a new file,
 * which Canvas opens: a file that somebody had locked was open to students
 * after it, and nothing said so.
 */
function leftByItems(ctx, ref, fileId, holders = holdersOf(ctx, fileId)) {
  const { pages, items } = holders;
  return (
    !pages.some((other) => other !== ref) &&
    items.length > 0 &&
    items.every(({ wraps, isChanged }) => isChanged && wraps !== ref)
  );
}

/**
 * What has a row on a Canvas file: the paths that pages show it by, and its file
 * items, each with the binary it wraps here and whether it was changed since its
 * last write. A file without a wrapper is its own binary, here or gone.
 */
function holdersOf(ctx, fileId) {
  const isIt = (id) => String(id) === String(fileId);
  const pages = Object.entries(ctx.state.files || {})
    .filter(([, row]) => row && isIt(row.canvas_file_id))
    .map(([ref]) => ref);
  const items = fileItemRows(ctx.state)
    .filter(([, row]) => isIt(row.canvas_id))
    .map(([itemPath, row]) => ({
      wraps: binaryRefOf(ctx, itemPath),
      isChanged:
        itemPath.endsWith('.md') &&
        row.local_hash != null &&
        row.local_hash !== localHashOf(ctx, itemPath),
    }));
  return { pages, items };
}

/**
 * The files that somebody had locked in Canvas when the run began, as the gather
 * read them behind their file items, each with its holders of then
 * (`holdersOf`). Asked for the first time before the first upload: once an item
 * is written, nothing says any more which binary it came from.
 *
 * Somebody's is a lock that no unpublished file item of this course set: the
 * file is locked, and no row of an item on it says `published: false` without
 * `lock_found` (`closersOf`).
 */
function lockedBySomebody(ctx) {
  ctx.lockedBySomebody ??= [...ctx.canvasContent.values()]
    .filter(({ item, content }) => item?.type === 'File' && content)
    .filter(
      ({ content }) =>
        uploadedPublished(content) === false &&
        !ctx.closedByItems.has(String(content.id)),
    )
    .map(({ content }) => ({
      file: { ...content },
      holders: holdersOf(ctx, content.id),
    }));
  return ctx.lockedBySomebody;
}

/**
 * Keep that a file which somebody had locked in Canvas went out of the place of
 * a binary (`moveToOwnPlace`): what goes up in that place afterwards is another
 * file, which Canvas opens, and the place was closed to students.
 *
 * Not a file that an unpublished file item here had closed: that lock is the
 * item's, and goes where the item goes.
 *
 * @param {object} ctx
 * @param {string} place - The path of the binary whose place it was.
 * @param {{fileId: string|number, file: object, aside: boolean}} gone - The
 *   file as Canvas had it before the move, and whether it got another name than
 *   that of its own binary, so that nothing goes up over it any more.
 */
function noteLockedPlace(ctx, place, { fileId, file, aside }) {
  if (uploadedPublished(file) !== false) return;
  if (ctx.closedByItems.has(String(fileId))) return;
  ctx.lockedPlaces.set(place, { fileId, file, aside });
}

/**
 * The file somebody had locked in Canvas that was in the place of a binary when
 * the run began and does not go on holding its contents there, or null. What goes
 * up for the binary is then closed with the contents they had locked, and another
 * file than theirs.
 *
 * One that went out of the place (`noteLockedPlace`) does not hold them when the
 * run deleted it since, or gave it a name that no binary here has: the item that
 * leaves it sends nothing over it then, and the run deletes it in that item's
 * turn. Nor does one that stays under the name of the binary its item goes to,
 * as that item sends other contents over it, and it stays locked with those.
 * Unless they are the same: a binary that was renamed by hand takes its file
 * along, and what is new in its old place is no business of that lock.
 *
 * One that is still in the place is known from the gather, which read it behind
 * its file item (`lockedBySomebody`). It does not hold them when the run deleted
 * it, or when every item on it wrapped another binary by then (`leftByItems`),
 * which sends other contents over it or leaves it. An upload finds such a file
 * only in the folder it goes to, and the bytes of an item that comes from another
 * module go up in the folder of the file that item had.
 *
 * And a run that was cut off can have taken the file out of the place before this
 * one (`locked_place` on the row of the item, or `locked_places` for a place
 * that no row is to send).
 *
 * @returns {Promise<object|null>} That file, as it was.
 */
async function lockOfPlace(ctx, ref, itemPath = null) {
  const before = lockedBySomebody(ctx);
  const isDeleted = ({ id }) => ctx.deletedFiles.has(String(id));
  const name = path.posix.basename(ref);
  const gone = ctx.lockedPlaces.get(ref);
  if (gone) {
    const { file, aside } = gone;
    if (aside || isDeleted(file)) return file;
    const was = before.find(
      ({ file: { id } }) => String(id) === String(file.id),
    );
    if (was && leftByItems(ctx, ref, file.id, was.holders)) {
      return takesItsContents(ctx, ref, was) ? null : file;
    }
    return null;
  }
  const marked =
    getItem(ctx.state, itemPath)?.entry.locked_place === name ||
    ctx.state.locked_places?.[ref] !== undefined;
  const inPlace = before
    .filter(
      ({ file, holders }) =>
        file.display_name === name &&
        !ctx.movedFiles.has(String(file.id)) &&
        (isDeleted(file) || leftByItems(ctx, ref, file.id, holders)),
    )
    .map(({ file }) => file);
  const earlier = marked
    ? { id: null, display_name: name, locked: true }
    : null;
  if (inPlace.length === 0) return earlier;
  try {
    const folderId = await folderIdFor(ctx, canvasFolderFor(ref));
    return (
      inPlace.find(({ folder_id: id }) => String(id) === String(folderId)) ??
      earlier
    );
  } catch (err) {
    // Nothing says which folder that is: in doubt the file is closed.
    ctx.log.verbose(
      `Where ${visible(ref)} is on Canvas could not be read (${err.message}).`,
    );
    return inPlace[0];
  }
}

/**
 * Whether the item of a file goes to a binary with the contents that file has, as
 * far as their size says: the binary got another name here, and the one that is
 * at its old path by now (`ref`) is another.
 */
function takesItsContents(ctx, ref, { file, holders }) {
  const sizeOf = (binary) => {
    try {
      return fs.statSync(absolutePath(ctx, binary)).size;
    } catch {
      return null;
    }
  };
  const size = Number(file.size);
  return (
    sizeOf(ref) !== size &&
    holders.items.some(({ wraps }) => wraps != null && sizeOf(wraps) === size)
  );
}

/**
 * Have the rows of the file items that are to send the binary at `place` say that
 * somebody had locked the file there, before the run moves that one
 * (`locked_place`, the name it had). A run that ends before the upload leaves no
 * other trace of it, and the next one would open the contents that were closed.
 *
 * What sends the binary can have no row: a file item that no run has made yet.
 * The state then says it by the place (`locked_places`), until what goes up
 * there is locked (`forgetLockedPlace`).
 */
function markLockedPlace(ctx, place, fileId) {
  const was = lockedBySomebody(ctx).find(
    ({ file }) => String(file.id) === String(fileId),
  );
  if (!was || !leftByItems(ctx, place, fileId, was.holders)) return;
  if (takesItsContents(ctx, place, was)) return;
  const name = path.posix.basename(place);
  let hasRow = false;
  for (const [itemPath, row] of fileItemRows(ctx.state)) {
    if (binaryRefOf(ctx, itemPath) !== place) continue;
    if (row.local_hash === localHashOf(ctx, itemPath)) continue;
    row.locked_place = name;
    hasRow = true;
  }
  if (!hasRow) {
    ctx.state.locked_places = { ...ctx.state.locked_places, [place]: name };
  }
  ctx.save(ctx.state);
}

/** What went up in the place is closed, or was: the mark of the place goes. */
function forgetLockedPlace(ctx, place) {
  const marks = ctx.state.locked_places;
  if (marks?.[place] === undefined) return;
  delete marks[place];
  if (Object.keys(marks).length === 0) delete ctx.state.locked_places;
}

/**
 * Lock the file that is in the place of one somebody had locked in Canvas, when
 * the run took that one out of the place and it does not outlast the run
 * (`lockOfPlace`). Two file items that trade their binaries do that: each file
 * is in the way of the other, the locked one is moved aside and deleted once its
 * item is on a new file, and the item that comes to the place has a file there
 * that nobody locked. So does an item of another module that takes the binary of
 * one that is gone here, in a run that prunes: the locked file is deleted with
 * its item, and the bytes go up in the folder of the file the other item had. What was locked before a run is locked after it, so this
 * one is locked in the request after the upload, and the report names it with
 * the item that is on it (`closedByMove`), as where the bytes go over a locked
 * file.
 *
 * @param {object} ctx
 * @param {string} ref - The path of the binary.
 * @param {object|null} gone - That file (`lockOfPlace`), asked for before the
 *   upload: nothing is to come between an upload and the lock after it.
 * @param {object} file - The file in that place, as it is after the upload.
 * @returns {Promise<object>} The file as it is now.
 */
async function lockForPlace(ctx, ref, gone, file) {
  const isClosed =
    !gone ||
    uploadedPublished(file) !== true ||
    String(gone.id) === String(file.id);
  const locked = isClosed
    ? file
    : await keepLocked(ctx, ref, gone, { copied: true })(file);
  if (!isClosed) ctx.lockedForPlace.add(String(locked.id));
  // Not before the lock is there: a refusal leaves the mark for the next run.
  forgetLockedPlace(ctx, ref);
  return locked;
}

/**
 * Move a Canvas file to the folder, and the name, its path here has.
 *
 * Canvas gives it another name when a file that no row knows has that one there
 * (`lib/sync/moved-name.js`). One that has such a name in its own folder already
 * is in the way under it, and would get the same one again: it goes under its
 * id, as a pull tells two files of one name apart. So does one that is in its
 * own folder under its own name and in the way all the same: the file of a
 * module named `shared`, which no module can be called any more
 * (`meetsOwnFolder`) and whose rows last until a prune.
 *
 * One that trades places with another (`trades`) goes under a number too, until
 * its item has a new file, and its rows say so (`aside`). They are saved with the
 * answer: a run that ends before that leaves the file there, and the next one
 * gives it its own name back (`nameBack`).
 */
async function moveToOwnPlace(
  ctx,
  { ref, fileId, file },
  forRef,
  { trades = false } = {},
) {
  const folderPath = canvasFolderFor(ref);
  let name = path.posix.basename(ref);
  let moved;
  markLockedPlace(ctx, forRef, fileId);
  try {
    let parentFolderId = await folderIdFor(ctx, folderPath);
    if (parentFolderId == null) {
      parentFolderId = await ctx.canvas.createFolder(ctx.courseId, folderPath);
      ctx.canvasFolders.set(folderPath, parentFolderId);
    }
    if (
      isCalled(ctx, ref, file) &&
      String(file.folder_id) === String(parentFolderId)
    ) {
      name = suffixedPath(name, fileId);
    }
    moved = await ctx.canvas.moveFile(fileId, {
      parentFolderId,
      ...(file.display_name !== name && { name }),
    });
  } catch (err) {
    throw new Error(
      `${visible(forRef)} was not uploaded: it would replace ${visible(ref)} on Canvas, and ` +
        `Canvas would not move that file to ${visible(folderPath)} (${err.message}). ` +
        'Move it there in the Files area of the course, then run again.',
      { cause: err },
    );
  }
  ctx.filePlaces.set(String(fileId), moved.folder_id);
  ctx.movedFiles.set(String(fileId), moved);
  // What was in the two folders is no longer so (`filesInPlace`).
  ctx.folderFiles.delete(String(file.folder_id));
  ctx.folderFiles.delete(String(moved.folder_id));
  ctx.absentFolders.delete(folderPath);
  for (const row of Object.values(ctx.state.files || {})) {
    if (row && String(row.canvas_file_id) === String(fileId)) {
      row.canvas_folder_id = moved.folder_id ?? null;
    }
  }
  const called = moved.display_name ?? name;
  noteLockedPlace(ctx, forRef, {
    fileId,
    file,
    aside: called !== path.posix.basename(ref),
  });
  takeGivenName(ctx, {
    ref,
    fileId,
    called,
    before: file.display_name,
    aside: trades,
  });
  ctx.save(ctx.state);
  ctx.madePlace.push({
    ref,
    fileId,
    forRef,
    from: canvasFolderFor(forRef).replace(/^\//, ''),
    to: folderPath.replace(/^\//, ''),
    ...(called !== path.posix.basename(ref) && { name: called }),
  });
}

/** Have the rows on a file that the run moved say the name Canvas gave it. */
function takeGivenName(ctx, { ref, fileId, called, before, aside = false }) {
  setGivenName(
    rowsOn(ctx.state, fileId),
    called === path.posix.basename(ref) ? null : called,
    { aside },
  );
  if (called !== before) {
    recordFileFacts(ctx, fileId, { display_name: called });
  }
}

/**
 * The same in a preview, for the files it moved before it had read what is in
 * the folder: the answer to the move says so in a run, and the stand-in for
 * Canvas once a list came in (`nameNow`). By the name it had until then, the
 * next upload of such a file would go over the one that was in its way.
 */
function takeNamesFound(ctx) {
  if (!ctx.rehearses) return;
  for (const made of ctx.madePlace) {
    const { ref, fileId, name: before = path.posix.basename(ref) } = made;
    const called = ctx.canvas.nameNow(fileId)?.name ?? before;
    if (called === before) continue;
    const aside = isAside(ctx.state, fileId);
    takeGivenName(ctx, { ref, fileId, called, before, aside });
    made.name = called;
  }
}

/**
 * Give a file its own name again, which it had to leave for a number when a run
 * traded it for another one and did not get to the end (`aside`). One request,
 * and the bytes go over the file after it: an upload under its own name made a
 * second file instead, and took a new module item and two deletes on top.
 *
 * Canvas gives a name that is free, so a file that somebody put there since stays
 * as it is, and this one keeps a number for good.
 *
 * @returns {Promise<object>} The file as it is now.
 */
async function nameBack(ctx, ref, file) {
  const name = path.posix.basename(ref);
  const { id: fileId, display_name: before, folder_id: parentFolderId } = file;
  const moved = await ctx.canvas.moveFile(fileId, { parentFolderId, name });
  const called = moved.display_name ?? name;
  ctx.movedFiles.set(String(fileId), moved);
  ctx.folderFiles.delete(String(parentFolderId));
  takeGivenName(ctx, { ref, fileId, called, before });
  ctx.save(ctx.state);
  ctx.namedBack.push({ ref, fileId, from: before, to: called });
  return { ...file, ...moved, display_name: called };
}

/**
 * Take what this run changed about a Canvas file (the name it gave it, or the
 * `modified_at` and the size of an upload) into the rows of the file items on
 * it. All three are in their `canvas_hash`, and would read as a change somebody
 * made on Canvas, and the date is their `canvas_updated_at` as well. A row that
 * no longer matched before is left: that is one.
 *
 * With `among` only into those rows. The date says as well that a file still has
 * the bytes the row is for (`heldByAnItem`), so after an upload of other bytes it
 * is for the rows alone that were brought in line with them.
 */
function recordFileFacts(ctx, fileId, file, among = null) {
  const facts = {};
  for (const key of ['display_name', 'modified_at', 'size']) {
    if (file[key] != null) facts[key] = file[key];
  }
  for (const [, row] of fileItemRows(ctx.state)) {
    if (String(row.canvas_id) !== String(fileId)) continue;
    if (among && !among.includes(row)) continue;
    const cached = ctx.canvasContent.get(String(row.module_item_id));
    if (!cached || !cached.item || !cached.content) continue;
    const hashOf = (content) =>
      canvasFingerprint({ item: cached.item, content }, 'file');
    if (row.canvas_hash !== hashOf(cached.content)) continue;
    cached.content = { ...cached.content, ...facts };
    row.canvas_hash = hashOf(cached.content);
    row.canvas_updated_at = canvasTimestamp(cached.content, 'file');
  }
  // A page's row stands for the bytes, and these are the same ones.
  for (const row of Object.values(ctx.state.files ?? {})) {
    if (String(row?.canvas_file_id) !== String(fileId)) continue;
    if (row.canvas_updated_at == null || !file.modified_at) continue;
    row.canvas_updated_at = file.modified_at;
  }
}

/**
 * Bring the rows of the other holders of a binary in line with both sides, once
 * the binary went up over the file they are on: a holder that this run does not
 * write, because its module is outside a run with `-m`, and a file item that it
 * wrote here without the bytes of Canvas (`settledBinary`).
 *
 * The bytes are on both sides then, and Canvas has repointed the module item and
 * the pages, so there is nothing left to do for such a holder. Its row was for
 * the bytes before: the next run read the binary as changed here and the file as
 * changed on Canvas, and reported a conflict that nobody had made.
 *
 * What else changed about the holder still reads as changed. The title, the
 * place and the publish state of a file item are weighed by keys of their own on
 * its row, and a row that did not match its item on Canvas before keeps its
 * `canvas_hash` (`recordFileFacts`).
 *
 * @param {object} ctx
 * @param {string} ref - The path of the binary.
 * @param {string} hash - The hash of the bytes that are on both sides.
 * @param {object} file - The file on Canvas that has them.
 */
function settleHolders(ctx, ref, hash, file) {
  const isOn = (id) => String(id) === String(file.id);
  const settled = fileItemRows(ctx.state).filter(
    ([itemPath, row]) =>
      isOn(row.canvas_id) &&
      (ctx.keptBinaries.has(itemPath) || !writesContent(ctx, itemPath)) &&
      settleItemRow(ctx, itemPath, row, ref, hash),
  );
  // One that wraps another binary here by now is still on this file, and goes to
  // its own in a run that writes it: that is a change here, and none on Canvas.
  // It stays one when the author takes the item back to this binary with the
  // bytes it had, which are not on Canvas any more, so its row matches nothing.
  const leaving = fileItemRows(ctx.state).filter(
    ([itemPath, row]) =>
      isOn(row.canvas_id) &&
      !writesContent(ctx, itemPath) &&
      ![ref, null].includes(binaryRefOf(ctx, itemPath)),
  );
  for (const [, row] of leaving) row.local_hash = hashText(`left ${hash}`);
  const rows = [...settled, ...leaving].map(([, row]) => row);
  if (rows.length > 0) recordFileFacts(ctx, file.id, file, rows);
  const page = ctx.state.files?.[ref];
  if (!isOn(page?.canvas_file_id) || page.sha256 === hash) return;
  if (isSentByAPage(ctx, ref)) return;
  page.sha256 = hash;
  if (file.modified_at) page.canvas_updated_at = file.modified_at;
}

/** Take the bytes a binary has into the row of a file item. False when not. */
function settleItemRow(ctx, itemPath, row, ref, hash) {
  if (binaryRefOf(ctx, itemPath) !== ref) return false;
  const cached = ctx.canvasContent.get(String(row.module_item_id));
  if (!cached?.item || !cached.content) return false;
  const text = readItemText(ctx, itemPath);
  if (text === null && itemPath.endsWith('.md')) return false;
  row.local_hash = sentHashOf(ctx, itemPath, { text, binaryHash: hash });
  ctx.keptBinaries.delete(itemPath);
  return true;
}

/**
 * The same after a pull, of the file items outside the run on a file that came
 * down: somebody replaced it in Canvas, and the binary they wrap was written for
 * the item in the run. The row takes the id as well, which no upload moved.
 *
 * @param {object} ctx
 * @param {object} action - The write of the item in the run, made.
 * @param {Array<string|number>} earlier - The ids its file had.
 */
function settleHoldersHere(ctx, action, earlier) {
  const ref = binaryRefOf(ctx, action.itemPath);
  if (ref === null || ctx.keptBinaries.has(action.itemPath)) return;
  const ids = [...earlier, action.canvasId].map(String);
  settlePageHere(ctx, action, ref, earlier);
  const others = fileItemRows(ctx.state).filter(
    ([itemPath, row]) =>
      itemPath !== action.itemPath &&
      ids.includes(String(row.canvas_id)) &&
      !writesContent(ctx, itemPath),
  );
  if (others.length === 0) return;
  const hash = ctx.hashFile(absolutePath(ctx, ref));
  for (const [itemPath, row] of others) {
    if (!settleItemRow(ctx, itemPath, row, ref, hash)) continue;
    row.canvas_id = action.canvasId;
    const { item, content } = ctx.canvasContent.get(String(row.module_item_id));
    // Another title or another place is a change somebody made on Canvas.
    if (
      item.title !== row.title ||
      (item.indent ?? 0) !== (row.indent ?? 0) ||
      !isCalled(ctx, ref, content)
    ) {
      continue;
    }
    row.canvas_hash = canvasFingerprint({ item, content }, 'file');
    row.canvas_updated_at = canvasTimestamp(content, 'file');
  }
}

/**
 * And of the row of a page that shows the file. Canvas has moved the page to
 * what replaced it, and the same bytes are here now, so nothing is left to send:
 * with the bytes of before on the row, the next push sent the page once more.
 * Not for a page that this run is still to send, which finds the file changed
 * and takes its address.
 *
 * @param {Array<string|number>} earlier - The ids its file had.
 */
function settlePageHere(ctx, action, ref, earlier) {
  const at = nameIn(ctx.state.files ?? {}, ref);
  const row = at === undefined ? null : ctx.state.files[at];
  const isFile = [...earlier, action.canvasId].some(
    (id) => String(id) === String(row?.canvas_file_id),
  );
  if (!isFile || row.sha256 == null) return;
  if (isSentByAPage(ctx, at)) return;
  const { content } = ctx.canvasContent.get(String(action.moduleItemId)) ?? {};
  row.canvas_file_id = action.canvasId;
  row.canvas_url = filePreviewPath(ctx.courseId, action.canvasId);
  if (content?.folder_id != null) row.canvas_folder_id = content.folder_id;
  row.sha256 = ctx.hashFile(absolutePath(ctx, ref));
  if (content?.modified_at) row.canvas_updated_at = content.modified_at;
  else delete row.canvas_updated_at;
  setEarlierIds(row, [...earlierIdsOf(ctx.state, action.canvasId), ...earlier]);
}

/** Whether this run is to write the content of an item, on either side. */
function writesContent(ctx, itemPath) {
  return (ctx.plan.actions ?? []).some(
    (action) =>
      action.itemPath === itemPath &&
      /^(?:create|update)-(?:canvas|local)-item$/.test(action.type),
  );
}

/** The files a push sends with a page: those it shows or links to. */
const filesSentWith = (raw, itemPath, options) =>
  extractFileReferences(raw, itemPath, { ...options, references: true });

/** Whether a page that this run is to write shows or links a binary. */
function isSentByAPage(ctx, ref) {
  ctx.sentByPages ??= new Set(
    (ctx.plan.actions ?? [])
      .filter(
        ({ type, canvasType }) =>
          /^(?:create|update)-(?:canvas|local)-item$/.test(type) &&
          canvasType !== 'file',
      )
      .flatMap(({ itemPath }) => {
        const text = readItemText(ctx, itemPath);
        return text === null ? [] : filesSentWith(text, itemPath);
      })
      .map((each) => nameIn(ctx.state.files ?? {}, each) ?? each),
  );
  return ctx.sentByPages.has(ref);
}

/**
 * Where the upload of a file goes, with that place free for it.
 *
 * Where `placeOnCanvas` says, unless the file goes up under another name than
 * the one it replaces and that folder already holds another file of the course
 * under it: then it goes into the folder its own path mirrors. There a file of
 * another path is moved out of the way (`clearPlace`).
 *
 * A file that Canvas gave another name on a move keeps that one, and the bytes
 * go up under it (`folder.name`): the name it has here is another file's there.
 * Not one that only made way in a trade which did not get to the end: it gets its
 * own name back first (`nameBack`), unless its item has a new file by now, which
 * has that name.
 */
async function uploadTarget(
  ctx,
  ref,
  knownId = null,
  { forPage = false } = {},
) {
  takeNamesFound(ctx);
  const target = await placeOnCanvas(ctx, ref, knownId);
  if (target.inPlace) {
    const { previous } = target;
    const { display_name: name } = previous;
    const own = path.posix.basename(ref);
    const aside = isAside(ctx.state, previous.id);
    if (name === own) {
      if (aside) setGivenName(rowsOn(ctx.state, previous.id), null);
      return target;
    }
    if (isCalled(ctx, ref, previous) && !aside) {
      return { ...target, folder: { ...target.folder, name } };
    }
    if (aside && (await hasNextFile(ctx, ref, previous))) return target;
    const rivals = await rivalsIn(ctx, ref, previous.folder_id);
    if (rivals.length === 0) {
      if (!isCalled(ctx, ref, previous)) return target;
      const back = await nameBack(ctx, ref, previous);
      const { display_name: called } = back;
      return {
        ...target,
        previous: back,
        ...(called !== own && { folder: { ...target.folder, name: called } }),
      };
    }
  }
  const movesBefore = ctx.madePlace.length;
  const own = await clearPlace(ctx, ref, new Set(), forPage);
  if (own) {
    return {
      folder: { parentFolderId: own.folder_id },
      previous: own,
      previousId: own.id,
      inPlace: true,
    };
  }
  const { previous, previousId } = target;
  const isMoved = ctx.madePlace
    .slice(movesBefore)
    .some(({ fileId }) => String(fileId) === String(previous?.id));
  return { ...ownPlace(ref), previous, previousId, isMoved };
}

/**
 * Whether the item on a file that made way in a trade has its bytes in a new one
 * by now, which has the name.
 *
 * The row says so from the answer to the upload on (`noteSent`). Without an
 * answer it has the hash of what went up alone (`noteSending`), and the folder
 * says whether that arrived: under that name and with these bytes, which takes a
 * download where the size is the same. The item takes that file (`earlierUpload`).
 */
async function hasNextFile(ctx, ref, file) {
  const rows = rowsOn(ctx.state, file.id);
  const other = (id) => id != null && String(id) !== String(file.id);
  if (rows.some(({ next_file: next }) => other(next))) return true;
  const [hash] = rows
    .filter(({ next_file: next }) => next == null)
    .flatMap(({ next_sha256: sent }) => sent ?? []);
  if (hash == null) return false;
  const name = path.posix.basename(ref);
  const { size } = fs.statSync(absolutePath(ctx, ref));
  const { files = [] } = await filesInPlace(
    ctx,
    { folder_id: file.folder_id },
    (each) => each.display_name === name && Number(each.size) === size,
  );
  for (const each of files) {
    if (!(await hasBytes(ctx, each, hash))) continue;
    ctx.earlierUploads.set(ref, { file: each, hash });
    return true;
  }
  return false;
}

/**
 * Keep the hash of the bytes that go up for the item of a file that made way in
 * a trade, from before the upload: its answer can be lost, and the new file has
 * the name that the old one would get back (`hasNextFile`).
 */
function noteSending(ctx, itemPath, previous, hash) {
  if (previous == null || !isAside(ctx.state, previous.id)) return;
  const row = getItem(ctx.state, itemPath)?.entry;
  if (!row) return;
  delete row.next_file;
  row.next_sha256 = hash;
  ctx.save(ctx.state);
}

/** The folder the path of a file mirrors, as a target to upload to. */
function ownPlace(ref) {
  return {
    folder: { parentFolderPath: canvasFolderFor(ref) },
    previous: null,
    inPlace: false,
  };
}

/**
 * The folder on Canvas a file belongs in.
 *
 * A file Canvas already holds is replaced **in the folder it is in**, wherever
 * that is: an older release put it in the module's folder, and an author may
 * have moved it in the Files area. The replacement answers under the old id as
 * well, so a link somebody made to it by hand goes on working, and no copy
 * stays behind in the old folder.
 *
 * That holds only while the file is this one's alone. When the recorded id
 * answers with another file, an upload under the same name has replaced it, and
 * the module item of a file item says whether that one is still this file
 * (`listedFileId`). When another file of the course is recorded under the same
 * id, replacing it would replace that one too. Then this file gets a place of its
 * own, and so does one Canvas would not return.
 *
 * So a file item that goes to a binary of the same name in another module keeps
 * its file, in the folder of the old one, and the bytes go over that. No row says
 * which binary the file was for, and an item moved with its binary looks the
 * same. While a page or another item here has a row on the old file, the binary
 * goes to its own folder. A lock somebody set in Canvas stays, as on an image
 * moved by hand: in a new file the item would be open. The run that needs the
 * place takes the file to its own folder, with its id and its lock
 * (`clearPlace`), and the run that sent it says where it is (`nameOtherFolders`).
 *
 * @param {object} ctx
 * @param {string} ref - The file's path under `course/`.
 * @param {string|number|null} [knownId] - The Canvas file recorded for it.
 *   Without one the rows are asked: a page and a file item that name one local
 *   file share one Canvas file, whichever of them was pushed first.
 * @returns {Promise<{folder: object, previous: object|null, previousId: any,
 *   inPlace: boolean}>}
 *   `folder` holds the options `uploadFile` takes, `previous` the file that is
 *   on Canvas, read before the upload, `previousId` the id the rows have for it
 *   by then, and `inPlace` whether the upload goes where that one is. `left`
 *   holds the last two for the file a file item leaves behind, when it goes to
 *   one that is on Canvas already (`heldFile`).
 */
async function placeOnCanvas(ctx, ref, knownId = null) {
  const own = ownPlace(ref);
  const embedded = ctx.state.files && ctx.state.files[ref];
  const wrapping = fileItemRows(ctx.state).find(
    ([itemPath, row]) =>
      row.canvas_id != null && binaryRefOf(ctx, itemPath) === ref,
  );
  const fileId =
    knownId ??
    (embedded && embedded.canvas_file_id) ??
    (wrapping && wrapping[1].canvas_id);
  if (fileId == null) return own;

  const { current, previous } = await readPrevious(ctx, ref, fileId);
  const held = await heldFile(ctx, ref, { fileId: current, file: previous });
  if (held) {
    return {
      folder: { parentFolderId: held.folder_id },
      previous: held,
      previousId: held.id,
      inPlace: true,
      left: { previous, previousId: current },
    };
  }
  if (!previous) return { ...own, previousId: current };

  if (
    recordedElsewhere(ctx, ref, current) ||
    String(previous.id) !== String(current) ||
    previous.folder_id == null
  ) {
    return { ...own, previous, previousId: current };
  }
  return {
    folder: { parentFolderId: previous.folder_id },
    previous,
    previousId: current,
    inPlace: true,
  };
}

/**
 * Name the files that are in another folder on Canvas than the one their binary
 * mirrors, of the file items this run sent whose binary is in another module
 * here: nobody would look for them there. One request for each such item, and
 * none for one whose binary is in its own module. At the end of the run, because
 * the request after an upload is the one that locks the file.
 */
async function nameOtherFolders(ctx) {
  const noted = ctx.otherFolder;
  ctx.otherFolder = [];
  for (const { ref, itemPath, file } of noted) {
    // Another file of the run may have needed the place (`clearPlace`).
    const folderId = ctx.filePlaces.get(String(file?.id)) ?? file?.folder_id;
    if (folderId == null) continue;
    const folder = await ctx.canvas.getFolder(folderId).catch(() => null);
    if (!folder?.full_name) continue;
    // From the root of the Files area, which has a name of its own.
    const [, ...below] = folder.full_name.split('/');
    const isIn = below.join('/').normalize();
    if (isIn === canvasFolderFor(ref).replace(/^\//, '').normalize()) continue;
    ctx.otherFolder.push({ ref, fileId: file.id, itemPath, folder: isIn });
  }
}

/**
 * The Canvas file a binary already has, when a file item that was on another
 * one comes to wrap it: of a page that embeds it, or of another file item on
 * it. Null when there is none, and when the recorded id is of this binary.
 *
 * Without this the bytes went up beside the old file of the item, as a second
 * copy with a lock of its own, and two file items on one file here could be one
 * open and one closed on Canvas. The old file is known by its name and its
 * folder: a file of this name in the same folder is this binary's, and is the
 * item's own once an id turned out to answer with another file.
 */
async function heldFile(ctx, ref, { fileId, file }) {
  const embedded = ctx.state.files?.[ref]?.canvas_file_id;
  if (String(embedded) === String(fileId)) return null;
  const other = (id) => id != null && String(id) !== String(fileId);
  const ids = [
    embedded,
    ...fileItemRows(ctx.state)
      .filter(([itemPath]) => binaryRefOf(ctx, itemPath) === ref)
      .map(([, row]) => row.canvas_id),
  ].filter(other);
  for (const id of new Set(ids.map(String))) {
    if (recordedElsewhere(ctx, ref, id)) continue;
    let held;
    try {
      held = await ctx.canvas.getFile(id);
    } catch (err) {
      ctx.log.verbose(`Canvas file ${id} could not be read (${err.message}).`);
      continue;
    }
    if (held.folder_id == null || !isCalled(ctx, ref, held)) continue;
    // Replaced under this name, by a run whose answer was lost or in the Files
    // area: the rows on the old id are this file's.
    if (String(held.id) !== id) {
      if (recordedElsewhere(ctx, ref, held.id)) continue;
      repointReplacedFile(ctx, id, held.id);
    }
    const alike =
      file?.display_name === held.display_name &&
      String(file.folder_id) === String(held.folder_id);
    return alike ? null : held;
  }
  return null;
}

/**
 * Whether a row of another path names this Canvas file.
 *
 * Not the row of a file item that is on its way to another binary, when a page
 * has this one on the file: the row still names the old file, and the item gets
 * another in its own turn, in this run or in one for its module. Counted, it
 * had the file moved to the place of the new binary, and the new bytes of the
 * page went up as a file without the lock. A file item that was written since
 * it changed is on the file for good: two binaries can share one, as a release
 * up to 2.0.0-beta.1 made them.
 */
function recordedElsewhere(ctx, ref, fileId) {
  const isIt = (id) => String(id) === String(fileId);
  const embedded = isIt(ctx.state.files?.[ref]?.canvas_file_id);
  const leaving = (itemPath, row) =>
    embedded &&
    row.local_hash != null &&
    row.local_hash !== localHashOf(ctx, itemPath);
  return (
    Object.entries(ctx.state.files || {}).some(
      ([other, row]) => other !== ref && row && isIt(row.canvas_file_id),
    ) ||
    fileItemRows(ctx.state).some(
      ([itemPath, row]) =>
        isIt(row.canvas_id) &&
        binaryRefOf(ctx, itemPath) !== ref &&
        !leaving(itemPath, row),
    )
  );
}

/**
 * The file Canvas has for a recorded id, with the id that is this file's now.
 *
 * Mostly the recorded one. A file that somebody replaced in the Files area, or
 * that a run replaced which this sync state knows nothing of, answers under its
 * old id with the replacement, and the module item is on the replacement. The
 * two together say that the row is out of date and the file is not another's:
 * the upload goes over it, and every row on the old id takes the new one.
 *
 * Only under the name the binary has here. A file item that went to a binary of
 * another name leaves the old file, and one somebody put new contents in is not
 * this run's to replace or to delete.
 *
 * @returns {Promise<{current: string|number, previous: object|null}>} No
 *   `previous` when Canvas would not return the file.
 */
async function readPrevious(ctx, ref, fileId) {
  const read = async (id) => {
    try {
      return await ctx.canvas.getFile(id);
    } catch (err) {
      ctx.log.verbose(`Canvas file ${id} could not be read (${err.message}).`);
      if (err.status !== 404) ctx.unreadFiles.add(String(id));
      return null;
    }
  };
  const same = (a, b) => String(a) === String(b);
  const listed = listedFileId(ctx, ref, fileId);
  const recorded = await read(fileId);
  if (listed == null) {
    // The row of a page behind that of a file item here, which a pull or an
    // earlier run took to the replacement.
    const isItems =
      recorded &&
      !same(recorded.id, fileId) &&
      isCalledAs(recorded.display_name, ref, givenName(ctx.state, fileId)) &&
      fileItemRows(ctx.state).some(
        ([itemPath, row]) =>
          same(row.canvas_id, recorded.id) &&
          binaryRefOf(ctx, itemPath) === ref,
      );
    if (!isItems) return { current: fileId, previous: recorded };
    repointReplacedFile(ctx, fileId, recorded.id);
    return { current: recorded.id, previous: recorded };
  }

  const replaced = recorded && same(recorded.id, listed);
  const file = replaced ? recorded : await read(listed);
  if (
    !file ||
    !same(file.id, listed) ||
    !isCalledAs(file.display_name, ref, givenName(ctx.state, fileId))
  ) {
    return { current: fileId, previous: recorded };
  }
  if (replaced) {
    repointReplacedFile(ctx, fileId, listed);
  } else {
    // The recorded id is a file of its own, or gone, so the row of a page may
    // be right about it: only the file items Canvas lists on this one follow.
    for (const row of listedFileRows(ctx, ref, fileId)) row.canvas_id = listed;
    ctx.invalidate();
  }
  return { current: listed, previous: file };
}

/** The rows of file items on this binary that name `fileId`, wrongly or not. */
function listedFileRows(ctx, ref, fileId) {
  return fileItemRows(ctx.state)
    .filter(
      ([itemPath, row]) =>
        String(row.canvas_id) === String(fileId) &&
        row.module_item_id != null &&
        !ctx.goneItems.has(String(row.module_item_id)) &&
        binaryRefOf(ctx, itemPath) === ref,
    )
    .map(([, row]) => row);
}

/**
 * The file that Canvas lists the module item of a file item on, where that is
 * another one than its row says, or null.
 *
 * Canvas moves a module item to the file that replaces its own, and a module
 * item's file cannot be changed otherwise. The list was read before this run
 * wrote anything, so an id this run itself replaced says nothing any more.
 */
function listedFileId(ctx, ref, fileId) {
  for (const row of listedFileRows(ctx, ref, fileId)) {
    const item = ctx.canvasContent.get(String(row.module_item_id))?.item;
    const id = item?.type === 'File' ? item.content_id : null;
    if (id == null || String(id) === String(fileId)) continue;
    if (!ctx.replacedFiles.has(String(id))) return id;
  }
  return null;
}

/**
 * Whether an upload replaced the file it went beside: into the folder that file
 * was in, under the name it had. A new name makes a second file there.
 *
 * One that went by the path of the binary can have come there all the same: a
 * file that another row is on as well is not replaced on purpose
 * (`placeOnCanvas`), and it can be in the folder of that path. The answer to the
 * upload tells, since a folder on Canvas holds one file of a name. Not of one
 * that made place for this binary (`isMoved`): that is in another by then.
 *
 * @param {object} target - As `uploadTarget` gave it.
 * @param {string} uploadedName
 * @param {object} [result] - The answer to the upload, once it is in.
 */
function replacedPrevious(
  { inPlace, previous, isMoved },
  uploadedName,
  result,
) {
  if (isMoved || previous?.display_name !== uploadedName) return false;
  return (
    inPlace ||
    (previous.folder_id != null &&
      String(previous.folder_id) === String(result?.folder_id))
  );
}

/**
 * The same before the upload, of the file in its place that it was asked about:
 * the one the state names, or one found there by its name (`lockedInPlace`).
 * True as well of a file Canvas would not return.
 */
function goesOver(ctx, ref, target, before) {
  if (before !== target.previous) return true;
  if (!before) return target.previousId != null;
  const name = target.folder.name ?? path.posix.basename(ref);
  return target.inPlace && before.display_name === name;
}

/**
 * The address on a page that leads to a file, as the author typed it, for a
 * message about that address. The path of the file where the page has it in a
 * form that is not looked for here.
 */
function typedFor(raw, itemPath, ref) {
  const folder = path.posix.dirname(itemPath);
  const typed = [...linksIn(raw), ...htmlAddresses(raw, { source: 'srcset' })]
    .map(({ address }) => address)
    .find(
      (address) =>
        path.posix.normalize(path.posix.join(folder, diskPathOf(address))) ===
        ref,
    );
  return typed ?? ref;
}

/**
 * Upload every binary a markdown item embeds that Canvas does not already hold
 * the current version of.
 *
 * Keyed on the file's own hash rather than its mtime, so a clone — which
 * rewrites every mtime — does not re-upload the whole course, and an edited
 * image does.
 */
async function uploadEmbeddedFiles(ctx, itemPath, raw) {
  if (!ctx.state.files) ctx.state.files = {};
  let isSaved = true;
  for (const written of filesSentWith(raw, itemPath)) {
    // One row for a file, in whichever Unicode form a page names it.
    const ref = nameIn(ctx.state.files, written) ?? written;
    const localPath = openable(ctx.courseDir, absolutePath(ctx, ref));
    const status = assetStatus(ctx.courseDir, localPath);
    // A refusal for the whole item, not a skipped image: the page would reach
    // Canvas with a dead relative link, and the author would learn about it
    // from a student. Thrown before anything is uploaded, so the item is left
    // exactly as the last run left it and `validate` names the same reference.
    // `course/` itself, `[home](../)`, is no file and gives nothing away.
    const isCourse = path.resolve(localPath) === path.resolve(ctx.courseDir);
    if (status === 'outside' && !isCourse) {
      throw new RefusalError(
        `The file ${outsideMessage(typedFor(raw, itemPath, written))} ` +
          'Nothing is pushed for this item.',
      );
    }
    if (status !== 'ok') {
      // A link to a folder is no file that is missing: `renderForCanvas` says
      // where such a link works. An image that is a folder works nowhere.
      const isFolder = isCourse || status === 'not-a-file';
      const images = filesSentWith(raw, itemPath, { images: true });
      if (isFolder && !images.includes(written)) continue;
      // As the address has it, and not as `diskPathOf` does on Windows.
      const name = isCourse ? 'course/' : ref.replaceAll('%5C', '\\');
      const note = isFolder
        ? ' (a folder, and an image needs a file)'
        : backslashNote(name);
      ctx.log.warn(
        `  [${ctx.tag}] Referenced file not found: ${visible(name)}${note}`,
      );
      continue;
    }
    const hash = ctx.hashFile(localPath);
    const tracked = ctx.state.files[ref];
    if (tracked && tracked.sha256 === hash) continue;

    const target = await uploadTarget(
      ctx,
      ref,
      tracked && tracked.canvas_file_id,
      { forPage: true },
    );
    const known =
      sentAlready(ctx, ref, hash, target) ??
      heldByAnItem(ctx, ref, hash, target) ??
      earlierUpload(ctx, ref, hash);
    // Into the folder of a file with another name it goes up beside that one,
    // over whatever has its own name there: a file item on its way to this
    // binary still has its old file, and somebody can have renamed the file.
    const isOver = target.inPlace && isCalled(ctx, ref, target.previous);
    const place = target.folder.parentFolderId;
    const before =
      known || isOver
        ? target.previous
        : ((await lockedInPlace(ctx, ref, place)) ?? target.previous);
    const { size } = fs.statSync(localPath);
    const bytes = { hash, size };
    const sent =
      known ??
      (goesOver(ctx, ref, target, before)
        ? await lockedWith(ctx, before, bytes)
        : null);
    // Its own file, which stays with another binary while this one goes up
    // beside it: what students could not open does not come open with that.
    const copied =
      !target.inPlace &&
      tracked != null &&
      String(before?.id) === String(tracked.canvas_file_id);
    const relock = sent
      ? null
      : keepLocked(ctx, ref, before, {
          previousId: target.previousId,
          copied,
          over: goesOver(ctx, ref, target, before),
        });
    const gone = await lockOfPlace(ctx, ref);
    const send = () =>
      uploading(ref, () =>
        ctx.canvas.uploadFile(ctx.courseId, localPath, target.folder),
      );
    const closing =
      !sent &&
      isNewOnCanvas(ref, target, before) &&
      closedByAnItem(ctx, ref, before, { result: NOT_UP_YET, replaced: false });
    const result =
      sent ??
      (await (closing
        ? uploadToClose(ctx, ref, { folder: target.folder, hash }, send)
        : send()));
    forgetUpload(ctx, ref, result);
    noteFoundOver(ctx, before, result);
    noteNamesake(ctx, { ref, itemPath, file: result, size });
    const at = target.folder.parentFolderPath;
    ctx.uploads.set(ref, { hash, file: result, at });
    forgetLeftUnder(ctx, result);
    const replaced = replacedPrevious(
      target,
      result.display_name || path.basename(localPath),
      result,
    );
    const row = {
      canvas_file_id: result.id,
      canvas_url: filePreviewPath(ctx.courseId, result.id),
      canvas_folder_id: result.folder_id ?? null,
      sha256: hash,
      ...(target.folder.name && { canvas_name: target.folder.name }),
      ...(result.modified_at && { canvas_updated_at: result.modified_at }),
    };
    setEarlierIds(row, [
      ...earlierIdsOf(ctx.state, result.id),
      ...(replaced
        ? [...earlierIdsOf(ctx.state, target.previous.id), target.previous.id]
        : []),
    ]);
    ctx.state.files[ref] = row;
    ctx.invalidate();
    // After this row has moved, so the sweep finds only the others: a file
    // item wrapping the same binary still names the id this upload replaced.
    if (replaced) repointReplacedFile(ctx, target.previous.id, result.id);
    settleHolders(ctx, ref, hash, result);
    // Canvas repoints a page at what replaced a file it names. Any other file it
    // is still to name. Marked before the lock, which can fail: the state is
    // saved with it, and only the row of the page says that it is not done.
    const isRepointed =
      replaced &&
      String(tracked?.canvas_file_id) === String(target.previous.id);
    if (!isRepointed) markUnshown(ctx, itemPath, ref);
    let file = await lockForPlace(
      ctx,
      ref,
      gone,
      relock ? await relock(result) : result,
    );
    noteLock(ctx, ref, file);
    if (copied) ctx.copies.set(ref, file.id);
    if (!sent && closedByAnItem(ctx, ref, before, { result, replaced })) {
      file = await lockUploaded(ctx, ref, file);
    }
    if (uploadedPublished(file) === false) {
      ctx.perhapsLocked.push({
        ids: [
          tracked && tracked.canvas_file_id,
          target.previous?.id,
          before?.id,
        ],
        file,
      });
    }
    noteBesideRenamed(ctx, { ref, itemPath, tracked, before, file });
    isSaved = false;
  }
  // Now rather than with the page: a run that dies once Canvas has the page
  // leaves one that names a file, and only its row says which one that is.
  if (!isSaved) ctx.save(ctx.state);
}

/**
 * Note a file a page sent that is open beside the one the page showed until
 * now: somebody gave that one another name in Canvas and locked it, so it is
 * taken for their own and left as it is, lock and all, and the bytes went up
 * as a file of the binary's name, which nothing closes. An upload changes no
 * lock, and this one changed none, but what the page shows went from a file
 * students could not open to one they can, so the report says which two files
 * (decision 59). Not where a file item closed the new one.
 */
function noteBesideRenamed(ctx, { ref, itemPath, tracked, before, file }) {
  if (!tracked || !before || uploadedPublished(file) === false) return;
  if (String(before.id) !== String(tracked.canvas_file_id)) return;
  if (String(before.id) === String(file.id)) return;
  if (uploadedPublished(before) !== false || isCalled(ctx, ref, before)) return;
  if (ctx.besideRenamed.some((noted) => noted.ref === ref)) return;
  ctx.besideRenamed.push({
    ref,
    fileId: file.id,
    itemPath,
    renamedId: before.id,
    renamedName: before.display_name,
  });
}

/**
 * Mark the items here whose body on Canvas does not name the file this run has
 * just recorded, the one it is writing and the others it is yet to write:
 * `relink` on the row, until the item is pushed (`recordCanvasWrite`). With the
 * file on record its bytes are no change any more, so a run that ends before
 * their turn, or that Canvas refuses one of them, would leave them for good.
 */
function markUnshown(ctx, itemPath, ref) {
  const done = new Set(ctx.applied);
  // What each names, read once for the whole run or until a reorder.
  if (ctx.named?.renamed !== ctx.renamed) {
    ctx.named = { renamed: ctx.renamed, byPath: new Map() };
  }
  const { byPath } = ctx.named;
  for (const action of ctx.plan?.actions ?? []) {
    if (action.type !== 'update-canvas-item' || done.has(action)) continue;
    if (!CONTENT_TYPES.has(action.canvasType)) continue;
    const at = whereItIsNow(ctx, action).itemPath;
    const row = getItem(ctx.state, at)?.entry;
    if (!row) continue;
    if (!byPath.has(at)) {
      byPath.set(at, filesSentWith(textOf(ctx, at) ?? '', at));
    }
    const names = byPath
      .get(at)
      .some((written) => (nameIn(ctx.state.files, written) ?? written) === ref);
    if (at === itemPath || names) row.relink = true;
  }
}

/**
 * Mark the items here that link to an item whose address on Canvas is of this
 * moment: `relink` on the row of each, until it is pushed (`recordCanvasWrite`).
 * The item was made, or made again under another address because it was gone
 * (`writeContent`), and their bodies on Canvas have the link as it is written
 * here, which leads nowhere there, or to the address that is gone.
 *
 * One that this run is still to write loses the mark with that write, and one it
 * wrote before the item was made loses it in the second pass
 * (`resolvePendingLinks`). What keeps it is an item the run was not to send: a
 * push of one module made the page before the item it links to in another, or
 * the item was made again. The planner sends it in the next run
 * (`hasEmbeddedBinaryChanged` in `lib/sync/plan.js`), which this one says
 * (`nameLinkedLate`).
 *
 * A file this run wrote here is left out: it has what Canvas had, which is no
 * link to something that was not there.
 */
function markLinkers(ctx, itemPath) {
  if (ctx.linkers?.renamed !== ctx.renamed) {
    ctx.linkers = { renamed: ctx.renamed, byTarget: linkersByTarget(ctx) };
  }
  for (const at of ctx.linkers.byTarget.get(itemPath.normalize()) ?? []) {
    const row = getItem(ctx.state, at)?.entry;
    if (!row || !CONTENT_TYPES.has(row.canvas_type)) continue;
    if (ctx.localWrites.has(at)) continue;
    row.relink = true;
    ctx.linkedLate.add(at);
  }
}

/**
 * Which items here link to each item, by the path of the one linked to: every
 * item the state or the plan has, read once for the whole run or until a
 * reorder.
 */
function linkersByTarget(ctx) {
  const paths = new Set([
    ...Object.values(ctx.state.modules ?? {}).flatMap(({ items }) =>
      Object.keys(items ?? {}),
    ),
    ...(ctx.plan?.actions ?? [])
      .filter(({ itemPath }) => itemPath != null)
      .map((action) => whereItIsNow(ctx, action).itemPath),
  ]);
  const byTarget = new Map();
  for (const at of paths) {
    const text = at.endsWith('.md') ? textOf(ctx, at) : null;
    if (text == null) continue;
    for (const target of linkedItems(text, at)) {
      const to = target.normalize();
      if (to === at.normalize()) continue;
      if (!byTarget.has(to)) byTarget.set(to, new Set());
      byTarget.get(to).add(at);
    }
  }
  return byTarget;
}

/**
 * The markdown files a page has a link to that its body on Canvas names by the
 * address of their item. Not a definition that nothing uses (`[r]: 02-rd.md`),
 * which is in no body. And no other file: a page that links to one uploads it
 * and names it itself (`uploadEmbeddedFiles`), whether an item is on it or not.
 */
function linkedItems(text, at) {
  const found = [];
  const folder = path.posix.dirname(at);
  for (const { address } of linksIn(text)) {
    relinkHref(address, folder, folder, (target) => {
      if (target.endsWith('.md')) found.push(target);
      return target;
    });
  }
  return found;
}

/**
 * The items that a run would leave with such a link, in its preview: those that
 * link to one the plan makes, and that the plan has nothing to send for.
 */
function foreseeLinkedLate(ctx) {
  const sent = new Set();
  for (const action of ctx.applied) {
    if (!/^(?:create|update)-canvas-item$/.test(action.type)) continue;
    const { itemPath } = whereItIsNow(ctx, action);
    sent.add(itemPath);
    if (action.type !== 'create-canvas-item') continue;
    if (action.placing && !action.takesUp) continue;
    markLinkers(ctx, itemPath);
  }
  return [...ctx.linkedLate].filter((at) => !sent.has(at)).sort();
}

/**
 * The line about those, of a run and of its preview. It gives no reason why they
 * were not sent: the run had no change of theirs, or `-m` left them out.
 *
 * @param {string[]} paths
 * @param {{tag: string, ahead?: boolean}} options - `ahead` for a preview.
 * @returns {string}
 */
function linkedLateLine(paths, { tag, ahead = false }) {
  const one = paths.length === 1;
  return (
    `  [${tag}] ${paths.map(visible).join(', ')}: ${one ? 'links' : 'link'} to ` +
    'an item that ' +
    (ahead
      ? 'would get its address on Canvas in this run, and would still have '
      : `got its address on Canvas in this run, and ${one ? 'has' : 'have'} still `) +
    `to be sent with it. The next push or sync ${ahead ? 'after it ' : ''}` +
    `sends ${one ? 'it' : 'them'}, so that the link leads there.`
  );
}

/**
 * Say which items keep a link that this run could not give its address, each
 * with the mark that has the next push send it (`markLinkers`).
 */
function nameLinkedLate(ctx) {
  const failed = new Set(
    ctx.errors
      .filter(({ action }) => action.itemPath != null)
      .map(({ action }) => ctx.renamed(action.itemPath)),
  );
  const waiting = [...ctx.linkedLate]
    .filter((at) => getItem(ctx.state, at)?.entry.relink === true)
    .filter((at) => !failed.has(at))
    .sort();
  if (waiting.length === 0) return;
  ctx.log.warn(linkedLateLine(waiting, ctx));
}

/**
 * The locked file an embedded one is about to go up over that no row names, or
 * null: one somebody uploaded and locked in the Files area, or one the state no
 * longer knows, after `reset-sync-state` for instance.
 *
 * Whether there is one takes asking, since an answer to the upload does not say
 * what the file was before (`filesInPlace`), and only when a page sends a file
 * whose place on Canvas the state does not know.
 *
 * Without an answer nothing says whether the upload would open a file somebody
 * locked, so the file is not sent: the item fails, as it does when Canvas will
 * not say what is in the place a file goes to (`rivalsIn`), and the next run
 * asks again. Canvas is asked once a run all the same.
 *
 * Asked for a file item that has a row only when it may go to another file: one
 * that takes the state of the file it goes to (`takesLock`, from
 * `leavesChangedFile` in `lib/sync/plan.js`), and one that is to be open there,
 * published in this run or before it (`heedsLock`, from `mayMeetLock` there). An
 * unpublished one closes its file whatever it was.
 *
 * Asked for every new file item, published or not, whose binary no row has a
 * file for (`writeFileContent`). An unpublished one ends closed either way, but
 * a locked file with the same bytes in that place would be open from the upload
 * to the lock after it, and only the files in that place say that one is there.
 *
 * An open file of that name is replaced by the upload as well, and no lock is at
 * stake, so nothing waits for it: it is noted for the report (`openInPlace`).
 *
 * @param {object} ctx
 * @param {string} ref - The path of the binary.
 * @param {string|number|null} [folder] - The Canvas folder it goes to, when
 *   that is not the one its path mirrors.
 */
async function lockedInPlace(ctx, ref, folder = null) {
  const name = path.posix.basename(ref);
  const place = placeOf(ref, folder);
  const { files, refused, where } = await filesInPlace(
    ctx,
    place,
    (file) => file.display_name === name && uploadedPublished(file) === false,
  );
  if (refused) {
    throw new Error(
      `${visible(ref)} was not uploaded: Canvas would not list the files of ` +
        `${where} (${refused.message}), so nothing says whether somebody ` +
        'locked a file of that name there, and the upload would open it to ' +
        'students. Run the command again.',
      { cause: refused },
    );
  }
  const [found] = files;
  if (!found) {
    await openInPlace(ctx, ref, place);
    return null;
  }
  if (rowsOn(ctx.state, found.id).length === 0) {
    ctx.foundLocked.add(String(found.id));
    ctx.inTheWay.set(ref, { ...found });
  }
  return found;
}

/**
 * Note the open file that is in the place of a binary and that the state knows
 * nothing of, if there is one. The upload goes over it, and whoever put it there
 * is not asked, so the report names it.
 *
 * From the list that was read for the lock. Only where that is the list of the
 * course and a file of this name is somewhere in it does it take a request, for
 * which folder that is, once for each folder. What Canvas will not say costs a
 * line in the report and no upload.
 */
async function openInPlace(ctx, ref, place) {
  const name = path.posix.basename(ref);
  const isTheirs = (file) =>
    file.display_name === name &&
    uploadedPublished(file) === true &&
    !ctx.knownAtStart.has(String(file.id)) &&
    rowsOn(ctx.state, file.id).length === 0;
  try {
    const { files = [] } = await filesInPlace(ctx, place, isTheirs);
    if (files.length > 0) ctx.inTheWay.set(ref, { ...files[0] });
  } catch (err) {
    ctx.log.verbose(
      `What is in the place of ${visible(ref)} on Canvas could not be read (${err.message}).`,
    );
  }
}

/**
 * What became of the file in the place of a binary that no row named
 * (`inTheWay`), once the binary is there: its contents went over the file, which
 * gives that another id on Canvas, or the file had them already. A preview sends
 * nothing, and knows of an open file only how large it is (`maybe`); a locked one
 * it plays through both ways (`hasBytes`).
 *
 * @param {object} ctx
 * @param {{ref: string, itemPath: string, file: object, size: number,
 *   isItem?: boolean}} sent - `isItem` when a file item sent it, not a page.
 */
function noteNamesake(ctx, { ref, itemPath, file, size, isItem = false }) {
  const was = ctx.inTheWay.get(ref);
  if (!was) return;
  ctx.inTheWay.delete(ref);
  if (ctx.knownAtStart.has(String(was.id))) return;
  const wasClosed = uploadedPublished(was) === false;
  const isOver = String(file.id) !== String(was.id);
  // The file of an upload whose answer was lost, which the run locked and named.
  if (!isOver && ctx.lockedAgain.has(String(was.id))) return;
  const mayBeSame =
    ctx.rehearses && !wasClosed && Number(was.size) === Number(size);
  ctx.namesakes.set(ref, {
    was: was.id,
    wasClosed,
    itemPath,
    isItem,
    wentOver: isOver && (mayBeSame ? 'maybe' : true),
  });
}

/**
 * Have the report name each file of `noteNamesake`: in the line about its lock
 * where there is one, and in a list of its own otherwise. That is for a file that
 * was open, for a locked one that an unpublished file item is on now, which
 * closes it anyway, and for one that only a page shows that students cannot see.
 * A file that had the contents of here is named only for its lock.
 */
function nameNamesakes(ctx) {
  for (const [ref, namesake] of ctx.namesakes) {
    const { was, wasClosed, isItem, wentOver } = namesake;
    const { file } = ctx.uploads.get(ref) ?? {};
    if (!file) continue;
    const isOn = ([at, row]) =>
      String(row.canvas_id) === String(file.id) && binaryRefOf(ctx, at) === ref;
    const [itemPath = namesake.itemPath] =
      (isItem && fileItemRows(ctx.state).find(isOn)) || [];
    const told = ctx.leftLocked.find((each) => each.ref === ref);
    const isClosed =
      uploadedPublished(file) === false && !ctx.published.has(String(file.id));
    if (wasClosed && told) {
      if (wentOver) Object.assign(told, { wentOver, was });
    } else if (wentOver || isClosed) {
      ctx.wentOver.push({
        ref,
        fileId: file.id,
        was,
        itemPath,
        wentOver,
        ...(isClosed && { closed: wasClosed ? 'stays' : 'now' }),
      });
    }
  }
}

/** The binary went over a file of `foundLocked`, which can give it another id. */
function noteFoundOver(ctx, before, result) {
  if (!ctx.foundLocked.has(String(before?.id))) return;
  ctx.foundLocked.add(String(result.id));
}

/** Where a binary goes: the folder with this id, or the one its path mirrors. */
const placeOf = (ref, folderId = null) =>
  folderId != null ? { folder_id: folderId } : { folder: canvasFolderFor(ref) };

/**
 * The files in the folder an upload goes to that `isMeant` holds for, as they
 * are before it, or why Canvas would not say.
 *
 * The question is about that folder, so the folder answers it: one request to
 * find it by its path, and its list. A folder that is not on Canvas yet holds no
 * file and has no list. Each folder is asked once a run.
 *
 * The first page of the course's list goes before that. Where it is all there
 * is, a course of up to a hundred files, it has answered for every folder in
 * the one request. Where it is not, it says how many pages there are, and the
 * run reads on where that takes no more requests than the folders it is still to
 * ask (`foldersToAsk`): a first push into forty new modules of a course with
 * three thousand files.
 *
 * @param {object} ctx
 * @param {{folder_id?: string|number, folder?: string}} place - The folder, by
 *   its id or its path.
 * @param {(file: object) => boolean} isMeant
 * @returns {Promise<{files?: object[], refused?: Error, where?: string}>} With a
 *   refusal, `where` is what Canvas would not list.
 */
async function filesInPlace(ctx, place, isMeant) {
  const { files: all, refused } = await courseFilesOf(ctx, (pages) => {
    const folders = foldersToAsk(ctx);
    // Two requests a folder. Without a number, as for unused files.
    return pages === null ? folders > ASKED_EACH : pages - 1 <= 2 * folders;
  });
  if (refused) return { refused, where: 'the course' };
  if (all) {
    const meant = all.filter(isMeant);
    // Nothing of that name anywhere, so which folder it is does not matter.
    if (meant.length === 0) return { files: [] };
    const id = await folderIdOf(ctx, place);
    return { files: meant.filter((file) => String(file.folder_id) === id) };
  }
  if (ctx.absentFolders.has(place.folder)) return { files: [] };
  let id;
  try {
    id = await folderIdOf(ctx, place);
  } catch (err) {
    return { refused: err, where: 'that folder' };
  }
  if (id === null) {
    ctx.absentFolders.add(place.folder);
    return { files: [] };
  }
  if (!ctx.folderFiles.has(id)) {
    try {
      const files = await ctx.canvas.listFiles(ctx.courseId, id);
      ctx.folderFiles.set(id, { files });
    } catch (err) {
      ctx.folderFiles.set(id, { refused: err, where: 'that folder' });
    }
  }
  const { files, ...no } = ctx.folderFiles.get(id);
  return files ? { files: files.filter(isMeant) } : no;
}

/** The id of the folder at a place (`filesInPlace`), or null: none is there. */
async function folderIdOf(ctx, place) {
  const id = place.folder_id ?? (await folderIdFor(ctx, place.folder));
  return id == null ? null : String(id);
}

/** Whether this run has the files in a place already, without another request. */
function knowsPlace(ctx, { folder_id: id, folder }) {
  const known = id ?? ctx.canvasFolders.get(folder);
  return (
    ctx.courseFiles?.files != null ||
    ctx.absentFolders.has(folder) ||
    (known != null && ctx.folderFiles.get(String(known))?.files != null)
  );
}

/**
 * In how many folders this run may still ask what is there (`filesInPlace`): of
 * the binaries that a page here shows and no row knows, of the file items that go
 * to such a binary, and of the uploads that got no answer. Rather too many than
 * too few: with too many the run reads the list of the course, as it did before
 * it asked a folder at all.
 */
function foldersToAsk(ctx) {
  const folders = new Set();
  const add = (ref) => {
    if (ref != null && !ctx.state.files?.[ref]) {
      folders.add(canvasFolderFor(ref));
    }
  };
  for (const ref of ctx.linked.keys()) add(ref);
  for (const action of ctx.plan.actions ?? []) {
    const { type, canvasType, itemPath, moduleItemId, place } = action;
    if (place) folders.add(place.folder ?? String(place.folder_id));
    if (!/^(?:create|update)-canvas-item$/.test(type)) continue;
    if (canvasType !== 'file') continue;
    const ref = binaryRefOf(ctx, itemPath);
    const { content } = ctx.canvasContent.get(String(moduleItemId)) ?? {};
    if (ref != null && !isCalled(ctx, ref, content)) add(ref);
  }
  return folders.size;
}

/**
 * The files of the course as Canvas lists them, or its refusal: once a run. With
 * `goOn` (`listFiles`) also neither, where the run did not read them all.
 */
async function courseFilesOf(ctx, goOn) {
  if (ctx.courseFiles === null) {
    try {
      const files = await ctx.canvas.listFiles(ctx.courseId, null, { goOn });
      ctx.courseFiles = files === null ? {} : { files };
    } catch (err) {
      ctx.courseFiles = { refused: err };
    }
  }
  return ctx.courseFiles;
}

/**
 * Whether a file was locked before an upload that kept its id: as the file a
 * row named answered a moment before, or the list of the course's files gave it
 * (`lockedInPlace`), or as the gather read it behind a file item Canvas listed.
 * Where it could not read the file, the publish state of that item is the same
 * lock.
 */
function lockedBefore(ctx, previous, result) {
  const isIt = (id) => String(id) === String(result.id);
  if (previous && isIt(previous.id)) {
    return uploadedPublished(previous) === false;
  }
  for (const { item, content } of ctx.canvasContent.values()) {
    if (!item || item.type !== 'File' || !isIt(item.content_id)) continue;
    if (ctx.goneItems.has(String(item.id))) continue;
    const open = uploadedPublished(content) ?? normaliseBoolean(item.published);
    if (open === false) return true;
  }
  return false;
}

/**
 * Keep a locked file locked through an upload, for a page that embeds the
 * binary and for a file item that wraps it alike: an upload never changes the
 * lock of a file.
 *
 * Other bytes replace the file under a new id and take its lock along. The same
 * bytes keep the id, and Canvas unlocks the file, whatever locked it (measured
 * on 25 December 2026). They are the same bytes whenever the state knows less
 * than Canvas holds: after a run that was interrupted, with a row that is gone,
 * and when a file item sent them in an earlier run for its own module alone
 * (`sentAlready` knows one run). They are as well when a new file item wraps a
 * file a page already embeds. The file items on the file read as published from
 * then on, the next sync takes that for somebody's doing in Canvas, and writes
 * `published: true` here.
 *
 * So the next request locks the file again, and the end of the run looks at it
 * as at any locked file (`unlockEmbeddedFiles`). In between, students can open
 * it. That goes for a file no file item is on as well: somebody locked it, and
 * an upload is not to undo that. A module item made on it afterwards reads as
 * unpublished by itself, and one whose file says `published: true` is then
 * published, which is the author's word and not the upload's. The date the
 * upload moved goes into the rows of the file items (`recordFileFacts`), locked
 * or not, or each would read as changed on Canvas.
 *
 * It takes knowing that the file was locked (`lockedBefore`).
 *
 * Until the lock is back, the rows of those file items say published, which is
 * what Canvas then may have: `keepUnpublished` does the same, for the same
 * reason. A run that stops there leaves a state the next run reads as still to
 * unpublish. Not so the row of an item that is to be published (`publishing`):
 * that one is still to publish, and would read as unpublished in Canvas.
 *
 * No row says anything of a lock that somebody set, so the state has the file
 * itself (`markLock`), from before the upload. When Canvas refuses the lock, the
 * next run that writes to Canvas sets it (`lockAgain`), whatever it is for.
 *
 * @param {object} ctx
 * @param {string} ref - The path of the binary, for the words of a failure.
 * @param {object|null} previous - The file Canvas had, read before the upload.
 * @param {object} [options]
 * @param {string|null} [options.publishing] - The file item the upload is for,
 *   when it is to be published.
 * @param {string|number|null} [options.previousId] - The id the state has for
 *   the file, for when Canvas would not return it.
 * @param {boolean} [options.copied] - Whether the upload makes a second file,
 *   which takes the lock of the first (`previous`).
 * @param {boolean} [options.over] - Whether it goes over `previous`. Beside it,
 *   that file stays as it is, and so do the rows on it.
 * @returns {(result: object) => Promise<object>} Takes the answer to the
 *   upload, and gives the file as it is afterwards.
 */
function keepLocked(
  ctx,
  ref,
  previous,
  { publishing = null, previousId = null, copied = false, over: isOver } = {},
) {
  const rows =
    isOver && uploadedPublished(previous) === false
      ? fileItemRows(ctx.state)
          .filter(
            ([itemPath, row]) =>
              itemPath !== publishing &&
              String(row.canvas_id) === String(previous.id) &&
              row.published === false,
          )
          .map(([itemPath]) => itemPath)
      : [];
  for (const itemPath of rows) recordHalfway(ctx, itemPath);
  // What a row recorded does not matter here: a run that dies after the upload
  // leaves a file that reads as published, and one without a recorded state
  // would take that over. A copy goes up beside the file, which keeps its lock.
  const over = previous ?? {
    id: previousId,
    display_name: path.posix.basename(ref),
  };
  const closed =
    over.id != null && !copied && lockedBefore(ctx, previous, { id: over.id });
  if (closed) {
    markLock(ctx, over);
    ctx.uploading.add(String(over.id));
    ctx.save(ctx.state);
  }
  return async (result) => {
    let file = result;
    if (closed) ctx.uploading.delete(String(over.id));
    // The same bytes: the file is the one it was, with another date.
    if (previous && String(previous.id) === String(result.id)) {
      recordFileFacts(ctx, result.id, result);
    }
    if (
      uploadedPublished(result) === true &&
      (lockedBefore(ctx, previous, result) ||
        ctx.state.pending_locks?.[String(result.id)] !== undefined ||
        (copied && uploadedPublished(previous) === false))
    ) {
      const failed = (why, cause) =>
        new Error(
          `${visible(ref)} went up again, and Canvas unlocked file ${result.id} for ` +
            `it and ${why}. Students can open it, and it was locked: by an ` +
            'unpublished file item, or by somebody in Canvas. The next ' +
            '`push` or `sync` locks it; until then, lock it in the Files ' +
            'area of the course.',
          { cause },
        );
      markLock(ctx, result);
      ctx.save(ctx.state);
      try {
        file = await ctx.canvas.lockFile(result.id);
      } catch (err) {
        throw failed(`would not lock it again (${err.message})`, err);
      }
      if (uploadedPublished(file) !== false) {
        throw failed('answered the request to lock it without doing so');
      }
    }
    for (const itemPath of rows) recordUnpublished(ctx, itemPath);
    if (closed) forgetLock(ctx, over.id);
    forgetLock(ctx, result.id);
    return file;
  };
}

/** Have the state say that a file is to be locked, until it is. */
function markLock(ctx, file) {
  ctx.published.delete(String(file.id));
  ctx.state.pending_locks = {
    ...ctx.state.pending_locks,
    [String(file.id)]: file.display_name ?? '',
  };
}

/** The file is locked, or the author published a file item on it. */
function forgetLock(ctx, id) {
  const pending = ctx.state.pending_locks;
  if (!pending) return;
  delete pending[String(id)];
  if (Object.keys(pending).length === 0) delete ctx.state.pending_locks;
}

/**
 * Have the state say that the run is to judge the lock of a file, from before it
 * takes the unpublished file item off that had closed it until the end of the
 * run, which opens the file or finds that it stays closed (`settleUnlocks`).
 * In between, the row that says whose lock it is goes to another file or goes
 * altogether: a run that was cut off left the file closed and nothing that said
 * so. With the date the file has now, by which a later run knows that nobody
 * touched the lock since (`planPendingUnlocks` in `lib/sync/plan.js`). The
 * delete of a module item does not move that date.
 *
 * Nothing for a file that is open, nor for one that no page here shows by a row
 * or by its name, which stays closed either way: each mark is a request in the
 * runs after it. A `pull` takes no item off a file on Canvas.
 */
function markUnlock(ctx, id, file) {
  if (!ctx.writesCanvas || id == null) return;
  if (uploadedPublished(file) === true) return;
  const ids = [id, ...earlierIdsOf(ctx.state, id), file?.id].map(String);
  const isShown = [...ctx.shownBy.keys(), ...ctx.hiddenBy.keys()].some(
    (ref) =>
      ids.includes(String(ctx.state.files?.[ref]?.canvas_file_id)) ||
      isCalled(ctx, ref, file),
  );
  if (!isShown) return;
  const { updated_at: date } = file ?? {};
  ctx.state.pending_unlocks = {
    ...ctx.state.pending_unlocks,
    [String(file?.id ?? id)]: {
      name: file?.display_name ?? '',
      ...(date && { updated_at: date }),
    },
  };
}

/**
 * Have the marks of a file that the run could not open say the date the file has
 * now, and answer whether a later run can go by them. The run judged the lock at
 * its end, so that is the date from which nobody is to have touched it. A mark
 * made for an item that was gone on Canvas has none until then, since the run
 * reads such a file only at its end, and one without a date is never opened
 * (`planPendingUnlocks` in `lib/sync/plan.js`). So where Canvas would not give
 * the file either, no later run opens it, and the report is to say that.
 */
function redate(ctx, ids, file) {
  const marks = ctx.state.pending_unlocks ?? {};
  const date = file?.updated_at;
  let dated = false;
  for (const id of [...ids].map(String)) {
    if (!marks[id]) continue;
    if (date && String(file.id) === id) marks[id].updated_at = date;
    dated ||= marks[id].updated_at != null;
  }
  return dated;
}

/** The mark of one file is no use any more. */
function forgetUnlock(ctx, id) {
  const pending = ctx.state.pending_unlocks;
  if (!pending) return;
  delete pending[String(id)];
  if (Object.keys(pending).length === 0) delete ctx.state.pending_unlocks;
}

/**
 * Take the marks of `markUnlock` away at the end of a run that judged them, but
 * for a file it was to open and could not (`stillToUnlock`), and one whose old
 * module item Canvas would not delete (`left_item`), which still closes it.
 */
function settleUnlocks(ctx) {
  if (!ctx.writesCanvas) return;
  const waiting = fileItemRows(ctx.state)
    .filter(([, row]) => row.left_item != null)
    .map(([, row]) => ctx.canvasContent.get(String(row.left_item))?.item)
    .map((item) => String(item?.content_id));
  for (const id of Object.keys(ctx.state.pending_unlocks ?? {})) {
    if (ctx.stillToUnlock.has(id) || waiting.includes(id)) continue;
    forgetUnlock(ctx, id);
  }
}

/** What stands in for the answer to an upload that is still to be sent. */
const NOT_UP_YET = { id: 'not up yet' };

/**
 * Send a file that is new on Canvas and that the run locks in the request after
 * its upload, for an unpublished file item here.
 *
 * Canvas opens a new upload to students, and the lock needs the id of the file,
 * which only the answer to the upload gives. When that answer is lost, or the
 * run ends before it, the file is there, open, and no row knows it. So the state
 * has its place from before the upload (`unanswered_uploads`): the name and the
 * folder it was sent to, which is all that is known of it. The next run that
 * writes to Canvas looks there (`lockUnanswered`). The mark goes when the answer
 * is in: from then on the file has an id, and `markLock` speaks for it.
 *
 * Not for bytes that go over a file that is there: what that file was before the
 * upload it still is when the answer is lost, open or locked.
 *
 * @param {object} ctx
 * @param {string} ref - The path of the binary.
 * @param {object} sending
 * @param {{parentFolderId?: any, parentFolderPath?: string}} sending.folder -
 *   Where the upload goes, as `uploadFile` takes it.
 * @param {string} sending.hash - The hash of its bytes, which tells the file
 *   from another one there (`keepUnanswered`).
 * @param {() => Promise<object>} upload - Sends it.
 */
async function uploadToClose(ctx, ref, { folder, hash }, upload) {
  const place = {
    name: path.posix.basename(ref),
    ...(folder.parentFolderId != null
      ? { folder_id: folder.parentFolderId }
      : { folder: folder.parentFolderPath }),
    sha256: hash,
  };
  const marks = { ...ctx.state.unanswered_uploads };
  keepEarlierUpload(marks, ref, place);
  ctx.state.unanswered_uploads = { ...marks, [ref]: place };
  ctx.save(ctx.state);
  let result;
  try {
    result = await upload();
  } catch (err) {
    // What Canvas answered, or what this run refused, says more than this can.
    if (err instanceof CanvasApiError || err instanceof RefusalError) throw err;
    throw new Error(
      `${visible(ref)} went to Canvas for an unpublished file item and no answer ` +
        `came back (${shortReason(err)}). If the file is there, students can ` +
        'open it. The next `push` or `sync` looks for it and locks it, ' +
        'whatever module it is for; until then, look in the Files area of ' +
        'the course and lock it there.',
      { cause: err },
    );
  }
  forgetUpload(ctx, ref);
  return result;
}

/**
 * Keep the mark of an upload that went to another place than the one `ref` goes
 * to now, under a key of its own. A command renamed the binary or its module
 * since (`moveUploadMarks` in `lib/sync/state.js`), and this run could not lock
 * the file of that upload, or it would have no mark any more (`lockUnanswered`).
 * The new mark would go over it, and the answer to the new upload takes the
 * mark under `ref` away: the first file stayed open with nothing to say so.
 *
 * The key is the place the file went to, which is its path of then where the
 * mark has the folder by its name.
 */
function keepEarlierUpload(marks, ref, place) {
  const earlier = marks[ref];
  const differs = (one, other) =>
    one != null && other != null && String(one) !== String(other);
  const isElsewhere =
    earlier != null &&
    (earlier.name !== place.name ||
      differs(earlier.folder, place.folder) ||
      differs(earlier.folder_id, place.folder_id));
  if (!isElsewhere) return;
  const folder = earlier.folder ?? `folder ${earlier.folder_id}`;
  const went = path.posix.join(folder.replace(/^\/+/, ''), earlier.name);
  let key = went;
  for (let n = 2; marks[key] !== undefined; n += 1) key = `${went} (${n})`;
  marks[key] = earlier;
}

/**
 * Whether the upload a mark is of went to the place `file` now has. Not when a
 * command renamed the binary or its module in between (`moveUploadMarks` in
 * `lib/sync/state.js`): the bytes go to another place then, and the file of the
 * first upload stays where it was.
 */
function isSentTo(place, ref, file) {
  const isOne = (one, other) => one.normalize() === other.normalize();
  if (!isOne(place.name, path.posix.basename(ref))) return false;
  return place.folder_id != null
    ? String(place.folder_id) === String(file.folder_id ?? place.folder_id)
    : isOne(place.folder, canvasFolderFor(ref));
}

/**
 * Take away the mark of `uploadToClose`, and the key with the last of them. With
 * the file the bytes went to, only a mark of that place.
 */
function forgetUpload(ctx, ref, file = null) {
  const sent = ctx.state.unanswered_uploads;
  if (sent?.[ref] === undefined) return;
  if (file && !isSentTo(sent[ref], ref, file)) return;
  delete sent[ref];
  if (Object.keys(sent).length === 0) delete ctx.state.unanswered_uploads;
}

/**
 * Lock the file an earlier run sent for an unpublished file item without getting
 * an answer (`uploadToClose`), when it is there and open.
 *
 * It is known by its name and its folder alone, so the files in that folder are
 * asked for, as for a file somebody locked (`filesInPlace`). Nothing there means
 * that the upload never arrived, and a file that is locked is as it should be:
 * neither is reported. A file somebody put there under that name since is not
 * told from the one the upload left, and is locked with a line that says how to
 * open it: in doubt a file stays closed.
 */
async function lockUnanswered(ctx, action) {
  const { itemPath: ref, place } = action;
  const { files, refused, where } = await filesInPlace(
    ctx,
    place,
    (each) => each.display_name === place.name,
  );
  if (refused) {
    throw new Error(
      `${visible(ref)} may be open on Canvas: an earlier run sent it for an ` +
        'unpublished file item and got no answer, and Canvas would not list ' +
        `the files of ${where} now (${refused.message}). The next \`push\` ` +
        'or `sync` asks again; until then, look in the Files area of the ' +
        'course and lock it there.',
      { cause: refused },
    );
  }
  const [file] = files;
  if (!file) {
    forgetUpload(ctx, ref);
    return false;
  }
  if (uploadedPublished(file) === false) {
    await keepUnanswered(ctx, ref, place, file);
    return false;
  }
  const failed = (why, cause) =>
    new Error(
      `${visible(ref)} is open on Canvas as file ${file.id}. An earlier run sent it ` +
        'for an unpublished file item and got no answer to the upload, and ' +
        `Canvas ${why}. The next \`push\` or \`sync\` tries again; until ` +
        'then, lock it in the Files area of the course.',
      { cause },
    );
  let locked;
  try {
    locked = await ctx.canvas.lockFile(file.id);
  } catch (err) {
    throw failed(`would not lock it (${err.message})`, err);
  }
  if (uploadedPublished(locked) !== false) {
    throw failed('answered the request to lock it without doing so');
  }
  const before = { ...file };
  // What the run was told of the place is what the rest of it goes by
  // (`lockedInPlace`).
  Object.assign(file, locked);
  await keepUnanswered(ctx, ref, place, file);
  // For the report, which names the file by its id.
  for (const planned of ctx.plan.actions || []) {
    if (planned.type === action.type && planned.place === place) {
      planned.canvasFileId = file.id;
    }
  }
  ctx.lockedAgain.set(String(file.id), before);
  return true;
}

/**
 * Take the mark of an upload without an answer away once its file is locked, and
 * keep what is known of the file where the binary goes to another place by now:
 * a command renamed it or its module since, or it is not here any more. The
 * bytes went up beside that file then, and no row knew of it.
 *
 * With the bytes that were sent it is the file of this course, so the binary
 * takes it in this run (`earlierUpload`), as it would have been on it had the
 * answer come: a rename here moves no file on Canvas. Otherwise it is a file that
 * an item left (`left_files`): the next run lists it and a prune deletes it.
 * Whether it has them takes a download, in the run that finds the file only.
 *
 * With other bytes it can be somebody else's, and so it can after a run of an
 * earlier release, whose mark has no hash. It is locked and named, no more.
 */
async function keepUnanswered(ctx, ref, place, file) {
  forgetUpload(ctx, ref);
  const isHere =
    assetStatus(
      ctx.courseDir,
      openable(ctx.courseDir, absolutePath(ctx, ref)),
    ) === 'ok';
  if (place.sha256 == null || (isHere && isSentTo(place, ref, file))) return;
  if (fileStillReferenced(ctx, file.id)) return;
  if (!(await hasBytes(ctx, file, place.sha256))) return;
  ctx.earlierUploads.set(ref, { file, hash: place.sha256 });
  ctx.state.left_files = {
    ...ctx.state.left_files,
    [String(file.id)]: {
      name: file.display_name,
      ...(file.folder_id != null && { folder_id: file.folder_id }),
      closed: true,
    },
  };
}

/** Whether a file on Canvas has the bytes of this hash, which takes a download. */
async function hasBytes(ctx, file, hash) {
  // The download is the run's. A preview goes by both answers, unless the file
  // is one that it took itself to have sent.
  if (ctx.rehearses) {
    const sentFrom = ctx.canvas.sentFrom(file.id);
    if (sentFrom) return ctx.hashFile(sentFrom) === hash;
    // Nor can the run download one that it deleted, which a list from before
    // the delete still has.
    if (ctx.canvas.isDeleted(file.id)) return false;
    ctx.rehearses.compares = true;
    return ctx.rehearses.sameBytes;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-compare-'));
  const copy = path.join(dir, 'file');
  try {
    await downloadFile(file.id, copy, { url: file.url });
    return hashAssetFile(copy) === hash;
  } catch (err) {
    ctx.log.verbose(
      `Canvas file ${file.id} could not be compared (${err.message}).`,
    );
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * A locked file the upload would go over, when it has these bytes already, or
 * null. Canvas opens a file for the same bytes, so students could open it until
 * the lock was back a request later (0.663 seconds in the live check of 27
 * December 2026). Nothing in the state may say what is in it: somebody put it
 * there, or the row went with a file item that is gone.
 *
 * Asked by a download, and of a file of the same size alone. Other bytes take
 * the lock along by themselves, and an open file is as open with them.
 */
async function lockedWith(ctx, file, { hash, size }) {
  if (uploadedPublished(file) !== false || Number(file.size) !== size) {
    return null;
  }
  return (await hasBytes(ctx, file, hash)) ? file : null;
}

/**
 * The file that an earlier run sent these bytes to without getting an answer, or
 * null. This run found it and locked it (`keepUnanswered`).
 */
function earlierUpload(ctx, ref, hash) {
  const { file, hash: sent } = ctx.earlierUploads.get(ref) ?? {};
  return file && sent === hash && isCalled(ctx, ref, file) ? file : null;
}

/**
 * Lock a file that an earlier run left open, because Canvas refused the lock
 * after an upload or because the run ended in between (`keepLocked`,
 * `lockUploaded`).
 *
 * Canvas is asked first. The author may have locked it by hand, as the message
 * of that run says, and then there is nothing to do and nothing to report. A
 * file that is gone has no lock. One that somebody replaced since is closed as
 * well: the replacement took over that it was open, and nobody opened it.
 */
async function lockAgain(ctx, action) {
  if (action.place) return lockUnanswered(ctx, action);
  const { itemPath: ref, canvasFileId: id } = action;
  let file;
  try {
    file = await ctx.canvas.getFile(id);
  } catch (err) {
    if (!isNotFound(err)) throw err;
    forgetLock(ctx, id);
    return false;
  }
  if (uploadedPublished(file) === false) {
    forgetLock(ctx, id);
    return false;
  }
  const failed = (why, cause) =>
    new Error(
      `${visible(ref)} is open on Canvas as file ${file.id}. An earlier run was to ` +
        `lock it after an upload, and Canvas ${why}. The next \`push\` or ` +
        '`sync` tries again; until then, lock it in the Files area of the ' +
        'course.',
      { cause },
    );
  let locked;
  try {
    locked = await ctx.canvas.lockFile(file.id);
  } catch (err) {
    throw failed(`would not lock it now either (${err.message})`, err);
  }
  if (uploadedPublished(locked) !== false) {
    throw failed('answered the request to lock it without doing so');
  }
  forgetLock(ctx, id);
  ctx.lockedAgain.set(String(id), file);
  // Due to an unpublished item here whose own upload was the last thing that run
  // did, so the lock is the item's (`noteFoundLock`), also when the item says
  // `published: true` by now (`lockStays`).
  for (const [itemPath, row] of fileItemRows(ctx.state)) {
    if (String(row.next_file) !== String(id) || row.lock_found) continue;
    const says = saysHere(ctx, itemPath);
    if (says === false) ctx.lockedForItems.add(String(id));
    if (says === true && row.published === false) ctx.ownLate.add(itemPath);
  }
  return true;
}

/** Have a row say published for as long as an upload may have its file open. */
function recordHalfway(ctx, itemPath) {
  getItem(ctx.state, itemPath).entry.published = true;
  ctx.halfway.add(itemPath);
}

function recordUnpublished(ctx, itemPath) {
  getItem(ctx.state, itemPath).entry.published = false;
  ctx.halfway.delete(itemPath);
}

/**
 * Put right the rows that a failed action left halfway (`recordHalfway`).
 *
 * Mostly the upload is what failed, and the file is as it was. Canvas is asked,
 * because it can have taken the upload and failed after it: a row says
 * unpublished again only when the file it names is locked. Left at published,
 * the row of a file that nothing opened stayed wrong until a later run came
 * round to the item. Where Canvas does not answer it does stay so, and the next
 * run settles it. The mark of a file whose upload failed (`markLock`) goes the
 * same way.
 */
async function settleHalfway(ctx) {
  const rows = [...ctx.halfway]
    .map((itemPath) => [itemPath, getItem(ctx.state, itemPath)?.entry])
    .filter(([, row]) => row);
  ctx.halfway.clear();
  const uploading = [...ctx.uploading];
  ctx.uploading.clear();
  const ids = rows.map(([, row]) => String(row.canvas_id));
  for (const id of new Set([...ids, ...uploading])) {
    try {
      const file = await ctx.canvas.getFile(id);
      if (uploadedPublished(file) !== false) continue;
      forgetLock(ctx, id);
    } catch (err) {
      ctx.log.verbose(`Canvas file ${id} could not be read (${err.message}).`);
      continue;
    }
    for (const [itemPath, row] of rows) {
      if (String(row.canvas_id) === id) recordUnpublished(ctx, itemPath);
    }
  }
}

/**
 * What to say about the addresses in a page that mean nothing on Canvas, or
 * null when there are none. Most start from the root of the website, go through
 * `@site/` or say `pathname:`: the files behind them are in `static/`, which is
 * no part of what a push sends. The others name a file on the author's own
 * computer. Each goes to Canvas as it is written. An address of Canvas itself
 * (`/courses/…`) is none of these, and neither is the home page, which has a line
 * of its own (`siteOnlyMessages`).
 *
 * A player, a frame and a `<source>` are named by their tag, as the address in
 * one is no image and no link. No push sends the file of a player or a frame,
 * whatever its address, so what to do about it is another thing.
 */
function siteAddressWarning(raw) {
  const scannable = maskCodeRegions(raw);
  const found = [
    ...linksIn(raw),
    ...[PICTURED, PLAYED].flatMap((tags) =>
      htmlAddresses(scannable, tags).map(({ element, address }) => ({
        address,
        image: true,
        element,
        isSent: tags[element] === SENT[element],
      })),
    ),
  ];
  const onSite = siteLinksAmong(found).filter(
    ({ address }) => pathOf(address) !== '/' && !/^\/courses\//.test(address),
  );
  const withScheme = found.flatMap((each) =>
    schemeLinksAmong([each]).map(({ onSite }) => ({ ...each, onSite })),
  );
  const all = [...onSite, ...withScheme];
  if (all.length === 0) return null;

  const dead = [];
  const say = (entries, one, many) => {
    const named = new Set(entries.map(({ address }) => address));
    if (named.size === 0) return;
    dead.push(
      `${named.size === 1 ? one : many}: ${visible([...named].join(', '))}`,
    );
  };
  const plain = all.filter(({ element }) => !element);
  say(
    plain.filter(({ image }) => image),
    'an image that will not show',
    'images that will not show',
  );
  say(
    plain.filter(({ image }) => !image),
    'a link that leads nowhere',
    'links that lead nowhere',
  );
  const tags = [...new Set(all.flatMap(({ element }) => element ?? []))];
  for (const tag of tags) {
    say(
      all.filter(({ element }) => element === tag),
      `an address in \`<${tag}>\` that leads nowhere`,
      `addresses in \`<${tag}>\` that lead nowhere`,
    );
  }

  const said = [`on Canvas this page has ${dead.join('; ')}.`];
  if (onSite.length > 0 || withScheme.some((link) => link.onSite)) {
    said.push(
      'An address from the root of the website works there alone: a push ' +
        'sends the files of course/ only.',
    );
  }
  if (withScheme.some((link) => !link.onSite)) {
    said.push(
      'An address that starts with file: is on your own computer, where ' +
        'nobody else can open it.',
    );
  }
  const isBrought = ({ isSent }) => isSent !== false;
  if (all.some(isBrought)) {
    said.push(
      siteAddressAdvice(onSite.filter(isBrought), withScheme.filter(isBrought)),
    );
  }
  const unsent = tags.filter((tag) =>
    all.some(({ element, isSent }) => element === tag && !isSent),
  );
  if (unsent.length > 0) {
    said.push(
      `The file of ${unsent.map((tag) => `\`<${tag}>\``).join(' and ')} is not ` +
        'sent from a _files/ folder either: give its full address ' +
        '(https://…), or link to the file.',
    );
  }
  return said.join(' ');
}

/**
 * A markdown item as the HTML Canvas should hold, with its internal links
 * resolved against what the state knows so far.
 *
 * `unresolved` has the paths of other items it links to that this run has not
 * created yet, or is null. The caller notes it and comes back at the end — the
 * same second pass push has always made, and it has to re-record the
 * fingerprint when it does, or the second write reads as a Canvas-side change
 * forever after. A link to what only the website has a page for is none:
 * nothing will answer it.
 */
function renderForCanvas(ctx, itemPath, raw) {
  const { relativeToCanvas } = ctx.linkMaps();
  let unresolved = null;
  const warnOnce = (message) => {
    if (ctx.linkWarnings.has(message)) return;
    ctx.linkWarnings.add(message);
    ctx.log.warn(message);
  };
  const onSite = siteAddressWarning(raw);
  if (onSite) warnOnce(`  [${ctx.tag}] ${visible(itemPath)}: ${onSite}`);
  const toSite = {};
  const linkResolver = (href) => {
    const { resolved, wasInternal, unlinkable } = resolveRelativeLink(
      href,
      itemPath,
      relativeToCanvas,
      ctx.courseId,
    );
    const kind = siteOnlyKind(ctx.courseDir, itemPath, href);
    if (kind) (toSite[kind] ??= new Set()).add(href);
    // What only the website has a page for gets no item in this run or any
    // other, so a second write of this page would send the same again.
    else if (wasInternal) {
      const from = path.posix.dirname(itemPath);
      (unresolved ??= new Set()).add(path.posix.join(from, pathOf(href)));
    }
    if (unlinkable) {
      warnOnce(
        `  [${ctx.tag}] ${visible(itemPath)} links to ${visible(href)}, a ${unlinkable} item, which ` +
          'has no Canvas address a link can point at; the link was left as ' +
          'written.',
      );
    }
    return resolved;
  };
  const fileResolver = buildFileResolver(itemPath, ctx.state);
  const html = markdownToHtml(raw, {
    iconUrls: ctx.iconUrls,
    alertTitles: ctx.labels.alerts,
    linkResolver,
    fileResolver,
  });
  for (const message of siteOnlyMessages(toSite)) {
    warnOnce(`  [${ctx.tag}] ${visible(`${itemPath}: ${message}`)}`);
  }
  return { html, unresolved };
}

/**
 * Push a page, assignment or discussion's content and hand back what Canvas
 * stored, which is what the fingerprint is taken from.
 *
 * The response and not the request: Canvas rewrites markup it is handed, so
 * hashing what was sent would leave a baseline no later read ever matches, and
 * every sync after this one would report a remote change nobody made.
 */
async function writeContent(ctx, action, { canvasId, raw: given }) {
  const strategy = CONTENT_STRATEGIES[action.canvasType];
  const itemPath = action.itemPath;
  // One read, for the HTML sent and the frontmatter alike, and the same text
  // the row's `local_hash` is then built from (`sentHashOf`).
  const raw = given ?? fs.readFileSync(absolutePath(ctx, itemPath), 'utf8');
  const frontmatter = frontmatterOfText(raw);

  await uploadEmbeddedFiles(ctx, itemPath, raw);
  const { html, unresolved } = renderForCanvas(ctx, itemPath, raw);
  const opts = strategy.buildOpts(action.title, html, frontmatter);
  // An update says nothing about the publish state, which has an action of its
  // own. An object made again gets the one it had.
  const published = action.leavePublished
    ? undefined
    : (action.publishedOnCanvas ?? action.published);
  const createOpts = published == null ? opts : { ...opts, published };

  let result;
  let madeAgain = false;
  if (canvasId != null) {
    try {
      result = await strategy.update(ctx.courseId, canvasId, opts);
    } catch (err) {
      if (!isNotFound(err)) throw err;
      ctx.log.warn(
        `  [${ctx.tag}] ${strategy.label} ${canvasId} is gone from Canvas; creating it again.`,
      );
      result = await createObject(ctx, action, createOpts);
      madeAgain = true;
    }
  } else {
    result = await createObject(ctx, action, createOpts);
  }
  ctx.sentItems.add(itemPath);

  return {
    result,
    raw,
    frontmatter,
    unresolved,
    canvasId: strategy.extractId(result),
    pageUrl: strategy.extractSlug ? strategy.extractSlug(result) : null,
    madeAgain,
  };
}

/**
 * Make a page, an assignment or a discussion on Canvas, with a mark in the sync
 * state from before the request until its answer (`unanswered_creates`). Nothing
 * here has an id for what a create makes that gets no answer, and no module shows
 * it, so the mark is how the next run knows that it may be there and which one it
 * is (`lostObject` in `lib/sync/plan.js`).
 *
 * Not for an item whose row has an object already, one that is gone from Canvas:
 * the next run finds that one gone again and makes it again.
 */
async function createObject(ctx, action, opts) {
  const { create } = CONTENT_STRATEGIES[action.canvasType];
  const row = getItem(ctx.state, action.itemPath)?.entry;
  if ((row?.canvas_id ?? row?.page_url) != null) {
    return create(ctx.courseId, opts);
  }
  await markCreate(ctx, action);
  try {
    return await create(ctx.courseId, opts);
  } catch (err) {
    // Canvas made nothing.
    if (!mayBeThere(err)) forgetUnansweredCreate(ctx, action.itemPath);
    throw err;
  }
}

/** The mark of `createObject`, saved. */
async function markCreate(ctx, { itemPath, canvasType, title }) {
  const listed = await ctx.listObjects?.(canvasType);
  const name = String(title).trim();
  ctx.state.unanswered_creates = {
    ...ctx.state.unanswered_creates,
    [itemPath]: {
      type: canvasType,
      title: name,
      // Without the list nothing tells what comes of the create from what was
      // there, and the next run takes up neither.
      ...(listed &&
        listed.unreadable == null && {
          seen: listed.objects
            .filter((object) => String(object.title ?? '').trim() === name)
            .map(({ id }) => id),
        }),
    },
  };
  ctx.save(ctx.state);
}

/** An address from the root of the site, as Canvas stores it: with its host. */
const withHost = (html, origin) =>
  origin
    ? html.replace(/(\s(?:href|src)=")(?=\/(?!\/))/g, `$1${origin}`)
    : html;

/**
 * Say of each page, assignment and discussion that Canvas has otherwise than the
 * sync state says whether it has what a push of the file here would send:
 * `holdsLocalHash`, with the hash of that file, on the gathered item, and
 * `hasLinksToCome` where a link in it has no Canvas address yet.
 *
 * A run can die once Canvas has carried out the write of a page and before the
 * state is saved. The page then reads as changed on Canvas, and only what is in
 * it says that nobody but that run changed it. The planner decides what follows
 * (`isAlreadySent` in `lib/sync/plan.js`) and reads no file, so this is asked
 * before it: with the file as it is here, what the gather read and the ids in
 * the state. It asks Canvas nothing.
 *
 * What is compared is what a push changes: the item as Canvas has it beside the
 * same with the fields of the request over it. The bodies go by their markdown,
 * as they do for `canvas_markdown_hash` (`canvasMarkdown` in
 * `lib/sync/fingerprint.js`), because Canvas writes a body its own way.
 *
 * An item that somebody gave another title or another setting in Canvas has not
 * what a push would send. Where its text is the text of the file all the same,
 * it gets `holdsLocalText` (`holdsTextHere`): a pull of it then writes what
 * changed and leaves the text here alone.
 *
 * @param {{local: object, canvas: object}} gathered - Its items get the field.
 * @param {object} options - As for `applyPlan`: the course and its state.
 */
function noteAlreadySent({ local, canvas }, options) {
  const files = new Map(
    local.modules.flatMap(({ items }) =>
      items.map((item) => [item.itemPath, item]),
    ),
  );
  const rows = new Map(
    Object.values(options.state?.modules ?? {})
      .flatMap(({ items }) => Object.entries(items ?? {}))
      .filter(([, row]) => row.module_item_id != null)
      .map(([itemPath, row]) => [
        String(row.module_item_id),
        { row, file: files.get(itemPath) },
      ]),
  );
  let ctx;
  for (const gathered of canvas.modules.flatMap(({ items }) => items ?? [])) {
    const id = String(gathered.moduleItemId);
    const { row, file } = rows.get(id) ?? {};
    const { item, content } = canvas.content.get(id) ?? {};
    if (!file || !content || !CONTENT_TYPES.has(row.canvas_type)) continue;
    if (gathered.canvasType !== row.canvas_type) continue;
    if (gathered.canvasHash === row.canvas_hash) continue;
    // A row without the hash has not been sent whole, and one a pull recorded as
    // incomplete has a file to fetch still.
    if (row.canvas_hash == null || isIncompleteHash(row.canvas_hash)) continue;
    // The same words as at the last sync are no change of Canvas to the planner
    // (`isSameMarkdown`), which then needs no answer, and gets none: a run that
    // died left other words there, or the planner has nothing to ask.
    if (
      row.canvas_markdown_hash == null ||
      [
        gathered.canvasMarkdownHash,
        ...(gathered.earlierHashes?.markdown ?? []),
      ].includes(row.canvas_markdown_hash)
    ) {
      continue;
    }
    ctx ??= createContext(
      { actions: [] },
      { ...options, log: undefined, canvasContent: canvas.content },
    );
    const sent = afterAPush(ctx, { row, file, content });
    if (!sent) continue;
    const held = holdsWhatIsHere(ctx, { row, file, item, content }, sent);
    if (held) {
      gathered.holdsLocalHash = file.localHash;
      gathered.hasLinksToCome = held.unresolved !== null;
    } else if (holdsTextHere({ row, item, content }, sent)) {
      gathered.holdsLocalText = file.localHash;
      gathered.hasLinksToCome = sent.unresolved !== null;
    }
  }
}

/**
 * The item on Canvas as a push of the file here would leave it, with whether
 * that push would have come back to it for its links (`unresolved`), or null
 * for a file that is not the one the gather read.
 */
function afterAPush(ctx, { row, file, content }) {
  const raw = readItemText(ctx, file.itemPath);
  // Not the text the gather read.
  if (raw === null) return null;
  if (sentHashOf(ctx, file.itemPath, { text: raw }) !== file.localHash) {
    return null;
  }
  let frontmatter;
  try {
    frontmatter = parseFrontmatter(raw).data || {};
  } catch {
    return null; // The run says so itself, where it concerns that module.
  }
  const { html, unresolved } = renderForCanvas(ctx, file.itemPath, raw);
  const sent = CONTENT_STRATEGIES[row.canvas_type].buildOpts(
    file.title,
    html,
    frontmatter,
  );
  const after = { ...content };
  for (const [name, value] of Object.entries(sent)) {
    if (value === undefined) continue;
    after[name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)] =
      value;
  }
  const settle = settledBy(ctx.state, ctx.instanceOrigin);
  return {
    after,
    unresolved,
    settle: (body) => settle(withHost(body, ctx.instanceOrigin)),
  };
}

/**
 * Whether a push of the file would leave its Canvas item as it is: false, or
 * whether that push would have come back to it for its links (`unresolved`).
 */
function holdsWhatIsHere(ctx, { row, file, item, content }, sent) {
  // The name and the indent are of the module item, which has a request of its
  // own: they are what the last sync left, or what is here. Anything else
  // somebody gave it in Canvas.
  const isOurs = (there, before, here) =>
    [before ?? there, here].map(String).includes(String(there));
  if (!isOurs(item.title, row.title, file.title)) return false;
  if (!isOurs(item.indent ?? 0, row.indent, file.indent ?? 0)) return false;
  return (
    isSameOnCanvas(row.canvas_type, item, content, sent.after, sent.settle) && {
      unresolved: sent.unresolved,
    }
  );
}

/**
 * Whether the text on Canvas is the text of the file here, where something else
 * about the item is not: its title, the points of an assignment. A pull then
 * has no text to bring down, and leaves the one here as its author wrote it
 * (`keepsText` on the action, `writeLocalItem`). Canvas stores no comment, so a
 * text written from Canvas would be the same without the comments in it.
 */
function holdsTextHere({ row, item, content }, sent) {
  const field = BODY_FIELDS[row.canvas_type];
  const after = { ...content, [field]: sent.after[field] };
  return isSameOnCanvas(row.canvas_type, item, content, after, sent.settle);
}

/**
 * Whether two forms of one Canvas item are the same to a pull and to a student.
 *
 * What is compared is what a push changes: the item as Canvas has it beside the
 * same with the fields of the request over it. The bodies go by their markdown
 * (`canvasMarkdown` in `lib/sync/fingerprint.js`), and by what no markdown
 * holds, the colour of a `<span>` for one, which a push of the file would change
 * as surely.
 */
function isSameOnCanvas(type, item, content, after, settle) {
  const [there, here] = [content, after].map((each) =>
    canvasMarkdownFingerprint({ item, content: each }, type, settle),
  );
  if (there !== here) return false;
  const [stored, sending] = [content, after].map((each) =>
    markupFingerprint(each[BODY_FIELDS[type]]),
  );
  return stored === sending;
}

/**
 * Refuse a link whose `external_url` is no web address, before anything is
 * sent. Canvas would store a `javascript:` or `file:` address as the module
 * item and put it in front of every student; `isWebUrl` is the rule the site,
 * the export, `validate` and the extension apply as well. A missing address
 * has its own refusal further on.
 */
function refuseNonWebLink(action, frontmatter) {
  if (
    action.canvasType !== 'external_url' &&
    action.canvasType !== 'external_tool'
  ) {
    return;
  }
  const url = frontmatter.external_url;
  if (url == null || url === '' || isWebUrl(url)) return;
  throw new Error(
    `${visible(action.itemPath)}: external_url ${JSON.stringify(url)} is not a web ` +
      'address, so nothing was sent to Canvas. Only an address that starts ' +
      'with http:// or https:// and holds no space or backslash is allowed; ' +
      '`npx coursewright validate` names every such item.',
  );
}

/** What `createModuleItem` needs for this type, beyond the common fields. */
function moduleItemIdentity(canvasType, { canvasId, pageUrl, frontmatter }) {
  if (canvasType === 'page') return { pageUrl };
  if (canvasType === 'sub_header') return {};
  if (canvasType === 'external_url' || canvasType === 'external_tool') {
    return {
      externalUrl: frontmatter.external_url,
      ...newTabOf(canvasType, frontmatter),
    };
  }
  return { contentId: canvasId };
}

/**
 * What to say about `new_tab`, which the two link types answer differently —
 * push's distinction, kept rather than tidied away.
 *
 * An external URL is this project's own creation, so a frontmatter that says
 * nothing means "open in a new tab" and that is sent. An LTI link points at a
 * tool this project did not install, and Canvas does not report `new_tab`
 * reliably for one, so an author who said nothing gets nothing sent — guessing
 * would issue a PUT that changes nothing on every single run.
 */
function newTabOf(canvasType, frontmatter) {
  if (canvasType === 'external_url') {
    return { newTab: frontmatter.new_tab !== false };
  }
  return frontmatter.new_tab != null ? { newTab: frontmatter.new_tab } : {};
}

/**
 * The file on Canvas that already has these bytes, because this run sent them
 * there, or null when the upload still has to happen.
 *
 * A file that a page embeds and a file item wraps comes by twice in one run,
 * once for each. The second upload would not be a harmless repeat: the same
 * bytes sent again keep the id of the file, but Canvas moves its `modified_at`,
 * which is in the `canvas_hash` of the file item, and unlocks it, which
 * publishes an unpublished file item (measured on 25 December 2026). So the
 * second one takes the file as it is.
 *
 * Only when the file Canvas has for it now (`previous`, read a moment ago) is
 * the one the bytes went to, or when they would go to the place they went to
 * before: the row of a page can name a file that somebody renamed, and the bytes
 * go up beside that one. Another file under the same path is one this run still
 * has to write. One that Canvas would not return is what the answer to the upload
 * said it is: sent again, it would be open until the lock after it.
 *
 * Within one run only. For a later one the rows say it (`heldByAnItem`,
 * `heldByARow`).
 */
function sentAlready(ctx, ref, hash, { previous, previousId, folder }) {
  const sent = ctx.uploads.get(ref);
  if (!sent || sent.hash !== hash) return null;
  if (!previous) {
    const isThere =
      String(sent.file.id) === String(previousId) ||
      (sent.at !== undefined && sent.at === folder.parentFolderPath);
    return isThere && ctx.unreadFiles.has(String(previousId))
      ? sent.file
      : null;
  }
  if (String(sent.file.id) === String(previous.id)) return previous;
  const isThere =
    !isCalled(ctx, ref, previous) &&
    sent.file.folder_id != null &&
    String(sent.file.folder_id) === String(folder.parentFolderId);
  return isThere ? sent.file : null;
}

/**
 * The file on Canvas that has these bytes because a file item on the binary sent
 * them in an earlier run, or null when nothing proves it.
 *
 * A page that comes to link the binary of a file item has no row for it, and
 * sent the bytes Canvas already held. Canvas opens a file for that, so students
 * could open the solutions behind an unpublished file item for the moment until
 * the lock was back (0.67 seconds in the live check of part 6). So did a page
 * whose row was behind, because a pull took down what somebody had put in the
 * place of the file in Canvas: that writes the row of the file item alone.
 *
 * The row of the file item says which bytes it sent, on both sides. Its
 * `local_hash` holds the hash of the binary, so it is the one these bytes and
 * the text of the item give only when both are what they were. And the file the
 * row names is still the one they went to when Canvas gives the `modified_at`
 * the row has: other bytes get another id, and the same ones move the date.
 * Canvas has been asked for the file already, for where an upload would go
 * (`uploadTarget`), so this takes no request.
 *
 * Not for a file that another binary shares (`target.inPlace`).
 */
function heldByAnItem(ctx, ref, hash, { inPlace, previous }) {
  if (!inPlace || !previous) return null;
  const there = canvasTimestamp(previous, 'file');
  const holds = ([itemPath, row]) =>
    String(row.canvas_id) === String(previous.id) &&
    binaryRefOf(ctx, itemPath) === ref &&
    there != null &&
    row.canvas_updated_at === there &&
    row.local_hash ===
      sentHashOf(ctx, itemPath, {
        text: readItemText(ctx, itemPath),
        binaryHash: hash,
      });
  // Or on its way there, in a run that ended before it recorded the item.
  const went = ([itemPath, row]) =>
    String(row.next_file) === String(previous.id) &&
    row.next_sha256 === hash &&
    binaryRefOf(ctx, itemPath) === ref;
  const rows = fileItemRows(ctx.state);
  return rows.some(holds) || rows.some(went) ? previous : null;
}

/**
 * The file on Canvas that has the bytes a file item is to send, by what the
 * state says of it, or null when nothing proves it: one the item comes to, or
 * one that a run which was cut off sent them to. Sent again they would open the
 * file for a request, one that somebody locked by hand included.
 *
 * A page's row says which bytes went to its file (`sha256`). It names the file
 * as those bytes left it when Canvas gives the id and the `modified_at` the row
 * has: other bytes give another id and the same ones move the date, while a
 * publish, a lock and a rename move `updated_at` alone (measured on 25 December
 * 2026). The date is not on a row whose file something else replaced
 * (`repointReplacedFile`), nor on one from before it was kept. The row of
 * another file item says it as it does for a page (`heldByAnItem`).
 *
 * The row of the item itself says which file its bytes went to, from the answer
 * to the upload on (`noteSent`). An id stands for one set of bytes, so the hash
 * beside it is enough.
 *
 * Canvas has answered for each of them already, so this takes no request, but
 * for a file of that last kind that no module item is on: one that went up
 * beside the old one just before the run ended. A file with another name than the
 * binary is none: the binary goes up beside it.
 */
async function heldByARow(ctx, action, ref, hash, target) {
  const { inPlace, previous } = target;
  if (inPlace && isCalled(ctx, ref, previous)) {
    const page = ctx.state.files?.[ref];
    if (
      page?.sha256 === hash &&
      String(page.canvas_file_id) === String(previous.id) &&
      page.canvas_updated_at != null &&
      page.canvas_updated_at === previous.modified_at
    ) {
      return previous;
    }
    const held = heldByAnItem(ctx, ref, hash, target);
    if (held) return held;
  }
  const row = getItem(ctx.state, action.itemPath)?.entry;
  if (row?.next_file == null || row.next_sha256 !== hash) return null;
  const isNext = (file) =>
    String(file?.id) === String(row.next_file) && isCalled(ctx, ref, file);
  const made = ctx.canvasContent.get(String(action.madeItemId))?.content;
  if (isNext(made)) return made;
  if (recordedElsewhere(ctx, ref, row.next_file)) return null;
  try {
    const next = await ctx.canvas.getFile(row.next_file);
    return isNext(next) ? next : null;
  } catch (err) {
    ctx.log.verbose(
      `Canvas file ${row.next_file} could not be read (${err.message}).`,
    );
    return null;
  }
}

/**
 * The Canvas file a file item is on at this moment, or null before its first
 * upload.
 *
 * From its row and not from the action. A page that embeds the same binary goes
 * first when it comes first in the module, and replaces the file for both of
 * them. That moves this row to the replacement (`repointReplacedFile`), while
 * the action still has the id the plan was made with. Asked for by that id, the
 * replacement reads as another item's file, and this one would go up a second
 * time, into another folder and behind a module item made again.
 */
function fileIdFor(ctx, action) {
  const found = getItem(ctx.state, action.itemPath);
  return found?.entry.canvas_id ?? action.canvasId ?? null;
}

/**
 * Upload the binary an item of type `file` stands for, and say which file it is.
 *
 * @returns {Promise<{result: object, ref: string, name: string, relocked: boolean}>}
 *   What Canvas stored, the path of the binary, and the name Canvas holds it
 *   under. The name is Canvas's own `display_name` where the response carries
 *   one, because that is what the next upload's `on_duplicate` is keyed against
 *   — the local basename only stands in when Canvas said nothing. `relocked`
 *   says that the upload opened a locked file and `keepLocked` closed it again.
 */
async function writeFileContent(ctx, action, { text } = {}) {
  const itemPath = action.itemPath;
  const absolute = absolutePath(ctx, itemPath);
  let binary = absolute;
  if (itemPath.endsWith('.md')) {
    const frontmatter =
      text != null ? frontmatterOfText(text) : frontmatterOf(ctx, itemPath);
    if (!frontmatter.file_ref) {
      throw new Error(
        `${visible(itemPath)} is a file item but its frontmatter names no file_ref, so ` +
          'there is no binary to upload.',
      );
    }
    binary = fileRefOnDisk(absolute, frontmatter.file_ref);
  }
  // Asked of a bare binary too: the scanner found it under course/, but the
  // name it found can be a symlink to anywhere.
  if (assetStatus(ctx.courseDir, binary) === 'outside') {
    const ref = itemPath.endsWith('.md')
      ? `file_ref ${visible(frontmatterOf(ctx, itemPath).file_ref)}`
      : `The file ${itemPath}`;
    throw new RefusalError(`${outsideMessage(ref)} Nothing is uploaded.`);
  }
  // Opened once, and both the fingerprint and the upload read this one Blob.
  // A Blob backed by a file refuses to be read once the file has changed, so
  // an edit landing in between fails the upload rather than sending bytes the
  // row does not describe. Streamed, so a large binary is never held whole.
  const blob = await fs.openAsBlob(binary, {
    type: detectContentType(binary),
  });
  const binaryHash = ctx.rehearses
    ? ctx.hashFile(binary)
    : await hashAssetBlob(blob);
  const ref = toPosixPath(path.relative(ctx.courseDir, binary));
  const target = await uploadTarget(ctx, ref, fileIdFor(ctx, action));
  const proven =
    sentAlready(ctx, ref, binaryHash, target) ??
    (await heldByARow(ctx, action, ref, binaryHash, target)) ??
    earlierUpload(ctx, ref, binaryHash);
  // An update says it in `publishedOnCanvas`, a create in `published`.
  const onCanvas = action.publishedOnCanvas ?? action.published;
  const publishing = onCanvas === true;
  const asks = action.takesLock || action.heedsLock || publishesNew(action);
  const known =
    proven ||
    (isCalled(ctx, ref, target.previous) &&
      !isAside(ctx.state, target.previous.id));
  const place = target.folder.parentFolderId;
  const there = known || !asks ? null : await lockedInPlace(ctx, ref, place);
  const before = there ?? target.previous;
  // An unpublished item closes its file whatever that was, and asks all the
  // same where no row says what is in the place: a locked file with these bytes
  // in it would be open from the upload to the lock after it. Canvas can have
  // opened the file it leaves, and the plan then says so.
  const closes =
    action.type === 'create-canvas-item' ||
    onCanvas === false ||
    saysHere(ctx, itemPath) === false;
  const listed =
    known || asks || !(closes || knowsPlace(ctx, placeOf(ref, place)))
      ? null
      : await lockedInPlace(ctx, ref, place);
  const underIt = goesOver(ctx, ref, target, before) ? before : listed;
  const bytes = { hash: binaryHash, size: blob.size };
  const sent = proven ?? (await lockedWith(ctx, underIt, bytes));
  const over = !sent && goesOver(ctx, ref, target, before);
  const relock = sent
    ? null
    : keepLocked(ctx, ref, before, {
        publishing: publishing ? itemPath : null,
        previousId: target.previousId,
        over,
      });
  if (over) mayComeOpen(ctx, action, target.previous);
  const gone = await lockOfPlace(ctx, ref, itemPath);
  const send = () =>
    uploading(ref, () =>
      ctx.canvas.uploadFile(ctx.courseId, binary, { ...target.folder, blob }),
    );
  const closing =
    !sent &&
    isNewOnCanvas(ref, target, before) &&
    closesNewFile(ctx, action, ref, target.previous);
  if (!sent) noteSending(ctx, itemPath, target.previous, binaryHash);
  const result =
    sent ??
    (await (closing
      ? uploadToClose(
          ctx,
          ref,
          { folder: target.folder, hash: binaryHash },
          send,
        )
      : send()));
  noteSent(ctx, action, { file: result, hash: binaryHash, before, closing });
  forgetUpload(ctx, ref, result);
  const at = target.folder.parentFolderPath;
  ctx.uploads.set(ref, { hash: binaryHash, file: result, at });
  forgetLeftUnder(ctx, result);
  const name = (result && result.display_name) || path.basename(binary);
  // A page that embeds this same binary has a `state.files` row for it, and
  // this upload may just have replaced the file that row names.
  const replaced = replacedPrevious(target, name, result);
  if (!sent && replaced) {
    repointReplacedFile(ctx, target.previous.id, result.id);
  } else if (there) {
    repointReplacedFile(ctx, there.id, result.id);
  }
  settleHolders(ctx, ref, binaryHash, result);
  noteFoundOver(ctx, before, result);
  noteNamesake(ctx, {
    ref,
    itemPath,
    file: result,
    size: blob.size,
    isItem: true,
  });
  const file = await lockForPlace(
    ctx,
    ref,
    gone,
    relock ? await relock(result) : result,
  );
  noteLock(ctx, ref, file);
  // Another module's, so it may be in another folder than one would look in.
  if (target.inPlace && ref.split('/')[0] !== itemPath.split('/')[0]) {
    ctx.otherFolder.push({ ref, itemPath, file });
  }
  return {
    result: file,
    ref,
    name,
    binaryHash,
    previous: target.previous,
    // Whether the bytes went to another file than the one the item was on: one
    // the binary already had, or one that replaced nothing under its name.
    moved: target.left != null || !replaced,
    left: target.left ?? {
      previous: target.previous,
      previousId: target.previousId,
      uploadedName: name,
    },
    // Or was closed already, where there was nothing to send.
    relocked:
      (sent != null || uploadedPublished(result) === true) &&
      uploadedPublished(file) === false,
    // Whether they went over other contents, in a locked file that nothing here
    // knew of.
    wentOver:
      ctx.foundLocked.has(String(there?.id)) &&
      String(there.id) !== String(result.id),
    // The id that file had, for the line that says so.
    was: there?.id,
  };
}

/**
 * Have the row of a file item say which file its bytes are in, as soon as Canvas
 * answered the upload (`next_file` and `next_sha256`), until the item is
 * recorded (`recordCanvasWrite`).
 *
 * The requests in between can fail, the lock first of all, and a run can end
 * there. The bytes are on Canvas then, and sent again they open the file, which
 * the next run had locked a request before: that one reads here that there is
 * nothing to send (`heldByARow`).
 *
 * An item without a row gets one, as `recordCreatedObject` is to give it with
 * the file as it will be: closed by us for this item to open, or closed by
 * somebody else and left so, or open.
 *
 * Saved at once, but for a file the run locks next (`closing`): the state is to
 * say no sooner that the answer came than that the lock is due, and
 * `lockUploaded` saves both.
 */
function noteSent(ctx, action, { file, hash, before, closing }) {
  if (action.type === 'create-canvas-item') {
    const wasClosed =
      publishesNew(action) && uploadedPublished(before) === false;
    recordCreatedObject(ctx, action, {
      canvasId: file.id,
      pageUrl: null,
      content: wasClosed ? before : file,
      saidPublished: newItemLeavesLock(ctx, action, before),
      sent: hash,
    });
    return;
  }
  const row = getItem(ctx.state, action.itemPath)?.entry;
  if (!row) return;
  row.next_file = file.id;
  row.next_sha256 = hash;
  if (!closing) ctx.save(ctx.state);
}

/** Whether an action makes the module item of a file that is to be published. */
function publishesNew({ type, canvasType, published }) {
  return (
    type === 'create-canvas-item' && canvasType === 'file' && published === true
  );
}

/**
 * Whether the locked file that a new published file item is for stays locked
 * (`file` as it is after the upload), because it is somebody else's. To make such
 * an item says that students may have the file here. It says nothing of one that
 * somebody put in that place on Canvas and locked.
 *
 * What tells the two apart is the sync state as the run found it: a file that a
 * row of an embedded file or of a file item names is the course's own, whoever
 * locked it, and the new item is the word of the author about it. One that no
 * row names, and that the run found only in the list of the course's files, is
 * somebody else's (`foundLocked`), also once a page of this run has sent the
 * binary over it.
 *
 * An item that had a row already, and whose module item is made again, was not
 * published in this run when the row says so too: its lock stays as well.
 */
function newItemLeavesLock(ctx, action, file) {
  if (!publishesNew(action) || uploadedPublished(file) !== false) return false;
  if (ctx.foundLocked.has(String(file.id))) return true;
  if (ctx.lockedForPlace.has(String(file.id))) return true;
  const row = getItem(ctx.state, action.itemPath)?.entry;
  return action.placing === true && row?.published === true;
}

/**
 * Whether an upload makes a file on Canvas, as far as the run knows: it goes
 * over none that a row names (`replacedPrevious`) and over none that somebody
 * locked in its place (`lockedInPlace`, which `before` then is).
 */
function isNewOnCanvas(ref, target, before) {
  const name = target.folder.name ?? path.posix.basename(ref);
  if (replacedPrevious(target, name)) return false;
  return before == null || before === target.previous;
}

/**
 * Whether the run locks the new file a file item sends, in the request after the
 * upload: what `lockUnpublished` decides once the answer is in, asked before the
 * upload is sent (`uploadToClose`).
 */
function closesNewFile(ctx, action, ref, previous) {
  if ((action.publishedOnCanvas ?? action.published) === false) {
    const row = getItem(ctx.state, action.itemPath)?.entry;
    return !(
      leavesAsItWas(action, row) && uploadedPublished(previous) === true
    );
  }
  if (action.closesAnother) return true;
  const sending = {
    except: action.itemPath,
    result: NOT_UP_YET,
    replaced: false,
  };
  return closedByAnItem(ctx, ref, previous, sending);
}

/** What the plan does to a file item that can say whether its file is open. */
const PUTS_A_FILE = new Set([
  'create-canvas-item',
  'update-canvas-item',
  'publish-canvas-item',
]);

/**
 * Lock the file of an unpublished file item, in the request after its upload.
 *
 * Canvas opens a new upload to students. The item could be unpublished through
 * its module item instead, once there is one, but the file would be open until
 * then, and stay open when the run stops in between. A module item made on a
 * locked file reads as unpublished by itself (measured on 25 December 2026), so
 * locking the file first takes no request more.
 *
 * Not for a file that was open before the upload and whose state this run is to
 * leave as Canvas has it: a new module item for an object that no sync recorded
 * a state of (`leavePublished`), or one recorded as unpublished that somebody
 * opened in Canvas since, which the next run weighs. A file that could not be
 * read before the upload is not known to have been open, so it is locked.
 *
 * Until the lock is there the row says published, and it is saved like that: a
 * run that stops in between leaves an item that is still to be unpublished, and
 * the next run finishes it. A refusal fails the item before a module item shows
 * the open file to anybody.
 *
 * @param {object} ctx
 * @param {object} action
 * @param {{result: object, ref: string, previous: object|null,
 *   moved: boolean}} uploaded - What `writeFileContent` gave.
 * @returns {Promise<object>} The file as it is afterwards.
 */
async function lockUnpublished(ctx, action, { result, ref, previous, moved }) {
  // An update says it in `publishedOnCanvas`, a create in `published`.
  if ((action.publishedOnCanvas ?? action.published) !== false) {
    // Open on Canvas, which a push leaves as it is, but only on the file that
    // somebody opened: its file here says `published: false`, and these bytes
    // went to another one.
    if (action.closesAnother && moved) {
      ctx.closedAnother.add(action.itemPath);
      return lockUploaded(ctx, ref, result);
    }
    const uploaded = { except: action.itemPath, result, replaced: !moved };
    return closedByAnItem(ctx, ref, previous, uploaded)
      ? lockUploaded(ctx, ref, result)
      : result;
  }
  const open = uploadedPublished(result);
  // Locked by the file it replaced, or by another file item on it in this run.
  if (open === false) ctx.lockedItems.add(action.itemPath);
  if (open !== true) return result;
  const row = getItem(ctx.state, action.itemPath)?.entry;
  if (leavesAsItWas(action, row) && uploadedPublished(previous) === true) {
    return result;
  }

  // What the row names is this file, unless the item is on its way to it.
  const isOnIt =
    row != null && (!moved || String(row.canvas_id) === String(result.id));
  // A row that says published by itself is that of an item whose file here says
  // so, closed with another one on its file (`closeWithAnother` in
  // `lib/sync/plan.js`). It goes on saying so: the next pull or sync then writes
  // `published: false` into the file here, and publishes nothing.
  const saidPublished =
    row?.published === true &&
    !ctx.halfway.has(action.itemPath) &&
    action.publishedOnCanvas !== undefined;
  if (isOnIt && row.published !== true) {
    row.published = true;
    ctx.save(ctx.state);
  }
  const file = await lockUploaded(ctx, ref, result);
  ctx.lockedItems.add(action.itemPath);
  if (isOnIt && !saidPublished) recordUnpublished(ctx, action.itemPath);
  return file;
}

/**
 * Whether a file item that is made is to leave its file as Canvas has it: its
 * object is on Canvas already, and no sync recorded a publish state of it, or
 * one that somebody changed there since (`lockUnpublished`).
 */
function leavesAsItWas(action, row) {
  return Boolean(
    action.leavePublished || (action.placing && row?.published === false),
  );
}

/**
 * Whether an unpublished file item closes a binary that another item uploads: a
 * page that embeds it, or another file item on it.
 *
 * The file item locks its file in its own turn, but Canvas opens a new upload,
 * and until that turn students could open it: five requests and 3.68 seconds in
 * the live check of part 6. So whoever uploads the binary locks it in the next
 * request, and the turn of the item finds the bytes there and the file locked.
 *
 * What the plan has for an item goes before what its row says, and one item
 * that is to be published leaves the lock to its own turn. A file item that no
 * action is for counts by its row, unless its file here says
 * `published: true` by now, which waits for a run that takes the item along.
 * Neither closes a file that was open before the upload where the run is to
 * leave that as Canvas has it.
 *
 * Nor does an item that no action is for close the new file of a published one,
 * where its own file was renamed in Canvas: the binary goes up beside that file,
 * and the item stays where it is. Without the published item it does close it,
 * since nothing here says that students may have the new file.
 *
 * An item that somebody opened in Canvas and that a push may take to another file
 * closes that one (`closesAnother`). The plan could not tell whether it goes to
 * another; once the bytes are up it is known, whoever sent them. So the plan did
 * not weigh it against a published item on the same file either, and its turn
 * closes the file whatever that one says.
 *
 * @param {object} ctx
 * @param {string} ref - The path of the binary.
 * @param {object|null} previous - The file Canvas had, read before the upload.
 * @param {object} options
 * @param {object} options.result - The file as the upload left it.
 * @param {boolean} options.replaced - Whether it replaced `previous`.
 * @param {string|null} [options.except] - The file item that uploads it.
 */
function closedByAnItem(
  ctx,
  ref,
  previous,
  { result, replaced, except = null },
) {
  const uploaded = [result.id, ...(replaced ? [previous?.id] : [])].map(String);
  const isOnIt = (action) =>
    [
      rows.get(action.itemPath)?.canvas_id,
      ctx.canvasContent.get(String(moduleItemIdFor(ctx, action)))?.item
        ?.content_id,
    ].some((id) => uploaded.includes(String(id)));
  const wasOpen = uploadedPublished(previous) === true;
  const rows = new Map(fileItemRows(ctx.state));
  const said = new Map();
  for (const action of ctx.plan.actions || []) {
    const { type, itemPath, canvasType } = action;
    if (canvasType !== 'file' || !PUTS_A_FILE.has(type)) continue;
    const published = action.publishedOnCanvas ?? action.published;
    if (published == null || binaryRefOf(ctx, itemPath) !== ref) continue;
    const leaves = wasOpen && leavesAsItWas(action, rows.get(itemPath));
    // Open there, and `published: false` here: no word for this file being open.
    const word = action.closesAnother
      ? isOnIt(action)
        ? null
        : false
      : published;
    said.set(itemPath, leaves ? null : word);
  }
  // Whether the item stays on a file of its own, renamed there since it went up.
  const isOnRenamed = (row) => {
    const held = ctx.canvasContent.get(String(row.module_item_id))?.content;
    return (
      held?.id != null &&
      !uploaded.includes(String(held.id)) &&
      !isCalled(ctx, ref, held)
    );
  };
  const publishing = said.get(except) === true;
  for (const [itemPath, row] of rows) {
    if (said.has(itemPath) || row.published !== false || wasOpen) continue;
    if (binaryRefOf(ctx, itemPath) !== ref) continue;
    if (publishing && isOnRenamed(row)) continue;
    if (publishedValue(frontmatterOf(ctx, itemPath)) === true) continue;
    said.set(itemPath, false);
  }
  said.delete(except);
  const words = [...said.values()];
  const closes = (action) =>
    action.closesAnother && said.get(action.itemPath) === false;
  if ((ctx.plan.actions || []).some(closes)) return true;
  return words.includes(false) && !words.includes(true);
}

/**
 * Lock a file an upload opened, for an unpublished file item on it.
 *
 * @returns {Promise<object>} The file as it is afterwards, which is `result`
 *   itself when Canvas did not open it. A refusal throws.
 */
async function lockUploaded(ctx, ref, result) {
  if (uploadedPublished(result) !== true) return result;
  const failed = (why, cause) =>
    new Error(
      `${visible(ref)} is on Canvas as file ${result.id}, and Canvas ${why}. Students ` +
        'can open it if they have its address, and its item is unpublished ' +
        'here. The next run tries again; until then, lock the file in the ' +
        'Files area of the course.',
      { cause },
    );
  // The item asks again in its own turn, but a run for another module has none.
  markLock(ctx, result);
  ctx.save(ctx.state);
  let file;
  try {
    file = await ctx.canvas.lockFile(result.id);
  } catch (err) {
    throw failed(`would not lock it (${err.message})`, err);
  }
  if (uploadedPublished(file) !== false) {
    throw failed('answered the request to lock it without doing so');
  }
  forgetLock(ctx, result.id);
  ctx.lockedForItems.add(String(result.id));
  noteLock(ctx, ref, file);
  return file;
}

/** Keep the file as Canvas gave it last, which says whether it is locked. */
function noteLock(ctx, ref, file) {
  const sent = ctx.uploads.get(ref);
  if (sent) sent.file = file;
}

/**
 * Move every row that names a Canvas file Canvas has just replaced onto the
 * replacement.
 *
 * New bytes uploaded under a name Canvas already holds in that folder replace
 * the file under a *new* id. Canvas repoints every module item that named the
 * old id by itself, and answers the old id with the replacement from then on.
 * The state has to follow, or a row recorded before the upload goes on naming
 * an id nothing else does: the page that embeds a binary and the file item that
 * wraps the same binary share one Canvas file, and whichever uploads second
 * moves its own row and strands the other. A stranded row is what let a prune
 * conclude that nothing held the file any more and go after it under the dead
 * id, leaving behind the module item Canvas had repointed.
 *
 * **Only for a replacement.** A changed id also comes back when the upload made
 * a separate file, and then the old file is real and the rows naming it are
 * right. The caller has to have told the two apart, by where the upload went
 * (`replacedPrevious`) or by the module item Canvas repointed.
 *
 * A `state.files` row takes the new id and preview URL and a `file` item row the
 * new `canvas_id`. The hashes on them stay for the bytes they were for: a holder
 * that the run writes takes the new ones when it is written, and any other from
 * `settleHolders`, which knows the bytes that went up. Alert icons upload into
 * their own folder and never share a binary with an item, so they are not
 * looked at.
 *
 * Every row on the file keeps the ids it had (`earlier_ids`), since a page can
 * name the file by one of them.
 */
function repointReplacedFile(ctx, previousId, currentId) {
  if (previousId == null || currentId == null) return;
  if (String(previousId) === String(currentId)) return;

  const wanted = String(previousId);
  const earlier = [...earlierIdsOf(ctx.state, previousId), previousId];
  ctx.replacedFiles.add(wanted);
  const closers =
    ctx.closedByItems.get(wanted) ?? ctx.closersBefore.get(wanted);
  if (closers) ctx.closersBefore.set(String(currentId), closers);
  const pending = ctx.state.pending_locks?.[wanted];
  if (pending !== undefined) {
    forgetLock(ctx, wanted);
    markLock(ctx, { id: currentId, display_name: pending });
  }
  const closed = ctx.state.pending_unlocks?.[wanted];
  if (closed !== undefined) {
    forgetUnlock(ctx, wanted);
    markUnlock(ctx, currentId, { id: currentId, display_name: closed.name });
  }
  let moved = false;
  for (const [ref, row] of Object.entries(ctx.state.files || {})) {
    if (row && String(row.canvas_file_id) === wanted) {
      row.canvas_file_id = currentId;
      row.canvas_url = filePreviewPath(ctx.courseId, currentId);
      // The hash is of the bytes the old one had, and the date said so.
      delete row.canvas_updated_at;
      moved = true;
      ctx.log.verbose(
        `Moved the embedded file ${visible(ref)} from Canvas file ${previousId} onto ` +
          `its replacement ${currentId}.`,
      );
    }
  }
  for (const module of Object.values(ctx.state.modules || {})) {
    for (const [itemPath, row] of Object.entries(
      (module && module.items) || {},
    )) {
      if (
        row &&
        row.canvas_type === 'file' &&
        String(row.canvas_id) === wanted
      ) {
        row.canvas_id = currentId;
        moved = true;
        ctx.log.verbose(
          `Moved the file item ${visible(itemPath)} from Canvas file ${previousId} ` +
            `onto its replacement ${currentId}.`,
        );
      }
    }
  }
  addEarlierIds(ctx.state, currentId, earlier);
  if (moved) ctx.invalidate();
}

/**
 * What else in the course names a Canvas file, if anything does.
 *
 * Four places hold a file id: the embedded binaries under `state.files`, the
 * pages that name one by its address on Canvas (`namedFiles`), by the id it has
 * or by one it had (`earlierIds` for those that no row says), the alert icons,
 * and the row of any item whose type is `file`. All four are read
 * rather than only the obvious one, because the question being asked is "is
 * anything at all still pointing here" and a partial answer to that is worse
 * than none.
 *
 * The two `except` options take rows out of the answer, for a caller whose own
 * rows name the very file being asked about — counted, they would have every
 * sweep answer "yes, itself". `exceptFileRefs` names `state.files` rows and only
 * `deleteCanvasFile` passes it; `exceptItemPath` names an item row and only the
 * file-item prune in `deleteFileItem` passes it, once for each id it asks
 * about. `exceptDropped` leaves out the rows that the plan drops.
 * `deleteRenamedFile` passes neither, because it asks about the previous id
 * after the item's row has already been recorded against the new one.
 *
 * @returns {string|null} The first holder found, phrased for a log line.
 */
function fileStillReferenced(
  ctx,
  fileId,
  {
    exceptFileRefs = [],
    exceptItemPath = null,
    exceptDropped = false,
    earlierIds = [],
  } = {},
) {
  const wanted = String(fileId);
  const dropped = (folder, itemPath) =>
    exceptDropped &&
    (ctx.plan.actions || []).some((action) =>
      action.type === 'drop-base-row'
        ? action.itemPath === itemPath
        : action.type === 'drop-base-module' && action.folder === folder,
    );
  const ownItemPath =
    exceptItemPath == null ? null : toPosixPath(exceptItemPath);
  for (const [ref, row] of Object.entries(ctx.state.files || {})) {
    if (exceptFileRefs.includes(ref)) continue;
    if (row && String(row.canvas_file_id) === wanted) {
      return `the embedded file ${visible(ref)}`;
    }
  }
  if (isNamed(ctx.state, ctx.namedFiles, wanted, earlierIds)) {
    return 'a page that shows it by its address';
  }
  for (const [type, row] of Object.entries(ctx.state.icons || {})) {
    if (row && String(row.canvas_file_id) === wanted) {
      return `the ${type} alert icon`;
    }
  }
  for (const [folder, module] of Object.entries(ctx.state.modules || {})) {
    for (const [itemPath, row] of Object.entries(
      (module && module.items) || {},
    )) {
      if (itemPath === ownItemPath || dropped(folder, itemPath)) continue;
      if (
        row &&
        row.canvas_type === 'file' &&
        String(row.canvas_id) === wanted
      ) {
        return `the file item ${visible(itemPath)}`;
      }
    }
  }
  return null;
}

/**
 * Delete the Canvas file a renamed binary left behind — and only when it really
 * was left behind.
 *
 * Canvas keys an upload on the filename, so renaming a binary lands it as a new
 * Canvas file and leaves the old one sitting in the course Files area with
 * nothing pointing at it. Nothing else ever cleans that up: `push
 * --prune-canvas` only reaches a file whose *local* counterpart is gone, and
 * after a rename the item is still there. So this is the only chance, and it is
 * also a delete nobody asked for with a flag — which is why what it checks has
 * three legs and not one.
 *
 * **A changed id is the cheap leg, and only a necessary condition.** The caller
 * has both ids already, and an upload that came back with the id we had
 * recorded landed on that same file, so there is provably nothing behind it to
 * orphan. What a *changed* id does not say on its own is why it changed.
 * Measured on a Canvas sandbox on 2026-10-01: an `on_duplicate=overwrite`
 * upload of the same bytes under the same name keeps the id, while new bytes
 * under the same name replace the file under a *new* id. Canvas then repoints
 * the module item that named the old id by itself, and from then on answers
 * `GET /files/<old id>` with the replacement, new id and all. Nothing is
 * orphaned there, and `updateCanvasItem` tells that case apart before it calls
 * this, by the module item it finds already pointing at the upload. A changed
 * id that reaches here therefore means one of two things. The binary was
 * renamed, so Canvas made a separate file and left the old one where it was. Or
 * the old file was not this item's alone, so the upload went into a folder of
 * its own (`uploadTarget`), and the old one is still another row's.
 *
 * **The name is the leg that says "orphan".** The old file is stranded exactly
 * when the upload was keyed on a different filename, so its `display_name`, as
 * `uploadTarget` read it before the upload, is compared against the name just
 * uploaded. A file that could not be read then answers the question too: it is
 * gone or unreadable, and either way this run has nothing to clean up. So does
 * an id that answered with another file, which is that file's to keep. That is
 * `1ee4bb1`'s test, and the replacement check does not make it redundant: a
 * file this one shared with another row keeps the name the upload went up
 * under, and so does a replacement whose module item was gone before this run
 * could see it repointed.
 *
 * **A file somebody renamed in Canvas is not deleted.** That is somebody saying
 * the file is theirs now (`nameBeforeRename`), as it is to a prune.
 *
 * **And nothing else in the state may still name it.** A binary that a page
 * also links has its own row under `state.files`, and that row is what the
 * page's HTML in Canvas points at; a second wrapper may carry the same id. The
 * item's own row is not a false positive, because the caller records it against
 * the new file before calling this.
 *
 * A delete that fails does not fail the item, whose upload worked. It is an
 * entry under "Skipped", which fails the run and names the id. The state keeps
 * the file (`markLeftFile`), so the next run lists it as an orphan. A file that
 * is gone already is what the delete was for.
 */
/**
 * The binary here whose place a Canvas file is in, when a page links that
 * binary and the state has no file for it yet: the file item went to another
 * binary, the old one is still in the course, and a page came to link it. The
 * file is that page's then, with the lock it has, and the page's upload goes
 * over it (`lockedInPlace` finds a locked one by its name). Deleted, the page
 * sent it as a new file, which Canvas opens. An unpublished page counts as any
 * other: it opens nothing, and the file has to be there when it is published.
 *
 * @returns {Promise<string|null>} Phrased for a log line, as
 *   `fileStillReferenced` does. Also when a page could not be read, or Canvas
 *   will not say which folder that place is: a delete that could not be decided
 *   is not made, and fails nothing.
 */
async function linkedInPlace(ctx, file) {
  if (!ctx.allPagesRead) return 'a page that could not be read here perhaps';
  for (const ref of ctx.linked.keys()) {
    if (ctx.state.files?.[ref]) continue;
    if (path.posix.basename(ref) !== file.display_name) continue;
    let folderId;
    try {
      folderId = await folderIdFor(ctx, canvasFolderFor(ref));
    } catch (err) {
      // Not known to be another file's place, so the file stays.
      return `the file ${visible(ref)}, whose folder Canvas would not give (${err.message}),`;
    }
    if (folderId != null && String(folderId) === String(file.folder_id)) {
      return `the file ${visible(ref)}, which a page links,`;
    }
  }
  return null;
}

async function deleteRenamedFile(ctx, { itemPath, ...left }) {
  if (!isLeftBehind(left)) return;
  const { previousId, previous, earlierIds, nameBefore } = left;
  const previousName = previous.display_name;
  const old = { itemPath, fileId: previousId, name: previousName };

  const user = fileStillReferenced(ctx, previousId, { earlierIds });
  if (user) forgetLeftFile(ctx, previousId);
  const holder =
    user ??
    (await linkedInPlace(ctx, previous)) ??
    (fileItemIsOn(ctx, new Set([String(previousId)]), previous)
      ? 'a file item in Canvas'
      : null);
  if (holder) {
    ctx.log.verbose(
      `Left Canvas file ${previousId} ("${visible(previousName)}") alone: ${visible(holder)} ` +
        'still names it.',
    );
    ctx.oldFiles.push(old);
    return;
  }
  // Somebody's by now, as it is to a prune (`planLeftFiles` in the planner):
  // said once, and nothing here knows of the file any more.
  if (nameBefore != null) {
    forgetLeftFile(ctx, previousId);
    ctx.leftRenamed.push({
      itemPath,
      fileId: previousId,
      name: previousName,
      nameBefore,
    });
    ctx.oldFiles.push(old);
    return;
  }

  try {
    await ctx.canvas.deleteFile(previousId);
    ctx.deletedFiles.add(String(previousId));
    forgetLeftFile(ctx, previousId);
    ctx.oldFiles.push({ ...old, deleted: true });
    ctx.log.verbose(
      `Deleted the orphaned Canvas file ${previousId} ("${visible(previousName)}") ` +
        `that ${visible(itemPath)} renamed.`,
    );
  } catch (err) {
    if (isNotFound(err)) {
      forgetLeftFile(ctx, previousId);
      return;
    }
    ctx.skipped.push({
      kind: 'item',
      reason: 'file-not-deleted',
      moduleFolder: itemPath.split('/')[0],
      itemPath,
      action: 'delete-canvas-file',
      remedy:
        `Canvas would not delete file ${previousId} ("${visible(previousName)}"), ` +
        `which this item used before it was renamed (${err.message}). The ` +
        'next run lists it under "Orphaned on Canvas", and `--prune-canvas` ' +
        'deletes it then. Or delete it in the Files area of the course.',
    });
  }
}

/**
 * A file that was read before an upload, with the name, the folder and the date
 * this run gave it since, when it made place for another one (`moveToOwnPlace`).
 *
 * Two file items that trade their binaries each have the file the other comes
 * to, so the first of them makes place under a number (`tb-1.docx`). By the name
 * it had before, the file of the other item, which has come to that name, was
 * taken for it: the run left it, and nothing knew of it from then on.
 */
function asItIsNow(ctx, file) {
  const moved = ctx.movedFiles.get(String(file?.id));
  if (!moved) return file;
  const { display_name = file.display_name, folder_id, updated_at } = moved;
  return { ...file, display_name, folder_id, updated_at };
}

/**
 * Whether a file item left a file on Canvas that only it was on: the upload went
 * up under another name, and the id was not another file's before it.
 */
function isLeftBehind({ previousId, previous, uploadedName }) {
  if (previousId == null || !previous) return false;
  if (String(previous.id) !== String(previousId)) return false;
  const { display_name: name } = previous;
  return Boolean(name) && name !== uploadedName;
}

/**
 * The name a file item's file had before somebody renamed it in Canvas, or null
 * when nobody did as far as this run can tell.
 *
 * Canvas keeps the name a file was uploaded under (`filename`), spelt as in an
 * address, and a rename changes the name it shows alone (`display_name`), so
 * the read before the upload answers this without another request. Two names
 * that differ are no rename when Canvas gave the file its name on a move of this
 * course, or when the row describes the file as it is: a pull or a sync took
 * that name over.
 */
function nameBeforeRename(ctx, { itemPath, moduleItemId }, file) {
  if (!file?.filename || !file.display_name) return null;
  let sent;
  try {
    sent = decodeURIComponent(file.filename.replace(/\+/g, ' '));
  } catch {
    return null;
  }
  const name = file.display_name;
  if (sent.normalize() === name.normalize()) return null;
  if (name === givenName(ctx.state, file.id)) return null;
  const known = getItem(ctx.state, itemPath)?.entry?.canvas_hash;
  const item = ctx.canvasContent.get(String(moduleItemId))?.item;
  const asRecorded =
    known != null &&
    item != null &&
    canvasFingerprint({ item, content: file }, 'file') === known;
  return asRecorded ? null : sent;
}

/**
 * Keep in the state that a file item left a file (`left_files`), until it is
 * deleted. The file goes after the module item that was on it, and the row names
 * the new one by then: a run that ended in between left the file in the Files
 * area with nothing here that knew it. Not one that something else names.
 */
function markLeftFile(ctx, left, closed) {
  if (!isLeftBehind(left)) return;
  const { previousId, previous, earlierIds, nameBefore } = left;
  if (fileStillReferenced(ctx, previousId, { earlierIds })) return;
  const mark = {
    name: nameBefore ?? previous.display_name,
    ...(previous.folder_id != null && { folder_id: previous.folder_id }),
    ...(closed && { closed: true }),
  };
  setEarlierIds(mark, earlierIds);
  ctx.state.left_files = {
    ...ctx.state.left_files,
    [String(previousId)]: mark,
  };
}

/** Take away the mark of `markLeftFile`, and the key with the last of them. */
function forgetLeftFile(ctx, id) {
  const { left_files: left } = ctx.state;
  if (left?.[String(id)] === undefined) return;
  delete left[String(id)];
  if (Object.keys(left).length === 0) delete ctx.state.left_files;
}

/** The same for one that an upload went over: it is that binary's from now on. */
function forgetLeftUnder(ctx, file) {
  for (const [id, left] of Object.entries(ctx.state.left_files ?? {})) {
    const inPlace =
      left.name === file.display_name &&
      left.folder_id != null &&
      String(left.folder_id) === String(file.folder_id);
    if (inPlace || id === String(file.id)) forgetLeftFile(ctx, id);
  }
}

/**
 * Delete a file that an earlier run left (`planLeftFiles` in `lib/sync/plan.js`),
 * after asking for it again: the prune comes last in the run, and something can
 * have come to use the file since the plan was made. What `deleteRenamedFile`
 * asks is asked here as well, and whether a module item in Canvas is on it.
 */
async function deleteLeftFile(ctx, { itemPath, canvasFileId: id, title }) {
  const left = ctx.state.left_files?.[id];
  const keep = (why) => {
    ctx.kept.push({ itemPath, why });
    return false;
  };
  // Somebody's by now, as in the plan: said once, and then forgotten.
  const leave = (why) => {
    forgetLeftFile(ctx, id);
    ctx.kept.push({ itemPath, why, forgotten: true });
    return false;
  };
  if (!left) return keep('a file here went up over it');
  let file;
  try {
    file = await getFile(id);
  } catch (err) {
    if (!isNotFound(err)) throw err;
    forgetLeftFile(ctx, id);
    return { goneThere: true };
  }
  if (String(file.id) !== String(id)) {
    forgetLeftFile(ctx, id);
    return keep(`file ${file.id} has replaced it`);
  }
  if (file.display_name !== title) {
    return leave(`it is called "${visible(file.display_name)}" on Canvas now`);
  }
  if (uploadedPublished(file) === false && left.closed !== true) {
    return leave('somebody locked it in Canvas');
  }
  const holder =
    fileStillReferenced(ctx, id) ?? (await linkedInPlace(ctx, file));
  if (holder) return keep(`${holder} still uses it`);
  if (fileItemIsOn(ctx, new Set([String(id)]), file)) {
    return keep('a file item in Canvas is on it');
  }
  await deleteFile(id);
  ctx.deletedFiles.add(String(id));
  forgetLeftFile(ctx, id);
  ctx.log.verbose(
    `Deleted Canvas file ${id} ("${visible(title)}"), which an earlier run had left.`,
  );
  return undefined;
}

/**
 * What to say of a Canvas file that answers to a recorded id under another one,
 * or null when it is the recorded file.
 *
 * Other bytes uploaded over a file have an id of their own, and the old id
 * answers with them. An upload of this course moves its rows along, so an id
 * the state has never had is one that somebody else's upload made, and those
 * bytes are nowhere here. A prune goes by the id the row holds, so it is not
 * about that file.
 */
function replacedBySomebody(ctx, fileId, currentId) {
  if (currentId == null || String(currentId) === String(fileId)) return null;
  const had = earlierIdsOf(ctx.state, fileId).map(String);
  if (had.includes(String(currentId))) return null;
  return (
    'somebody uploaded other bytes over it in Canvas, and those are file ' +
    `${currentId}, which no run brought here. Download it from the Files area ` +
    'of the course to have it here, or delete it there'
  );
}

/**
 * How many unused files are asked for their lock one by one, before the list of
 * the course's files is read for them (`foreseeUnusedFiles`).
 */
const ASKED_EACH = 10;

/**
 * What Canvas says of the embedded files that nothing here points at any more:
 * which ones are locked there, and which ones a prune would be sent to delete
 * and would leave, each with why. The name of a file, its lock and which file
 * answers to its id are Canvas's to say, and no module item is on these for the
 * gather to have read them by. So this asks for each, one request a file, as the
 * prune itself does right before the delete (`deleteCanvasFile`). Only a
 * `status` and a prune ask, the prune before its question or in its dry run.
 * One that Canvas will not give is left as the plan has it. A file item that
 * the prune takes off first holds its file no longer.
 *
 * Where only the lock is asked, the list of the course's files says it for all
 * of them, at one request for every hundred files of the course: of a file that
 * no delete is planned for, as in a `status`, and of every one before a prune
 * that writes (`locksOnly`), which asks for each again right before its delete.
 * Up to `ASKED_EACH` of them are asked one by one all the same, and so is one
 * the list does not have: a file that was replaced answers to its old id.
 *
 * @param {object} plan - What `plan()` returned.
 * @param {object} options - As for `applyPlan`.
 * @param {boolean} [options.locksOnly] - Say only which ones are locked.
 * @returns {Promise<{kept: Map<string, string>, locked: Set<string>,
 *   gone: Set<string>}>} By the path of the file. `gone` are the ones Canvas no
 *   longer has: a prune has only their row to drop.
 */
async function foreseeUnusedFiles(plan, options) {
  const ctx = createContext(plan, {
    ...options,
    state: structuredClone(options.state),
  });
  for (const { type, folder, itemPath } of plan.actions) {
    if (type === 'delete-canvas-module') {
      deleteModuleFromState(ctx.state, folder);
    }
    if (type === 'delete-canvas-item') deleteItem(ctx.state, itemPath);
  }
  const deletes = new Map(
    plan.actions
      .filter(({ type }) => type === 'delete-canvas-file')
      .map((action) => [action.itemPath, action]),
  );
  const kept = new Map();
  const locked = new Set();
  const gone = new Set();
  // The gather read the ones that a file item went away from.
  const unused = plan.orphans.canvas.filter(
    ({ kind, leftByItem, canvasFileId }) =>
      kind === 'file' && !leftByItem && canvasFileId != null,
  );
  const lockOnly = new Set(
    unused.filter(
      ({ itemPath }) => options.locksOnly || !deletes.has(itemPath),
    ),
  );
  const listed = new Map(
    lockOnly.size > ASKED_EACH
      ? ((await courseFilesOf(ctx)).files ?? []).map((file) => [
          String(file.id),
          file,
        ])
      : [],
  );
  for (const orphan of unused) {
    const { itemPath: ref, canvasFileId: id } = orphan;
    let file = lockOnly.has(orphan) ? listed.get(String(id)) : undefined;
    try {
      file ??= await getFile(id);
    } catch (err) {
      if (!isNotFound(err)) {
        ctx.log.warn(
          `  [${ctx.tag}] Canvas file ${id} for ${visible(ref)} could not be read ` +
            `(${err.message}), so this says of it what the sync state does.`,
        );
      } else {
        gone.add(ref);
      }
      continue;
    }
    if (uploadedPublished(file) === false) locked.add(ref);
    const action = deletes.get(ref);
    if (!action || options.locksOnly) continue;
    const holder = fileStillReferenced(ctx, file.id, {
      exceptFileRefs: [ref, ...(action.alsoPaths || [])],
      exceptDropped: true,
    });
    const why = !isCalledAs(
      file.display_name,
      ref,
      ctx.state.files?.[ref]?.canvas_name,
    )
      ? `it is called "${visible(file.display_name)}" on Canvas now`
      : holder
        ? `${visible(holder)} still uses it`
        : replacedBySomebody(ctx, id, file.id);
    if (why) kept.set(ref, why);
  }
  return { kept, locked, gone };
}

/**
 * Delete an embedded binary nothing in the course points at any more, and take
 * its `state.files` row with it.
 *
 * The planner found this one: it read every markdown item in `course/`, proved
 * it had seen all of them, and found no reference to this row's path
 * (`planEmbeddedFileOrphans` in `lib/sync/plan.js`). What is left here is the
 * half a pure function cannot do — ask Canvas whether the file is still the one
 * the row describes, and then remove it.
 *
 * **The name is the leg that says "still ours".** `deleteRenamedFile` above
 * compares a `display_name` to prove a file was orphaned; here it proves the
 * opposite thing, that nobody has taken the file over. Uploads go up under
 * `on_duplicate=overwrite` and their local basename, so a row's file is called
 * the basename of that row's path — unless somebody renamed it in Canvas by
 * hand, which is somebody saying this file is theirs now. A file that has been
 * renamed on Canvas is left alone, and so is one that other bytes went over in
 * the Files area (`replacedBySomebody`). The report names it, and the row goes:
 * no later prune would take the file, and each one would list it again.
 *
 * **Otherwise a row is never dropped while its file is still there.** The row is
 * the only thing in this repo that knows the file exists: nothing else in
 * `course/` references it and no other prune reaches it, so a row dropped
 * without its file strands that file for good. Every path out of here therefore
 * either deletes both or keeps both — a Canvas file that has gone missing
 * loses its row and is reported as gone already, and a Canvas file another row
 * or an icon still names counts as kept by that holder rather than by this row.
 * A file item that still names it keeps the row as well: its delete, or that of
 * its module, was to come first and failed, and the delete of a module leaves
 * the files in it. The planner asks about the holders first, so one is found
 * here only when something went otherwise than planned: such a delete failed,
 * or the recorded id answers with a file that replaced this one. The row of a
 * file item that is gone on both sides is no holder: this run drops it, later
 * than this.
 *
 * **A file that stays is not in `applied`**, so that no report counts it as
 * deleted. It is in `kept`, with what kept it, and the handler returns false.
 *
 * A failed delete throws rather than being swallowed. This action *is* the
 * delete, so a failure is the whole of it: `applyPlan` records the error, the
 * row stays, and the report says the file is still in the course Files area
 * instead of claiming a cleanup that did not happen.
 */
async function deleteCanvasFile(ctx, action) {
  if (action.leftByItem) return deleteLeftFile(ctx, action);
  const ref = action.itemPath;
  const files = ctx.state.files || {};
  const row = files[ref];
  // Already swept — by an earlier run whose state save landed, or by a
  // `delete-module` that cleared the rows under a folder it destroyed.
  if (!row) return;

  // Every row the plan found unused on this one file.
  const refs = [ref, ...(action.alsoPaths || [])];
  const dropRow = () => {
    for (const each of refs) delete files[each];
    ctx.invalidate();
  };
  const keep = (why) => {
    ctx.kept.push({ itemPath: ref, why });
    return false;
  };
  // Somebody's by now: said once, by the prune that finds it so, and then
  // forgotten. No prune would ever take it, and each would name it again.
  const leave = (why) => {
    dropRow();
    ctx.kept.push({ itemPath: ref, why, forgotten: true });
    return false;
  };

  const fileId = row.canvas_file_id;
  if (fileId == null) {
    // A row naming no file cannot strand one.
    dropRow();
    return;
  }

  let file;
  try {
    file = await getFile(fileId);
  } catch (err) {
    if (!isNotFound(err)) {
      ctx.skipped.push({
        kind: 'file',
        reason: 'file-unreadable',
        moduleFolder: ref.split('/')[0],
        itemPath: ref,
        action: action.type,
        remedy:
          `Canvas file ${fileId} could not be read (${err.message}), so it ` +
          'was not deleted and the sync state still names it. Run the ' +
          'command again.',
      });
      return keep('Canvas would not say what is in it');
    }
    // Gone from Canvas already. There is nothing to strand, so the dead row
    // goes: leaving it would have every later run report the same orphan.
    ctx.log.verbose(
      `Canvas file ${fileId} is already gone; dropped ${visible(ref)}.`,
    );
    dropRow();
    return { goneThere: true };
  }

  const name = file && file.display_name;
  const currentId = (file && file.id) ?? fileId;
  if (!isCalledAs(name, ref, row.canvas_name)) {
    return leave(`it is called "${visible(name)}" on Canvas now`);
  }

  // The recorded id may answer with a file that replaced this one, which another
  // row holds under its own id. So both are asked about.
  const except = { exceptFileRefs: refs, exceptDropped: true };
  const holder =
    fileStillReferenced(ctx, fileId, except) ??
    fileStillReferenced(ctx, currentId, except);
  if (holder) {
    // A file item that was to go in this run and did not, with its module for
    // instance. The delete of a module leaves its files, so without this row
    // no later run would know of the file once the item is gone.
    const wrapped = fileItemRows(ctx.state).some(([, item]) =>
      [fileId, currentId].map(String).includes(String(item.canvas_id)),
    );
    if (wrapped) {
      repointReplacedFile(ctx, fileId, currentId);
      return keep(`${visible(holder)} still uses it`);
    }
    // Reachable through something else, so the file stays and only this row's
    // duplicate bookkeeping goes.
    ctx.log.verbose(
      `Left Canvas file ${fileId} ("${visible(name)}") alone: ${visible(holder)} still names ` +
        `it. Dropped the dead row for ${visible(refs.join(' and '))}.`,
    );
    dropRow();
    return keep(`${visible(holder)} still uses it`);
  }

  const theirs = replacedBySomebody(ctx, fileId, currentId);
  if (theirs) return leave(theirs);

  await deleteFile(fileId);
  ctx.deletedFiles.add(String(fileId));
  dropRow();
  ctx.log.verbose(
    `Deleted the orphaned Canvas file ${fileId} ("${visible(name)}"): nothing under ` +
      'course/ embeds it any more.',
  );
}

/**
 * The publish state Canvas's answers to a write show, or undefined when none
 * does. The object goes first: `item` can be the one the gather read before the
 * object was written, and the two share one state.
 */
function publishedNow(item, content) {
  return (
    normaliseBoolean(
      (content && content.published) ?? (item && item.published),
    ) ?? undefined
  );
}

/**
 * Whether a file is published, as the answer to its upload says it: Canvas
 * shows a file's publish state as `locked`. A first upload is unlocked, and
 * other bytes uploaded under the name of a locked file stay locked (measured on
 * 25 December 2026). Undefined when the answer does not say.
 */
function uploadedPublished(file) {
  const locked = normaliseBoolean(file && file.locked);
  return locked === null ? undefined : !locked;
}

/**
 * Record what a Canvas-side write settled, for both sides at once.
 *
 * `canvas_hash` is rebuilt from the module item Canvas handed back and the
 * content object it stored; `local_hash` is the caller's `localHash`, the hash
 * of the bytes the write sent (`sentHashOf`). Only a caller with nothing of the
 * kind falls back to the file as it sits on disk, which is the file that
 * produced the write unless somebody saved it in the meantime.
 *
 * `title` and `indent` are recorded beside them because neither is inside
 * either hash on the local side, and both can move without the content behind
 * them moving: renaming a file whose title is derived from its name, or
 * dragging one into a subfolder, changes what Canvas should be told and leaves
 * `local_hash` exactly where it was. The row is the only baseline the planner
 * can ask (`hasTitleChanged`, `hasIndentChanged` in `lib/sync/plan.js`), so
 * every write has to leave one. Canvas's own echo wins over what was asked for,
 * on both: what the module item now says is what the next gather will read.
 *
 * A create or a placement carries its `predecessors`, and an item new to the
 * module's `item_order` goes in after the nearest of them rather than at the
 * end. That order is the base of the next run's ordering comparison, and an
 * item added between two others recorded last differs from both sides as soon
 * as Canvas drifts, which reads as both sides having reordered.
 *
 * `published` is left out by an update, whose row keeps the state it had: the
 * write did not touch it, and what a gather read of it since is for
 * `planPublishState` to weigh.
 */
function recordCanvasWrite(
  ctx,
  action,
  { item, content, canvasId, pageUrl, localHash, published },
) {
  const canvasType = action.canvasType;
  let canvasHash;
  let canvasMarkdownHash;
  try {
    canvasHash = canvasFingerprint({ item, content }, canvasType);
    canvasMarkdownHash = canvasMarkdownFingerprint(
      { item, content },
      canvasType,
      settledBy(ctx.state, ctx.instanceOrigin),
    );
  } catch (err) {
    ctx.log.verbose(
      `No fingerprint for ${visible(action.itemPath)}: ${err.message}`,
    );
  }

  recordRow(
    ctx,
    action.folder,
    action.itemPath,
    {
      canvas_type: canvasType,
      canvas_id: canvasId ?? undefined,
      page_url: pageUrl ?? undefined,
      module_item_id: item && item.id != null ? item.id : undefined,
      title: item && item.title != null ? item.title : action.title,
      indent: item && item.indent != null ? item.indent : action.indent,
      external_url:
        item && item.external_url != null ? item.external_url : undefined,
      published,
      local_hash:
        canvasType === 'sub_header'
          ? subHeaderHash({ title: action.title, indent: action.indent })
          : (localHash ?? localHashOf(ctx, action.itemPath)),
      canvas_hash: canvasHash,
      canvas_markdown_hash: canvasMarkdownHash ?? undefined,
      // For a file, its `modified_at`: the clock its fingerprint reads and the
      // one `gatherCanvas` times it by, so the row says what the next run reads.
      canvas_updated_at: canvasTimestamp(content, canvasType),
    },
    { predecessors: baseSlotOf(action) },
  );
  // Where the item was going, it is (`makeOnNewFile`), or the file here went
  // back to what it was.
  delete getItem(ctx.state, action.itemPath).entry.next_file;
  delete getItem(ctx.state, action.itemPath).entry.next_sha256;
  delete getItem(ctx.state, action.itemPath).entry.locked_place;
  // And Canvas has the body that names the files its links lead to here.
  delete getItem(ctx.state, action.itemPath).entry.relink;
  // A new module item, on a file that may have been locked before it.
  if (!ctx.canvasContent.has(String(item?.id))) {
    noteFoundLock(ctx, action.itemPath);
  }
}

/**
 * Record the object a create has just made, before anything places it.
 *
 * The object and its module item are two requests, and the second can fail: a
 * permission error, a timeout on a POST that is never retried, a kill. With
 * nothing recorded in between, the object's id was lost, the next run read the
 * file as new and created a second object beside the first. So the id goes
 * into the row as soon as Canvas has handed it out, and the state is saved
 * there and then. The row carries no `module_item_id` and no fingerprints,
 * which is what tells the next plan to place this object rather than create
 * one (`awaitsPlacement` in `lib/sync/plan.js`), and makes it push the file
 * once more when the placement turns out to have landed after all.
 *
 * It carries the publish state the object was made with, so that a run that
 * stops here is finished by the next one: a file is published by its first
 * upload, and one that is not to be has its state recorded as something to
 * change, which the next request does (`lockUnpublished`). A file that replaces
 * a locked one of its name stays locked, and so does a locked one that got its
 * own bytes again (`keepLocked`), which `content` says.
 */
function recordCreatedObject(
  ctx,
  action,
  { canvasId, pageUrl, content, saidPublished = false, sent = null },
) {
  if (canvasId == null && pageUrl == null) return;
  // The row enters `item_order` here, so it takes its slot here too.
  recordRow(
    ctx,
    action.folder,
    action.itemPath,
    {
      canvas_type: action.canvasType,
      canvas_id: canvasId ?? undefined,
      page_url: pageUrl ?? undefined,
      title: action.title,
      published:
        action.leavePublished || action.placing
          ? undefined
          : action.canvasType === 'file'
            ? saidPublished || (uploadedPublished(content) ?? true)
            : publishedNow(null, content),
    },
    { predecessors: baseSlotOf(action) },
  );
  if (sent) {
    const row = getItem(ctx.state, action.itemPath).entry;
    row.next_file = canvasId;
    row.next_sha256 = sent;
    noteFoundLock(ctx, action.itemPath);
  }
  // With the address in the same save: a run can end before the module item.
  if ((!action.placing || action.takesUp) && !ctx.rehearses) {
    markLinkers(ctx, action.itemPath);
  }
  ctx.save(ctx.state);
}

/**
 * Create the Canvas object an item stands for, place it in its module, and
 * record both — or throw, saying why, and record no more than the object.
 *
 * There is no third way out on purpose. `applyPlan` reads a handler that
 * returns as a handler that succeeded, so a `return` from here puts the action
 * in `applied` and the run reports an item it did not create. Every branch
 * below therefore either resolves what the module item will point at or
 * throws, and the type that cannot be resolved is the one that gets a create
 * planned for it again on the next run, which is what makes stopping cheap.
 */
async function createCanvasItem(ctx, action) {
  const moduleId = moduleIdFor(ctx, action);
  if (moduleId == null) {
    throw new Error(
      `no Canvas module id for ${visible(action.folder)}; the module was not created.`,
    );
  }

  const canvasType = action.canvasType;
  const common = {
    title: action.title,
    type: CANVAS_ITEM_TYPES[canvasType],
    indent: action.indent ?? undefined,
  };

  if (!common.type) {
    throw new Error(
      `${visible(action.itemPath)} declares canvas_type "${canvasType}", which Canvas ` +
        'has no module item type for.',
    );
  }

  let content = null;
  let canvasId = null;
  let pageUrl = null;
  // Read once, and what the row's `local_hash` is built from (`sentHashOf`).
  let text = readItemText(ctx, action.itemPath);
  let frontmatter = frontmatterOfText(text);
  refuseNonWebLink(action, frontmatter);
  let binaryHash;
  let unresolved = false;
  // The file a new published file item leaves locked (`newItemLeavesLock`).
  let leftLocked = null;

  if (
    canvasType === 'page' ||
    canvasType === 'assignment' ||
    canvasType === 'discussion'
  ) {
    // A placement names the object the row already holds (`planPlacement` in
    // `lib/sync/plan.js`), so the write is an update, and a 404 on it means
    // the object is gone and is created again.
    const written = await writeContent(ctx, action, {
      canvasId: action.placing ? (action.pageUrl ?? action.canvasId) : null,
      raw: text ?? undefined,
    });
    content = written.result;
    canvasId = written.canvasId;
    pageUrl = written.pageUrl;
    text = written.raw;
    frontmatter = written.frontmatter;
    unresolved = written.unresolved;
    recordCreatedObject(ctx, action, { canvasId, pageUrl, content });
  } else if (canvasType === 'file') {
    const uploaded = await writeFileContent(ctx, action, { text });
    content = uploaded.result;
    canvasId = content.id;
    binaryHash = uploaded.binaryHash;
    if (newItemLeavesLock(ctx, action, content)) {
      const { ref, wentOver, was } = uploaded;
      leftLocked = { ref, ...(wentOver && { wentOver, was }) };
    }
    recordCreatedObject(ctx, action, {
      canvasId,
      pageUrl: null,
      content,
      saidPublished: leftLocked !== null,
    });
    content = await lockUnpublished(ctx, action, uploaded);
  } else if (canvasType === 'quiz') {
    // Which quiz an item names is resolved against the course's quiz list, by
    // id and then by title — push's rule, kept whole because it is the one that
    // survives a QTI package being imported twice. A quiz it cannot resolve
    // throws, and the reason it throws with is the half of the answer that says
    // what to do: an import that has not happened yet is a different problem
    // from two quizzes sharing a title.
    const descriptor = await pushQuiz(
      ctx.courseId,
      {
        title: action.title,
        canvasId: null,
        position: action.position,
        indent: action.indent,
        frontmatter,
      },
      false,
    );
    canvasId = descriptor.contentId;
  } else if (canvasType === 'external_tool') {
    // Called for the launch-URL check and the refusal it can raise, not for
    // what it returns: the module item carries the URL itself, so
    // `moduleItemIdentity` builds it from this same frontmatter.
    await pushExternalTool(
      ctx.courseId,
      {
        title: action.title,
        position: action.position,
        indent: action.indent,
        frontmatter,
      },
      false,
    );
  } else if (canvasType === 'external_url' && !frontmatter.external_url) {
    throw new Error(
      `${visible(action.itemPath)} declares canvas_type external_url but names no ` +
        'external_url in its frontmatter.',
    );
  }

  // Read as late as it can be, after the object exists, so a run that fails
  // before this point has not listed the module for nothing.
  const position = await placementFor(ctx, moduleId, action);
  let item;
  try {
    item = await ctx.canvas.createModuleItem(ctx.courseId, moduleId, {
      ...common,
      position,
      ...moduleItemIdentity(canvasType, { canvasId, pageUrl, frontmatter }),
    });
  } catch (err) {
    // A POST that timed out may still have landed and shifted the module.
    forgetModulePositions(ctx, moduleId);
    throw err;
  }
  noteCreatedModuleItem(ctx, moduleId, item, position);

  if (REFERENCE_TYPES.has(canvasType) && canvasType !== 'quiz') {
    // The module item is the whole of these, so it is also their content id.
    canvasId = canvasType === 'sub_header' ? null : item.id;
  }

  // Before the row is recorded, so `local_hash` takes the line in.
  const titleWritten = await writeTitleIfAbsent(
    ctx,
    action.itemPath,
    action.title,
  );
  const live = publishedNow(item, content);
  const recorded = getItem(ctx.state, action.itemPath)?.entry.published;
  // An object that was there already can have been published or unpublished in
  // Canvas since, which the gather could not see without its module item. Where
  // the file did not move, the row keeps what it had and the next run settles
  // it, now that there is an item to read.
  const unmoved = action.placing && action.published === recorded;
  const settled = action.leavePublished
    ? live === action.published
    : !unmoved || live === recorded;
  recordCanvasWrite(ctx, action, {
    item,
    content,
    canvasId,
    pageUrl,
    // Of a file left locked the row says what the item says here, so that the
    // next run reads the lock as set in Canvas.
    published: leftLocked ? true : settled ? live : undefined,
    localHash: sentHashOf(ctx, action.itemPath, {
      text,
      binaryHash,
      titleWritten,
      title: action.title,
    }),
  });
  if (unresolved) noteUnresolved(ctx, action);
  if (canvasType === 'file' && live === action.published) {
    forgetLock(ctx, canvasId);
  }

  if (leftLocked) {
    ctx.closedByMove.push({
      ...leftLocked,
      moduleItemId: item.id,
      movedLock: false,
    });
    return;
  }
  if (live === undefined || live === action.published) return;
  if (action.takePublished) {
    publishLocalItem(ctx, { ...action, published: live });
  } else if (!action.leavePublished && action.published != null && settled) {
    // After the row is recorded, so that a request that fails leaves a state
    // the next run reads as still to change.
    await publishCanvasItem(ctx, {
      ...action,
      canvasModuleId: moduleId,
      moduleItemId: item.id,
    });
  }
}

/**
 * Publish or unpublish an item on Canvas, through its module item: that is one
 * endpoint for every type, and it takes the object behind the item along.
 *
 * A refusal to unpublish is what Canvas does with an item that has submissions.
 * It is no failure of the run, and asking again would not help, so it goes under
 * "Skipped" with what the author can do. The row keeps the state it had.
 */
async function publishCanvasItem(ctx, action) {
  const found = getItem(ctx.state, action.itemPath);
  const { published } = action;
  // New contents went up for it earlier in this run, and their file is locked.
  if (!published && ctx.lockedItems.has(action.itemPath)) {
    if (found) found.entry.published = false;
    noteFoundLock(ctx, action.itemPath);
    return;
  }
  // An update earlier in this run took the item to a file that somebody had
  // locked, and left it so (`lockStays`). What it ends as is known at the end of
  // the run (`settleFoundLocks`).
  const met =
    published &&
    !action.afterClosers &&
    foundByMove(ctx, moduleItemIdFor(ctx, action));
  if (met) {
    met.publish = action;
    return false;
  }
  const isFile = action.canvasType === 'file' && found;
  // Another file item on the same file was published in this run, which opened
  // the file and published every item on it: an item read 0.9 seconds after the
  // request for the other one said so (measured on 26 December 2026).
  if (isFile && published && ctx.published.has(String(found.entry.canvas_id))) {
    found.entry.published = true;
    noteFoundLock(ctx, action.itemPath);
    return;
  }
  let item;
  try {
    item = await ctx.canvas.updateModuleItem(
      ctx.courseId,
      moduleIdFor(ctx, action),
      // An update earlier in this run may have made the module item again.
      moduleItemIdFor(ctx, action),
      { published },
    );
  } catch (err) {
    if (published || !isRefusal(err)) throw err;
    skipUnpublish(ctx, action);
    return false;
  }
  const live = normaliseBoolean(item && item.published);
  if (live !== null && live !== published) {
    if (!published) {
      skipUnpublish(ctx, action);
      return false;
    }
    throw new Error(
      `Canvas answered the request to publish ${visible(action.itemPath)} without ` +
        'publishing it. Look at the item in Canvas.',
    );
  }
  if (found) found.entry.published = published;
  if (isFile) {
    const id = String(found.entry.canvas_id);
    forgetLock(ctx, id);
    if (published) {
      noteOpened(ctx, action.itemPath, found.entry);
      ctx.published.add(id);
    } else {
      ctx.published.delete(id);
      ctx.lockedForItems.add(id);
    }
    noteFoundLock(ctx, action.itemPath);
    // The state of the item is that of its file.
    for (const [ref, { file }] of ctx.uploads) {
      if (String(file.id) !== id) continue;
      noteLock(ctx, ref, { ...file, locked: !published });
    }
  }
}

/**
 * Note a file that was locked when the run began and that the publish of a file
 * item opened, for the report: the item says `published: true`, and the file is
 * open wherever a page shows it.
 */
function noteOpened(
  ctx,
  itemPath,
  { canvas_id: fileId, module_item_id: item },
) {
  const ref = binaryRefOf(ctx, itemPath);
  const ids = [fileId, ...earlierIdsOf(ctx.state, fileId)].map(String);
  const seen = [...ctx.canvasContent.values()].find(
    (cached) =>
      cached?.item?.type === 'File' && ids.includes(String(cached.content?.id)),
  );
  const wasLocked = seen
    ? uploadedPublished(seen.content) === false
    : ids.some((id) => ctx.closedByItems.has(id));
  if (ref === null || !wasLocked) return;
  ctx.opened.push({ ref, fileId, itemPath, moduleItemId: item });
}

/** What `noteOpened` found that is open still, by the paths there are now. */
const openedFiles = (ctx) =>
  ctx.opened
    .filter(({ fileId }) => ctx.published.has(String(fileId)))
    .map(({ moduleItemId, itemPath, ref, fileId }) => {
      const [now = itemPath] =
        fileItemRows(ctx.state).find(
          ([, row]) => String(row.module_item_id) === String(moduleItemId),
        ) ?? [];
      return {
        ref: binaryRefOf(ctx, now) ?? ref,
        fileId,
        itemPath: now,
        pages: ctx.shownBy.get(ref) ?? [],
      };
    });

/**
 * Note which unpublished file items had a file closed and are off it now, as far
 * as the state said so when the run began. One that an earlier run took off, and
 * died before it opened the file, has no name any more.
 */
function nameClosers(ctx, ref, ids) {
  const names = [...ids]
    .flatMap((id) => [id, ...earlierIdsOf(ctx.state, id)])
    .flatMap(
      (id) =>
        ctx.closedByItems.get(String(id)) ??
        ctx.closersBefore.get(String(id)) ??
        [],
    )
    .filter((id) => ctx.goneItems.has(id) || ctx.missingItems.has(id))
    .map((id) => ctx.pathsAtStart.get(id))
    .filter(Boolean);
  if (names.length > 0) ctx.hadLocked.set(ref, [...new Set(names)].sort());
}

function skipUnpublish(ctx, action) {
  ctx.skipped.push({
    kind: 'item',
    reason: 'cannot-unpublish',
    moduleFolder: action.folder,
    itemPath: action.itemPath,
    action: 'publish-canvas-item',
    remedy: UNPUBLISH_REFUSED,
  });
}

/**
 * Have the row of an unpublished file item say published while an upload goes
 * over the file it names, which Canvas then may open. The item may be on its way
 * to another file: the one the row names stays as it is then, and so does the
 * row, up to the save that puts it on the other one.
 */
function mayComeOpen(ctx, action, previous) {
  if (action.publishedOnCanvas !== false) return;
  const row = getItem(ctx.state, action.itemPath)?.entry;
  // Published already, or `keepLocked` did this.
  if (row?.published !== false) return;
  if (previous && String(previous.id) !== String(row.canvas_id)) return;
  recordHalfway(ctx, action.itemPath);
  ctx.save(ctx.state);
}

/**
 * Keep a file that is not published on Canvas that way through an upload.
 *
 * Other bytes under the same name replace the file and keep its lock, and after
 * the same bytes `keepLocked` has locked it again. A file under another name is a
 * new one, which Canvas publishes, and `lockUnpublished` locks it before a module
 * item is made on it. So there is nothing left to do, and `file` says so, unless
 * Canvas did not say in its answers whether the file is locked.
 *
 * From an upload over its own file to the lock the row says published, which is
 * what Canvas then may have (`mayComeOpen`). A run that stops there would
 * otherwise leave a row that reads as somebody having published the file in
 * Canvas, and the next run would publish the solutions here as well. One that
 * fails and goes on asks Canvas (`settleHalfway`).
 *
 * @returns {(moduleId: any, moduleItemId: any, file: object) => Promise<void>}
 *   Unpublishes it, through the module item the file is behind by then, unless
 *   `file`, the file after the upload, says it is locked as it was.
 */
function keepUnpublished(ctx, action) {
  if (action.publishedOnCanvas !== false) return async () => {};
  const recorded = getItem(ctx.state, action.itemPath)?.entry.published;
  return async (moduleId, moduleItemId, file) => {
    if (uploadedPublished(file) !== false) {
      await ctx.canvas.updateModuleItem(ctx.courseId, moduleId, moduleItemId, {
        published: false,
      });
    }
    if (recorded === false) recordUnpublished(ctx, action.itemPath);
  };
}

/** The same for a module, which takes nothing in it along (`updateModule`). */
async function publishCanvasModule(ctx, action) {
  const { published, record = true } = action;
  const module = await updateModule(ctx.courseId, moduleIdFor(ctx, action), {
    published,
  });
  const live = normaliseBoolean(module && module.published);
  if (live !== null && live !== published) {
    throw new Error(
      `Canvas answered the request to ${published ? 'publish' : 'unpublish'} ` +
        `the module of ${visible(action.folder)} without doing it. Look at the module ` +
        'in Canvas.',
    );
  }
  if (record) getModule(ctx.state, action.folder).published = published;
}

/**
 * Bring the module item in line with the local file, and only when it is not
 * already: a PUT that changes nothing is a request the no-op sync must not make.
 */
async function alignModuleItem(ctx, moduleId, moduleItemId, wanted) {
  if (moduleItemId == null) return null;
  const cached = ctx.canvasContent.get(String(moduleItemId));
  const live = cached ? cached.item : null;
  const changes = {};
  if (live == null || String(live.title ?? '') !== String(wanted.title ?? '')) {
    changes.title = wanted.title;
  }
  if (live == null || Number(live.indent ?? 0) !== Number(wanted.indent ?? 0)) {
    changes.indent = wanted.indent ?? 0;
  }
  if (
    wanted.externalUrl !== undefined &&
    (live == null || live.external_url !== wanted.externalUrl)
  ) {
    changes.externalUrl = wanted.externalUrl;
  }
  if (
    wanted.newTab !== undefined &&
    live != null &&
    Boolean(live.new_tab) !== Boolean(wanted.newTab)
  ) {
    changes.newTab = wanted.newTab;
  }
  if (Object.keys(changes).length === 0) return live;
  return ctx.canvas.updateModuleItem(
    ctx.courseId,
    moduleId,
    moduleItemId,
    changes,
  );
}

/**
 * The Canvas file a `file` item stands for, as the gather already read it, and
 * only when this write is not going to replace it.
 *
 * The skipped-upload path below is the one caller, and it needs this for one
 * reason: `recordCanvasWrite` rebuilds `canvas_hash` from the module item *and*
 * the object behind it, and a `file`'s half of that is `display_name`, `size`
 * and `modified_at`. Record the row with no content object and all three go in
 * as null, which no gather ever produces — the item would read as changed on
 * Canvas on the very next run and pull the remote copy over the author's file.
 * Nothing was written to the object, so what the gather read is still true.
 *
 * **A miss is answered with `null`, and the caller then uploads after all.**
 * The cache misses for real: `gatherCanvas` records `contentObject: null` when
 * `GET /files/:id` fails, and that also leaves `canvasHash` null, which reads
 * as "Canvas unchanged" and lets the item reach this path. Skipping the upload
 * on the strength of a file nothing could read would write exactly the row
 * described above. Uploading is what this always did, so it is what a run that
 * cannot prove otherwise goes back to.
 */
function cachedFileFor(ctx, action, moduleItemId) {
  if (action.canvasType !== 'file' || !action.contentUnchanged) return null;
  if (moduleItemId == null) return null;
  const cached = ctx.canvasContent.get(String(moduleItemId));
  return (cached && cached.content) || null;
}

/**
 * The module item as Canvas holds it at this moment, or `null` when it is not
 * there.
 *
 * Live rather than the gathered copy, for the one caller that needs it: an
 * upload of a `file` item's binary that came back under a new id. What the
 * gather read predates the upload, so it cannot say whether Canvas repointed
 * the item at the replacement, and it predates this run's earlier writes, which
 * may have moved the item since. Both are what the caller is asking.
 *
 * A 404 is an answer, not a failure: the item was deleted behind this run's
 * back, so there is nothing to delete and no position to keep, and the caller
 * creates the item as though it never had one. A missing id says the same
 * without asking. Any other failure propagates, as every request in the update
 * does, because guessing which kind of change the upload made is how the caller
 * would delete a module item it should have kept.
 */
async function readModuleItem(ctx, action, moduleId, moduleItemId) {
  if (moduleItemId == null) return null;
  try {
    return await ctx.canvas.getModuleItem(ctx.courseId, moduleId, moduleItemId);
  } catch (err) {
    if (!isNotFound(err)) throw err;
    ctx.log.warn(
      `  [${ctx.tag}] Module item ${moduleItemId} for ${visible(action.itemPath)} is gone ` +
        'from Canvas; creating it again.',
    );
    return null;
  }
}

async function updateCanvasItem(ctx, action) {
  const moduleId = moduleIdFor(ctx, action);
  const moduleItemId = moduleItemIdFor(ctx, action);
  const canvasType = action.canvasType;
  const cachedFile = cachedFileFor(ctx, action, moduleItemId);
  let content = null;
  let canvasId =
    canvasType === 'file' ? fileIdFor(ctx, action) : (action.canvasId ?? null);
  let pageUrl = action.pageUrl ?? null;
  // Read once, and what the row's `local_hash` is built from (`sentHashOf`).
  let text = readItemText(ctx, action.itemPath);
  let frontmatter = frontmatterOfText(text);
  refuseNonWebLink(action, frontmatter);
  let binaryHash;
  let unresolved = false;
  // The module item of an object this run had to make again.
  let placed = null;
  let madeAgain = false;

  if (
    canvasType === 'page' ||
    canvasType === 'assignment' ||
    canvasType === 'discussion'
  ) {
    const written = await writeContent(ctx, action, {
      canvasId,
      raw: text ?? undefined,
    });
    content = written.result;
    canvasId = written.canvasId;
    pageUrl = written.pageUrl;
    text = written.raw;
    frontmatter = written.frontmatter;
    unresolved = written.unresolved;
    madeAgain = written.madeAgain;
    if (written.madeAgain && moduleItemId != null) {
      placed = await placeMadeAgain(ctx, action, {
        moduleItemId,
        home: homeModuleOf(ctx, moduleItemId, moduleId),
        made: { canvasId, pageUrl, content },
      });
    }
  } else if (cachedFile) {
    // The planner proved the binary is the one Canvas already holds, so the
    // upload is not merely wasteful. Canvas keys an upload on the filename: a
    // renamed wrapper sends the same bytes under a new name, gets a *new* file
    // id back, and the branch below then recreates the module item and deletes
    // the file every existing student link resolves to. All to change a string.
    content = cachedFile;
  } else if (canvasType === 'file') {
    const unpublishAgain = keepUnpublished(ctx, action);
    const uploaded = await writeFileContent(ctx, action, { text });
    content = await lockUnpublished(ctx, action, uploaded);
    binaryHash = uploaded.binaryHash;
    // The file it had, when its row named one that was replaced on Canvas.
    if (canvasId != null) canvasId = uploaded.left.previousId ?? canvasId;
    // Where the item is until a move later in this run takes it along.
    const home = homeModuleOf(ctx, moduleItemId, moduleId);
    if (canvasId != null && String(content.id) !== String(canvasId)) {
      const live = await readModuleItem(ctx, action, home, moduleItemId);
      // New bytes under the same name: Canvas replaced the file under a new id
      // and repointed this module item at it by itself. The item keeps its id
      // and its place, and the old id answers with the replacement now, so
      // there is nothing to recreate and nothing to clean up, and this falls
      // through to the shared tail like any other update. That tail records
      // the row from the gathered item when there is nothing to align, and
      // that item still names the old id. It does no harm: neither the row nor
      // the fingerprint reads a module item's `content_id`, so the row gets
      // the `canvas_hash` the next gather computes from the repointed item and
      // the file behind it.
      const replacedInPlace =
        live != null && String(live.content_id) === String(content.id);
      if (replacedInPlace) {
        // Canvas repointed the item, which proves the replacement without a
        // read. Any other row on the old id (the page that embeds the same
        // binary, a second wrapper) follows it.
        repointReplacedFile(ctx, canvasId, content.id);
        settleHolders(ctx, uploaded.ref, binaryHash, content);
      } else {
        // A renamed binary, a wrapper that names another one, or an old file
        // that is another row's as well: the upload made a separate file and
        // the item still points at the old one. A module item's content id
        // cannot be changed, so the item is recreated, at the position it held,
        // or the module would show it last and the next run would read that as
        // Canvas reordering the module. An item already gone has no position to
        // give.
        //
        // **The new item first, then the old one goes.** The other order left
        // a window with no link at all: a delete that landed and a create that
        // failed took the students' link away and left the new file placed
        // nowhere. Created at the old item's position, the new one pushes the
        // old one down a slot. Removing it leaves that slot empty, because
        // Canvas never renumbers a module after a delete, so the module keeps
        // a gap; the creates and moves after this place items by their
        // neighbour's live position (`canvasSlotAfter`), so the gap no longer
        // matters. This module's cached positions are stale from here on.
        forgetModulePositions(ctx, home);
        const replacement =
          (await madeBefore(ctx, action, home, content.id)) ??
          (await makeOnNewFile(ctx, action, home, content.id, live));
        if (moduleItemId != null) {
          ctx.replacedItems.set(String(moduleItemId), replacement.id);
        }
        // Recorded and saved before the cleanup below, so that this item's own
        // row already names the new file and the new module item whatever
        // happens next, and so that `deleteRenamedFile` does not find the row
        // answering "yes, I do" when it asks what still points at the old one.
        //
        // A published item whose new file was locked reads as unpublished until
        // the request at the end, and is recorded as that.
        const publishAgain =
          uploaded.relocked &&
          action.publishedOnCanvas === true &&
          !ctx.closedAnother.has(action.itemPath) &&
          !lockStays(ctx, action, content);
        const titleWritten = await writeAdoptedTitle(ctx, action);
        // Read while the row is still on the old file.
        const earlierIds = earlierIdsOf(ctx.state, canvasId);
        const nameBefore = nameBeforeRename(
          ctx,
          { itemPath: action.itemPath, moduleItemId },
          uploaded.left.previous,
        );
        // Of a file left locked the row says what the item says here, so that the
        // next run reads the lock as set in Canvas and not as an item that is
        // still to publish.
        const leftLocked =
          action.publishes === true &&
          uploadedPublished(content) === false &&
          lockStays(ctx, action, content);
        recordCanvasWrite(ctx, action, {
          item: replacement,
          content,
          canvasId: content.id,
          pageUrl: null,
          published: publishAgain ? false : leftLocked || action.published,
          localHash: sentHashOf(ctx, action.itemPath, {
            text,
            binaryHash,
            titleWritten,
            title: action.title,
          }),
        });
        // The row names the new module item from here on, and the old one is
        // still on Canvas: a run that ends before the delete below lands
        // leaves it there, and the next one removes it (`removeLeftItem`).
        const row = getItem(ctx.state, action.itemPath).entry;
        if (live != null) row.left_item = moduleItemId;
        // Nor would the next run know of the old file, which goes last.
        const previous = asItIsNow(ctx, uploaded.left.previous);
        const left = {
          ...uploaded.left,
          previous,
          previousId: canvasId,
          earlierIds,
          nameBefore,
        };
        markLeftFile(ctx, left, lockWasOf(ctx, moduleItemId));
        if (lockWasOf(ctx, moduleItemId)) markUnlock(ctx, canvasId, previous);
        ctx.save(ctx.state);
        // Closed on Canvas against the word here, and nothing told the plan that
        // the item goes to another file (`leavesChangedFile`).
        const untold =
          !action.takesLock &&
          !action.carriesLock &&
          action.publishedOnCanvas === false &&
          saysHere(ctx, action.itemPath) === true &&
          !closedHere(ctx, uploaded.ref, new Set([String(replacement.id)])) &&
          !closedByPlan(ctx, uploaded.ref, action.itemPath);
        if (
          uploadedPublished(content) === false &&
          !publishAgain &&
          (action.takesLock ||
            action.carriesLock ||
            action.heedsLock ||
            untold ||
            (ctx.lockedForPlace.has(String(content.id)) &&
              saysHere(ctx, action.itemPath) === true))
        ) {
          ctx.closedByMove.push({
            ref: uploaded.ref,
            moduleItemId: replacement.id,
            movedLock: action.carriesLock === true || untold,
            ...(uploaded.wentOver && { wentOver: true, was: uploaded.was }),
            ...(untold && !ctx.writesLocal && { kept: true }),
          });
        }
        if (live != null) {
          try {
            await ctx.canvas.deleteModuleItem(ctx.courseId, home, moduleItemId);
          } catch (err) {
            if (!isNotFound(err)) {
              // The new link is in place and recorded; the old one is still
              // there beside it, pointing at the old file. That file is kept,
              // because the old item still shows it, and the action fails so
              // the run says what is left to do by hand.
              throw new Error(
                'it is in the module on its new file (Canvas file ' +
                  `${content.id}), but its old module item ${moduleItemId}, on ` +
                  `Canvas file ${canvasId}, could not be removed (${shortReason(err)}). ` +
                  'So the module shows both, and the old file was kept. The ' +
                  'next `push` or `sync` removes that module item; or remove ' +
                  'it in Canvas by hand.',
                { cause: err },
              );
            }
          }
          ctx.goneItems.add(String(moduleItemId));
          delete row.left_item;
          ctx.save(ctx.state);
        }
        if (uploadedPublished(previous) === false) {
          ctx.perhapsLocked.push({
            ids: [canvasId],
            file: previous,
            own: lockWasOf(ctx, moduleItemId),
          });
        }
        await deleteRenamedFile(ctx, { itemPath: action.itemPath, ...left });
        // Last, so that failing it leaves nothing else half done.
        await unpublishAgain(home, replacement.id, content);
        if (publishAgain) {
          await publishCanvasItem(ctx, {
            ...action,
            canvasModuleId: home,
            moduleItemId: replacement.id,
            published: true,
          });
        }
        return;
      }
    }
    canvasId = content.id;
    await unpublishAgain(home, moduleItemId, content);
    // Its own file, by what Canvas makes of the name, and locked there: these
    // bytes are no more open to students than the ones before.
    if (
      uploadedPublished(content) === false &&
      action.publishedOnCanvas !== true &&
      saysHere(ctx, action.itemPath) === true
    ) {
      ctx.closedByMove.push({ ref: uploaded.ref, moduleItemId, stayed: true });
    }
    // Or the file is in the place of one that somebody had locked, and was
    // locked for that (`lockForPlace`): the item is closed with it.
    if (
      ctx.lockedForPlace.has(String(content.id)) &&
      uploadedPublished(content) === false &&
      saysHere(ctx, action.itemPath) === true
    ) {
      ctx.closedByMove.push({ ref: uploaded.ref, moduleItemId });
    }
  }

  const item =
    placed ??
    (await alignModuleItem(ctx, moduleId, moduleItemId, {
      title: action.title,
      indent: action.indent,
      ...(canvasType === 'external_url' || canvasType === 'external_tool'
        ? {
            externalUrl: frontmatter.external_url,
            ...newTabOf(canvasType, frontmatter),
          }
        : {}),
    }));

  const titleWritten = await writeAdoptedTitle(ctx, action);
  recordCanvasWrite(ctx, action, {
    item: item || {
      id: moduleItemId,
      title: action.title,
      indent: action.indent,
    },
    content,
    canvasId,
    pageUrl,
    // Only an adoption knows it: the two sides already agreed.
    published: action.published,
    localHash: sentHashOf(ctx, action.itemPath, {
      text,
      binaryHash,
      titleWritten,
      title: action.title,
    }),
  });
  if (unresolved) noteUnresolved(ctx, action);
  // Under another address than the items that link to it have on Canvas.
  if (madeAgain) markLinkers(ctx, action.itemPath);
  if (placed) {
    ctx.save(ctx.state);
    await removeLeftItem(ctx, action);
  }
}

/**
 * Give a page, an assignment or a discussion that was gone from Canvas and was
 * made again a module item of its own, where the old one is or was.
 *
 * A module item stays on the object it was made for, and Canvas takes it away
 * with that object (measured for a page and an assignment deleted through the
 * API, on 27 December 2026). So the new object was in no module, and its row
 * named an item that is not there: later runs called the file an orphan, and a
 * prune deleted it here.
 *
 * The row has the new object before its item is made, as after a create
 * (`recordCreatedObject`), so a run that ends in between has the next one place
 * it. An old item that Canvas still lists goes last (`left_item`).
 */
async function placeMadeAgain(ctx, action, { moduleItemId, home, made }) {
  recordCreatedObject(ctx, action, made);
  const row = getItem(ctx.state, action.itemPath).entry;
  delete row.module_item_id;
  delete row.local_hash;
  delete row.canvas_hash;
  delete row.canvas_markdown_hash;
  row.left_item = moduleItemId;
  ctx.save(ctx.state);

  const live = await readModuleItem(ctx, action, home, moduleItemId);
  if (live == null) delete row.left_item;
  const was = ctx.canvasContent.get(String(moduleItemId))?.item;
  forgetModulePositions(ctx, home);
  const item = await ctx.canvas.createModuleItem(ctx.courseId, home, {
    title: action.title,
    type: CANVAS_ITEM_TYPES[action.canvasType],
    indent: action.indent ?? undefined,
    position: (live ?? was)?.position ?? undefined,
    ...moduleItemIdentity(action.canvasType, made),
  });
  ctx.replacedItems.set(String(moduleItemId), item.id);
  return item;
}

/**
 * Whether the lock of the file a file item came to stays, though the item was
 * published on the file it had, or is published in this run (`heedsLock` on the
 * action). Somebody set that lock in Canvas, and no run opens a file somebody else
 * locked: what the author says with `published: true` is about the file the item
 * was on. Not where an unpublished file item had closed the file and is off it:
 * the lock was that item's, and the item that is on the file now says it is open.
 * One that leaves the file later in the run is waited for (`settleFoundLocks`).
 * Nor where an earlier run sent the file for this very item, unpublished then,
 * and this one locked it for that. An item that was only opened in Canvas says no
 * such thing here.
 */
function lockStays(ctx, action, file) {
  if (ctx.lockedForPlace.has(String(file.id))) return true;
  if (action.heedsLock !== true) return false;
  if (saysHere(ctx, action.itemPath) !== true) return true;
  return !closersGone(ctx, file.id) && !ctx.ownLate.has(action.itemPath);
}

/**
 * The note of a file item that this run took to a file somebody had locked, by
 * its module item, or undefined.
 */
function foundByMove(ctx, moduleItemId) {
  return ctx.closedByMove.find(
    (entry) =>
      !entry.movedLock &&
      !entry.stayed &&
      String(entry.moduleItemId) === String(moduleItemId),
  );
}

/**
 * Whether unpublished file items had a file closed when the run began, and all
 * of them are off it by now: this run took them off, or somebody deleted them in
 * Canvas, which leaves the lock. Also where new contents went over the file
 * since and gave it another id (`closersBefore`): the lock on that one is the
 * lock they had set, carried over by the run, and nobody else's.
 */
function closersGone(ctx, fileId) {
  const id = String(fileId);
  const closers = ctx.closedByItems.get(id) ?? ctx.closersBefore.get(id) ?? [];
  return (
    closers.length > 0 &&
    closers.every((id) => ctx.goneItems.has(id) || ctx.missingItems.has(id))
  );
}

/**
 * Keep that the create of a module, or of the place of an item in one, got no
 * answer (`unanswered_creates`): Canvas may have made it, and nothing here has
 * its id. The next run takes the one it finds there for this one, whichever
 * command it is, and knows that nobody chose its publish state
 * (`isOwnCreate` in `lib/sync/plan.js`).
 */
function noteUnansweredCreate(ctx, action, err) {
  if (!mayBeThere(err)) return;
  const sent = String(err.path);
  const key = /\/modules$/.test(sent)
    ? action.folder
    : /\/modules\/\d+\/items$/.test(sent) && action.itemPath;
  if (!key) return;
  ctx.state.unanswered_creates = {
    ...ctx.state.unanswered_creates,
    [key]: true,
  };
}

/** Drop the mark of one such create, and the field with the last of them. */
function forgetUnansweredCreate(ctx, key) {
  const { [key]: gone, ...marks } = ctx.state.unanswered_creates ?? {};
  if (gone === undefined) return;
  if (Object.keys(marks).length > 0) ctx.state.unanswered_creates = marks;
  else delete ctx.state.unanswered_creates;
}

/**
 * Drop each such mark once the row of its module or its item has its place on
 * Canvas and a publish state: from then on the state says what the two sides
 * had, as for any other. That of a page, an assignment or a discussion goes once
 * the row has the object, which is what it was for.
 */
function forgetAnsweredCreates(state) {
  const marks = state?.unanswered_creates;
  if (!marks) return;
  const left = Object.keys(marks).filter((key) => {
    const isItem = key.includes('/');
    const row = isItem ? getItem(state, key)?.entry : getModule(state, key);
    if (marks[key]?.type) return (row?.canvas_id ?? row?.page_url) == null;
    const id = isItem ? row?.module_item_id : row?.canvas_module_id;
    return id == null || typeof row.published !== 'boolean';
  });
  if (left.length === Object.keys(marks).length) return;
  if (left.length === 0) delete state.unanswered_creates;
  else {
    state.unanswered_creates = Object.fromEntries(
      left.map((key) => [key, marks[key]]),
    );
  }
}

/** The file behind a module item, as the gather read it. */
function gatheredFile(ctx, moduleItemId) {
  const { item, content } = ctx.canvasContent.get(String(moduleItemId)) ?? {};
  return item?.type === 'File' ? content : undefined;
}

/**
 * What a file item says here about being published. A file without a wrapper says
 * it in the `_category_.json` of its folder, and the row has it from there.
 */
function saysHere(ctx, itemPath) {
  if (ctx.toSay.has(itemPath)) return ctx.toSay.get(itemPath);
  return itemPath.endsWith('.md')
    ? publishedValue(frontmatterOf(ctx, itemPath))
    : getItem(ctx.state, itemPath)?.entry.published;
}

/**
 * Make the module item of a file item on the file it goes to, once the state
 * says which file that is (`next_file` on its row, from `noteSent`).
 *
 * The row names the old module item and the old file until the new item is
 * there, and Canvas has the new one from the request on. A run that dies in
 * between left a module item that nothing here knew: the next run made a second
 * one beside it, and a sync took the first for an item somebody had made in
 * Canvas and wrote a second wrapper for it here. With the file in the row, the
 * next plan knows the item for this one's (`claimMadeItem` in
 * `lib/sync/plan.js`), and the next run takes it instead of making another
 * (`madeBefore`). A create needs none of this: its row has the file before its
 * module item is made (`recordCreatedObject`).
 */
async function makeOnNewFile(ctx, action, moduleId, fileId, live) {
  ctx.save(ctx.state);
  return ctx.canvas.createModuleItem(ctx.courseId, moduleId, {
    title: action.title,
    type: 'File',
    contentId: fileId,
    position: live != null ? (live.position ?? undefined) : undefined,
    indent: action.indent ?? undefined,
  });
}

/**
 * The module item that an earlier run made for a file item on the file it goes
 * to, and died before it recorded it (`makeOnNewFile`), or null. The plan says
 * which one (`madeItemId`, from `claimMadeItem` in `lib/sync/plan.js`): the
 * row of another file item can name the same file, and must not get the same
 * module item. Taken when it is on that file still, in the module the item is
 * in, with the title and the indent of the item here, which may have changed
 * since.
 */
async function madeBefore(ctx, action, moduleId, fileId) {
  const row = getItem(ctx.state, action.itemPath)?.entry;
  if (row?.next_file == null || String(row.next_file) !== String(fileId)) {
    return null;
  }
  if (action.madeItemId == null) return null;
  const made = ctx.canvasContent.get(String(action.madeItemId));
  if (
    made?.item?.type !== 'File' ||
    String(made.item.content_id) !== String(fileId) ||
    String(made.item.module_id) !== String(moduleId) ||
    ctx.goneItems.has(String(made.item.id))
  ) {
    return null;
  }
  return alignModuleItem(ctx, moduleId, made.item.id, {
    title: action.title,
    indent: action.indent,
  });
}

/**
 * Move a module item into another module without touching what it points at.
 *
 * Canvas takes the target module on the item's own update endpoint, so the item
 * keeps its id — which is the whole point of this rework, and the reason this
 * is not a delete followed by a create.
 */
async function moveCanvasItem(ctx, action) {
  const moduleItemId = moduleItemIdFor(ctx, action);
  if (moduleItemId == null) return;
  const target =
    action.toCanvasModuleId ??
    (getModule(ctx.state, action.toFolder) || {}).canvas_module_id;
  if (target == null) {
    throw new Error(`no Canvas module id for ${visible(action.toFolder)}.`);
  }
  const position = await placementFor(ctx, target, action);
  // Both modules change shape, and a move's answer is not worth trusting for
  // the source, so the next create or move in either reads it again.
  forgetModulePositions(ctx, action.fromCanvasModuleId);
  forgetModulePositions(ctx, target);
  await ctx.canvas.updateModuleItem(
    ctx.courseId,
    action.fromCanvasModuleId,
    moduleItemId,
    {
      moduleId: target,
      position,
      indent: action.indent ?? undefined,
    },
  );
  // Repositioned even when the row is already ordered here: a rename that
  // brought it into this module (`rekey-base`, or `movetomodule-item` before
  // the run) put it at the end, and Canvas now holds it after its predecessors.
  recordRow(
    ctx,
    action.toFolder,
    action.itemPath,
    { module_item_id: moduleItemId },
    { predecessors: baseSlotOf(action), reposition: true },
  );
}

/**
 * Prune a `file` item: its module item always, the Canvas file behind it only
 * when nothing else names that file.
 *
 * The file id may not be this item's alone. Canvas deduplicates uploads —
 * identical bytes going up under one name come back as the id of the file
 * already there — so the binary behind this wrapper can be the very file a page
 * embeds, or a second wrapper's. Deleting it would break those, and for an
 * embed no later run would repair it: its `state.files` row keeps the binary's
 * sha256, which vouches "already uploaded" to every run after this one, so
 * nothing ever puts the file back. So this delete takes the same sweep every
 * other file delete takes, minus the row being pruned — that row names this
 * very file. A page that comes to link the binary and that this run leaves out
 * has no row yet, so a file somebody locked stays for that one as well
 * (`linkedInPlace`).
 *
 * **The id is resolved against Canvas before the sweep.** New bytes uploaded
 * under the same name replace a Canvas file under a *new* id, and Canvas
 * repoints every module item that named the old one; the old id then answers
 * `GET` with the replacement. A row recorded before the replacement still holds
 * the old id. Swept under that id, the check found no holder, because the page
 * whose upload did the replacing had already moved its row to the new one; the
 * delete went to an id that no longer exists, removed nothing, and the module
 * item stayed in the module pointing at the page's file. Had the delete
 * followed the replacement the way the read does, it would have taken the
 * page's file instead. So the id comes from the item's current row, which a
 * write earlier in this run may have repointed, the read answers which file
 * that id is now, and the sweep asks about both ids. Only the resolved id is
 * ever deleted, and only when it is the file the plan was made on: one that
 * replaced it since is somebody's, and stays (`replacedBySomebody`).
 *
 * **The module item is removed by its own request**, rather than left for the
 * file delete to take along. That covers a file that was replaced, one that is
 * kept for another holder, and one that is already gone, each of which leaves
 * the item behind otherwise. Each request carries its own not-found guard, so a
 * 404 on one never stands in for the other.
 */
async function deleteFileItem(ctx, action, moduleId, moduleItemId) {
  const row = getItem(ctx.state, action.itemPath);
  const rowId = (row && row.entry.canvas_id) ?? action.canvasId;

  let current = null;
  if (rowId != null) {
    try {
      current = await ctx.canvas.getFile(rowId);
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }
  const currentId = current && current.id != null ? current.id : null;

  const holders = [rowId, currentId]
    .filter((id, index, ids) => id != null && ids.indexOf(id) === index)
    .map((id) =>
      fileStillReferenced(ctx, id, { exceptItemPath: action.itemPath }),
    )
    .filter((holder) => holder != null);
  // A lock somebody set would be gone with the file: the page sends it as a new
  // one, which Canvas opens. The item's own lock goes with the item.
  if (
    holders.length === 0 &&
    uploadedPublished(current) === false &&
    !lockWasOf(ctx, moduleItemId)
  ) {
    const holder = await linkedInPlace(ctx, current);
    if (holder) holders.push(holder);
  }

  if (holders.length > 0 && lockWasOf(ctx, moduleItemId)) {
    markUnlock(ctx, rowId, current);
    ctx.save(ctx.state);
  }
  if (moduleItemId != null) {
    try {
      await ctx.canvas.deleteModuleItem(ctx.courseId, moduleId, moduleItemId);
    } catch (err) {
      if (!isNotFound(err)) throw err;
      ctx.log.verbose(
        `Module item ${moduleItemId} for ${visible(action.itemPath)} was already gone.`,
      );
    }
    ctx.goneItems.add(String(moduleItemId));
  }

  if (holders.length > 0) {
    ctx.log.verbose(
      `Left Canvas file ${currentId ?? rowId} alone: ${visible(holders[0])} still ` +
        `names it. Removed only the module item for ${visible(action.itemPath)}.`,
    );
    if (uploadedPublished(current) === false) {
      ctx.perhapsLocked.push({
        ids: [rowId],
        file: current,
        own: lockWasOf(ctx, moduleItemId),
      });
    }
    return;
  }
  if (currentId == null) {
    ctx.log.verbose(
      `Canvas file ${rowId} for ${visible(action.itemPath)} was already gone.`,
    );
    return;
  }
  // The plan weighed the file its module item was on. An upload since then is one
  // nobody weighed.
  const weighed = ctx.canvasContent.get(String(moduleItemId))?.item?.content_id;
  const theirs =
    String(currentId) === String(weighed)
      ? null
      : replacedBySomebody(ctx, rowId, currentId);
  if (theirs) {
    ctx.log.warn(
      `  [${ctx.tag}] The file of ${visible(action.itemPath)} was left on Canvas: ${theirs}.`,
    );
    return;
  }
  try {
    await ctx.canvas.deleteFile(currentId);
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }
  ctx.deletedFiles.add(String(currentId));
}

async function deleteCanvasItem(ctx, action) {
  const canvasType = action.canvasType;
  const moduleId = moduleIdFor(ctx, action);
  const moduleItemId = moduleItemIdFor(ctx, action);
  let goneThere = false;
  forgetModulePositions(ctx, moduleId);

  try {
    if (canvasType === 'page') {
      await deletePage(ctx.courseId, action.pageUrl || action.canvasId);
    } else if (canvasType === 'assignment') {
      // An assignment id can name a quiz. Deleting it would take the quiz and
      // every submission in it, so that one is refused rather than done.
      const refusal = await refuseQuizBackedDelete(ctx.courseId, {
        canvasId: action.canvasId,
        relativePath: action.itemPath,
      });
      if (refusal) throw new Error(refusal.error);
      await deleteAssignment(ctx.courseId, action.canvasId);
    } else if (canvasType === 'discussion') {
      await deleteDiscussion(ctx.courseId, action.canvasId);
    } else if (canvasType === 'file') {
      await deleteFileItem(ctx, action, moduleId, moduleItemId);
    } else if (moduleItemId != null) {
      // A quiz, a link or a text header: the module item is all this tool owns,
      // so removing it never reaches the quiz or the tool behind it.
      await ctx.canvas.deleteModuleItem(ctx.courseId, moduleId, moduleItemId);
    }
  } catch (err) {
    if (!isNotFound(err)) throw err;
    goneThere = true;
    ctx.log.verbose(`Already gone from Canvas: ${visible(action.itemPath)}`);
  }
  deleteItem(ctx.state, action.itemPath);
  ctx.invalidate();
  return goneThere ? { goneThere } : undefined;
}

/**
 * Prune a module item whose object is placed somewhere else as well: remove
 * the link, keep the object, and drop the row.
 *
 * The planner decided this from the gathered placements (`keptElsewhere` in
 * `lib/sync/plan.js`); deleting the page, assignment, discussion or file would
 * take every other placement of it along. The row goes because its local file
 * is gone, which is what made it a prune candidate, and what remains in Canvas
 * is a placement this state never tracked. A module item already gone is the
 * outcome this wanted.
 */
async function unlinkCanvasItem(ctx, action) {
  const moduleId = moduleIdFor(ctx, action);
  const moduleItemId = moduleItemIdFor(ctx, action);
  const fileId = action.canvasType === 'file' ? fileIdFor(ctx, action) : null;
  const gathered = gatheredFile(ctx, moduleItemId);
  forgetModulePositions(ctx, moduleId);
  if (lockWasOf(ctx, moduleItemId)) {
    markUnlock(ctx, fileId, gathered);
    ctx.save(ctx.state);
  }
  if (moduleItemId != null) {
    try {
      await ctx.canvas.deleteModuleItem(ctx.courseId, moduleId, moduleItemId);
    } catch (err) {
      if (!isNotFound(err)) throw err;
      ctx.log.verbose(`Already gone from Canvas: ${visible(action.itemPath)}`);
    }
    ctx.goneItems.add(String(moduleItemId));
  }
  if (fileId != null) {
    ctx.perhapsLocked.push({
      ids: [fileId],
      file: null,
      own: lockWasOf(ctx, moduleItemId),
    });
  }
  deleteItem(ctx.state, action.itemPath);
  ctx.invalidate();
  // Where the object is placed, and whether a locked file is still locked, is
  // known once the run is done.
  ctx.unlinked.push({
    itemPath: action.itemPath,
    canvasType: action.canvasType,
    moduleItemId,
    kept: action.keptBecause || {},
    ...(fileId != null &&
      uploadedPublished(gathered) === false && { lockedFile: fileId }),
  });
}

/**
 * Where the object of an unlinked item is placed by the end of the run. The plan
 * kept it because another module item was on it (`keptElsewhere` in
 * `lib/sync/plan.js`), and the run can have taken that one off as well: a file
 * item that went to another binary, a second item of the same prune.
 */
function whereKept(ctx, { moduleItemId, kept }) {
  const names = (list) =>
    visible((list || []).map((name) => `"${name}"`).join(', '));
  if (!kept.modules || kept.modules.length === 0) {
    return `possibly placed in ${names(kept.unreadable)}, which Canvas would not list`;
  }
  const { item: own } = ctx.canvasContent.get(String(moduleItemId)) ?? {};
  const isSame = (item) =>
    item.type === own.type &&
    (own.content_id != null
      ? String(item.content_id) === String(own.content_id)
      : item.page_url != null && item.page_url === own.page_url);
  const others = own
    ? [...ctx.canvasContent.values()]
        .map(({ item }) => item)
        .filter((item) => item && item.id !== own.id && isSame(item))
    : [];
  const isLeft =
    others.length > 0 &&
    others.every((item) => ctx.goneItems.has(String(item.id))) &&
    !(kept.unreadable?.length > 0);
  return isLeft
    ? `in no module now: this run took it out of ${names(kept.modules)} as well`
    : `still placed in ${names(kept.modules)}`;
}

/**
 * Say of each locked file that an item was unlinked from how the run left it,
 * and of one that is open which item opens it: the unlink opens nothing.
 */
function sayUnlinked(ctx) {
  for (const unlinked of ctx.unlinked) {
    const line =
      `  [${ctx.tag}] Unlinked ${visible(unlinked.itemPath)}: the ` +
      `${unlinked.canvasType} stays in Canvas, ${whereKept(ctx, unlinked)}`;
    if (unlinked.lockedFile == null) {
      ctx.log.info(`${line}.`);
      continue;
    }
    const id = String(unlinked.lockedFile);
    const openers = fileItemRows(ctx.state)
      .filter(([, row]) => String(row.canvas_id) === id && row.published)
      .map(([itemPath]) => visible(itemPath))
      .sort();
    const many = openers.length > 1;
    if (!ctx.published.has(id) && !ctx.unlockedFiles.has(id)) {
      ctx.log.info(`${line}, and is still locked there.`);
    } else if (openers.length === 0) {
      ctx.log.info(`${line}, and students can open it.`);
    } else {
      ctx.log.info(
        `${line}. ${openers.join(' and ')} ${many ? 'are' : 'is'} on that file ` +
          `and ${many ? 'say' : 'says'} \`published: true\`, so students can ` +
          'open it.',
      );
    }
  }
}

/**
 * Take the local order to Canvas, and record it only if it is what happened.
 *
 * `item_order` is the base leg of the next run's ordering comparison — the
 * sequence the two sides last agreed on. A reorder that ran in full is exactly
 * such an agreement, and the plan is a faithful record of it, because every
 * position in it was sent. A reorder that could not move one of its items
 * reaches no agreement at all, and reaches nothing this function can name
 * either: Canvas puts the skipped item wherever placing its neighbours leaves
 * it, and that same shifting carries the items that *did* move away from the
 * positions they were sent to. The plan is then wrong about the whole tail
 * rather than about the one entry.
 *
 * Writing it regardless is what made the defect. The plan is also the local
 * order — a `reorder-canvas-module` is planned because local won — so a base
 * equal to local with a Canvas that differs reads on the next run as **Canvas**
 * having been reordered, and `sync` or `pull` renumbers the author's files into
 * an order that exists only because the reposition failed. Leaving the previous
 * sequence alone says the true thing instead, that no new agreement was
 * reached: both sides now differ from the base, which is the one shape that
 * makes the planner weigh the two live orders against each other rather than
 * trust the base. It then either finds them already agreed or puts both in
 * front of the author, and neither answer renumbers a file behind their back.
 *
 * A 404 from the per-item PUT is the same story as a missing module item id,
 * met one request later: the item was deleted behind this run's back, its
 * position cannot be sent, and the module's final order is whatever placing
 * the survivors leaves. So it gets the null-id treatment — warn, mark the
 * agreement unreached, carry on placing the rest — rather than abandoning the
 * items that still exist. Any other throw from `updateModuleItem` arrives at
 * the same no-agreement place by propagating, and deliberately gets no
 * `finally`. Its local counterpart has one because renames that landed are
 * facts on disk this code performed; here nothing is recorded per item, and
 * where Canvas left the ones that moved is Canvas's answer rather than this
 * function's.
 */
async function reorderCanvasModule(ctx, action) {
  const moduleId = moduleIdFor(ctx, action);
  if (moduleId == null) return;
  forgetModulePositions(ctx, moduleId);
  let sentEveryPosition = true;
  // Ascending, because Canvas shifts everything at or after the position it is
  // given: placing each item in turn never disturbs one already placed.
  for (const entry of action.order) {
    // Not on Canvas when the plan was made, so no part of the order there.
    if (entry.gone) continue;
    const moduleItemId = moduleItemIdFor(ctx, entry);
    if (moduleItemId == null) {
      // Said out loud rather than skipped, the same as a missing source in
      // `parkForReorder`. The plan named this item, so nothing recording a
      // module item for it means a create that failed earlier in this same
      // run, a quiz or external tool that resolved to nothing, or a state
      // edited by hand — and until this line every one of them was silent.
      sentEveryPosition = false;
      ctx.log.warn(
        `  [${ctx.tag}] Could not reorder ${visible(entry.itemPath)} to position ` +
          `${entry.position}: no Canvas module item is recorded for it. ` +
          'Canvas shifts it as the items around it are placed, so this run ' +
          'cannot say what order the module is in and the recorded one is ' +
          'left as it was.',
      );
      continue;
    }
    try {
      await updateModuleItem(ctx.courseId, moduleId, moduleItemId, {
        position: entry.position,
      });
    } catch (err) {
      if (!isNotFound(err)) throw err;
      // Deleted behind this run's back. The surviving items still deserve
      // their positions, so the loop goes on — but no agreement was reached,
      // for the same reason as the missing-id case above.
      sentEveryPosition = false;
      ctx.log.warn(
        `  [${ctx.tag}] Could not reorder ${visible(entry.itemPath)} to position ` +
          `${entry.position}: module item ${moduleItemId} is gone from ` +
          'Canvas, so this run cannot say what order the module is in and ' +
          'the recorded one is left as it was.',
      );
    }
  }
  if (!sentEveryPosition) return;

  const module = getModule(ctx.state, action.folder);
  // An order naming nothing is not an order to empty the module by: the
  // sequence is rewritten wholesale, so the length check is what keeps a
  // degenerate action from erasing the base every later run compares against.
  if (module && action.order.length > 0) {
    module.item_order = action.order.map((entry) =>
      toPosixPath(entry.itemPath),
    );
  }
}

// ---------------------------------------------------------------------------
// Local-side writes
// ---------------------------------------------------------------------------

/**
 * Say the one thing a discussion's markdown cannot say for itself.
 *
 * Points, due date, grading type and group set live only in Canvas: they are
 * not in the file and no push or pull touches them. Push says so on every
 * create and update (`warnIfGradedDiscussion`), and the local direction needs
 * it at least as much — an author who has only ever seen the file has no other
 * way to learn that the file is not the whole truth.
 *
 * It hangs off `contentFor` rather than off the `getDiscussion` below, because
 * the fetch is the uncommon path: `gatherCanvas` reads every discussion in the
 * course in one list request and hands the topic over in `canvasContent`, so a
 * normal pull never calls `getDiscussion` at all.
 *
 * A `sync` that writes the same discussion in both directions cannot happen, so
 * there is nothing here to stop the line printing twice: the planner resolves
 * an item to one side or the other, and `planKnownItem` emits either a Canvas
 * update or a local one, never both.
 */
function warnGradedDiscussion(ctx, canvasType, resolved) {
  if (canvasType !== 'discussion') return resolved;
  const line = gradedDiscussionWarning(resolved.content);
  if (line) ctx.log.warn(`  [${ctx.tag}] ${line}`);
  return resolved;
}

/** The Canvas object behind an item, from the run's cache or, failing that, fetched. */
async function contentFor(ctx, action) {
  const cached = ctx.canvasContent.get(String(action.moduleItemId));
  if (cached && cached.content) {
    return warnGradedDiscussion(ctx, action.canvasType, cached);
  }
  const item = (cached && cached.item) || {
    id: action.moduleItemId,
    title: action.title,
    indent: action.indent,
  };
  if (action.canvasType === 'page') {
    return {
      item,
      content: await getPage(ctx.courseId, action.pageUrl ?? action.canvasId),
    };
  }
  if (action.canvasType === 'assignment') {
    return {
      item,
      content: await getAssignment(ctx.courseId, action.canvasId),
    };
  }
  if (action.canvasType === 'discussion') {
    return warnGradedDiscussion(ctx, action.canvasType, {
      item,
      content: await getDiscussion(ctx.courseId, action.canvasId),
    });
  }

  // A link has no object behind it: the launch URL on the module item is the
  // whole of it, and the planner's action does not carry one — `plan.js` keeps
  // only the fields it reasons about, and a URL is not one of them. The run's
  // content cache is the supported way to supply it: `gatherCanvas` puts the
  // raw module item there, URL and all, and the command always passes it.
  //
  // A caller that does not is refused rather than served. Writing the stub
  // anyway produces a file that looks like a link and points nowhere, which is
  // worse than a failed action: the next run sees a local file, reads it as
  // done, and never tries again — so the item is quietly broken for good.
  if (
    action.canvasType === 'external_url' ||
    action.canvasType === 'external_tool'
  ) {
    if (!item.external_url) {
      throw new Error(
        `cannot write ${visible(action.itemPath)}: nothing supplied the launch URL of ` +
          `this ${action.canvasType}. The Canvas module item carries it, so ` +
          "pass gatherCanvas's `content` map to applyPlan as `canvasContent`. " +
          'No file was written, because one without a URL would look like a ' +
          'link and go nowhere.',
      );
    }
  }

  // A quiz has no content of its own here: the questions live in Canvas and in
  // the QTI package, so what gets written is a reference, and which quiz it
  // refers to is the whole of what it says. Canvas states that as the module
  // item's `content_id`, and an item that carries none leaves nothing to write
  // down — `gatherCanvas` records `canvasId: null` and the planner emits the
  // create regardless.
  //
  // Refused for the same reason as the URL-less link above. The reference file
  // would look like a synced quiz while its row named no Canvas object, and the
  // next run would see a local file with a base row, read it as done, and never
  // try again — so the item is quietly broken for good.
  if (action.canvasType === 'quiz' && action.canvasId == null) {
    throw new Error(
      `cannot write ${visible(action.itemPath)}: the Canvas module item for quiz ` +
        `"${visible(action.title)}" (module item ${action.moduleItemId}) names no ` +
        'content_id, so there is no quiz for the reference file to point at. ' +
        'No file was written, because one without an id would look synced and ' +
        'never be retried. Check the item in Canvas: a quiz item usually ' +
        'loses its content_id when the quiz behind it was deleted.',
    );
  }

  return { item, content: null };
}

/** Say that a link holds the name this action was to write to. */
function skipForLink(ctx, action, link) {
  ctx.skipped.push({
    kind: 'item',
    reason: 'symbolic-link',
    moduleFolder: action.folder,
    itemPath: action.itemPath ?? action.folder,
    action: action.type,
    remedy: linkRemedy(link),
  });
}

/**
 * Whether a symbolic link stands where this action writes, at the name itself
 * or at a folder above it, and the skipped entry that says so. The scanner
 * reads no link, so to the planner the name is free, and a write would follow
 * the link to a file or a folder anywhere on the computer.
 */
function linkInTheWay(ctx, action) {
  const link = linkOnTheWay(ctx.courseDir, action.itemPath ?? action.folder);
  if (link === null) return false;
  skipForLink(ctx, action, link);
  return true;
}

/** Write a text header's subfolder: the directory and the label Docusaurus reads. */
function writeLocalHeader(ctx, action) {
  const dir = absolutePath(ctx, action.itemPath);
  fs.mkdirSync(dir, { recursive: true });
  writeCategoryFile(dir, action.title, action.position ?? 0, action.published);
}

/**
 * Write the publish state Canvas has into the file of an item, as one key: in
 * its frontmatter, or in the `_category_.json` of the folder a text header is
 * or a file without a wrapper is in. The state is recorded only once it is
 * there.
 *
 * Changed in the text as it is now, not in the text the run read, so an edit
 * made meanwhile stays, and `local_hash` follows only where the row already
 * described the file as it was a moment ago.
 */
function publishLocalItem(ctx, action) {
  const found = getItem(ctx.state, action.itemPath);
  // An adoption whose own write was refused left no row to record it in.
  if (!found) return false;
  const { itemPath, published } = action;
  if (ctx.rehearses) {
    ctx.toSay.set(itemPath, published);
    found.entry.published = published;
    noteFoundLock(ctx, itemPath);
    return undefined;
  }
  const absolute = absolutePath(ctx, itemPath);
  const known = localHashOf(ctx, itemPath) === found.entry.local_hash;

  let refused = null;
  try {
    if (action.canvasType === 'sub_header') {
      setFolderPublished(absolute, published);
    } else if (!itemPath.endsWith('.md')) {
      setFilePublished(
        path.dirname(absolute),
        path.basename(absolute),
        published,
      );
    } else {
      const text = fs.readFileSync(absolute, 'utf8');
      const changed = setFrontmatterKey(text, 'published', published);
      if (changed === null)
        refused = 'its frontmatter has no place for the key';
      else if (changed !== text) fs.writeFileSync(absolute, changed, 'utf8');
    }
  } catch (err) {
    refused = err.message;
  }
  if (refused !== null) {
    skipPublishHere(ctx, action, refused);
    return false;
  }

  found.entry.published = published;
  noteFoundLock(ctx, itemPath);
  if (known && action.canvasType !== 'sub_header') {
    found.entry.local_hash = localHashOf(ctx, itemPath);
  }
}

/**
 * Write the publish state a `sync` or a `pull` takes from Canvas. Not yet that of
 * a file item which was open there and came to a file somebody had locked: it is
 * closed on Canvas now, and what it ends as is known at the end of the run
 * (`settleFoundLocks`).
 */
function takePublishState(ctx, action) {
  const id = getItem(ctx.state, action.itemPath)?.entry.module_item_id;
  const found = ctx.closedByMove.find(
    ({ moduleItemId, movedLock }) =>
      !movedLock && String(moduleItemId) === String(id),
  );
  if (!found || action.published !== true) return publishLocalItem(ctx, action);
  found.taken = action;
  return false;
}

/** The same for a module, whose key is in the `_category_.json` of its folder. */
function publishLocalModule(ctx, action) {
  const entry = getModule(ctx.state, action.folder);
  if (!entry) return false;
  try {
    setFolderPublished(absolutePath(ctx, action.folder), action.published);
  } catch (err) {
    skipPublishHere(ctx, action, err.message);
    return false;
  }
  entry.published = action.published;
}

/** Where the publish state of a module or an item goes, for whoever writes it. */
function publishKeyByHand({ itemPath, folder, canvasType, published }) {
  const inFolder = (at) =>
    `Write \`"published": ${published}\` under \`customProps\` in ` +
    `${visible(at)}/${CATEGORY_FILE} by hand`;
  if (!itemPath) return inFolder(folder);
  if (canvasType === 'sub_header') return inFolder(itemPath);
  if (itemPath.endsWith('.md')) {
    return (
      `Write \`published: ${published}\` in the frontmatter of ` +
      `${visible(itemPath)} by hand`
    );
  }
  const [at, name] = [
    path.posix.dirname(itemPath),
    path.posix.basename(itemPath),
  ];
  return (
    `${published ? 'Take' : 'Put'} "${visible(name)}" ` +
    `${published ? 'out of' : 'in'} the list \`unpublished_files\` under ` +
    `\`customProps\` in ${visible(at)}/${CATEGORY_FILE} by hand`
  );
}

function skipPublishHere(ctx, action, refused) {
  const { itemPath, published } = action;
  ctx.skipped.push({
    kind: itemPath ? 'item' : 'module',
    reason: 'publish-state-not-written',
    moduleFolder: action.folder,
    ...(itemPath ? { itemPath } : {}),
    action: action.type,
    remedy:
      `Canvas has it ${published ? 'published' : 'unpublished'}, and that ` +
      `could not be written here (${refused.replace(/\.$/, '')}). ` +
      `${publishKeyByHand(action)}, then run again.`,
  });
}

/**
 * The state to write into a file this run makes, which Canvas gives. A file
 * written again keeps the key it has, with the rest of its frontmatter, so
 * nothing is given for one; one whose frontmatter does not parse never gets
 * here (`refuseUnreadable` in `cli/canvas/run.js`).
 */
function publishedOfNew(action) {
  return action.type === 'create-local-item' && action.published != null
    ? { published: action.published }
    : {};
}

/**
 * Whether a wrapper on disk already says what `writeLocalFileItem` would write
 * over it, so that leaving it as it is loses nothing.
 *
 * Only three things in a regenerated wrapper come from Canvas: the title, the
 * type, and where the bytes landed. Every other key is carried over from the
 * file as it stands, so these three are the whole of what a rewrite could
 * change, and each is compared for what it means rather than how it is spelt.
 *
 * - The title, as a string after YAML has read it, so `'Syllabus'` and
 *   `Syllabus` agree. A title missing on either side is never a match. A
 *   wrapper without one is exactly what the rewrite adds a title to; a Canvas
 *   item without one gives nothing to compare against, and `String(undefined)`
 *   on both sides would agree about nothing at all. Both go to the write, as
 *   they did before.
 * - `canvas_type: file`, exactly: that is what makes the file a wrapper in the
 *   first place, and `fileItemHash` in `lib/sync/gather.js` asks the same.
 * - `file_ref`, by the path it resolves to against the wrapper's directory, so
 *   `./_files/x.pdf` agrees with `_files/x.pdf`. A ref the pull honoured, one
 *   into a `_files/` folder (`binaryDestination` below), is where the bytes
 *   were just downloaded, so it always agrees and the wrapper's spelling of it,
 *   `../_files/pack.md` included, stays as written. A ref the pull could not
 *   honour resolves somewhere other than the `_files/` beside the wrapper that
 *   took the download instead, so it is repointed there, as
 *   `docs/limitations.md` says it is. Both sides are resolved, which keeps the
 *   answer right for a relative `courseDir` too.
 */
function wrapperAlreadySays(data, wrapper, absolute, binaryPath) {
  if (data.title == null || wrapper.title == null) return false;
  if (String(data.title) !== String(wrapper.title)) return false;
  if (data.canvas_type !== 'file' || data.file_ref == null) return false;
  return fileRefOnDisk(absolute, data.file_ref) === path.resolve(binaryPath);
}

/**
 * Where a pull puts a File item's binary, and the `file_ref` that names it.
 *
 * **The wrapper's own `file_ref`, when it points into a `_files/` folder under
 * `courseDir`.** Path and name are both the author's then, kept exactly as
 * written. `/study-pack-build` writes `file_ref: ../_files/<pack>.md` from a
 * subsection folder, which is the module's own `_files/`, and a binary several
 * modules use lives under the root `course/_files/`. A pull used to ignore both,
 * download into the `_files/` beside the wrapper under Canvas's name for the
 * file and rewrite the ref to match: the author's copy stayed behind as a stale
 * duplicate the wrapper no longer named, and a Canvas-side rename of the file
 * left another one behind on the next pull.
 *
 * **The ref is not taken on trust, because what lands there is Canvas's
 * bytes.** It is resolved first, so `_files/../02-notes.md` is judged by where
 * it lands rather than how it is spelt, and then has to pass two tests. Inside
 * `courseDir`, by `isInside` in `lib/paths/contain.js`, which answers on the
 * path as written and on its real path: a sibling `course-old/` is not inside
 * `course/`, and neither is a `_files/` symlinked to somewhere else. Outside
 * the course a pull has no business writing at all. And under a `_files/`
 * folder, meaning a directory segment of that path is exactly `_files`:
 * anywhere else under `course/` is ground the scanner reads, where the
 * download could land over a page or turn up as an item of its own. A `_files/`
 * folder is where every output already looks for binaries, and `isInternal` in
 * `lib/convert/course-scanner.js` keeps the scanner out of it.
 *
 * **Nor is it followed into the binary of another Canvas file**, which
 * `writeLocalFileItem` asks of the claims (`isAnothersBinary` in
 * `lib/sync/local-write.js`) once this function has answered: a row of the sync
 * state, or a write of this run, that has the binary for a file with another
 * id. An author who points a wrapper at the binary of another item, while
 * somebody changes the item in Canvas, would otherwise get the bytes of the one
 * file over the binary of the other, and the next push would send them up over
 * that file for its own item and for every page that shows it. The ref still
 * holds when the name Canvas chooses is that same path.
 *
 * **Anything else gets `_files/` beside the wrapper, at the name Canvas
 * chooses**: `display_name` put through `toFileSlug`, as every pull did before.
 * That covers a create, which has no wrapper yet, a wrapper with no `file_ref`
 * or one that is not a string (YAML reads `file_ref: 2024` as a number, which
 * `npx coursewright validate` already rejects), and a ref that fails either test. The
 * wrapper's own directory, not the module folder: a `file` item inside a text
 * header has its `_files/` beside it there. Its `file_ref` is then rewritten to
 * say so, which is how a pull repairs a wrapper whose ref it would not follow.
 *
 * @param {object} ctx - The run's context; `courseDir` is the one read here.
 * @param {object} action - The planner's action, for `itemPath` and `title`.
 * @param {object|null} content - The Canvas file, for its `display_name`.
 * @param {string} absolute - The wrapper's path on disk.
 * @param {object|null} existing - The wrapper as read, `{ text, data }`, or
 *   null when there is none or its frontmatter would not parse.
 * @returns {{ binaryPath: string, binaryRelPath: string, fileRef: string }}
 *   The destination on disk; the same path relative to `courseDir` and in
 *   posix form, which is the shape `gitDirtyPaths` answers in and so what the
 *   dirty guard asks about; and the `file_ref` a regenerated wrapper carries.
 */
function binaryDestination(ctx, action, content, absolute, existing) {
  const fileRef = existing ? existing.data.file_ref : null;
  if (typeof fileRef === 'string' && fileRef !== '') {
    const binaryPath = fileRefOnDisk(absolute, fileRef);
    const relative = path.relative(path.resolve(ctx.courseDir), binaryPath);
    const segments = relative.split(path.sep);
    // Inside as written and inside as the disk resolves it: a `_files/` that
    // is a symlink to somewhere else passes the first and not the second.
    if (
      isInside(ctx.courseDir, binaryPath) &&
      segments.slice(0, -1).includes('_files')
    ) {
      return {
        binaryPath,
        binaryRelPath: segments.join('/'),
        fileRef: toPosixPath(fileRef),
        honoured: true,
      };
    }
  }

  const displayName = (content && content.display_name) || action.title;
  const fileId = (content && content.id) ?? action.canvasId;
  const binaryName = toFileSlug(displayName, `file-${fileId}`);
  return {
    binaryPath: path.join(path.dirname(absolute), '_files', binaryName),
    binaryRelPath: path.posix.join(
      path.posix.dirname(action.itemPath),
      '_files',
      binaryName,
    ),
    fileRef: `_files/${binaryName}`,
    honoured: false,
  };
}

/**
 * Whether a file item is its own binary: a file the author put in a module as
 * it is, with no markdown wrapper to name it. The scanner tells the two apart
 * by the extension (`buildFileItem` in `lib/convert/course-scanner.js`), and a
 * file item a pull makes is always a wrapper.
 */
function isOwnBinary(action) {
  return action.canvasType === 'file' && !action.itemPath.endsWith('.md');
}

/**
 * Say why the bytes of a Canvas file were not put where they were to go.
 *
 * @returns {boolean} Whether `placeCanvasFile` refused, with the item skipped.
 */
function refusedPlace(ctx, action, placed) {
  const binaryRelPath = placed.relPath;
  if (placed.refused === 'symbolic-link') {
    skipForLink(ctx, action, binaryRelPath);
    return true;
  }

  if (placed.refused === 'outside-course') {
    ctx.skipped.push({
      kind: 'item',
      reason: 'outside-course',
      moduleFolder: action.folder,
      itemPath: action.itemPath,
      action: action.type,
      remedy:
        `${visible(binaryRelPath)} resolves outside course/, through a symlinked ` +
        'folder, so the Canvas file was not downloaded. Replace the symlink ' +
        'with a real folder, then run again.',
    });
    return true;
  }

  if (placed.refused === 'changed-on-both-sides') {
    ctx.skipped.push({
      kind: 'item',
      reason: placed.refused,
      moduleFolder: action.folder,
      itemPath: action.itemPath,
      action: action.type,
      remedy:
        `${visible(binaryRelPath)} changed here since the last sync and on ` +
        "Canvas as well, and this item's Canvas file is written there. " +
        'Nothing was written for the item, so the next run asks again. Run ' +
        '`npx coursewright sync --conflict local` to keep the file here, or ' +
        '`npx coursewright sync --conflict canvas` to take the one on Canvas.',
    });
    return true;
  }

  if (placed.refused) {
    ctx.skipped.push({
      kind: 'item',
      reason: placed.refused,
      moduleFolder: action.folder,
      itemPath: action.itemPath,
      action: action.type,
      remedy:
        (placed.refused === 'git-ignored'
          ? `git ignores ${visible(binaryRelPath)} and holds no copy`
          : `${visible(binaryRelPath)} holds uncommitted work`) +
        " and this item's Canvas file is written there; downloading it would " +
        'be the only copy of those bytes gone. Nothing was written for the ' +
        'item, so the next run asks again. ' +
        (placed.refused === 'git-ignored'
          ? IGNORED_WAY_OUT
          : 'Commit or stash the binary, then run again, or run ' +
            '`npx coursewright pull --force` to take the Canvas copy.'),
    });
    return true;
  }
  return false;
}

/**
 * Bring a file without a wrapper in line with Canvas: its bytes, into the file
 * itself, and nothing else.
 *
 * Such a file is the whole item. The update used to treat its path as a
 * wrapper's: it wrote a frontmatter block over the file and put the bytes from
 * Canvas in a `_files/` folder beside it. The scanner reads a file that is no
 * markdown as its own binary whatever it holds, so the next run sent that block
 * to Canvas as the file. A title given in Canvas, a file replaced there or a
 * pull that adopts the file after the sync state lost its row were each enough,
 * and a `sync` takes the first two on its own. A file that is no UTF-8 was
 * spared by accident, refused on every run as changed since it was read,
 * because it was hashed as the text of a wrapper.
 *
 * The bytes go through `placeCanvasFile` to the item's own path, kept as a
 * wrapper's own `file_ref` is: the same bytes leave the file untouched, and
 * the git guard and the refusal of a symbolic link hold as for any binary.
 *
 * A title given in Canvas has no place here: a file without a wrapper takes
 * its title from its name. It stays on Canvas, said in a line, and the row
 * records the title the name gives (`writeLocalItem`), so the next run does not
 * read the difference as a rename made here and put the old title back.
 *
 * @returns {Promise<string|null>} An empty text, there being no markdown, or
 *   null if refused.
 */
async function writeLocalOwnBinary(ctx, action, content) {
  // Hashed as the gather hashed it, bytes and not text.
  if (!stillAsRead(ctx, action)) return null;
  const placed = await placeCanvasFile(ctx.binaryClaims, {
    courseDir: ctx.courseDir,
    relPath: action.itemPath,
    fileId: action.canvasId,
    gitDirty: ctx.gitDirty,
    keepPath: true,
    exceptItemPath: action.itemPath,
    url: (content && content.url) || null,
  });
  if (refusedPlace(ctx, action, placed)) return null;
  if (placed.wroteOver) noteWrittenOver(ctx, action, action.itemPath, content);

  const named = titleOfOwnBinary(action);
  // In the form a title made from a name has, so a letter is not a change.
  if (action.title != null && String(action.title).normalize() !== named) {
    ctx.log.warn(
      `  [${ctx.tag}] ${visible(action.itemPath)} is called ` +
        `"${visible(action.title)}" on Canvas. A file without a wrapper takes ` +
        'its title from its name, so that title stays on Canvas and nothing ' +
        'changed here. Rename the file to give it another title on both sides.',
    );
  }
  return '';
}

/** The title a file without a wrapper has here, which is its name's. */
function titleOfOwnBinary(action) {
  return displayTitle(path.posix.basename(action.itemPath));
}

/**
 * Whether bytes are what the last sync left in a binary here, by what the sync
 * state keeps for another holder of it: the row of the file a page shows, or
 * that of another file item whose wrapper names it. Null when no row says.
 */
function lastSyncedAs(ctx, relPath, exceptItemPath) {
  const embedded = ctx.state.files?.[relPath];
  if (embedded?.sha256) return (hash) => hash === embedded.sha256;
  const holders = fileItemRows(ctx.state).filter(
    ([itemPath, row]) =>
      itemPath !== exceptItemPath &&
      row.local_hash != null &&
      binaryRefOf(ctx, itemPath) === relPath,
  );
  if (holders.length === 0) return null;
  return (hash) =>
    holders.some(([itemPath, row]) => {
      const text = readItemText(ctx, itemPath);
      if (text === null) return row.local_hash === hash;
      const absolute = absolutePath(ctx, itemPath);
      return (
        fileItemHash(text, absolute, { binaryHash: hash }) === row.local_hash
      );
    });
}

/**
 * Which side has a binary that is here already, when a file item that is new
 * from Canvas comes down on the file it is for: the answer `placeCanvasFile`
 * asks before it writes other bytes over it (`settle`), and what was decided.
 *
 * The new item has no file here that the plan could weigh, and the binary is
 * another holder's: a page shows it, or another wrapper names it. The plan
 * weighs it for that one, which is to send it when it changed here. So the
 * sync state says which side moved (`lastSyncedAs`):
 *
 * - **Canvas alone**: its bytes are written, as for any file that comes down.
 * - **Here alone**: the binary stays. It was written over with what Canvas
 *   still had, the edit was gone when it was committed, the holder then read as
 *   unchanged and nothing went up.
 * - **Both**: the policy of the run, as for an item (`resolveConflict` in
 *   `lib/sync/plan.js`). A run that was to ask cannot here, and leaves the item.
 *
 * No row to go by leaves it as it was: the bytes of Canvas are written.
 *
 * @returns {{settle: Function, outcome: {kept: boolean, over: boolean}}}
 */
function settledBinary(ctx, action, content) {
  const outcome = { kept: false, over: false };
  const newest = (relPath) => {
    const canvasMs = Date.parse(content?.modified_at ?? '');
    if (Number.isNaN(canvasMs)) return 'local';
    const { mtimeMs } = fs.statSync(path.resolve(ctx.courseDir, relPath));
    return canvasMs > mtimeMs ? 'canvas' : 'local';
  };
  const settle = (before, after, relPath) => {
    const synced = lastSyncedAs(ctx, relPath, action.itemPath);
    if (!synced || synced(before)) return null;
    // The row of the new item is for what Canvas has, so that the binary
    // reads as changed here for this item too (`localWriteHash`).
    const keep = () => {
      ctx.keptBinaries.set(action.itemPath, after);
      return 'keep';
    };
    if (synced(after)) {
      outcome.kept = true;
      return keep();
    }
    if (ctx.conflict === 'ask') return 'refuse';
    const winner = ctx.conflict === 'newest' ? newest(relPath) : ctx.conflict;
    if (winner === 'local') return keep();
    outcome.over = true;
    return null;
  };
  return { settle, outcome };
}

/**
 * Download the binary a File item stands for and write the wrapper that names
 * it — or refuse the item outright, and say so.
 *
 * **The binary is a second write into the working tree, and the planner cannot
 * guard it.** `guardDirty` protects `action.itemPath`, the wrapper markdown,
 * and only that. The bytes land where `binaryDestination` above says: at the
 * path the wrapper's `file_ref` names, or at a name Canvas chooses beside it.
 * Neither is a path the planner holds. It sees a wrapper as an item path and a
 * hash, never as the file its `file_ref` names, and Canvas's name is not known
 * until Canvas has answered, while the planner never touches the network. This
 * is `downloadReferencedFiles`'s case exactly, and it takes the same remedy:
 * the run's single git answer, threaded down, asked by the same predicate.
 *
 * **A refusal takes the whole item with it: no binary, no wrapper, no row.**
 * The alternatives are each worse than doing nothing. Writing the wrapper alone
 * would leave `local_hash` covering the author's binary — `fileItemHash` spans
 * both halves — against a `canvas_hash` describing Canvas's, so the next run
 * would read both sides as unchanged and the conflict would be swallowed for
 * good. Writing the row alone is worse still: the row is the item's identity
 * since schema v4, and one naming a path with no file at it reads to the next
 * `gatherLocal` as an item deleted locally, which under `--prune-canvas`
 * deletes the Canvas object. Refusing everything leaves the base row exactly as
 * it was, so the next run plans the same write and asks again.
 *
 * **The wrapper is rewritten only when it would say something different.** An
 * author's wrapper is the author's bytes, and regenerating it through
 * `serializeFrontmatter` and `writeMarkdown` normalises them whether or not
 * anything in it changed: `title: 'Syllabus'` came back unquoted, a file with
 * no final newline gained one, keys were put in the serialiser's order and a
 * body was dropped. A pull that brings down a new binary, or that answers a
 * Canvas change with nothing in it for the wrapper, has no business editing a
 * file whose meaning it leaves as it was. `wrapperAlreadySays` above is what
 * counts as the same. When it holds, the text already on disk comes back
 * unwritten, and `localWriteHash` fingerprints it with the binary just
 * downloaded. That pair is exactly what the next `gatherLocal` reads, so the
 * row stays exact.
 *
 * @returns {Promise<string|null>} The wrapper's markdown as it now stands on
 *   disk, written or left as it was, or null if refused.
 */
async function writeLocalFileItem(ctx, action, item, content) {
  if (isOwnBinary(action)) return writeLocalOwnBinary(ctx, action, content);
  const absolute = absolutePath(ctx, action.itemPath);

  // The one read of the wrapper, and it comes first because its `file_ref` is
  // what decides where the bytes go. Its frontmatter supplies that destination,
  // the keys carried over below and the comparison after them, and its text is
  // what comes back when the comparison holds. Reading again once the decision
  // is made would open the window `localWriteHash` exists to close: an editor's
  // autosave landing between the two, and a row describing a file nobody
  // compared.
  let existing = null;
  try {
    const text = fs.readFileSync(absolute, 'utf8');
    existing = { text, data: parseFrontmatter(text).data || {} };
  } catch {
    // No wrapper yet, which is a create, or frontmatter that will not parse.
    // Neither names a destination or leaves anything to keep, so both take
    // Canvas's name for the file and the write, as before.
  }
  // Before anything is downloaded or placed: the wrapper and the binary it
  // names, against what the gather read.
  if (!stillAsRead(ctx, action, existing ? existing.text : null)) return null;

  let wanted = binaryDestination(ctx, action, content, absolute, existing);
  if (wanted.honoured) {
    // The author's ref, unless it names the binary of another Canvas file.
    const canvasNamed = binaryDestination(ctx, action, content, absolute, null);
    const others =
      canvasNamed.binaryRelPath === wanted.binaryRelPath
        ? null
        : await isAnothersBinary(
            ctx.binaryClaims,
            wanted.binaryRelPath,
            action.canvasId,
            action.itemPath,
          );
    if (others !== null) {
      ctx.log.warn(
        `  [${ctx.tag}] ${visible(action.itemPath)}: its \`file_ref\` names ` +
          `${visible(wanted.binaryRelPath)}, which is the binary of another Canvas ` +
          `file (${others}), so the file of this item was not written over ` +
          'it. It came down under the name it has on Canvas, and `file_ref` ' +
          'says so now.',
      );
      wanted = canvasNamed;
    }
  }

  // Claimed rather than taken: a Canvas-named destination another Canvas file
  // already owns, by this run's writes or the state's rows, or one an author's
  // own different file sits at, sends these bytes to `<stem>-<id><ext>`
  // instead (`placeCanvasFile`). The author's own `file_ref` is kept as
  // written. The download lands in a temporary file beside the destination and
  // is renamed into place whole.
  // A wrapper that is here was weighed with its binary by the plan. Without
  // one, a binary that is here is another holder's (`settledBinary`).
  const { settle, outcome } = existing
    ? { settle: null, outcome: {} }
    : settledBinary(ctx, action, content);
  const placed = await placeCanvasFile(ctx.binaryClaims, {
    courseDir: ctx.courseDir,
    relPath: wanted.binaryRelPath,
    fileId: action.canvasId,
    gitDirty: ctx.gitDirty,
    keepPath: wanted.honoured,
    exceptItemPath: action.itemPath,
    // The gather read the file's metadata already, download URL included.
    url: (content && content.url) || null,
    settle,
  });
  const binaryRelPath = placed.relPath;
  const binaryPath = placed.absPath;
  const fileRef = wanted.honoured
    ? wanted.fileRef
    : `_files/${path.posix.basename(binaryRelPath)}`;

  // The fallback destination is checked as well as the author's ref, because
  // it is the module's own `_files/` that can be the symlink. A write through
  // it would land outside the course, so nothing is written at all.
  if (refusedPlace(ctx, action, placed)) return null;
  noteBeside(ctx, action, {
    wanted: wanted.binaryRelPath,
    ref: binaryRelPath,
    content,
  });
  if (placed.wroteOver) noteWrittenOver(ctx, action, binaryRelPath, content);
  if (placed.kept && outcome.kept) {
    ctx.log.warn(
      `  [${ctx.tag}] ${visible(binaryRelPath)} changed here since the last sync and ` +
        `not on Canvas, so it was kept as it is under ` +
        `${visible(action.itemPath)}, which is new from Canvas. A push or a ` +
        'sync sends it.',
    );
  } else if (!placed.kept && outcome.over) {
    ctx.log.warn(
      `  [${ctx.tag}] ${visible(binaryRelPath)} changed here since the last sync and ` +
        'on Canvas as well, and was written over with the file on Canvas ' +
        `for ${visible(action.itemPath)}, which is new from Canvas. Git has ` +
        'what was committed here.',
    );
  }

  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  const wrapper = {
    title: action.title,
    canvas_type: 'file',
    file_ref: fileRef,
    ...publishedOfNew(action),
  };
  for (const [key, value] of Object.entries(existing ? existing.data : {})) {
    if (key in wrapper) continue;
    wrapper[key] = value;
  }
  if (
    existing &&
    wrapperAlreadySays(existing.data, wrapper, absolute, binaryPath)
  ) {
    return existing.text;
  }
  // The formatted bytes come back, not the ones handed in: `localWriteHash`
  // hashes this return value, and the row has to describe what landed.
  return writeMarkdown(
    absolute,
    serializeFrontmatter(wrapper, ''),
    ctx.log.warn,
  );
}

/**
 * The hash of a file item as it was before this run wrote its binary, or null
 * when this run did not, or somebody changed the binary since. Two items can be
 * on one Canvas file and name one binary, and the first of them written changes
 * the hash of the second.
 */
function hashBeforeThisRun(ctx, action, text) {
  const own = isOwnBinary(action);
  if (action.canvasType !== 'file') return null;
  const absolute = absolutePath(ctx, action.itemPath);
  let relative = action.itemPath;
  if (!own) {
    if (text == null) return null;
    const fileRef = parseFrontmatter(text).data?.file_ref;
    if (typeof fileRef !== 'string') return null;
    relative = toPosixPath(
      path.relative(ctx.courseDir, fileRefOnDisk(absolute, fileRef)),
    );
  }
  const before = ctx.binaryClaims.writeOf(relative)?.before;
  if (before == null) return null;
  return own ? before : fileItemHash(text, absolute, { binaryHash: before });
}

/**
 * Whether the file an `update-local-item` is about to write over still holds
 * what the gather read, and when it does not, the skipped entry that says so.
 *
 * The plan was made from one read of the tree, and a pull spends a while on
 * the network before it writes: the Canvas content, embedded downloads. An
 * editor's save landing in that window used to be written over, and the git
 * check could not catch it, because `gitDirtyPaths` is asked once, before the
 * gather, too. So the file is hashed again the way `gatherLocal` hashes it,
 * immediately before the write, and an answer that differs from the action's
 * `readHash` leaves the file and the row alone. Nothing is recorded, so the
 * next run plans the item again from what is on disk then.
 *
 * A binary this run wrote itself, for another item on the same Canvas file, is
 * no change of the author's (`hashBeforeThisRun`).
 *
 * Only an update carries `readHash`. A gather that could not hash the file
 * (`null`) gives nothing to compare, and the write goes ahead as before.
 *
 * @param {object} ctx
 * @param {object} action
 * @param {string|null} [text] - The markdown already read for the write, so the
 *   check and the write see the same bytes.
 * @returns {boolean} true when the write may go ahead.
 */
function stillAsRead(ctx, action, text) {
  if (action.type !== 'update-local-item' || action.readHash == null) {
    return true;
  }
  const absolute = absolutePath(ctx, action.itemPath);
  let live = null;
  try {
    live =
      text != null
        ? fileItemHash(text, absolute)
        : localFileHash(absolute, action.itemPath);
  } catch {
    // Gone, or unreadable: either way it is not the file the plan read.
  }
  if (live === action.readHash) return true;
  if (
    live !== null &&
    hashBeforeThisRun(ctx, action, text) === action.readHash
  ) {
    return true;
  }
  ctx.skipped.push({
    kind: 'item',
    reason: 'changed-since-read',
    moduleFolder: action.folder,
    itemPath: action.itemPath,
    action: action.type,
    remedy:
      `${visible(action.itemPath)} changed on disk after this run read it, so the ` +
      'Canvas version was not written over it. Nothing was recorded for the ' +
      'item; run again to compare the two afresh.',
  });
  return false;
}

/**
 * The `local_hash` of what a local write just produced.
 *
 * Taken from the markdown in hand rather than from a re-read of the file:
 * re-reading opens a window for an editor's autosave to land in between, which
 * would leave a row describing a file this run never wrote.
 *
 * A `file` item is the one that cannot be answered from memory alone. Its
 * fingerprint covers the binary as well as the wrapper — that is what makes a
 * replaced PDF reach Canvas at all (`fileItemHash` in `lib/sync/gather.js`) —
 * and the only copy of those bytes is the one `writeLocalFileItem` has just
 * downloaded to disk. So the wrapper's half comes from memory and the binary's
 * from the file, which is also exactly what the next `gatherLocal` will read.
 * The wrapper in memory is the text written, or, when the wrapper on disk
 * already said what Canvas says and was left alone, the text read in deciding
 * so: in both cases what is on disk now.
 *
 * A text header has no file at all: a subfolder and the label in its
 * `_category_.json` are the whole of it, so it is hashed from the two values
 * Canvas holds for one.
 */
function localWriteHash(ctx, action, markdown) {
  if (action.canvasType === 'sub_header') {
    return subHeaderHash({ title: action.title, indent: action.indent });
  }
  if (isOwnBinary(action)) {
    const absolute = absolutePath(ctx, action.itemPath);
    return localFileHash(absolute, action.itemPath);
  }
  if (action.canvasType === 'file') {
    // Of a binary that stayed as it is here, the bytes Canvas has
    // (`settledBinary`): those are the ones the two sides last shared.
    return fileItemHash(markdown, absolutePath(ctx, action.itemPath), {
      binaryHash: ctx.keptBinaries.get(action.itemPath),
    });
  }
  return hashItemText(markdown);
}

/**
 * Write one item into the working tree, and record both fingerprints for it.
 *
 * `canvas_hash` is the one the gather already computed for the item — the write
 * did not change Canvas, so nothing about it can have moved. `local_hash` is
 * `localWriteHash` above.
 *
 * A `file` item whose binary `writeLocalFileItem` refused to overwrite returns
 * `false` before the row is recorded, for the reasons given there: the row is
 * the item's identity, and one written for a file that was never put on disk is
 * both a lie and a `delete-canvas-item` waiting for the next run to plan it.
 * `false` is the executor loop's signal that nothing was applied, and the
 * answer for an item with a symbolic link at its name too, before anything is
 * downloaded. For a file item that was here it answers with `sameHere`: whether
 * its wrapper and its binary are as they were.
 */
/**
 * Write the frontmatter a pull makes over a file whose text is what Canvas
 * holds (`keepsText`, from `hasTextHere` in `lib/sync/plan.js`), and leave that
 * text byte for byte: the author's comments are in it, which Canvas does not
 * store, and their own line breaks. The file keeps its line endings and its
 * byte order mark, as any file does that its author writes as well.
 *
 * @param {object} ctx
 * @param {string} absolute - The file.
 * @param {string} markdown - The file as a pull would write it whole.
 * @returns {Promise<string>} What landed on disk.
 */
async function writeAroundText(ctx, absolute, markdown) {
  const here = fs.readFileSync(absolute, 'utf8');
  const text = parseFrontmatter(withoutMark(here)).content;
  const formatted = await formatMarkdown(absolute, markdown, ctx.log.warn);
  const head = replaceBody(formatted, '');
  // A file without frontmatter has no empty line above its text.
  const gap = /^\r?\n/.test(text) || text === '' ? '' : '\n';
  const written = inFormOf(here, `${head}${gap}`) + text;
  fs.writeFileSync(absolute, written, 'utf8');
  return written;
}

async function writeLocalItem(ctx, action) {
  if (linkInTheWay(ctx, action)) return false;
  const canvasType = action.canvasType;
  let markdown = null;
  let downloadsFailed = 0;

  if (canvasType === 'sub_header') {
    writeLocalHeader(ctx, action);
  } else {
    const { item, content } = await contentFor(ctx, action);
    if (canvasType === 'file') {
      markdown = await writeLocalFileItem(ctx, action, item, content);
      if (markdown === null) return false;
    } else {
      const absolute = absolutePath(ctx, action.itemPath);
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      const maps = ctx.linkMaps();
      const body =
        (content && (content.body || content.description || content.message)) ||
        '';
      if (body) {
        ({ failed: downloadsFailed } = await downloadReferencedFiles(
          ctx.courseId,
          body,
          action.folder,
          ctx.state,
          maps.canvasToLocal,
          ctx.courseDir,
          {
            gitDirty: ctx.gitDirty,
            skipped: ctx.skipped,
            foreignFiles: ctx.foreignEmbeds,
            claims: ctx.binaryClaims,
            forItem: action.itemPath,
            origin: ctx.instanceOrigin,
          },
        ));
        ctx.invalidate();
      }
      markdown = canvasItemToMarkdown(
        content || {
          title: action.title,
          external_url: item.external_url,
          content_id: item.content_id,
          id: item.id,
          new_tab: item.new_tab,
        },
        canvasType,
        {
          escapeBraces: ctx.escapeBraces,
          linkResolver: (href) =>
            resolveCanvasLink(href, action.itemPath, maps.canvasToRelative, {
              origin: ctx.instanceOrigin,
            }),
          fileResolver: createPullFileResolver(
            ctx.courseId,
            action.itemPath,
            ctx.linkMaps().canvasToLocal,
            { origin: ctx.instanceOrigin },
          ),
          rootResolver: rootAddressesOf(
            textOf(ctx, action.itemPath),
            ctx.instanceOrigin,
          ),
          existingFrontmatter: frontmatterOf(ctx, action.itemPath),
          ...publishedOfNew(action),
        },
      );
      // As late as it can be: everything above was network, and this is the
      // last moment before the author's file is replaced.
      if (!stillAsRead(ctx, action)) return false;
      // Reassigned to what actually landed, because `localWriteHash` below
      // hashes this variable. Hash the unformatted string instead and the row
      // describes a file that never existed, so the very next run reads the
      // item as changed locally and pushes it back — the defect this write
      // exists to close, moved one line down.
      markdown = action.keepsText
        ? await writeAroundText(ctx, absolute, markdown)
        : await writeMarkdown(absolute, markdown, ctx.log.warn);
    }
  }

  // Canvas moves a module item to the file that replaces its own and to no
  // other, so the file it was on is this one, under an id it had.
  const held = getItem(ctx.state, action.itemPath)?.entry;
  const replaced =
    canvasType === 'file' &&
    held?.module_item_id != null &&
    String(held.module_item_id) === String(action.moduleItemId) &&
    held.canvas_id != null;
  const earlier = replaced
    ? [...earlierIdsOf(ctx.state, held.canvas_id), held.canvas_id]
    : [];
  const recorded = localWriteHash(ctx, action, markdown);
  recordRow(
    ctx,
    action.folder,
    action.itemPath,
    {
      canvas_type: canvasType,
      canvas_id: action.canvasId ?? undefined,
      page_url: action.pageUrl ?? undefined,
      module_item_id: action.moduleItemId ?? undefined,
      // A file without a wrapper has the title its name gives, whatever Canvas
      // calls it: `hasTitleChanged` in the planner compares the two.
      title: isOwnBinary(action) ? titleOfOwnBinary(action) : action.title,
      // The same baseline the push side records, and from the same place: a
      // pull-shaped action carries the Canvas item's indent, and this tool's
      // model is that the two sides hold one indent between them. Leave it
      // out and an item whose last write was a pull has no baseline to
      // compare a later subfolder move against.
      indent: action.indent ?? undefined,
      published: action.published ?? undefined,
      local_hash: recorded,
      // A page whose embedded file failed to download is on disk with the
      // Canvas link standing in for the file, and is not in step with Canvas
      // yet. Its Canvas baseline is recorded as one no gather ever produces,
      // so the next run reads Canvas as changed, writes the page again and
      // retries the download. Keeping the previous hash would do the same for
      // an update, but a create has none, and a null reads as "unchanged" for
      // good.
      canvas_hash:
        downloadsFailed > 0
          ? `${INCOMPLETE_PREFIX}${action.canvasHash ?? ''}`
          : (action.canvasHash ?? undefined),
      canvas_markdown_hash: action.canvasMarkdownHash ?? undefined,
      canvas_updated_at: action.canvasUpdatedAt ?? null,
    },
    // A create's slot in `item_order`: after the file it lands behind, as
    // the push side records its own. An update carries none and keeps the
    // slot the item has.
    { predecessors: action.predecessors },
  );
  if (canvasType === 'file') {
    addEarlierIds(ctx.state, action.canvasId, earlier);
    settleHoldersHere(ctx, action, earlier);
  }
  // The file here was written from the body on Canvas, links and all. Not where
  // its text stayed and a link in it still waits for its address on Canvas.
  if (markdown !== null && !(action.keepsText && action.linksToCome))
    delete getItem(ctx.state, action.itemPath)?.entry.relink;
  if (markdown !== null) ctx.localWrites.add(action.itemPath);
  // The wrapper and the binary are as they were: what changed in Canvas has no
  // place in them, and the row is all that was written.
  if (canvasType === 'file' && action.readHash != null && !action.adopted) {
    return { sameHere: recorded === action.readHash };
  }
}

function deleteLocalItem(ctx, action) {
  const absolute = absolutePath(ctx, action.itemPath);
  const gone = !fs.existsSync(absolute);
  // A text header is a folder, and the delete below is recursive. The plan
  // names one only when every file it knows of in it has gone before, so
  // whatever is left is a file the plan did not count on: written since, in a
  // folder nested too deep for the scanner, or under a name it skips.
  const left =
    action.canvasType === 'sub_header' ? firstFileIn(absolute) : null;
  if (left != null) {
    ctx.skipped.push({
      kind: 'item',
      reason: 'folder-not-empty',
      moduleFolder: action.folder,
      itemPath: action.itemPath,
      action: action.type,
      remedy:
        `${visible(action.itemPath)}/ still holds ${visible(toPosixPath(left))}, so the folder ` +
        'was not deleted. Only its text header is gone from Canvas. Move or ' +
        'delete what is in it, then run again.',
      why: `it still holds ${toPosixPath(left)}`,
    });
    return false;
  }
  fs.rmSync(absolute, {
    recursive: true,
    force: true,
  });
  if (action.canvasType !== 'sub_header' && !action.itemPath.endsWith('.md')) {
    // Its folder's list of unpublished files is no place for a file that is
    // gone: a later one of the same name would be hidden by it.
    try {
      setFilePublished(path.dirname(absolute), path.basename(absolute), true);
    } catch (err) {
      ctx.log.warn(
        `  [${ctx.tag}] Could not take ${visible(action.itemPath)} out of the ` +
          `_category_.json of its folder: ${visible(err.message)}`,
      );
    }
  }
  noteItemGoneOnCanvas(ctx, getItem(ctx.state, action.itemPath)?.entry);
  deleteItem(ctx.state, action.itemPath);
  ctx.invalidate();
  // Deleted by somebody since the plan was made. The row goes with it, but a
  // delete that found nothing is not one the report may count.
  if (gone) {
    ctx.kept.push({
      itemPath: action.itemPath,
      why: 'its file was gone already',
      gone: true,
    });
    return false;
  }
}

/**
 * Move every file of a reorder out of the way, so none can land on another.
 *
 * The parking half is the dangerous half. A throw partway through — EPERM, a
 * full disk, an editor holding a handle — used to leave the files it had
 * already moved sitting under a temporary name that `scanCourse` skips, so the
 * next run read them as locally deleted and `push --prune-canvas` offered to
 * delete their Canvas objects. Every file it moved is therefore put back before
 * the error propagates, and a restore that itself fails names the files rather
 * than going quiet: those are the ones somebody has to rename by hand.
 *
 * The temporary name carries the original basename, which is what lets
 * `recoverOrderTemps` in `lib/sync/gather.js` clean up after a process that was
 * killed outright and never ran this unwind at all.
 */
async function parkForReorder(ctx, moves) {
  const parked = [];
  try {
    for (const move of moves) {
      const { from, to } = move;
      const source = absolutePath(ctx, from);
      // Said out loud rather than skipped. The plan was built from a scan that
      // saw this path, so a source that is gone by the time the rename runs is
      // either a file the author deleted in the seconds since or a caller
      // handing over a path that was never there — and until this line, a bug
      // of the second kind looked exactly like the first and neither said
      // anything at all. Either way the item keeps the number it has while
      // everything around it moves, which is a module in an order nobody asked
      // for, and worth a line whichever of the two put it there.
      if (!fs.existsSync(source)) {
        ctx.log.warn(
          `  [${ctx.tag}] Could not reorder ${visible(from)} to ${visible(to)}: there is nothing at ` +
            `${visible(from)}. It keeps its current number and the rest of the module ` +
            'is renumbered around it.',
        );
        continue;
      }
      const tempPath = `${path.posix.dirname(from)}/${ORDER_TEMP_PREFIX}${path.posix.basename(from)}`;
      const temp = absolutePath(ctx, tempPath);
      // Only ever a leftover `recoverOrderTemps` could not put back. Renaming
      // over it would destroy the one copy of whatever it holds, so the reorder
      // stops instead and the unwind below undoes what it has done so far.
      if (fs.existsSync(temp)) {
        throw new Error(
          `${visible(from)} cannot be renumbered: ${visible(tempPath)} is already there, left ` +
            'over from an interrupted run. Move or remove it and run again.',
        );
      }
      await renameWhenFree(source, temp);
      parked.push({ ...move, temp });
    }
  } catch (err) {
    const stranded = [];
    for (const entry of parked) {
      try {
        await renameWhenFree(entry.temp, absolutePath(ctx, entry.from));
      } catch {
        stranded.push(entry.from);
      }
    }
    if (stranded.length === 0) throw err;
    const names = stranded.join(', ');
    ctx.log.error(
      `  [${ctx.tag}] Renumbering failed and these files could not be put back ` +
        `under their own names: ${visible(names)}. Each is still on disk under ` +
        `${ORDER_TEMP_PREFIX}<name> in its own folder. Rename it by hand ` +
        'before the next sync, which would otherwise read it as deleted.',
    );
    throw new Error(
      `${err.message} (and ${visible(names)} could not be put back; see above)`,
      { cause: err },
    );
  }
  return parked;
}

/**
 * Take the module's order from Canvas, which locally means renaming files.
 *
 * The numeric prefix *is* the local order, so there is nothing else to change.
 * Every rename lands via a temporary name, because a reorder routinely moves
 * two files into each other's slots and the second would overwrite the first.
 *
 * **One depth at a time**, and that is what the loop is shaped around. Renaming
 * a subfolder moves every path inside it, so a child's source is not knowable
 * until its parent has landed. Parking the whole module up front looked for the
 * children under the parent's *new* name while the parent was still sitting
 * under its temporary one, found them at neither name, and skipped every one of
 * them in silence — the folder then unparked carrying its children at their old
 * numbers, while the state recorded the new ones. Parking a level only once the
 * level above it has landed is what makes the source exist. It gives up nothing
 * the parking is for: a renumber never leaves its own directory, so only items
 * at the same depth can land on each other, and those are still parked together
 * before any of them moves.
 *
 * `remap` holds where each planned path actually **is**, not where the plan
 * wanted it. A move that did not happen leaves its entry at the path it still
 * has, the items under it resolve through that, and both the state's rows and
 * its `item_order` come out describing the disk rather than the plan.
 *
 * **Links follow, once, at the end.** Each level's landed renames are kept as a
 * batch of their own, in the order they landed, which is the composition
 * `buildRenameMap` reads: a child's rename is spelt in its parent's new terms,
 * exactly as it was recorded in the state. One walk over the course then
 * follows all of them (`relinkAfterReorder`), in the `finally` as well, so a
 * level that throws still leaves the links matching the levels that landed.
 */
async function reorderLocalModule(ctx, action) {
  const levels = new Map();
  // An item this run was to create, and did not: its create failed or was
  // refused, and has already said so. There is nothing on disk to move, and
  // naming it would only add a warning about a file that was never there.
  const order = action.order.filter(
    (entry) =>
      !entry.created ||
      (fs.existsSync(absolutePath(ctx, entry.itemPath)) &&
        linkOnTheWay(ctx.courseDir, entry.itemPath) === null),
  );
  for (const entry of order) {
    const depth = entry.itemPath.split('/').length;
    const level = levels.get(depth);
    if (level) level.push(entry);
    else levels.set(depth, [entry]);
  }

  const remap = new Map();
  // Carried to the state one level at a time, because `renamePaths` expands a
  // directory move over everything under it: handed a parent and its children
  // in one batch, the parent's expansion claims the children first and their
  // own renames become no-ops. A level at a time is also the batch that needs
  // the temporary keys, since only siblings swap slots.
  let landed = [];
  const batches = [];
  const record = () => {
    if (landed.length === 0) return;
    renamePaths(ctx.state, landed);
    batches.push(landed);
    landed = [];
  };

  try {
    for (const depth of [...levels.keys()].sort((a, b) => a - b)) {
      const moves = [];
      for (const entry of levels.get(depth)) {
        const current = throughRemap(entry.itemPath, remap);
        remap.set(entry.itemPath, current);
        const target = renumberPath(current, entry.position);
        if (current !== target)
          moves.push({ entry, from: current, to: target });
      }
      if (moves.length === 0) continue;

      const parked = await parkForReorder(ctx, moves);
      for (const { entry, temp, from, to } of parked) {
        const destination = absolutePath(ctx, to);
        // `lstat`, which sees a link itself: `existsSync` follows one, so a
        // link whose target is gone read as a free name and was replaced.
        if (fs.lstatSync(destination, { throwIfNoEntry: false })) {
          await renameWhenFree(temp, absolutePath(ctx, from));
          ctx.log.warn(
            `  [${ctx.tag}] Could not reorder ${visible(from)} to ${visible(to)}: something is already there.`,
          );
          continue;
        }
        await renameWhenFree(temp, destination);
        remap.set(entry.itemPath, to);
        landed.push({ from, to });
      }
      record();
    }
  } finally {
    // In a `finally` because a throw from a later level must not leave the
    // state describing files an earlier one has already moved. An item row at a
    // path nothing is on is exactly what the next run reads as locally deleted.
    record();
    const module = getModule(ctx.state, action.folder);
    // An order naming nothing is not an order to empty the module by: the
    // sequence is rewritten wholesale, so the length check is what keeps a
    // degenerate action from erasing the base every later run compares against.
    //
    // Rewritten from the plan, plus every row the plan does not name. An item
    // this run created is recorded into the order at rank 3, and the planner
    // never saw it to name it; built from the plan alone, the sequence dropped
    // it, and the next run compared against a base that had never heard of the
    // item. Whatever this reorder renamed, `renamePath` has already respelt in
    // place, so the rest of the list is read as it now stands.
    if (module && order.length > 0) {
      const ordered = order.map((entry) => throughRemap(entry.itemPath, remap));
      const named = new Set(ordered);
      const rest = (module.item_order || []).filter(
        (itemPath) =>
          !named.has(itemPath) && module.items && module.items[itemPath],
      );
      module.item_order = [...ordered, ...rest].sort(compareItemPaths);
    }
    ctx.invalidate();
    await relinkAfterReorder(ctx, action, batches);
  }
}

/**
 * Follow a local renumber through every link in the course, and re-record the
 * fingerprint of each page this run pulled or sent that the relink touched.
 *
 * The renumber has already landed on disk and in the state, so the walk sees
 * the course as it now is; see `relinkCourse` in `lib/convert/relink-files.js`.
 * Only a run that writes locally gets here at all: `status` and `--dry-run`
 * never call `applyPlan`, and `push` never plans a local reorder.
 *
 * **The fingerprint, and only for this run's own writes.** A page pulled
 * earlier in the run had its links resolved against the state as it stood
 * then, so a link into this module reads the old number, and the relink
 * respells it. Its row was recorded from the pre-relink text; left alone, the
 * next sync reads the respelt link as a local edit and pushes the page back to
 * Canvas for nothing, since the link names the same Canvas object either way.
 * Such a page holds nothing the author has written since it landed, so its row
 * may take the new hash. So may that of a page this run sent, as long as the
 * file is still what was sent: an edit saved since is for the next push. Canvas
 * has its links by address, or the second pass gives it those
 * (`resolvePendingLinks`). Every other page the relink rewrites keeps its old
 * hash and reads as locally changed. It may hold edits no sync has carried yet,
 * which a fresh hash would hide from the next push, and whether its links have
 * an address on Canvas is not known: the gather reads no page that did not
 * change.
 *
 * **A failure is a skipped entry and goes no further.** The files and the state
 * already agree with each other; only the links lag, and throwing here would
 * turn a completed reorder into a failed action the report then misdescribes.
 */
async function relinkAfterReorder(ctx, action, batches) {
  if (batches.length === 0) return;
  try {
    carryUnpublishedFiles(batches, { courseDir: ctx.courseDir });
  } catch (err) {
    ctx.log.warn(
      `  [${ctx.tag}] Renumbered ${visible(action.folder)}, but the list of unpublished ` +
        `files in a _category_.json could not follow: ${visible(err.message)}`,
    );
  }
  const { lookup } = buildRenameMap(batches);
  const before = ctx.renamed;
  ctx.renamed = (itemPath) => lookup(before(itemPath));
  ctx.renames.push(...batches);
  // What an action before this one skipped is where this one put it.
  for (const entry of ctx.skipped) {
    if (entry.itemPath != null) entry.itemPath = lookup(entry.itemPath);
  }
  ctx.localWrites = new Set([...ctx.localWrites].map(lookup));
  ctx.sentItems = new Set([...ctx.sentItems].map(lookup));
  ctx.linkedLate = new Set([...ctx.linkedLate].map(lookup));
  const asSent = new Set(
    [...ctx.sentItems].filter((itemPath) => {
      const row = getItem(ctx.state, itemPath)?.entry;
      return row != null && row.local_hash === localHashOf(ctx, itemPath);
    }),
  );

  const courseDir = path.resolve(ctx.courseDir);
  const repoDir = ctx.repoDir || path.dirname(courseDir);
  let written;
  try {
    written = await relinkCourse(batches, { courseDir, repoDir, log: ctx.log });
  } catch (err) {
    const failure =
      `Renumbered ${visible(action.folder)}, but the links to its files could not be ` +
      `updated: ${visible(err.message)}. Links into ${visible(action.folder)} may still name ` +
      'the old numbers; npx coursewright check-links lists them.';
    ctx.log.warn(`  [${ctx.tag}] ${failure}`);
    ctx.skipped.push({
      kind: 'module',
      reason: 'links-not-updated',
      moduleFolder: action.folder,
      action: action.type,
      remedy: failure,
    });
    return;
  }

  for (const shown of written) {
    const itemPath = toPosixPath(
      path.relative(courseDir, path.join(repoDir, shown)),
    );
    if (!insideCourse(itemPath)) continue;
    if (!ctx.localWrites.has(itemPath) && !asSent.has(itemPath)) continue;
    const found = getItem(ctx.state, itemPath);
    const hash = found && localHashOf(ctx, itemPath);
    if (hash) found.entry.local_hash = hash;
  }
}

/**
 * Rewrite a module's `item_order` to the sequence local and Canvas already
 * share (`planBaseOrderRepair` in `lib/sync/plan.js`).
 *
 * The sequence names only the paths all three sides held, so the order may
 * hold others: an item linked on one side only, or one a rename brought into
 * the module. Each keeps its slot after the path it follows now, rather than
 * being dropped, which would make the next run read it as never synced.
 *
 * Only a path this module holds a row for is placed. The plan's paths are
 * re-keyed already, and the `rekey-base` that re-keys the state runs first at
 * the same rank; should it have failed, the new path has no row here and the
 * old one keeps its slot, so the order never names a row that is not there.
 */
function recordBaseOrder(ctx, action) {
  const module = getModule(ctx.state, action.folder);
  if (!module) return;
  const items = module.items || {};
  const current = Array.isArray(module.item_order) ? module.item_order : [];
  const order = [];
  for (const itemPath of action.order.map(toPosixPath)) {
    if (items[itemPath] && !order.includes(itemPath)) order.push(itemPath);
  }
  current.forEach((itemPath, index) => {
    if (order.includes(itemPath)) return;
    placeAfterPredecessors(order, itemPath, current.slice(0, index));
  });
  module.item_order = order;
  ctx.log.verbose(
    `  [${ctx.tag}] ${visible(action.folder)}: recorded the order both sides already share.`,
  );
}

/** Forget an item that is gone on both sides. */
function dropBaseRow(ctx, action) {
  noteItemGoneOnCanvas(ctx, getItem(ctx.state, action.itemPath)?.entry);
  deleteItem(ctx.state, action.itemPath);
  ctx.invalidate();
}

// ---------------------------------------------------------------------------
// The dispatch table
// ---------------------------------------------------------------------------

const HANDLERS = {
  'rekey-base': (ctx, action) => {
    const { from, to, stays } = action;
    renamePaths(ctx.state, [{ from, to, stays }]);
    // Its body on Canvas names the files of the folder it left (`noteRelinks`
    // in `lib/sync/plan.js`), until a write of the item takes the mark off.
    const moved = getItem(ctx.state, action.to);
    if (moved && action.relink) moved.entry.relink = true;
    // Whether this is the file it was has its answer (`note-asked-rename`).
    if (moved) delete moved.entry.rename_asked;
    // The object the row names is in no module (`outsideOf` in
    // `lib/sync/plan.js`), and the row says so from here on: a run that ends
    // before the module item leaves the next one a page to place, and no
    // question.
    if (moved && action.unplaced) delete moved.entry.module_item_id;
    ctx.invalidate();
  },
  // Not a write to either side: it records that a local folder and a Canvas
  // module are the same module, which is the one thing an adopted module has
  // nobody else to learn. Every action below addresses Canvas by a module id,
  // and `moduleIdFor` reads this row when the plan could not name one.
  'link-base-module': (ctx, action) => {
    ensureModule(ctx.state, action.folder, {
      canvas_module_id: action.canvasModuleId,
      name: action.name,
      position: action.position,
    });
    ctx.invalidate();
  },
  'drop-base-row': dropBaseRow,
  'drop-base-module': (ctx, action) => {
    noteModuleGoneOnCanvas(ctx, action.folder);
    deleteModuleFromState(ctx.state, action.folder);
    ctx.invalidate();
  },
  // The live fingerprints of an item that is unchanged on Canvas
  // (`planHashRefresh` in `lib/sync/plan.js`), and nothing else about the row
  // touched, `synced_at` included, because nothing synced.
  // Only while the row still holds the hash the plan read: an upload or a pull
  // earlier in this run that recorded the row describes Canvas after the write,
  // and a module delete may have taken the row already. No link map reads a
  // hash, so there is nothing to invalidate.
  'refresh-base-hash': (ctx, action) => {
    const found = getItem(ctx.state, action.itemPath);
    if (!found) return;
    if (action.localHash !== undefined) {
      if (found.entry.local_hash === action.recordedLocalHash) {
        found.entry.local_hash = action.localHash;
      }
      return;
    }
    if (found.entry.canvas_hash !== action.recordedHash) return;
    found.entry.canvas_hash = action.canvasHash;
    if (action.canvasMarkdownHash != null) {
      found.entry.canvas_markdown_hash = action.canvasMarkdownHash;
    }
    found.entry.canvas_updated_at = action.canvasUpdatedAt ?? null;
    // Canvas has the file as it is here, which no save of the state said yet
    // (`isAlreadySent` in `lib/sync/plan.js`).
    if (action.sent) {
      found.entry.local_hash = action.sent.localHash;
      found.entry.title = action.sent.title;
      found.entry.indent = action.sent.indent;
      if (action.sent.relink) found.entry.relink = true;
      else delete found.entry.relink;
    }
  },
  'record-base-order': recordBaseOrder,
  // Marks with nothing left to them (`forgetDeadMarks` in `lib/sync/plan.js`),
  // each only while it still says what the plan read.
  'forget-left-file': (ctx, action) => forgetLeftFile(ctx, action.canvasFileId),
  'forget-left-item': (ctx, { itemPath, moduleItemId }) => {
    const row = getItem(ctx.state, itemPath)?.entry;
    if (String(row?.left_item) === String(moduleItemId)) delete row.left_item;
  },
  'forget-unlock': (ctx, action) => forgetUnlock(ctx, action.canvasFileId),
  'forget-unanswered-create': (ctx, { key }) =>
    forgetUnansweredCreate(ctx, key),
  // A file in a folder renamed by hand that may be this row's, which a run that
  // cannot ask leaves open (`applyRenames` in `lib/sync/plan.js`).
  'note-asked-rename': (ctx, { itemPath }) => {
    const row = getItem(ctx.state, itemPath)?.entry;
    if (row) row.rename_asked = true;
  },
  'forget-asked-rename': (ctx, { itemPath }) => {
    const row = getItem(ctx.state, itemPath)?.entry;
    if (row) delete row.rename_asked;
  },
  'forget-next-file': (ctx, { itemPath, canvasFileId }) => {
    const row = getItem(ctx.state, itemPath)?.entry;
    if (String(row?.next_file) !== String(canvasFileId)) return;
    delete row.next_file;
    delete row.next_sha256;
  },
  // `synced_at` stays, because nothing synced.
  'record-publish-state': (ctx, action) => {
    const entry = action.itemPath
      ? getItem(ctx.state, action.itemPath)?.entry
      : getModule(ctx.state, action.folder);
    if (!entry) return;
    const { published } = entry;
    entry.published = action.published;
    // Unpublished on both sides since, which does not say who did it first.
    if (action.itemPath && published === true) {
      noteFoundLock(ctx, action.itemPath);
    }
  },

  'create-canvas-module': async (ctx, action) => {
    const result = await createModule(ctx.courseId, {
      name: action.name,
      position: action.position,
    });
    const live = normaliseBoolean(result.published) ?? undefined;
    const entry = ensureModule(ctx.state, action.folder, {
      canvas_module_id: result.id,
      name: action.name,
      position: action.position,
      published: live,
    });
    const { published, recordPublished } = action;
    if (recordPublished !== undefined) {
      // Its folder says something else, and what this run writes on Canvas is
      // no answer to that.
      if (recordPublished === null) delete entry.published;
      else entry.published = recordPublished;
    }
    // Canvas makes every module unpublished.
    if (published === undefined || published === (live ?? false)) return;
    // After the row, so that a request
    // that fails leaves a state the next run reads as still to change.
    ctx.save(ctx.state);
    await publishCanvasModule(ctx, {
      ...action,
      record: recordPublished === undefined,
    });
  },
  'update-canvas-module': async (ctx, action) => {
    await updateModule(ctx.courseId, moduleIdFor(ctx, action), {
      name: action.name,
      position: action.position,
    });
    ensureModule(ctx.state, action.folder, {
      name: action.name,
      position: action.position,
    });
  },
  'delete-canvas-module': async (ctx, action) => {
    const moduleId = moduleIdFor(ctx, action);
    forgetModulePositions(ctx, moduleId);
    const { items = {} } = getModule(ctx.state, action.folder) || {};
    for (const row of Object.values(items)) {
      const { module_item_id: id, canvas_id: fileId } = row ?? {};
      if (lockWasOf(ctx, id)) markUnlock(ctx, fileId, gatheredFile(ctx, id));
    }
    ctx.save(ctx.state);
    let goneThere = false;
    try {
      await deleteCanvasModule(ctx.courseId, moduleId);
    } catch (err) {
      if (!isNotFound(err)) throw err;
      goneThere = true;
    }
    noteItemsGoneWithModule(ctx, action.folder, moduleId);
    deleteModuleFromState(ctx.state, action.folder);
    ctx.invalidate();
    return goneThere ? { goneThere } : undefined;
  },

  'create-canvas-item': createCanvasItem,
  'update-canvas-item': updateCanvasItem,
  'move-canvas-item': moveCanvasItem,
  'delete-canvas-item': deleteCanvasItem,
  'unlink-canvas-item': unlinkCanvasItem,
  'delete-canvas-file': deleteCanvasFile,
  'lock-canvas-file': lockAgain,
  'unlock-canvas-file': takeUpUnlock,
  'remove-canvas-item': removeLeftItem,
  'reorder-canvas-module': reorderCanvasModule,

  'create-local-module': (ctx, action) => {
    if (linkInTheWay(ctx, action)) return false;
    const dir = absolutePath(ctx, action.folder);
    fs.mkdirSync(dir, { recursive: true });
    writeCategoryFile(dir, action.name, action.position ?? 0, action.published);
    ensureModule(ctx.state, action.folder, {
      canvas_module_id: action.canvasModuleId,
      name: action.name,
      position: action.position,
      published: action.published ?? undefined,
    });
  },
  'update-local-module': (ctx, action) => {
    const dir = absolutePath(ctx, action.folder);
    fs.mkdirSync(dir, { recursive: true });
    // The action's position, as every other write of this file takes it. It
    // used to come from the state row instead, which is a record of the last
    // run rather than of the folder — and a row carrying no `position` fell
    // through to `0`, which `writeCategoryFile` then wrote over whatever the
    // author had, moving the module to the top of the sidebar.
    writeCategoryFile(dir, action.name, action.position ?? 0);
    ensureModule(ctx.state, action.folder, { name: action.name });
  },
  'delete-local-module': (ctx, action) => {
    fs.rmSync(absolutePath(ctx, action.folder), {
      recursive: true,
      force: true,
    });
    noteModuleGoneOnCanvas(ctx, action.folder);
    deleteModuleFromState(ctx.state, action.folder);
    ctx.invalidate();
  },

  'create-local-item': (ctx, action) => {
    if (action.replacesRow) dropBaseRow(ctx, action);
    return writeLocalItem(ctx, action);
  },
  'update-local-item': writeLocalItem,
  'delete-local-item': deleteLocalItem,
  'reorder-local-module': reorderLocalModule,
  'publish-local-item': takePublishState,
  'publish-local-module': publishLocalModule,
  'publish-canvas-item': publishCanvasItem,
  'publish-canvas-module': publishCanvasModule,
};

/**
 * Have the second pass come back to an item that was just written and recorded.
 *
 * The row says so as well (`relink`) until that pass has it. A run that ended in
 * between left a body on Canvas with the link as it is written here, which leads
 * nowhere there, and a row that said the item was done: no later run sent it.
 */
function noteUnresolved(ctx, action) {
  ctx.unresolved.set(action.itemPath, action);
  getItem(ctx.state, action.itemPath).entry.relink = true;
}

/**
 * Whether one of these items was to be made by this run and was not. A later
 * run makes it, and a link to it is due then. Not so a link to what is not here,
 * or in a module this run is not for: sending its page again would not help it.
 */
function failedToMake(ctx, paths) {
  const wanted = new Set([...(paths ?? [])].map((ref) => ref.normalize()));
  return ctx.errors.some(
    ({ action }) =>
      action.type === 'create-canvas-item' &&
      wanted.has(whereItIsNow(ctx, action).itemPath.normalize()),
  );
}

/**
 * The second pass, for items whose markdown linked to something this run had
 * not created yet.
 *
 * Push has always made this pass; what is new is that it re-records the
 * fingerprint. Writing the resolved HTML and leaving the row describing the
 * unresolved version would make every later sync see a Canvas-side change that
 * nobody made — and pull it over the author's file.
 */
async function resolvePendingLinks(ctx) {
  if (ctx.unresolved.size === 0) return;
  ctx.invalidate();
  for (const planned of ctx.unresolved.values()) {
    // The reorders of the run come between the write of the item and this one.
    const action = whereItIsNow(ctx, planned);
    const found = getItem(ctx.state, action.itemPath);
    if (!found) continue;
    try {
      const written = await writeContent(ctx, action, {
        canvasId: found.entry.canvas_id,
      });
      const moduleItemId = found.entry.module_item_id ?? null;
      recordCanvasWrite(ctx, action, {
        item: {
          id: moduleItemId,
          title: action.title,
          indent: action.indent ?? 0,
        },
        content: written.result,
        canvasId: written.canvasId,
        pageUrl: written.pageUrl,
        localHash: sentHashOf(ctx, action.itemPath, { text: written.raw }),
      });
      // Canvas refused the item it links to, so the link still leads nowhere.
      if (failedToMake(ctx, written.unresolved)) {
        getItem(ctx.state, action.itemPath).entry.relink = true;
      }
    } catch (err) {
      ctx.errors.push({
        action: { type: 'resolve-links', itemPath: planned.itemPath },
        error: shortReason(err),
        next: canvasProblem(err)?.next,
      });
    }
    // Saved per item, success and failure alike, for the executor loop's
    // reason: the write above re-rendered the item on Canvas and re-recorded
    // its fingerprints (and a failed one may still have uploaded an embedded
    // binary), and an interrupt during the next item must not lose that. A
    // row left describing the unresolved version reads as a Canvas-side
    // change nobody made, and the next sync would pull it over the author's
    // file.
    ctx.save(ctx.state);
  }
}

/**
 * Have the row of a file item that is unpublished from here on say whose lock
 * the file has. `lock_found` is for one that was there already: somebody locked
 * the file in Canvas, or unpublished the item there, and the item took that
 * state over, in a sync or because it came to the file. That lock is not the
 * item's to take along when it goes, and nothing opens the file for it.
 *
 * Not for a file this run locked for an item, nor for one that another item of
 * the course had closed itself.
 */
function noteFoundLock(ctx, itemPath) {
  const row = getItem(ctx.state, itemPath)?.entry;
  if (row?.canvas_type !== 'file') return;
  delete row.lock_found;
  if (row.published !== false) return;
  const ids = [row.canvas_id, ...earlierIdsOf(ctx.state, row.canvas_id)];
  const isOwn = ids
    .map(String)
    .some((id) => ctx.lockedForItems.has(id) || ctx.closedByItems.has(id));
  if (!isOwn) row.lock_found = true;
}

/**
 * Whether the lock of a file is that of the file item this run takes from it:
 * the item was unpublished at the last sync and had closed the file. A file
 * that was open then and is locked now was locked by somebody in Canvas since,
 * and stays that way when the item goes. So does one whose item has no recorded
 * state, and one whose row has no module item yet: nothing says which row that
 * is.
 */
function lockWasOf(ctx, moduleItemId) {
  return moduleItemId != null && ctx.closedAtStart.has(String(moduleItemId));
}

/**
 * What a module took along: its items, and with the file items among them what
 * may have kept their files locked. The files stay, and whether one is locked
 * is asked only once it turns out that a page shows it.
 */
function noteItemsGoneWithModule(ctx, folder, moduleId) {
  for (const { item } of ctx.canvasContent.values()) {
    if (item && String(item.module_id) === String(moduleId)) {
      ctx.goneItems.add(String(item.id));
    }
  }
  const { items = {} } = getModule(ctx.state, folder) || {};
  for (const row of Object.values(items)) {
    if (row && row.canvas_type === 'file' && row.canvas_id != null) {
      ctx.perhapsLocked.push({
        ids: [row.canvas_id],
        file: null,
        own: lockWasOf(ctx, row.module_item_id),
      });
    }
  }
}

/**
 * The same for a file item whose module item Canvas no longer has, when its row
 * goes. Deleting an item in Canvas leaves the lock of its file. That the item
 * was unpublished at the last sync is what says whose lock it is; without that
 * the file is only looked at, and named when it is locked.
 */
function noteItemGoneOnCanvas(ctx, row) {
  if (row?.canvas_type !== 'file' || row.canvas_id == null) return;
  ctx.perhapsLocked.push({
    ids: [row.canvas_id],
    file: null,
    own: closedItsFile(row),
  });
  if (closedItsFile(row)) markUnlock(ctx, row.canvas_id);
}

/**
 * And for a file that an earlier run took such an item from and did not get to
 * open (`pending_unlocks`), which the plan weighed.
 */
function takeUpUnlock(ctx, { canvasFileId, file, own }) {
  ctx.perhapsLocked.push({ ids: [canvasFileId], file, own, isLeft: true });
}

/** And for each file item of a module Canvas no longer has. */
function noteModuleGoneOnCanvas(ctx, folder) {
  const { items = {} } = getModule(ctx.state, folder) || {};
  for (const row of Object.values(items)) noteItemGoneOnCanvas(ctx, row);
}

/**
 * Whether a file item is on a Canvas file, so that its lock is what the author
 * says with `published`, or what somebody set in Canvas.
 *
 * The rows are asked, and so are the items Canvas listed: a colleague can have
 * made one on a file the engine uploaded, and one whose row is lost is adopted
 * by a later run. An item listed before this run may name an id an upload has
 * replaced since without the state knowing it, so a file item on a file of this
 * name in this folder counts as well.
 */
function fileItemIsOn(ctx, ids, file) {
  const rows = fileItemRows(ctx.state);
  if (rows.some(([, row]) => ids.has(String(row.canvas_id)))) return true;
  for (const { item, content } of ctx.canvasContent.values()) {
    if (!item || item.type !== 'File') continue;
    if (ctx.goneItems.has(String(item.id))) continue;
    if (ids.has(String(item.content_id))) return true;
    if (
      content &&
      content.display_name === file.display_name &&
      String(content.folder_id) === String(file.folder_id)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Whether an unpublished file item here stands for a binary, by its path.
 *
 * Asked beside `fileItemIsOn`, which goes by the file on Canvas. The two differ
 * once a binary has two files there: when the recorded id turned out to answer
 * with another file, the file item's upload goes to a place of its own
 * (`placeOnCanvas`) and leaves the first file to the page. What the author said
 * about the binary holds for both.
 *
 * @param {object} ctx
 * @param {string} ref - The path of the binary.
 * @param {Set<string>} [except] - Module items that do not count.
 */
function closedHere(ctx, ref, except) {
  return closerHere(ctx, ref, except) !== undefined;
}

/**
 * The first such file item, as `[path, row]`, or undefined. One that the run
 * could not make has no row, and it closes its file all the same: whoever sent
 * the binary locked it for that item (`closedByAnItem`), and the next run makes
 * the item.
 */
function closerHere(ctx, ref, except) {
  return closersHere(ctx, ref, except)[0];
}

/** All of them, the ones with a row first. */
function closersHere(ctx, ref, except = new Set()) {
  const rows = fileItemRows(ctx.state);
  const recorded = rows.filter(
    ([itemPath, row]) =>
      row.published === false &&
      !except.has(String(row.module_item_id)) &&
      binaryRefOf(ctx, itemPath) === ref,
  );
  const withRow = new Set(rows.map(([itemPath]) => itemPath));
  const unmade = (ctx.plan.actions || []).filter(
    ({ type, canvasType, itemPath, published }) =>
      type === 'create-canvas-item' &&
      canvasType === 'file' &&
      published === false &&
      !withRow.has(itemPath) &&
      binaryRefOf(ctx, itemPath) === ref,
  );
  return [...recorded, ...unmade.map(({ itemPath }) => [itemPath, {}])];
}

/**
 * Whether the run unpublishes another file item here on a binary, now or later:
 * that one closes the file then, and its row says so once the run got to it.
 */
function closedByPlan(ctx, ref, except) {
  return (ctx.plan.actions || []).some(
    ({ type, canvasType, itemPath }) =>
      ['publish-canvas-item', 'update-canvas-item'].includes(type) &&
      canvasType === 'file' &&
      itemPath !== except &&
      saysHere(ctx, itemPath) === false &&
      binaryRefOf(ctx, itemPath) === ref,
  );
}

/**
 * The file items the report names as what closes a binary, or undefined without
 * one: `closedBy`, each path that says `published: false` here, and the `row` of
 * the first. Another item on the file is closed along with those
 * (`closeWithAnother` in `plan.js`) and keeps its `published: true` in a push:
 * to publish that one opens nothing, so it stands here only when no other does.
 *
 * One that is gone on Canvas (`closerGone`) is named when no other closes the
 * file. No sync writes into it, so to publish it here opens nothing: the report
 * says that in place of the advice.
 *
 * @param {object} ctx
 * @param {string} ref - The path of the binary.
 * @param {Set<string>} [toClose] - For a preview: the items that the run is to
 *   write `published: false` into here.
 */
function closersNamed(ctx, ref, toClose = new Set()) {
  const closers = closersHere(ctx, ref);
  if (closers.length === 0) return undefined;
  const isGone = ([, row]) => ctx.missingItems.has(String(row.module_item_id));
  const saysSo = ([itemPath]) =>
    toClose.has(itemPath) || saysHere(ctx, itemPath) !== true;
  const orAll = (some, all) => (some.length > 0 ? some : all);
  const saying = orAll(closers.filter(saysSo), closers);
  const named = orAll(
    saying.filter((each) => !isGone(each)),
    saying,
  );
  return {
    closedBy: named.map(([itemPath]) => itemPath),
    row: named[0][1],
    ...(isGone(named[0]) && { closerGone: true }),
  };
}

/**
 * The noted files (`perhapsLocked`) that a page students can see shows, each
 * once, with the ids and the paths it has and whether its lock was that of a
 * file item this run took from it. Or those that a page of `shown` shows.
 */
function notedFiles(ctx, shown = ctx.shownBy) {
  const idsOf = (noted) =>
    [...noted.ids, noted.file?.id].filter((id) => id != null).map(String);
  // An upload after the note may have replaced the file under another id, and
  // its own note names both.
  const taken = new Set(
    ctx.perhapsLocked.filter(({ own }) => own).flatMap(idsOf),
  );
  const files = new Map();
  for (const noted of ctx.perhapsLocked) {
    const ids = idsOf(noted);
    const named = Object.entries(ctx.state.files || {}).filter(
      ([, found]) => found && ids.includes(String(found.canvas_file_id)),
    );
    const [ref, row] = named.find(([each]) => shown.has(each)) || [];
    if (ref === undefined) continue;
    const key = String(row.canvas_file_id);
    const known = files.get(key) || { ref, row, ids: new Set(), named: [] };
    files.set(key, {
      ...known,
      ids: new Set([...known.ids, ...ids]),
      named: [...known.named, ...named.map(([each]) => each)],
      file: noted.file ?? known.file,
      own: known.own || ids.some((id) => taken.has(id)),
      isLeft: known.isLeft || noted.isLeft,
    });
  }
  return [...files.values()];
}

/**
 * Unlock the embedded files this run left locked with no file item on them,
 * and name the other locked ones a page shows.
 *
 * On Canvas a file's lock is the publish state of the module items on it. A
 * file item that says `published: false` locks its file, for a page that embeds
 * the same file too. That is the author's to say, and nothing here touches it.
 * But the lock outlives the item: it stays when the item is deleted or goes to
 * another file, and new bytes under the name of a locked file are locked as
 * well. An embedded file has no `published` of its own, so no key here would
 * take the lock off again, and the page would keep a link students cannot open.
 *
 * **A file is unlocked only when this run took the file item from it**, or an
 * earlier one that was cut off or refused before its unlock (`own`
 * on its note): the item was pruned while a page still shows the file, went to
 * another file, went with its module, or was unlinked, or its row went because
 * Canvas no longer had it, and the state says that the item was unpublished at
 * the last sync (`lockWasOf`). The lock was that item's then. A
 * pull takes rows away too, and changes nothing on Canvas, so it names the file
 * and leaves it: nothing knows whose lock it was afterwards. Any other locked
 * file is somebody else's to open: a lecturer locks the solutions a page links
 * to until the deadline, and a regenerated PDF is not to open them. A lock an
 * earlier run left behind reads the same, so that one is left too. Leaving a
 * file locked by mistake is seen and set right in Canvas in a minute; opening
 * one by mistake is not.
 *
 * **And only when a page students can see shows it** (`ctx.shownBy`). A file
 * that only an unpublished page shows, or none, stays locked: its row stays
 * when the last link goes, and nobody is to find it open then. One that an
 * unpublished page shows is named (`nameHiddenLocks`).
 *
 * Three more things keep a file locked: a file item on it, an unpublished file
 * item here for the same binary (`closedHere`), and a module Canvas would not
 * list, which may hold a file item. The last one is said under "Skipped", and so
 * is a request Canvas refuses: the state keeps the file for the next run then
 * (`settleUnlocks`).
 *
 * What is locked, shown by a page students can see, and not this run's to
 * unlock goes into `leftLocked`, for one line in the report. It costs no
 * request: such a file is known only from the answer to an upload, and a locked
 * file that no run uploads is not found here. The writes note a file in
 * `perhapsLocked` from an answer they had anyway, so a file that is not locked
 * costs nothing either. What is on each is asked here, at the end of the run,
 * because an action later in the run may delete the file item that is on it, or
 * adopt one.
 */
async function unlockEmbeddedFiles(ctx) {
  await settleFoundLocks(ctx);
  nameClosedUploads(ctx);
  nameStillClosed(ctx);
  for (const { ref, row, ids, named, file: noted, own } of notedFiles(ctx)) {
    if (named.some((each) => closedHere(ctx, each))) continue;

    // The file as the run last had it from Canvas. None is a refusal of the
    // read, which says nothing of the state of the file.
    let seen = null;
    const skip = (why) => {
      const again = own && ctx.writesCanvas && redate(ctx, ids, seen);
      if (again) for (const id of ids) ctx.stillToUnlock.add(id);
      ctx.skipped.push({
        kind: 'file',
        reason: 'file-locked',
        moduleFolder: ref.split('/')[0],
        itemPath: ref,
        action: 'unlock-canvas-file',
        remedy:
          `${why} A page shows this file, and students cannot open it while ` +
          `it is locked. Publish file ${row.canvas_file_id} in the Files area ` +
          `of the course${seen ? '' : ' if it is'}; ` +
          `${again ? 'the next `push` or `sync` tries again' : 'no later run does'}.`,
      });
    };
    try {
      const file = noted ?? (await ctx.canvas.getFile(row.canvas_file_id));
      seen = file;
      if (uploadedPublished(file) !== false) continue;
      if (fileItemIsOn(ctx, ids, file)) continue;
      if (own) nameClosers(ctx, ref, ids);
      if (!own || !ctx.writesCanvas) {
        ctx.leftLocked.push({
          ref,
          fileId: file.id,
          pages: ctx.shownBy.get(ref),
          ...(own && { itemGone: true }),
        });
        continue;
      }
      if (!ctx.allItemsListed) {
        skip(
          'It is locked on Canvas, and Canvas would not list every module, so ' +
            'a file item that keeps it unpublished may be in one.',
        );
        continue;
      }
      const answer = await ctx.canvas.unlockFile(file.id);
      if (uploadedPublished(answer) === false) {
        seen = answer;
        skip('Canvas answered the request to unlock it and left it locked.');
        continue;
      }
      ctx.unlocked.push(ref);
      ctx.unlockedFiles.add(String(file.id));
      for (const [each, id] of ctx.copies) {
        if (String(id) === String(file.id)) ctx.copies.delete(each);
      }
    } catch (err) {
      if (isNotFound(err)) continue;
      ctx.rehearses?.couldNotAsk(ref, err);
      skip(
        seen
          ? `Canvas would not unlock it (${err.message}).`
          : `Canvas would not say whether it is still locked (${err.message}).`,
      );
    }
  }
  await nameHiddenLocks(ctx);
  nameLockedCopies(ctx);
  nameNamesakes(ctx);
  settleUnlocks(ctx);
}

/**
 * Name the files this run took an unpublished file item from that only pages
 * students cannot see show (`ctx.hiddenBy`). Such a file stays locked: nobody
 * is to find it open. But the lock was that of the item, and no later run knows
 * that. The run that publishes the page reads no file, so students get a link
 * there that does not open, and nothing says so. This run is the one that can.
 *
 * One request for a file whose state no answer of this run gave, and only for
 * a file the run took such an item from. A file Canvas will not show is not
 * named: it stays as it is either way.
 */
async function nameHiddenLocks(ctx) {
  for (const noted of notedFiles(ctx, ctx.hiddenBy)) {
    const { ref, row, ids, named, own, isLeft } = noted;
    if (!own && !isLeft) continue;
    if (named.some((each) => ctx.shownBy.has(each) || closedHere(ctx, each))) {
      continue;
    }
    try {
      const file = noted.file ?? (await ctx.canvas.getFile(row.canvas_file_id));
      if (uploadedPublished(file) !== false) continue;
      if (fileItemIsOn(ctx, ids, file)) continue;
      nameClosers(ctx, ref, ids);
      ctx.leftLocked.push({
        ref,
        fileId: file.id,
        pages: ctx.hiddenBy.get(ref),
        hidden: true,
      });
    } catch (err) {
      ctx.log.verbose(`${visible(ref)}: not read on Canvas (${err.message}).`);
    }
  }
}

/**
 * Name the files that went up beside the one their page was on, and were locked
 * as that one is. An unpublished file item can be on the other file, which is
 * no reason that the author sees for this one: nothing here closes it.
 */
function nameLockedCopies(ctx) {
  const told = new Set([
    ...ctx.leftLocked.map(({ ref }) => ref),
    ...ctx.skipped.map(({ itemPath }) => itemPath),
  ]);
  for (const [ref, fileId] of ctx.copies) {
    const { file } = ctx.uploads.get(ref);
    const pages = ctx.shownBy.get(ref);
    if (!pages || told.has(ref) || closedHere(ctx, ref)) continue;
    if (String(file.id) !== String(fileId)) continue;
    if (uploadedPublished(file) === false) {
      ctx.leftLocked.push({ ref, fileId, pages });
    }
  }
}

/**
 * What a run would say of the lock of each file, for a dry run and for `status`.
 *
 * The plan is carried out by the functions that carry it out in a run, on a copy
 * of the sync state and on a stand-in for Canvas that keeps the writes to itself
 * (`rehearsedCanvas`), as far as it is about files: the uploads of the pages, the
 * file items, and what puts one on a file or takes one off. The end of the run
 * then judges what is left (`unlockEmbeddedFiles`). So a rule about a lock is
 * written once, and a preview has it from the day the run does.
 *
 * It asks Canvas what the run asks before its writes, and nothing else. What only
 * the answer to a write says is not known here: a lock that Canvas refuses, an
 * upload that finds a file nobody asked about. The download that compares a
 * locked file with the one here is left to the run (`hasBytes`): the plan is
 * played through for both answers then, on the same reads.
 *
 * @param {object} plan
 * @param {object[]} plan.actions - Under `status` what it withheld.
 * @param {object} options - As for `applyPlan`, with `binaryHashes` from
 *   `gatherLocal`.
 * @returns {Promise<{unlocked: Array<{ref: string}>, leftLocked: object[],
 *   leftOpen: object[], besideRenamed: object[], madePlace: object[],
 *   wentOver: object[], leftRenamed: object[], oldFiles: object[],
 *   opened: object[], hadLocked: Map<string, string[]>, marked: object[],
 *   idle: object[], refused: Array<{action: object, error: string}>}>} In the
 *   shapes
 *   `applyPlan` returns, but for `unlocked`, with the id a file has on Canvas
 *   now, and null for one that is still to be made. One said for one of the two
 *   answers alone has `maybe`, `'same'` or `'others'`.
 *   Under `marked` the publish states that no plan holds and the run writes here:
 *   those of the file items whose file it leaves locked (`settleFoundLocks`).
 *   And under `idle` the actions that turn out to have nothing to do: a late lock
 *   for a file that is locked by now, or whose upload never arrived, and a
 *   publish of a file item that goes to a file somebody locked. Under `refused`
 *   the actions that the run would fail, each with the run's reason: a page with
 *   a file outside `course/`, a file item whose binary cannot be read.
 */
async function foreseeLocks(plan, options) {
  const reads = rememberedReads(CANVAS);
  const hashFile = rememberedHashes(options.binaryHashes);
  const shared = { reads, hashFile };
  const ahead = await playedThrough(plan, options, {
    ...shared,
    sameBytes: false,
  });
  if (!ahead.compares) return ahead;
  const same = await playedThrough(
    plan,
    { ...options, log: undefined },
    { ...shared, sameBytes: true },
  );
  return inEitherCase(ahead, same);
}

/**
 * What is said with the contents of each locked file as they are here and with
 * others, and what is said in one of the two alone, which is marked `maybe`.
 */
function inEitherCase(others, same) {
  const nameOf = (found) =>
    JSON.stringify({
      ...found,
      wentOver: undefined,
      was: undefined,
      fileId: undefined,
    });
  const both = {};
  for (const list of [
    'unlocked',
    'leftLocked',
    'leftOpen',
    'besideRenamed',
    'wentOver',
    'madePlace',
    'namedBack',
    'keptBeside',
    'writtenOver',
    'otherFolder',
    'opened',
  ]) {
    const inSame = new Map(same[list].map((each) => [nameOf(each), each]));
    both[list] = others[list].map((each) => {
      const twin = inSame.get(nameOf(each));
      inSame.delete(nameOf(each));
      if (!twin) return { ...each, maybe: 'others' };
      return each.wentOver && !twin.wentOver
        ? { ...each, wentOver: 'maybe' }
        : each;
    });
    for (const each of inSame.values()) {
      both[list].push({ ...each, maybe: 'same' });
    }
  }
  const hadLocked = new Map([...same.hadLocked, ...others.hadLocked]);
  // The line of the file says with which contents the other ones are.
  const marked = others.marked.filter((action) =>
    same.marked.some(({ itemPath }) => itemPath === action.itemPath),
  );
  return { ...others, ...both, hadLocked, marked };
}

/** One of the two: the plan carried out on a copy, and what a run then says. */
async function playedThrough(plan, options, { reads, hashFile, sameBytes }) {
  const { log } = options;
  const ctx = createContext(plan, {
    ...options,
    state: structuredClone(options.state),
    // The handlers write the new name of a file into it (`recordFileFacts`).
    canvasContent: new Map(
      [...(options.canvasContent ?? [])].map(([id, cached]) => [
        id,
        { ...cached },
      ]),
    ),
    // A pull writes nothing there, and its run says so of a file it leaves
    // locked (`unlockEmbeddedFiles`).
    writesCanvas: options.writesCanvas ?? true,
    save: () => {},
    log: undefined,
  });
  ctx.hashFile = hashFile;
  ctx.rehearses = {
    sameBytes,
    compares: false,
    // The text of the files that the run would write here, by their path.
    written: new Map(),
    couldNotAsk(itemPath, err) {
      const ref = binaryRefOf(ctx, itemPath);
      log?.warn(
        `  [${ctx.tag}] Whether ${ref ? visible(ref) : `a file of ${visible(itemPath)}`} ` +
          `is locked on Canvas could not be asked (${err.message}).`,
      );
    },
  };
  ctx.canvas = rehearsedCanvas(
    ctx.canvasContent,
    reads,
    (localPath) =>
      fileIdsOf(ctx, toPosixPath(path.relative(ctx.courseDir, localPath))),
    (folderId, name) => recordedIn(ctx.state, folderId, name),
    (folderPath) => folderByRows(ctx, folderPath),
  );
  const idle = [];
  const refused = [];
  for (const action of plan.actions) {
    try {
      if ((await rehearse(ctx, action)) !== false) ctx.applied.push(action);
      else if (MAY_BE_IDLE.has(action.type)) idle.push(action);
    } catch (err) {
      const fromCanvas = [err, err.cause].find(
        (each) => each instanceof CanvasApiError,
      );
      // Any other failure is of a file here, or a refusal of this engine, and
      // the run meets it at the same place: it fails the action and goes on.
      if (fromCanvas) ctx.rehearses.couldNotAsk(action.itemPath, fromCanvas);
      else refused.push({ action, error: shortReason(err) });
      await settleHalfway(ctx);
    }
  }
  await unlockEmbeddedFiles(ctx);
  // A publish can turn out to be made after all (`settleFoundLocks`).
  const done = new Set(ctx.applied);
  const asItIs = (found) => ({
    ...found,
    fileId: ctx.canvas.idNow(found.fileId),
  });
  return {
    compares: ctx.rehearses.compares,
    unlocked: ctx.unlocked.map((ref) => ({ ref })),
    leftLocked: ctx.leftLocked.map(asItIs),
    leftOpen: ctx.leftOpen.map(asItIs),
    besideRenamed: ctx.besideRenamed.map(asItIs),
    wentOver: ctx.wentOver.map(asItIs),
    leftRenamed: ctx.leftRenamed,
    oldFiles: ctx.oldFiles,
    madePlace: stillThere(ctx, ctx.madePlace).map((each) =>
      namedAsKnown(ctx, each),
    ),
    namedBack: ctx.namedBack,
    aside: stillAside(ctx),
    keptBeside: ctx.keptBeside,
    writtenOver: ctx.writtenOver,
    otherFolder: foreseeOtherFolders(ctx).map(asItIs),
    opened: openedFiles(ctx).map(asItIs),
    linkedLate: ctx.writesCanvas ? foreseeLinkedLate(ctx) : [],
    hadLocked: ctx.hadLocked,
    marked: ctx.applied.filter(
      (action) =>
        action.type === 'publish-local-item' && !plan.actions.includes(action),
    ),
    idle: idle.filter((action) => !done.has(action)),
    refused,
  };
}

/**
 * A file that a preview moves, with the name it gets by all that the preview has
 * read: a list that came after the move can hold a file that had the name.
 * `isUnseen` where nothing said what is in the folder it goes to.
 */
function namedAsKnown(ctx, { name: _name, ...moved }) {
  const now = ctx.canvas.nameNow(moved.fileId);
  const name = now?.name ?? _name;
  return {
    ...moved,
    ...(name !== undefined &&
      name !== path.posix.basename(moved.ref) && { name }),
    ...(now && !now.isSeen && { isUnseen: true }),
  };
}

/**
 * What `nameOtherFolders` says at the end of a run, without the request that it
 * makes for each file. Canvas gives the folder of a file as an id. Its path is
 * known where the run asked for that folder by its path, and otherwise the
 * course can have another file in it, which says where it is as well (`beside`).
 * Where neither is so, the line hangs on where the file is.
 */
function foreseeOtherFolders(ctx) {
  const plain = (folder) => folder.replace(/^\//, '').normalize();
  return ctx.otherFolder.flatMap(({ ref, itemPath, file }) => {
    const id = ctx.filePlaces.get(String(file?.id)) ?? file?.folder_id;
    if (id == null) return [];
    const isIt = (other) => other != null && String(other) === String(id);
    const own = plain(canvasFolderFor(ref));
    const entry = { ref, fileId: file.id, itemPath, own };
    const [asked] = [...ctx.canvasFolders].find(([, each]) => isIt(each)) ?? [];
    if (asked !== undefined) {
      return plain(asked) === own ? [] : [{ ...entry, folder: plain(asked) }];
    }
    const beside = filesInFolder(ctx, isIt).filter((each) => each !== ref);
    if (beside.some((each) => plain(canvasFolderFor(each)) === own)) return [];
    return [{ ...entry, ...(beside.length > 0 && { beside: beside[0] }) }];
  });
}

/**
 * The binaries of the course whose file is in a Canvas folder, by the rows of the
 * pages and by what the gather read of the file items in their own module.
 */
function filesInFolder(ctx, isIt) {
  const ofPages = Object.entries(ctx.state.files ?? {})
    .filter(([, row]) => isIt(row?.canvas_folder_id))
    .map(([ref]) => ref);
  const ofItems = fileItemRows(ctx.state).flatMap(([itemPath, row]) => {
    const cached = ctx.canvasContent.get(String(row.module_item_id));
    const ref = binaryRefOf(ctx, itemPath);
    const isOwn = ref?.split('/')[0] === itemPath.split('/')[0];
    return isOwn && isIt(cached?.content?.folder_id) ? [ref] : [];
  });
  return [...new Set([...ofPages, ...ofItems])];
}

/**
 * The Canvas folder that every file the state has from one folder here is in, by
 * the rows of the pages and by what the gather read of the file items in their
 * own module, or null where there is none or they are in more than one.
 */
function folderByRows(ctx, folderPath) {
  const isFrom = (ref) => ref != null && canvasFolderFor(ref) === folderPath;
  const ofPages = Object.entries(ctx.state.files ?? {})
    .filter(([ref]) => isFrom(ref))
    .map(([, row]) => row?.canvas_folder_id);
  const ofItems = fileItemRows(ctx.state)
    .filter(([itemPath]) => {
      const ref = binaryRefOf(ctx, itemPath);
      return isFrom(ref) && ref.split('/')[0] === itemPath.split('/')[0];
    })
    .map(
      ([, row]) =>
        ctx.canvasContent.get(String(row.module_item_id))?.content?.folder_id,
    );
  const ids = [...ofPages, ...ofItems].filter((id) => id != null);
  return new Set(ids.map(String)).size === 1 ? ids[0] : null;
}

/** The actions a preview leaves out where the run has nothing to do for them. */
const MAY_BE_IDLE = new Set(['lock-canvas-file', 'publish-canvas-item']);

/** The ids of the files on Canvas that the state has for a binary. */
function fileIdsOf(ctx, ref) {
  return [
    ctx.state.files?.[ref]?.canvas_file_id,
    ...fileItemRows(ctx.state)
      .filter(([itemPath]) => binaryRefOf(ctx, itemPath) === ref)
      .map(([, { canvas_id: id }]) => id),
  ].filter((id) => id != null);
}

/** The ids of the files of pages that the state has in a folder by this name. */
function recordedIn(state, folderId, name) {
  return Object.entries(state.files ?? {})
    .filter(
      ([ref, row]) =>
        row?.canvas_file_id != null &&
        String(row.canvas_folder_id) === String(folderId) &&
        (row.canvas_name ?? path.posix.basename(ref)) === name,
    )
    .map(([, row]) => row.canvas_file_id);
}

/** The actions on a file item that a preview carries out as the run does. */
const ON_FILE_ITEMS = new Set([
  'create-canvas-item',
  'update-canvas-item',
  'publish-canvas-item',
  'delete-canvas-item',
  'unlink-canvas-item',
]);

/** And those that change the state alone, or only what a module item is. */
const REHEARSED = new Set([
  'rekey-base',
  'link-base-module',
  'drop-base-row',
  'drop-base-module',
  'record-publish-state',
  'lock-canvas-file',
  'unlock-canvas-file',
  'remove-canvas-item',
  'move-canvas-item',
]);

/**
 * One action of a plan that is only looked ahead at: what it does to a file, to
 * the items on it and to their rows. False when it does nothing of that, or when
 * the run would refuse it.
 */
async function rehearse(ctx, action) {
  const { type, folder, itemPath, canvasType } = action;
  if (type === 'create-canvas-module') {
    ensureModule(ctx.state, folder, { canvas_module_id: `made ${folder}` });
    return;
  }
  if (type === 'delete-canvas-module') {
    noteItemsGoneWithModule(ctx, folder, moduleIdFor(ctx, action));
    deleteModuleFromState(ctx.state, folder);
    return;
  }
  if (type === 'create-local-item' && canvasType === 'file') {
    rehearseFromCanvas(ctx, action);
    return;
  }
  if (type === 'update-local-item' && canvasType === 'file') {
    rehearseOverwrite(ctx, action);
    return;
  }
  // What a local prune takes the row of is gone on Canvas already.
  if (type === 'delete-local-module') {
    HANDLERS['drop-base-module'](ctx, action);
    return;
  }
  if (type === 'delete-local-item' || action.replacesRow) {
    dropBaseRow(ctx, action);
    return;
  }
  if (type === 'publish-local-item' && canvasType === 'file') {
    return takePublishState(ctx, action);
  }
  if (
    REHEARSED.has(type) ||
    (canvasType === 'file' && ON_FILE_ITEMS.has(type))
  ) {
    return HANDLERS[type](ctx, action);
  }
  if (
    CONTENT_TYPES.has(canvasType) &&
    (type === 'create-canvas-item' || type === 'update-canvas-item')
  ) {
    await uploadEmbeddedFiles(ctx, itemPath, readItemText(ctx, itemPath) ?? '');
  }
}

/**
 * A file item that is new from Canvas, as the run would write it here: the file
 * goes beside one that is here for another file on Canvas, under a name of its
 * own (`placeCanvasFile`), and the uploads after it find it in their way there.
 * What the run compares first is played through both ways, as for a locked file.
 */
function rehearseFromCanvas(ctx, action) {
  const { itemPath, folder } = action;
  const { content } = ctx.canvasContent.get(String(action.moduleItemId)) ?? {};
  const absolute = absolutePath(ctx, itemPath);
  // An item that is here keeps the file its wrapper names.
  if (!content || isOwnBinary(action) || fs.existsSync(absolute)) return;
  const { binaryPath, binaryRelPath: wanted } = binaryDestination(
    ctx,
    action,
    content,
    absolute,
    null,
  );
  const id = String(action.canvasId);
  const owner = ctx.binaryClaims.ownerOf(wanted, { exceptItemPath: itemPath });
  let isOther = owner !== null && owner !== id;
  if (owner === null && fs.existsSync(binaryPath)) {
    ctx.rehearses.compares = true;
    isOther = !ctx.rehearses.sameBytes;
  }
  const ref = isOther ? suffixedPath(wanted, id) : wanted;
  ctx.binaryClaims.reserve(ref, id);
  noteBeside(ctx, action, { wanted, ref, content });
  ctx.rehearses.written.set(
    itemPath,
    serializeFrontmatter(
      {
        title: action.title,
        canvas_type: 'file',
        file_ref: `_files/${path.posix.basename(ref)}`,
        ...publishedOfNew(action),
      },
      '',
    ),
  );
  recordRow(ctx, folder, itemPath, {
    canvas_type: 'file',
    canvas_id: action.canvasId,
    module_item_id: action.moduleItemId ?? undefined,
    title: action.title,
    published: action.published ?? undefined,
  });
}

/**
 * A file item that is here and that the run would bring in line with Canvas:
 * whether the file here would be written over with the one there. Canvas gives
 * no hash of a file, so two of one size are the same only when neither changed
 * since the last sync. Otherwise the line hangs on what the run compares.
 */
function rehearseOverwrite(ctx, action) {
  const { itemPath, folder } = action;
  const { content } = ctx.canvasContent.get(String(action.moduleItemId)) ?? {};
  if (!content) return;
  const { honoured, binaryRelPath } = binaryDestination(
    ctx,
    action,
    content,
    absolutePath(ctx, itemPath),
    { data: isOwnBinary(action) ? {} : frontmatterOf(ctx, itemPath) },
  );
  // Without a `file_ref` that a pull follows, the file gets a place of its own.
  if (!honoured && !isOwnBinary(action)) return;
  const ref = isOwnBinary(action) ? itemPath : binaryRelPath;
  const binary = absolutePath(ctx, ref);
  const here = fs.statSync(binary, { throwIfNoEntry: false });
  if (!here?.isFile() || isLink(binary)) return;
  if (wouldDestroyUnsavedWork(ctx.gitDirty, ref, binary)) return;
  const id = String(action.canvasId);
  if (ctx.writtenOver.some((each) => each.ref === ref)) return;
  const row = ctx.state.modules?.[folder]?.items?.[itemPath];
  // The run keeps the file of another item or page, and puts this one beside it.
  // It asks Canvas whether the one replaced the other. Here it did when it is
  // the file this item was on, and that one is on no item any more.
  const before = row?.canvas_id;
  const replaced = [before, ...earlierIdsOf(ctx.state, before)].map(String);
  const isOthers = [
    ...ctx.binaryClaims.ownersOf(ref, { exceptItemPath: itemPath }),
  ].some(
    (owner) =>
      owner !== id && (!replaced.includes(owner) || isStillThere(ctx, owner)),
  );
  if (isOthers) return;
  const isUnchanged =
    row !== undefined &&
    row.local_hash === action.readHash &&
    String(row.canvas_id) === id &&
    row.canvas_updated_at === canvasTimestamp(content, 'file');
  if (isUnchanged) return;
  if (Number(content.size) === here.size) {
    ctx.rehearses.compares = true;
    if (ctx.rehearses.sameBytes) return;
  }
  noteWrittenOver(ctx, action, ref, content);
}

/** Whether a file is the one of an item on Canvas, as the gather read it. */
function isStillThere(ctx, fileId) {
  return [...ctx.canvasContent.values()].some(
    ({ content }) => String(content?.id) === String(fileId),
  );
}

/** Note a file here that has other contents now, those of a file on Canvas. */
function noteWrittenOver(ctx, action, ref, content) {
  const { itemPath, targetPath, canvasId } = action;
  ctx.writtenOver.push({
    ref,
    itemPath: ctx.rehearses ? (targetPath ?? itemPath) : itemPath,
    fileId: canvasId,
    name: content?.display_name ?? path.posix.basename(ref),
  });
}

/**
 * Note a file from Canvas that got another name here, because a file of its name
 * is here that is not the same one. Both stay, and the report says which is
 * which.
 */
function noteBeside(ctx, action, { wanted, ref, content }) {
  const { itemPath, targetPath, canvasId } = action;
  if (ref === wanted || !fs.existsSync(absolutePath(ctx, wanted))) return;
  ctx.keptBeside.push({
    ref,
    beside: wanted,
    // Where the plan is to have it in the end.
    itemPath: ctx.rehearses ? (targetPath ?? itemPath) : itemPath,
    fileId: canvasId,
    name: content?.display_name ?? path.posix.basename(wanted),
  });
}

/**
 * Settle the file items that were open and came to a file somebody had locked
 * (`closedByMove`), once every other write is done: another file item that the
 * author published on that file in this run has opened it, and then there is
 * nothing to say, and the state that was to be taken from Canvas (`taken`) holds.
 *
 * On Canvas the item is unpublished with its file. A `sync` leaves the two sides
 * alike, so it writes `published: false` here (`marked`), as the next one would,
 * unless the item said so all along. A `push` writes no file: the row keeps the
 * state it had, so that the next run reads the lock as set in Canvas and never
 * as the author publishing the item.
 */
async function settleFoundLocks(ctx) {
  const found = [];
  // What closes a file beside the items that came to it as it was. Not an item
  // that is gone on Canvas: no run names a pair for that.
  const aside = new Set([
    ...ctx.missingItems,
    ...ctx.closedByMove
      .filter(({ movedLock }) => !movedLock)
      .map(({ moduleItemId }) => String(moduleItemId)),
  ]);
  for (const entry of ctx.closedByMove) {
    // By its module item: a renumber later in the run gave it another path.
    const [itemPath, row] =
      fileItemRows(ctx.state).find(
        ([, { module_item_id: id }]) =>
          String(id) === String(entry.moduleItemId),
      ) ?? [];
    if (itemPath === undefined) continue;
    if (!entry.movedLock && ctx.published.has(String(row.canvas_id))) {
      const taken = entry.taken && { ...entry.taken, itemPath };
      if (taken && publishLocalItem(ctx, taken) !== false) {
        ctx.applied.push(entry.taken);
      }
      if (entry.publish) ctx.applied.push(entry.publish);
      continue;
    }
    // An item on a file of its own, renamed in Canvas, closes that one.
    const elsewhere = fileItemRows(ctx.state)
      .filter(([, each]) =>
        staysOnRenamed(ctx, entry.ref, each, { id: row.canvas_id }),
      )
      .map(([, { module_item_id: id }]) => String(id));
    const paired =
      !entry.movedLock &&
      closedHere(ctx, entry.ref, new Set([...aside, ...elsewhere]));
    if (
      !entry.movedLock &&
      !entry.stayed &&
      !paired &&
      saysHere(ctx, itemPath) === true &&
      closersGone(ctx, row.canvas_id) &&
      (await openAfterClosers(ctx, itemPath, row))
    ) {
      if (entry.publish) ctx.applied.push(entry.publish);
      continue;
    }
    const closers = closersOnFile(ctx, row.canvas_id, itemPath);
    found.push({ ...entry, itemPath, row, paired, closers });
  }
  for (const entry of found) {
    const { itemPath, row, movedLock } = entry;
    if (movedLock || !ctx.writesLocal) continue;
    if (row.published === false && saysHere(ctx, itemPath) !== true) {
      entry.marked = true;
      continue;
    }
    const action = {
      type: 'publish-local-item',
      folder: itemPath.split('/')[0],
      itemPath,
      canvasType: 'file',
      published: false,
    };
    if (publishLocalItem(ctx, action) === false) continue;
    entry.marked = true;
    ctx.applied.push(action);
  }
  // The report names the pair when another file item closes the file.
  ctx.closedByMove = found.filter(({ paired }) => !paired);
}

/**
 * The unpublished file items of the course that are on a file in Canvas still,
 * by the path their row has: gone here and not pruned, or outside the modules of
 * this run. One of them closed the file, so nobody need have locked it there.
 */
function closersOnFile(ctx, fileId, except) {
  return fileItemRows(ctx.state)
    .filter(
      ([itemPath, row]) =>
        itemPath !== except &&
        row.published === false &&
        String(row.canvas_id) === String(fileId) &&
        lockWasOf(ctx, row.module_item_id) &&
        !ctx.goneItems.has(String(row.module_item_id)) &&
        !ctx.missingItems.has(String(row.module_item_id)),
    )
    .map(([itemPath]) => itemPath);
}

/**
 * The files whose closing item is off them, each with the file item that is on
 * it and says `published: true`. Such a file stays closed: the run that brought
 * the item to it could have opened it (`openAfterClosers`), and no later one
 * knows whose lock it is. The run that takes the closer off is the last that can
 * say so.
 *
 * It costs no request, because the gather read every file a file item is on.
 *
 * @param {object} ctx
 * @param {Iterable<any>} left - The ids of the files a closer is off.
 * @param {Set<string>} [marked] - The items that this run marked unpublished
 *   here because their file is closed.
 */
function stillClosed(ctx, left, marked = new Set()) {
  const off = new Set([...left].filter((id) => id != null).map(String));
  const rowOf = (itemPath) => getItem(ctx.state, itemPath)?.entry;
  const aside = new Set(
    [...marked].map((itemPath) => String(rowOf(itemPath)?.module_item_id)),
  );
  const found = [];
  for (const [itemPath, row] of fileItemRows(ctx.state)) {
    const id = String(row.canvas_id);
    const wasClosed = [id, ...earlierIdsOf(ctx.state, id)].some((each) =>
      off.has(String(each)),
    );
    if (!wasClosed || ctx.published.has(id)) continue;
    if (ctx.goneItems.has(String(row.module_item_id))) continue;
    if (!marked.has(itemPath) && saysHere(ctx, itemPath) !== true) continue;
    const ref = binaryRefOf(ctx, itemPath);
    // Closed for another item then, which the report names with it.
    if (ref === null || closedHere(ctx, ref, aside)) continue;
    if (closersOnFile(ctx, id, itemPath).length > 0) continue;
    const file = [
      ctx.uploads.get(ref)?.file,
      ctx.canvasContent.get(String(row.module_item_id))?.content,
    ].find((each) => String(each?.id) === id);
    if (uploadedPublished(file) !== false) continue;
    nameClosers(ctx, ref, [id]);
    found.push({
      ref,
      fileId: row.canvas_id,
      pages: ctx.shownBy.get(ref) ?? [],
      closes: itemPath,
      closerOff: true,
      ...(marked.has(itemPath) && { marked: true }),
    });
  }
  return found;
}

/**
 * Publish a file item that says `published: true` and came to a file before the
 * unpublished one that had closed it was off it. False when Canvas refused.
 */
async function openAfterClosers(ctx, itemPath, row) {
  const folder = itemPath.split('/')[0];
  const action = {
    type: 'publish-canvas-item',
    folder,
    canvasModuleId: getModule(ctx.state, folder)?.canvas_module_id,
    itemPath,
    canvasType: 'file',
    moduleItemId: row.module_item_id,
    published: true,
    afterClosers: true,
  };
  try {
    return (await publishCanvasItem(ctx, action)) !== false;
  } catch (err) {
    const next = canvasProblem(err)?.next;
    const { reverse } = buildRenameMap(ctx.renames);
    ctx.errors.push({
      action: { ...action, itemPath: reverse(itemPath) },
      error: shortReason(err),
      next,
    });
    return false;
  }
}

/**
 * Name the files this run gave a page that an unpublished file item here closes,
 * for a page students can see. The author said both, maybe at different times,
 * and an upload that worked reads as contents students have.
 *
 * For a page that no student sees only where that item is gone on Canvas
 * (`hidden`): nothing there shows who closed the file, and no run names it once
 * the page is published, nor opens it when the item is published here.
 *
 * One that is open all the same goes into `leftOpen`, with a page or without:
 * somebody opened it in Canvas, which no upload undoes. A `push` cannot take
 * that state here, and a run that makes the module item leaves it for the next.
 * Not one that this run published another file item on.
 *
 * And those a file item came to that says `published: true` here, whether a page
 * shows them or not: the file is closed against the word of the author.
 */
function nameClosedUploads(ctx) {
  const named = new Set();
  for (const found of ctx.closedByMove) {
    const { ref, itemPath, row, movedLock, marked, kept, closers } = found;
    const { wentOver, was } = found;
    if (named.has(ref)) continue;
    named.add(ref);
    // An item of the course had closed the file, and the run took that item
    // off: where the file stays closed all the same, nobody need have locked it
    // in Canvas. Also where new contents went over it.
    const closerOff =
      !movedLock && closers.length === 0 && closersGone(ctx, row.canvas_id);
    if (closerOff) nameClosers(ctx, ref, [row.canvas_id]);
    ctx.leftLocked.push({
      ref,
      fileId: row.canvas_id,
      pages: ctx.shownBy.get(ref) ?? [],
      ...(movedLock
        ? { closedBy: [itemPath], movedLock, ...(kept && { kept }) }
        : {
            closes: itemPath,
            ...(marked && { marked }),
            ...(wentOver && { wentOver, was }),
            ...(closers.length > 0 && { closers }),
            ...(closerOff && { closerOff: 'came' }),
            ...(ctx.lockedForPlace.has(String(row.canvas_id)) && {
              forContents: true,
            }),
          }),
    });
  }
  for (const [ref, { file }] of ctx.uploads) {
    if (uploadedPublished(file) === true) {
      const itemPath = unpublishedHere(ctx, ref, file);
      const id = String(file.id);
      // One the run could not lock is among the errors.
      const failed = ctx.state.pending_locks?.[id] !== undefined;
      if (itemPath && !failed && !ctx.published.has(id)) {
        ctx.leftOpen.push({ ref, fileId: file.id, itemPath });
      }
      continue;
    }
    if (named.has(ref)) continue;
    const { row, ...closing } = closersNamed(ctx, ref) ?? {};
    if (!row) continue;
    // To delete that item here opens the file its row names, and no other.
    if (closing.closerGone && String(row.canvas_id) !== String(file.id)) {
      closing.closerCame = true;
    }
    const pages = ctx.shownBy.get(ref);
    const hidden = closing.closerGone ? ctx.hiddenBy.get(ref) : undefined;
    if (pages) {
      ctx.leftLocked.push({ ref, fileId: file.id, pages, ...closing });
    } else if (hidden) {
      const entry = { ref, fileId: file.id, pages: hidden, hidden: true };
      ctx.leftLocked.push({ ...entry, ...closing });
    }
  }
}

/** Name what `stillClosed` finds after a run, unless it was named already. */
function nameStillClosed(ctx) {
  const told = new Set(ctx.leftLocked.map(({ ref }) => ref));
  const marked = new Set(
    ctx.applied
      .filter(
        ({ type, published }) =>
          type === 'publish-local-item' && published === false,
      )
      .map(({ itemPath }) => ctx.renamed(itemPath)),
  );
  const left = ctx.perhapsLocked
    .filter(({ own }) => own)
    .flatMap(({ ids, file }) => [...ids, file?.id]);
  ctx.leftLocked.push(
    ...stillClosed(ctx, left, marked).filter(({ ref }) => !told.has(ref)),
  );
}

/**
 * A file item for a binary that says `published: false` here, or undefined. Not
 * one whose module item is gone on Canvas: no sync writes a state into that.
 */
function unpublishedHere(ctx, ref, file) {
  return fileItemRows(ctx.state).find(
    (entry) =>
      binaryRefOf(ctx, entry[0]) === ref &&
      saysHere(ctx, entry[0]) === false &&
      !ctx.missingItems.has(String(entry[1].module_item_id)) &&
      !staysOnRenamed(ctx, ref, entry[1], file),
  )?.[0];
}

/**
 * Whether a file item is on a file of its own that somebody renamed in Canvas
 * since it went up: the binary then goes up beside that file, as `file`, for
 * whichever item sends it (`isOnRenamed` in `closedByAnItem`), and what is open
 * or closed there is not this item's.
 */
function staysOnRenamed(ctx, ref, row, file) {
  const held = ctx.canvasContent.get(String(row.module_item_id))?.content;
  return (
    held?.id != null &&
    String(held.id) !== String(file.id) &&
    !isCalled(ctx, ref, held)
  );
}

/**
 * Remove the module item that an earlier run replaced and did not get to
 * delete (`left_item` on a row). A file item that goes to another file gets a
 * new module item, the row names that one, and the old one goes last: a run
 * that ended in between, or whose delete Canvas refused, left it on Canvas
 * with nothing here that knew it. The plan keeps it from reading as an item
 * somebody added and has it removed (`planLeftItems` in `lib/sync/plan.js`),
 * which finishes what that run said it did.
 *
 * One that is gone by now needs no more than the mark taken away. A delete
 * that Canvas refuses fails the action and leaves the mark for the next run.
 */
async function removeLeftItem(ctx, action) {
  const row = getItem(ctx.state, action.itemPath)?.entry;
  if (!row || row.left_item == null) return;
  const left = ctx.canvasContent.get(String(row.left_item))?.item;
  const moduleId = left?.module_id ?? action.canvasModuleId;
  if (moduleId != null) {
    try {
      await ctx.canvas.deleteModuleItem(ctx.courseId, moduleId, row.left_item);
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
    forgetModulePositions(ctx, moduleId);
    ctx.goneItems.add(String(row.left_item));
  }
  delete row.left_item;
}

/**
 * Whether an action locked a file for an earlier run and this run took the lock
 * off again, for a file item the author published or for a page. The report
 * would call the file locked. New bytes that went up over it since have another
 * id, in the same place.
 */
function takenOffAgain(ctx, { type, canvasFileId }) {
  if (type !== 'lock-canvas-file') return false;
  const locked = ctx.lockedAgain.get(String(canvasFileId));
  if (!locked) return false;
  const over = [...ctx.uploads.values()].filter(
    ({ file }) =>
      file.display_name === locked.display_name &&
      String(file.folder_id) === String(locked.folder_id),
  );
  return [locked, ...over.map(({ file }) => file)].some(
    ({ id }) =>
      ctx.published.has(String(id)) || ctx.unlockedFiles.has(String(id)),
  );
}

/**
 * The files of a list that the run did not delete after it noted them. A file
 * that made place for one of its name may be one that nothing uses once the
 * rest of the run is through, as where two file items swap their binaries: the
 * run deletes it then, and a line that says where it went names a file that is
 * not there.
 */
function stillThere(ctx, files) {
  return files.filter(({ fileId }) => !ctx.deletedFiles.has(String(fileId)));
}

/** The files that a preview would leave under a number (`filesAside`). */
function stillAside(ctx) {
  return filesAside(ctx.state, (id) => ctx.canvas.nameNow(id)?.name);
}

/** What a run hands back; `applyPlan` says what each list holds. */
function outcomeOf(ctx) {
  const { errors, kept, renames, unlocked, leftLocked, leftOpen, leftRenamed } =
    ctx;
  const { otherFolder, besideRenamed, madePlace, hadLocked, wentOver } = ctx;
  // By the path the plan has for it, as every other list: `renames` leads from
  // there to where the run left it.
  const { reverse } = buildRenameMap(renames);
  const skipped = ctx.skipped.map((entry) =>
    entry.itemPath == null
      ? entry
      : { ...entry, itemPath: reverse(entry.itemPath) },
  );
  const oldFiles = ctx.oldFiles.map((entry) => ({
    ...entry,
    itemPath: reverse(entry.itemPath),
  }));
  const [keptBeside, writtenOver] = [ctx.keptBeside, ctx.writtenOver].map(
    (files) =>
      files.map((entry) => ({ ...entry, itemPath: reverse(entry.itemPath) })),
  );
  const closedAnother = [...ctx.closedAnother];
  return {
    applied: ctx.applied.filter((action) => !takenOffAgain(ctx, action)),
    errors,
    skipped,
    kept,
    renames,
    unlocked,
    leftLocked,
    leftOpen,
    leftRenamed,
    oldFiles,
    otherFolder,
    besideRenamed,
    wentOver,
    madePlace: stillThere(ctx, madePlace),
    namedBack: ctx.namedBack,
    keptBeside,
    writtenOver,
    opened: openedFiles(ctx),
    hadLocked,
    closedAnother,
  };
}

/**
 * An action of the plan, spelt for the course as the run has left it so far.
 *
 * A `reorder-local-module` renames files, and a subfolder it renames takes
 * everything in it along, rows included. What runs after it, a prune above all,
 * still names a file as the plan saw it: it then deleted nothing, which a forced
 * removal does not mind, and reported the file as pruned. The deletes stay last
 * all the same: one that fails must cost nothing that was to come after it.
 *
 * A copy, because the report finds an action by the path the plan gave it.
 */
function whereItIsNow(ctx, action) {
  if (action.itemPath == null) return action;
  const itemPath = ctx.renamed(action.itemPath);
  const alsoPaths = action.alsoPaths?.map(ctx.renamed);
  const moved =
    itemPath !== action.itemPath ||
    alsoPaths?.some((ref, index) => ref !== action.alsoPaths[index]);
  if (!moved) return action;
  return { ...action, itemPath, ...(alsoPaths ? { alsoPaths } : {}) };
}

/**
 * Execute a plan.
 *
 * @param {object} plan - What `plan()` returned; only `actions` is read.
 * @param {object} options
 * @param {string|number} options.courseId
 * @param {string} options.courseDir      - Absolute path of `course/`.
 * @param {string} [options.repoDir]      - Where `exports/` and `sources/`
 *   live, for the TOC files a local renumber relinks. Defaults to the parent of
 *   `courseDir`.
 * @param {object} options.state          - Loaded sync state, written in place.
 * @param {Map} [options.canvasContent]   - What `gatherCanvas` returned as
 *   `content`: the raw module item and the object behind it, keyed by module
 *   item id. Lets a local write happen without fetching anything twice.
 * @param {Set<string>} [options.namedFiles] - The ids of the Canvas files a page
 *   names by their address, `embedded.canvasFiles` of what `gatherLocal`
 *   returned. No delete takes one of them.
 * @param {Map<string, string[]>} [options.shownBy] - The binaries a page
 *   that students can see links to or shows, by path, each with those pages:
 *   `shownToStudents` of the same. Without it no file is unlocked and none is
 *   reported as left locked.
 * @param {Map<string, string[]>} [options.hiddenBy] - The same of the pages
 *   that students cannot see: `shownHidden`. Without it none is named.
 * @param {Map<string, string|null>} [options.linked] - The binaries any page
 *   links to or shows, `embedded.refs` of what `gatherLocal` returned. The file
 *   a file item leaves is not deleted while one of them has its place.
 * @param {boolean} [options.allPagesRead] - False when `linked` may miss one,
 *   `embedded.complete` of the same.
 * @param {boolean} [options.allItemsListed] - False when Canvas would not list
 *   the items of some module, so that `canvasContent` is not all there is.
 * @param {boolean} [options.writesCanvas] - False for a pull. The plan holds no
 *   write to Canvas then, and this keeps the end of the run from making one.
 * @param {boolean} [options.writesLocal] - True for a run that may write files
 *   here, so that a `push` never marks a file item (`settleFoundLocks`).
 * @param {{available: boolean, paths: Set<string>}} [options.gitDirty] - What
 *   `gitDirtyPaths` returned, for the working-tree writes whose destination the
 *   planner could not know. Absent, or unavailable, protects every file already
 *   on disk.
 * @param {Function} [options.save]       - Injection point for tests.
 * @param {Function} [options.now]        - Injection point for tests.
 * @param {object} [options.log]
 * @returns {Promise<{applied: object[], errors: object[], skipped: object[],
 *   kept: Array<{itemPath: string, why: string, gone?: boolean}>,
 *   renames: Array<Array<{from: string, to: string}>>,
 *   unlocked: string[],
 *   leftLocked: Array<{ref: string, fileId: number, pages: string[],
 *   itemGone?: boolean, closedBy?: string[], movedLock?: boolean,
 *   closerGone?: boolean, closerCame?: boolean, closes?: string,
 *   marked?: boolean, hidden?: boolean}>,
 *   leftOpen: Array<{ref: string, fileId: number, itemPath: string}>,
 *   leftRenamed: Array<{itemPath: string, fileId: number, name: string,
 *   nameBefore: string}>,
 *   oldFiles: Array<{itemPath: string, fileId: number, name: string,
 *   deleted?: boolean}>,
 *   besideRenamed: Array<{ref: string, fileId: number, itemPath: string,
 *     renamedId: number, renamedName: string}>,
 *   otherFolder: Array<{ref: string, fileId: number, itemPath: string,
 *   folder: string}>,
 *   madePlace: Array<{ref: string, fileId: number, forRef: string,
 *   from: string, to: string, name?: string}>,
 *   namedBack: Array<{ref: string, fileId: number, from: string, to: string}>,
 *   opened: Array<{ref: string, fileId: number, itemPath: string,
 *   pages: string[]}>, hadLocked: Map<string, string[]>,
 *   closedAnother: string[]}>}
 *   `skipped` holds the refusals only the executor could make, in the shape
 *   `report.skipped` holds; the caller merges it before building the report.
 *   `kept` holds the Canvas files a planned delete left where they are, and
 *   the local ones that were `gone` before it. `applied`, `errors`, `skipped`
 *   and `kept` name a path as the plan does, and `renames` holds what the
 *   reorders of the run made of it, one batch after the other
 *   (`buildRenameMap`),
 *   `unlocked` the paths of the embedded files the run unlocked, and
 *   `leftLocked` the locked ones a page shows that were not its to unlock, that
 *   a pull may not (`itemGone`), or that it uploaded and an unpublished file
 *   item closes (`closedBy`), with `movedLock` when that item brought a lock
 *   along that somebody set in Canvas and `closerGone` when its module item is
 *   gone on Canvas, `closerCame` when that item was on another file before it
 *   went. `hidden` marks one that only pages students cannot see
 *   show, left locked where the run took its unpublished file item. `closes`
 *   names a file item that says `published: true` here and came to a file
 *   somebody had locked, and `marked` says that the run wrote
 *   `published: false` into it. `leftOpen` holds the uploaded files that are open under a
 *   file item (`itemPath`) that says `published: false`. `leftRenamed` holds
 *   the files that file items went away from and that somebody had renamed in
 *   Canvas, and `oldFiles` each file that one went away from, `deleted` or
 *   still there. `otherFolder` holds the files sent for a file item that are in
 *   another folder there than here. `besideRenamed` holds the files a page sent
 *   that are open beside the one it showed, which somebody renamed and locked
 *   in Canvas. `wentOver` holds the files that were in the place of one here and
 *   that no row named, with the id each had (`was`) and whether the contents here
 *   went over it, where no entry of `leftLocked` says so. `madePlace` holds the files the run moved to the folder on
 *   Canvas that their path here has (`from`, `to`), because the file `forRef`
 *   goes up under their name where they were, with the `name` one got when that
 *   is another. `namedBack` holds those that got their own name again after a
 *   trade that an earlier run did not finish (`from`, and `to`, which has a
 *   number where somebody has that name by now). `opened` holds the files that were locked and that the publish
 *   of a file item (`itemPath`) opened. `hadLocked` names, by the path of a
 *   file, the unpublished file items that had it locked and are off it now.
 *   `closedAnother` holds the file items that were open on Canvas against their
 *   file here, and went to another file that the run closed: nothing is left
 *   for a sync to write into them.
 */
async function applyPlan(plan, options = {}) {
  const ctx = createContext(plan, options);

  // The engine renders the HTML that names the alert icons, so the engine is
  // what makes them exist. Leaving that to each command is how `sync` shipped
  // reading `getIconUrls` with nothing ever calling `ensureIcons`: every
  // callout went to Canvas with no `<img>` at all — `markdownToHtml` simply
  // omits it when the URL is missing, so it degraded quietly — and the page was
  // then fingerprinted as synced, so no later run ever put the icon back.
  if (needsAlertIcons(plan)) {
    let failure = null;
    try {
      // A file of the course's own in the place of an icon goes out of the way
      // first, as for any upload: that of a module named `course-icons`, which
      // no module can be called any more and whose rows last until a prune.
      await ensureIcons(ctx.courseId, ctx.state, {
        beforeUpload: (folder, filename) =>
          clearPlace(ctx, path.posix.join(folder, filename)),
      });
    } catch (err) {
      failure = err;
      ctx.errors.push({
        action: { type: 'ensure-icons' },
        error:
          `the alert icons could not be uploaded (${shortReason(err)}), so nothing ` +
          'was written on either side. Every page, assignment and discussion ' +
          'this run would have pushed names those icons by URL, and Canvas is ' +
          'handed no <img> at all when the URL is missing: the callouts would ' +
          'go up unmarked, be recorded as synced, and no later run would put ' +
          'them back, because the fingerprints would match. Fix the upload and ' +
          'run again.',
        next: canvasProblem(err)?.next,
      });
    }

    // Saved either way, and this is the reason stopping is not the same as
    // losing the work: whatever uploaded before the failure is recorded, so the
    // next run resumes from there instead of putting a second copy of those
    // icons into the Canvas course. `ensureIcons` skips an icon whose stored
    // theme fingerprint still matches, and that record is the whole of its
    // idempotency.
    ctx.save(ctx.state);

    if (failure) {
      // Before any action, so nothing has been written and stopping costs
      // nothing.
      return outcomeOf(ctx);
    }

    ctx.iconUrls = getIconUrls(ctx.state);
  }

  for (const action of plan.actions || []) {
    const handler = HANDLERS[action.type];
    if (!handler) {
      ctx.errors.push({
        action,
        error: `no executor for action type "${action.type}".`,
      });
      continue;
    }
    let isDone = false;
    try {
      // A handler that refused its own write returns false, and only false —
      // every other handler returns undefined and is recorded as before. A
      // refusal must not count as an application: `applied` is what the
      // "Applied" section lists and what `conflictLanded` reads, so an action
      // left in it while `skipped` says it never happened makes the report
      // contradict itself, and in the worst case tells the author their bytes
      // are safely in git when nothing was written at all.
      const kept = ctx.kept.length;
      const outcome = await handler(ctx, whereItIsNow(ctx, action));
      isDone = true;
      for (const entry of ctx.kept.slice(kept))
        entry.itemPath = action.itemPath;
      if (outcome !== false) {
        // Whether a file here changed at all, and whether what was to be
        // deleted on Canvas was there, where the handler says so.
        const { sameHere, goneThere } = outcome ?? {};
        ctx.applied.push(
          sameHere === undefined && goneThere === undefined
            ? action
            : { ...action, sameHere, goneThere },
        );
        // Saved now, not only at the end of the run, because a run does not
        // always reach the end: a kill, a crash, a dropped connection. Every
        // handler's bookkeeping is complete by the time it returns — each
        // write path ends in its own state edit — so this snapshot holds
        // every Canvas id the run has been handed so far, and an interrupt
        // loses at most the action in flight. Saving only at the end lost
        // everything since the last save: ids of objects that now exist on
        // Canvas, which the next run could not recognise and so duplicated on
        // both sides. A refusal is not saved because it wrote nothing.
        ctx.save(ctx.state);
      }
    } catch (err) {
      // One failed action costs that action and nothing else. Stopping here
      // would leave Canvas half written with a state describing neither side.
      const error = shortReason(err);
      ctx.errors.push({
        action,
        error,
        next: canvasProblem(err)?.next,
        maybe: mayBeThere(err, {
          isMarked: Boolean(
            ctx.state.unanswered_creates?.[action.itemPath]?.type,
          ),
        }),
      });
      ctx.log.error(
        `  [${ctx.tag}] ${couldNot(action, err, { isDone })}: ${error}`,
      );
      noteUnansweredCreate(ctx, action, err);
      await settleHalfway(ctx);
      ctx.save(ctx.state);
    }
  }

  await resolvePendingLinks(ctx);
  nameLinkedLate(ctx);
  await unlockEmbeddedFiles(ctx);
  await nameOtherFolders(ctx);
  sayUnlinked(ctx);

  // The links resolved above changed rows of their own. No time is stamped:
  // a field every run rewrote put a change to commit, and a merge conflict
  // between two clones, on every sync, and nothing read it.
  ctx.save(ctx.state);
  return outcomeOf(ctx);
}

module.exports = {
  applyPlan,
  foreseeLocks,
  foreseeUnusedFiles,
  linkedLateLine,
  noteAlreadySent,
};
// Exported for testing
module.exports._inEitherCase = inEitherCase;
module.exports._actionTypes = Object.keys(HANDLERS);
module.exports._renumberPath = renumberPath;
module.exports._uploadEmbeddedFiles = uploadEmbeddedFiles;
