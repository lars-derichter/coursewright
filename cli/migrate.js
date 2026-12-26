const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const log = require('./logger');
const pkg = require('../package.json');
const {
  PACKAGE_ROOT,
  PROJECT_FOUND,
  PROJECT_ROOT,
  STARTER_DIR,
} = require('./project-root');
const { RefusalError } = require('../lib/errors');
const { visible } = require('../lib/visible-text');
const { entryAt, hashContent } = require('../lib/project/managed-files');
const { stringifyLike } = require('../lib/project/managed-parts');
const { loadYaml } = require('../lib/load-yaml');
const { parseJson } = require('../lib/text-form');
const {
  CALLERS,
  GIVEN,
  SKILLS_DIR,
  TOOLING_DIRS,
  classify,
  doc,
  isSafeKey,
  isShippedVersion,
  legacyManifest,
  portingHint,
  skillOf,
} = require('../lib/migrate/legacy');
const { migrateGitignore } = require('../lib/migrate/gitignore');
const { migratePackageJson } = require('../lib/migrate/package-json');
const {
  MANIFEST_NAME: SKILLS_RECORD,
  installSkills,
  planSkills,
} = require('./skills');
const {
  MANIFEST_NAME: UPGRADE_RECORD,
  applyUpgrade,
  planUpgrade,
  shippedPath,
} = require('./upgrade');

/**
 * `npx coursewright migrate`: turn a course made from the 1.x template, a full
 * copy of the tooling, into a thin project that installs Coursewright as a
 * package. docs/migrating-to-2.md is the author's side of it.
 *
 * It runs where no 2.0 project logic applies yet: `cli/index.js` lets it run
 * without a project, loads neither `.env` nor the course's custom commands
 * for it, and the sync-state guard leaves it alone. Its own detection of a
 * 1.x course is `detectLegacy` below.
 *
 * A dry run by default. `--apply` writes, in a clean git tree only, and then
 * never commits, never pushes, never touches a git ref and never talks to
 * Canvas: git holds the course as it was, and the author reviews the result
 * and commits it.
 *
 * What it does is decided path by path, from the record of what 1.10.0
 * shipped (`lib/migrate/legacy.js`): untouched tooling goes, edited tooling
 * goes too and is listed for porting by hand (git keeps it), the author's
 * course and everything the tooling never shipped stays, the starter's files
 * come in, and the skills are installed over their 1.x copies. Last, the
 * records `npx coursewright upgrade` and `npx coursewright skills install` keep are
 * written by those commands' own code, so the migrated course is current by
 * their measure.
 *
 * The plan is complete before the first write. An interrupted `--apply` can be
 * run again: it leaves a note in the git folder, which lets the next run go on
 * in the tree it left dirty, and every step of the plan gives the same result
 * when it meets its own output. The note is leave to go on only while every
 * uncommitted change is one the migration makes (`foreignChanges`): a note
 * left behind by a run that was undone must not let a later run into a tree
 * with the author's uncommitted work in it. It also carries what the
 * interrupted run found to port by hand, which a second look at a tree
 * without those files cannot find again.
 */

/** The note an `--apply` in progress leaves in the git folder. */
const RESUME_NOTE = 'coursewright-migrate.json';

/** The project lock, which git need not see as a change. */
const LOCK_FILE = '.canvas-sync.lock';

/**
 * Removed last, so a run interrupted before the end still finds a 1.x course
 * on the next start, note or no note.
 */
const SIGNALS = ['cli/index.js', 'update-from-upstream.sh'];

/** Folders never walked: dependencies, builds and git. */
const SKIPPED_ANYWHERE = new Set(['node_modules', '.git']);
const SKIPPED_AT_ROOT = new Set([
  'build',
  '.docusaurus',
  '.cache-loader',
  'exports',
]);

/**
 * Steps of upgrade code, each a module of its own that extends the plan, run
 * before the notes on course.config.yml are made. A step adds to
 * `plan.write`, `plan.port` and `plan.notes`, and lists in `plan.carried`
 * every file it writes, so that the run going on from an interrupted one
 * reads them as the migration's own.
 */
const PLAN_STEPS = [];
PLAN_STEPS.push(require('../lib/migrate/thomas-more'));

const CODE_FILE = /\.(c|m)?(j|t)sx?$|\.mdx?$/;
const CLSX_IMPORT =
  /(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*|\bimport\s+)['"]clsx['"]/;

// --- Reading the course --------------------------------------------------------

/** The folder this run migrates: the project when one was found, else here. */
function migrateRoot() {
  return PROJECT_FOUND ? PROJECT_ROOT : fs.realpathSync(process.cwd());
}

/**
 * Git, read-only. `--no-optional-locks` keeps `git status` from refreshing
 * the index on its way, which is a write to the git folder, and a dry run
 * writes nothing anywhere.
 */
function git(root, args, input = '') {
  const result = spawnSync('git', ['--no-optional-locks', ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    input,
  });
  return {
    ok: !result.error && result.status === 0,
    stdout: result.stdout || '',
  };
}

/**
 * The entries of `git status --porcelain -z`: `{ code, path, key }`, the two
 * status letters, the path from the top of the repository, and the key of
 * that path in the course, null when it is outside it (a course in a folder
 * of a larger repository). The source of a rename is an entry of its own.
 */
function parseStatus(output, prefix) {
  const entries = [];
  const fields = output.split('\0');
  const add = (code, file) => {
    entries.push({
      code,
      path: file,
      key: file.startsWith(prefix) ? file.slice(prefix.length) : null,
    });
  };
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (field.length < 4) continue;
    const code = field.slice(0, 2);
    add(code, field.slice(3));
    if (/[RC]/.test(code) && i + 1 < fields.length) add(code, fields[++i]);
  }
  return entries;
}

