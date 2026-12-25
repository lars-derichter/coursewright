const fs = require('fs');
const path = require('path');

const log = require('./logger');
const pkg = require('../package.json');
const {
  PACKAGE_ROOT,
  PROJECT_ROOT,
  docPath,
  isPackageOwnProject,
} = require('./project-root');
const { RefusalError } = require('../lib/errors');
const { realPathOf } = require('../lib/paths/contain');
const {
  applyManagedPlan,
  planManagedFiles,
  readManagedState,
} = require('../lib/project/managed-files');
const { staleInstall } = require('../lib/project/stale-install');

/**
 * `npx coursewright skills status | install | update`: copy the skills the engine
 * ships into the project's own `.agents/skills/`, and keep them current there
 * without destroying the author's edits, bringing back what the author
 * removed, or writing into a skill of the author's own that carries a shipped
 * skill's name.
 *
 * The copies live in the project, and are committed there, because that is
 * where coding agents look for skills, and because a cloud agent that clones
 * the repository has to find them without an `npm install`. Which file is the
 * engine's, which one the author edited and which one is the author's own is
 * `lib/project/managed-files.js`'s question; this file only says where the
 * skills are and reports the answer per skill.
 *
 * `update` is an alias of `install`: both bring the project to what the engine
 * ships, a first install included, so there is nothing for two commands to
 * differ on.
 */

/**
 * The manifest, in the folder it describes and committed with it. A dot name,
 * so neither an agent looking for skill folders nor a person listing them
 * mistakes it for a skill.
 */
const MANIFEST_NAME = '.coursewright-skills.json';

const MANIFEST_NOTE =
  'Written by npx coursewright skills install: the Coursewright version these ' +
  'skills came from, and a hash of each file as it was installed, so an ' +
  'update can tell your edits from its own files. Commit it with the skills.';

/** Where Claude Code looks, as a link to where every other agent looks. */
const CLAUDE_LINK = path.join('.claude', 'skills');
const CLAUDE_LINK_TARGET = path.join('..', '.agents', 'skills');

const WINDOWS_HELP = docPath('troubleshooting.md#skills-not-found-on-windows');

/** The report's wording for each skill status, in the order it lists them. */
const STATUS_LABELS = {
  'up-to-date': 'up to date',
  'update-available': 'update available',
  'edited-locally': 'edited locally',
  'removed-locally': 'removed locally',
  'name-taken': 'name taken',
  'not-installed': 'not installed',
  'removed-upstream': 'removed upstream',
};

/**
 * The source, the destination and the manifest, and whether the project is
 * where the skills ship from: the package itself, or its own `starter/` in
 * this repository, which receives the skills when the starter is published
 * and never holds a copy of them here. There is nothing to install in either.
 *
 * @param {object} [options]
 * @param {string} [options.sourceDir]   - The shipped skills. For tests: the
 *   default is the package's own `.agents/skills`, what `paths` reports.
 * @param {string} [options.projectRoot] - The project. For tests.
 */
function skillsLocations({
  sourceDir = path.join(PACKAGE_ROOT, '.agents', 'skills'),
  projectRoot = PROJECT_ROOT,
} = {}) {
  const destDir = path.join(projectRoot, '.agents', 'skills');
  return {
    sourceDir,
    destDir,
    manifestFile: path.join(destDir, MANIFEST_NAME),
    projectRoot,
    shipsFromHere:
      isPackageOwnProject(projectRoot) ||
      realPathOf(sourceDir) === realPathOf(destDir),
  };
}

/** The skill a file belongs to: its folder, the first part of its key. */
const skillOf = (key) => key.split('/')[0];

/** A file the author removed, which this run leaves out. */
const isLeftOut = (file) =>
  file.status === 'removed-locally' && file.op === 'none';

/**
 * A file of a skill the project already has under a shipped skill's name,
 * which this run leaves alone with the rest of that skill.
 */
const isTaken = (file) => file.status === 'taken' && file.op === 'none';

/** A file of such a skill that `--force` replaces with the shipped one. */
const isTakenOver = (file) => file.status === 'taken' && file.op === 'write';

/** A file the author edited, which this run keeps. */
const isKeptEdit = (file) =>
  (file.status === 'edited' || file.status === 'removed-edited') &&
  file.op === 'none';

