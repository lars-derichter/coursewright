const fs = require('fs');
const path = require('path');

const { RefusalError } = require('../errors');
const { refuseOutsideProject } = require('../paths/contain');
const { visible } = require('../visible-text');
const { loadCourseConfig } = require('./course-config');

/** Built-in themes live here in the package, one CSS file each. */
const THEMES_SUBDIR = path.join('src', 'css', 'themes');

/** The package's own copy, found through `__dirname` as
 *  lib/convert/alert-icons.js finds its icons: a built-in ships with the
 *  package, wherever the course project is. */
const THEMES_DIR = path.join(__dirname, '..', '..', THEMES_SUBDIR);

const DEFAULT_THEME = 'github';

/** Every token this project reads is namespaced, so a user's own CSS in the
 *  same file is ignored rather than mistaken for a design token. */
const TOKEN_PREFIX = '--cw-';

/** The six alert kinds, in the order they are documented. Mirrors ICON_FILES
 *  in lib/convert/alert-icons.js and the alert kinds in
 *  export-styles/filter.lua. */
const ALERT_KINDS = ['note', 'tip', 'important', 'warning', 'caution', 'check'];

/** The tokens a theme has to carry beyond the alert pairs. Both draw tables:
 *  `border` is the cell border in a Canvas page (getTableStyles in
 *  lib/convert/markdown-to-html.js), on the site (`--ifm-color-emphasis-300`)
 *  and in the generic PDF template; `surface-subtle` fills the header row on
 *  all three and stripes every second row on the first two. Checked here so a
 *  theme missing one fails on the first load rather than on the first page that
 *  happens to hold a table. */
const REQUIRED_TOKENS = ['border', 'surface-subtle'];

/** Cache per resolved root dir: theme files are read once per process. */
const cache = new Map();

/**
 * Turn a `theme:` value into a file path.
 *
 * A bare name (`github`) selects a built-in under the package's
 * src/css/themes/. Anything containing a separator or ending in `.css` is
 * treated as a path relative to the project root, which is how you point at
 * your own theme in sources/.
 */
function resolveThemeFile(name, root) {
  if (name.includes('/') || name.includes(path.sep) || name.endsWith('.css')) {
    return path.resolve(root, name);
  }
  return path.join(THEMES_DIR, `${name}.css`);
}

/**
 * Extract `--cw-*` custom properties from a CSS file.
 *
 * Comments are stripped first so a commented-out declaration does not count.
 * `var(--cw-x)` references never match: a reference has no colon after the
 * name. Values may span lines (font stacks do), so whitespace is collapsed.
 *
 * @param {string} css
 * @returns {object} Token name without the prefix -> value.
 */
function parseTokens(css) {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const tokens = {};
  const declaration = new RegExp(
    `${TOKEN_PREFIX}([a-z0-9-]+)\\s*:\\s*([^;]+);`,
    'gi',
  );
  let match;
  while ((match = declaration.exec(withoutComments)) !== null) {
    tokens[match[1].toLowerCase()] = match[2].trim().replace(/\s+/g, ' ');
  }
  return tokens;
}

/** The built-in themes, by name: the CSS files the package ships. */
function builtInThemes() {
  return fs
    .readdirSync(THEMES_DIR)
    .filter((file) => file.endsWith('.css'))
    .map((file) => file.slice(0, -'.css'.length))
    .sort();
}

/**
 * Load the theme selected in course.config.yml.
 *
 * A theme that is not there is refused, naming the built-ins and the path
 * form: the theme colours the site, the Canvas pages and the exports, so
 * falling back to another would push the wrong colours to Canvas without a
 * word. A missing default theme is a broken install, refused the same way.
 *
 * @param {string} [rootDir] - Project root. Defaults to the CLI's PROJECT_ROOT;
 *   lib/site/create-config.js passes the project.
 * @returns {{ name: string, file: string, tokens: object, colors: object,
 *   alerts: object }} Frozen resolved theme. `colors` holds only the plain-hex
 *   tokens (what can be injected into Typst); `alerts` maps each kind to
 *   `{ fg, bg, title }`, `title` falling back to `fg`.
 */
function loadTheme(rootDir) {
  const root = path.resolve(
    rootDir || require('../../cli/project-root').PROJECT_ROOT,
  );
  if (cache.has(root)) return cache.get(root);

  const theme = readTheme(
    String(loadCourseConfig(root).theme || DEFAULT_THEME).trim(),
    root,
    'in course.config.yml ',
  );
  cache.set(root, theme);
  return theme;
}

