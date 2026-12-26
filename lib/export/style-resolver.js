const fs = require('fs');
const path = require('path');
const { PACKAGE_ROOT, PROJECT_ROOT } = require('../../cli/project-root');
const { RefusalError } = require('../errors');
const { refuseOutsideProject } = require('../paths/contain');
const { visible } = require('../visible-text');
const {
  loadCourseConfig,
  DEFAULT_EXPORT_STYLE,
} = require('../config/course-config');

/** Root of the shipped export styles: shared pipeline files at the top, one
 *  subfolder per style. Part of the package, wherever the project is. */
const STYLES_DIR = path.join(PACKAGE_ROOT, 'export-styles');

/** Per-file overrides live here and win over the selected style. The
 *  project's own folder, which no update of the package touches. */
const USER_DIR = path.join(PROJECT_ROOT, 'sources', 'export-style');

/** Files that drive the pandoc pipeline itself rather than the look, so every
 *  style shares one copy. */
const SHARED_ASSETS = ['filter.lua', 'defaults.yml', 'sample.md'];

/** What a style's folder holds for pandoc rather than for the template. */
const PIPELINE_FILES = new Set([
  ...SHARED_ASSETS,
  'template.typ',
  'reference.docx',
]);

/** The built-in export styles, by name: the folders the package ships. */
function builtInStyles() {
  return fs
    .readdirSync(STYLES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/**
 * Turn an `export.style` value into a directory.
 *
 * A bare name (`generic`) selects a built-in under the package's
 * export-styles/. Anything containing a separator is a path relative to the
 * project root, which is how you point at a style you keep in sources/.
 */
function resolveStyleDir(name, root = PROJECT_ROOT) {
  if (name.includes('/') || name.includes(path.sep)) {
    return path.resolve(root, name);
  }
  return path.join(STYLES_DIR, name);
}

/**
 * Resolve one style asset by precedence: explicit override > user override in
 * sources/export-style/ > the selected style (or, for shared pipeline files,
 * the root of export-styles/).
 *
 * @param {string} filename - e.g. 'template.typ'.
 * @param {string} [override] - Explicit path from a CLI flag.
 * @param {string} [styleDir] - The selected style's directory.
 * @returns {string} Absolute path to the asset to use.
 */
function resolveAsset(
  filename,
  override,
  styleDir = resolveStyleDir(DEFAULT_EXPORT_STYLE),
) {
  if (override) return path.resolve(process.cwd(), override);
  const userPath = path.join(USER_DIR, filename);
  if (fs.existsSync(userPath)) return userPath;
  const base = SHARED_ASSETS.includes(filename) ? STYLES_DIR : styleDir;
  return path.join(base, filename);
}

/**
 * Resolve an optional style asset by the same precedence, returning null when
 * neither the user nor the style's copy exists.
 *
 * @param {string} filename - e.g. 'logo.png' or 'fonts'.
 * @param {string} styleDir - The selected style's directory.
 * @returns {string|null} Absolute path, or null when absent.
 */
function resolveOptionalAsset(filename, styleDir) {
  const userPath = path.join(USER_DIR, filename);
  if (fs.existsSync(userPath)) return userPath;
  const stylePath = path.join(styleDir, filename);
  if (fs.existsSync(stylePath)) return stylePath;
  return null;
}

/**
 * The files of a style its template may read, by file name: what lies directly
 * in the style's folder, and over that in sources/export-style/. The logo is
 * one of them. What the pipeline reads itself is left out, and so is a
 * subfolder: `fonts/` reaches Typst another way.
 *
 * @param {string} styleDir - The selected style's directory.
 * @param {string} [userDir]
 * @returns {Map<string, string>} File name to absolute path.
 */
function styleFiles(styleDir, userDir = USER_DIR) {
  const files = new Map();
  for (const dir of [styleDir, userDir]) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      if (name.startsWith('.') || PIPELINE_FILES.has(name)) continue;
      const file = path.join(dir, name);
      if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
        files.set(name, file);
      }
    }
  }
  return files;
}

