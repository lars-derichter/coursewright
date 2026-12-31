const fs = require('fs');
const path = require('path');
const defaultLog = require('../../cli/logger');
const {
  parseFrontmatter,
  replaceFrontmatterKey,
  serializeFrontmatter,
} = require('./frontmatter');
const { isSitePage } = require('./course-scanner');
const { writeMarkdown } = require('./format-markdown');
const {
  buildRenameMap,
  isAtOrUnder,
  linkTargets,
  relinkFileRef,
  relinkMarkdown,
  relinkToc,
  tocTargets,
} = require('./relink');
const { posixFromDisk } = require('../paths/posix');
const { visible } = require('../visible-text');

/**
 * An entry inside a directory, spelt the way the sync state keys it: relative
 * to `course/`, posix. `cli/canvas/sync-renames.js` keys its rows with this, and the
 * relinker its paths, so a rename means the same path to both.
 */
function courseRelativePath(courseDir, dir, entryName) {
  return posixFromDisk(path.relative(courseDir, path.join(dir, entryName)));
}

/**
 * Turn the batches a command hands `recordRenames` into the shape
 * `buildRenameMap` reads.
 *
 * The commands describe a rename as an entry name inside an absolute directory
 * (`{fromDir, toDir, renames: [{from, to}]}`), because that is what a renumber
 * knows. The relinker wants course-relative paths. Each batch stays a batch:
 * its renames are simultaneous, the batches sequential, and flattening them
 * into one list would lose exactly the distinction that keeps a renumber's
 * shifted siblings from being carried twice.
 *
 * **A rename outside `courseDir` is dropped.** No link under `course/` can be
 * written relative to a directory that is not in it, so such a rename has
 * nothing to follow, and keeping it would only cost a walk over the course.
 * It is not hypothetical: the tests drive `_moveEntry`, `_splitFile` and
 * `_mergeFiles` in a temp directory while `courseDir` still defaults to the
 * project's own `course/`, and a rename spelt `../../tmp/…` must not send the
 * relinker over the repository's real pages.
 *
 * @param {Array<{fromDir: string, toDir?: string,
 *   renames: Array<{from: string, to: string}>}>} batches
 * @param {string} courseDir - Absolute path of `course/`.
 * @returns {Array<Array<{from: string, to: string}>>}
 */
function courseRelativeBatches(batches, courseDir) {
  return (batches || [])
    .filter((batch) => batch && batch.renames && batch.renames.length > 0)
    .map(({ fromDir, toDir = fromDir, renames }) =>
      renames
        .map(({ from, to }) => ({
          from: courseRelativePath(courseDir, fromDir, from),
          to: courseRelativePath(courseDir, toDir, to),
        }))
        .filter(({ from, to }) => insideCourse(from) && insideCourse(to)),
    )
    .filter((batch) => batch.length > 0);
}

/** Whether a course-relative path names something under `course/`. */
function insideCourse(relPath) {
  return (
    relPath !== '' &&
    relPath !== '..' &&
    !relPath.startsWith('../') &&
    !path.isAbsolute(relPath)
  );
}

/**
 * Every markdown file under `dir`, the `.mdx` pages of the website included,
 * course-relative and posix, in a stable order.
 *
 * A plain walk rather than `scanCourse`, on purpose. The scanner reads items,
 * and `isInternal` keeps it out of anything `_`-prefixed; a link lives in more
 * places than that. `course/index.md` is the course home page and links into
 * the modules; a study pack under `_files/` can link back to a page. Dot
 * entries are skipped: nothing the author writes lives in one.
 */
function markdownFiles(dir, base = dir) {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...markdownFiles(full, base));
    else if (entry.isFile() && /\.mdx?$/.test(entry.name)) {
      out.push(posixFromDisk(path.relative(base, full)));
    }
  }
  return out;
}

/**
 * The frontmatter block as written, and the body after it, such that the two
 * concatenate back to `raw`.
 *
 * gray-matter's `content` is a suffix of what it was handed (it slices after
 * the closing fence), so the block is whatever comes before it. When that does
 * not hold, the whole file is treated as body: links in a frontmatter string
 * are then relinked too, which is harmless, rather than the body being lost.
 */
function splitFrontmatter(raw) {
  let parsed;
  try {
    parsed = parseFrontmatter(raw);
  } catch {
    return { head: '', body: raw, data: null };
  }
  const { data, content } = parsed;
  if (!raw.endsWith(content)) return { head: '', body: raw, data };
  return {
    head: raw.slice(0, raw.length - content.length),
    body: content,
    data,
  };
}

