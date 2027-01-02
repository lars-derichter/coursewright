const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const {
  scanCourse,
  isInternal,
  isSitePage,
  pagesBesideItems,
} = require('../convert/course-scanner');
const { listModules, listModuleItems } = require('../canvas/modules');
const { listPages, getPage } = require('../canvas/pages');
const { listAssignments, getAssignment } = require('../canvas/assignments');
const { listDiscussions, getDiscussion } = require('../canvas/discussions');
const { CanvasApiError, get } = require('../canvas/client');
const { shortReason } = require('../canvas/problems');
const { loadCourseConfig } = require('../config/course-config');
const { allItems } = require('./state');
const { markupIn } = require('./losses');
const { backslashNames } = require('../paths/backslash-name');
const { fileRefOnDisk, fileRefUnderCourse } = require('../paths/file-ref');
const { toPosixPath } = require('../paths/posix');
const {
  REFERENCE_TYPES,
  canvasFingerprint,
  canvasMarkdown,
  canvasTimestamp,
  isIncompleteHash,
  legacyFileFingerprint,
  needsContentFetch,
  hashItemText,
  normaliseBoolean,
  BODY_FIELDS,
} = require('./fingerprint');
const { hashAssetFile, hashText } = require('../project/hash');
const { readPublishState } = require('../project/category-file');
const { publishedValue } = require('../project/publish-state');
const { createVisibility } = require('../project/visibility');
const { firstIds } = require('../project/earlier-ids');
const { parseFrontmatter } = require('../convert/frontmatter');
const {
  canvasFileIdsIn,
  settleFileAddresses,
  extractFileReferences,
} = require('../convert/link-resolver');
const { filesShownOn } = require('../convert/shown-files');
const { instanceOriginOf } = require('../project/sync-file');
const { assetStatus } = require('../paths/contain');
const { openable } = require('../paths/disk-names');
const { nameIn } = require('../paths/unicode-form');
const { toFileName, toFolderName } = require('../../cli/naming');
const { messageOf, visible } = require('../visible-text');

/**
 * Turn the world into the three plain-data inputs `lib/sync/plan.js` takes.
 *
 * Every file read and every Canvas request a sync makes happens here, and that
 * split is the whole reason the planner can be a pure function: the expensive,
 * unmockable half is one module with two entry points, and the decision half
 * has no idea either side exists. It also means the request budget of a run is
 * decided in one place rather than emerging from a call graph — which is what
 * went wrong before, when push fetched a page body per item and pull fetched
 * every module twice.
 *
 * The two halves:
 *
 * - `gatherLocal` scans `course/` and fingerprints what it finds.
 * - `gatherCanvas` reads the course's modules and items and fingerprints those,
 *   fetching only what a fingerprint genuinely needs — see `needsContentFetch`
 *   in `lib/sync/fingerprint.js` and the page pre-filter below.
 *
 * `gitDirtyPaths` is the third: one `git status` for the run, so the planner
 * can be told which local files hold work that exists nowhere else.
 */

/** Canvas's module item types, in this project's vocabulary. */
const CANVAS_TYPES = {
  Page: 'page',
  Assignment: 'assignment',
  Discussion: 'discussion',
  Quiz: 'quiz',
  SubHeader: 'sub_header',
  ExternalUrl: 'external_url',
  ExternalTool: 'external_tool',
  File: 'file',
};

// ---------------------------------------------------------------------------
// The git guard
// ---------------------------------------------------------------------------

/**
 * How much stdout one git call may produce before Node refuses to read it.
 *
 * `execFileSync` caps this at 1 MB unless told otherwise, and the cap is a
 * throw rather than a truncation, so it lands in the catch below and the run
 * degrades to "everything is dirty" — safe, and useless: nothing local is
 * written for the rest of the run and the reason given is `spawnSync git
 * ENOBUFS`.
 *
 * One `--porcelain -z` entry costs its path plus four bytes, two status
 * characters and a space and the NUL, and this repository's `node_modules`
 * averages 63 bytes an entry across its 41,747 files. So the default is
 * exceeded by 2.5 MB the first time a checkout stops ignoring an `npm install`
 * — a lost `.gitignore` line, a course tree unpacked inside another
 * repository, `--untracked-files=all` doing exactly what it is asked. That is
 * an ordinary accident, not a pathological tree, and it should not be what
 * decides whether a pull may write.
 *
 * A million paths at that size is the ceiling set here instead. It is finite
 * on purpose: past some size the honest answer really is that this tree cannot
 * be checked file by file, and degrading to the blanket guard beats building a
 * string big enough to take the process down with it.
 */
const GIT_MAX_BUFFER = 1_000_000 * 64;

/** Run one git command and hand back its stdout. Throws when git does. */
function runGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: GIT_MAX_BUFFER,
  });
}

/**
 * What an operating system or its file manager drops into a folder it has
 * shown. A course ignores these files, and nothing is lost with them.
 */
const SYSTEM_FILE =
  /^(\.DS_Store|\._.*|\.localized|\.directory|(eh)?thumbs\.db|desktop\.ini)$/i;

/**
 * Every file under a folder, as absolute paths. Only for a repository nested in
 * the course, which git names by its folder alone.
 */
function filesBelow(folder) {
  let entries;
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    if (entry.name === '.git') return [];
    const absolute = path.join(folder, entry.name);
    return entry.isDirectory() ? filesBelow(absolute) : [absolute];
  });
}

/** Every directory on the way to a path, so a folder inherits its files' state. */
function ancestorsOf(itemPath) {
  const parts = itemPath.split('/');
  const out = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join('/'));
  return out;
}

/**
 * The course-relative paths git holds uncommitted work for, in one call.
 *
 * Git is the undo for this whole system: a sync that writes the Canvas version
 * over a local file destroys the only copy of whatever was in it, unless git
 * has a copy. So every write into the working tree is gated on this, and the
 * planner refuses one for a file that is listed here.
 *
 * **Untracked counts as dirty**, and it is the case that matters most: a file
 * git has never seen has no copy anywhere, so overwriting it is worse than
 * overwriting a modified one, not better.
 *
 * **Ignored counts as dirty too**, for the same reason: a lecture video kept
 * out of git for its size is the file with no second copy. `git status` leaves
 * ignored files out unless asked, so they are asked for, and only under
 * `course/`, because the rest of a project ignores all of `node_modules/`. The
 * files an operating system drops everywhere (`SYSTEM_FILE`) are left out when
 * ignored: one `.DS_Store` would otherwise keep a module folder from ever being
 * pruned.
 *
 * **Outside a repository, or when git cannot be run, everything is dirty.**
 * Refusing to overwrite is the only safe reading of "I cannot tell", and the
 * caller says so once rather than per file — a sync in a directory that is not
 * a git checkout still reconciles Canvas, it just never writes locally.
 *
 * One `git status` for the whole run. Shelling out per file would be both
 * slower than the sync itself and wrong: the answer has to describe one instant.
 *
 * @param {object} [options]
 * @param {string} options.courseDir - Absolute path of `course/`.
 * @param {string} [options.cwd]     - Where git runs; the project root.
 * @param {Function} [options.run]   - Injection point for tests: `(args, cwd)`.
 * @returns {{available: boolean, paths: Set<string>, files: Set<string>,
 *   ignored: Set<string>, reason: string|null}} `paths` holds every dirty path relative to
 *   `courseDir`, POSIX, plus every directory that contains one — so a subfolder
 *   that became a text header can be asked the same question as a file.
 *   `files` holds the same answer without the ancestors: exactly what git
 *   named, and therefore the only one of the two that can be counted. It is
 *   kept rather than derived back out of `paths` by taking the leaves, because
 *   that derivation is only correct for what `--untracked-files=all` happens to
 *   emit today — a porcelain entry that is itself a directory would read as an
 *   ancestor and vanish from the count. `ignored` is the part of `paths` that is
 *   there for ignored files alone, which a commit does not settle.
 */
function gitDirtyPaths({ courseDir, cwd = null, run = runGit } = {}) {
  const where = cwd || path.dirname(courseDir);
  const unavailable = (reason) => ({
    available: false,
    paths: new Set(),
    files: new Set(),
    ignored: new Set(),
    reason,
  });

  // Where `where` is inside the repository is git's to say, never worked out
  // by comparing its root with ours: git spells the root its own way, through
  // every symlink and, on Windows, with the long name of a folder this process
  // knows by its short one (`RUNNER~1`). A prefix computed across the two
  // spellings matches no path at all, and then nothing is dirty.
  let root;
  let inRepository;
  try {
    [root = '', inRepository = ''] = String(
      run(['rev-parse', '--show-toplevel', '--show-prefix'], where),
    )
      .split('\n')
      .map((line) => line.trim());
  } catch (err) {
    return unavailable(
      `git could not be run in ${where} (${firstLine(err.message)})`,
    );
  }
  if (!root) return unavailable(`${where} is not inside a git repository`);

  let output;
  try {
    output = String(
      run(
        [
          'status',
          '--porcelain',
          '-z',
          '--untracked-files=all',
          '--ignored',
          '--',
          toPosixPath(path.relative(where, courseDir)) || '.',
        ],
        where,
      ),
    );
  } catch (err) {
    // Node spells an overrun buffer `spawnSync git ENOBUFS`, which reads as
    // git having broken rather than as the tree being too big to list. The
    // answer is the same either way — nothing here can be proved safe to
    // overwrite — but only one of the two tells the reader what to go and
    // look at.
    return unavailable(
      err.code === 'ENOBUFS'
        ? `git status listed more than ${GIT_MAX_BUFFER / 1_000_000} MB of ` +
            `paths in ${where}, which is more than this run can read at once`
        : `git status failed (${firstLine(err.message)})`,
    );
  }

  // Porcelain paths are relative to the repository root, whatever git was run
  // from; the course lives somewhere under it.
  const prefix = path.posix
    .join(inRepository, toPosixPath(path.relative(where, courseDir)))
    .replace(/^\.$|\/$/g, '');
  const paths = new Set();
  const files = new Set();
  const ignored = new Set();
  const uncommitted = new Set();
  const add = (repoPath, isIgnored = false) => {
    // A folder is a repository of its own, and what it holds is in no commit of
    // this one.
    if (repoPath.endsWith('/')) {
      for (const file of filesBelow(path.join(root, repoPath))) {
        add(toPosixPath(path.relative(root, file)), isIgnored);
      }
      return;
    }
    let relative;
    if (prefix === '') relative = repoPath;
    else if (repoPath.startsWith(`${prefix}/`))
      relative = repoPath.slice(prefix.length + 1);
    else return;
    if (!relative) return;
    if (isIgnored && SYSTEM_FILE.test(path.posix.basename(relative))) return;
    files.add(relative);
    for (const covered of [relative, ...ancestorsOf(relative)]) {
      paths.add(covered);
      (isIgnored ? ignored : uncommitted).add(covered);
    }
  };

  const entries = String(output)
    .split('\0')
    .filter((entry) => entry.length > 0);
  for (let i = 0; i < entries.length; i++) {
    const status = entries[i].slice(0, 2);
    add(entries[i].slice(3), status === '!!');
    // A rename or a copy names two paths, the destination first. Both sides
    // are uncommitted work, so both are protected.
    if (status[0] === 'R' || status[0] === 'C') {
      i += 1;
      if (entries[i]) add(entries[i]);
    }
  }

  for (const covered of uncommitted) ignored.delete(covered);
  return { available: true, paths, files, ignored, reason: null };
}

