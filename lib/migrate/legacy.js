const fs = require('fs');
const path = require('path');

const { RefusalError } = require('../errors');

/**
 * What a course made from the 1.x template holds of the tooling, and what
 * `npx coursewright migrate` does with each of those paths.
 *
 * The record itself, `legacy-1.10.0.json` beside this file, is generated from
 * the tag `v1.10.0` by `scripts/legacy-manifest.js` and pinned to it by a
 * test: every path that release tracks, with a hash of its content. A course
 * on 1.10.0 holds those paths as the update script merged them, so a file
 * whose hash matches is untouched tooling, and one that differs was edited.
 *
 * The rules below sort the record's paths into classes. They know nothing of
 * the disk; `cli/migrate.js` reads the course and applies them.
 */

const MANIFEST_FILE = path.join(__dirname, 'legacy-1.10.0.json');

let loaded = null;

/**
 * The record, read when `migrate` first asks for it and not when this module
 * loads: `cli/index.js` loads every command's module on every run, and a
 * record that is missing or damaged must stop `migrate`, with a sentence, and
 * no other command.
 *
 * @param {string} [file] - Another record, for the tests; never kept.
 * @returns {object}
 * @throws {RefusalError}
 */
function legacyManifest(file = MANIFEST_FILE) {
  if (file === MANIFEST_FILE && loaded) return loaded;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new RefusalError(
      `The record of what 1.10.0 shipped, ${file}, cannot be read ` +
        `(${err.message}). This copy of Coursewright is incomplete: ` +
        'reinstall it. Nothing in the course was changed.',
    );
  }
  const isObject = (value) =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  if (
    !isObject(data) ||
    typeof data.version !== 'string' ||
    !isObject(data.files) ||
    Object.keys(data.files).length === 0 ||
    !isObject(data.links) ||
    !isObject(data.history) ||
    !isObject(data.packageJson) ||
    typeof data.gitignore !== 'string'
  ) {
    throw new RefusalError(
      `The record of what 1.10.0 shipped, ${file}, is not in the ` +
        'shape migrate reads. This copy of Coursewright is damaged: ' +
        'reinstall it. Nothing in the course was changed.',
    );
  }
  if (file === MANIFEST_FILE) loaded = data;
  return data;
}

/**
 * What happens to a path the 1.x tooling shipped.
 *
 * - `content`: the author's course. Never touched.
 * - `link`: `.claude/skills`, which 2.0 wants where it is. Never touched.
 * - `skill`: a file of a skill the engine shipped. The shipped set is
 *   installed over it; a skill 2.0 no longer ships is removed when untouched.
 * - `given`: a file the starter gives a new course once: replaced by the
 *   starter's when untouched, kept when edited.
 * - `managed`: a file `npx coursewright upgrade` keeps current from now on, written
 *   from the starter's: the two workflow callers, `.gitignore`, `AGENTS.md`,
 *   `package.json`.
 * - `lockfile`: `package-lock.json`, removed: the `npm install` after the
 *   migration writes a new one.
 * - `ownWhenEdited`: tooling that an author may well have made their own
 *   (the favicon, editor settings, the issue forms): removed when untouched,
 *   kept and reported when edited.
 * - `tooling`: the engine's code and documents. Removed, and listed for hand
 *   porting when edited; git keeps the old content.
 * - `unknown`: none of the above, kept. The test holds every path of the
 *   record out of this class.
 */
const CLASSES = [
  'content',
  'link',
  'skill',
  'given',
  'managed',
  'lockfile',
  'ownWhenEdited',
  'tooling',
  'unknown',
];

const CONTENT_DIRS = ['course', 'context', 'evaluations', 'sources'];
const CONTENT_FILES = ['course.config.yml', 'README.md'];

/** The files the starter gives a course once and `upgrade` never touches. */
const GIVEN = [
  '.editorconfig',
  '.env.example',
  '.gitattributes',
  '.github/dependabot.yml',
  '.prettierignore',
  '.prettierrc.json',
  '.vscode/extensions.json',
  'CLAUDE.md',
];

/** The two workflows 1.x copied whole and 2.0 replaces with callers. */
const CALLERS = [
  '.github/workflows/course-checks.yml',
  '.github/workflows/deploy.yml',
];

const MANAGED = [...CALLERS, '.gitignore', 'AGENTS.md', 'package.json'];

const OWN_WHEN_EDITED_DIRS = ['static', '.github/ISSUE_TEMPLATE'];
const OWN_WHEN_EDITED_FILES = [
  '.github/FUNDING.yml',
  '.github/PULL_REQUEST_TEMPLATE.md',
  '.github/workflows/release-extension.yml',
  '.github/workflows/release.yml',
  '.github/workflows/test.yml',
  '.node-version',
  '.npmrc',
  '.tool-versions',
  '.vscode/settings.json',
  'LICENSE',
];