/**
 * Relink one markdown file under `course/`, or return null when nothing in it
 * changes.
 *
 * The body is relinked as text. `file_ref` is spliced into the frontmatter by
 * `replaceFrontmatterKey`, so the author's block keeps its comments and
 * spacing; only a `file_ref` that is not a single line of its own falls back to
 * `serializeFrontmatter`, which is the one writer every other frontmatter
 * change in this codebase goes through.
 */
function relinkCourseFile(raw, oldPath, newPath, lookup) {
  const { head, body, data } = splitFrontmatter(raw);
  const relinked = relinkMarkdown(body, oldPath, newPath, lookup);
  const fileRef = data ? relinkFileRef(data, oldPath, newPath, lookup) : null;
  const changed = relinked.changed + (fileRef === null ? 0 : 1);
  if (changed === 0) return null;

  let text = head + relinked.text;
  if (fileRef !== null) {
    const spliced = replaceFrontmatterKey(text, 'file_ref', fileRef);
    text =
      spliced !== null
        ? spliced
        : serializeFrontmatter({ ...data, file_ref: fileRef }, relinked.text);
  }
  return { text, changed };
}

/**
 * Whether a file under `course/` is one that is written unformatted: one that
 * Prettier is told to leave alone, or an `.mdx` page, whose components it can
 * lay out otherwise than the author did.
 *
 * `.prettierignore` exempts `course/**\/_files/*.md`, the study packs, because
 * `/study-pack-build` checks them against their raw export and a rewrap would
 * muddy that check. `writeMarkdown` consults no ignore file, so the exemption
 * is honoured here, by the same rule, rather than formatting a file that
 * `npm run format` never would.
 */
function staysUnformatted(relPath) {
  return (
    isSitePage(relPath) || relPath.split('/').slice(0, -1).includes('_files')
  );
}

/**
 * Follow a command's renames through every link in the course, on disk.
 *
 * Runs after the renames have landed, so the walk sees the course as it is now;
 * `reverse` gives each file the path it had before, which is what its own
 * outgoing links were written from. Every page under `course/` is read;
 * `exports/toc.md` and `sources/study-packs/*.toc.md` follow when they exist,
 * since a TOC names items by path and goes stale exactly the same way.
 *
 * **Independent of the sync state, on purpose.** A course that has never been
 * pushed has no `.canvas-sync.json`, and `recordRenames` returns early for it;
 * its links break all the same, so this asks the disk and nothing else.
 *
 * **Only a file that changes is written.** Everything else is left byte for
 * byte, its mtime included, so a rename does not show up as an edit to every
 * page in `git status`. A changed file under `course/` goes through
 * `writeMarkdown`, as every write into `course/` does, because a longer link
 * can move a line past Prettier's wrap; the study packs Prettier ignores, an
 * `.mdx` page, and the TOC files outside `course/`, are written as they are.
 *
 * @param {Array<Array<{from: string, to: string}>>} batches - Course-relative
 *   renames, batched as `buildRenameMap` reads them; `courseRelativeBatches`
 *   converts a command's batches.
 * @param {object} [options]
 * @param {string} [options.courseDir] - Absolute path of `course/`. Defaults
 *   to the project's.
 * @param {string} [options.repoDir] - Where `exports/` and `sources/` live.
 *   Defaults to the parent of `courseDir`.
 * @param {{info: Function}} [options.log] - Defaults to the CLI logger.
 * @returns {Promise<string[]>} The files written, relative to `repoDir`, posix.
 */
async function relinkCourse(batches, options = {}) {
  const courseDir =
    options.courseDir ||
    path.join(require('../../cli/project-root').PROJECT_ROOT, 'course');
  const repoDir = options.repoDir || path.dirname(courseDir);
  const log = options.log || defaultLog;

  const { lookup, reverse, isEmpty } = buildRenameMap(batches);
  if (isEmpty) return [];

  const written = [];
  const report = (absolute, changed) => {
    const shown = posixFromDisk(path.relative(repoDir, absolute));
    written.push(shown);
    log.info(
      `[relink] ${visible(shown)}: ${changed} link${changed === 1 ? '' : 's'}`,
    );
  };

  for (const relPath of markdownFiles(courseDir)) {
    const absolute = path.join(courseDir, relPath);
    const raw = fs.readFileSync(absolute, 'utf8');
    const result = relinkCourseFile(raw, reverse(relPath), relPath, lookup);
    if (!result) continue;
    if (staysUnformatted(relPath)) {
      fs.writeFileSync(absolute, result.text, 'utf8');
    } else {
      await writeMarkdown(absolute, result.text, log.warn, raw);
    }
    report(absolute, result.changed);
  }

  for (const absolute of tocFiles(repoDir)) {
    const raw = fs.readFileSync(absolute, 'utf8');
    const result = relinkToc(raw, lookup);
    if (result.changed === 0) continue;
    fs.writeFileSync(absolute, result.text, 'utf8');
    report(absolute, result.changed);
  }

  return written;
}