/** The first line of an error message, which is the part worth quoting. */
function firstLine(message) {
  return String(message || '')
    .split('\n')[0]
    .trim();
}

// ---------------------------------------------------------------------------
// The local side
// ---------------------------------------------------------------------------

/**
 * The `local_hash` of a markdown item, and of the binary behind it when it is a
 * `file` wrapper.
 *
 * A wrapper is a stub: `canvas_type: file` plus a `file_ref` naming a binary,
 * usually in the module's `_files/`. What a push sends Canvas is that binary
 * and never the stub (`writeFileContent` in `lib/sync/apply.js`), so a
 * fingerprint over the stub alone answers a question nobody asked. Replace last
 * year's PDF with this year's and the wrapper is byte-identical: the item reads
 * as unchanged, the run reports nothing, and students go on downloading last
 * year's.
 *
 * **The two halves are hashed apart and only then together**, because they are
 * not the same kind of thing. `hashText` strips a BOM and normalises line
 * endings, which is right for a file an author types and destructive for a PDF
 * — rewriting an 0x0d inside one produces a fingerprint no file on disk has.
 * `hashAssetFile` looks at the bytes to tell which it has. Combining the two
 * digests keeps each half under the rule that fits it, which is the whole
 * reason `lib/project/hash.js` keeps those two functions separate.
 *
 * **No path reaches the hash, only content.** Rename detection pairs a vanished
 * path with a new one by `local_hash` (`lib/sync/rename-detect.js`), so a
 * wrapper renumbered in place — or carried into another module along with its
 * `_files/` — has to hash exactly as it did before, or a re-key reads as a
 * delete plus a create.
 *
 * Every other markdown item hashes as it always has, `file_ref` written on a
 * type that is not `file` included. The gate is narrow on purpose: widening it
 * would move the fingerprint of items this defect never touched, and every one
 * of them would read as changed on the next run.
 *
 * @param {string} text - The item's contents, which the caller already holds.
 * @param {string} absolutePath - Where the item sits, so `file_ref` resolves
 *   against its own directory the way `writeFileContent` resolves it.
 * @param {object} [options]
 * @param {string} [options.binaryHash] - The binary's hash, when the caller
 *   holds the bytes already: a push records the bytes it uploaded, not a
 *   second read of a file that may have changed since.
 * @param {(text: string) => string} [options.textHash] - Another hash for the
 *   text than the live one, for `EARLIER_HASHES`.
 * @param {(file: string) => string} [options.hashFile] - What hashes the binary.
 * @returns {string} sha256 hex.
 * @throws {Error} When `file_ref` names a binary that cannot be read. Both
 *   callers catch it and neither fails the run: `gatherLocal` records no hash
 *   and warns, which reads as "unchanged locally", and `localHashOf` in
 *   `lib/sync/apply.js` leaves the previous row alone. Whether the reference is
 *   honourable at all is `npx coursewright validate`'s question, and it already
 *   errors on a missing `file_ref` and on one that names nothing.
 */
function fileItemHash(
  text,
  absolutePath,
  { binaryHash: known, textHash = hashItemText, hashFile = hashAssetFile } = {},
) {
  let data = {};
  try {
    data = parseFrontmatter(text).data || {};
  } catch {
    // Frontmatter that will not parse is the runner's to refuse. Here it means only that there is no `file_ref` to
    // follow, and the text is still a perfectly good fingerprint of the text.
  }
  if (data.canvas_type !== 'file' || !data.file_ref) return textHash(text);
  if (known != null) return hashText(`file_item\n${textHash(text)}\n${known}`);

  const binary = fileRefOnDisk(absolutePath, data.file_ref);
  let binaryHash;
  try {
    binaryHash = hashFile(binary);
  } catch (err) {
    // Rethrown rather than swallowed, and worded so the caller's own "could not
    // read <item>" line does not blame the wrapper, which read perfectly well.
    throw new Error(
      `its file_ref names ${visible(data.file_ref)}, which could not be read ` +
        `(${firstLine(messageOf(err))}). \`npx coursewright validate\` names the file ` +
        'items pointing at nothing.',
      { cause: err },
    );
  }
  return hashText(`file_item\n${textHash(text)}\n${binaryHash}`);
}

/**
 * The `local_hash` of one item path: text for markdown, `hashAssetFile` for
 * anything else.
 *
 * A non-markdown item is a file the author dropped into a module, often a
 * binary, and text hashing would run its bytes through line-ending
 * normalisation — which rewrites 0x0d inside a PNG and yields a fingerprint for
 * a file that does not exist. Choosing by extension keeps the two apart, and it is the same rule the
 * executor applies after a write, so the two always agree.
 *
 * Markdown goes through `fileItemHash`, which is that same rule one level
 * further in: a wrapper is text that stands for bytes, so it is fingerprinted
 * as both.
 *
 * @param {string} absolutePath
 * @param {string} itemPath - Repo-relative, POSIX; only its extension is read.
 * @param {(file: string) => string} [hashFile] - What hashes a binary.
 * @returns {string} sha256 hex.
 */
function localFileHash(absolutePath, itemPath, hashFile = hashAssetFile) {
  if (!itemPath.endsWith('.md')) return hashFile(absolutePath);
  const text = fs.readFileSync(absolutePath, 'utf8');
  return fileItemHash(text, absolutePath, { hashFile });
}

/**
 * The `local_hash` of a text header, which has no file to hash.
 *
 * A subfolder becomes a Canvas text header, and the only things this tool
 * manages about one are its title and its indent — exactly what
 * `canvasFingerprint` hashes for a `sub_header`. So the local fingerprint is
 * built from the same two values. Without it a header would read as "never
 * changed locally" and a relabelled subfolder would never reach Canvas.
 *
 * It is deliberately not the Canvas payload's hash: the two are compared
 * against their own stored baselines and never against each other, so nothing
 * requires them to be equal, and building it separately keeps that true.
 *
 * @param {{title: string, indent: number}} header
 * @returns {string} sha256 hex.
 */
function subHeaderHash({ title, indent = 0 } = {}) {
  return hashText(`sub_header\n${title == null ? '' : title}\n${indent}`);
}

/**
 * The `published` key of a markdown item: true, false, null when it has none,
 * and undefined when the frontmatter does not parse, which says nothing.
 */
function publishedIn(text) {
  try {
    return publishedValue(parseFrontmatter(text).data);
  } catch {
    return undefined;
  }
}

/**
 * Upgrade code that knows what an earlier release would have hashed an item to,
 * for a row that release wrote: `canvas(sources, canvasType)` gives those of an
 * object on Canvas, `textHash(text)` the one of a file's text.
 */
const EARLIER_HASHES = [];
EARLIER_HASHES.push(require('./legacy-published-hash'));

/** What an earlier release would have recorded as an item's `local_hash`. */
function earlierLocalHashes(text, absolutePath, current, hashFile) {
  return EARLIER_HASHES.map(({ textHash }) => {
    try {
      return textHash(text) === hashItemText(text)
        ? null
        : fileItemHash(text, absolutePath, { textHash, hashFile });
    } catch {
      return null;
    }
  }).filter((hash) => hash !== null && hash !== current);
}

/** The same for an item on Canvas, by the two fingerprints it has there. */
function earlierCanvasHashes(sources, canvasType) {
  const all = EARLIER_HASHES.map((earlier) =>
    earlier.canvas(sources, canvasType),
  );
  return {
    canvas: all.flatMap((hashes) => hashes.canvas),
    markdown: all.flatMap((hashes) => hashes.markdown),
  };
}

