const fs = require('fs');
const path = require('path');

const { get } = require('../canvas/client');
const { downloadFile, filePreviewPath } = require('../canvas/files');
const { isForeignHref } = require('../convert/link-resolver');
const { parseFrontmatter } = require('../convert/frontmatter');
const { addressOf } = require('../paths/address');
const { isInside } = require('../paths/contain');
const { fileRefUnderCourse } = require('../paths/file-ref');
const { COPIED_HTML } = require('../convert/raw-html');
const { hashAssetFile } = require('../project/hash');
const {
  currentIds,
  earlierIdsOf,
  setEarlierIds,
} = require('../project/earlier-ids');
const { toFileSlug } = require('../../cli/naming');
const {
  readCategory,
  setFolderPublished,
  updateCategory,
} = require('../project/category-file');
const log = require('../../cli/logger');
const { renameWhenFree } = require('./held-rename');
const { IGNORED_WAY_OUT, reasonFor } = require('./unsaved-work');
const { visible } = require('../visible-text');

/**
 * How a Canvas object is written into the working tree.
 *
 * The counterpart of `lib/sync/canvas-write.js`, for the other direction: the
 * `_category_.json` a module folder needs before Docusaurus will label it, the
 * binaries an item's HTML references and where they land beside it, and the
 * resolver that turns a Canvas file URL back into a relative path from the file
 * being written.
 *
 * It lived in `cli/canvas/pull.js` until the engine took the writes over, and moved
 * here for the same reason `canvas-write.js` did: `lib/sync/apply.js` is what
 * calls it, and `lib/` must not reach back into a command to find it.
 */

/**
 * Write a folder's _category_.json with the Canvas-derived label and position,
 * preserving any other fields (collapsed, className, customProps, ...) the user
 * added locally.
 *
 * The Canvas module id no longer belongs here. `_category_.json` is Docusaurus's
 * file and the author's; the sync state, keyed by folder name, is the one place
 * that says which Canvas module a folder is.
 *
 * `published` goes into its `customProps` when it is given, for a folder this
 * run makes (`lib/project/category-file.js`).
 */
function writeCategoryFile(folderDir, label, position, published = null) {
  try {
    readCategory(folderDir);
  } catch (err) {
    // The Canvas name is about to be written into it, so what cannot be read
    // is written over. A symbolic link is not: `updateCategory` refuses one.
    const file = path.join(folderDir, '_category_.json');
    if (!isLink(file)) {
      log.warn(`[warn] Failed to parse _category_.json: ${err.message}`);
      fs.rmSync(file, { force: true });
    }
  }
  updateCategory(folderDir, (data) => ({ ...data, label, position }));
  if (published != null) setFolderPublished(folderDir, published);
}

/**
 * Whether writing this destination would destroy the only copy of something.
 *
 * The executor's half of `guardDirty` in `lib/sync/plan.js`, and it follows the
 * same two rules. **Existence first:** a destination that is not there holds no
 * work to lose, so creating it is never guarded — exactly as `guardDirty`
 * declines to guard an action with no local item behind it. **Then git:** a
 * path git reports as modified, untracked or ignored is one whose bytes exist
 * nowhere else, and where git cannot answer at all every file already on disk
 * reads that way, because refusing is the only safe reading of "I cannot tell".
 *
 * A tracked file with no uncommitted changes is not protected. It is one
 * `git checkout` away, which is the whole reason the rule is about git and not
 * about `_files/` being special.
 */
function wouldDestroyUnsavedWork(gitDirty, localRelPath, destPath) {
  if (!fs.existsSync(destPath)) return false;
  if (!gitDirty || gitDirty.available !== true) return true;
  return Boolean(gitDirty.paths && gitDirty.paths.has(localRelPath));
}

