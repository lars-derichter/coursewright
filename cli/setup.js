/**
 * `npx coursewright setup` — the first-run wizard for a new course.
 *
 * Asks its questions in dependency order: the course language comes first,
 * because it picks which README, course-context and writing-style template the
 * later questions copy. Writes course.config.yml, installs the language-matched
 * templates, and offers the two clean-ups a fresh course needs — removing the
 * built-in tutorial module, and connecting Canvas.
 *
 * `npx coursewright init` keeps its own job, the Canvas credentials, and this command
 * offers to run it at the end. That offer is Canvas's step, added by
 * `cli/canvas/index.js` through `addSetupStep`; the wizard knows no more of
 * Canvas than the step's question and whether it ran.
 *
 * course.config.yml is edited line by line rather than through js-yaml: a
 * load/dump round trip would drop every comment in the file, including the
 * commented-out `labels:` override block that documents the whole surface.
 */

const fs = require('fs');
const path = require('path');

const { PACKAGE_ROOT, PROJECT_ROOT } = require('./project-root');
const { prompt, createRL } = require('./module-utils');
const log = require('./logger');
const {
  loadCourseConfig,
  _clearCache,
} = require('../lib/config/course-config');
const { toPosixPath } = require('../lib/paths/posix');
const { parseFrontmatter } = require('../lib/convert/frontmatter');
const { LICENSES, findLicense } = require('../lib/config/footer');
const { readTheme } = require('../lib/config/theme');
const { RefusalError } = require('../lib/errors');
const { hashText } = require('../lib/project/hash');
const { loadYaml } = require('../lib/load-yaml');
const { resolveStyle } = require('../lib/export/style-resolver');
const { visible } = require('../lib/visible-text');

const CONFIG_FILE = path.join(PROJECT_ROOT, 'course.config.yml');
const TEMPLATES_DIR = path.join(PACKAGE_ROOT, 'templates');
const THEMES_DIR = path.join(PACKAGE_ROOT, 'src', 'css', 'themes');
const EXPORT_STYLES_DIR = path.join(PACKAGE_ROOT, 'export-styles');
const README_FILE = path.join(PROJECT_ROOT, 'README.md');
const WRITING_STYLE_FILE = path.join(
  PROJECT_ROOT,
  'context',
  'writing-style.md',
);
const COURSE_CONTEXT_FILE = path.join(
  PROJECT_ROOT,
  'context',
  'course-context.md',
);
const COURSE_INDEX_FILE = path.join(PROJECT_ROOT, 'course', 'index.md');
const TUTORIAL_MODULE = path.join(PROJECT_ROOT, 'course', '01-getting-started');

/**
 * How the shipped `course/index.md` names itself. In the Coursewright
 * repository that file is the landing page of coursewright.md, the site built
 * from `starter/course/`, so a course that still carries it is publishing a
 * pitch for the tooling to its students and setup should offer to replace it.
 *
 * Two forms carry that name. Since the page body lost its `# Title`, the name is
 * the frontmatter `title`; before that it was the body's H1. Both stay
 * recognised because no update ever touches `course/`: a course keeps the
 * `course/index.md` it started with, so a course from an older release may
 * still carry the older file, and that is exactly the one that needs the offer.
 */
const TOOLING_INDEX_TITLE = 'Write Your Course in Markdown';

/**
 * The picture on that landing page, which nothing else in the course shows, and
 * the hash of it as it was shipped.
 */
const TOOLING_INDEX_PICTURE = path.join(
  PROJECT_ROOT,
  'course',
  '_files',
  'buymeacoffee.svg',
);
const TOOLING_INDEX_PICTURE_HASH =
  'e352c690c8f6ecd576275a2e51397318fe05714e3e38cc69af133dd258d6cc62';

/** Where the tutorial module stays readable after a course deletes its copy. */
const TUTORIAL_REPOSITORY_URL =
  'https://github.com/lars-derichter/coursewright/tree/main/starter/course/01-getting-started';

/** The live copy of that module: Coursewright's own site. */
const TUTORIAL_SITE_URL = 'https://coursewright.md/';

/** Label-set languages, from lib/config/labels.js. */
const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'nl', label: 'Nederlands' },
];

/** The writing-style baselines in templates/, and what each one prescribes. */
const WRITING_STYLES = [
  { id: 'en', label: 'English, UK spelling' },
  { id: 'en-us', label: 'English, US spelling' },
  { id: 'nl-be', label: 'Nederlands, Vlaamse variant' },
  { id: 'nl', label: 'Nederlands, variant Nederland' },
];

/** The footer licence choices: every button lib/config/footer.js ships, and
 *  `none` for no button. */