/** The mtime of a path in milliseconds, or null when it cannot be read. */
function mtimeOf(absolutePath) {
  try {
    return fs.statSync(absolutePath).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * A module's items in Canvas order: each text header followed by the items
 * indented under it, exactly as `flattenItems` arranges them for a push.
 */
function flattenScannedItems(items) {
  const flat = [];
  for (const entry of items || []) {
    if (entry.type === 'subheader') {
      flat.push({ header: true, entry });
      for (const child of entry.items || [])
        flat.push({ header: false, entry: child });
    } else {
      flat.push({ header: false, entry });
    }
  }
  return flat;
}

/**
 * The name a file wears while `reorderLocalModule` is moving it.
 *
 * A reorder routinely swaps two files into each other's slots, so each one is
 * parked under a temporary name before any of them lands. The original basename
 * is part of that name on purpose: a process killed outright between the two
 * halves leaves the file parked, and the basename is the only thing that can
 * tell a later run what it was called. Within one directory the basenames of
 * the files being moved are distinct — they are existing paths in that
 * directory — so the temporary name is unambiguous.
 *
 * Defined here rather than in `lib/sync/apply.js` because the reader of the
 * name is `recoverOrderTemps` below, and the writer must not be the one that
 * decides what recovery is looking for.
 */
const ORDER_TEMP_PREFIX = '__cw_order_';

/** The directories under `course/` a parked file can be sitting in. */
function reorderableDirs(courseDir) {
  const dirs = [];
  const children = (dir) => {
    try {
      return fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !isInternal(entry.name))
        .map((entry) => path.join(dir, entry.name));
    } catch {
      return [];
    }
  };
  // Module folders, and the one level of subfolders this tool supports. Nothing
  // deeper can hold a parked file, because nothing deeper is reordered.
  for (const moduleDir of children(courseDir)) {
    dirs.push(moduleDir);
    for (const subDir of children(moduleDir)) dirs.push(subDir);
  }
  return dirs;
}

/**
 * Whether the contents of a file can say that it is the file of a row that has
 * none. A row that recorded a hash can be about any file there, whatever it is
 * called now: a page hashes as its text and any other file as its bytes, and
 * those two meet for a page that got another extension on its way down. A row
 * without a hash is found by its name alone, and under that name the contents
 * tell whether the file is another row's. A text header has no contents.
 *
 * @param {Array<{itemPath: string, row: object}>} missing
 * @returns {(itemPath: string) => boolean}
 */
function mayBeMissing(missing) {
  const files = missing.filter(({ row }) => row?.canvas_type !== 'sub_header');
  if (files.some(({ row }) => row?.local_hash != null)) return () => true;
  const names = new Set(files.map(({ itemPath }) => path.basename(itemPath)));
  return (itemPath) => names.has(path.basename(itemPath));
}

/**
 * The folders the scanner skips for being nested too deep, each with the files
 * in it at any depth, so that a file moved into one is not taken for deleted.
 *
 * Only while a row of the state has no file, which is the one question they
 * answer, and with a hash only for a file such a row can be about
 * (`mayBeMissing`): a row can lack its file for good, after a delete nobody
 * pruned, and such a folder may be a whole code project. A `node_modules/` in
 * it is not walked, since npm writes it and nobody keeps a page there: that is
 * where the files of such a project are, and a file moved into one is the one
 * thing this no longer finds.
 *
 * @returns {Array<{path: string, files: Array<{path: string,
 *   hash: string|null}>}>} Paths under `course/`. A hash is null for a file
 *   that could not be hashed, which leaves its name to go by, and for one that
 *   no row can be about.
 */
function skippedFolders(courseDir, modules, base) {
  let worthHashing = () => true;
  if (base) {
    const present = new Set(
      modules.flatMap((mod) => mod.items.map((item) => item.itemPath)),
    );
    const missing = Object.values(base.modules || {})
      .flatMap((mod) => Object.entries((mod && mod.items) || {}))
      .map(([itemPath, row]) => ({ itemPath: toPosixPath(itemPath), row }))
      .filter(({ itemPath }) => !present.has(itemPath));
    if (missing.length === 0) return [];
    worthHashing = mayBeMissing(missing);
  }

  const entriesOf = (relative) => {
    try {
      // In the order of the names, which no two disks agree on otherwise: of
      // several files that can be a row's, the planner names the first.
      return fs
        .readdirSync(path.join(courseDir, relative), { withFileTypes: true })
        .filter(({ name }) => !isInternal(name) && name !== 'node_modules')
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    } catch {
      return [];
    }
  };
  const filesUnder = (relative) =>
    entriesOf(relative).flatMap((entry) => {
      const itemPath = `${relative}/${entry.name}`;
      if (entry.isDirectory()) return filesUnder(itemPath);
      if (!entry.isFile()) return [];
      let hash = null;
      if (!worthHashing(itemPath)) return [{ path: itemPath, hash }];
      try {
        hash = localFileHash(path.join(courseDir, itemPath), itemPath);
      } catch {
        // A wrapper whose binary did not move along, or an unreadable file.
      }
      return [{ path: itemPath, hash }];
    });

  return modules.flatMap((mod) =>
    mod.items
      .filter((item) => item.canvasType === 'sub_header')
      .flatMap(({ itemPath }) =>
        entriesOf(itemPath)
          .filter((entry) => entry.isDirectory())
          .map((entry) => {
            const folder = `${itemPath}/${entry.name}`;
            return { path: folder, files: filesUnder(folder) };
          }),
      ),
  );
}

/**
 * Internal names a module folder may lose with the module: its pages' assets,
 * its label, and the marker that keeps an empty folder in git.
 */
const GOES_WITH_MODULE = /^(?:_files|_category_\.(?:json|ya?ml)|\.gitkeep)$/;

/** Whether a folder holds a file somebody put there, at any depth. */
function holdsFile(folder) {
  let entries;
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    // It cannot be read, so nobody can say that it is empty.
    return true;
  }
  return entries.some((entry) =>
    entry.isDirectory()
      ? holdsFile(path.join(folder, entry.name))
      : !SYSTEM_FILE.test(entry.name) && entry.name !== '.gitkeep',
  );
}

/**
 * The first file a subfolder would lose that is not its pages' own, as a path
 * relative to it, or null. The rule is the module's above, for the executor,
 * which looks into a subfolder before it deletes one: `_files/`, the label and
 * what a system drops go with the folder, and every other name stays, a
 * `_draft-notes.md` as much as a page written since the plan.
 */
function firstFileIn(folder, below = false) {
  let entries;
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  for (const entry of entries) {
    const { name } = entry;
    if (SYSTEM_FILE.test(name)) continue;
    if (below ? name === '.gitkeep' : GOES_WITH_MODULE.test(name)) continue;
    if (!entry.isDirectory()) return name;
    const nested = firstFileIn(path.join(folder, name), true);
    if (nested != null) return path.join(name, nested);
  }
  return null;
}

/**
 * What a module folder holds that no sync reads, so that Canvas never had it: a
 * folder nested too deep, a name kept out of every output (`_draft-notes.md`,
 * `_drafts/`), a page of the website only (`03-tabs.mdx`), and what is neither
 * a file nor a folder. Each is named once,
 * a folder with a slash behind it.
 *
 * Asked of every module at every run, because whether one is about to be
 * deleted is not known before Canvas is read. It costs a listing of the module
 * and its subfolders, and of a folder found there only up to its first file.
 *
 * @returns {string[]} Paths under `course/`.
 */
function localOnlyIn(courseDir, moduleFolder) {
  const found = [];
  const look = (relative, deepest) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(courseDir, relative), {
        withFileTypes: true,
      });
    } catch {
      return;
    }
    for (const entry of entries) {
      const { name } = entry;
      if (GOES_WITH_MODULE.test(name) || SYSTEM_FILE.test(name)) continue;
      const itemPath = `${relative}/${name}`;
      if (!entry.isDirectory()) {
        if (isInternal(name) || isSitePage(name) || !entry.isFile()) {
          found.push(itemPath);
        }
      } else if (!isInternal(name) && !deepest) {
        look(itemPath, true);
      } else if (holdsFile(path.join(courseDir, itemPath))) {
        found.push(`${itemPath}/`);
      }
    }
  };
  look(moduleFolder, false);
  return found.sort();
}

/**
 * Put back anything a killed reorder left parked, before the tree is scanned.
 *
 * `reorderLocalModule` unwinds its own parking when a rename throws, but a
 * process that never gets to run any unwind — SIGKILL, a closed laptop, a
 * crash — leaves files sitting under `__cw_order_*`. `scanCourse` skips every
 * `_`-prefixed name, so the next run would read those items as **locally
 * deleted**, and `push --prune-canvas` would offer to delete the Canvas objects
 * behind them. The failure does not stay local, which is why recovery runs
 * before the scan rather than inside the reorder: by the time a reorder runs,
 * the plan has already been built from a tree with the files missing.
 *
 * It runs in all three directions, push included. Push's invariant is that it
 * does not write the author's content; putting a file this tool moved seconds
 * ago back under the name it already had is not that, and leaving it parked is
 * what ends in deleted Canvas objects.
 *
 * **Nothing here deletes.** A parked file whose original name is occupied is
 * left exactly where it is and named in a warning: deleting it is how a
 * recoverable interruption turns into lost work.
 *
 * **A run that writes nothing does not rename either.** `status` and every
 * `--dry-run` promise to leave the tree as they found it, and a rename is a
 * write, so under `{ recover: false }` each parked file is reported and left
 * where it is, counted as parked so the reference set stays fenced. The item
 * reads as missing to that preview, and the warning says so, because the next
 * run that writes puts it back before it plans anything.
 *
 * @param {string} courseDir - Absolute path of `course/`.
 * @param {object} [options]
 * @param {boolean} [options.recover] - Rename parked files back. Default true.
 * @returns {{warnings: string[], parked: number}} One warning line per file
 *   recovered and per file that could not be, and how many are still parked.
 *   The count is what tells `gatherLocal` its scan is missing an item: a file
 *   left under `__cw_order_*` is invisible to `scanCourse`, so whatever that
 *   item embedded is missing from the run's reference set too.
 */
function recoverOrderTemps(courseDir, { recover = true } = {}) {
  const warnings = [];
  let parked = 0;
  for (const dir of reorderableDirs(courseDir)) {
    let entries;
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.startsWith(ORDER_TEMP_PREFIX)) continue;
      const original = entry.slice(ORDER_TEMP_PREFIX.length);
      if (original === '') continue;
      const shown = toPosixPath(
        path.relative(courseDir, path.join(dir, entry)),
      );
      const target = toPosixPath(
        path.relative(courseDir, path.join(dir, original)),
      );
      if (fs.existsSync(path.join(dir, original))) {
        parked += 1;
        warnings.push(
          `${shown} is left over from an interrupted renumbering, and ` +
            `${target} is occupied, so it was not put back. Nothing was ` +
            'deleted: move or remove one of the two by hand.',
        );
        continue;
      }
      if (!recover) {
        parked += 1;
        warnings.push(
          `${shown} is left over from an interrupted renumbering. This run ` +
            'writes nothing, so it was left where it is, and what it reports ' +
            `about ${target} reads that item as missing. The next sync, push ` +
            `or pull that writes puts it back as ${target} first.`,
        );
        continue;
      }
      try {
        fs.renameSync(path.join(dir, entry), path.join(dir, original));
        warnings.push(
          `Recovered ${target} from ${shown}: an earlier run was interrupted ` +
            'while renumbering this module.',
        );
      } catch (err) {
        parked += 1;
        warnings.push(
          `${shown} is left over from an interrupted renumbering and could ` +
            `not be put back as ${target}: ${firstLine(messageOf(err))}. Nothing ` +
            'was deleted: rename it by hand.',
        );
      }
    }
  }
  return { warnings, parked };
}