/**
 * The plan's file entries, grouped by skill folder, each with one status.
 *
 * A skill is `not-installed` when none of its files is in the project or was
 * ever recorded there, and `removed-upstream` when the engine ships none of
 * them any more. It is `name-taken` when the project holds a skill of that
 * name the engine never wrote and one of its files differs from the shipped
 * one: the author's own skill, or a copy of the shipped one from before there
 * was a record, which this command cannot tell apart and so leaves alone.
 * Otherwise an edited file outranks everything else, because it is the one
 * line the author has to act on; then a file the author removed, the whole
 * folder or one file of it, makes it `removed-locally`; then any file to write
 * or delete makes it `update-available`.
 *
 * One status cannot say everything: a skill with one file edited and another
 * one outdated is `edited-locally`, and an install still replaces the outdated
 * file. `updateAvailable` carries that second fact. It is true whenever an
 * install would write or delete a file of the skill, whatever its status.
 *
 * @param {import('../lib/project/managed-files').ManagedEntry[]} entries
 * @returns {{ name: string, status: string, updateAvailable: boolean, files: object[] }[]}
 */
function skillsFromEntries(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const name = skillOf(entry.key);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(entry);
  }
  return [...groups].map(([name, files]) => {
    const all = (...statuses) =>
      files.every((file) => statuses.includes(file.status));
    let status;
    if (all('missing')) status = 'not-installed';
    else if (all('removed', 'removed-edited')) status = 'removed-upstream';
    else if (files.some(isTaken)) status = 'name-taken';
    else if (files.some(isKeptEdit)) status = 'edited-locally';
    else if (files.some(isLeftOut)) status = 'removed-locally';
    else if (files.some((file) => file.op !== 'none'))
      status = 'update-available';
    else status = 'up-to-date';
    return {
      name,
      status,
      updateAvailable: files.some((file) => file.op !== 'none'),
      files: files.map(({ key, status: fileStatus, op }) => ({
        path: key,
        status: fileStatus,
        op,
      })),
    };
  });
}

/**
 * Read the project and the engine and plan the install, writing nothing.
 *
 * @param {object} [options]
 * @param {boolean} [options.force]
 * @param {string} [options.sourceDir]
 * @param {string} [options.projectRoot]
 */
function planSkills({ force = false, ...where } = {}) {
  const locations = skillsLocations(where);
  if (locations.shipsFromHere) return { ...locations, plan: null, skills: [] };
  const state = readManagedState(locations);
  // An engine without its skills is a broken install, not a release that
  // retired all of them: planned as one, every installed skill would be
  // deleted as no longer shipped.
  if (Object.keys(state.source).length === 0) {
    throw new RefusalError(
      `No skills found in ${locations.sourceDir}, where this copy of ` +
        'Coursewright should ship them. Reinstall Coursewright; nothing in ' +
        'the project was changed.',
    );
  }
  // By skill: a file the engine adds to a skill the author removed whole stays
  // out with the rest of it.
  const plan = planManagedFiles({ ...state, force, groupOf: skillOf });
  return {
    ...locations,
    installedVersion: state.manifest ? state.manifest.version : null,
    hasManifest: Boolean(state.manifest),
    plan,
    skills: skillsFromEntries(plan.entries),
  };
}

/**
 * Create `.claude/skills` as a relative link to `../.agents/skills` when the
 * project has nothing at that path. Something already there, a link, a folder
 * or the text file a Windows checkout without symlinks leaves, is never
 * replaced.
 *
 * @param {string} projectRoot
 * @param {{ dryRun?: boolean }} [options]
 * @returns {'exists'|'created'|'would-create'|'failed'}
 */
