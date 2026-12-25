const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const log = require('../../cli/logger');
const { RefusalError } = require('../errors');
const { locateMistake, reasonOf } = require('../yaml-mistake');
const { readSettings } = require('./config-schema');
const { DEFAULT_LANGUAGE, getLabels } = require('./labels');
const { findLicense } = require('./footer');

const CONFIG_FILENAME = 'course.config.yml';

/** Set by a run that reports the config's problems itself: this process and
 *  every child it starts then warn about none of them (`cli/check.js`,
 *  `cli/validate.js`). */
const PROBLEMS_GIVEN_VARIABLE = 'CW_CONFIG_PROBLEMS_GIVEN';

/** Built-in defaults for the two "pick a look" keys. The names they resolve to
 *  are validated where they are used — lib/config/theme.js for the theme,
 *  lib/export/style-resolver.js for the export style — so this module stays
 *  free of both. */
const DEFAULT_THEME_NAME = 'github';
const DEFAULT_EXPORT_STYLE = 'generic';

/** Where `check-links` looks when `checks.links.roots` is unset: the course
 *  itself, and nothing else. */
const DEFAULT_CHECK_LINK_ROOTS = Object.freeze(['course']);

/** The site footer's notice when `footer.text` is unset. `{year}` becomes the
 *  year of the build, in lib/config/footer.js. */
const DEFAULT_FOOTER_TEXT = 'Copyright © {year}';

/** Cache per resolved root dir: the file is read once per process. */
const cache = new Map();

/**
 * The mapping course.config.yml holds, as written: `{}` for a missing or empty
 * file, and a throw for one that does not parse or is not a mapping.
 *
 * @param {string} root - Resolved project root.
 * @returns {object}
 */
function readConfigData(root) {
  const filePath = path.join(root, CONFIG_FILENAME);
  let data = null;
  if (fs.existsSync(filePath)) {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (raw.trim()) {
      try {
        // A file of comments alone holds no YAML document, which `load`
        // throws on: it sets nothing, like an empty file.
        data = yaml.loadAll(raw).length === 0 ? null : yaml.load(raw);
      } catch (err) {
        const { line, advice } = locateMistake(
          raw.split(/\r?\n/),
          err.mark?.line ?? 0,
        );
        throw new RefusalError(
          `${CONFIG_FILENAME}:${line}: this is not valid YAML ` +
            `(${reasonOf(err)}). ${advice || 'Correct that line.'}`,
        );
      }
      if (data != null && (typeof data !== 'object' || Array.isArray(data))) {
        throw new RefusalError(
          `${CONFIG_FILENAME} holds no settings. Write each as a line of its ` +
            'own with a space after the colon, such as `title: Loops`.',
        );
      }
    }
  }
  return data || {};
}

/**
 * The `commands:` list alone, read without a word: no warning and no cache
 * entry.
 *
 * `cli/index.js` needs the list before commander has parsed anything, to
 * register the commands it names. `loadCourseConfig` warns about whatever else
 * is wrong with the file, and there that is too early twice over. `--quiet` is
 * not known yet. And most commands never read the config, so a course with one
 * stray key would get its warning on every run, `--help` included, and on the
 * stderr of every command the VS Code extension runs silently, where a line
 * from a run that succeeded becomes a notification.
 *
 * So this returns what `loadCourseConfig(rootDir).commands` would and prints
 * nothing. The first command that loads the config gives every warning as
 * before, the one about a `commands:` of the wrong shape among them. That
 * one is handed to `onWarning` here instead, for the caller that has to
 * explain later why a command the course lists was never registered.
 *
 * @param {string} [rootDir] - Project root. Defaults to the CLI's PROJECT_ROOT.
 * @param {(message: string) => void} [onWarning] - Gets what would have been
 *   warned about `commands:`. Defaults to dropping it.
 * @returns {string[]}
 * @throws {Error} When the file does not parse, as `loadCourseConfig` does.
 */
function readCommandFiles(rootDir, onWarning = () => {}) {
  const root = path.resolve(
    rootDir || require('../../cli/project-root').PROJECT_ROOT,
  );
  const { settings, problems } = readSettings(readConfigData(root));
  for (const { path: key, message } of problems) {
    if (key === 'commands') onWarning(ignored(message));
  }
  return texts(settings.commands);
}

/** A problem as the warning of a command that goes on without the value. */
function ignored(message) {
  return `[course-config] Ignored in ${CONFIG_FILENAME}: ${message}`;
}

/**
 * What is wrong with the settings of a course, one sentence each: a key the
 * schema does not have, and a value of the wrong type or outside a closed set.
 * `validate` makes an error of each; every other command warns.
 *
 * @param {string} [rootDir] - Project root. Defaults to the CLI's PROJECT_ROOT.
 * @returns {string[]}
 * @throws {RefusalError} When the file does not parse.
 */
function configProblems(rootDir) {
  const root = path.resolve(
    rootDir || require('../../cli/project-root').PROJECT_ROOT,
  );
  return readSettings(readConfigData(root)).problems.map(
    ({ message }) => `${CONFIG_FILENAME}: ${message}`,
  );
}

/**
 * Leave the config's problems to the caller, which reports them once: neither
 * this process nor a child of it warns about them from here on.
 */
function silenceConfigWarnings() {
  process.env[PROBLEMS_GIVEN_VARIABLE] = '1';
}