/**
 * What git says about the course: whether it is a work tree, where its git
 * folder is, what is uncommitted, and the 1.x leftovers this command reports
 * and does not touch.
 */
function gitState(root) {
  const inside = git(root, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout.trim() !== 'true')
    return { repository: false };
  const gitDir = path.resolve(
    root,
    git(root, ['rev-parse', '--git-dir']).stdout.trim(),
  );
  const prefix = git(root, ['rev-parse', '--show-prefix']).stdout.trim();
  const dirty = parseStatus(
    git(root, ['status', '--porcelain', '-z', '--untracked-files=all']).stdout,
    prefix,
  ).filter((entry) => entry.key !== LOCK_FILE);
  const remotes = git(root, ['remote']).stdout.split('\n').filter(Boolean);
  const tag = git(root, ['tag', '--list', 'last-upstream-merge']).stdout.trim();
  const hookFile = path.join(gitDir, 'hooks', 'pre-push');
  let legacyHook;
  try {
    legacyHook = /node\s+cli\/index\.js/.test(
      fs.readFileSync(hookFile, 'utf8'),
    );
  } catch {
    legacyHook = false;
  }
  return {
    repository: true,
    gitDir,
    dirty,
    upstream: remotes.includes('upstream'),
    tag: tag === 'last-upstream-merge',
    legacyHook,
  };
}

function readResumeNote(state) {
  if (!state.repository) return null;
  try {
    const note = JSON.parse(
      fs.readFileSync(path.join(state.gitDir, RESUME_NOTE), 'utf8'),
    );
    if (!note || typeof note.from !== 'string') return null;
    const list = (value, ok) => (Array.isArray(value) ? value.filter(ok) : []);
    const isString = (value) => typeof value === 'string';
    const skills =
      note.skills && typeof note.skills === 'object' ? note.skills : {};
    return {
      from: note.from,
      port: list(note.port, (entry) => entry && isString(entry.key)).map(
        ({ key, hint }) => ({ key, hint: isString(hint) ? hint : null }),
      ),
      notes: list(note.notes, isString),
      skills: {
        edited: list(skills.edited, isString),
        own: list(skills.own, isString),
      },
    };
  } catch {
    return null;
  }
}

/** What an `--apply` in progress leaves for the run that finishes it. */
function resumeNote(plan, version) {
  return {
    from: plan.from,
    to: version,
    port: plan.port,
    notes: plan.notes,
    skills: { edited: plan.skills.edited, own: plan.skills.own },
  };
}

function readJsonIfFile(root, key) {
  if (entryAt(root, key) !== 'file') return undefined;
  try {
    return parseJson(fs.readFileSync(path.join(root, key), 'utf8'));
  } catch {
    return null;
  }
}

const dependsOnCoursewright = (data) =>
  Boolean(data) &&
  ['dependencies', 'devDependencies'].some(
    (kind) =>
      data[kind] &&
      typeof data[kind] === 'object' &&
      'coursewright' in data[kind],
  );

/**
 * Whether `root` is a course made from the 1.x template, and on which
 * release, or the refusal that says what it is instead.
 *
 * A 1.x course holds the tooling's CLI and its update script at its root, and
 * its `package.json` does not depend on `coursewright`: it is that package's
 * copy. `course.config.yml` says nothing either way, because every 1.x
 * release shipped one and a thin project has one too. The release is the
 * `version` in `package.json`, which the update script kept in step with the
 * tooling it merged.
 *
 * @param {string} root
 * @param {{ resume?: object|null }} [options] - The note an interrupted run
 *   left: the release it found, and leave to go on without the signals.
 * @returns {{ from: string }}
 * @throws {RefusalError}
 */
function detectLegacy(
  root,
  { resume = null, version = legacyManifest().version } = {},
) {
  if (resume) return { from: resume.from };
  const data = readJsonIfFile(root, 'package.json');
  const hasCli = entryAt(root, 'cli/index.js') === 'file';
  const hasScript = entryAt(root, 'update-from-upstream.sh') === 'file';
  if (data && data.files && data.exports && hasCli) {
    throw new RefusalError(
      `${root} is Coursewright's own repository, or a 1.x course that its ` +
        'update script merged Coursewright 2 into. There is nothing to ' +
        'migrate here. For the second: undo the commit "Import upstream ' +
        'updates from coursewright" with git revert, then run migrate again.',
    );
  }
  if (dependsOnCoursewright(data)) {
    throw new RefusalError(
      `${root} already installs Coursewright as a package: it is a ` +
        'Coursewright 2 project, and there is nothing to migrate. ' +
        'npx coursewright upgrade keeps its files current.',
    );
  }
  if (!hasCli || !hasScript || data === undefined) {
    throw new RefusalError(
      `${root} is not a course made from the Coursewright 1.x template: that ` +
        'holds package.json, cli/index.js and update-from-upstream.sh at its ' +
        'root. Run migrate from the root of the course repository.',
    );
  }
  if (data === null) {
    throw new RefusalError(
      `The package.json in ${root} is not valid JSON. Fix it, then run ` +
        'migrate again.',
    );
  }
  const from = typeof data.version === 'string' ? data.version : 'unknown';
  if (from !== version) {
    throw new RefusalError(
      `This course is on Coursewright ${from}, and migrate moves a course ` +
        `from ${version}: what it removes and what it reports as ` +
        `edited is what ${version} shipped. Update the course to ` +
        `${version} first with ./update-from-upstream.sh, which is ` +
        `safe while the main branch of Coursewright is still at ` +
        `${version}, commit, and run migrate again. The release is ` +
        'read from "version" in package.json; if you made that number ' +
        "your course's own, set it to the release the course holds, which " +
        'the top entry of its CHANGELOG.md names, for the migration.',
    );
  }
  return { from };
}

