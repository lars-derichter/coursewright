const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const log = require('../../cli/logger');
const {
  DEFAULT_LANGUAGE,
  LABEL_SETS,
  getLabels,
  validateOverrides,
} = require('./labels');
const { findLicense } = require('./footer');

const CONFIG_FILENAME = 'course.config.yml';

/** Keys the file may contain. Anything else warns and is ignored. */
const KNOWN_KEYS = [
  'title',
  'tagline',
  'favicon',
  'language',
  'labels',
  'theme',
  'export',
  'checks',
  'commands',
  'footer',
  'markdown',
];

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
        data = yaml.load(raw);
      } catch (err) {
        throw new Error(`Cannot parse ${CONFIG_FILENAME}: ${err.message}`, {
          cause: err,
        });
      }
      if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        throw new Error(
          `${CONFIG_FILENAME} must be a YAML mapping (${KNOWN_KEYS.join(', ')})`,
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
 * warning is handed to `onWarning` here instead, for the caller that has to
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
  return readList(readConfigData(root).commands, [], 'commands', onWarning);
}

/**
 * Load course.config.yml and resolve the course title, language, labels, theme,
 * export style, pre-ship checks and site footer.
 *
 * A missing (or empty) config file is fine — everything falls back to the
 * built-in `en` set, so neither `npx coursewright` nor the Docusaurus build depends
 * on the file existing. A file that exists but cannot be parsed throws:
 * an authored-but-broken config should fail loudly, not silently anglicise
 * a course. Unknown languages and unknown label keys only warn, through
 * cli/logger so `--quiet` covers them like every other CLI line. The logger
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

  const data = readConfigData(root);

  for (const key of Object.keys(data)) {
    if (!KNOWN_KEYS.includes(key)) {
      log.warn(
        `[course-config] Ignoring unknown key "${key}" in ${CONFIG_FILENAME}`,
      );
    }
  }

  let language = DEFAULT_LANGUAGE;
  if (data.language != null) {
    const requested = String(data.language).trim().toLowerCase();
    if (LABEL_SETS[requested]) {
      language = requested;
    } else {
      log.warn(
        `[course-config] Unknown language "${data.language}" in ${CONFIG_FILENAME}, ` +
          `falling back to "${DEFAULT_LANGUAGE}"`,
      );
    }
  }

  for (const problem of validateOverrides(data.labels)) {
    log.warn(`[course-config] Ignoring ${problem} in ${CONFIG_FILENAME}`);
  }

  const theme = readName(data.theme, DEFAULT_THEME_NAME, 'theme');

  if (
    data.export != null &&
    (typeof data.export !== 'object' || Array.isArray(data.export))
  ) {
    log.warn(
      `[course-config] Ignoring "export" in ${CONFIG_FILENAME}: expected a mapping`,
    );
  }
  const exportSettings =
    data.export && !Array.isArray(data.export) ? data.export : {};
  for (const key of Object.keys(exportSettings)) {
    if (key !== 'style' && key !== 'number_headings') {
      log.warn(
        `[course-config] Ignoring unknown key "export.${key}" in ${CONFIG_FILENAME}`,
      );
    }
  }

  const checks = readChecks(data.checks);
  // Project-relative files, each a custom command. Only the shape is checked
  // here; cli/custom-commands.js loads them and fails on a file that is not
  // there.
  const commands = readList(data.commands, [], 'commands');
  const footer = readFooter(data.footer);
  const markdown = readMarkdown(data.markdown);

  // The title falls back to a label, so labels have to be resolved first.
  const labels = getLabels(language, data.labels);
  const config = Object.freeze({
    title: readName(data.title, labels.export.course_title, 'title'),
    tagline: readText(data.tagline, 'tagline'),
    favicon: readText(data.favicon, 'favicon'),
    language,
    labels: deepFreeze(labels),
    theme,
    export: Object.freeze({
      style: readName(
        exportSettings.style,
        DEFAULT_EXPORT_STYLE,
        'export.style',
      ),
      number_headings: readFlag(
        exportSettings.number_headings,
        false,
        'export.number_headings',
      ),
    }),
    checks: deepFreeze(checks),
    commands: Object.freeze(commands),
    footer: Object.freeze(footer),
    markdown: Object.freeze(markdown),
  });
  cache.set(root, config);
  return config;
}

/**
 * Read a required scalar — the course title, or a theme or export-style name:
 * a non-empty string, trimmed. Theme and style values may be a built-in name or
 * a path, so they are passed through as authored; only the shape is checked
 * here.
 */
