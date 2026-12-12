const fs = require('fs');
const path = require('path');

const log = require('./logger');
const pkg = require('../package.json');
const {
  PROJECT_ROOT,
  STARTER_DIR,
  isPackageOwnProject,
} = require('./project-root');
const { RefusalError } = require('../lib/errors');
const {
  NOT_A_FILE,
  applyManagedPlan,
  entryAt,
  listFiles,
  planManagedFiles,
  readManagedState,
  readManifest,
  serializeManifest,
  writeManifest,
} = require('../lib/project/managed-files');
const {
  applyBlock,
  applyMembers,
  findBlock,
  hashBlock,
  planBlock,
  planMembers,
  projectBlock,
  stringifyLike,
} = require('../lib/project/managed-parts');
const { installSkills, planSkills, reportInstall } = require('./skills');

/**
 * `npx coursewright upgrade`: after a course moves to a new version of the engine,
 * bring the files the engine keeps in the project up to date with that
 * version, and the skills with them, without destroying what the author
 * changed.
 *
 * What the engine keeps there, and where it comes from, is the starter: the
 * files under `starter/` in the Coursewright repository, which the package
 * ships (`files` in its `package.json`), so the project receives the very
 * files a new course starts from and no second copy can drift from them.
 *
 * - **Whole files**: every workflow under `.github/workflows/` of the starter,
 *   callers a few lines long of the workflows in Coursewright's repository.
 *   A workflow of the author's own beside them is never touched.
 * - **Blocks**: the lines between the `coursewright:begin` and
 *   `coursewright:end` markers of `.gitignore` and `AGENTS.md`. The rest of
 *   either file is the author's.
 * - **Scripts**: the members of `scripts` in `package.json` the starter has.
 *   A script of the author's own is never touched, and every other member of
 *   the file keeps its value and its place.
 * - **Skills**: the same run as `npx coursewright skills install`.
 *
 * Each is decided by `lib/project/managed-files.js` and
 * `lib/project/managed-parts.js` from three hashes: what ships, what the
 * project holds, and what this command recorded writing, in a manifest
 * committed at the project root. A part the author edited is kept, one the
 * author removed stays removed, and `--force` overrides both.
 */

/** The record of what this command wrote, at the project root. */
const MANIFEST_NAME = '.coursewright-managed.json';

const MANIFEST_NOTE =
  'Written by npx coursewright upgrade: the Coursewright version these files came ' +
  'from, and a hash of each file, block and script as it was written, so an ' +
  'upgrade can tell your edits from its own. Commit it.';

/** The folder whose files are managed whole, in the starter and the project. */
const WORKFLOWS_DIR = '.github/workflows';

/** The files whose block between the markers is managed. */
const BLOCK_FILES = ['.gitignore', 'AGENTS.md'];

/** The file whose `scripts` are managed member by member. */
const SCRIPTS_FILE = 'package.json';

/** The manifest's sets besides `files`, and the kind of key each holds. */
const SETS = { blocks: 'path', scripts: 'name' };

/**
 * Where everything is, and whether the project is one of Coursewright's own:
 * the package root, or `starter/` in this repository, where the files come
 * from and there is nothing to upgrade.
 *
 * @param {object} [options]
 * @param {string} [options.starterDir] - The shipped files. For tests.
 * @param {string} [options.projectRoot] - The project. For tests.
 */
function upgradeLocations({
  starterDir = STARTER_DIR,
  projectRoot = PROJECT_ROOT,
} = {}) {
  return {
    starterDir,
    projectRoot,
    manifestFile: path.join(projectRoot, MANIFEST_NAME),
    ownProject:
      isPackageOwnProject(projectRoot) ||
      path.resolve(starterDir) === path.resolve(projectRoot),
  };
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

function readIfThere(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  }
}

/** A folder as a message names it: relative when it is inside the project. */
function shown(projectRoot, dir) {
  const relative = path.relative(projectRoot, dir);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative)
    ? `${relative.split(path.sep).join('/')}/`
    : dir;
}