/**
 * Every binary the whole course embeds, what each one currently hashes to, and
 * whether that answer is whole.
 *
 * A `state.files` row is created by the path a markdown item points at, so the
 * only way to know a row is dead is to ask every markdown item in `course/`
 * what it points at. That question is asked here, and nowhere else, for one
 * reason: **this is the only place that reads the whole tree.** The executor
 * sees only the items a run actually wrote — an unchanged page never passes
 * through it at all — so a set built there declares every image in the course
 * unreferenced. Answering it here also means `-m` cannot narrow the set by
 * accident: the restriction is the planner's, applied to modules, and this
 * scans the tree whatever the run was scoped to.
 *
 * **It is a `Map` and not a `Set` because the same question has a second
 * answer.** The value is the binary's sha256, the thing `state.files[ref]`
 * records, so the planner can see that a file was edited in place — which no
 * item's own `local_hash` can, the page around the image being byte-identical.
 * Before that, an edited image reached Canvas only when its page happened to be
 * pushed for some other reason. One map serves both: the sweep asks whether a
 * path is in it, the push asks what it hashes to, and neither needs the
 * executor's partial view. A path is hashed once however many items embed it.
 *
 * **`complete` is the licence to act on the *set*, and it is default-deny.** It
 * is true only when every markdown item the scan found was read; a single
 * unreadable file, a `course/` that is not there, or an item still parked under
 * `__cw_order_*` and therefore invisible to the scan all make it false. Every
 * caller must treat a false — or an absent `embedded` altogether, which is what
 * a hand-built `local` in a test hands over — as "prove nothing, delete
 * nothing". Getting this wrong deletes live images out of a live course.
 *
 * **A binary that could not be hashed is a `null` value, and it does not touch
 * `complete`.** The two failures are not the same failure. `complete` answers
 * "did I see every reference in the tree", and a `![](…)` pointing at a file
 * that is not there is still a reference the tree makes — the row for it is not
 * an orphan, and folding that into `complete` would let one broken image
 * anywhere in `course/` switch the whole sweep off for good. What a missing
 * hash costs is one conclusion about one path: `null` means "conclude nothing
 * about this binary", which is exactly what `uploadEmbeddedFiles` does with it
 * too — it warns and moves on.
 *
 * `extractFileReferences` is deliberately the same extractor that created the
 * rows in the first place (`uploadEmbeddedFiles` in `lib/sync/apply.js`,
 * `downloadReferencedFiles` in `lib/sync/local-write.js`). A row can only exist
 * for a path this function can find, so the two stay symmetric: no rule about
 * what counts as a reference is written down twice.
 *
 * **`canvasFiles` is the other way a page shows a file**: the ids of the Canvas
 * files an item names by their address there (`canvasFileIdsIn`), as a pull
 * once left them in a table it kept as HTML and as an author may paste them. No
 * path says which local copy that is, so nothing is uploaded or hashed for one.
 * It only keeps the file from being taken for unused.
 *
 * **`gone` is the recorded binaries that no item references and that are not in
 * `course/` any more**, which `followMovedFiles` in `lib/sync/plan.js` looks for
 * under another path. One that is still there may have been copied.
 */
function createReferenceSet(complete) {
  return {
    refs: new Map(),
    canvasFiles: new Set(),
    gone: new Set(),
    complete,
  };
}

/** The types whose body goes to Canvas, with the files it links to and shows. */
const WITH_BODY = new Set(['page', 'assignment', 'discussion']);

/**
 * The binaries that a page students can see links to or shows, each with those
 * pages: what `unlockEmbeddedFiles` in `lib/sync/apply.js` may open on Canvas,
 * and whose lock is worth a line in the report.
 *
 * `embedded.refs` cannot say it: that set is for telling a file nothing uses
 * from one something does, and an unpublished page uses its files. Whether a
 * page is hidden is `hidesItem` in `lib/project/visibility.js`, the one rule
 * the website, the exports and `validate` go by: a page that says
 * `published: false` is, one in a module that is not published is, and in a
 * course that uses Canvas one without `published: true` is. Asked of the files
 * as the gather read them, so a page this run is about to unpublish from
 * Canvas still counts.
 *
 * @param {{modules: object[]}} local - What `gatherLocal` returned.
 * @param {string} courseDir - Absolute path of `course/`.
 * @returns {Map<string, string[]>} By the path of the binary, the pages.
 */
function shownToStudents(local, courseDir) {
  return shownByPages(local, courseDir, false);
}

/**
 * The same of the pages students cannot see: the binaries a hidden page links
 * to or shows, each with those pages. Nothing is opened for one. A file that
 * the run leaves locked where it took the unpublished file item away is named
 * with them, because the run that publishes the page reads no file.
 *
 * @param {{modules: object[]}} local - What `gatherLocal` returned.
 * @param {string} courseDir - Absolute path of `course/`.
 * @returns {Map<string, string[]>} By the path of the binary, the pages.
 */
function shownHidden(local, courseDir) {
  return shownByPages(local, courseDir, true);
}

function shownByPages(local, courseDir, hidden) {
  const { hidesItem } = createVisibility({
    projectDir: path.dirname(courseDir),
    courseDir,
  });
  const shown = new Map();
  for (const item of local.modules.flatMap((mod) => mod.items)) {
    if (!WITH_BODY.has(item.canvasType) || !item.embeds) continue;
    const hides = hidesItem(item.itemPath, { published: item.published });
    if (Boolean(hides) !== hidden) continue;
    for (const ref of item.embeds) {
      shown.set(ref, [...(shown.get(ref) || []), item.itemPath]);
    }
  }
  return shown;
}

/**
 * The files of a page that is as it was at the last sync whose address no push
 * could read when the page was sent, and that no row is for: those that only an
 * image behind a definition shows (`![plan][p]`), those whose address holds a
 * named character reference (`caf&eacute;.png`), and those that only the
 * `srcset` of an `<img>` names. Canvas drops that attribute, so nothing there
 * shows such a file either.
 *
 * Up to 2.0.0-beta.1 a push uploaded no such file and sent its address as typed.
 * So the page Canvas has is the one here, and its file goes up when the page
 * changes, as that of any page that is new or that changed. One with a row is on
 * Canvas, and counts as any other file does. Of a page that was moved by hand
 * the row can be under the path that its file had before (`followMovedFiles`).
 */
function unreadWhenSent(raw, itemPath, { files, isAsSynced, isMoved, isGone }) {
  if (!isAsSynced) return [];
  const readThen = extractFileReferences(raw, itemPath, {
    named: false,
    imageSets: false,
  });
  const nameOf = (ref) => path.posix.basename(ref).normalize();
  const hasRow = (ref) =>
    nameIn(files, ref) !== undefined ||
    (isMoved &&
      Object.keys(files).some(
        (at) => nameOf(at) === nameOf(ref) && isGone(at),
      ));
  return extractFileReferences(raw, itemPath, { references: true }).filter(
    (ref) => !readThen.includes(ref) && !hasRow(ref),
  );
}

/**
 * What a file shows (`filesShownOn`), each path as the sync state spells it. The
 * planner asks it before a prune takes a file away, and nothing else does: what
 * a page has on Canvas is `embeds`.
 */
function alsoShownOn(raw, file, base) {
  const files = base?.files ?? {};
  return filesShownOn(raw, file).map((ref) => nameIn(files, ref) ?? ref);
}

/** The binary a wrapper names, by its path under `course/`, or null. */
function wrappedBinary(raw, itemPath) {
  const { file_ref: ref } = parseFrontmatter(raw).data;
  return typeof ref === 'string' && ref !== ''
    ? fileRefUnderCourse(itemPath, ref)
    : null;
}

/**
 * The same for a markdown file that is no item, which names its file all the
 * same. Null as well where its frontmatter cannot be read: nothing syncs it, so
 * nothing has asked the author to mend it.
 */
function wrappedBy(raw, file) {
  try {
    return wrappedBinary(raw, file);
  } catch {
    return null;
  }
}

/**
 * The current bytes of one embedded binary, or `null` when they cannot be read.
 *
 * `hashAssetFile` and not `hashText`, on the rule the whole of
 * `lib/project/hash.js` is built around: a 0x0d inside a PNG is data, and
 * normalising it yields a fingerprint no uploaded file ever matches. It is the
 * same function `uploadEmbeddedFiles` hashes with, which is what lets the
 * planner's answer and the executor's be compared at all.
 *
 * The path is resolved the way the executor resolves it — `path.join` against
 * the run's own `courseDir` — so a run pointed at another tree hashes that
 * tree's files and not the working repo's.
 *
 * A path that resolves outside `course/`, as written or through a symlink, is
 * `null` too, though its bytes could be read: `uploadEmbeddedFiles` refuses to
 * publish it, so a hash here would only have the planner ask for an upload
 * that can never happen (`hasEmbeddedBinaryChanged` in `lib/sync/plan.js`).
 */
function embeddedBinaryHash(courseDir, ref, hashFile) {
  const absolute = openable(courseDir, path.join(courseDir, ref));
  if (assetStatus(courseDir, absolute) === 'outside') return null;
  try {
    return hashFile(absolute);
  } catch {
    return null;
  }
}