/**
 * Every regular file under `root`, as keys with forward slashes, links listed
 * and never followed, without dependencies, builds and the git folder.
 */
function listCourse(root) {
  const out = [];
  const walk = (dir, prefix) => {
    for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIPPED_ANYWHERE.has(dirent.name)) continue;
      if (!prefix && SKIPPED_AT_ROOT.has(dirent.name)) continue;
      const key = prefix ? `${prefix}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) walk(path.join(dir, dirent.name), key);
      else if (dirent.isFile() || dirent.isSymbolicLink()) out.push(key);
    }
  };
  walk(root, '');
  return out.sort();
}

function hashOf(root, key) {
  return hashContent(fs.readFileSync(path.join(root, ...key.split('/'))));
}

function readShipped(starterDir, key) {
  return fs.readFileSync(shippedPath(starterDir, key));
}

/** The shipped skills, by folder name. */
function shippedSkills(sourceDir) {
  try {
    return new Set(
      fs
        .readdirSync(sourceDir, { withFileTypes: true })
        .filter((dirent) => dirent.isDirectory())
        .map((dirent) => dirent.name),
    );
  } catch {
    return new Set();
  }
}

// --- The plan ------------------------------------------------------------------

/**
 * Read the course and decide everything, writing nothing.
 *
 * @param {object} [options]
 * @param {string} [options.root]        - The course. For tests.
 * @param {string} [options.starterDir]  - The shipped starter. For tests.
 * @param {string} [options.skillsDir]   - The shipped skills. For tests.
 * @param {string} [options.version]     - The engine version. For tests.
 * @param {boolean} [options.apply]      - Refuse what `--apply` refuses.
 * @param {object} [options.manifest]    - The 1.x record. For tests.
 */
function planMigration(options = {}) {
  const {
    root = migrateRoot(),
    starterDir = STARTER_DIR,
    skillsDir = path.join(PACKAGE_ROOT, '.agents', 'skills'),
    version = pkg.version,
    apply = false,
    manifest = legacyManifest(),
    ignoreNote = false,
  } = options;
  const gitInfo = gitState(root);
  // A note in a clean tree is left from a run whose changes were thrown away
  // (`git reset --hard`): there is nothing half done to go on with. In a
  // dirty tree it is taken at its word for now, and held to it at the end,
  // once the plan says which changes are the migration's own.
  const note = ignoreNote ? null : readResumeNote(gitInfo);
  const resume = note && gitInfo.dirty.length ? note : null;
  const { from } = detectLegacy(root, { resume, version: manifest.version });
  const shippedVersion = (key) =>
    isShippedVersion(key, hashOf(root, key), manifest);

  if (apply) {
    if (!gitInfo.repository) {
      throw new RefusalError(
        `${root} is not in a git repository. migrate --apply removes ` +
          'files, and git is what holds them afterwards: put the course ' +
          'under git and commit it first.',
      );
    }
    if (gitInfo.dirty.length && !resume) {
      throw new RefusalError(
        'The git tree has uncommitted changes, and migrate --apply needs a ' +
          'clean one, so that git holds the course exactly as it was and ' +
          'the migration is the only change to review. Commit or stash ' +
          `first:\n${listed(gitInfo.dirty)}`,
      );
    }
  }

  // The engine's own files have to be there before anything is decided: a
  // broken install would read as a starter that ships nothing.
  if (entryAt(starterDir, 'package.json') !== 'file') {
    throw new RefusalError(
      `No starter files found in ${starterDir}, where this copy of ` +
        'Coursewright should ship them. Reinstall it; nothing in the course ' +
        'was changed.',
    );
  }
  const skillNames = shippedSkills(skillsDir);
  if (skillNames.size === 0) {
    throw new RefusalError(
      `No skills found in ${skillsDir}, where this copy of Coursewright ` +
        'should ship them. Reinstall it; nothing in the course was changed.',
    );
  }

  const plan = {
    root,
    from,
    to: version,
    resume: Boolean(resume),
    git: gitInfo,
    remove: [], // keys: tooling and untouched files of the 1.x tooling
    write: [], // { key, content, label }
    kept: [], // { key, why }
    port: [], // { key, hint }
    notes: [],
    leftAlone: [], // { key, why }
    carried: [], // keys a step of PLAN_STEPS writes
    skills: { edited: [], own: [], retiredKept: [], retiredRemoved: [] },
    packageJson: null,
  };
  const removing = new Set();
  const remove = (key) => {
    plan.remove.push(key);
    removing.add(key);
  };

  // The paths 1.10.0 shipped.
  const retired = new Map();
  for (const key of Object.keys(manifest.files)) {
    if (!isSafeKey(key)) continue;
    const kind = classify(key, manifest);
    if (['content', 'link', 'unknown', 'given', 'managed'].includes(kind)) {
      continue;
    }
    const at = entryAt(root, key);
    if (at === 'missing') continue;
    if (at === 'other') {
      plan.leftAlone.push({
        key,
        why: 'it is not a regular file, or a link leads to it',
      });
      continue;
    }
    const edited = !shippedVersion(key);
    if (kind === 'tooling') {
      remove(key);
      if (edited) plan.port.push({ key, hint: portingHint(key) });
    } else if (kind === 'lockfile') {
      remove(key);
    } else if (kind === 'ownWhenEdited') {
      if (edited) plan.kept.push({ key, why: ownHint(key) });
      else remove(key);
    } else if (kind === 'skill') {
      const name = skillOf(key);
      if (skillNames.has(name)) {
        if (edited && !plan.skills.edited.includes(name)) {
          plan.skills.edited.push(name);
        }
      } else {
        if (!retired.has(name)) retired.set(name, { edited: false, files: [] });
        const skill = retired.get(name);
        skill.files.push(key);
        if (edited) skill.edited = true;
      }
    }
  }
  for (const [name, skill] of retired) {
    if (skill.edited) {
      plan.skills.retiredKept.push(name);
    } else {
      plan.skills.retiredRemoved.push(name);
      skill.files.forEach(remove);
    }
  }

  // The files the starter gives once.
  for (const key of GIVEN) {
    const shippedFile = shippedPath(starterDir, key);
    if (!fs.existsSync(shippedFile)) continue;
    const shipped = fs.readFileSync(shippedFile);
    const at = entryAt(root, key);
    if (at === 'other') {
      plan.leftAlone.push({
        key,
        why: 'it is not a regular file, or a link leads to it',
      });
      continue;
    }
    if (at === 'missing') {
      plan.write.push({ key, content: shipped, label: 'add' });
      continue;
    }
    const hash = hashOf(root, key);
    if (hash === hashContent(shipped)) continue;
    if (isShippedVersion(key, hash, manifest)) {
      plan.write.push({ key, content: shipped, label: 'update' });
    } else {
      plan.kept.push({
        key,
        why: "you edited it; compare it with the starter's, which a new course gets",
      });
    }
  }

  // The workflows: the starter's callers, whatever was there.
  for (const key of CALLERS) {
    const shipped = readShipped(starterDir, key);
    const at = entryAt(root, key);
    if (at === 'other') {
      plan.leftAlone.push({
        key,
        why: 'it is not a regular file, or a link leads to it',
      });
      continue;
    }
    if (at === 'file') {
      const hash = hashOf(root, key);
      if (hash === hashContent(shipped)) continue;
      if (!isShippedVersion(key, hash, manifest)) {
        plan.port.push({ key, hint: portingHint(key) });
      }
    }
    plan.write.push({
      key,
      content: shipped,
      label: at === 'file' ? 'replace' : 'add',
    });
  }

  // AGENTS.md: the starter's course edition, marked block and all.
  {
    const key = 'AGENTS.md';
    const shipped = readShipped(starterDir, key);
    const at = entryAt(root, key);
    if (at === 'other') {
      plan.leftAlone.push({
        key,
        why: 'it is not a regular file, or a link leads to it',
      });
    } else if (at === 'missing' || hashOf(root, key) !== hashContent(shipped)) {
      if (at === 'file' && !shippedVersion(key)) {
        plan.port.push({
          key,
          hint:
            'it is not one any 1.x release shipped: carry your own guidance ' +
            "across into the starter's, outside the marked block, which " +
            'npx coursewright upgrade keeps current',
        });
      }
      plan.write.push({
        key,
        content: shipped,
        label: at === 'file' ? 'replace' : 'add',
      });
    }
  }

  // .gitignore: the starter's, then the author's own lines.
  {
    const key = '.gitignore';
    const at = entryAt(root, key);
    if (at === 'other') {
      plan.leftAlone.push({
        key,
        why: 'it is not a regular file, or a link leads to it',
      });
    } else {
      const course =
        at === 'file' ? fs.readFileSync(path.join(root, key), 'utf8') : '';
      const merged = migrateGitignore({
        course,
        legacy: manifest.gitignore,
        starter: readShipped(starterDir, key).toString('utf8'),
        inUse: rulesInUse(root, gitInfo),
      });
      const below = merged.own.length + merged.kept.length;
      if (merged.text !== course) {
        plan.write.push({
          key,
          content: merged.text,
          label: at === 'file' ? 'replace' : 'add',
          detail: below
            ? `the starter's, and ${below} line${below === 1 ? '' : 's'} of yours below it`
            : "the starter's",
        });
      }
      if (merged.kept.length) {
        plan.notes.push(
          `.gitignore: kept ${merged.kept.join(', ')} from 1.x's, below the ` +
            "starter's block, which has no such rule: it ignores files that " +
            'are in this folder now, and without it git would offer them ' +
            'for the next commit.',
        );
      }
      if (merged.reinstated.length) {
        plan.notes.push(
          `.gitignore: you had taken ${merged.reinstated.join(', ')} out of ` +
            "1.x's; the starter's block ignores it again. A line of your own " +
            'below the block starting with ! undoes that.',
        );
      }
    }
  }

  // The course's own files: what still uses clsx, what still names the CLI.
  const files = listCourse(root).filter((key) => !removing.has(key));
  const keepClsx = files.some(
    (key) =>
      CODE_FILE.test(key) &&
      entryAt(root, key) === 'file' &&
      CLSX_IMPORT.test(fs.readFileSync(path.join(root, key), 'utf8')),
  );
  const ownInTooling = files.filter(
    (key) =>
      TOOLING_DIRS.some((dir) => key.startsWith(`${dir}/`)) &&
      !Object.hasOwn(manifest.files, key),
  );
  if (ownInTooling.length) {
    plan.notes.push(
      `Kept, because ${manifest.version} never shipped them: ` +
        `${named(ownInTooling)}. A component or stylesheet of your own under ` +
        'src/ still works in 2.0, and so does a theme or an export style of ' +
        'your own, named by its path in course.config.yml. A file of your ' +
        'own among the 1.x code (cli/, lib/, scripts/, test/) has nothing ' +
        'left around it to run it.',
    );
  }
  for (const key of files) {
    if (!key.startsWith('.github/workflows/') || CALLERS.includes(key))
      continue;
    if (Object.hasOwn(manifest.files, key)) continue;
    if (entryAt(root, key) !== 'file') continue;
    const text = fs.readFileSync(path.join(root, key), 'utf8');
    if (/cli\/index\.js|update-from-upstream/.test(text)) {
      plan.notes.push(
        `${visible(key)} is a workflow of your own, kept, and it runs cli/index.js or ` +
          'the update script, which are gone: use npx coursewright <command>.',
      );
    }
  }
  for (const step of PLAN_STEPS) step({ root, plan });
  plan.notes.push(...configNotes(root, plan, removing));
  {
    const linking = linksIntoRemoved(
      root,
      files.filter(
        (key) =>
          !key.startsWith(`${SKILLS_DIR}/`) &&
          !plan.write.some((entry) => entry.key === key) &&
          !(key === 'README.md' && shippedVersion(key)),
      ),
      removing,
    );
    if (linking.length) {
      plan.notes.push(
        `${linking.length === 1 ? 'A file of yours links' : 'Files of yours link'} ` +
          `to tooling files that are removed: ${named(linking)}. The docs and ` +
          'templates are in the package now, so ../docs/customisation.md ' +
          'from context/ becomes ../node_modules/coursewright/docs/customisation.md.',
      );
    }
  }

  // package.json.
  {
    const key = 'package.json';
    // `detectLegacy` read it already, unless the note of an interrupted run
    // stood in for that: then the refusal is the one a run without a note
    // gives.
    const course = readJsonIfFile(root, key);
    if (!course || typeof course !== 'object' || Array.isArray(course)) {
      if (resume) return planMigration({ ...options, ignoreNote: true });
      throw new RefusalError(
        `The package.json in ${root} does not hold a JSON object. Fix it, ` +
          'then run migrate again.',
      );
    }
    const text = fs.readFileSync(path.join(root, key), 'utf8');
    const starter = JSON.parse(readShipped(starterDir, key).toString('utf8'));
    const result = migratePackageJson({
      course,
      legacy: manifest.packageJson,
      starter,
      version,
      folder: path.basename(root),
      keepClsx,
    });
    const next = stringifyLike(text, result.data);
    plan.packageJson = {
      text: next,
      changed: next !== text,
      changes: result.changes,
    };
    plan.notes.push(...result.notes);
  }

  // The README a course made from the template started with.
  if (entryAt(root, 'README.md') === 'file' && shippedVersion('README.md')) {
    plan.notes.push(
      "README.md is still Coursewright's own README, as the 1.x template " +
        'copied it. It is kept; npx coursewright setup --readme copy replaces it ' +
        'with one for your course.',
    );
  }

  // The skills: the shipped set over the 1.x copies, by `skills install
  // --force`, planned now with the rest.
  plan.skills.plan = planSkills({
    projectRoot: root,
    sourceDir: skillsDir,
    force: true,
  });
  // `--force` also writes over a file 1.x never shipped that sits where a
  // shipped skill's file goes: a skill of the author's own under a name
  // Coursewright ships now. Said by name, like an edited one.
  for (const entry of skillEntries(plan)) {
    const key = `${SKILLS_DIR}/${entry.key}`;
    if (entry.op !== 'write' || entry.status === 'missing') continue;
    if (Object.hasOwn(manifest.files, key)) continue;
    const name = skillOf(key);
    if (!plan.skills.own.includes(name)) plan.skills.own.push(name);
  }

  // The upgrade's own refusals (a starter without workflows, a shipped file
  // without its block) before anything is written.
  planUpgrade({ projectRoot: root, starterDir, force: true });

  plan.remove.sort();

  if (resume) {
    const foreign = foreignChanges(plan, { manifest, skillNames });
    // Nothing in the tree is the migration's doing: the interrupted run was
    // undone, and this is a run like any other, in a dirty tree.
    if (foreign.length === gitInfo.dirty.length) {
      return planMigration({ ...options, ignoreNote: true });
    }
    if (foreign.length) {
      throw new RefusalError(
        'An earlier migrate --apply stopped halfway, and the tree holds ' +
          'uncommitted changes that are not its own:\n' +
          `${listed(foreign)}\n` +
          'git does not hold them, so migrate will not write over them or ' +
          'go on around them. Commit or stash them, or put a file back with ' +
          'git restore <path>, then run migrate again: it finishes what ' +
          'that run started.',
      );
    }
    // What the interrupted run found and this one no longer can: the edited
    // files it removed, the notes on what it rewrote.
    const known = new Set(resume.port.map((entry) => entry.key));
    plan.port = [
      ...resume.port,
      ...plan.port.filter((entry) => !known.has(entry.key)),
    ];
    plan.notes = [...new Set([...resume.notes, ...plan.notes])];
    for (const list of ['edited', 'own']) {
      plan.skills[list] = [
        ...new Set([...resume.skills[list], ...plan.skills[list]]),
      ];
    }
  }
  return plan;
}