/**
 * Who owns each binary path under `course/` for the length of one run, by
 * Canvas file id.
 *
 * Two different Canvas files can slug to one name: `Study Guide.pdf` and
 * `study-guide.pdf` both become `_files/study-guide.pdf`. A pull that took the
 * slug as the destination wrote the second over the first, and the git guard
 * could not stop it, because its one `git status` was taken before the run and
 * the first download landed after it. So a path is claimed before anything is
 * written to it, and a path that belongs to another file id is never written:
 * the second file goes to `<stem>-<id><ext>` beside it instead.
 *
 * An owner is known from three places, asked in this order: what this run has
 * already put there (`reserve`), the `state.files` row keyed by the path, and
 * the binary a `file` item row names, either the item's own path or its
 * wrapper's `file_ref`. The same Canvas file reached both as an embed and as a
 * `file` item has one owner under both routes, so the two still share a path.
 * `exceptItemPath` leaves one item row out, for that item's own write: the file
 * a wrapper names is its own whichever id Canvas now answers with.
 *
 * What this run has put at a path is kept as well (`wrote`, `writeOf`), so two
 * items on one Canvas file bring its bytes down once, and the second of them
 * does not take the first one's write for a change of the author's
 * (`stillAsRead` in `lib/sync/apply.js`).
 *
 * `ownersOf` answers with every id those three places give, the rows of all
 * the other file items included, for the one question that needs them all:
 * whether the binary a wrapper names is recorded for another Canvas file
 * (`isAnothersBinary`).
 *
 * @param {object} state - The sync state, read live for `files`.
 * @param {string} courseDir
 */
function createBinaryClaims(state, courseDir) {
  const reserved = new Map();
  const writes = new Map();
  let itemBinaries = null;
  let everyItemBinary = null;

  const fileItemBinaries = () => {
    if (itemBinaries) return itemBinaries;
    itemBinaries = new Map();
    everyItemBinary = new Map();
    for (const module of Object.values((state && state.modules) || {})) {
      for (const [itemPath, row] of Object.entries(
        (module && module.items) || {},
      )) {
        if (!row || row.canvas_type !== 'file' || row.canvas_id == null) {
          continue;
        }
        let binary = itemPath;
        if (itemPath.endsWith('.md')) {
          let fileRef;
          try {
            const text = fs.readFileSync(
              path.join(courseDir, itemPath),
              'utf8',
            );
            fileRef = (parseFrontmatter(text).data || {}).file_ref;
          } catch {
            continue;
          }
          if (typeof fileRef !== 'string' || fileRef === '') continue;
          binary = fileRefUnderCourse(itemPath, fileRef);
        }
        if (binary.startsWith('../')) continue;
        itemBinaries.set(binary, { id: String(row.canvas_id), itemPath });
        if (!everyItemBinary.has(binary)) everyItemBinary.set(binary, []);
        everyItemBinary
          .get(binary)
          .push({ id: String(row.canvas_id), itemPath });
      }
    }
    return itemBinaries;
  };

  return {
    ownerOf(relPath, { exceptItemPath = null } = {}) {
      if (reserved.has(relPath)) return reserved.get(relPath);
      const row = state && state.files && state.files[relPath];
      if (row && row.canvas_file_id != null) return String(row.canvas_file_id);
      const item = fileItemBinaries().get(relPath);
      if (item && item.itemPath !== exceptItemPath) return item.id;
      return null;
    },
    ownersOf(relPath, { exceptItemPath = null } = {}) {
      const owners = new Set();
      if (reserved.has(relPath)) owners.add(reserved.get(relPath));
      const row = state && state.files && state.files[relPath];
      if (row && row.canvas_file_id != null) {
        owners.add(String(row.canvas_file_id));
      }
      fileItemBinaries();
      for (const item of everyItemBinary.get(relPath) || []) {
        if (item.itemPath !== exceptItemPath) owners.add(item.id);
      }
      return owners;
    },
    reserve(relPath, fileId) {
      reserved.set(relPath, String(fileId));
    },
    /**
     * Keep that this run put the bytes of a Canvas file here. `before` is the
     * hash of what it found, null for nothing, and `after` of what it left.
     */
    wrote(relPath, fileId, before, after) {
      const earlier = writes.get(relPath);
      writes.set(relPath, {
        id: String(fileId),
        before: earlier && earlier.after === before ? earlier.before : before,
        after,
      });
    },
    /** What `wrote` kept, or null: also once somebody changed the file since. */
    writeOf(relPath) {
      const write = writes.get(relPath);
      if (!write) return null;
      const live = hashOrNull(path.resolve(courseDir, relPath));
      return live !== null && live === write.after ? write : null;
    },
  };
}

