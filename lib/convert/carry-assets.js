const fs = require('fs');
const path = require('path');
const { parseFrontmatter } = require('./frontmatter');
const {
  carriedFileReferences,
  extractFileReferences,
} = require('./link-resolver');
const { buildRenameMap, relinkFileRef } = require('./relink');
const {
  courseLinkTargets,
  courseRelativeBatches,
  insideCourse,
  markdownFiles,
} = require('./relink-files');
const { isInside } = require('../paths/contain');
const { fileRefUnderCourse } = require('../paths/file-ref');
const { posixFromDisk } = require('../paths/posix');
const { visible } = require('../visible-text');

/**
 * Carrying an item's own binaries along when `movetomodule-item` moves it into
 * another module.
 *
 * Without this the item lands in its new module and the images and downloads
 * it uses stay in the old module's `_files/`. The relinker keeps the links
 * working (`../01-old/_files/x.png`), but the module the author moved the item
 * out of is left holding binaries that belong to a page it no longer has, and
 * a `file` wrapper gets its `file_ref` respelt, which changes the wrapper's
 * fingerprint, so the next push uploads the binary again (see
 * `fileRefsRewritten` below).
 *
 * So a binary moves with the item when three things hold: it sits in the
 * **source module's own** `_files/` (the shared `course/_files/` never moves,
 * and nor does another module's), **nothing outside the moved item links to
 * it**, and its name is **free in the destination module's** `_files/`. The
 * move is handed back as one more batch of renames, which is what carries it
 * into the sync state (`renamePaths` re-keys the `state.files` row, sha256 and
 * Canvas file id intact) and through the relinker, which then has nothing
 * special to do: a link `_files/x.png` from a page moved to the top level of a
 * module reads exactly as it did.
 */

/**
 * Decide which binaries go along with an entry about to move into another
 * module. Reads the disk and changes nothing.
 *
 * Call it before the move: every path is read as it is now, and the
 * exclusivity check walks the course as it stands.
 *
 * The references collected from the moved markdown are the ones a push uploads
 * (`extractFileReferences`, the embedded images, those behind a definition with
 * them, and non-markdown links), what the website takes along beside those (`carriedFileReferences`: the still of a
 * video, and what a player plays) plus the `file_ref` of a wrapper. "Nothing
 * else links to it" is asked of every markdown file under `course/` outside the
 * moved entry, through `courseLinkTargets`, the same reading of links the
 * relinker applies, `file_ref` of another wrapper included. A reference to a binary that is not on disk is
 * dropped without a word: `npx coursewright validate` already reports it.
 *
 * A move within one module carries nothing, since the item keeps its
 * `_files/`. Neither does an entry or destination outside `courseDir`, which
 * is the case in the unit tests that drive `_moveEntry` in a temp directory.
 *
 * @param {string} entryPath - Absolute path of the entry about to move, a
 *   markdown file, a binary item or a subsection folder.
 * @param {string} destDir - Absolute directory it moves into: a module or a
 *   subsection of one.
 * @param {object} options
 * @param {string} options.courseDir - Absolute path of `course/`.
 * @returns {{sourceModule: string|null, destModule: string|null,
 *   moves: Array<{asset: string, fileRef: boolean}>,
 *   collisions: Array<{asset: string, fileRef: boolean}>,
 *   wrappers: Array<{path: string, data: object}>}}
 *   `asset` is the path under the module folder (`_files/a/b.png`), the same
 *   in both modules. `fileRef` says a moved wrapper names it in `file_ref`.
 *   `wrappers` lists the moved `file` wrappers by their course-relative path
 *   before the move, for `fileRefsRewritten`.
 */
function planAssetCarry(entryPath, destDir, { courseDir }) {
  const none = {
    sourceModule: null,
    destModule: null,
    moves: [],
    collisions: [],
    wrappers: [],
  };
  const entryRel = posixFromDisk(path.relative(courseDir, entryPath));
  const destRel = posixFromDisk(path.relative(courseDir, destDir));
  if (!insideCourse(entryRel) || !insideCourse(destRel)) return none;
  if (!entryRel.includes('/')) return none;
  const sourceModule = entryRel.split('/')[0];
  const destModule = destRel.split('/')[0];
  if (sourceModule === destModule) return none;

  let isDirectory;
  try {
    isDirectory = fs.statSync(entryPath).isDirectory();
  } catch {
    return none;
  }
  const moved = isDirectory
    ? markdownFiles(entryPath).map((f) => `${entryRel}/${f}`)
    : entryRel.endsWith('.md')
      ? [entryRel]
      : [];

  const prefix = `${sourceModule}/_files/`;
  const candidates = new Map();
  const wrappers = [];
  const note = (asset, viaFileRef) => {
    if (!asset.startsWith(prefix)) return;
    const seen = candidates.get(asset) || { fileRef: false };
    seen.fileRef = seen.fileRef || viaFileRef;
    candidates.set(asset, seen);
  };

  for (const rel of moved) {
    const raw = fs.readFileSync(path.join(courseDir, rel), 'utf8');
    // A file item's binary is named in the frontmatter, so a block that cannot
    // be read stops the move, while nothing has moved yet.
    const { data, content } = parseFrontmatter(raw, `course/${rel}`);
    for (const ref of [
      ...extractFileReferences(content, rel, { references: true }),
      ...carriedFileReferences(content, rel),
    ]) {
      note(ref, false);
    }
    if (data && typeof data.file_ref === 'string' && data.file_ref) {
      // A path and no address: a backslash in it stands between two folders.
      const ref = fileRefUnderCourse(rel, data.file_ref);
      note(ref, true);
      if (data.canvas_type === 'file') wrappers.push({ path: rel, data });
    }
  }

  for (const asset of [...candidates.keys()]) {
    let isFile = false;
    try {
      isFile = fs.statSync(path.join(courseDir, asset)).isFile();
    } catch {
      // Not on disk: validate's to report, and nothing here to move.
    }
    if (!isFile) candidates.delete(asset);
  }

  const inside = (f) => f === entryRel || f.startsWith(`${entryRel}/`);
  if (candidates.size > 0) {
    for (const { file, targets } of courseLinkTargets(courseDir)) {
      if (inside(file)) continue;
      for (const target of targets) candidates.delete(target);
    }
  }

  const moves = [];
  const collisions = [];
  for (const asset of [...candidates.keys()].sort()) {
    const underModule = asset.slice(sourceModule.length + 1);
    const entry = { asset: underModule, ...candidates.get(asset) };
    const taken = fs.existsSync(path.join(courseDir, destModule, underModule));
    (taken ? collisions : moves).push(entry);
  }
  return { sourceModule, destModule, moves, collisions, wrappers };
}