/** The file entries of the skills plan, none in a project that ships them. */
function skillEntries(plan) {
  const managed = plan.skills.plan && plan.skills.plan.plan;
  return managed ? managed.entries : [];
}

/** Uncommitted changes as the lines of a message, ten at most. */
function listed(entries) {
  const lines = entries
    .slice(0, 10)
    .map((entry) => `  ${entry.code} ${visible(entry.path)}`);
  if (entries.length > 10) lines.push(`  … ${entries.length - 10} more`);
  return lines.join('\n');
}

/**
 * The uncommitted changes that are not the migration's own, in a tree an
 * interrupted `--apply` left: everything but a removed file the plan removes
 * (tooling 1.x shipped, a skill no longer shipped) and a file that already
 * holds what the plan writes. A file the plan still has to write or remove
 * and that git sees as changed was changed by somebody else, and so was any
 * path the migration has no business with.
 *
 * @returns {object[]} The entries of `plan.git.dirty` that are foreign.
 */
function foreignChanges(plan, { manifest, skillNames }) {
  const pending = new Set([
    ...plan.remove,
    ...plan.write.map((entry) => entry.key),
    ...(plan.packageJson.changed ? ['package.json'] : []),
  ]);
  const written = new Set([
    ...GIVEN,
    ...CALLERS,
    'AGENTS.md',
    '.gitignore',
    'package.json',
    UPGRADE_RECORD,
    `${SKILLS_DIR}/${SKILLS_RECORD}`,
    '.claude/skills',
    ...plan.carried,
  ]);
  for (const entry of skillEntries(plan)) {
    const key = `${SKILLS_DIR}/${entry.key}`;
    if (entry.op === 'none') written.add(key);
    else pending.add(key);
  }
  const removed = (key) => {
    if (!Object.hasOwn(manifest.files, key)) return false;
    const kind = classify(key, manifest);
    if (kind === 'skill') return !skillNames.has(skillOf(key));
    return ['tooling', 'lockfile', 'ownWhenEdited'].includes(kind);
  };
  return plan.git.dirty.filter(({ key }) => {
    if (key === null) return true;
    if (entryAt(plan.root, key) === 'missing') return !removed(key);
    return pending.has(key) || !written.has(key);
  });
}