/**
 * Whether a binary here is recorded for another Canvas file than the one about
 * to be written into it: by this run's writes, by the row of a page's embedded
 * file, or by the row of another file item whose wrapper names it. An id that
 * answers with this file is no other file: an upload in Canvas replaced it, and
 * the rows have not caught up. One request for each such id, and none when the
 * binary is this file's alone, which is nearly always.
 *
 * @param {object} claims - From `createBinaryClaims`.
 * @param {string} relPath - The binary, relative to `course/`.
 * @param {string|number} fileId - The Canvas file whose bytes would land there.
 * @param {string|null} exceptItemPath - The item being written.
 * @returns {Promise<string|null>} The id of the other file, or null.
 */
async function isAnothersBinary(claims, relPath, fileId, exceptItemPath) {
  const id = String(fileId);
  for (const owner of claims.ownersOf(relPath, { exceptItemPath })) {
    if (owner === id) continue;
    if (!(await isReplacedBy(owner, id))) return owner;
  }
  return null;
}

/** `_files/study-guide.pdf` for file 77 as `_files/study-guide-77.pdf`. */
function suffixedPath(relPath, fileId) {
  const ext = path.posix.extname(relPath);
  const stem = ext ? relPath.slice(0, -ext.length) : relPath;
  return `${stem}-${fileId}${ext}`;
}

/** Whether a symbolic link is at a path, one that leads nowhere included. */
function isLink(file) {
  const entry = fs.lstatSync(file, { throwIfNoEntry: false });
  return Boolean(entry && entry.isSymbolicLink());
}

/**
 * Whether one Canvas file has replaced another: an upload under a name that is
 * taken gives the file a new id, and the old id answers with it from then on.
 */
async function isReplacedBy(oldId, id) {
  try {
    return String((await get(`/api/v1/files/${oldId}`)).id) === id;
  } catch {
    // It is gone, or Canvas will not say: two files, as far as anybody knows.
    return false;
  }
}

/**
 * The path here of the file that a Canvas file has replaced, when a state from
 * before that upload still has the old id, and null when there is none. It can
 * be in the folder of another module. Only a file of the same name is asked for.
 *
 * Only for an id the state cannot place itself: a file that this course's own
 * runs replaced has its earlier ids on its row (`lib/project/earlier-ids.js`).
 * What is left is a file somebody replaced in Canvas, and a state from before
 * those ids were kept.
 */
async function pathOfReplaced(files, fileName, id) {
  for (const [ref, row] of Object.entries(files)) {
    const oldId = row?.canvas_file_id;
    if (oldId == null || String(oldId) === id) continue;
    const base = path.posix.basename(ref);
    if (toFileSlug(base, base) !== fileName) continue;
    if (await isReplacedBy(oldId, id)) return ref;
  }
  return null;
}

/** The hash of a binary, or null when there is none to read. */
function hashOrNull(file) {
  try {
    return hashAssetFile(file);
  } catch {
    return null;
  }
}

/** Whether two files on disk are one file to the sync, line endings aside. */
function sameBytes(a, b) {
  try {
    return hashAssetFile(a) === hashAssetFile(b);
  } catch {
    return false;
  }
}