function linkForClaude(projectRoot, { dryRun = false } = {}) {
  const link = path.join(projectRoot, CLAUDE_LINK);
  try {
    fs.lstatSync(link);
    return 'exists';
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (dryRun) return 'would-create';
  try {
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(CLAUDE_LINK_TARGET, link, 'dir');
    return 'created';
  } catch (err) {
    log.verbose(`symlink ${link}: ${err.message}`);
    return 'failed';
  }
}

/**
 * Install or update the skills, and link them for Claude Code.
 *
 * @param {object} [options]
 * @param {boolean} [options.force]  - Replace edited files, write removed
 *   ones again and delete edited files the engine no longer ships.
 * @param {boolean} [options.dryRun] - Plan and report, write nothing.
 * @param {string} [options.version] - Recorded in the manifest. For tests.
 * @param {ReturnType<typeof planSkills>} [options.plan] - A plan already
 *   made with the same `force`, for a caller that plans everything before it
 *   writes anything (`npx coursewright upgrade`).
 * @param {string} [options.sourceDir]
 * @param {string} [options.projectRoot]
 */
function installSkills({
  force = false,
  dryRun = false,
  version = pkg.version,
  plan,
  ...where
} = {}) {
  const result = plan || planSkills({ force, ...where });
  if (result.shipsFromHere) return { ...result, link: null };
  if (!dryRun) {
    applyManagedPlan(result.plan, {
      ...result,
      version,
      note: MANIFEST_NOTE,
    });
  }
  return { ...result, link: linkForClaude(result.projectRoot, { dryRun }) };
}

// --- Reports -----------------------------------------------------------------

/** A path for the report: relative to the project when it is inside it. */
function shown(projectRoot, file) {
  const relative = path.relative(projectRoot, file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative)
    ? relative.split(path.sep).join('/')
    : file;
}

function reportShipsFromHere(result) {
  log.info(
    '[skills] This project is part of Coursewright itself, which ships the ' +
      `skills from ${shown(result.projectRoot, result.sourceDir)}. Nothing to install.`,
  );
}

/**
 * One line per skill status, the names after it; up to date as a count.
 *
 * A skill is on every line that is true of it, not only on its status's: one
 * the author edited or removed part of, which also has an update waiting for
 * another file, is under both, because an install acts on both. Listing it as
 * edited alone would hide what the install is about to change.
 */
function statusLines(skills) {
  const withStatus = (status) =>
    skills.filter((skill) => skill.status === status);
  const names = (list) => list.map((skill) => skill.name);
  const upToDate = withStatus('up-to-date').length;
  const rows = {
    'up-to-date': upToDate ? [String(upToDate)] : [],
    // Not installed and removed upstream have a line of their own below.
    'update-available': names(
      skills.filter(
        (skill) =>
          skill.updateAvailable &&
          skill.status !== 'not-installed' &&
          skill.status !== 'removed-upstream',
      ),
    ),
    'edited-locally': skills
      .filter((skill) => skill.files.some(isKeptEdit))
      .map((skill) => `${skill.name} (${editedFiles(skill).join(', ')})`),
    // The whole skill removed is said by its name alone.
    'removed-locally': skills
      .filter((skill) => skill.files.some(isLeftOut))
      .map((skill) =>
        isRemovedWhole(skill)
          ? skill.name
          : `${skill.name} (${leftOutFiles(skill).join(', ')})`,
      ),
    'name-taken': names(withStatus('name-taken')),
    'not-installed': names(withStatus('not-installed')),
    'removed-upstream': names(withStatus('removed-upstream')),
  };
  return Object.entries(STATUS_LABELS)
    .filter(([status]) => rows[status].length > 0)
    .map(
      ([status, label]) => `  ${label.padEnd(18)}${rows[status].join(', ')}`,
    );
}

/** A file's path relative to its skill folder. */
const inSkill = (file) => file.path.split('/').slice(1).join('/') || file.path;

/** The edited files a skill keeps, relative to its folder. */
function editedFiles(skill) {
  return skill.files.filter(isKeptEdit).map(inSkill);
}

/** The files of a skill the author removed, relative to its folder. */
function leftOutFiles(skill) {
  return skill.files.filter(isLeftOut).map(inSkill);
}

/**
 * Whether the author removed the skill as a whole: every file of it that
 * ships is left out. A file the engine dropped as well has no say.
 */
function isRemovedWhole(skill) {
  const shipped = skill.files.filter((file) => file.status !== 'removed');
  return shipped.length > 0 && shipped.every(isLeftOut);
}

/**
 * What to tell the author when the installed package is older than the one the
 * course asks for, or null. Not in the starter or the package itself, which
 * run this copy whatever `package.json` says.
 */
function staleAdvice(projectRoot = PROJECT_ROOT) {
  if (isPackageOwnProject(projectRoot)) return null;
  return staleInstall({ projectRoot, running: pkg.version })?.advice ?? null;
}

/**
 * Refuse to bring a project's files to an older release than the one that
 * wrote them, for `upgrade` and `skills install`, their dry runs included: what
 * they would list is the way back.
 *
 * @param {string} command - The tag for the message.
 * @throws {RefusalError}
 */
function refuseStaleInstall(command) {
  const advice = staleAdvice();
  if (!advice) return;
  throw new RefusalError(
    `[${command}] ${advice} Nothing in the project was changed.`,
  );
}

/**
 * `npx coursewright skills status`: what an install would do, per skill. Writes
 * nothing.
 *
 * @param {{ json?: boolean }} [options]
 */
function statusCommand(options = {}) {
  const result = planSkills();
  if (options.json) {
    // The answer is the whole point of `--json`, so `--quiet` does not
    // swallow it, as with `paths --json`.
    console.log(JSON.stringify(statusJson(result), null, 2));
    return;
  }
  if (result.shipsFromHere) {
    reportShipsFromHere(result);
    return;
  }
  const into = shown(result.projectRoot, result.destDir);
  const from = result.hasManifest
    ? `installed from ${result.installedVersion || 'an unknown version'}`
    : 'no record of an install';
  log.info(`[skills] Coursewright ${pkg.version} skills in ${into} (${from}):`);
  for (const line of statusLines(result.skills)) log.info(line);
  const stale = staleAdvice();
  if (stale) log.warn(`[skills] ${stale}`);
  // A record to forget counts as well: a skill removed upstream that is
  // already gone from the project.
  const pending = result.skills.some(
    (skill) => skill.updateAvailable || skill.status === 'removed-upstream',
  );
  if (pending && !stale) {
    const verb = result.hasManifest ? 'update' : 'install';
    log.info(
      `[skills] Run npx coursewright skills ${verb} to bring them up to date.`,
    );
  }
  if (result.skills.some((skill) => skill.files.some(isKeptEdit))) {
    log.info(
      '[skills] An update keeps the files you edited; --force replaces them.',
    );
  }
  if (result.skills.some((skill) => skill.files.some(isLeftOut))) {
    log.info(
      '[skills] An update leaves out what you removed; --force restores it.',
    );
  }
  if (result.skills.some((skill) => skill.status === 'name-taken')) {
    log.info(
      '[skills] A skill already here under a shipped name, and not as ' +
        'shipped, is left alone: yours, or an older copy. --force replaces it.',
    );
  }
}

function statusJson(result) {
  const base = {
    version: pkg.version,
    source: result.sourceDir,
    destination: result.destDir,
    shipsWithProject: result.shipsFromHere,
  };
  if (result.shipsFromHere)
    return { ...base, installedVersion: null, skills: [] };
  return {
    ...base,
    installedVersion: result.installedVersion,
    skills: result.skills,
  };
}

/**
 * `npx coursewright skills install`, and `update`, its alias.
 *
 * @param {{ dryRun?: boolean, force?: boolean }} [options]
 */
function installCommand(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);
  refuseStaleInstall('skills');
  const result = installSkills({ force, dryRun });
  if (result.shipsFromHere) {
    reportShipsFromHere(result);
    return;
  }
  reportInstall(result, { dryRun, force });
}