/**
 * The rules of the course's `.gitignore` that ignore something in the tree
 * right now, as the lines they are. Asked of git, which is the one that
 * knows; nothing outside a repository, where there is nobody to ask.
 */
function rulesInUse(root, gitInfo) {
  if (!gitInfo.repository) return [];
  const ignored = git(root, [
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
    '-z',
  ]).stdout;
  if (!ignored) return [];
  // `source NUL line NUL pattern NUL path NUL`, for every path.
  const fields = git(
    root,
    ['check-ignore', '-v', '-z', '--stdin'],
    ignored,
  ).stdout.split('\0');
  const rules = new Set();
  for (let i = 0; i + 3 < fields.length; i += 4) {
    if (fields[i] === '.gitignore') rules.add(fields[i + 2].trimEnd());
  }
  return [...rules];
}

/** Why an edited file that may be the author's own is kept, and what next. */
function ownHint(key) {
  if (key === 'static/img/favicon.ico') {
    return (
      'you replaced the site icon: give it a name of its own under static/ ' +
      'and set favicon: in course.config.yml to it, because a project file ' +
      "under the shipped icon's name does not reliably win " +
      `(${doc('customisation.md#the-site-icon')})`
    );
  }
  if (key === 'LICENSE') {
    return (
      "you edited it. 1.x's LICENSE was the tooling's MIT licence, which no " +
      "longer has any of Coursewright's code to cover here; course/LICENSE.md " +
      `licenses your course (${doc('customisation.md#licence')})`
    );
  }
  if (key === '.github/FUNDING.yml') {
    return 'it is not the copy 1.x made, so it is taken to be your own';
  }
  return 'you edited it, so it is taken to be your own';
}