/**
 * Put one Canvas file's bytes at a path no other file owns, and claim it.
 *
 * The bytes go to a hidden temporary file in the destination's own folder
 * first and are renamed into place only once they are whole, so a failed or
 * interrupted download never leaves a half-written binary where a page expects
 * one, and never replaces a good one with it. The temporary name starts with a
 * dot, which the scanner skips.
 *
 * Where they land:
 *
 * - **The wanted path, when it is this file's own** or nobody's and empty.
 * - **`<stem>-<id><ext>`, when another file id owns the wanted path**, by the
 *   claims above.
 * - **When the wanted path holds a file nobody's claims explain** (an
 *   author's own asset, or a binary a pull downloaded for a page embedded
 *   from another course, which gets no row), the bytes decide: the same bytes
 *   are the same file and the path is reused, different ones go to the
 *   suffixed path. The author's file is never overwritten for want of an
 *   owner. So it goes for the path of a file that this one has replaced on
 *   Canvas (`replaces`, from `pathOfReplaced`): that is no other file, and what
 *   is here can still have been changed since.
 *
 * `keepPath` is for a wrapper's own `file_ref`, which the author chose: it is
 * written whoever else claims it. The caller has asked `isAnothersBinary`
 * first, and passes no ref that names the binary of another Canvas file. `url` is the file's download URL when the
 * caller holds its metadata already, which spares `downloadFile` reading it
 * again. The git guard applies as everywhere else:
 * a destination holding uncommitted work is refused before anything is
 * downloaded, except an unexplained one, which is never written over.
 *
 * A symbolic link at the destination itself is neither written through nor
 * replaced: whoever made it meant it to be there. One that leads to the very
 * bytes that came down is left to stand for them.
 *
 * `settle` is asked before other bytes are written over a file that is there,
 * with the hash of what is there, that of what came down and the path: git has a
 * copy of the first, which does not say that Canvas has the newer of the two. It answers
 * `'keep'` for a file that stays as it is, which the caller's path then names
 * all the same, and `'refuse'` for one that nobody decided about.
 *
 * @returns {Promise<{relPath: string, absPath: string, refused?: string,
 *   kept?: boolean, wroteOver?: boolean}>} `wroteOver` says that other bytes
 *   were at the path and these are there now. `refused` is `'symbolic-link'`, `'outside-course'`,
 *   `'git-dirty'` or `'git-ignored'` for a destination git holds no copy of, or
 *   `'changed-on-both-sides'`, with nothing written.
 */