/**
 * Which files still link at paths a command has just removed, and how often.
 *
 * `delete-item`, `delete-module` and `merge-items` take a file away, and no
 * rewrite can make a link to it right: there is nothing to point it at, or, for
 * a merge, the right place is a heading in the target only the author can pick.
 * So this reports and changes nothing. The links counted are the ones
 * `relinkCourse` would follow, found by the same code (`linkTargets`,
 * `tocTargets`), over the same files: every `*.md` under `course/` and the TOC
 * files beside it.
 *
 * **Call it before `relinkCourse`, with the command's renames.** The removed
 * paths are where things were before the command, and so is every link in the
 * course until the relinker has run, so each file is read from the path it had
 * (`reverse`) and its links resolved from there. After the relink that no
 * longer works in the one case that matters most: a deleted `02-alerts.md`
 * with `03-alerts.md` behind it, renumbered onto the same name. The relinker
 * respells every link at the survivor to `02-alerts.md`, and leaves the links
 * at the deleted file reading `02-alerts.md` too; once both say the same thing
 * there is no telling which were which, and the dangling ones would be
 * reported as fine.
 *
 * A link at anything under a removed folder counts, the way a rename covers
 * everything under a renamed one.
 *
 * @param {string[]} removed - Course-relative paths, as they were before the
 *   command.
 * @param {object} [options]
 * @param {string} [options.courseDir] - Absolute path of `course/`.
 * @param {string} [options.repoDir] - Defaults to the parent of `courseDir`.
 * @param {Array<Array<{from: string, to: string}>>} [options.batches] - The
 *   renames the command made after the removal, course-relative.
 * @returns {Array<{file: string, count: number}>} Each linking file, by its
 *   current path relative to `repoDir`, posix, in walk order.
 */
function findLinksTo(removed, options = {}) {
  const courseDir =
    options.courseDir ||
    path.join(require('../../cli/project-root').PROJECT_ROOT, 'course');
  const repoDir = options.repoDir || path.dirname(courseDir);
  const gone = (removed || []).map((p) => path.posix.normalize(p));
  if (gone.length === 0) return [];
  const { reverse } = buildRenameMap(options.batches);
  const hits = (targets) =>
    targets.filter((t) => gone.some((g) => isAtOrUnder(t, g))).length;

  const found = [];
  const note = (absolute, count) => {
    if (count === 0) return;
    found.push({
      file: posixFromDisk(path.relative(repoDir, absolute)),
      count,
    });
  };

  for (const { file, targets } of courseLinkTargets(courseDir, reverse)) {
    note(path.join(courseDir, file), hits(targets));
  }
  for (const absolute of tocFiles(repoDir)) {
    note(absolute, hits(tocTargets(fs.readFileSync(absolute, 'utf8'))));
  }
  return found;
}

/**
 * Every markdown file under `course/` with the course-relative paths its links
 * resolve to, read by `linkTargets` from where the file sits.
 *
 * The walk `findLinksTo` makes, without the counting, for a caller that needs
 * to know who links at what rather than how often: `planAssetCarry` in
 * `lib/convert/carry-assets.js` asks it whether anything outside a moved item
 * still uses a binary. TOC files are not included, since they name items and
 * never a file under `_files/`.
 *
 * @param {string} courseDir - Absolute path of `course/`.
 * @param {(p: string) => string} [reverse] - Where each file was before a
 *   command's renames, from `buildRenameMap`; its links are resolved from
 *   there. Defaults to every file being where it was.
 * @returns {Array<{file: string, targets: string[]}>} Course-relative, posix,
 *   in walk order.
 */
function courseLinkTargets(courseDir, reverse = (p) => p) {
  return markdownFiles(courseDir).map((file) => {
    const raw = fs.readFileSync(path.join(courseDir, file), 'utf8');
    const { body, data } = splitFrontmatter(raw);
    return { file, targets: linkTargets(body, data, reverse(file)) };
  });
}

/** The TOC files that exist: `exports/toc.md`, then the study-pack recipes. */
function tocFiles(repoDir) {
  const out = [];
  const main = path.join(repoDir, 'exports', 'toc.md');
  if (fs.existsSync(main)) out.push(main);
  const packs = path.join(repoDir, 'sources', 'study-packs');
  let names;
  try {
    names = fs.readdirSync(packs);
  } catch {
    // No sources/study-packs/ in this course: nothing to relink there.
    names = [];
  }
  for (const name of names.sort()) {
    if (name.endsWith('.toc.md')) out.push(path.join(packs, name));
  }
  return out;
}

module.exports = {
  courseLinkTargets,
  courseRelativeBatches,
  courseRelativePath,
  findLinksTo,
  insideCourse,
  markdownFiles,
  relinkCourse,
};