/**
 * A theme or export style 1.x found by its bare name in the course's own
 * folders: 2.0 looks a bare name up in the package, and a course's own one by
 * its path. Read from the course.config.yml the plan writes, when it writes
 * one; a file the plan removes is no theme of the course's own.
 */
function configNotes(root, plan, removing) {
  const key = 'course.config.yml';
  const planned = plan.write.find((entry) => entry.key === key);
  if (!planned && entryAt(root, key) !== 'file') return [];
  let config;
  try {
    config = loadYaml(
      planned
        ? String(planned.content)
        : fs.readFileSync(path.join(root, key), 'utf8'),
    );
  } catch {
    return [];
  }
  if (!config || typeof config !== 'object') return [];
  const notes = [];
  const bare = (value) =>
    typeof value === 'string' && !value.includes('/') && !value.includes('\\');
  if (bare(config.theme) && !config.theme.endsWith('.css')) {
    const own = `src/css/themes/${config.theme}.css`;
    const builtIn = path.join(
      PACKAGE_ROOT,
      'src',
      'css',
      'themes',
      `${config.theme}.css`,
    );
    if (
      !fs.existsSync(builtIn) &&
      entryAt(root, own) === 'file' &&
      !removing.has(own)
    ) {
      notes.push(
        `course.config.yml: theme: ${config.theme} is your own theme. 2.0 ` +
          'looks a bare name up among its built-in themes; name yours by its ' +
          `path: theme: ${own}`,
      );
    }
  }
  const style = config.export && config.export.style;
  if (bare(style)) {
    const own = `export-styles/${style}`;
    const builtIn = path.join(PACKAGE_ROOT, 'export-styles', style);
    const staying = listCourse(root).some(
      (file) => file.startsWith(`${own}/`) && !removing.has(file),
    );
    if (!fs.existsSync(builtIn) && staying) {
      notes.push(
        `course.config.yml: export.style: ${style} is your own export style. ` +
          '2.0 looks a bare name up among its built-in styles; name yours by ' +
          `its path: style: ${own}`,
      );
    }
  }
  return notes;
}

const MARKDOWN_LINK = /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;

/**
 * The markdown files among `keys` with a relative link to a file the plan
 * removes, or to a folder the removal leaves nothing of: the guides in
 * `context/` that 1.x wrote link to `../docs/` and `../templates/`.
 *
 * @param {string} root
 * @param {string[]} keys - The files that stay.
 * @param {Set<string>} removing - The files that go.
 * @returns {string[]}
 */