async function placeCanvasFile(
  claims,
  {
    courseDir,
    relPath,
    fileId,
    gitDirty = null,
    keepPath = false,
    replaces = false,
    exceptItemPath = null,
    url = null,
    settle = null,
    download = (dest) => downloadFile(fileId, dest, { url }),
  },
) {
  const id = String(fileId);
  let target = relPath;
  const owner = replaces ? null : claims.ownerOf(relPath, { exceptItemPath });
  if (!keepPath && owner != null && owner !== id) {
    target = suffixedPath(relPath, id);
  }
  let absPath = path.resolve(courseDir, target);
  /** Why nothing may land at a path that leads out of the course. */
  const outside = () => (isLink(absPath) ? 'symbolic-link' : 'outside-course');
  if (!isInside(courseDir, absPath)) {
    return { relPath: target, absPath, refused: outside() };
  }
  // These bytes are here already, for another item on the same Canvas file.
  if (claims.writeOf(target)?.id === id) return { relPath: target, absPath };
  // A file at the wanted path that no claim explains is settled by its bytes,
  // so the git guard waits for them. Everywhere else the destination is known
  // now, and a refusal costs no download.
  const unexplained = !keepPath && owner == null && fs.existsSync(absPath);
  const unsaved = (relative) =>
    reasonFor(Boolean(gitDirty?.ignored?.has(relative)));
  if (!unexplained && wouldDestroyUnsavedWork(gitDirty, target, absPath)) {
    return { relPath: target, absPath, refused: unsaved(target) };
  }

  const dir = path.dirname(absPath);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(
    dir,
    `.${path.basename(absPath)}.${process.pid}-` +
      `${Math.random().toString(36).slice(2, 10)}.download`,
  );
  try {
    await download(temp);

    if (unexplained && !sameBytes(temp, absPath)) {
      target = suffixedPath(relPath, id);
      absPath = path.resolve(courseDir, target);
      if (!isInside(courseDir, absPath)) {
        return { relPath: target, absPath, refused: outside() };
      }
      if (
        !sameBytes(temp, absPath) &&
        wouldDestroyUnsavedWork(gitDirty, target, absPath)
      ) {
        return { relPath: target, absPath, refused: unsaved(target) };
      }
    }

    const before = hashOrNull(absPath);
    const after = hashAssetFile(temp);
    if (before !== after) {
      if (isLink(absPath)) {
        return { relPath: target, absPath, refused: 'symbolic-link' };
      }
      const settled =
        before !== null && settle ? settle(before, after, target) : null;
      if (settled === 'refuse') {
        return { relPath: target, absPath, refused: 'changed-on-both-sides' };
      }
      if (settled === 'keep') {
        claims.reserve(target, id);
        return { relPath: target, absPath, kept: true };
      }
      await renameWhenFree(temp, absPath);
    }
    claims.reserve(target, id);
    claims.wrote(target, id, before, after);
    const wroteOver = before !== null && before !== after;
    return { relPath: target, absPath, wroteOver };
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

/**
 * What to say about a symbolic link at a name this run was to write to.
 *
 * @param {string} link - Its path under `course/`.
 */
function linkRemedy(link) {
  return (
    `${visible(link)} is a symbolic link, and a sync writes nothing through one or in ` +
    'its place. Rename or delete the link, then run again.'
  );
}

/**
 * The title paragraph of a GFM alert, which is where its icon lives.
 *
 * `markdownToHtml` renders every alert with the Canvas-hosted icon inside
 * `<p class="markdown-alert-title">`, and `htmlToMarkdown` drops that paragraph
 * whole on the way back, so no markdown this tool writes ever names an icon. An
 * icon downloaded into `_files/` is therefore an orphan the moment it lands:
 * nothing references it, no `state.files` row records it, and the scanner never
 * looks inside `_files/` to find it again.
 */
const ALERT_TITLE_PATTERN =
  /<p\b[^>]*class=["'][^"']*markdown-alert-title[^"']*["'][^>]*>[\s\S]*?<\/p>/gi;

/**
 * Scan HTML for Canvas file URLs and download any files not already tracked locally.
 * Updates syncData.files and canvasToLocal map as files are downloaded — except
 * for a file whose URL names another course, which is downloaded and mapped but
 * never given a row; the foreign branch below says why.
 *
 * `courseDir` is required and deliberately not defaulted to `COURSE_DIR`. It
 * used to be, and the default was the whole of the defect: the engine resolves
 * every other path against the `courseDir` its caller handed it, so a run
 * pointed at any other tree wrote the markdown wrapper there and downloaded the
 * binary it references into the working repo's `course/`. That left the wrapper
 * pointing at a `_files/` entry that was not beside it, and left the
 * already-downloaded check below looking in a tree the file was never in — so
 * every run downloaded it again. A missing argument now fails instead.
 *
 * **This is a write into the working tree, so git guards it like every other
 * one.** The destination is the Canvas file's `display_name` joined to the
 * module's `_files/`, so an author's own `diagram.png` and a Canvas file of
 * that name are one path, and the Canvas one used to win by simply landing on
 * it. The planner cannot make this call — the destination is unknown until
 * Canvas has answered with a `display_name`, and the planner never touches the
 * network — so the run's single git answer is threaded down here instead of a
 * second `git status` being run.
 *
 * @param {string|number} courseId
 * @param {string} html - The Canvas HTML to scan for file references.
 * @param {string} folderName - The module folder the referencing item lives in.
 * @param {object} syncData - The sync state; `files` is written in place.
 * @param {Map<string, string>} canvasToLocal - Canvas preview URL to local path.
 * @param {string} courseDir - Absolute path of the `course/` tree being written.
 * @param {object} [guard]
 * @param {{available: boolean, paths: Set<string>}} [guard.gitDirty] - What
 *   `gitDirtyPaths` returned. Absent, or unavailable, protects every file
 *   already on disk.
 * @param {object[]} [guard.skipped] - Collector for refusals, in the shape
 *   `report.skipped` holds; the commands merge it into the report.
 * @param {Map<string, string>} [guard.foreignFiles] - Collector for files whose
 *   URL named another course: preview-URL pattern to local path. The caller
 *   holds it for the whole run, because these deliberately get no `state.files`
 *   row and would otherwise vanish whenever `canvasToLocal` is rebuilt from the
 *   rows.
 * @param {string} [guard.forItem] - The item whose HTML this is, named in the
 *   skipped entry a failed download leaves.
 * @param {string} [guard.origin] - The Canvas instance's origin. A file URL on
 *   any other host is left alone: its id names a file on that instance.
 * @returns {Promise<{failed: number}>} How many downloads failed. A failure
 *   used to be one log line and nothing else: the run exited 0, the page was
 *   recorded as in step with Canvas, and nothing ever asked for the file again.
 *   It is now a skipped entry, which fails the run the way every skip does, and
 *   the count tells the caller not to record the page as in step, so the next
 *   pull plans it again and retries the download.
 */
async function downloadReferencedFiles(
  courseId,
  html,
  folderName,
  syncData,
  canvasToLocal,
  courseDir,
  {
    gitDirty = null,
    skipped = null,
    foreignFiles = null,
    claims = createBinaryClaims(syncData, courseDir),
    forItem = null,
    origin = null,
  } = {},
) {
  let failed = 0;
  if (!courseDir) {
    throw new Error(
      'downloadReferencedFiles was given no course directory. Every path it ' +
        'writes is resolved against one, and guessing at the default would ' +
        "put a run's embedded files in a tree it was never pointed at.",
    );
  }
  // The URL names the owning course as well as the file, and both halves are
  // kept: a Canvas file id is global, so the `/courses/<id>/` half is the only
  // thing that says whose file it is. Content copied over from another course
  // arrives with that half still pointing at the source course, and those ids
  // must not be filed as this course's — the row would key a foreign id under
  // a this-course preview URL, and the next push would rewrite the embed to
  // that URL, which students not enrolled over there cannot open. A file id
  // seen under both course ids keeps this course's: global id, so reachable
  // under this course's URL means it is ours.
  // The host in front of the path is captured too: a Canvas file id is
  // global to its instance, so the same path on another instance names some
  // other file, and asking this instance for that id would download whatever
  // file of ours happens to carry it.
  const filePattern =
    /((?:https?:)?\/\/[^/\s"'<>]+)?\/courses\/(\d+)\/files\/(\d+)/g;
  const fileCourses = new Map();
  let match;
  // Cut the alert titles out before the scan, so an alert icon is never a
  // candidate in the first place. Excluding it by **shape** is what makes the
  // exclusion hold: the id filter below knows only the six icons this state
  // file already names, which is none of them on a first pull into an empty
  // state, none of an earlier upload generation still embedded in a page that
  // has not been pushed since, and never the ones a page copied from another
  // Canvas course embeds from that course's own `/course-icons` folder. Each of
  // those downloaded a set of icons into the module's `_files/` and left them
  // there for good.
  //
  // HTML the page keeps as it stands goes the same way. A video in it still
  // names its file on Canvas once it is here, so a copy in `_files/` would be
  // referenced by nothing, and the sweep of unused files would then delete the
  // one on Canvas that the video plays.
  const scannable = html
    .replace(ALERT_TITLE_PATTERN, '')
    .replace(COPIED_HTML, '');
  // A link (not an embed) to one of this course's file items is a link to the
  // item, and pull writes it back as a link to the wrapper. Downloading the
  // bytes for it as well would put a second copy into this module's
  // `_files/` and a `state.files` row beside the wrapper's own binary.
  //
  // Canvas's API decorates such a link with a second copy of the address,
  // `data-api-endpoint="https://<host>/api/v1/courses/<id>/files/<id>"`, and
  // the pattern below matches inside that too. It describes the link beside
  // it and is no reference of its own, so for a file item it is passed over
  // with the `href`; an embed of the same file still has its `src` to be
  // found by.
  const LINK_ATTRIBUTE = /\b(?:href|data-api-endpoint)\s*=\s*["']?[^"'\s<>]*$/i;
  const fileItemIds = new Set();
  for (const module of Object.values(syncData.modules || {})) {
    for (const row of Object.values((module && module.items) || {})) {
      if (row && row.canvas_type === 'file' && row.canvas_id != null) {
        fileItemIds.add(String(row.canvas_id));
      }
    }
  }
  const current = currentIds(syncData);
  while ((match = filePattern.exec(scannable)) !== null) {
    const [, site, urlCourseId, named] = match;
    if (site && isForeignHref(`${site}/`, origin)) continue;
    const fileId = String(current.get(named) ?? named);
    if (
      urlCourseId === String(courseId) &&
      fileItemIds.has(fileId) &&
      LINK_ATTRIBUTE.test(
        scannable.slice(Math.max(0, match.index - 300), match.index),
      )
    ) {
      continue;
    }
    if (!fileCourses.has(fileId) || urlCourseId === String(courseId)) {
      fileCourses.set(fileId, urlCourseId);
    }
  }

  // Second line of defence, for an icon a hand edit in Canvas moved out of the
  // title paragraph: the ids this course's own icons are uploaded under.
  if (syncData.icons) {
    for (const icon of Object.values(syncData.icons)) {
      fileCourses.delete(String(icon.canvas_file_id));
    }
  }

  for (const [fileId, urlCourseId] of fileCourses) {
    const canvasUrlPattern = filePreviewPath(courseId, fileId);
    if (canvasToLocal.has(canvasUrlPattern)) {
      const localPath = canvasToLocal.get(canvasUrlPattern);
      if (fs.existsSync(path.resolve(courseDir, localPath))) continue;
    }

    try {
      const fileMeta = await get(`/api/v1/files/${fileId}`);
      // The same name the other route gives the same file. `writeLocalFileItem`
      // slugs Canvas's `display_name`, this took it raw, and a Canvas file
      // reachable both ways — embedded in a page and attached as a `file` item
      // — therefore landed twice under two names. The slug is the one to keep:
      // every other path in the tree is lowercase and hyphenated, and a name
      // that already follows that convention comes back out of `toFileSlug`
      // unchanged, so this only moves the names that were breaking it.
      const fileName = toFileSlug(
        fileMeta.display_name || `file-${fileId}`,
        `file-${fileId}`,
      );
      log.info(`    [pull] Downloading file: ${visible(fileName)}`);
      // Where the bytes land is decided with them in hand: a slug another
      // Canvas file already owns, or a path an author's own different file
      // sits at, sends this one to `<stem>-<id><ext>` (`placeCanvasFile`).
      const known =
        urlCourseId === String(courseId)
          ? await pathOfReplaced(syncData.files, fileName, String(fileId))
          : null;
      const placed = await placeCanvasFile(claims, {
        courseDir,
        relPath: known ?? path.posix.join(folderName, '_files', fileName),
        replaces: known !== null,
        fileId,
        gitDirty,
        // The metadata just read names the download URL already, so the
        // download does not ask Canvas for it a second time.
        url: fileMeta.url,
      });
      const localRelPath = placed.relPath;
      const destPath = placed.absPath;

      // A module's `_files/` can be a symlink, and a download through one
      // writes wherever it points. No row and no map entry, for the reasons
      // the dirty branch below gives: the page keeps its Canvas link.
      if (placed.refused === 'symbolic-link') {
        if (skipped) {
          skipped.push({
            kind: 'file',
            reason: placed.refused,
            moduleFolder: folderName,
            itemPath: localRelPath,
            action: 'download-embedded-file',
            remedy:
              `${linkRemedy(localRelPath)} The page that embeds the file ` +
              'keeps its Canvas link meanwhile.',
          });
        }
        continue;
      }

      if (placed.refused === 'outside-course') {
        if (skipped) {
          skipped.push({
            kind: 'file',
            reason: 'outside-course',
            moduleFolder: folderName,
            itemPath: localRelPath,
            action: 'download-embedded-file',
            remedy:
              `${visible(localRelPath)} resolves outside course/, through a ` +
              'symlinked folder, so the Canvas file was not downloaded. ' +
              'Replace the symlink with a real folder, then run again.',
          });
        }
        continue;
      }

      if (placed.refused) {
        // No row, and no `canvasToLocal` entry either. A row would claim this
        // Canvas file id and a sha256 for bytes the run never wrote, which is
        // both a lie about the state and self-sealing: the already-downloaded
        // check above would then find the author's file sitting at the recorded
        // path and skip the download for good. Leaving the map alone also
        // decides what the page says — `createPullFileResolver` answers null,
        // and `htmlToMarkdown` falls back to the Canvas URL, so the page
        // renders Canvas's image rather than pointing at a local binary that is
        // not the one Canvas is showing.
        if (skipped) {
          skipped.push({
            kind: 'file',
            reason: placed.refused,
            moduleFolder: folderName,
            itemPath: localRelPath,
            action: 'download-embedded-file',
            remedy:
              (placed.refused === 'git-ignored'
                ? `git ignores ${visible(localRelPath)} and holds no copy`
                : `${visible(localRelPath)} holds uncommitted work`) +
              ' and Canvas has a file of that name to write there; ' +
              'downloading it would be the only copy of those bytes gone. The ' +
              'page that embeds it keeps its Canvas link meanwhile, so it ' +
              'still renders. ' +
              (placed.refused === 'git-ignored'
                ? IGNORED_WAY_OUT
                : 'Commit or stash the file, then run again, or run ' +
                  '`npx coursewright pull --force` to take the Canvas copy.'),
          });
        }
        continue;
      }

      if (urlCourseId !== String(courseId)) {
        // Downloaded, and deliberately not recorded. The author wants the
        // content, but a row would vouch for an id this course does not own —
        // the cross-course lie described above — and its absence is what heals
        // it: `uploadEmbeddedFiles` in `lib/sync/apply.js` uploads any
        // referenced binary that has no row, so the next push of the embedding
        // page uploads these bytes into this course and records the id they
        // really have here. The map entry still goes in, because it is what
        // turns the page's foreign URL into a `_files/` link; `foreignFiles`
        // is its run-long home, the maps being rebuilt from the very rows this
        // branch refuses to write.
        canvasToLocal.set(canvasUrlPattern, localRelPath);
        if (foreignFiles) foreignFiles.set(canvasUrlPattern, localRelPath);
        log.warn(
          `    [pull] WARNING: ${visible(fileName)} belongs to course ${urlCourseId}, ` +
            'not this one. Downloaded for the content, but not recorded as ' +
            'synced: the next push of the page that embeds it will upload the ' +
            'file into this course and take ownership.',
        );
        continue;
      }

      const row = {
        canvas_file_id: Number(fileId),
        canvas_url: canvasUrlPattern,
        canvas_folder_id: fileMeta.folder_id ?? null,
        // Record the hash so the next push recognises the file as unchanged.
        // The same function `apply` hashes an upload with, which is the whole
        // point: the two answers are compared to each other.
        sha256: hashAssetFile(destPath),
        ...(fileMeta.modified_at && {
          canvas_updated_at: fileMeta.modified_at,
        }),
      };
      const replaced = syncData.files[known]?.canvas_file_id;
      setEarlierIds(row, [
        ...earlierIdsOf(syncData, fileId),
        ...(replaced == null
          ? []
          : [...earlierIdsOf(syncData, replaced), replaced]),
      ]);
      syncData.files[localRelPath] = row;
      for (const id of [...(row.earlier_ids ?? []), fileId]) {
        canvasToLocal.set(filePreviewPath(courseId, id), localRelPath);
      }
    } catch (err) {
      failed += 1;
      log.error(`    [pull] Error downloading file ${fileId}: ${err.message}`);
      if (skipped) {
        skipped.push({
          kind: 'file',
          reason: 'download-failed',
          moduleFolder: folderName,
          itemPath: forItem || `Canvas file ${fileId}`,
          action: 'download-embedded-file',
          remedy:
            `Canvas file ${fileId}, which ${visible(forItem || 'this page')} embeds, ` +
            `could not be downloaded (${err.message}). The page was written ` +
            'with the Canvas link in place of the local file, and is not ' +
            'recorded as in step with Canvas, so the next pull writes it ' +
            'again and retries the download.',
        });
      }
    }
  }
  return { failed };
}

/**
 * Create a resolver that converts Canvas file URLs to relative paths
 * from the perspective of the given markdown file.
 */
function createPullFileResolver(
  courseId,
  currentFilePath,
  canvasToLocal,
  { origin = null } = {},
) {
  return (href) => {
    if (!href) return null;
    // A file on another Canvas instance shares nothing with this course but
    // the shape of its URL: its id names another file there.
    if (isForeignHref(href, origin)) return null;

    let urlPath = href;
    let fragment = '';
    try {
      const url = new URL(href, 'https://placeholder.com');
      urlPath = url.pathname;
      fragment = url.hash;
    } catch {
      // Already a path
    }

    const fileMatch = urlPath.match(/\/courses\/\d+\/files\/(\d+)/);
    if (!fileMatch) return null;

    const fId = fileMatch[1];
    const pattern = filePreviewPath(courseId, fId);
    const localPath = canvasToLocal.get(pattern);
    if (!localPath) return null;

    const currentDir = path.posix.dirname(currentFilePath);
    let relative = addressOf(path.posix.relative(currentDir, localPath));
    if (!relative.startsWith('.') && !relative.startsWith('/')) {
      relative = './' + relative;
    }
    return relative + fragment;
  };
}

module.exports = {
  writeCategoryFile,
  createBinaryClaims,
  isAnothersBinary,
  downloadReferencedFiles,
  createPullFileResolver,
  isLink,
  linkRemedy,
  placeCanvasFile,
  suffixedPath,
  wouldDestroyUnsavedWork,
};