function readName(value, fallback, keyName) {
  if (value == null) return fallback;
  if (typeof value === 'object') {
    log.warn(
      `[course-config] Ignoring "${keyName}" in ${CONFIG_FILENAME}: expected a string`,
    );
    return fallback;
  }
  const name = String(value).trim();
  if (!name) {
    log.warn(
      `[course-config] Ignoring empty "${keyName}" in ${CONFIG_FILENAME}`,
    );
    return fallback;
  }
  return name;
}

/**
 * Read an optional free-text scalar. Unlike readName, an empty value is
 * legitimate rather than a mistake — no tagline is the normal case, and it is
 * also what Docusaurus itself defaults to — so it never warns about emptiness.
 */
function readText(value, keyName) {
  if (value == null) return '';
  if (typeof value === 'object') {
    log.warn(
      `[course-config] Ignoring "${keyName}" in ${CONFIG_FILENAME}: expected a string`,
    );
    return '';
  }
  return String(value).trim();
}

/**
 * Read an optional boolean. YAML already turns `true`/`false` into booleans, so
 * anything else is a typo (a quoted "false", a stray word) and warns rather
 * than being coerced: "false" would otherwise switch the feature on.
 */
function readFlag(value, fallback, keyName) {
  if (value == null) return fallback;
  if (typeof value !== 'boolean') {
    log.warn(
      `[course-config] Ignoring "${keyName}" in ${CONFIG_FILENAME}: expected true or false`,
    );
    return fallback;
  }
  return value;
}

/**
 * Read the `checks:` mapping: the folders `check-links` scans and the extra
 * subcommands `check` runs after its built-in list. A value of the wrong shape
 * warns and falls back, entry by entry where it can, so one typo does not
 * switch every check off.
 */
function readChecks(value) {
  const defaults = { links: { roots: DEFAULT_CHECK_LINK_ROOTS }, extra: [] };
  if (value == null) return defaults;
  if (typeof value !== 'object' || Array.isArray(value)) {
    log.warn(
      `[course-config] Ignoring "checks" in ${CONFIG_FILENAME}: expected a mapping`,
    );
    return defaults;
  }
  for (const key of Object.keys(value)) {
    if (key !== 'links' && key !== 'extra') {
      log.warn(
        `[course-config] Ignoring unknown key "checks.${key}" in ${CONFIG_FILENAME}`,
      );
    }
  }

  let links = value.links;
  if (links != null && (typeof links !== 'object' || Array.isArray(links))) {
    log.warn(
      `[course-config] Ignoring "checks.links" in ${CONFIG_FILENAME}: expected a mapping`,
    );
    links = null;
  }
  links = links || {};
  for (const key of Object.keys(links)) {
    if (key !== 'roots') {
      log.warn(
        `[course-config] Ignoring unknown key "checks.links.${key}" in ${CONFIG_FILENAME}`,
      );
    }
  }

  // No root at all would make check-links a check of nothing, silently green.
  let roots = readList(
    links.roots,
    DEFAULT_CHECK_LINK_ROOTS,
    'checks.links.roots',
  );
  if (roots.length === 0) {
    log.warn(
      `[course-config] Ignoring empty "checks.links.roots" in ${CONFIG_FILENAME}`,
    );
    roots = DEFAULT_CHECK_LINK_ROOTS;
  }

  const extra = readList(value.extra, [], 'checks.extra').filter((entry) => {
    if (!runsCheck(entry)) return true;
    log.warn(
      `[course-config] Ignoring "${entry}" under "checks.extra" in ${CONFIG_FILENAME}: ` +
        'it is the command that runs this list, so it would start itself again ' +
        'without end. Remove the line.',
    );
    return false;
  });

  return { links: { roots }, extra };
}

/** What an author may put in front of a command that the list does not need. */
const LAUNCHERS = new Set([
  'npx',
  'npm',
  'yarn',
  'pnpm',
  'run',
  'run-script',
  'coursewright',
]);