/**
 * Move the binaries a plan chose, and say what landed.
 *
 * Each binary is moved on its own, so one that fails (a permissions fault, a
 * file locked by another program) stays where it is with the rest still
 * carried: the relinker repoints the links to it like any binary that stays.
 * So does one whose place in the destination is out of the course, behind a
 * `_files/` that is a symbolic link.
 * A directory the moves empty under the source `_files/` is removed, that
 * folder itself included; one still holding anything, `.DS_Store` among it,
 * is left alone.
 *
 * @param {ReturnType<typeof planAssetCarry>} plan
 * @param {object} options
 * @param {string} options.courseDir - Absolute path of `course/`.
 * @returns {{batch: ({fromDir: string, toDir: string,
 *   renames: Array<{from: string, to: string}>}|null),
 *   failed: Array<{asset: string, error: Error}>}} `batch` is the renames in
 *   the shape `applyRenames` takes, or null when nothing moved.
 */
function moveAssets(plan, { courseDir }) {
  const failed = [];
  const renames = [];
  if (!plan.moves.length) return { batch: null, failed };
  const fromDir = path.join(courseDir, plan.sourceModule);
  const toDir = path.join(courseDir, plan.destModule);
  for (const { asset } of plan.moves) {
    const from = path.join(fromDir, asset);
    const to = path.join(toDir, asset);
    try {
      // Before the first folder is made: a `_files/` that is a link out of the
      // course would take the binary, and the folders above it, along.
      if (!isInside(courseDir, to)) {
        throw new Error(
          `${visible(plan.destModule)}/${visible(asset)} leads out of course/ through a ` +
            'symbolic link',
        );
      }
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(from, to);
    } catch (error) {
      failed.push({ asset, error });
      continue;
    }
    renames.push({ from: asset, to: asset });
    removeEmptyDirs(path.dirname(from), fromDir);
  }
  return {
    batch: renames.length > 0 ? { fromDir, toDir, renames } : null,
    failed,
  };
}

/** Remove `dir` and its parents while they are empty, stopping at `stop`. */
function removeEmptyDirs(dir, stop) {
  let current = dir;
  while (current !== stop && current.startsWith(stop + path.sep)) {
    try {
      fs.rmdirSync(current);
    } catch {
      return;
    }
    current = path.dirname(current);
  }
}

/**
 * The moved `file` wrappers whose `file_ref` the relinker is about to respell,
 * worked out from the command's renames before they are applied.
 *
 * Worth a line of its own, because for a wrapper a respelt `file_ref` is not
 * only cosmetic. Its fingerprint is the stub text plus the binary's bytes
 * (`fileItemHash` in `lib/sync/gather.js`), so the new spelling reads as a
 * local change, and the next push writes the item. It sends the binary again
 * only for a published item alone on its binary: where a page or another file
 * item is on it, or the item is unpublished, the push knows that Canvas has
 * those bytes (`test/sync/respelt-file-ref.test.js`). An upload goes over the
 * Canvas file the item has, in the folder that one is in (`placeOnCanvas` in
 * `lib/sync/apply.js`), and Canvas keeps the id of a file for the same bytes
 * under the same name: the module item and every link to the file stay as
 * they are, and nothing is left behind. It happens when the
 * binary could not come along (another page uses it, or its name is taken at
 * the destination) and when the wrapper lands one folder deeper or shallower
 * than it was, in or out of a subsection, even with its binary carried.
 *
 * The same pure functions the relinker runs (`buildRenameMap`,
 * `relinkFileRef`), so the prediction and the rewrite cannot disagree.
 *
 * @param {Array<{path: string, data: object}>} wrappers - From
 *   `planAssetCarry`.
 * @param {Array<object>} batches - The command's batches, as `applyRenames`
 *   takes them.
 * @param {string} courseDir - Absolute path of `course/`.
 * @returns {Array<{wrapper: string, from: string, to: string}>} The wrapper's
 *   course-relative path after the move, and its `file_ref` before and after.
 */
function fileRefsRewritten(wrappers, batches, courseDir) {
  if (!wrappers || wrappers.length === 0) return [];
  const { lookup } = buildRenameMap(courseRelativeBatches(batches, courseDir));
  const out = [];
  for (const { path: oldPath, data } of wrappers) {
    const newPath = lookup(oldPath);
    const next = relinkFileRef(data, oldPath, newPath, lookup);
    if (next !== null) {
      out.push({ wrapper: newPath, from: data.file_ref, to: next });
    }
  }
  return out;
}

module.exports = { fileRefsRewritten, moveAssets, planAssetCarry };