/**
 * Scan `course/` into the planner's `local` shape.
 *
 * A subfolder arrives as a `sub_header` item whose `itemPath` is the subfolder
 * itself — `01-introduction/theory` — because the planner keys every item by
 * path and a header is an item like any other. Give it no path and the module's
 * three ordering sequences stop lining up, which silently disables ordering
 * reconciliation for the whole module rather than failing.
 *
 * Positions are the 1-based slot in that flattened list, not the numeric
 * prefix: the prefixes restart inside a subfolder, and Canvas counts a module's
 * items straight through.
 *
 * @param {object} options
 * @param {string} options.courseDir - Absolute path of `course/`.
 * @param {{available: boolean, paths: Set<string>}} [options.gitDirty] -
 *   What `gitDirtyPaths` returned. Absent, or unavailable, marks every item and
 *   every module dirty, which refuses every local write.
 * @param {boolean} [options.recoverParked] - Put back files a killed reorder
 *   left parked (`recoverOrderTemps`). Default true; `status` and every dry run
 *   pass false, because they write nothing, a rename included.
 * @param {object} [options.base] - The sync state. With it, `skippedFolders` is
 *   read only when one of its rows has no file here, and an address on another
 *   Canvas is told from one on this course's.
 * @param {boolean} [options.prunes] - Whether the run deletes what the other
 *   side lost. Only then is a markdown file read that neither Canvas nor the
 *   website has: a folder nested too deep may be a whole code project.
 * @returns {{modules: object[], warnings: string[],
 *   unreadable: Array<{file: string, error: Error}>, skippedFolders: object[],
 *   embedded: {refs: Map<string, string|null>, canvasFiles: Set<string>,
 *   gone: Set<string>, complete: boolean},
 *   otherPages: Array<{path: string, shows: string[], onSite: boolean,
 *   wraps?: string}>, binaryHashes: Map<string, string>}} `binaryHashes` is
 *   every hash of a binary made here, by its path on this disk, for a preview
 *   (`foreseeLocks` in `lib/sync/apply.js`). With `backslashNames` nothing was
 *   read: those are names no sync can carry (`lib/paths/backslash-name.js`).
 *   `embedded` is `createReferenceSet` above: every binary the tree embeds
 *   against its current hash, the Canvas files it names by address, and whether
 *   the scan that found them saw all of it. Each item also carries `embeds`,
 *   the paths that item alone points at, or `null` when it could not be read,
 *   and `shows`, what it shows in a form that no push uploads. `otherPages` is
 *   what the markdown files that are no item show (`pagesBesideItems`), and
 *   what one names in `file_ref` (`wraps`). Each module carries `dirty` for the
 *   folder itself, which is the only thing that can speak for the files the
 *   scanner skips, and `categoryDirty` for its `_category_.json` alone, which
 *   is the only thing narrow enough to guard a write to that one file, and
 *   `localOnly`, what it holds that no sync reads.
 */
function gatherLocal({
  courseDir,
  gitDirty = null,
  recoverParked = true,
  base = null,
  prunes = false,
} = {}) {
  const warnings = [];
  const binaryHashes = new Map();
  const hashFile = (file) => {
    const hash = hashAssetFile(file);
    binaryHashes.set(path.resolve(file), hash);
    return hash;
  };
  const gitUnavailable = !gitDirty || gitDirty.available !== true;
  const dirtyPaths = (gitDirty && gitDirty.paths) || new Set();
  const isDirty = (itemPath) =>
    gitUnavailable ? true : dirtyPaths.has(itemPath);
  const ignoredPaths = (!gitUnavailable && gitDirty.ignored) || new Set();
  const isIgnored = (itemPath) => ignoredPaths.has(itemPath);

  if (!fs.existsSync(courseDir)) {
    return {
      modules: [],
      warnings: [`${courseDir} does not exist.`],
      // No tree was read, so nothing is known about what it embeds — and an
      // empty set that claimed to be whole would read as "the course embeds
      // nothing", which is a licence to delete every file in it.
      embedded: createReferenceSet(false),
      binaryHashes,
      skippedFolders: [],
    };
  }

  // Before anything is read by its path or put back: no path of such a name
  // leads anywhere, and the runner refuses the run.
  const withBackslash = backslashNames(courseDir);
  if (withBackslash.length > 0) {
    return {
      modules: [],
      warnings,
      embedded: createReferenceSet(false),
      binaryHashes,
      skippedFolders: [],
      backslashNames: withBackslash,
    };
  }

  // Before the scan, never after: a file still parked under `__cw_order_*` is
  // invisible to `scanCourse`, and an item missing from the scan is an item the
  // planner reads as locally deleted.
  const recovery = recoverOrderTemps(courseDir, { recover: recoverParked });
  warnings.push(...recovery.warnings);

  // A file still parked is an item the scan below will not see, so this run
  // cannot claim to know what the course embeds.
  const embedded = createReferenceSet(recovery.parked === 0);
  const origin = instanceOriginOf(base?.canvas_base_url);
  const syncedHashes = new Set(
    [...allItems(base || {})].map(({ entry }) => entry?.local_hash),
  );

  // The runner refuses a file in the scope of the run and warns about one
  // outside it.
  const unreadable = [];
  const onUnreadable = (problem) => unreadable.push(problem);
  const modules = scanCourse(courseDir, { onUnreadable }).map((mod) => {
    const items = [];
    const categories = new Map();
    // What a folder's `_category_.json` says about publishing, or null when it
    // cannot be read: then nothing is known of the header it is, nor of the
    // files without a wrapper in it, and `published` stays undefined for them.
    const categoryOf = (folder) => {
      if (!categories.has(folder)) {
        categories.set(folder, readPublishState(path.join(courseDir, folder)));
      }
      return categories.get(folder);
    };
    // Whether a file without a wrapper is published. Its folder's list says so,
    // but for a file the sync state does not know at this path in a folder
    // whose list names one that is not there: that is what a file renamed by
    // hand looks like, and calling it published would put it in front of
    // students. Unknown then, and the warning says how to settle it.
    const droppedFilePublished = (itemPath) => {
      const folder = path.posix.dirname(itemPath);
      const category = categoryOf(folder);
      if (!category) return undefined;
      const { unpublishedFiles: names } = category;
      if (names.has(path.posix.basename(itemPath))) return false;
      if (base?.modules?.[mod.folderName]?.items?.[itemPath]) return true;
      const gone = [...names].filter(
        (name) => !fs.existsSync(path.join(courseDir, folder, name)),
      );
      if (gone.length === 0) return true;
      warnings.push(
        `${folder}/_category_.json lists ${gone.join(', ')} under ` +
          'unpublished_files, and there is no such file. If that is ' +
          `${path.posix.basename(itemPath)} under its old name, name it there ` +
          'instead; if not, take the old name out. Until then nothing is ' +
          `decided about whether ${itemPath} is published.`,
      );
      return undefined;
    };
    flattenScannedItems(mod.items).forEach(({ header, entry }, index) => {
      const position = index + 1;

      if (header) {
        const itemPath = `${mod.folderName}/${entry.folderName}`;
        const absolute = path.join(courseDir, itemPath);
        // `_category_.json` is where a header's title actually lives, so its
        // mtime is the one that moves when the header is relabelled; the
        // directory's does not.
        const category = path.join(absolute, '_category_.json');
        items.push({
          itemPath,
          title: entry.title,
          canvasType: 'sub_header',
          indent: entry.indent || 0,
          position,
          published: categoryOf(itemPath)?.published,
          localHash: subHeaderHash(entry),
          localMtimeMs: fs.existsSync(category)
            ? mtimeOf(category)
            : mtimeOf(absolute),
          dirty: isDirty(itemPath),
          ignored: isIgnored(itemPath),
        });
        return;
      }

      const itemPath = toPosixPath(entry.relativePath);
      const absolute = path.join(courseDir, itemPath);
      let localHash = null;
      try {
        localHash = localFileHash(absolute, itemPath, hashFile);
      } catch (err) {
        // An unreadable file reads as "unchanged locally", which leaves it
        // alone rather than pushing an empty item over the Canvas copy.
        warnings.push(
          `Could not read ${itemPath}: ${firstLine(messageOf(err))}`,
        );
      }

      // Read again rather than reusing whatever the hash read, because the two
      // do not fail together: a `file` wrapper whose `file_ref` names a missing
      // binary throws above while the wrapper itself reads perfectly, and its
      // own references still count. Only markdown embeds anything — a bare
      // binary dropped into a module is a reference, never a referrer.
      //
      // `embeds` stays null unless the read succeeded, and that silence is the
      // per-item half of `complete`: an item nobody could read is an item this
      // run knows nothing about, so the planner must conclude nothing about the
      // images behind it either.
      let embeds = null;
      let shows = [];
      let markup = [];
      let published;
      let earlierHashes = [];
      let binaryPath = entry.canvasType === 'file' ? itemPath : null;
      if (itemPath.endsWith('.md')) {
        try {
          const raw = fs.readFileSync(absolute, 'utf8');
          published = publishedIn(raw);
          markup = markupIn(raw);
          if (binaryPath) binaryPath = wrappedBinary(raw, itemPath);
          earlierHashes = earlierLocalHashes(
            raw,
            absolute,
            localHash,
            hashFile,
          );
          for (const id of canvasFileIdsIn(raw, { origin })) {
            embedded.canvasFiles.add(id);
          }
          const files = base?.files ?? {};
          // Without a file that a `<source srcset>` alone names and that no
          // row is for: a push sent that address as typed before it resolved
          // one, so the page Canvas has is the one here, and the file goes up
          // when the page changes. A row under another folder may be its own,
          // of a page that was moved by hand (`followMovedFiles`), so a name
          // decides and no path. A file too many sends its page once more; one
          // too few would leave its row to a prune.
          //
          // An image that takes its address from a definition was sent as typed
          // as well, and so were an address with a named character reference
          // and one in the `srcset` of an `<img>` (`unreadWhenSent`).
          const sent = extractFileReferences(raw, itemPath, {
            sources: false,
            references: true,
          });
          const rowFor = (ref) =>
            Object.keys(files).some(
              (at) =>
                path.posix.basename(at).normalize() ===
                path.posix.basename(ref).normalize(),
            );
          const sentAsTyped = unreadWhenSent(raw, itemPath, {
            files,
            isAsSynced: [localHash, ...earlierHashes].some((hash) =>
              syncedHashes.has(hash),
            ),
            isMoved: !base?.modules?.[mod.folderName]?.items?.[itemPath],
            isGone: (at) => !fs.existsSync(path.join(courseDir, at)),
          });
          embeds = extractFileReferences(raw, itemPath, { references: true })
            .filter((ref) => sent.includes(ref) || rowFor(ref))
            .filter((ref) => !sentAsTyped.includes(ref))
            .map((ref) => nameIn(files, ref) ?? ref);
          for (const ref of embeds) {
            if (embedded.refs.has(ref)) continue;
            embedded.refs.set(
              ref,
              embeddedBinaryHash(courseDir, ref, hashFile),
            );
          }
          shows = alsoShownOn(raw, itemPath, base).filter(
            (ref) => !embeds.includes(ref),
          );
        } catch {
          // No second warning: the hash above has already named this file, or
          // it appeared and vanished mid-scan. What the run owes itself is the
          // flag — one item it could not read is one item whose images must
          // never be read as unreferenced.
          embedded.complete = false;
        }
      } else {
        published = droppedFilePublished(itemPath);
      }

      items.push({
        itemPath,
        title: entry.title,
        canvasType: entry.canvasType,
        indent: entry.indent || 0,
        position,
        published,
        localHash,
        ...(earlierHashes.length > 0 ? { earlierHashes } : {}),
        localMtimeMs: mtimeOf(absolute),
        dirty: isDirty(itemPath),
        ignored: isIgnored(itemPath),
        embeds,
        ...(shows.length > 0 ? { shows } : {}),
        ...(markup.length > 0 ? { markup } : {}),
        binaryPath,
      });
    });

    return {
      folder: mod.folderName,
      name: mod.moduleName,
      position: mod.position,
      published: categoryOf(mod.folderName)?.published,
      // The whole folder, asked the same question as one file — and it is a
      // strictly wider answer than the items above give. `gitDirtyPaths` adds
      // every ancestor of a dirty path, so this is true for anything
      // uncommitted anywhere under the module, including everything the scanner
      // never looks at: `_files/` binaries, `_category_.json`, an untracked
      // draft. Deleting the folder takes all of it, so the delete has to be
      // asked about all of it. Without this the module-level guard in
      // `planModuleOrphan` could only speak for scanned items, and a module
      // whose one piece of uncommitted work was an untracked image was pruned
      // with the image inside it.
      dirty: isDirty(mod.folderName),
      // Whether that is for files git ignores alone, which decides the advice.
      ignored: isIgnored(mod.folderName),
      // The one file `update-local-module` writes, asked about by name.
      //
      // The flag above cannot stand in for it and neither can any item. The
      // folder's is far too wide — `gitDirtyPaths` adds every ancestor, so it
      // is true for one uncommitted lesson anywhere under the module, and a
      // guard resting on it would refuse every metadata update for a module the
      // author is in the middle of working on. No item covers it either: the
      // scanner never returns `_category_.json` as an item, so nothing in the
      // list above has it as a path.
      //
      // Existence first, for the reason `wouldDestroyUnsavedWork` gives: a file
      // that is not there holds no work to lose, and without this a module with
      // no `_category_.json` at all would be refused its label wherever git
      // cannot answer — a refusal to overwrite nothing.
      categoryDirty:
        fs.existsSync(
          path.join(courseDir, mod.folderName, '_category_.json'),
        ) && isDirty(`${mod.folderName}/_category_.json`),
      categoryIgnored: isIgnored(`${mod.folderName}/_category_.json`),
      localOnly: localOnlyIn(courseDir, mod.folderName),
      items,
    };
  });

  // A wrapper that cannot be read names no file.
  if (unreadable.length > 0) embedded.complete = false;

  const otherPages = [];
  for (const { file, onSite } of pagesBesideItems(courseDir)) {
    if (!onSite && !prunes) continue;
    try {
      const raw = fs.readFileSync(path.join(courseDir, file), 'utf8');
      const shows = alsoShownOn(raw, file, base);
      const wraps = isSitePage(file) ? null : wrappedBy(raw, file);
      if (shows.length > 0 || wraps) {
        otherPages.push({ path: file, shows, onSite, ...(wraps && { wraps }) });
      }
      if (!onSite) continue;
      for (const id of canvasFileIdsIn(raw, { origin })) {
        embedded.canvasFiles.add(id);
      }
    } catch {
      embedded.complete = false;
    }
  }

  for (const ref of Object.keys(base?.files ?? {})) {
    if (embedded.refs.has(ref)) continue;
    if (!fs.existsSync(path.join(courseDir, ref))) embedded.gone.add(ref);
  }

  return {
    modules,
    warnings,
    unreadable,
    embedded,
    binaryHashes,
    otherPages,
    skippedFolders: skippedFolders(courseDir, modules, base),
  };
}

