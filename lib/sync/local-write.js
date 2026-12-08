const fs = require('fs');
const path = require('path');

const { get } = require('../canvas/client');
const { downloadFile, filePreviewPath } = require('../canvas/files');
const { isInside } = require('../paths/contain');
const { hashBinaryFile } = require('./fingerprint');
const { safeReadJSON } = require('../../cli/module-utils');
const { toFileSlug } = require('../../cli/naming');
const log = require('../../cli/logger');

/**
 * How a Canvas object is written into the working tree.
 *
 * The counterpart of `lib/sync/canvas-write.js`, for the other direction: the
 * `_category_.json` a module folder needs before Docusaurus will label it, the
 * binaries an item's HTML references and where they land beside it, and the
 * resolver that turns a Canvas file URL back into a relative path from the file
 * being written.
 *
 * It lived in `cli/pull.js` until the engine took the writes over, and moved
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
 */
function writeCategoryFile(folderDir, label, position) {
  const catFile = path.join(folderDir, '_category_.json');
  const existing = safeReadJSON(catFile, {});
  const merged = { ...existing, label, position };
  fs.writeFileSync(catFile, JSON.stringify(merged, null, 2) + '\n', 'utf8');
}

/**
 * Whether writing this destination would destroy the only copy of something.
 *
 * The executor's half of `guardDirty` in `lib/sync/plan.js`, and it follows the
 * same two rules. **Existence first:** a destination that is not there holds no
 * work to lose, so creating it is never guarded — exactly as `guardDirty`
 * declines to guard an action with no local item behind it. **Then git:** a
 * path git reports as modified or untracked is one whose current bytes exist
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
 */
async function downloadReferencedFiles(
  courseId,
  html,
  folderName,
  syncData,
  canvasToLocal,
  courseDir,
  { gitDirty = null, skipped = null, foreignFiles = null } = {},
) {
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
  const filePattern = /\/courses\/(\d+)\/files\/(\d+)/g;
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
  const scannable = html.replace(ALERT_TITLE_PATTERN, '');
  while ((match = filePattern.exec(scannable)) !== null) {
    const [, urlCourseId, fileId] = match;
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
      const fileName = toFileSlug(fileMeta.display_name || `file-${fileId}`);
      const localRelPath = path.posix.join(folderName, '_files', fileName);
      const destPath = path.resolve(courseDir, localRelPath);

      // A module's `_files/` can be a symlink, and a download through one
      // writes wherever it points. No row and no map entry, for the reasons
      // the dirty branch below gives: the page keeps its Canvas link.
      if (!isInside(courseDir, destPath)) {
        if (skipped) {
          skipped.push({
            kind: 'file',
            reason: 'outside-course',
            moduleFolder: folderName,
            itemPath: localRelPath,
            action: 'download-embedded-file',
            remedy:
              `${localRelPath} resolves outside course/, through a ` +
              'symlinked folder, so the Canvas file was not downloaded. ' +
              'Replace the symlink with a real folder, then run again.',
          });
        }
        continue;
      }

      if (wouldDestroyUnsavedWork(gitDirty, localRelPath, destPath)) {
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
            reason: 'git-dirty',
            moduleFolder: folderName,
            itemPath: localRelPath,
            action: 'download-embedded-file',
            remedy:
              `${localRelPath} holds uncommitted work and Canvas has a file ` +
              'of that name to write there; downloading it would be the only ' +
              'copy of those bytes gone. The page that embeds it keeps its ' +
              'Canvas link meanwhile, so it still renders. Commit or stash ' +
              'the file, then run again — or `npx course pull --force` to ' +
              'take the Canvas copy.',
          });
        }
        continue;
      }

      log.info(`    [pull] Downloading file: ${fileName}`);
      await downloadFile(fileId, destPath);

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
          `    [pull] WARNING: ${fileName} belongs to course ${urlCourseId}, ` +
            'not this one. Downloaded for the content, but not recorded as ' +
            'synced: the next push of the page that embeds it will upload the ' +
            'file into this course and take ownership.',
        );
        continue;
      }

      syncData.files[localRelPath] = {
        canvas_file_id: Number(fileId),
        canvas_url: canvasUrlPattern,
        // Record the hash so the next push recognises the file as unchanged.
        // The same function `apply` hashes an upload with, which is the whole
        // point: the two answers are compared to each other.
        sha256: hashBinaryFile(destPath),
      };
      canvasToLocal.set(canvasUrlPattern, localRelPath);
    } catch (err) {
      log.error(`    [pull] Error downloading file ${fileId}: ${err.message}`);
    }
  }
}

/**
 * Create a resolver that converts Canvas file URLs to relative paths
 * from the perspective of the given markdown file.
 */
function createPullFileResolver(courseId, currentFilePath, canvasToLocal) {
  return (href) => {
    if (!href) return null;

    let urlPath = href;
    try {
      const url = new URL(href, 'https://placeholder.com');
      urlPath = url.pathname;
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
    let relative = path.posix.relative(currentDir, localPath);
    if (!relative.startsWith('.') && !relative.startsWith('/')) {
      relative = './' + relative;
    }
    return relative;
  };
}

module.exports = {
  writeCategoryFile,
  downloadReferencedFiles,
  createPullFileResolver,
  wouldDestroyUnsavedWork,
};