/**
 * Load course.config.yml and resolve the course title, language, labels, theme,
 * export style, pre-ship checks and site footer.
 *
 * A missing (or empty) config file is fine — everything falls back to the
 * built-in `en` set, so neither `npx coursewright` nor the Docusaurus build depends
 * on the file existing. A file that exists but cannot be parsed throws:
 * an authored-but-broken config should fail loudly, not silently anglicise
 * a course. What the schema does not allow (`config-schema.js`) is left out with
 * a warning, through cli/logger so `--quiet` covers it like every other CLI
 * line; `validate`, and `check` through it, fails on the same list. The logger
 * requires nothing and defaults to plain console output, so a Docusaurus build
 * that loads this module gets the same warnings it always did.
 *
 * @param {string} [rootDir] - Project root containing course.config.yml.
 *   Defaults to the CLI's PROJECT_ROOT; lib/site/create-config.js passes the
 *   project.
 * @returns {{ title: string, tagline: string, favicon: string,
 *   language: string, labels: object,
 *   theme: string, export: { style: string, number_headings: boolean },
 *   checks: { links: { roots: string[] }, extra: string[] },
 *   commands: string[],
 *   footer: { text: string, license: string|null, credit: boolean },
 *   markdown: { mdx: boolean } }} Frozen resolved
 *   config. `title` is never empty — Docusaurus requires one — and falls back
 *   to the language's generic course label. `theme` and `export.style` are
 *   names or paths, resolved to files by their consumers. `favicon` is the
 *   site icon as a path inside the project's `static/` folder, or empty for
 *   the one the package ships; lib/site/create-config.js checks the file.
 *   `export.number_headings` is whether PDF and DOCX exports number their
 *   headings. `checks` is what
 *   `check` and `check-links` read: the roots the link check scans, and the
 *   subcommands `check` runs after its built-in list. `commands` lists the
 *   project-relative files that register custom commands. `footer` is what
 *   the website prints under every page: the notice as authored markdown (empty
 *   for none), the SPDX identifier of a Creative Commons licence button or
 *   null, and whether the Coursewright credit shows. `markdown.mdx` is
 *   whether the website reads a `.md` page as MDX rather than as GitHub
 *   Flavored Markdown; off unless the course opts in.
 */
function loadCourseConfig(rootDir) {
  const root = path.resolve(
    rootDir || require('../../cli/project-root').PROJECT_ROOT,
  );
  if (cache.has(root)) return cache.get(root);

  const { settings, problems } = readSettings(readConfigData(root));
  if (!process.env[PROBLEMS_GIVEN_VARIABLE]) {
    for (const { message } of problems) log.warn(ignored(message));
  }

  const language = settings.language
    ? text(settings.language).toLowerCase()
    : DEFAULT_LANGUAGE;
  // The title falls back to a label, so labels have to be resolved first.
  const labels = getLabels(language, settings.labels);
  const { export: exports = {}, checks = {}, footer = {} } = settings;
  const roots = texts(checks.links?.roots);

  const config = deepFreeze({
    title: text(settings.title) || labels.export.course_title,
    tagline: text(settings.tagline),
    favicon: text(settings.favicon),
    language,
    labels,
    // Names or paths, passed through as authored: whether one resolves is
    // checked where it is used.
    theme: text(settings.theme) || DEFAULT_THEME_NAME,
    export: {
      style: text(exports.style) || DEFAULT_EXPORT_STYLE,
      number_headings: exports.number_headings ?? false,
    },
    checks: {
      // No root at all would make check-links a check of nothing, silently
      // green.
      links: { roots: roots.length > 0 ? roots : DEFAULT_CHECK_LINK_ROOTS },
      extra: texts(checks.extra),
    },
    // Project-relative files, each a custom command. cli/custom-commands.js
    // loads them and says so when one is not there.
    commands: texts(settings.commands),
    footer: {
      // Unset is the default notice, and an empty string is no notice at all.
      text: footer.text === undefined ? DEFAULT_FOOTER_TEXT : text(footer.text),
      // `none`, like leaving it out, is no button.
      license: findLicense(text(footer.license)),
      credit: footer.credit ?? true,
    },
    // `mdx: true` makes the website compile a `.md` page as MDX again, as 1.x
    // and the 2.0 betas did (lib/site/create-config.js).
    markdown: { mdx: settings.markdown?.mdx ?? false },
  });
  cache.set(root, config);
  return config;
}

/** A setting as trimmed text: a number is one too, and unset is empty. */
function text(value) {
  return value === undefined ? '' : String(value).trim();
}

/** A list setting as trimmed texts, empty when it is unset. */
function texts(values = []) {
  return values.map(text);
}

function deepFreeze(obj) {
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') deepFreeze(value);
  }
  return Object.freeze(obj);
}

/** Test hook: forget cached configs so a test can vary the file contents. */
function _clearCache() {
  cache.clear();
}

module.exports = {
  CONFIG_FILENAME,
  DEFAULT_CHECK_LINK_ROOTS,
  DEFAULT_EXPORT_STYLE,
  DEFAULT_FOOTER_TEXT,
  DEFAULT_THEME_NAME,
  configProblems,
  loadCourseConfig,
  readCommandFiles,
  silenceConfigWarnings,
  _clearCache,
};