// ---------------------------------------------------------------------------
// The Canvas side
// ---------------------------------------------------------------------------

/**
 * Upgrade code that needs an unmoved page read once more, each a function of
 * its row. See `recordHashes` in `gatherCanvas`. One with a `note` has something
 * to tell the author about it.
 */
const REREAD_HOOKS = [];
REREAD_HOOKS.push(require('./legacy-markdown-hash'));

/**
 * The base rows indexed by the identities a Canvas item can be recognised by,
 * so the page pre-filter can find what the last sync recorded about one.
 *
 * Only the page pre-filter reads this. Matching base rows to Canvas items for
 * real is the planner's job, and it does it over the whole course with a claim
 * discipline this deliberately does not copy: a wrong answer here costs one
 * unnecessary request, and a wrong answer there costs an item.
 */
function indexBaseRows(base) {
  const byKey = new Map();
  for (const { entry } of allItems(base || {})) {
    if (!entry) continue;
    if (entry.canvas_type === 'page' && entry.page_url != null) {
      byKey.set(`page-url:${entry.page_url}`, entry);
    }
    if (entry.canvas_type && entry.canvas_id != null) {
      byKey.set(`${entry.canvas_type}:${entry.canvas_id}`, entry);
    }
    if (entry.module_item_id != null) {
      byKey.set(`item:${entry.module_item_id}`, entry);
    }
  }
  return byKey;
}

/** Two timestamps naming the same instant, however they are spelled. */
function sameInstant(left, right) {
  if (left == null || right == null) return false;
  const a = Date.parse(left);
  const b = Date.parse(right);
  if (Number.isNaN(a) || Number.isNaN(b)) return String(left) === String(right);
  return a === b;
}

/**
 * The course-wide lists, each fetched at most once per run and only when
 * something actually needs it.
 *
 * Assignments and discussions return their body and every owned field from the
 * list endpoint, so one request fingerprints all of them however many items the
 * course holds. Pages do not return a body, so their list is fetched for
 * `updated_at` alone — the pre-filter that keeps `getPage` off the unchanged
 * ones.
 */
function createCourseLists(courseId, warnings, failedLists) {
  const cache = new Map();

  // Answers `{ rows, unreadable }`: a list that failed is told apart from one
  // that came back without the object, because the first says nothing at all
  // about what Canvas holds.
  const once = (name, load, consequence) => () => {
    if (!cache.has(name)) {
      cache.set(
        name,
        load().then(
          (rows) => ({ rows, unreadable: null }),
          (err) => {
            const failure = firstLine(shortReason(err));
            failedLists.push(name);
            warnings.push(
              `Could not list ${name} for course ${courseId} (${failure}); ` +
                consequence,
            );
            return { rows: new Map(), unreadable: failure };
          },
        ),
      );
    }
    return cache.get(name);
  };

  const byId = (rows) => {
    const map = new Map();
    for (const row of rows || []) {
      if (row && row.id != null) map.set(String(row.id), row);
    }
    return map;
  };

  const lists = {
    assignments: once(
      'assignments',
      async () => byId(await listAssignments(courseId)),
      'nothing about a module that holds one is decided this run.',
    ),
    discussions: once(
      'discussion topics',
      async () => byId(await listDiscussions(courseId)),
      'nothing about a module that holds one is decided this run.',
    ),
    // The one list a run can do without: it only spares requests.
    pages: once(
      'pages',
      async () => {
        const map = new Map();
        for (const page of (await listPages(courseId)) || []) {
          if (page.url != null) map.set(`url:${page.url}`, page);
          if (page.page_id != null) map.set(`id:${page.page_id}`, page);
        }
        return map;
      },
      'every page is read on its own instead.',
    ),
  };
  const listOf = {
    page: lists.pages,
    assignment: lists.assignments,
    discussion: lists.discussions,
  };

  /**
   * Every object of a type that the course has, in a module or not, each with
   * its id and its title, through the same request.
   */
  lists.objects = async (type) => {
    const { rows, unreadable } = await listOf[type]();
    return {
      // A page is in its list by its address and by its id.
      objects: [...new Set(rows.values())].map((row) => ({
        id: String(row.page_id ?? row.id),
        title: row.title ?? row.name ?? null,
        pageUrl: row.url != null && type === 'page' ? row.url : null,
      })),
      unreadable,
    };
  };
  return lists;
}

/**
 * The Canvas file object behind a File item, fetched once per file id.
 *
 * Canvas returns no content hash for a stored file, so `modified_at` and `size`
 * are the whole fingerprint, and both live on the file rather than on the
 * module item.
 *
 * A 404 is a file deleted behind its module item, and is read as unchanged on
 * Canvas, as a page's is. Any other failure says nothing about the file, so
 * the item is flagged `unreadable`.
 *
 * `known` is whether the sync state has the item. Of one it has not, the
 * planner says that nothing is behind it (`nothingBehind` in its report).
 */
function createFileFetcher(warnings) {
  const cache = new Map();
  const saidGone = new Set();
  return async (fileId, { known }) => {
    const key = String(fileId);
    if (!cache.has(key)) {
      cache.set(
        key,
        get(`/api/v1/files/${fileId}`).then(
          (file) => ({ file, unreadable: null }),
          (err) => {
            if (err instanceof CanvasApiError && err.status === 404) {
              return { file: null, unreadable: null };
            }
            const failure = firstLine(shortReason(err));
            warnings.push(
              `Could not read Canvas file ${fileId} (${failure}); nothing ` +
                'about a module that holds it is decided this run.',
            );
            return { file: null, unreadable: failure };
          },
        ),
      );
    }
    const answer = await cache.get(key);
    const isGone = answer.file === null && answer.unreadable === null;
    if (isGone && known && !saidGone.has(key)) {
      saidGone.add(key);
      warnings.push(
        `Canvas file ${fileId} is listed in a module, but Canvas answers 404 ` +
          'for the file itself. It is read as unchanged on Canvas.',
      );
    }
    return answer;
  };
}

/**
 * The files an earlier run was to delete, or to unlock, and did not get to
 * (`left_files` and `pending_unlocks` in the sync state), as Canvas has them:
 * one request for each, and none in a course without. Null for one that is gone.
 *
 * @param {object} [marks] - The one or the other, by the id of the file.
 * @returns {Promise<Map<string, {file: object|null, unreadable: string|null}>>}
 *   With each file as Canvas gave it (`found`) beside what the plan reads of it.
 */