const LICENSE_CHOICES = [
  ...Object.keys(LICENSES).map((id) => ({ id })),
  { id: 'none', label: 'no licence button' },
];

/** The H1 of a README a course replaces: the tooling's own, which a course
 * made from the 1.x template carries, and the starter's. The old project name
 * stays recognised so a clone from before the rename still gets the
 * replacement offer after pulling the update. */
const TOOLING_README_TITLES = [
  'Coursewright',
  'Coursewright Course',
  'Canvas Course Builder',
];

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

/**
 * Quote a scalar when plain YAML would misread it — a colon, a hash, a leading
 * or trailing space, or a word YAML reads as a boolean or null.
 */
function yamlScalar(value) {
  const s = String(value);
  const plain =
    s !== '' &&
    /^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/.test(s) &&
    !/\s$/.test(s) &&
    !/^(y|n|yes|no|true|false|on|off|null)$/i.test(s);
  if (plain) return s;
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** What sits between a key's colon and the comment behind its value. */
const VALUE =
  /[ \t]*(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|(?:(?![ \t]+#)[^\r\n])*)/.source;

/** The comment behind a value, with the space in front of it. */
const COMMENT = /([ \t]+#[^\r\n]*)?/.source;

/** The line ending the file is written with; LF for one without any. */
function lineEnding(source) {
  return source.includes('\r\n') ? '\r\n' : '\n';
}

/** `source` with `lines` below it, one blank line in between. */
function append(source, lines) {
  const eol = lineEnding(source);
  return [source.replace(/[\r\n]*$/, ''), '', ...lines, ''].join(eol);
}

/**
 * Set a top-level scalar key, keeping the file's comments and layout.
 *
 * Replaces the value where the key is already set, uncomments the key where it
 * ships commented out (`# tagline: ...`), and appends it otherwise. Both forms
 * match at column 0 only, so neither picks up a nested key of the same name:
 * `labels.glossary.title`, active or inside the commented `labels:` block,
 * is not the course title.
 *
 * Only the text of that one line changes: its ending, like that of every
 * other line, stays what it was, and so does a comment behind the value.
 */
function setScalar(source, key, value) {
  const rendered = `${key}: ${yamlScalar(value)}`;

  const active = new RegExp(
    `^${key}:${VALUE}${COMMENT}[ \\t]*(?=[\\r\\n]|(?![^]))`,
    'm',
  );
  if (active.test(source)) {
    return source.replace(active, (_, comment = '') => rendered + comment);
  }

  const commented = new RegExp(`^#[ \\t]?${key}:[^\\r\\n]*`, 'm');
  if (commented.test(source)) {
    return source.replace(commented, () => rendered);
  }

  return append(source, [rendered]);
}

/**
 * Set a scalar key inside a top-level block (`export:`, `footer:`), keeping
 * the file's comments and layout.
 *
 * Replaces the value where the block already sets the key, uncomments the key
 * where the block ships it commented out (`  # text: ...`), and otherwise adds
 * it as the block's first entry; a missing block is appended with the key in
 * it. Only lines inside the block are candidates, and the commented form has
 * to be indented, so a column-0 comment such as the commented `labels:` block
 * below it is never picked up.
 */
function setBlockScalar(source, block, key, value) {
  const rendered = `${key}: ${yamlScalar(value)}`;
  // Split on the `\n` alone, so a line of a CRLF file keeps its `\r` and is
  // put back with it.
  const lines = source.split('\n');
  const header = new RegExp(`^${block}:[ \\t]*(?:#.*)?\\r?$`);
  const start = lines.findIndex((line) => header.test(line));

  if (start === -1) return append(source, [`${block}:`, `  ${rendered}`]);

  let end = start + 1;
  for (; end < lines.length; end += 1) {
    const line = lines[end];
    if (/^\s*$/.test(line)) break; // a blank line ends the block
    if (/^\s*#/.test(line)) continue;
    if (!/^[ \t]+/.test(line)) break; // back to column 0: block ended
  }

  // An active key wins over a commented one, wherever the two sit.
  const active = new RegExp(
    `^([ \\t]+)${key}:${VALUE}${COMMENT}[ \\t]*(\\r?)$`,
  );
  const commented = new RegExp(`^([ \\t]+)#[ \\t]?${key}:[^\\r]*()(\\r?)$`);
  for (const pattern of [active, commented]) {
    for (let i = start + 1; i < end; i += 1) {
      const match = lines[i].match(pattern);
      if (match) {
        const [, indent, comment = '', cr] = match;
        lines[i] = `${indent}${rendered}${comment}${cr}`;
        return lines.join('\n');
      }
    }
  }

  // The last line of a file has no ending to copy; the header is given one.
  const cr = lineEnding(source) === '\r\n' ? '\r' : '';
  if (start === lines.length - 1) lines[start] += cr;
  lines.splice(
    start + 1,
    0,
    `  ${rendered}${start === lines.length - 1 ? '' : cr}`,
  );
  return lines.join('\n');
}

/**
 * Set `style:` inside the `export:` block, creating either as needed.
 */
function setExportStyle(source, value) {
  return setBlockScalar(source, 'export', 'style', value);
}

/**
 * Apply the answered values to course.config.yml's contents. Keys left
 * undefined are not touched.
 */
function rewriteCourseConfig(source, values = {}) {
  // A byte order mark is no part of the first line, and stays in front of it.
  const mark = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  let out = source.slice(mark.length);
  if (values.language !== undefined)
    out = setScalar(out, 'language', values.language);
  if (values.title !== undefined) out = setScalar(out, 'title', values.title);
  if (values.tagline !== undefined)
    out = setScalar(out, 'tagline', values.tagline);
  if (values.theme !== undefined) out = setScalar(out, 'theme', values.theme);
  if (values.exportStyle !== undefined)
    out = setExportStyle(out, values.exportStyle);
  if (values.footerText !== undefined)
    out = setBlockScalar(out, 'footer', 'text', values.footerText);
  if (values.footerLicense !== undefined)
    out = setBlockScalar(out, 'footer', 'license', values.footerLicense);
  return mark + out;
}

/** Where each answer lives in the parsed file. */
const CONFIG_PATHS = {
  language: ['language'],
  title: ['title'],
  tagline: ['tagline'],
  theme: ['theme'],
  exportStyle: ['export', 'style'],
  footerText: ['footer', 'text'],
  footerLicense: ['footer', 'license'],
};

/**
 * The answers `rewriteCourseConfig` cannot put into this file, as
 * `export.style: sources/my-style`. It edits single lines, so a block written
 * on one line (`export: { style: generic }`) or a value over several lines is
 * beyond it, and the result would be a file no command can read. Asked of the
 * YAML parser, by reading each edit back.
 *
 * @param {string} source
 * @param {object} values - As `rewriteCourseConfig` takes them.
 * @returns {string[]}
 */
function unwritableAnswers(source, values) {
  return Object.entries(values)
    .filter(([name, value]) => {
      if (value === undefined) return false;
      try {
        const data = loadYaml(rewriteCourseConfig(source, { [name]: value }));
        const read = CONFIG_PATHS[name].reduce((at, key) => at?.[key], data);
        return read !== value;
      } catch {
        return true;
      }
    })
    .map(
      ([name, value]) =>
        `${CONFIG_PATHS[name].join('.')}: ${yamlScalar(value)}`,
    );
}

/**
 * The licence an answer names, spelled as LICENSES spells it, `none` for no
 * button, or null for anything else. Case is ignored, as course-config.js
 * ignores it when it reads the file back.
 */
function canonicalLicense(value) {
  const found = findLicense(value);
  if (found) return found;
  return String(value).trim().toLowerCase() === 'none' ? 'none' : null;
}

/**
 * The footer notice an answer stands for. `none` is the way to ask for no
 * notice at all, since an empty answer to a prompt takes its default; the
 * file spells that as an empty string.
 */
function footerNotice(answer) {
  const text = String(answer).trim();
  return text.toLowerCase() === 'none' ? '' : text;
}

/**
 * The template filename for a destination, given the chosen language (or, for
 * the writing style guide, the chosen baseline variant).
 */
function templateFor(kind, variant) {
  switch (kind) {
    case 'readme':
      return `README-course-${variant}.md`;
    case 'course-context':
      return `course-context-${variant}.md`;
    case 'course-index':
      return `course-index-${variant}.md`;
    case 'writing-style':
      return `writing-style-${variant}.md`;
    default:
      throw new Error(`Unknown template kind: ${kind}`);
  }
}

/**
 * The part of a shipped document below its leading tip block: everything from
 * the first `## ` heading onwards. A template in templates/ differs from its
 * installed counterpart only in that tip — the template's says "copy me over
 * X and delete this tip" — so comparing bodies is what separates a file the
 * author has filled in from one still holding shipped content.
 */
function bodyOf(text) {
  if (text == null) return null;
  const index = text.search(/^## /m);
  return index === -1 ? text : text.slice(index);
}

/**
 * True when a destination still holds shipped content and can be overwritten
 * without losing anything: it is absent, or matches one of the templates it
 * could have been copied from.
 */
function isPristine(destContent, shippedContents) {
  if (destContent == null) return true;
  const dest = normaliseForCompare(destContent);
  return shippedContents.some(
    (shipped) => normaliseForCompare(shipped) === dest,
  );
}

/**
 * Reduce a document to a comparable word stream.
 *
 * A template and its installed copy live in different folders, so every
 * relative path between them differs — in link targets and in the backticked
 * paths naming them — and Prettier then rewraps the surrounding prose at a
 * different point. None of that is the author's work, so paths collapse to
 * their basename and runs of whitespace to one space. External URLs and
 * in-page anchors are left alone.
 */
function normaliseForCompare(text) {
  return text
    .replace(/\]\(([^)\s]+)\)/g, (match, target) =>
      /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')
        ? match
        : `](${target.split('/').pop()})`,
    )
    .replace(
      /`([^`\s]*\/[^`\s]*)`/g,
      (_match, p) => `\`${p.split('/').pop()}\``,
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * True when README.md is still the tooling's own README rather than a course's.
 */
function isToolingReadme(content) {
  if (content == null) return true;
  const heading = content.match(/^#\s+(.+)$/m);
  return Boolean(heading) && TOOLING_README_TITLES.includes(heading[1].trim());
}

/**
 * True when course/index.md is still the tooling's own landing page rather than
 * a course home.
 *
 * The frontmatter title answers it for the current file, the body's H1 for the
 * copy an older course project still has. A frontmatter block YAML cannot read
 * is not an answer either way, so it falls through to the heading rather than
 * throwing: the caller only wants to know whether it may overwrite the file.
 */
function isToolingIndex(content) {
  if (content == null) return true;
  try {
    const { data } = parseFrontmatter(content);
    if (
      typeof data.title === 'string' &&
      data.title.trim().startsWith(TOOLING_INDEX_TITLE)
    ) {
      return true;
    }
  } catch {
    // Unparseable frontmatter: the H1 below is all there is to go on.
  }
  const heading = content.match(/^#\s+(.+)$/m);
  return Boolean(heading) && heading[1].trim().startsWith(TOOLING_INDEX_TITLE);
}

/**
 * The wizard's closing steps that belong to a built-in module, in the order
 * they were added. Canvas adds the one there is: "Connect Canvas now?", which
 * runs `init`.
 *
 * A step is `{ key, question, run }`. It is offered only interactively, since
 * what it runs may prompt, and not when `options[key]` is false (`--no-canvas`
 * for the step keyed `canvas`). A yes closes the wizard's own prompt and runs
 * `run()`, which takes the terminal from there, so a step that ran is the last
 * thing the wizard asks.
 *
 * Internal, like the other registries `docs/architecture.md` describes under
 * "The Canvas Seam".
 */
const setupSteps = [];

/**
 * Add a closing step to the wizard.
 *
 * @param {{key: string, question: string, run: () => Promise<void>}} step
 */
function addSetupStep(step) {
  setupSteps.push(step);
}

/**
 * The closing "what's next" list, in the order a new course needs them.
 */
function nextSteps({ canvasConnected = false, removedTutorial = false } = {}) {
  const steps = ['npm start: preview the site and check the look'];
  if (removedTutorial) {
    steps.push('npx coursewright new-module: create your first module');
  }
  steps.push(
    '/course-context-init: fill in the course design context (AI assistants)',
  );
  steps.push(
    canvasConnected
      ? 'npx coursewright push: publish to Canvas'
      : 'npx coursewright init: connect Canvas when you are ready',
  );
  return steps;
}

// ---------------------------------------------------------------------------
// Prompting
// ---------------------------------------------------------------------------

async function confirm(rl, question, defaultYes) {
  const hint = defaultYes ? '[Y/n]' : '[y/N]';
  const answer = (await prompt(rl, `${question} ${hint}`)).toLowerCase();
  if (!answer) return defaultYes;
  return answer === 'y' || answer === 'yes';
}

async function choose(rl, question, choices, defaultValue) {
  log.info(`\n${question}`);
  for (const [index, choice] of choices.entries()) {
    const label = choice.label ? `: ${choice.label}` : '';
    const current = choice.id === defaultValue ? '  (current)' : '';
    log.info(`  ${index + 1}) ${visible(choice.id)}${label}${current}`);
  }
  for (;;) {
    const answer = await prompt(rl, 'Choice', defaultValue);
    const byNumber = choices[Number(answer) - 1];
    if (byNumber) return byNumber.id;
    if (choices.some((choice) => choice.id === answer)) return answer;
    log.warn(`  "${visible(answer)}" is not one of the choices.`);
  }
}

/**
 * Ask a choice question, unless there is nothing to choose from — a missing
 * themes or export-styles directory is not worth an unanswerable prompt.
 *
 * What the course has now is a choice as well when it is none of the built-in
 * names: a theme or an export style of the course's own is a path
 * (`sources/school/theme.css`). Left out, Enter answered with that path, which
 * was no choice, and the question came back for as long as Enter was pressed.
 */
async function chooseOrKeep(rl, question, choices, currentValue) {
  if (choices.length === 0) return currentValue;
  const own =
    currentValue && !choices.some(({ id }) => id === currentValue)
      ? [{ id: currentValue }]
      : [];
  return choose(rl, question, [...choices, ...own], currentValue);
}

// ---------------------------------------------------------------------------
// Filesystem helpers
// ---------------------------------------------------------------------------

function readIfPresent(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function listNames(dir, { directories = false } = {}) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) =>
        directories ? entry.isDirectory() : entry.name.endsWith('.css'),
      )
      .map((entry) => entry.name.replace(/\.css$/, ''))
      .sort();
  } catch {
    return [];
  }
}

/** Read every template that a destination could legitimately already hold. */
function shippedVariants(kind, variants) {
  return variants
    .map((variant) =>
      readIfPresent(path.join(TEMPLATES_DIR, templateFor(kind, variant))),
    )
    .filter((content) => content != null);
}

/**
 * Settle whether a template goes over its destination, which it does not when
 * that would overwrite the author's own work without saying so. Nothing is
 * written here: every answer is known before the first file changes.
 *
 * @returns {Promise<Array<{src: string, dest: string}>>} The copy to make, or
 *   none.
 */
async function planTemplate(rl, options) {
  const { template, dest, label, pristine, interactive } = options;
  const src = path.join(TEMPLATES_DIR, template);
  const rel = path.relative(PROJECT_ROOT, dest);

  if (!fs.existsSync(src)) {
    log.warn(
      `[setup] Template ${template} is missing, so ${rel} was left alone.`,
    );
    return [];
  }

  if (!pristine) {
    if (!interactive) {
      log.warn(`[setup] ${rel} has your own edits, so it was left alone.`);
      return [];
    }
    const overwrite = await confirm(
      rl,
      `${rel} has your own edits. Replace it with the ${label} template?`,
      false,
    );
    if (!overwrite) return [];
  }
  return [{ src, dest }];
}

/** Make the copies `planTemplate` settled. */
function installTemplates(copies) {
  for (const { src, dest } of copies) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    log.info(`[setup] Wrote ${path.relative(PROJECT_ROOT, dest)}`);
  }
}

/**
 * Take the picture of the tooling's landing page away with the page, or
 * `validate` warns in a new course about a file nothing shows. Not one the
 * author changed, and not while another page of the course names it.
 */
function removeToolingPicture() {
  const file = TOOLING_INDEX_PICTURE;
  const content = readIfPresent(file);
  if (content === null || hashText(content) !== TOOLING_INDEX_PICTURE_HASH) {
    return;
  }
  const courseDir = path.dirname(COURSE_INDEX_FILE);
  const named = fs
    .readdirSync(courseDir, { recursive: true })
    .filter((name) => /\.mdx?$/.test(name))
    .some((name) =>
      readIfPresent(path.join(courseDir, name))?.includes(path.basename(file)),
    );
  if (named || !mayChange(path.dirname(file))) return;
  fs.rmSync(file);
  const folder = path.dirname(file);
  if (fs.readdirSync(folder).length === 0) fs.rmdirSync(folder);
  log.info(
    `[setup] Removed ${toPosixPath(path.relative(PROJECT_ROOT, file))}, ` +
      'which only the old home page showed',
  );
}

/**
 * Why a file cannot be written, or null when it can: it is a folder, or it, or
 * the folder it goes into, is not the author's to change.
 */
function writeProblem(file) {
  const rel = toPosixPath(path.relative(PROJECT_ROOT, file));
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (stat?.isDirectory()) return `${rel} is a folder, not a file.`;
  let target = file;
  while (!fs.existsSync(target)) target = path.dirname(target);
  return mayChange(target)
    ? null
    : `${rel} cannot be written: you have no permission to change it.`;
}

/** Whether the author may write to a file, or in a folder. */
function mayChange(target) {
  try {
    fs.accessSync(target, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------------

/** A `copy`/`keep` flag as a boolean, undefined when it was not passed, so the
 *  wizard asks. */
function wantsCopy(value) {
  return value === undefined ? undefined : value === 'copy';
}

/**
 * What is wrong with the flags, one sentence each: every value is held to what
 * the wizard takes as an answer to the same question, and all of them before
 * anything is written. A flag nobody passed is right.
 *
 * @param {object} options - As commander parsed them.
 * @returns {string[]}
 */
function flagProblems(options) {
  const problems = [];
  const oneOf = (flag, value, ids) => {
    if (value === undefined || ids.includes(value)) return;
    problems.push(
      `${flag} takes one of ${ids.join(', ')}, not "${visible(value)}".`,
    );
  };
  const line = (flag, value) => {
    if (value === undefined || !/[\r\n]/.test(value)) return;
    problems.push(`${flag} takes one line of text.`);
  };
  const resolves = (flag, value, resolve) => {
    if (value === undefined) return;
    if (!value.trim()) {
      problems.push(`${flag} is empty.`);
      return;
    }
    try {
      resolve(value);
    } catch (err) {
      problems.push(`${flag}: ${err.message}`);
    }
  };
  const ids = (choices) => choices.map((choice) => choice.id);

  // Any case, as in course.config.yml.
  oneOf('--language', options.language?.trim().toLowerCase(), ids(LANGUAGES));
  if (options.title !== undefined && !options.title.trim()) {
    problems.push('--title is empty: a course needs a name.');
  }
  line('--title', options.title);
  line('--tagline', options.tagline);
  resolves('--theme', options.theme, (name) => readTheme(name, PROJECT_ROOT));
  resolves('--export-style', options.exportStyle, (style) =>
    resolveStyle({ style, inProject: true }),
  );
  line('--footer', options.footer);
  if (options.license !== undefined && !canonicalLicense(options.license)) {
    oneOf('--license', options.license, ids(LICENSE_CHOICES));
  }
  oneOf('--writing-style', options.writingStyle, [
    ...ids(WRITING_STYLES),
    'keep',
  ]);
  oneOf('--readme', options.readme, ['copy', 'keep']);
  oneOf('--course-home', options.courseHome, ['copy', 'keep']);
  oneOf('--course-context', options.courseContext, ['copy', 'keep']);
  oneOf('--tutorial', options.tutorial, ['keep', 'remove']);
  return problems;
}

async function setup(options = {}) {
  const problems = flagProblems(options);
  if (problems.length > 0) {
    throw new RefusalError(
      ['[setup] Error: nothing was written.', ...problems].join('\n  '),
    );
  }

  const interactive = !options.yes && Boolean(process.stdin.isTTY);
  const rl = interactive ? createRL() : null;

  const source = readIfPresent(CONFIG_FILE);
  if (source == null) {
    log.error(`[setup] Error: ${visible(CONFIG_FILE)} is missing.`);
    process.exit(1);
  }

  const languageFlag = options.language?.trim().toLowerCase();
  const wantReadmeFlag = wantsCopy(options.readme);
  const wantIndexFlag = wantsCopy(options.courseHome);
  const wantContextFlag = wantsCopy(options.courseContext);
  const styleFlag =
    options.writingStyle === 'keep' ? null : options.writingStyle;
  const removeTutorialFlag =
    options.tutorial === undefined ? undefined : options.tutorial === 'remove';
  const licenseFlag =
    options.license === undefined
      ? undefined
      : canonicalLicense(options.license);

  const current = loadCourseConfig();

  log.info('[setup] Course setup');
  log.info(
    '[setup] Sets up course.config.yml, your README, the course context and the\n' +
      '[setup] writing style guide. Run it again any time to change an answer.\n',
  );

  try {
    // 1. Language — asked first: it picks the templates for questions 4 to 6.
    const language = interactive
      ? await choose(
          rl,
          'Language of the course, for every generated student-facing label:',
          LANGUAGES,
          languageFlag || current.language,
        )
      : languageFlag || current.language;

    // 2. Course name.
    const title = interactive
      ? await prompt(rl, '\nCourse name', options.title || current.title)
      : options.title || current.title;

    // 3. Tagline — optional, so an empty answer stays empty.
    const tagline = interactive
      ? await prompt(
          rl,
          'One-line descriptor (programme, year, semester; optional)',
          options.tagline || current.tagline,
        )
      : options.tagline !== undefined
        ? options.tagline
        : current.tagline;

    // 4. The course README.
    const readmeContent = readIfPresent(README_FILE);
    const readmePristine =
      isToolingReadme(readmeContent) ||
      isPristine(readmeContent, shippedVariants('readme', ['en', 'nl']));
    const copies = [];
    const wantReadme =
      wantReadmeFlag !== undefined
        ? wantReadmeFlag
        : interactive
          ? await confirm(
              rl,
              `\nReplace README.md with the ${language} course README template?`,
              readmePristine,
            )
          : false;
    if (wantReadme) {
      copies.push(
        ...(await planTemplate(rl, {
          template: templateFor('readme', language),
          dest: README_FILE,
          label: 'course README',
          pristine: readmePristine,
          interactive,
        })),
      );
    }

    // 4b. The course home page. The Coursewright repository's copy sells the
    //     tooling, because it is the landing page of coursewright.md. A real
    //     course wants a course home there instead.
    const indexContent = readIfPresent(COURSE_INDEX_FILE);
    const indexPristine =
      isToolingIndex(indexContent) ||
      isPristine(indexContent, shippedVariants('course-index', ['en', 'nl']));
    const wantIndex =
      wantIndexFlag !== undefined
        ? wantIndexFlag
        : interactive
          ? await confirm(
              rl,
              `\nReplace the course home page (course/index.md) with the ${language} template?`,
              indexPristine,
            )
          : false;
    if (wantIndex) {
      copies.push(
        ...(await planTemplate(rl, {
          template: templateFor('course-index', language),
          dest: COURSE_INDEX_FILE,
          label: 'course home',
          pristine: indexPristine,
          interactive,
        })),
      );
    }

    // 5. The course context — what the course is, for the lesson skills and for
    //    anyone who needs the reasoning behind it.
    const contextContent = readIfPresent(COURSE_CONTEXT_FILE);
    const contextPristine = isPristine(
      bodyOf(contextContent),
      shippedVariants('course-context', ['en', 'nl']).map(bodyOf),
    );
    const wantContext =
      wantContextFlag !== undefined
        ? wantContextFlag
        : interactive
          ? await confirm(
              rl,
              `\nInstall the ${language} course-context template?`,
              contextPristine,
            )
          : false;
    if (wantContext) {
      copies.push(
        ...(await planTemplate(rl, {
          template: templateFor('course-context', language),
          dest: COURSE_CONTEXT_FILE,
          label: 'course context',
          pristine: contextPristine,
          interactive,
        })),
      );
    }

    // 6. The writing style guide.
    const styleContent = readIfPresent(WRITING_STYLE_FILE);
    const stylePristine = isPristine(
      bodyOf(styleContent),
      shippedVariants(
        'writing-style',
        WRITING_STYLES.map((style) => style.id),
      ).map(bodyOf),
    );
    let writingStyle = styleFlag;
    if (writingStyle === undefined && interactive) {
      const wantStyle = await confirm(
        rl,
        '\nInstall a writing style guide baseline?',
        stylePristine,
      );
      writingStyle = wantStyle
        ? await choose(
            rl,
            'Which baseline? Each one is a complete guide, written in the language it prescribes:',
            WRITING_STYLES,
            language,
          )
        : null;
    }
    if (writingStyle) {
      copies.push(
        ...(await planTemplate(rl, {
          template: templateFor('writing-style', writingStyle),
          dest: WRITING_STYLE_FILE,
          label: 'writing style',
          pristine: stylePristine,
          interactive,
        })),
      );
    }

    // 7. Colour theme.
    const themes = listNames(THEMES_DIR).map((id) => ({ id }));
    const theme = interactive
      ? await chooseOrKeep(
          rl,
          'Colour theme (the preview site, Canvas pages and PDF exports all read it):',
          themes,
          options.theme || current.theme,
        )
      : options.theme || current.theme;

    // 8. Export style.
    const styles = listNames(EXPORT_STYLES_DIR, { directories: true }).map(
      (id) => ({ id }),
    );
    const exportStyle = interactive
      ? await chooseOrKeep(
          rl,
          'Export style (PDF and DOCX typography, margins and cover):',
          styles,
          options.exportStyle || current.export.style,
        )
      : options.exportStyle || current.export.style;

    // 8b. Footer notice. The prompt shows "none" rather than nothing when the
    //     course has no notice, because an empty answer takes the default.
    const noticeDefault =
      options.footer !== undefined
        ? footerNotice(options.footer)
        : current.footer.text;
    const footerText = interactive
      ? footerNotice(
          await prompt(
            rl,
            '\nFooter notice on the website (markdown, {year} for the year; "none" for no notice)',
            noticeDefault || 'none',
          ),
        )
      : noticeDefault;

    // 8c. Footer licence button.
    const currentLicense = current.footer.license || 'none';
    const footerLicense = interactive
      ? await choose(
          rl,
          'Licence button in the website footer (keep it in step with course/LICENSE.md):',
          LICENSE_CHOICES,
          licenseFlag || currentLicense,
        )
      : licenseFlag || currentLicense;

    // Write the configuration: the answers that differ from what the file
    // gives now, and no other line. A key the file leaves to its default stays
    // left out, and a value the author quoted their own way stays quoted.
    const changed = (value, now) => (value === now ? undefined : value);
    const answers = {
      language: changed(language, current.language),
      title: changed(title, current.title),
      tagline: changed(tagline || '', current.tagline || ''),
      theme: changed(theme, current.theme),
      exportStyle: changed(exportStyle, current.export.style),
      footerText: changed(footerText, current.footer.text),
      footerLicense: changed(footerLicense, currentLicense),
    };
    const unwritable = unwritableAnswers(source, answers);
    if (unwritable.length > 0) {
      throw new RefusalError(
        [
          '[setup] Error: nothing was written. In course.config.yml setup changes ' +
            'one line per answer, and what is there now is not written on a ' +
            'line of its own. Open the file and set this yourself, then run ' +
            'setup again for the rest:',
          ...unwritable,
        ].join('\n  '),
      );
    }
    const updated = rewriteCourseConfig(source, answers);
    const blocked = [
      ...copies.map(({ dest }) => dest),
      ...(updated !== source ? [CONFIG_FILE] : []),
    ]
      .map(writeProblem)
      .filter(Boolean);
    if (
      removeTutorialFlag &&
      fs.existsSync(TUTORIAL_MODULE) &&
      ![TUTORIAL_MODULE, path.dirname(TUTORIAL_MODULE)].every(mayChange)
    ) {
      blocked.push(
        'course/01-getting-started/ cannot be removed: you have no ' +
          'permission to change it.',
      );
    }
    if (blocked.length > 0) {
      throw new RefusalError(
        ['[setup] Error: nothing was written.', ...blocked].join('\n  '),
      );
    }

    // Every answer is in, and every file can take it.
    installTemplates(copies);
    if (
      indexContent !== null &&
      isToolingIndex(indexContent) &&
      copies.some(({ dest }) => dest === COURSE_INDEX_FILE)
    ) {
      removeToolingPicture();
    }
    if (updated !== source) {
      fs.writeFileSync(CONFIG_FILE, updated, 'utf8');
      log.info(`\n[setup] Wrote ${path.relative(PROJECT_ROOT, CONFIG_FILE)}`);
    } else {
      log.info('\n[setup] course.config.yml already matched your answers.');
    }

    // Read it back, so a bad value surfaces here rather than at build time.
    _clearCache();
    const resolved = loadCourseConfig();
    log.info(
      visible(
        `[setup]   title: ${resolved.title} | language: ${resolved.language} | ` +
          `theme: ${resolved.theme} | export style: ${resolved.export.style} | ` +
          `licence: ${resolved.footer.license || 'none'}`,
      ),
    );

    // 9. The built-in tutorial module.
    let removedTutorial = false;
    const tutorialPresent = fs.existsSync(TUTORIAL_MODULE);
    if (tutorialPresent) {
      let removeTutorial = removeTutorialFlag;
      if (removeTutorial === undefined && interactive) {
        log.info(
          '\n[setup] course/01-getting-started/ is the built-in tutorial module: a' +
            '\n[setup] friendly walkthrough of the project, and a worked example of every' +
            '\n[setup] content type a course can create on its own. It is part of your' +
            '\n[setup] course folder, so `npx coursewright push` would publish it to your' +
            '\n[setup] students. Deleting it locally costs nothing: it stays readable at' +
            `\n[setup]   ${TUTORIAL_SITE_URL}` +
            '\n[setup] and in the Coursewright repository at' +
            `\n[setup]   ${TUTORIAL_REPOSITORY_URL}`,
        );
        removeTutorial = await confirm(
          rl,
          'Remove the tutorial module from your course?',
          false,
        );
      }
      if (removeTutorial) {
        fs.rmSync(TUTORIAL_MODULE, { recursive: true, force: true });
        log.info('[setup] Removed course/01-getting-started/');
        removedTutorial = true;
      }
    }

    // 10. The steps built-in modules add: Canvas credentials, which `init`
    // asks for. Only interactively, since what a step runs may prompt.
    const ran = new Set();
    for (const step of interactive ? setupSteps : []) {
      if (options[step.key] === false) continue;
      if (!(await confirm(rl, step.question, false))) continue;
      if (rl) rl.close();
      await step.run();
      ran.add(step.key);
      break;
    }
    const canvasConnected = ran.has('canvas');

    log.info('\n[setup] Done. Next:');
    for (const step of nextSteps({ canvasConnected, removedTutorial })) {
      log.info(`  ${step}`);
    }
  } finally {
    if (rl) rl.close();
  }
}

module.exports = setup;
module.exports.addSetupStep = addSetupStep;
module.exports.chooseOrKeep = chooseOrKeep;
module.exports.rewriteCourseConfig = rewriteCourseConfig;
module.exports.setScalar = setScalar;
module.exports.setBlockScalar = setBlockScalar;
module.exports.setExportStyle = setExportStyle;
module.exports.canonicalLicense = canonicalLicense;
module.exports.footerNotice = footerNotice;
module.exports.yamlScalar = yamlScalar;
module.exports.templateFor = templateFor;
module.exports.isPristine = isPristine;
module.exports.bodyOf = bodyOf;
module.exports.isToolingReadme = isToolingReadme;
module.exports.isToolingIndex = isToolingIndex;
module.exports.nextSteps = nextSteps;
