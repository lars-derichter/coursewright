const fs = require('fs');
const path = require('path');

/**
 * The starter as a course is made from it: the one place that decides which
 * files of `starter/` a new course gets, under which names, and what is
 * different in it from the demo site's project. Two callers make a course this
 * way and have to make the same one: `npx coursewright new` (`cli/new.js`),
 * from the starter inside the installed package, and
 * `scripts/publish-starter.js`, from a checkout, for the template repository.
 *
 * What both add afterwards, the skills and the two records, is written by the
 * engine's own `skills install` and `upgrade`, so it is not here.
 */

/** No path in a new course may have one of these as a segment. */
const DENIED = [
  'node_modules',
  '.env',
  '.canvas-sync.json',
  '.canvas-sync.lock',
  'build',
  '.docusaurus',
  'exports',
];

/**
 * What only coursewright.md needs. `starter/course/index.md` is that site's
 * landing page: it sells the tooling and carries its author's Buy Me a Coffee
 * link, with the cup logo beside it. A course starts from the course-home
 * template in the course's language instead, which `npx coursewright setup` reads as
 * untouched and offers to replace, like the landing page. Neither file is in
 * the package (`files` in `package.json`).
 */
const DEMO_ONLY = ['course/_files/buymeacoffee.svg'];
const HOME = 'course/index.md';

/** `MAJOR.MINOR.PATCH`, with an optional prerelease. */
const VERSION = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;

/**
 * The range a new course names the engine at: the version its files come from
 * or a later one of the same major line, and never an older one.
 */
function dependencyRange(version) {
  if (!VERSION.test(version)) {
    throw new Error(`${JSON.stringify(version)} is not MAJOR.MINOR.PATCH`);
  }
  return `^${version}`;
}

/** The paths in `files` (posix, relative) that the deny list refuses. */
function deniedPaths(files) {
  return files.filter((file) =>
    file.split('/').some((segment) => DENIED.includes(segment)),
  );
}

/**
 * Every file under `dir`, as posix paths relative to it, a link listed as a
 * file and never followed. `.git/` is not part of the tree.
 */
function listTree(dir) {
  // One list that every folder adds to, a file at a time: `push(...files)`
  // hands each file to one call as an argument, and a course that has its
  // packages installed holds more files than a call takes.
  const files = [];
  const walk = (prefix) => {
    for (const entry of fs.readdirSync(path.join(dir, prefix), {
      withFileTypes: true,
    })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (relative === '.git') continue;
      if (entry.isDirectory()) walk(relative);
      else files.push(relative);
    }
  };
  walk('');
  return files.sort();
}

/**
 * The shipped copy of a file. npm renames every `.gitignore` in a package to
 * `.npmignore` when it installs one, for reasons of its own history, so an
 * installed starter has its `.gitignore` under that name; a checkout of this
 * repository, and an install by a package manager that does not rename it,
 * keep the real one.
 */
function shippedPath(starterDir, key) {
  const file = path.join(starterDir, ...key.split('/'));
  if (path.basename(file) !== '.gitignore' || fs.existsSync(file)) return file;
  const renamed = path.join(path.dirname(file), '.npmignore');
  return fs.existsSync(renamed) ? renamed : file;
}

/**
 * What a run of the starter in a checkout leaves beside its files and no
 * package holds: credentials and a sync state, half written or whole, and the
 * files an operating system drops in a folder.
 */
const LEFTOVER = /^(\.env(?!\.example$).*|\.canvas-sync\..*|\.DS_Store)$/;

/**
 * The files of the starter in `starterDir`, by the names a course has them
 * under. Read from the folder and not from git, which an installed package
 * knows nothing of.
 */
function shippedFiles(starterDir) {
  const listed = listTree(starterDir);
  const denied = new Set(deniedPaths(listed));
  const names = listed
    .filter((file) => !denied.has(file))
    .filter((file) => !file.split('/').some((part) => LEFTOVER.test(part)))
    .map((file) => file.replace(/(^|\/)\.npmignore$/, '$1.gitignore'));
  return [...new Set(names)].sort();
}

/**
 * Write a new course's own files into `out`: the starter's, the course-home
 * template for the demo site's landing page, and the engine in `package.json`.
 * Nothing is installed and nothing outside `out` is written.
 *
 * @param {object} options
 * @param {string} options.starterDir
 * @param {string[]} options.files - Posix paths in the starter, from
 *   `shippedFiles` or from git.
 * @param {string} options.templatesDir
 * @param {string} options.out - A new or empty folder; the caller checked.
 * @param {string} options.version - The engine's.
 * @returns {{ home: string }} The template the home page came from.
 */
function layOutCourse({ starterDir, files, templatesDir, out, version }) {
  for (const file of files) {
    if (file === HOME || DEMO_ONLY.includes(file)) continue;
    const to = path.join(out, ...file.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    // Read and written rather than copied: a copy takes the mode along, and a
    // package can sit in a folder nobody may write to.
    fs.writeFileSync(to, fs.readFileSync(shippedPath(starterDir, file)));
  }

  const language = /^language:\s*(\S+)/m.exec(
    fs.readFileSync(path.join(out, 'course.config.yml'), 'utf8'),
  );
  const home = path.join(
    templatesDir,
    `course-index-${language ? language[1] : 'en'}.md`,
  );
  fs.writeFileSync(path.join(out, ...HOME.split('/')), fs.readFileSync(home));

  setEngine(out, dependencyRange(version));
  return { home };
}

/** Name the engine in a course's `package.json`. */
function setEngine(courseDir, spec) {
  const file = path.join(courseDir, 'package.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.dependencies.coursewright = spec;
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
}

module.exports = {
  DEMO_ONLY,
  DENIED,
  HOME,
  dependencyRange,
  deniedPaths,
  layOutCourse,
  listTree,
  setEngine,
  shippedFiles,
  shippedPath,
};