const isPlainObject = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** The members of `entries` whose key starts with `prefix`. */
function underPrefix(entries, prefix) {
  return Object.fromEntries(
    Object.entries(entries).filter(([key]) => key.startsWith(prefix)),
  );
}

/**
 * Read the project and the starter and plan the upgrade, writing nothing.
 *
 * @param {object} [options]
 * @param {boolean} [options.force]
 * @param {string} [options.starterDir]
 * @param {string} [options.projectRoot]
 */
function planUpgrade({ force = false, ...where } = {}) {
  const locations = upgradeLocations(where);
  if (locations.ownProject) return { ...locations, entries: [] };
  const { starterDir, projectRoot, manifestFile } = locations;

  // A package without its starter is a broken install. Planned as one that
  // stopped shipping everything, it would delete every managed file.
  const shippedPackageText = readIfThere(path.join(starterDir, SCRIPTS_FILE));
  if (shippedPackageText === undefined) {
    throw new RefusalError(
      `No starter files found in ${starterDir}, where this copy of ` +
        'Coursewright should ship them. Reinstall Coursewright; nothing in ' +
        'the project was changed.',
    );
  }
  const manifest = readManifest(manifestFile, { sets: SETS });

  // Whole files. Only records under the workflows folder count: the manifest
  // is committed content, and a record anywhere else in the project would
  // reach a file this command has no business deleting.
  const workflowKeys = listFiles(
    path.join(starterDir, ...WORKFLOWS_DIR.split('/')),
  ).map((name) => `${WORKFLOWS_DIR}/${name}`);
  // The same goes for a starter without its workflows: every caller the
  // project holds untouched would be deleted as no longer shipped.
  if (workflowKeys.length === 0) {
    throw new RefusalError(
      `No workflows found in ${path.join(starterDir, ...WORKFLOWS_DIR.split('/'))}, ` +
        'where this copy of Coursewright should ship them. Reinstall ' +
        'Coursewright; nothing in the project was changed.',
    );
  }
  const state = readManagedState({
    sourceDir: starterDir,
    destDir: projectRoot,
    keys: workflowKeys,
    manifest: manifest
      ? { files: underPrefix(manifest.files, `${WORKFLOWS_DIR}/`) }
      : null,
  });
  const filePlan = planManagedFiles({ ...state, force });
  // A folder or a link where a workflow goes, or a link on the way to it, is
  // never written or deleted, `--force` or not (`decideFile`), so it is not
  // reported as an edit that `--force` would replace.
  const entries = filePlan.entries.map((entry) => ({
    kind: 'file',
    label: entry.key,
    ...entry,
    ...(state.project[entry.key] === NOT_A_FILE
      ? { status: 'not-a-file' }
      : {}),
  }));

  // Blocks.
  const recordedBlocks = manifest ? manifest.blocks : {};
  const blocks = {};
  for (const key of [
    ...new Set([...BLOCK_FILES, ...Object.keys(recordedBlocks)]),
  ]) {
    const shipped = BLOCK_FILES.includes(key)
      ? readIfThere(shippedPath(starterDir, key))
      : undefined;
    // A file this version ships a block in, missing from the package, is a
    // broken install as well: read as a block no longer shipped, it would be
    // taken out of the project's `.gitignore`, the line that keeps `.env`
    // out of git with it.
    if (BLOCK_FILES.includes(key) && shipped === undefined) {
      throw new RefusalError(
        `No ${key} found in ${starterDir}, where this copy of Coursewright ` +
          'should ship it. Reinstall Coursewright; nothing in the project ' +
          'was changed.',
      );
    }
    let source;
    if (shipped !== undefined) {
      const found = findBlock(shipped);
      if (found.state !== 'block') {
        throw new RefusalError(
          `The ${key} Coursewright ships has no block between ` +
            'coursewright:begin and coursewright:end. Reinstall Coursewright; ' +
            'nothing in the project was changed.',
        );
      }
      source = hashBlock(found.inner);
    }
    const kind = entryAt(projectRoot, key);
    const text =
      kind === 'file'
        ? fs.readFileSync(path.join(projectRoot, key), 'utf8')
        : undefined;
    const decision = planBlock({
      source,
      project: projectBlock(kind, text),
      recorded: recordedBlocks[key],
      force,
    });
    if (decision.record !== undefined) blocks[key] = decision.record;
    entries.push({
      kind: 'block',
      key,
      // A file the project does not have is written whole, not as a block.
      label: decision.mode === 'create' ? key : `the managed block in ${key}`,
      shipped,
      ...decision,
    });
  }

  // Scripts.
  const shippedScripts = JSON.parse(shippedPackageText).scripts || {};
  const recordedScripts = manifest ? manifest.scripts : {};
  let scripts = recordedScripts;
  let packageJson = null;
  const unusable = (status, reason) =>
    entries.push({
      kind: 'package',
      key: SCRIPTS_FILE,
      label: `the scripts in ${SCRIPTS_FILE}`,
      status,
      op: 'none',
      reason,
    });
  const packageKind = entryAt(projectRoot, SCRIPTS_FILE);
  if (packageKind === 'missing') {
    unusable('unusable', 'there is no package.json');
  } else if (packageKind === 'other') {
    unusable('not-a-file');
  } else {
    const text = fs.readFileSync(path.join(projectRoot, SCRIPTS_FILE), 'utf8');
    let data;
    try {
      // Without the byte-order mark some editors put before the text, which
      // npm reads past and `JSON.parse` does not; `stringifyLike` keeps it.
      data = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (err) {
      unusable('unusable', `it is not valid JSON (${err.message})`);
    }
    if (data !== undefined && !isPlainObject(data)) {
      unusable('unusable', 'it does not hold a JSON object');
    } else if (
      data !== undefined &&
      'scripts' in data &&
      !isPlainObject(data.scripts)
    ) {
      unusable('unusable', 'its "scripts" is not an object');
    } else if (data !== undefined) {
      const projectScripts = data.scripts || {};
      const plan = planMembers({
        source: shippedScripts,
        project: projectScripts,
        recorded: recordedScripts,
        force,
      });
      scripts = plan.records;
      packageJson = { text, data, projectScripts, shippedScripts };
      for (const entry of plan.entries) {
        entries.push({
          kind: 'script',
          label: `${SCRIPTS_FILE} scripts.${entry.key}`,
          ...entry,
        });
      }
    }
  }

  return {
    ...locations,
    entries,
    hasManifest: Boolean(manifest),
    installedVersion: manifest ? manifest.version : null,
    manifestText: readIfThere(manifestFile),
    next: { files: filePlan.files, blocks, scripts },
    packageJson,
  };
}

/**
 * Carry out a plan: files, blocks, scripts, then the manifest, which is
 * written only when its text changes.
 *
 * @param {ReturnType<typeof planUpgrade>} plan
 * @param {{ version?: string }} [options]
 */
function applyUpgrade(plan, { version = pkg.version } = {}) {
  const { starterDir, projectRoot } = plan;
  const fileEntries = plan.entries.filter((entry) => entry.kind === 'file');
  if (fileEntries.some((entry) => entry.op !== 'none')) {
    applyManagedPlan(
      { entries: fileEntries, files: plan.next.files },
      { sourceDir: starterDir, destDir: projectRoot, manifestFile: null },
    );
  }

  for (const entry of plan.entries) {
    if (entry.kind !== 'block' || entry.op === 'none') continue;
    const target = path.join(projectRoot, entry.key);
    // Planned on what was there; checked again right before the write, so
    // nothing is ever written through a link.
    const kind = entryAt(projectRoot, entry.key);
    if (kind === 'other') continue;
    if (entry.op === 'write' && entry.mode === 'create') {
      if (kind !== 'missing') continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(shippedPath(starterDir, entry.key), target);
      continue;
    }
    if (kind !== 'file') continue;
    const text = fs.readFileSync(target, 'utf8');
    const mode = entry.op === 'delete' ? 'remove' : entry.mode;
    fs.writeFileSync(target, applyBlock(text, entry.shipped || '', mode));
  }

  const scriptEntries = plan.entries.filter((entry) => entry.kind === 'script');
  if (plan.packageJson && scriptEntries.some((entry) => entry.op !== 'none')) {
    const { text, data, projectScripts, shippedScripts } = plan.packageJson;
    if (entryAt(projectRoot, SCRIPTS_FILE) === 'file') {
      const scripts = applyMembers(
        projectScripts,
        shippedScripts,
        scriptEntries,
      );
      const updated = 'scripts' in data ? { ...data } : { ...data, scripts };
      updated.scripts = scripts;
      fs.writeFileSync(
        path.join(projectRoot, SCRIPTS_FILE),
        stringifyLike(text, updated),
      );
    }
  }

  const manifestText = serializeManifest({
    note: MANIFEST_NOTE,
    version,
    files: plan.next.files,
    sets: { blocks: plan.next.blocks, scripts: plan.next.scripts },
  });
  if (manifestText !== plan.manifestText) {
    writeManifest(plan.manifestFile, manifestText);
  }
}

// --- What `npx coursewright check` asks ---------------------------------------------

/**
 * Whether the managed files and the skills lag the installed engine: what an
 * upgrade would write or delete, and whether either record is missing, which
 * leaves the next release unable to tell an untouched file from an edited
 * one. A part the author edited or removed is not lag: an upgrade keeps it.
 *
 * @param {object} [where] - `starterDir`, `projectRoot`, `sourceDir` for tests.
 * @returns {{ skipped: string }|{ parts: string[], skills: string[], unrecorded: string[] }}
 */
function upgradeLag(where = {}) {
  const plan = planUpgrade(where);
  if (plan.ownProject) {
    return {
      skipped:
        'this project is part of Coursewright itself, where they ship from',
    };
  }
  const skills = planSkills({
    projectRoot: plan.projectRoot,
    ...(where.sourceDir ? { sourceDir: where.sourceDir } : {}),
  });
  const unrecorded = [];
  if (!plan.hasManifest) unrecorded.push(MANIFEST_NAME);
  if (!skills.shipsFromHere && !skills.hasManifest) {
    unrecorded.push('.agents/skills/.coursewright-skills.json');
  }
  return {
    parts: plan.entries
      .filter((entry) => entry.op !== 'none')
      .map((entry) => entry.label),
    skills: skills.skills
      .filter(
        (skill) => skill.updateAvailable || skill.status === 'removed-upstream',
      )
      .map((skill) => skill.name),
    unrecorded,
  };
}

// --- The command ---------------------------------------------------------------

/**
 * `npx coursewright upgrade`.
 *
 * @param {{ dryRun?: boolean, force?: boolean }} [options]
 */
function upgradeCommand(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);
  const plan = planUpgrade({ force });
  if (plan.ownProject) {
    log.info(
      '[upgrade] This project is part of Coursewright itself: the files an ' +
        'upgrade keeps current, and the skills, ship from here. Nothing to upgrade.',
    );
    return;
  }
  // Both planned before either writes, so a refusal in the second leaves the
  // project as it was.
  const skills = planSkills({ force });
  if (!dryRun) applyUpgrade(plan);
  reportUpgrade(plan, { dryRun });
  reportInstall(installSkills({ force, dryRun, plan: skills }), {
    dryRun,
    force,
  });
}

