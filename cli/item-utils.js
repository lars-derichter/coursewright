const fs = require('fs');
const path = require('path');
const {
  COURSE_DIR,
  prompt,
  courseFolders,
  getExistingModules,
  pad,
  printModules,
} = require('./module-utils');

const { whyNoItem } = require('../lib/convert/course-scanner');
const {
  FrontmatterError,
  parseFrontmatter,
} = require('../lib/convert/frontmatter');
const { RefusalError } = require('../lib/errors');
const { isInsideLexically, realPathOf } = require('../lib/paths/contain');
const { toPosixPath } = require('../lib/paths/posix');
const { sameName } = require('../lib/paths/unicode-form');
const { visible } = require('../lib/visible-text');

/**
 * Whether a folder is a subsection: two levels below `course/`, or more. A
 * folder outside the course is none, also on another drive, from where Windows
 * has no relative path and answers with the absolute one.
 */
function isInModule(dirPath) {
  if (!isInsideLexically(COURSE_DIR, dirPath)) return false;
  return path.relative(COURSE_DIR, dirPath).split(path.sep).length > 1;
}

/**
 * The numbered items (files and folders) in a module or a subsection. What the
 * scanner takes for no item (`whyNoItem`) is left out, so it keeps the name and
 * the number it has.
 * Returns sorted array of { prefix, name, isDirectory }.
 */
function getItems(dirPath) {
  const depth = isInModule(dirPath) ? 2 : 1;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const items = [];

  for (const entry of entries) {
    if (whyNoItem(entry.name, entry, depth)) continue;
    const match = entry.name.match(/^(\d+)/);
    if (match) {
      items.push({
        prefix: parseInt(match[1], 10),
        name: entry.name,
        isDirectory: entry.isDirectory(),
      });
    }
  }

  items.sort((a, b) => a.prefix - b.prefix);
  return items;
}

/**
 * The subsections of a module, by folder name: its direct subfolders that the
 * scanner reads as one (`scanCourse` in `lib/convert/course-scanner.js`), with
 * or without a number. An internal folder such as `_files/` is none.
 */
function getSubsections(modulePath) {
  return fs
    .readdirSync(modulePath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !whyNoItem(entry.name, entry, 1))
    .map((entry) => entry.name)
    .sort();
}

/**
 * Print items with type indicators.
 */
function printItems(items) {
  if (items.length === 0) {
    console.log('  (no items)\n');
    return;
  }
  console.log('Items:');
  for (const item of items) {
    const type = item.isDirectory ? '[subsection]' : '';
    console.log(`  ${pad(item.prefix)} - ${visible(item.name)} ${type}`);
  }
  console.log();
}

/**
 * Try to auto-detect the current module from the invocation directory.
 * Uses process.cwd() (where `npx coursewright` runs) and falls back to INIT_CWD
 * (which npm sets when invoked via `npm run` scripts, where cwd is the
 * package root). Returns { modulePath, folderName } or null.
 */
function detectModule() {
  const courseDir = path.resolve(COURSE_DIR);
  const candidates = [process.cwd(), process.env.INIT_CWD].filter(Boolean);

  for (const candidate of candidates) {
    const detected = detectModuleFrom(path.resolve(candidate), courseDir);
    if (detected) return detected;
  }
  return null;
}

function detectModuleFrom(resolved, courseDir) {
  // Check if we're inside a module folder under course/
  if (!resolved.startsWith(courseDir + path.sep)) return null;

  const relative = resolved.slice(courseDir.length + 1);
  const moduleFolderName = relative.split(path.sep)[0];

  if (!courseFolders().includes(moduleFolderName)) return null;

  return {
    modulePath: path.join(courseDir, moduleFolderName),
    folderName: moduleFolderName,
  };
}

/**
 * Auto-detect or prompt for module selection.
 * Returns { modulePath, folderName }.
 */
async function selectModule(rl) {
  const detected = detectModule();
  if (detected) {
    console.log(`Auto-detected module: ${visible(detected.folderName)}\n`);
    return detected;
  }

  const modules = getExistingModules();
  if (modules.length === 0) {
    console.error('Error: No modules found.');
    process.exit(1);
  }

  if (modules.length === 1) {
    const mod = modules[0];
    console.log(`Auto-selected module: ${visible(mod.folderName)}\n`);
    return {
      modulePath: path.join(COURSE_DIR, mod.folderName),
      folderName: mod.folderName,
    };
  }

  printModules(modules);

  const moduleStr = await prompt(rl, 'Which module? (number)');
  const modulePrefix = parseInt(moduleStr, 10);
  const mod = modules.find((m) => m.prefix === modulePrefix);

  if (!mod) {
    console.error(`Error: No module found with number ${moduleStr}.`);
    process.exit(1);
  }

  return {
    modulePath: path.join(COURSE_DIR, mod.folderName),
    folderName: mod.folderName,
  };
}

/**
 * If the module has subsections, prompt user to choose module root or a subsection.
 * Returns the chosen directory path.
 */
async function selectTargetDir(rl, modulePath) {
  const items = getItems(modulePath);
  const subsections = items.filter((i) => i.isDirectory);

  if (subsections.length === 0) {
    return modulePath;
  }

  console.log('Target location:');
  console.log('  [0] Module root');
  for (let i = 0; i < subsections.length; i++) {
    console.log(`  [${i + 1}] ${visible(subsections[i].name)}`);
  }
  console.log();

  const choice = await prompt(rl, 'Where to add? (number)', '0');
  const idx = parseInt(choice, 10);

  if (idx === 0) return modulePath;
  if (idx >= 1 && idx <= subsections.length) {
    return path.join(modulePath, subsections[idx - 1].name);
  }

  console.error('Error: Invalid selection.');
  process.exit(1);
}