async function readMarkedFiles(marks) {
  const files = new Map();
  for (const id of Object.keys(marks ?? {})) {
    try {
      const got = await get(`/api/v1/files/${id}`);
      const file = {
        id: String(got.id),
        name: got.display_name ?? null,
        locked: normaliseBoolean(got.locked) === true,
        found: got,
      };
      files.set(id, { file, unreadable: null });
    } catch (err) {
      const gone = err instanceof CanvasApiError && err.status === 404;
      const unreadable = gone ? null : firstLine(shortReason(err));
      files.set(id, { file: null, unreadable });
    }
  }
  return files;
}

/**
 * What a module item of each type is named after when no file name can be made
 * of its title, as with one in another script.
 */
const NAMED_AFTER_TYPE = {
  Page: 'page',
  Assignment: 'assignment',
  Discussion: 'discussion',
  Quiz: 'quiz',
  File: 'file',
  ExternalUrl: 'link',
  ExternalTool: 'tool',
};

/**
 * The local path a Canvas item would be written to, decided per module and in
 * Canvas order — the same numbering `pull` applies, so an item that arrives
 * through sync lands where pull would have put it.
 *
 * A text header consumes a module position and opens a subfolder; the items
 * indented under it are numbered inside that subfolder. Everything else is
 * numbered straight through.
 */
function planSuggestedPaths(folder, items, untitled) {
  const planned = [];
  let modulePosition = 0;
  let subPosition = 0;
  let subfolder = null;

  for (const item of items) {
    if (item.type === 'SubHeader') {
      modulePosition += 1;
      subPosition = 0;
      subfolder = toFolderName(
        item.title || untitled,
        modulePosition,
        'section',
      );
      planned.push({ item, suggestedPath: `${folder}/${subfolder}` });
      continue;
    }

    let position;
    let directory;
    if ((item.indent || 0) > 0 && subfolder) {
      subPosition += 1;
      position = subPosition;
      directory = `${folder}/${subfolder}`;
    } else {
      subfolder = null;
      modulePosition += 1;
      position = modulePosition;
      directory = folder;
    }
    const fileName = toFileName(
      item.title || untitled,
      position,
      NAMED_AFTER_TYPE[item.type] ?? 'item',
    );
    planned.push({ item, suggestedPath: `${directory}/${fileName}` });
  }

  return planned;
}

/**
 * Fingerprint one Canvas module item, fetching only what the type needs.
 *
 * The page branch is the one that matters for the request budget. `GET /pages`
 * gives every page's `updated_at` for one request; a page whose `updated_at`
 * still matches what the last sync recorded cannot have changed, so its stored
 * `canvas_hash` is reused and no `getPage` goes out. On a course of fifty pages
 * with two edits, that is two requests instead of fifty.
 *
 * The reuse is guarded on the item's title as well, because the fingerprint
 * covers both halves of an item — the module item's title and indent, and the
 * content behind it — while `updated_at` only moves for the second. Renaming
 * the item in the module list leaves the page untouched, so the title is
 * compared against what the row recorded and a difference forces the fetch.
 * **Indent is the remaining hole**: no row records one, so an indent changed in
 * the Canvas module list on a page whose body and title did not move is missed
 * until that page changes for some other reason. The local side owns indent, so
 * the next push corrects it rather than losing it.
 */
async function fingerprintCanvasItem(
  courseId,
  item,
  {
    suggestedPath,
    canvasModuleId,
    baseRows,
    lists,
    fetchFile,
    content,
    warnings,
    recordHashes,
    origin,
    settle,
  },
) {
  const canvasType = CANVAS_TYPES[item.type] || null;
  const common = {
    moduleItemId: item.id ?? null,
    rawType: item.type ?? null,
    title: item.title ?? null,
    indent: item.indent ?? 0,
    position: item.position ?? 0,
    // The state of the item and of the object behind it: the two are one.
    published: normaliseBoolean(item.published),
    // False where Canvas would refuse to unpublish it, for its submissions.
    unpublishable: normaliseBoolean(item.unpublishable),
    suggestedPath,
    canvasModuleId,
  };

  // A type this version has never heard of is reported and skipped. It is never
  // hashed on the fields every type happens to share: a fingerprint blind to
  // whatever the type actually holds reads as unchanged after every edit.
  if (!canvasType) {
    return {
      ...common,
      canvasType: null,
      canvasId: null,
      pageUrl: null,
      canvasHash: null,
      canvasUpdatedAt: null,
      recognised: false,
    };
  }

  const record = (extra) => {
    content.set(String(item.id), {
      item,
      content: extra.contentObject ?? null,
    });
    return {
      ...common,
      canvasType,
      canvasId: extra.canvasId ?? null,
      pageUrl: extra.pageUrl ?? null,
      canvasHash: extra.canvasHash ?? null,
      // Only a type with a body has one; see `canvasMarkdown`.
      canvasMarkdownHash: extra.markdown?.hash ?? null,
      losses: extra.markdown?.losses ?? [],
      // The files its body names by their address, as far as the body was read.
      namedFiles: namedFilesIn(extra.contentObject, canvasType, origin),
      // What Canvas calls the file behind a file item.
      fileName:
        (canvasType === 'file' && extra.contentObject?.display_name) || null,
      canvasUpdatedAt: extra.canvasUpdatedAt ?? null,
      // Only a file item carries one; see `legacyFileFingerprint`.
      ...(extra.legacyCanvasHash != null
        ? { legacyCanvasHash: extra.legacyCanvasHash }
        : {}),
      ...(extra.earlierHashes ? { earlierHashes: extra.earlierHashes } : {}),
      recognised: true,
      // Why Canvas would not say what is behind the item. The planner walls off
      // the module of one that carries it (`normaliseCanvas` in
      // `lib/sync/plan.js`).
      ...(extra.unreadable != null ? { unreadable: extra.unreadable } : {}),
    };
  };

  if (REFERENCE_TYPES.has(canvasType)) {
    // Nothing behind the item to fetch, and nothing behind it to hash: the
    // module item is the whole fingerprint. `listModuleItems` already returned
    // it, so a reference costs no request at all.
    return record({
      canvasId:
        canvasType === 'quiz'
          ? (item.content_id ?? null)
          : canvasType === 'sub_header'
            ? null
            : (item.id ?? null),
      canvasHash: canvasFingerprint({ item }, canvasType),
    });
  }

  if (canvasType === 'assignment' || canvasType === 'discussion') {
    const { rows, unreadable } =
      canvasType === 'assignment'
        ? await lists.assignments()
        : await lists.discussions();
    const contentObject = rows.get(String(item.content_id));
    return record({
      canvasId: item.content_id ?? null,
      contentObject,
      canvasHash: contentObject
        ? canvasFingerprint({ item, content: contentObject }, canvasType)
        : null,
      markdown: contentObject
        ? canvasMarkdown({ item, content: contentObject }, canvasType, settle)
        : null,
      canvasUpdatedAt: canvasTimestamp(contentObject, canvasType),
      earlierHashes: earlierCanvasHashes(
        { item, content: contentObject },
        canvasType,
      ),
      unreadable,
    });
  }

  if (canvasType === 'file') {
    const { file: contentObject, unreadable } = await fetchFile(
      item.content_id,
      {
        known:
          baseRows.has(`file:${item.content_id}`) ||
          baseRows.has(`item:${item.id}`),
      },
    );
    return record({
      canvasId: item.content_id ?? null,
      contentObject,
      canvasHash: contentObject
        ? canvasFingerprint({ item, content: contentObject }, 'file')
        : null,
      // `modified_at`, the clock the fingerprint reads: a publish click moves
      // the file's `updated_at` and must not make Canvas look newer in a real
      // conflict. See `canvasTimestamp`.
      canvasUpdatedAt: canvasTimestamp(contentObject, 'file'),
      // The 1.5.2 migration bridge: what 1.5.1 would have recorded for this
      // file, so a row written then is not read as a change on Canvas.
      legacyCanvasHash: contentObject
        ? legacyFileFingerprint({ item, content: contentObject })
        : null,
      unreadable,
    });
  }

  // Anything left is a type `CANVAS_FINGERPRINT_FIELDS` knows but no branch
  // above claimed, which can only happen if the two tables drift apart. Report
  // it as unfingerprintable rather than hash it on whatever is to hand: a hash
  // built from the wrong fields reads as unchanged after every edit.
  if (!needsContentFetch(canvasType)) {
    return record({ canvasId: item.content_id ?? null });
  }

  // Page, and the only type `needsContentFetch` answers true for: its body is
  // left out of the course-wide list, so a fingerprint costs a request unless
  // the pre-filter can prove the page has not moved.
  const { rows: pages } = await lists.pages();
  const listed =
    (item.page_url != null && pages.get(`url:${item.page_url}`)) ||
    (item.content_id != null && pages.get(`id:${item.content_id}`)) ||
    null;
  const row =
    (item.page_url != null && baseRows.get(`page-url:${item.page_url}`)) ||
    (item.content_id != null && baseRows.get(`page:${item.content_id}`)) ||
    (item.id != null && baseRows.get(`item:${item.id}`)) ||
    null;

  const unchanged =
    row &&
    row.canvas_hash != null &&
    // A page a pull wrote without all of its embedded files has a marker for
    // a hash, and neither its `updated_at` nor its title moved. Passed off as
    // unchanged here, it would never be fetched and its download never
    // retried.
    !isIncompleteHash(row.canvas_hash) &&
    listed &&
    sameInstant(row.canvas_updated_at, listed.updated_at) &&
    row.title != null &&
    String(row.title) === String(item.title ?? '');

  if (unchanged) {
    // Best effort: the page has not moved, so a read that fails costs its row
    // a hash until the next run and says nothing about the page.
    const page =
      recordHashes && REREAD_HOOKS.some((hook) => hook(row))
        ? await getPage(courseId, item.page_url ?? item.content_id).catch(
            () => null,
          )
        : null;
    return record({
      canvasId: listed.page_id ?? row.canvas_id ?? null,
      pageUrl: item.page_url ?? listed.url ?? null,
      contentObject: page,
      canvasHash: row.canvas_hash,
      markdown: page
        ? canvasMarkdown({ item, content: page }, 'page', settle)
        : { hash: row.canvas_markdown_hash, losses: [] },
      canvasUpdatedAt: row.canvas_updated_at,
    });
  }

  // Caught per item. Uncaught, one page Canvas would not return failed the
  // whole gather, and with it every command, `status` included, for every
  // module in the course.
  let page;
  try {
    page = await getPage(courseId, item.page_url ?? item.content_id);
  } catch (err) {
    const label = `Canvas page "${item.title}" (module item ${item.id})`;
    if (err instanceof CanvasApiError && err.status === 404) {
      // Listed in the module and gone behind it: the page was deleted and the
      // item left standing. Read as unchanged on Canvas, the way a file that
      // answers 404 is (`createFileFetcher`), so a push of a local
      // edit reaches the update whose 404 recreates the page, which is the
      // stale-id recovery `docs/troubleshooting.md` describes. One the sync
      // state does not have, the planner reports (`nothingBehind`).
      if (row) {
        warnings.push(
          `${label} is listed in its module, but Canvas answers 404 for the ` +
            'page itself. It is read as unchanged on Canvas; a push of the ' +
            'local file creates the page again.',
        );
      }
      return record({
        canvasId: item.content_id ?? null,
        pageUrl: item.page_url ?? null,
      });
    }
    // Anything else says nothing about what the page holds, and a page whose
    // content is unknown is not one any run may write over or conclude was
    // deleted. It is flagged, and the planner walls off its module as it does
    // one whose items could not be listed (`normaliseCanvas` in
    // `lib/sync/plan.js`).
    warnings.push(
      `Could not read ${label} (${firstLine(shortReason(err))}); nothing about its ` +
        'module is decided this run.',
    );
    return record({
      canvasId: item.content_id ?? null,
      pageUrl: item.page_url ?? null,
      unreadable: firstLine(shortReason(err)),
    });
  }
  return record({
    canvasId: page.page_id ?? item.content_id ?? null,
    pageUrl: page.url ?? item.page_url ?? null,
    contentObject: page,
    canvasHash: canvasFingerprint({ item, content: page }, 'page'),
    markdown: canvasMarkdown({ item, content: page }, 'page', settle),
    canvasUpdatedAt: page.updated_at ?? (listed ? listed.updated_at : null),
  });
}