function reportUpgrade(plan, { dryRun }) {
  const did = (done, would) => (dryRun ? would : done);
  const labels = (test) =>
    plan.entries.filter(test).map((entry) => entry.label);
  const line = (what, list) => {
    if (list.length) log.info(`  ${what}: ${list.join(', ')}`);
  };

  log.info(
    `[upgrade] ${did('Upgraded', 'Would upgrade')} the files Coursewright ${pkg.version} keeps in this project${dryRun ? ' (dry run, nothing written)' : ''}.`,
  );
  line(
    did('added', 'would add'),
    labels((e) => e.status === 'missing' && e.op === 'write'),
  );
  line(
    did('updated', 'would update'),
    labels((e) => e.status === 'outdated' && e.op === 'write'),
  );
  line(
    did('removed, no longer shipped', 'would remove, no longer shipped'),
    labels((e) => e.status === 'removed' && e.op === 'delete'),
  );
  line(
    did('discarded your edits (--force)', 'would discard your edits (--force)'),
    labels((e) => e.status.includes('edited') && e.op !== 'none'),
  );
  line(
    did(
      'restored what you removed (--force)',
      'would restore what you removed (--force)',
    ),
    labels((e) => e.status === 'removed-locally' && e.op === 'write'),
  );
  line(
    did('appended (--force)', 'would append (--force)'),
    labels((e) => e.status === 'no-block' && e.op === 'write'),
  );
  const current = plan.entries.filter((e) => e.status === 'current');
  if (current.length) {
    const counts = [
      ['file', 'workflow'],
      ['block', 'block'],
      ['script', 'script'],
    ]
      .map(([kind, noun]) => [
        current.filter((e) => e.kind === kind).length,
        noun,
      ])
      .filter(([n]) => n > 0)
      .map(([n, noun]) => `${n} ${noun}${n === 1 ? '' : 's'}`);
    log.info(`  already up to date: ${counts.join(', ')}`);
  }

  // What the run left as it was, said even under --quiet: it is the run
  // doing less than it was asked, as with a kept skill. Not a failure.
  const kept = plan.entries.filter(
    (e) => e.status.includes('edited') && e.op === 'none',
  );
  for (const entry of kept) {
    const why =
      entry.status === 'removed-edited'
        ? 'edited locally and no longer shipped'
        : 'edited locally';
    log.refusal(`[upgrade] Kept ${entry.label}: ${why}.`);
  }
  const leftOut = plan.entries.filter(
    (e) => e.status === 'removed-locally' && e.op === 'none',
  );
  for (const entry of leftOut) {
    log.refusal(`[upgrade] Left out ${entry.label}: removed locally.`);
  }
  for (const entry of plan.entries) {
    if (entry.op !== 'none') continue;
    if (entry.status === 'no-block') {
      log.refusal(
        `[upgrade] Left alone ${entry.key}: it has no coursewright:begin and ` +
          'coursewright:end markers, so nothing in it is marked as ' +
          "Coursewright's.",
      );
    } else if (entry.status === 'damaged') {
      log.refusal(`[upgrade] Left alone ${entry.key}: ${entry.reason}.`);
    } else if (entry.status === 'not-a-file') {
      log.refusal(
        `[upgrade] Left alone ${entry.key}: it is not a regular file, or a ` +
          'link leads to it.',
      );
    } else if (entry.status === 'unusable') {
      log.refusal(`[upgrade] Left alone ${entry.label}: ${entry.reason}.`);
    }
  }
  // Without a record, a part an older version of Coursewright wrote and
  // nobody touched reads as edited: there is nothing to tell the two apart by.
  if (kept.length && !plan.hasManifest) {
    log.refusal(
      `[upgrade] This project had no ${MANIFEST_NAME} yet, the record of what ` +
        'an upgrade wrote, so a part that differs from the shipped one counts ' +
        'as edited, also when it is only an older version of it.',
    );
  }
  if (kept.length || leftOut.length) {
    const starter = shown(plan.projectRoot, plan.starterDir);
    const renamed =
      [...kept, ...leftOut].some((entry) => entry.key === '.gitignore') &&
      path.basename(shippedPath(plan.starterDir, '.gitignore')) !==
        '.gitignore';
    log.refusal(
      `[upgrade] Compare with the shipped copy in ${starter}` +
        (renamed ? ', where npm renamed .gitignore to .npmignore' : '') +
        ', or run again with --force, which replaces what you edited and ' +
        'restores what you removed; git keeps your version either way.',
    );
  }
  if (plan.entries.some((e) => e.status === 'no-block' && e.op === 'none')) {
    log.refusal(
      '[upgrade] --force appends the block at the end of such a file. Where ' +
        "the file already holds Coursewright's lines, from before there were " +
        'markers, first put a coursewright:begin line above them and a ' +
        'coursewright:end line below: --force then replaces them where they ' +
        'stand.',
    );
  }
}

module.exports = {
  MANIFEST_NAME,
  applyUpgrade,
  planUpgrade,
  shippedPath,
  upgradeCommand,
  upgradeLag,
  upgradeLocations,
};