/**
 * Read one theme, refusing it when it is not there or lacks a token: the one
 * `theme:` selects, or one `setup` is about to select.
 *
 * @param {string} name - A built-in's name, or a path relative to `root`.
 * @param {string} root - Resolved project root.
 * @param {string} [where] - Where the name stands, for a message, with a space
 *   after it.
 * @returns {object} As `loadTheme` returns it.
 * @throws {Error} A `RefusalError` when there is no such theme, or when it is
 *   outside the project, which is asked before the file is opened.
 */
function readTheme(name, root, where = '') {
  const file = resolveThemeFile(name, root);
  const isPath = path.dirname(file) !== THEMES_DIR;
  if (isPath) {
    refuseOutsideProject(
      root,
      file,
      `The theme "${name}" ${where}`.trimEnd(),
      'sources/my-theme.css',
    );
  }

  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) {
    const names = builtInThemes();
    const builtIns =
      names.length === 1
        ? `The built-in theme is ${names[0]}`
        : `The built-in themes are ${names.join(', ')}`;
    throw new RefusalError(
      (isPath
        ? `The theme "${visible(name)}" ${where}names no file: ${visible(file)} ${stat ? 'is a folder' : 'does not exist'}. `
        : `"${visible(name)}" ${where}is not a built-in theme. `) +
        `${builtIns}; \`theme:\` also takes the ` +
        'path of a CSS file in the project, such as sources/my-theme.css. ' +
        'See node_modules/coursewright/docs/customisation.md.',
    );
  }

  const tokens = parseTokens(fs.readFileSync(file, 'utf8'));

  const colors = {};
  for (const [key, value] of Object.entries(tokens)) {
    if (/^#[0-9a-f]{3,8}$/i.test(value)) colors[key] = value;
  }

  const alerts = {};
  for (const kind of ALERT_KINDS) {
    const fg = tokens[`alert-${kind}-fg`];
    const bg = tokens[`alert-${kind}-bg`];
    if (!fg || !bg) {
      throw new Error(
        `Theme ${visible(path.relative(root, file))} is missing ` +
          `${TOKEN_PREFIX}alert-${kind}-fg or ${TOKEN_PREFIX}alert-${kind}-bg`,
      );
    }
    // The title is text on `bg` and has to read at 4.5:1; `fg` also draws the
    // rule and the icon, where a brand hue is fine. A theme whose `fg` is
    // already dark enough leaves `title` out and gets `fg`.
    const title = tokens[`alert-${kind}-title`] || fg;
    alerts[kind] = Object.freeze({ fg, bg, title });
  }

  for (const token of REQUIRED_TOKENS) {
    if (!tokens[token]) {
      throw new Error(
        `Theme ${visible(path.relative(root, file))} is missing ${TOKEN_PREFIX}${token}`,
      );
    }
  }

  return Object.freeze({
    name,
    file,
    tokens: Object.freeze(tokens),
    colors: Object.freeze(colors),
    alerts: Object.freeze(alerts),
  });
}

/**
 * The theme's hex colours as pandoc variables, e.g. `cw-alert-note-fg`.
 * Non-hex tokens (font stacks, sizes) are left out: Typst gets its typography
 * from the export style, not from the theme.
 *
 * @param {object} theme - A resolved theme from loadTheme().
 * @returns {object} Pandoc variable name -> value.
 */
function themeVariables(theme) {
  const variables = {};
  for (const [key, value] of Object.entries(theme.colors)) {
    variables[`cw-${key}`] = value;
  }
  // Every alert title gets a variable, its fallback to `fg` resolved here, so
  // template.typ reads one name per kind whatever the theme declares.
  for (const [kind, { title }] of Object.entries(theme.alerts || {})) {
    const key = `cw-alert-${kind}-title`;
    if (!(key in variables) && /^#[0-9a-f]{3,8}$/i.test(title)) {
      variables[key] = title;
    }
  }
  return variables;
}

/** A short stable digest of the theme's colours, used to detect a theme change
 *  without storing the whole palette (see lib/canvas/icons.js). */
function themeFingerprint(theme) {
  const canonical = Object.entries(theme.colors)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}:${value}`)
    .join(';');
  return require('crypto')
    .createHash('sha1')
    .update(canonical)
    .digest('hex')
    .slice(0, 12);
}

/** Test hook: forget cached themes so a test can vary the file contents. */
function _clearCache() {
  cache.clear();
}

module.exports = {
  ALERT_KINDS,
  DEFAULT_THEME,
  builtInThemes,
  THEMES_DIR,
  THEMES_SUBDIR,
  loadTheme,
  parseTokens,
  readTheme,
  resolveThemeFile,
  themeVariables,
  themeFingerprint,
  _clearCache,
};