/**
 * The ids of the Canvas files that the body of an item on Canvas names by their
 * address (`canvasFileIdsIn`): what a push wrote for a file the item embeds, and
 * what somebody linked in Canvas's editor. Empty for a type without a body, and
 * for a body this run did not read: a page that has not moved since the last
 * sync shows what the file here says.
 */
function namedFilesIn(contentObject, canvasType, origin) {
  const body = contentObject?.[BODY_FIELDS[canvasType]];
  return typeof body === 'string' ? canvasFileIdsIn(body, { origin }) : [];
}

/**
 * What takes the ids that a replacement changes out of a body before it is
 * fingerprinted (`canvasMarkdown`), by what a sync state knows of its files.
 */
function settledBy(state, origin) {
  const ids = firstIds(state);
  return (body) => settleFileAddresses(body, { origin, firstIds: ids });
}

/**
 * Read the Canvas course into the planner's `canvas` shape.
 *
 * One `listModules`, then one `listModuleItems` per module, then only the
 * fetches a fingerprint cannot be built without. Every module is read, `-m` or
 * not: which local folder a Canvas module belongs to is the planner's decision,
 * and skipping a module on a guess about that would hand the planner an empty
 * module — indistinguishable from one whose items were all deleted in Canvas.
 *
 * @param {object} options
 * @param {string|number} options.courseId
 * @param {object} [options.base] - The sync state, read only by the page
 *   pre-filter, which needs the stored `canvas_updated_at` to compare against.
 * @param {boolean} [options.recordHashes] - Whether this run records what it
 *   reads for the whole course. Only then is a page read for a fingerprint its
 *   row lacks (`REREAD_HOOKS`): a run that records nothing would read it again
 *   every time.
 * @param {boolean} [options.creates] - Whether the run makes things on Canvas,
 *   or is a preview of one that does. Only then is a list asked for what an
 *   earlier create may have made (`unanswered_creates`).
 * @returns {Promise<{modules: object[], content: Map, leftFiles: Map,
 *   closedFiles: Map, objects: object, listObjects: Function,
 *   warnings: string[], failedLists: string[], upgradeNotes: object[]}>}
 *   `objects` has, for each type that such a create was of, what the course has
 *   of it, and `listObjects` gives the same of any type: the list this run
 *   read already, or the one request for it. `failedLists` names the
 *   course-wide lists Canvas would not give, which fails the run whatever could
 *   be done without them.
 *   `content` maps a module item id to `{item, content}` — the raw module item
 *   and the object behind it, or null where none was fetched. The executor
 *   writes local files from it, so a pull-shaped write costs no second fetch.
 *   `upgradeNotes` is what upgrade code has to tell the author.
 *   A module whose items could not be listed arrives with `unreadable` set to
 *   the failure message and no `items` at all, never as an empty module: empty
 *   is what deleted looks like, and the planner walls an unreadable module off
 *   rather than reconciling it.
 */
async function gatherCanvas({
  courseId,
  base = null,
  recordHashes = false,
  creates = false,
} = {}) {
  const warnings = [];
  const content = new Map();
  const baseRows = indexBaseRows(base);
  const failedLists = [];
  const lists = createCourseLists(courseId, warnings, failedLists);
  const fetchFile = createFileFetcher(warnings);
  const untitled = loadCourseConfig().labels.pull.untitled;
  const origin = instanceOriginOf(
    process.env.CANVAS_API_URL || base?.canvas_base_url,
  );
  const settle = settledBy(base, origin);

  const rawModules = (await listModules(courseId)) || [];
  const modules = [];

  for (const mod of rawModules) {
    const position = mod.position || 0;
    const folder = toFolderName(mod.name || untitled, position, 'module');

    let rawItems;
    try {
      rawItems = (await listModuleItems(courseId, mod.id)) || [];
    } catch (err) {
      // A module whose items could not be read must not vanish from the run,
      // because vanishing is exactly what a module deleted on Canvas looks
      // like: dropping it here once let `--prune-local` offer to delete the
      // local folder of a module that was merely throttled. So the module is
      // carried through **flagged**, with no item list at all — `unreadable`
      // is the one field the planner checks, and it refuses to derive
      // anything from or about such a module (`planModule` in
      // `lib/sync/plan.js`). The warning below is a courtesy; the planner's
      // own skipped entry is the surfacing that reaches the report and the
      // exit code.
      warnings.push(
        `Could not list the items of Canvas module ${mod.id} ("${mod.name}") ` +
          `(${firstLine(shortReason(err))}); this run cannot tell what it holds.`,
      );
      modules.push({
        canvasModuleId: mod.id,
        name: mod.name ?? null,
        position,
        suggestedFolder: folder,
        unreadable: firstLine(shortReason(err)),
      });
      continue;
    }

    const items = [];
    for (const { item, suggestedPath } of planSuggestedPaths(
      folder,
      rawItems,
      untitled,
    )) {
      items.push(
        await fingerprintCanvasItem(courseId, item, {
          suggestedPath,
          canvasModuleId: mod.id,
          baseRows,
          lists,
          fetchFile,
          content,
          warnings,
          recordHashes,
          origin,
          settle,
        }),
      );
    }

    modules.push({
      canvasModuleId: mod.id,
      name: mod.name ?? null,
      position,
      published: normaliseBoolean(mod.published),
      suggestedFolder: folder,
      items,
    });
  }

  const objects = {};
  for (const mark of Object.values(base?.unanswered_creates ?? {})) {
    if (creates && mark?.type && !objects[mark.type]) {
      objects[mark.type] = await lists.objects(mark.type);
    }
  }
  const leftFiles = await readMarkedFiles(base?.left_files);
  const closedFiles = await readMarkedFiles(base?.pending_unlocks);
  const rows = [...allItems(base || {})].filter(({ entry }) => entry);
  const upgradeNotes = REREAD_HOOKS.filter((hook) => hook.note).flatMap(
    (hook) => hook.note({ rows, modules, recordHashes }),
  );
  return {
    modules,
    content,
    leftFiles,
    closedFiles,
    objects,
    listObjects: lists.objects,
    warnings,
    failedLists,
    upgradeNotes,
  };
}

/** The request for one object, by the type of its row. */
const READ_ONE = {
  page: getPage,
  assignment: getAssignment,
  discussion: getDiscussion,
};

/**
 * Ask Canvas for the objects no module holds, one request each.
 *
 * The plan knows of Canvas what its modules list, so a page somebody took out
 * of its module there reads as one that is gone. For a new file that may be the
 * old one of such a page renamed (`outsideOf` in `lib/sync/plan.js`), that is
 * the difference between the page it is and a second one beside it, so the
 * command asks here and plans again.
 *
 * A 404 says that the object is gone, and so does one Canvas still gives and
 * marks as deleted. Any other failure says nothing, and the plan holds both
 * files for it.
 *
 * @param {string|number} courseId
 * @param {Array<{from: string, canvasType: string, canvasId: number|null,
 *   pageUrl: string|null}>} asked - `pending.outside` of a plan.
 * @returns {Promise<Object<string, {found: 'there'|'gone'|'unknown',
 *   title?: string}>>} By the path of the row.
 */
async function findOutside(courseId, asked) {
  const answers = {};
  for (const { from, canvasType, canvasId, pageUrl } of asked) {
    try {
      const object = await READ_ONE[canvasType](courseId, pageUrl ?? canvasId);
      answers[from] =
        !object || object.workflow_state === 'deleted'
          ? { found: 'gone' }
          : { found: 'there', title: object.title ?? object.name };
    } catch (err) {
      const gone = err instanceof CanvasApiError && err.status === 404;
      answers[from] = { found: gone ? 'gone' : 'unknown' };
    }
  }
  return answers;
}

module.exports = {
  CANVAS_TYPES,
  ORDER_TEMP_PREFIX,
  fileItemHash,
  findOutside,
  firstFileIn,
  gatherCanvas,
  gatherLocal,
  gitDirtyPaths,
  localFileHash,
  settledBy,
  // Exported so the buffer it runs git under can be tested against git itself,
  // rather than only through the injected `run` every other test uses.
  runGit,
  shownToStudents,
  shownHidden,
  subHeaderHash,
};
