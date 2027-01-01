const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { loadCourseConfig } = require('../config/course-config');
const { loadTheme } = require('../config/theme');
const { parseFrontmatter } = require('../convert/frontmatter');
const { readSyncFile, syncFilePath } = require('../project/sync-file');

/**
 * What a page of the website is made from besides its own file.
 *
 * The build keeps every compiled page in a cache, webpack's, under
 * `node_modules/.cache/` of the project, and takes a page from there for as
 * long as its file and the options of the docs plugin are what they were. A
 * plugin that reads anything else for a page leaves that cache none the wiser:
 * the page then kept what an older engine made of it (a quote where this one
 * reads an alert), the icon of a colour the theme no longer has, and a quiz
 * card without the link its first push gave it, in a preview and in a build on
 * the author's machine alike, until `npx coursewright clear`. So did every page
 * after a change of `markdown.mdx`, which is a setting of the site and no
 * option of the docs plugin. And a link that was broken and had been put right
 * stopped the next build as it had the one before.
 *
 * So each of those is a key among the options, by way of a plugin that does
 * nothing else (`remarkPageInputs`). Webpack already knows an engine by its
 * version where it is installed in `node_modules/`; the key of its code is for
 * the engine that is replaced at one version, a checkout or an install from a
 * branch. Keys only: the options of a plugin stay out of the site's JavaScript
 * (`preset.js`), and these would give nothing away there either.
 */

/** The package's own folder, as `create-config.js` finds it. */
const PACKAGE_DIR = path.resolve(__dirname, '..', '..');

/**
 * What of the package a page is made by: the plugins, all that they require,
 * and the icons of the alerts. Folders of the package with the extension read
 * in each.
 */
const ENGINE_FILES = [
  ['lib', '.js'],
  [path.join('src', 'plugins'), '.js'],
  [path.join('src', 'svg-icons'), '.svg'],
];

const digest = (value) =>
  crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Every file under a folder with an extension, by its path from the folder. */
function filesUnder(folder, extension, prefix = '') {
  let entries;
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const name = `${prefix}${entry.name}`;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) return filesUnder(full, extension, `${name}/`);
    return name.endsWith(extension) ? [[name, full]] : [];
  });
}

const engineKeys = new Map();

/**
 * A key of the engine in a folder: its version and the text of its code. The
 * same for the same engine wherever it is, and read once a run.
 *
 * @param {string} [packageDir] - The package's folder; this package's.
 * @returns {string}
 */
function engineKey(packageDir = PACKAGE_DIR) {
  const read = () => {
    let version = null;
    try {
      ({ version } = JSON.parse(
        fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'),
      ));
    } catch {
      // No version to read: the code says enough.
    }
    const files = ENGINE_FILES.flatMap(([folder, extension]) =>
      filesUnder(path.join(packageDir, folder), extension).map(
        ([name, full]) => [
          `${folder.split(path.sep).join('/')}/${name}`,
          fs.readFileSync(full, 'utf8'),
        ],
      ),
    );
    return digest([version, files.sort(([a], [b]) => (a < b ? -1 : 1))]);
  };
  // A test changes the files of a folder of its own, so only this package's
  // key is kept.
  if (packageDir !== PACKAGE_DIR) return read();
  if (!engineKeys.has(packageDir)) engineKeys.set(packageDir, read());
  return engineKeys.get(packageDir);
}

/**
 * What `remark-reference-item.js` reads for the link on a quiz's card: where
 * the course is on Canvas, by the environment or by `.canvas-sync.json`, and
 * the id of each quiz there. No other row and no other field: a sync changes
 * the file every time, and a page is made from none of the rest.
 */
function canvasInputs(projectDir) {
  const syncFile = readSyncFile(syncFilePath(projectDir));
  const quizzes = [...(syncFile?.items ?? [])]
    .filter(([, row]) => row.canvas_type === 'quiz')
    .map(([itemPath, row]) => [itemPath, row.canvas_id ?? null])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return [
    process.env.CANVAS_API_URL ?? null,
    process.env.CANVAS_COURSE_ID ?? null,
    syncFile ? [syncFile.canvasBaseUrl, syncFile.courseId, quizzes] : null,
  ];
}

/** The address a page gives itself, which Docusaurus reads from `slug` or else
 *  makes of `id`. */
function ownAddress(file) {
  try {
    const { data } = parseFrontmatter(fs.readFileSync(file, 'utf8'), file);
    return [data.slug ?? null, data.id ?? null];
  } catch {
    // Unreadable or refused: the build reports that on its own.
    return null;
  }
}

/**
 * What a link in a page is made from besides its address: whether the file it
 * leads to is there, in `course/` or in `static/`, and the address of a page.
 * Docusaurus writes both into the page that holds the link and keeps neither
 * among what the page depends on. Names, and of a page its own address, so that
 * editing a page or a file changes nothing here. A name with a dot in front is
 * left out: the system writes `.DS_Store` by itself.
 */
function linkInputs(projectDir) {
  return ['course', 'static'].map((folder) =>
    filesUnder(path.join(projectDir, folder), '')
      .filter(([name]) => !/(?:^|\/)\./.test(name))
      .map(([name, full]) =>
        folder === 'course' && /\.mdx?$/i.test(name)
          ? [name, ownAddress(full)]
          : [name],
      )
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/**
 * The keys of what the pages of a project are made from.
 *
 * @param {string} projectDir - The course project.
 * @returns {{engine: string, theme: string, canvas: string, markdown: string,
 *   links: string}}
 */
function pageInputs(projectDir) {
  return {
    engine: engineKey(),
    // The colour `remark-gfm-alerts.js` paints the icon of each kind in.
    theme: digest(loadTheme(projectDir).alerts),
    canvas: digest(canvasInputs(projectDir)),
    // Whether a `.md` page is read as MDX. The labels of the alerts and the cards
    // are options of the plugins that write them, so those need no key.
    markdown: digest(loadCourseConfig(projectDir).markdown),
    links: digest(linkInputs(projectDir)),
  };
}

/** The plugin that takes those keys as its options, and leaves a page alone. */
function remarkPageInputs() {
  return () => {};
}

module.exports = { engineKey, pageInputs, remarkPageInputs };