/**
 * An existing path as the disk spells it, below `course/`. On a Mac and on
 * Windows `01-Intro/02-LOOPS.md` opens `02-loops.md`, and on a Mac a name typed
 * with `é` as one character opens the file the Finder named with a loose accent
 * behind the `e`. The names a command works with are compared with those in the
 * folder and in the sync state. The
 * entry itself is looked up in its folder rather than resolved, so a link stays
 * the link it is.
 */
function asOnDisk(itemPath) {
  const lower = (name) => name.toLowerCase();
  const typed = path.basename(itemPath);
  const names = fs.readdirSync(path.dirname(itemPath));
  const name =
    names.find((entry) => entry === typed) ??
    names.find((entry) => sameName(entry, typed)) ??
    names.find((entry) => sameName(lower(entry), lower(typed)));
  const dir = path.relative(
    realPathOf(COURSE_DIR),
    realPathOf(path.dirname(itemPath)),
  );
  return path.resolve(COURSE_DIR, dir, name || typed);
}

/** What `whyNoItem` says, for the author who pointed a command at it. */
const NO_ITEM = {
  link:
    'is a link, or behind one, and no item of this course: a sync and an ' +
    'export skip a link. Put the file or the folder itself there instead.',
  'too-deep':
    'is no item of this course: a module takes one level of subfolders, and ' +
    'this is in one deeper. Move it up a folder by hand first.',
};

/**
 * Why a path under `course/` names no item: the answer of `whyNoItem` for the
 * first part of it that is none, with the sentence to say, `outside` for a path
 * that is not below `course/`, or null.
 *
 * @param {string} itemPath - Absolute.
 * @returns {{why: string, sentence: string|undefined}|null}
 */
function whyNoItemAt(itemPath) {
  const relative = path.relative(COURSE_DIR, itemPath);
  const parts = relative.split(path.sep);
  if (['', '..'].includes(parts[0]) || path.isAbsolute(relative)) {
    return { why: 'outside' };
  }
  for (let i = 0; i < parts.length; i++) {
    const stat = fs.lstatSync(path.join(COURSE_DIR, ...parts.slice(0, i + 1)));
    const why = whyNoItem(parts[i], stat, i);
    if (why) return { why, sentence: NO_ITEM[why] };
  }
  return null;
}

/**
 * The item a path on the command line names, as an absolute path.
 *
 * An item is a file or a folder inside a module folder. A path is text, so it
 * can also name a file in `sources/`, the course home page, a module, or a file
 * behind a link that leads out of `course/`; renaming or deleting one of those
 * as an item would put it under a course number, or remove it.
 *
 * @param {string} given - As typed, relative to the working directory.
 * @param {string} command - The tag for the message.
 * @returns {string}
 * @throws {RefusalError} When there is nothing there, or no item.
 */
function resolveItemPath(given, command) {
  const typed = path.resolve(given);
  if (!fs.existsSync(typed)) {
    throw new RefusalError(`[${command}] Error: Not found: ${visible(typed)}`);
  }
  const itemPath = asOnDisk(typed);
  const reason = whyNoItemAt(itemPath);
  if (reason?.why === 'site-page') {
    throw new RefusalError(
      `[${command}] Error: ${visible(given)} is a page of the website only, and no ` +
        'item of this course: an .mdx file goes neither to Canvas nor into an ' +
        'export. Rename, move or delete it by hand.',
    );
  }
  if (reason?.sentence) {
    throw new RefusalError(
      `[${command}] Error: ${visible(given)} ${reason.sentence}`,
    );
  }
  if (reason === null) {
    if (path.dirname(itemPath) !== COURSE_DIR) return itemPath;
    throw new RefusalError(
      `[${command}] Error: ${visible(given)} is a module, and this command takes an ` +
        'item. Modules have commands of their own: `npx coursewright ' +
        'rename-module`, `move-module` and `delete-module`.',
    );
  }
  throw new RefusalError(
    `[${command}] Error: ${visible(given)} is not an item of this course. Name a page, ` +
      'another file or a subsection inside a module folder under course/.',
  );
}

/**
 * A page a command is about to change: its text, its frontmatter and its body.
 *
 * @param {string} filePath - Absolute.
 * @param {string} command - The tag for the message.
 * @returns {{raw: string, data: object, content: string}}
 * @throws {RefusalError} When the frontmatter cannot be read, with the path the
 *   file has in the project.
 */
function readPage(filePath, command) {
  const raw = fs.readFileSync(filePath, 'utf8');
  try {
    return { raw, ...parseFrontmatter(raw) };
  } catch (err) {
    if (!(err instanceof FrontmatterError)) throw err;
    const file = toPosixPath(path.relative(COURSE_DIR, filePath));
    throw new RefusalError(
      `[${command}] Error: ${err.describe(`course/${file}`)}`,
      { cause: err },
    );
  }
}

module.exports = {
  getItems,
  getSubsections,
  printItems,
  detectModule,
  selectModule,
  selectTargetDir,
  readPage,
  resolveItemPath,
  whyNoItemAt,
};