/**
 * Whether an entry of `checks.extra` is `check` itself: `check` with or without
 * flags, or a way of typing it in a terminal (`npx coursewright check`,
 * `npm run check`). An entry that reaches `check` through a command of the
 * course's own cannot be told from here; `cli/check.js` stops that one.
 */
function runsCheck(entry) {
  const words = entry.split(/\s+/).filter((word) => !word.startsWith('-'));
  return words.find((word) => !LAUNCHERS.has(word)) === 'check';
}

/**
 * Read the `markdown:` mapping. Its one key, `mdx`, is the opt-in that makes
 * the website compile a `.md` page as MDX again, as 1.x and the 2.0 betas did.
 * Off, a `.md` page is GitHub Flavored Markdown and only an `.mdx` file is MDX
 * (lib/site/create-config.js).
 */
function readMarkdown(value) {
  const markdown = { mdx: false };
  if (value == null) return markdown;
  if (typeof value !== 'object' || Array.isArray(value)) {
    log.warn(
      `[course-config] Ignoring "markdown" in ${CONFIG_FILENAME}: expected a mapping`,
    );
    return markdown;
  }
  for (const key of Object.keys(value)) {
    if (key !== 'mdx') {
      log.warn(
        `[course-config] Ignoring unknown key "markdown.${key}" in ${CONFIG_FILENAME}`,
      );
    }
  }
  markdown.mdx = readFlag(value.mdx, false, 'markdown.mdx');
  return markdown;
}

/**
 * Read the `footer:` mapping: the notice, the licence button and the credit.
 * Each entry falls back on its own, so a typo in one keeps the other two.
 *
 * `text` cannot go through readText, which reads unset and empty alike: here
 * unset means the default notice, and an empty string means no notice at all.
 */
function readFooter(value) {
  const footer = { text: DEFAULT_FOOTER_TEXT, license: null, credit: true };
  if (value == null) return footer;
  if (typeof value !== 'object' || Array.isArray(value)) {
    log.warn(
      `[course-config] Ignoring "footer" in ${CONFIG_FILENAME}: expected a mapping`,
    );
    return footer;
  }
  for (const key of Object.keys(value)) {
    if (key !== 'text' && key !== 'license' && key !== 'credit') {
      log.warn(
        `[course-config] Ignoring unknown key "footer.${key}" in ${CONFIG_FILENAME}`,
      );
    }
  }

  if (value.text != null) {
    if (typeof value.text === 'object') {
      log.warn(
        `[course-config] Ignoring "footer.text" in ${CONFIG_FILENAME}: expected a string`,
      );
    } else {
      footer.text = String(value.text).trim();
    }
  }

  if (value.license != null) {
    // `none` is the explicit way to say "no button", so it does not warn.
    const requested = String(value.license).trim();
    if (typeof value.license === 'object') {
      log.warn(
        `[course-config] Ignoring "footer.license" in ${CONFIG_FILENAME}: expected a string`,
      );
    } else if (findLicense(requested)) {
      footer.license = findLicense(requested);
    } else if (requested.toLowerCase() !== 'none') {
      log.warn(
        `[course-config] Ignoring "footer.license" in ${CONFIG_FILENAME}: ` +
          `unknown licence "${requested}"`,
      );
    }
  }

  footer.credit = readFlag(value.credit, true, 'footer.credit');
  return footer;
}

/**
 * Read a list of non-empty strings, trimmed. Anything but a list warns and
 * falls back whole; an entry that is not a string, or is blank, is dropped
 * with a warning and the rest is kept.
 */
function readList(value, fallback, keyName, warn = log.warn) {
  if (value == null) return fallback;
  if (!Array.isArray(value)) {
    warn(
      `[course-config] Ignoring "${keyName}" in ${CONFIG_FILENAME}: expected a list`,
    );
    return fallback;
  }
  const items = [];
  for (const entry of value) {
    const text =
      entry == null || typeof entry === 'object' ? '' : String(entry).trim();
    if (!text) {
      warn(
        `[course-config] Ignoring an entry of "${keyName}" in ${CONFIG_FILENAME}: expected a string`,
      );
      continue;
    }
    items.push(text);
  }
  return items;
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
  loadCourseConfig,
  readCommandFiles,
  _clearCache,
};