function linksIntoRemoved(root, keys, removing) {
  const foldersOf = (list) => {
    const folders = new Set();
    for (const key of list) {
      for (let dir = path.posix.dirname(key); dir !== '.';) {
        folders.add(dir);
        dir = path.posix.dirname(dir);
      }
    }
    return folders;
  };
  const staying = foldersOf(keys);
  const going = foldersOf(removing);
  return keys.filter((key) => {
    if (!/\.mdx?$/.test(key) || entryAt(root, key) !== 'file') return false;
    const text = fs.readFileSync(path.join(root, ...key.split('/')), 'utf8');
    for (const [, link] of text.matchAll(MARKDOWN_LINK)) {
      const target = link.split(/[#?]/)[0];
      if (
        !target ||
        target.startsWith('/') ||
        /^[a-z][\w+.-]*:/i.test(target)
      ) {
        continue;
      }
      const to = path.posix
        .normalize(path.posix.join(path.posix.dirname(key), target))
        .replace(/\/$/, '');
      if (removing.has(to) || (going.has(to) && !staying.has(to))) return true;
    }
    return false;
  });
}

/** Keys by name, up to a dozen, and as `summarise` gives them beyond that. */
function named(keys) {
  return visible(keys.length <= 12 ? keys.join(', ') : summarise(keys));
}

/** Keys as a short list: whole folders as `cli/ (47 files)`. */
function summarise(keys) {
  const groups = new Map();
  for (const key of keys) {
    const slash = key.indexOf('/');
    const group = slash === -1 ? key : `${key.slice(0, slash)}/`;
    groups.set(group, (groups.get(group) || 0) + 1);
  }
  return [...groups]
    .map(([group, n]) =>
      group.endsWith('/') ? `${group} (${n} file${n === 1 ? '' : 's'})` : group,
    )
    .join(', ');
}

// --- Applying it ---------------------------------------------------------------

/**
 * Remove `key` when it is still a regular file, then every folder above it
 * that the removal emptied, up to the course root.
 */
function removeFile(root, key) {
  if (entryAt(root, key) !== 'file') return false;
  const file = path.join(root, ...key.split('/'));
  fs.unlinkSync(file);
  let dir = path.dirname(file);
  while (dir !== root && dir.startsWith(root + path.sep)) {
    try {
      fs.rmdirSync(dir);
    } catch {
      break;
    }
    dir = path.dirname(dir);
  }
  return true;
}

/** Write `key` when nothing but a regular file, or nothing, is there. */
function writeFile(root, key, content) {
  const at = entryAt(root, key);
  if (at === 'other') return false;
  const file = path.join(root, ...key.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return true;
}

/**
 * Carry out a plan. `step` is called before each stage with its name, so a
 * test can stop a run halfway, as an interruption would.
 *
 * @param {ReturnType<typeof planMigration>} plan
 * @param {object} [options]
 * @param {string} [options.starterDir]
 * @param {string} [options.version]
 * @param {(stage: string) => void} [options.step]
 */
function applyMigration(
  plan,
  { starterDir = STARTER_DIR, version = pkg.version, step = () => {} } = {},
) {
  const { root } = plan;
  const noteFile = path.join(plan.git.gitDir, RESUME_NOTE);
  fs.writeFileSync(noteFile, `${JSON.stringify(resumeNote(plan, version))}\n`);

  step('remove');
  for (const key of plan.remove) {
    if (!SIGNALS.includes(key)) removeFile(root, key);
  }
  step('write');
  for (const entry of plan.write) writeFile(root, entry.key, entry.content);
  step('skills');
  const skills = installSkills({
    force: true,
    version,
    plan: plan.skills.plan,
  });
  step('package.json');
  if (plan.packageJson.changed) {
    writeFile(root, 'package.json', plan.packageJson.text);
  }
  step('signals');
  for (const key of plan.remove) {
    if (SIGNALS.includes(key)) removeFile(root, key);
  }
  step('records');
  const upgrade = planUpgrade({ projectRoot: root, starterDir });
  // A folder or a link where a managed file goes was left alone above and
  // reported; an upgrade leaves it alone too.
  const behind = upgrade.entries.filter(
    (entry) => entry.status !== 'current' && entry.status !== 'not-a-file',
  );
  if (behind.length) {
    // Every other managed part was written from the starter above, so this
    // is a defect here, not a choice of the author's.
    throw new Error(
      `migrate left parts that npx coursewright upgrade does not read as current: ` +
        behind.map((entry) => `${entry.label} (${entry.status})`).join(', '),
    );
  }
  applyUpgrade(upgrade, { version });
  fs.rmSync(noteFile, { force: true });
  return { skills };
}

// --- The command ---------------------------------------------------------------

/**
 * `npx coursewright migrate`.
 *
 * @param {{ apply?: boolean }} [options]
 */
function migrateCommand(options = {}) {
  const apply = Boolean(options.apply);
  const plan = planMigration({ apply });
  let result = null;
  if (apply) result = applyMigration(plan);
  report(plan, { apply });
  if (result && result.skills.link === 'failed') {
    log.warn(
      '[migrate] Could not create .claude/skills, the link Claude Code finds ' +
        `the skills by: see ${doc('troubleshooting.md#skills-not-found-on-windows')}.`,
    );
  }
  closing(plan, { apply });
}

function report(plan, { apply }) {
  const did = (done, would) => (apply ? done : would);
  const line = (text) => log.info(`  ${text}`);
  log.info(
    `[migrate] ${did('Migrated', 'Would migrate')} this course from the ` +
      `Coursewright ${plan.from} template to Coursewright ${plan.to}, ` +
      `installed as a package${apply ? '' : ' (dry run, nothing written)'}.`,
  );
  if (plan.resume) {
    log.info(
      '[migrate] An earlier migrate --apply stopped halfway; this run ' +
        `${did('finished', 'would finish')} it.`,
    );
  }

  if (plan.remove.length) {
    log.info(
      `${did('Removed', 'Remove')} the 1.x tooling (${plan.remove.length} files):`,
    );
    line(summarise(plan.remove));
  }
  const writes = plan.write.map(
    (entry) =>
      `${entry.key} (${entry.label}${entry.detail ? `: ${entry.detail}` : ''})`,
  );
  if (plan.packageJson.changed) writes.push('package.json (rewrite)');
  if (writes.length) {
    log.info(`${did('Wrote', 'Write')} from the starter:`);
    writes.forEach(line);
  }
  if (plan.packageJson.changed && plan.packageJson.changes.length) {
    log.info(`package.json:`);
    plan.packageJson.changes.forEach(line);
  }
  log.info(
    `${did('Installed', 'Install')} the skills Coursewright ${plan.to} ships ` +
      'over their 1.x copies, and their record, as npx coursewright skills install ' +
      '--force does.',
  );
  if (plan.skills.retiredRemoved.length) {
    line(
      `${did('removed', 'remove')}, no longer shipped: ` +
        plan.skills.retiredRemoved.map((name) => `/${name}`).join(', '),
    );
  }
  log.info(
    `${did('Wrote', 'Write')} .coursewright-managed.json, the record ` +
      'npx coursewright upgrade keeps.',
  );
  log.info(
    'Kept, as yours: course/, context/, sources/, evaluations/, ' +
      'course.config.yml, .canvas-sync.json, .env, README.md, and every ' +
      'file the 1.x tooling never shipped.',
  );
  for (const note of plan.notes) log.info(`  - ${note}`);

  // What needs the author, said even under --quiet.
  const port = [
    ...plan.port.map(
      ({ key, hint }) => `${key}: you edited it${hint ? `; ${hint}` : ''}.`,
    ),
    ...plan.skills.edited.map(
      (name) =>
        `.agents/skills/${name}/: you edited this skill; it is ` +
        `${did('replaced', 'to be replaced')} by the version Coursewright ` +
        `${plan.to} ships. Carry your change across, or keep your copy under ` +
        'a name of your own.',
    ),
    ...plan.skills.own
      .filter((name) => !plan.skills.edited.includes(name))
      .map(
        (name) =>
          `.agents/skills/${name}/: a skill of your own under the name of ` +
          `one Coursewright ${plan.to} ships, which ` +
          `${did('replaced', 'is to replace')} its files. Keep yours under ` +
          'another name.',
      ),
  ];
  if (port.length) {
    log.refusal(
      `[migrate] To port by hand (${port.length}), ` +
        `${did('removed or replaced', 'to be removed or replaced')}; ` +
        'git show HEAD:<path> shows your version:',
    );
    port.forEach((text) => log.refusal(`  - ${text}`));
  }
  const kept = [
    ...plan.kept.map(({ key, why }) => `${key}: ${why}.`),
    ...plan.skills.retiredKept.map(
      (name) =>
        `.agents/skills/${name}/: a skill 2.0 no longer ships, which you ` +
        'edited. Delete it if you do not use it.',
    ),
    ...plan.leftAlone.map(({ key, why }) => `${key}: left alone, ${why}.`),
  ];
  if (kept.length) {
    log.refusal(`[migrate] Kept for you to decide (${kept.length}):`);
    kept.forEach((text) => log.refusal(`  - ${text}`));
  }

  const gitNotes = [];
  if (plan.git.upstream) {
    gitNotes.push(
      'the remote upstream, which the update script merged from: git remote remove upstream',
    );
  }
  if (plan.git.tag) {
    gitNotes.push(
      'the tag last-upstream-merge, which the update script moved: git tag -d last-upstream-merge',
    );
  }
  if (plan.git.legacyHook) {
    gitNotes.push(
      '.git/hooks/pre-push runs node cli/index.js check, which is gone, so ' +
        'every push fails until npx coursewright hooks install replaces it (after npm install)',
    );
  }
  if (gitNotes.length) {
    log.refusal('[migrate] In git, which migrate never touches:');
    gitNotes.forEach((text) => log.refusal(`  - ${text}`));
  }
}

function closing(plan, { apply }) {
  if (!apply) {
    log.refusal(
      [
        plan.resume
          ? '[migrate] Dry run: nothing was written. To finish the ' +
            'migration, run:'
          : '[migrate] Dry run: nothing was written. To migrate, commit ' +
            'everything, then run:',
        `  npx coursewright@${plan.to} migrate --apply`,
        'git keeps the course as it was either way.',
      ].join('\n'),
    );
    return;
  }
  const steps = [
    'npm install, which installs Coursewright and writes a new package-lock.json',
    'npx coursewright check',
    'npx coursewright build',
  ];
  if (plan.git.legacyHook) steps.push('npx coursewright hooks install');
  steps.push(
    'git status and git diff: port what is listed above, then commit it all',
  );
  log.refusal(
    [
      '[migrate] Nothing is committed. Next:',
      ...steps.map((text, i) => `  ${i + 1}. ${text}`),
      'git holds the course as it was: before you commit, git reset --hard ' +
        'and git clean -fd undo the migration (the tree was clean when it ' +
        `started). The guide: ${doc('migrating-to-2.md')}.`,
    ].join('\n'),
  );
}

module.exports = {
  RESUME_NOTE,
  applyMigration,
  detectLegacy,
  migrateCommand,
  planMigration,
};
