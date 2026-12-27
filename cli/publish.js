const fs = require('fs');
const path = require('path');

const log = require('./logger');
const { PROJECT_ROOT } = require('./project-root');
const { whyNoItemAt } = require('./item-utils');
const { COURSE_DIR } = require('./module-utils');
const { itemsByFile } = require('./validate-published');
const { scanCourse } = require('../lib/convert/course-scanner');
const {
  FrontmatterError,
  parseFrontmatter,
  setFrontmatterKey,
} = require('../lib/convert/frontmatter');
const { RefusalError } = require('../lib/errors');
const { canvasInUse } = require('../lib/project/canvas-in-use');
const {
  setFilePublished,
  setFolderPublished,
} = require('../lib/project/category-file');
const { awaitsCanvasState } = require('../lib/project/publish-state');
const { publishables } = require('../lib/project/publishables');
const { readSyncFile, syncFilePath } = require('../lib/project/sync-file');
const { diskNames } = require('../lib/paths/disk-names');
const { toPosixPath } = require('../lib/paths/posix');
const { messageOf, visible } = require('../lib/visible-text');

/**
 * `npx coursewright publish` and `unpublish`: set the publish key of an item, a
 * file without a wrapper, a subsection or a module. They change files under
 * `course/` and nothing else; the next sync or push carries the change to
 * Canvas. The Course Manager's Publish and Unpublish run them.
 */

/** Everything with a publish state, by its path under `course/`. */
const byPath = (modules) =>
  new Map(publishables(modules).map((entry) => [entry.key, entry]));

/** A path under `course/` with forward slashes, or null for one outside it. */
function courseKey(absolute) {
  const key = toPosixPath(path.relative(COURSE_DIR, absolute));
  const outside = key === '..' || key.startsWith('../') || path.isAbsolute(key);
  return outside ? null : key;
}

/**
 * What a path names. It is read from where the command was started, which can
 * be inside a module folder, and else from `course/`, the way `validate` and
 * the sync's report spell one.
 */
function resolveTarget(given, everything) {
  const candidates = [process.cwd(), process.env.INIT_CWD, COURSE_DIR]
    .filter(Boolean)
    .map((from) => path.resolve(from, given));
  const absolute = candidates.find((candidate) => fs.existsSync(candidate));
  if (!absolute) throw new RefusalError(`Not found: ${visible(given)}`);
  // The project's own path is a real one, and an absolute path can lead there
  // through a link: a project folder VS Code opened by one.
  const real = () =>
    path.join(fs.realpathSync(path.dirname(absolute)), path.basename(absolute));
  const typed = courseKey(absolute) ?? courseKey(real());
  if (typed === null) {
    throw new RefusalError(`${visible(given)} is outside course/.`);
  }
  if (typed === '') {
    throw new RefusalError(
      `${visible(given)} is the whole course. Use --all without a path for that.`,
    );
  }
  // A Mac and Windows open `01-INTRO` for `01-intro`, and a Mac a name typed
  // with `é` as one character for one with a loose accent. What can be marked
  // is listed under the names of the disk.
  const key = diskNames()(COURSE_DIR, typed) ?? typed;
  const target = everything.get(key);
  if (target) return target;
  const reason = whyNoItemAt(path.join(COURSE_DIR, key));
  if (reason?.why === 'site-page') {
    throw new RefusalError(
      `${visible(given)} is a page of the website only, which has no publish state on ` +
        'Canvas. Write `published: false` in its frontmatter yourself to keep ' +
        'it off the website, and take the line out to put it back.',
    );
  }
  if (reason?.sentence) {
    throw new RefusalError(`${visible(given)} ${reason.sentence}`);
  }
  throw new RefusalError(
    `${visible(given)} is not an item, a subsection or a module, so it has no ` +
      'publish state.',
  );
}

/** The things to mark, each once, in course order. */
function selectTargets(modules, paths, { all }) {
  const everything = byPath(modules);
  if (paths.length === 0) {
    if (!all) {
      throw new RefusalError(
        'Name what to mark: the path of an item, a subsection or a module. ' +
          'Use --all for the whole course.',
      );
    }
    return [...everything.values()];
  }
  const named = paths.map((given) => resolveTarget(given, everything));
  return [...everything.values()].filter((entry) =>
    named.some(
      (target) =>
        target === entry || (all && entry.key.startsWith(`${target.key}/`)),
    ),
  );
}

/**
 * Set the state of one of them.
 *
 * @returns {boolean} Whether that changed anything.
 * @throws {Error} When its file has no place for the key or cannot be read.
 */