function reportInstall(result, { dryRun, force = false }) {
  const into = shown(result.projectRoot, result.destDir);
  const did = (done, would) => (dryRun ? would : done);
  const byStatus = (status) =>
    result.skills.filter((skill) => skill.status === status);
  const names = (skills) => skills.map((skill) => skill.name).join(', ');

  log.info(
    `[skills] ${did('Installed', 'Would install')} the skills of Coursewright ${pkg.version} in ${into}${dryRun ? ' (dry run, nothing written)' : ''}.`,
  );
  const added = byStatus('not-installed');
  if (added.length) log.info(`  ${did('added', 'would add')}: ${names(added)}`);
  // By what happens to the files rather than by the skill's status: a skill
  // with one file edited and another one outdated is listed as edited, and
  // still gets the outdated one.
  const updated = result.skills.filter(
    (skill) =>
      skill.status !== 'not-installed' &&
      skill.status !== 'removed-upstream' &&
      !skill.files.some(isTakenOver) &&
      skill.files.some(
        (file) =>
          !file.status.includes('edited') &&
          file.status !== 'removed-locally' &&
          file.op !== 'none',
      ),
  );
  if (updated.length) {
    log.info(`  ${did('updated', 'would update')}: ${names(updated)}`);
  }
  const removed = byStatus('removed-upstream').filter((skill) =>
    skill.files.some((file) => file.op === 'delete'),
  );
  if (removed.length) {
    log.info(
      `  ${did('removed', 'would remove')}, no longer shipped: ${names(removed)}`,
    );
  }
  // The edited files `--force` overwrote or deleted, whatever the status of
  // their skill: said by name, since it was the author's work.
  const discarded = result.skills.flatMap((skill) =>
    skill.files
      .filter((file) => file.status.includes('edited') && file.op !== 'none')
      .map((file) => file.path),
  );
  if (discarded.length) {
    log.info(
      `  ${did('discarded', 'would discard')} your edits (--force): ${discarded.join(', ')}`,
    );
  }
  // A skill already in the project under a shipped name, which `--force`
  // replaced: the one case in which this command overwrites a skill it never
  // wrote, so it is said by name and by file.
  const takenOver = result.skills
    .filter((skill) => skill.files.some(isTakenOver))
    .map(
      (skill) =>
        `${skill.name} (${skill.files.filter(isTakenOver).map(inSkill).join(', ')})`,
    );
  if (takenOver.length) {
    log.info(
      `  ${did('replaced', 'would replace')} a skill already here with the shipped one (--force): ${takenOver.join(', ')}`,
    );
  }
  // What `--force` wrote again after the author had removed it.
  const restored = result.skills.flatMap((skill) =>
    skill.files
      .filter((file) => file.status === 'removed-locally' && file.op !== 'none')
      .map((file) => file.path),
  );
  if (restored.length) {
    log.info(
      `  ${did('restored', 'would restore')} what you removed (--force): ${restored.join(', ')}`,
    );
  }
  const current = byStatus('up-to-date').length;
  if (current) log.info(`  already up to date: ${current}`);

  // A kept file is the run doing less than it was asked, so it is said even
  // under --quiet; it is not a failure, and the exit code stays 0.
  const kept = result.skills.flatMap((skill) =>
    skill.files
      .filter(isKeptEdit)
      .map((file) => ({ ...file, skill: skill.name })),
  );
  for (const file of kept) {
    const why =
      file.status === 'removed-edited'
        ? 'edited locally and no longer shipped'
        : 'edited locally';
    log.refusal(`[skills] Kept ${into}/${file.path}: ${why}.`);
  }
  if (kept.length) {
    log.refusal(
      '[skills] Compare each with the shipped copy in the folder ' +
        '`npx coursewright paths` lists as Skills, or run again with --force to ' +
        'replace them; git keeps your version either way.',
    );
  }

  // The same goes for what the author removed: the run leaves it out, and
  // says so each time, because nothing else in the project shows that a
  // shipped skill is missing on purpose.
  const leftOut = result.skills.flatMap((skill) =>
    isRemovedWhole(skill)
      ? [skill.name]
      : skill.files.filter(isLeftOut).map((file) => file.path),
  );
  for (const what of leftOut) {
    log.refusal(`[skills] Left out ${into}/${what}: removed locally.`);
  }
  if (leftOut.length) {
    log.refusal(
      '[skills] What you removed stays out. To get one back, copy it from ' +
        'the folder `npx coursewright paths` lists as Skills, or run again with ' +
        '--force, which also replaces the files you edited.',
    );
  }

  // And for a skill that was already here under a shipped skill's name.
  const taken = result.skills.filter((skill) => skill.status === 'name-taken');
  for (const skill of taken) {
    log.refusal(
      `[skills] Left alone ${into}/${skill.name}: a skill named ${skill.name} ` +
        'is already here and differs from the shipped one.',
    );
  }
  if (taken.length) {
    log.refusal(
      force
        ? '[skills] --force does not replace a folder or a link that sits ' +
            "where one of a skill's files goes. Move it out of the way to " +
            'get the shipped skill.'
        : '[skills] A skill of your own needs nothing. To replace an older ' +
            'copy of a shipped skill, run again with --force, which also ' +
            'replaces the files you edited and restores what you removed; ' +
            'git keeps your version either way.',
    );
  }

  if (result.link === 'created') {
    log.info(
      '[skills] Linked .claude/skills to ../.agents/skills for Claude Code.',
    );
  } else if (result.link === 'would-create') {
    log.info(
      '[skills] Would link .claude/skills to ../.agents/skills for Claude Code.',
    );
  } else if (result.link === 'failed') {
    log.warn(
      '[skills] Could not create the link .claude/skills -> ../.agents/skills, ' +
        'so Claude Code will not find the skills. On Windows, see ' +
        `${WINDOWS_HELP}.`,
    );
  }
}

module.exports = {
  MANIFEST_NAME,
  reportInstall,
  installCommand,
  installSkills,
  linkForClaude,
  planSkills,
  refuseStaleInstall,
  skillsFromEntries,
  skillsLocations,
  staleAdvice,
  statusCommand,
};