const TOOLING_DIRS = [
  '.claude-plugin',
  'cli',
  'docs',
  'export-styles',
  'lib',
  'scripts',
  'src',
  'templates',
  'test',
  'vscode',
];
const TOOLING_FILES = [
  '.git-blame-ignore-revs',
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'THIRD-PARTY.md',
  'docusaurus.config.js',
  'eslint.config.js',
  'lychee.toml',
  'update-from-upstream.conf',
  'update-from-upstream.sh',
];

const SKILLS_DIR = '.agents/skills';

const under = (key, dirs) => dirs.some((dir) => key.startsWith(`${dir}/`));

/**
 * The class of a path, by its key (forward slashes, relative to the course
 * root). Defined for any key, so the record's paths and a course's own both
 * get an answer.
 *
 * @param {string} key
 * @param {object} [manifest] - The record; another one for tests.
 * @returns {string} One of `CLASSES`.
 */
function classify(key, manifest = legacyManifest()) {
  if (CONTENT_FILES.includes(key) || under(key, CONTENT_DIRS)) return 'content';
  if (Object.hasOwn(manifest.links, key)) return 'link';
  if (key.startsWith(`${SKILLS_DIR}/`)) return 'skill';
  if (GIVEN.includes(key)) return 'given';
  if (MANAGED.includes(key)) return 'managed';
  if (key === 'package-lock.json') return 'lockfile';
  if (OWN_WHEN_EDITED_FILES.includes(key) || under(key, OWN_WHEN_EDITED_DIRS)) {
    return 'ownWhenEdited';
  }
  if (TOOLING_FILES.includes(key) || under(key, TOOLING_DIRS)) return 'tooling';
  return 'unknown';
}

/** The skill a key under `.agents/skills/` belongs to, or null. */
function skillOf(key) {
  if (!key.startsWith(`${SKILLS_DIR}/`)) return null;
  const rest = key.slice(SKILLS_DIR.length + 1);
  return rest.includes('/') ? rest.slice(0, rest.indexOf('/')) : null;
}

/** A doc of the installed package, as a message names it. */
const doc = (page) => `node_modules/coursewright/docs/${page}`;

/**
 * What to do with an edited tooling file in 2.0: where its kind of change
 * goes now. Null when there is nothing more to say than that git keeps it.
 *
 * @param {string} key
 * @returns {string|null}
 */
function portingHint(key) {
  if (key === 'cli/index.js') {
    return (
      'a command you added goes under commands: in course.config.yml, as a ' +
      `file of your own (${doc('customisation.md#custom-commands')})`
    );
  }
  if (under(key, ['cli', 'lib'])) {
    return (
      'a change to the engine: make it a custom command ' +
      `(${doc('customisation.md#custom-commands')}), or propose it to Coursewright`
    );
  }
  if (key === 'docusaurus.config.js') {
    return (
      'a docusaurus.config.js of your own, built on createConfig from ' +
      `coursewright/docusaurus, replaces the shipped one (${doc('cli-reference.md#website')})`
    );
  }
  if (key === 'src/css/custom.css' || key.startsWith('src/css/themes/')) {
    return (
      'colours and fonts go in a theme of your own, named by its path in ' +
      `theme: in course.config.yml (${doc('customisation.md#colour-the-theme')})`
    );
  }
  if (key.startsWith('export-styles/')) {
    return (
      'an export style of your own, named by its path in export.style, or ' +
      `the overrides in sources/export-style/ (${doc('customisation.md#layout-the-export-style')})`
    );
  }
  if (CALLERS.includes(key)) {
    return (
      'replaced by the starter caller of the same workflow in Coursewright; ' +
      'a step of your own goes in a workflow of your own beside it ' +
      `(${doc('hosting.md')})`
    );
  }
  if (key === 'scripts/pre-push' || key === 'scripts/install-hooks.js') {
    return 'npx coursewright hooks install installs the hook the package ships';
  }
  if (key === 'update-from-upstream.conf') {
    return 'nothing in 2.0 reads it: the update script is gone';
  }
  return null;
}

/**
 * Whether `hash` is a version of `key` the 1.x tooling shipped: 1.10.0's,
 * or, for a file the update script never updated, any 1.x release's.
 */
function isShippedVersion(key, hash, manifest = legacyManifest()) {
  if (manifest.files[key] === hash) return true;
  const history = manifest.history[key];
  return Boolean(history && history.includes(hash));
}

/** Whether a key is a safe relative path inside the course. */
function isSafeKey(key) {
  return (
    typeof key === 'string' &&
    key !== '' &&
    !key.startsWith('/') &&
    !key.includes('\\') &&
    !path.posix.isAbsolute(key) &&
    key.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}

module.exports = {
  CALLERS,
  CLASSES,
  CONTENT_DIRS,
  CONTENT_FILES,
  GIVEN,
  MANAGED,
  MANIFEST_FILE,
  SKILLS_DIR,
  TOOLING_DIRS,
  classify,
  doc,
  isSafeKey,
  isShippedVersion,
  legacyManifest,
  portingHint,
  skillOf,
};