function mark({ key, kind }, published) {
  const absolute = path.join(COURSE_DIR, key);
  if (kind === 'folder') return setFolderPublished(absolute, published);
  if (kind === 'file') {
    return setFilePublished(
      path.dirname(absolute),
      path.basename(absolute),
      published,
    );
  }
  const text = fs.readFileSync(absolute, 'utf8');
  parseFrontmatter(text);
  const changed = setFrontmatterKey(text, 'published', published);
  if (changed === null) {
    throw new Error(
      `its frontmatter has no place for \`published: ${published}\``,
    );
  }
  if (changed === text) return false;
  fs.writeFileSync(absolute, changed, 'utf8');
  return true;
}

/**
 * Say where another file item for the same file decides what a mark does. The
 * two are one file on Canvas, open or closed for both, and unpublished wins, so
 * publishing one of them opens nothing, and unpublishing one closes the other.
 */
function nameSharedFiles(command, modules, targets, syncFile) {
  const marked = new Set(targets.map(({ key }) => key));
  const list = (items) => items.map(visible).join(' and ');
  for (const [ref, items] of itemsByFile(modules, COURSE_DIR, syncFile)) {
    const { open, closed } = items;
    if (open.length === 0 || closed.length === 0) continue;
    const those = open.length === 1 ? 'it' : 'them';
    const rule =
      'They are for one file, which is open or closed on Canvas for all of ' +
      `them, and the next sync writes \`published: false\` into ${those}.`;
    if (command === 'publish' && open.some((item) => marked.has(item))) {
      const are = closed.length === 1 ? 'is' : 'are';
      log.warn(
        `[publish] ${visible(ref)} stays closed to students until ${list(closed)} ` +
          `${are} published too, so ${list(open)} opens nothing yet. ${rule}`,
      );
    }
    if (command === 'unpublish' && closed.some((item) => marked.has(item))) {
      log.warn(
        `[unpublish] This closes ${visible(ref)} for ${list(open)} as well. ${rule} ` +
          'To keep one open, give it a copy of the file under another name.',
      );
    }
  }
}

function run(command, paths, options) {
  const published = command === 'publish';
  const state = published ? 'published' : 'unpublished';
  // A file that cannot be read is named when it is to be marked (`mark`).
  const modules = scanCourse(COURSE_DIR, { onUnreadable: () => {} });
  const targets = selectTargets(modules, paths || [], options);

  const changed = [];
  const failed = [];
  for (const target of targets) {
    try {
      if (mark(target, published)) changed.push(target);
    } catch (err) {
      failed.push(target);
      const why =
        err instanceof FrontmatterError
          ? err.describe(target.key)
          : `${visible(target.key)}: ${messageOf(err)}`;
      log.error(`[${command}] ${why}`);
    }
  }

  for (const { key } of changed) log.info(`  ${visible(key)}`);
  const already = targets.length - changed.length - failed.length;
  log.info(
    `[${command}] ${changed.length} marked ${state}` +
      (already > 0
        ? `, ${already} already ${already === 1 ? 'was' : 'were'}`
        : '') +
      (failed.length > 0 ? `, ${failed.length} could not be` : '') +
      '.',
  );
  if (failed.length > 0) process.exitCode = 1;

  if (!canvasInUse({ projectRoot: PROJECT_ROOT })) {
    log.info(
      `[${command}] This course does not use Canvas. What is marked as ` +
        'unpublished is left out of the website and the exports: a page, a ' +
        'file, and a module with everything in it. Nothing is left out for ' +
        'a key that is not there, or for a subsection.',
    );
    return;
  }
  const syncFile = readSyncFile(syncFilePath(PROJECT_ROOT));
  nameSharedFiles(command, modules, targets, syncFile);
  const overruled = targets.filter(({ key }) =>
    awaitsCanvasState(syncFile, key),
  );
  if (overruled.length > 0) {
    log.warn(
      `[${command}] The publish state of ${overruled.length} of these was ` +
        'not taken from Canvas yet, and the next sync writes the one Canvas ' +
        `has into the files. Run \`npx coursewright sync\` first, then this ` +
        'command again.',
    );
  } else if (changed.length > 0) {
    log.info(
      `[${command}] Run \`npx coursewright sync\` or \`npx coursewright ` +
        'push` to carry this to Canvas.',
    );
  }
}

const publishCommand = (paths, options) => run('publish', paths, options);
const unpublishCommand = (paths, options) => run('unpublish', paths, options);

module.exports = { publishCommand, unpublishCommand };