/**
 * A path as a message names it: relative to the project when it lies inside
 * it, which every built-in does in the 1.x layout, and absolute when it does
 * not, because `../../node_modules/…` is no path to act on.
 *
 * @param {string} target - Absolute path.
 * @param {string} [root] - The project root.
 * @returns {string}
 */
function displayPath(target, root = PROJECT_ROOT) {
  const relative = path.relative(root, target);
  const outside =
    !relative || relative.startsWith('..') || path.isAbsolute(relative);
  return visible(outside ? target : relative);
}

/** Fail with a path the user can act on rather than handing pandoc a file that
 *  is not there and letting it complain about a temp directory. */
function requireAsset(filePath, filename, styleName) {
  if (!fs.existsSync(filePath)) {
    throw new Error(
      `Export style "${visible(styleName)}" has no ${filename} (looked in ` +
        `${displayPath(filePath)}). Add the file, pick another ` +
        `style with --style, or override it in sources/export-style/.`,
    );
  }
  return filePath;
}

/**
 * Resolve the full set of style assets for an export.
 *
 * @param {object} [flags]
 * @param {string} [flags.style] - Style name or path, overriding course.config.yml.
 * @param {boolean} [flags.inProject] - Hold `style` to the project, as the one
 *   in course.config.yml always is. `--style` is for one export on one
 *   computer, and may come from anywhere.
 * @param {string} [flags.template] - Override for template.typ.
 * @param {string} [flags.referenceDoc] - Override for reference.docx.
 * @returns {{ name: string, dir: string, template: string, referenceDoc: string,
 *   filter: string, defaultsFile: string, sample: string, logo: string|null,
 *   fontsDir: string|null, files: Map<string, string> }}
 */
function resolveStyle(flags = {}) {
  const name = flags.style || loadCourseConfig().export.style;
  const dir = resolveStyleDir(name);
  const isPath = name.includes('/') || name.includes(path.sep);
  if (isPath && (!flags.style || flags.inProject)) {
    refuseOutsideProject(
      PROJECT_ROOT,
      dir,
      `The export style "${name}"${flags.style ? '' : ' in course.config.yml'}`,
      'sources/my-style',
    );
  }
  if (!fs.existsSync(dir)) {
    const names = builtInStyles();
    const builtIns =
      names.length === 1
        ? `The built-in style is ${names[0]}`
        : `The built-in styles are ${names.join(', ')}`;
    throw new RefusalError(
      (isPath
        ? `The export style "${visible(name)}" names no folder: ${displayPath(dir)} ` +
          'does not exist. '
        : `"${visible(name)}" is not a built-in export style. `) +
        `${builtIns}; ` +
        '`export.style` in course.config.yml, and --style, also take the ' +
        'path of a style folder in the project, such as sources/my-style. ' +
        'See node_modules/coursewright/docs/export-styling.md.',
    );
  }

  const template = resolveAsset('template.typ', flags.template, dir);
  const referenceDoc = resolveAsset('reference.docx', flags.referenceDoc, dir);

  return {
    name,
    dir,
    template: requireAsset(template, 'template.typ', name),
    referenceDoc: requireAsset(referenceDoc, 'reference.docx', name),
    filter: resolveAsset('filter.lua', flags.filter, dir),
    defaultsFile: resolveAsset('defaults.yml', flags.defaults, dir),
    sample: resolveAsset('sample.md', flags.sample, dir),
    // Cover logo and Typst font directory are optional: exports degrade
    // gracefully (no logo on the cover, fallback fonts) when they are absent.
    logo: resolveOptionalAsset('logo.png', dir),
    fontsDir: resolveOptionalAsset('fonts', dir),
    files: styleFiles(dir),
  };
}

module.exports = {
  builtInStyles,
  displayPath,
  resolveStyle,
  resolveAsset,
  resolveOptionalAsset,
  resolveStyleDir,
  styleFiles,
  SHARED_ASSETS,
  STYLES_DIR,
  USER_DIR,
};
