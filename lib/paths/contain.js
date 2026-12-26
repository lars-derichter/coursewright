/**
 * Whether a path on disk belongs to a tree, asked the way the filesystem will
 * answer it.
 *
 * Everything that publishes a course asset (validate, push, the preview, the
 * exports) and everything that writes one back (pull) resolves a reference the
 * author wrote against the file that wrote it. A reference is text, so it can
 * say `../../sources/answers.pdf`, and a folder on the way can be a symlink to
 * anywhere. A lexical check alone (`insideCourse` in
 * `lib/convert/relink-files.js`, the old inline test in `binaryDestination`)
 * catches the first and not the second: `course/01-intro/_files` linked to
 * `~/Documents` passes it and then reads or writes outside the course. So the
 * answer here is taken twice, once on the path as written and once on the path
 * the filesystem would really open, with both sides put through
 * `realpathSync.native`. The native call matters on macOS: it is the one that
 * returns the case the disk holds and resolves `/tmp` to `/private/tmp`, so a
 * root and a target spelled differently compare equal when they are the same
 * folder.
 *
 * Containment is a path operation, not a string prefix: `course-old/x` is not
 * inside `course`, and `path.relative` across two Windows drives answers an
 * absolute path, which is outside by definition.
 */

const fs = require('fs');
const path = require('path');

const { RefusalError } = require('../errors');
const { visible } = require('../visible-text');

/**
 * Whether `target` lies strictly below `root`, on the paths as written.
 *
 * The root itself is not inside: no asset is the course folder, and no write
 * goes to it.
 *
 * @param {string} root
 * @param {string} target
 * @returns {boolean}
 */
function isInsideLexically(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/** How many unresolved symlinks `realPathOf` follows before giving up. */
const MAX_LINK_HOPS = 40;

/**
 * The real path of `target`, or of its deepest existing ancestor with the
 * missing remainder appended.
 *
 * A file a pull is about to create has no real path yet, but every folder it
 * will be created in does, and a symlink among those folders is exactly what
 * would carry the write elsewhere. So the walk stops at the first ancestor
 * that exists and resolves that one.
 *
 * A dangling symlink is the case `realpath` cannot answer and a write still
 * follows: `_files/a.pdf` linked to a file that does not exist yet has no real
 * path, and `writeFileSync` on it creates the file the link names. So a link
 * that does not resolve is followed by hand, one hop at a time, and the place
 * it points to is what gets judged. A chain of links that never ends is left
 * as written, since no read or write gets through one either.
 *
 * @param {string} target
 * @returns {string}
 */
function realPathOf(target) {
  let current = path.resolve(target);
  const missing = [];
  let hops = 0;
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(current), ...missing);
    } catch {
      let link = null;
      try {
        if (fs.lstatSync(current).isSymbolicLink()) {
          link = fs.readlinkSync(current);
        }
      } catch {
        // Nothing at this name at all: walk up, as for any missing path.
      }
      if (link !== null && hops < MAX_LINK_HOPS) {
        hops += 1;
        current = path.resolve(path.dirname(current), link);
        continue;
      }
      const parent = path.dirname(current);
      if (parent === current) return path.join(current, ...missing);
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Whether `target` lies below `root` both as written and as the filesystem
 * resolves it.
 *
 * This is the question to ask before a write: the destination's existing
 * folders are resolved, and so is the destination itself when it exists, since
 * a symlink sitting where the file goes would carry the bytes to wherever it
 * points.
 *
 * @param {string} root
 * @param {string} target
 * @returns {boolean}
 */
function isInside(root, target) {
  return (
    isInsideLexically(root, target) &&
    isInsideLexically(realPathOf(root), realPathOf(target))
  );
}

/**
 * The first symbolic link on the way from `root` to a path below it, the path
 * itself included, or null when there is none. A link that leads nowhere
 * counts: `lstat` sees the link, where `existsSync` follows it and says that
 * the name is free.
 *
 * @param {string} root
 * @param {string} relative - With forward slashes.
 * @returns {string|null} Its path under `root`.
 */
function linkOnTheWay(root, relative) {
  const segments = relative.split('/');
  for (let i = 1; i <= segments.length; i += 1) {
    const part = segments.slice(0, i).join('/');
    const entry = fs.lstatSync(path.resolve(root, part), {
      throwIfNoEntry: false,
    });
    if (!entry) return null;
    if (entry.isSymbolicLink()) return part;
  }
  return null;
}

/**
 * What stands between an asset and publication.
 *
 * - `ok`: a regular file below `root`, really.
 * - `outside`: the path, as written or as resolved through a symlink, is not
 *   below `root`. Checked before existence, so a reference that escapes the
 *   tree is reported as escaping even when nothing is there.
 * - `missing`: nothing at the path.
 * - `not-a-file`: something is there, but not a regular file (a folder).
 *
 * @param {string} root - The tree assets may come from, normally `course/`.
 * @param {string} target - The asset's absolute path.
 * @returns {'ok'|'outside'|'missing'|'not-a-file'}
 */
function assetStatus(root, target) {
  if (!isInsideLexically(root, target)) return 'outside';
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    return 'missing';
  }
  if (!isInsideLexically(realPathOf(root), realPathOf(target))) {
    return 'outside';
  }
  return stat.isFile() ? 'ok' : 'not-a-file';
}

/**
 * The sentence every caller hangs an `outside` answer on, so validate, push
 * and the preview tell the author the same thing.
 *
 * @param {string} ref - The reference as the author wrote it.
 * @returns {string}
 */
function outsideMessage(ref) {
  return (
    `${visible(ref)} resolves outside course/, and only files under course/ are ` +
    'published. Move the file under course/_files/ (shared) or the ' +
    "module's own _files/ folder and point the reference there."
  );
}

/** The package's own folder, whose themes and styles a path may name too. */
const PACKAGE_DIR = path.join(__dirname, '..', '..');

/**
 * Refuse a path from `course.config.yml`, or an answer to `setup` that is to
 * stand there, when it names something outside the project: asked before the
 * file is looked at, so the refusal says nothing about what is there. The
 * website is built on another machine, which has the project alone.
 *
 * @param {string} root - The project.
 * @param {string} target - What the path resolves to.
 * @param {string} subject - Start of the sentence: `The theme "../x.css"`.
 * @param {string} example - Where in the project such a file goes.
 * @throws {RefusalError}
 */
function refuseOutsideProject(root, target, subject, example) {
  if (isInside(root, target)) return;
  // An install made with `npm link` is a link that leads out of the project.
  if (isInsideLexically(realPathOf(PACKAGE_DIR), realPathOf(target))) return;
  throw new RefusalError(
    `${visible(subject)} is outside the project, and only the project is there when ` +
      `the website is built. Copy it into the project, to ${example} for one, ` +
      'and use that path.',
  );
}

module.exports = {
  assetStatus,
  isInside,
  isInsideLexically,
  linkOnTheWay,
  outsideMessage,
  realPathOf,
  refuseOutsideProject,
};
