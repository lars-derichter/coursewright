const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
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
  writeManifest,
} = require('../lib/project/managed-files');
const record = require('../lib/project/upgrade-record');
const {
  applyBlock,
  findBlock,
  hashBlock,
  planBlock,
  projectBlock,
} = require('../lib/project/managed-parts');
const {
  installSkills,
  planSkills,
  refuseStaleInstall,
  reportInstall,
  staleAdvice,
} = require('./skills');

record.registerOlderSchema(1, require('../lib/project/upgrade-record-v1'));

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
 * - **Skills**: the same run as `npx coursewright skills install`.
 *
 * Each is decided by `lib/project/managed-files.js` and
 * `lib/project/managed-parts.js` from three hashes: what ships, what the
 * project holds, and what this command recorded writing, in a record
 * committed at the project root (`lib/project/upgrade-record.js`), one entry
 * per part with the version it came from. A part the author edited is kept,
 * one the author removed stays removed, and `--force` overrides both, or
 * `--take` for the parts it names. A kept part is said loudly only in the run
 * whose release changed it.
 *
 * `package.json` is not among them. The starter's five scripts are the
 * author's from the first day, and a release never changes them in a course;
 * the shared workflows run `npm run build` and `npm run check` and say so when
 * a course lacks one.
 */

/** The record of what this command wrote, at the project root. */
const MANIFEST_NAME = '.coursewright-managed.json';

const MANIFEST_NOTE =
  'Written by npx coursewright upgrade: for each file and block, the ' +
  'Coursewright version it came from, a hash of it as it was written and a ' +
  'hash of what the last release shipped, so an upgrade can tell your edits ' +
  'from its own. Commit it.';

/** The folder whose files are managed whole, in the starter and the project. */
const WORKFLOWS_DIR = '.github/workflows';

/** The files whose block between the markers is managed. */
const BLOCK_FILES = ['.gitignore', 'AGENTS.md'];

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

function isFolder(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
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

/** The members of `entries` whose key starts with `prefix`. */
function underPrefix(entries, prefix) {
  return Object.fromEntries(
    Object.entries(entries).filter(([key]) => key.startsWith(prefix)),
  );
}

/** Parts by key, their hashes alone, as the planners read a record. */
function hashesOf(parts) {
  return Object.fromEntries(
    Object.entries(parts).map(([key, part]) => [key, part.hash]),
  );
}

/**
 * Read the project and the starter and plan the upgrade, writing nothing.
 *
 * @param {object} [options]
 * @param {boolean} [options.force]
 * @param {string[]} [options.take] - Parts, by key, to force alone: a
 *   workflow's path, or `.gitignore` or `AGENTS.md` for a block.
 * @param {string} [options.starterDir]
 * @param {string} [options.projectRoot]
 */
function planUpgrade({ force = false, take = [], ...where } = {}) {
  const locations = upgradeLocations(where);
  if (locations.ownProject) return { ...locations, entries: [] };
  const { starterDir, projectRoot, manifestFile } = locations;

  // A package without its starter is a broken install. Planned as one that
  // stopped shipping everything, it would delete every managed file.
  if (!isFolder(starterDir)) {
    throw new RefusalError(
      `No starter files found in ${starterDir}, where this copy of ` +
        'Coursewright should ship them. Reinstall Coursewright; nothing in ' +
        'the project was changed.',
    );
  }
  const manifest = record.readRecord(manifestFile);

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
  const recordedFiles = manifest
    ? underPrefix(manifest.files, `${WORKFLOWS_DIR}/`)
    : {};
  const recordedBlocks = manifest ? manifest.blocks : {};
  const known = [
    ...new Set([
      ...workflowKeys,
      ...Object.keys(recordedFiles),
      ...BLOCK_FILES,
      ...Object.keys(recordedBlocks),
    ]),
  ];
  const unknown = take.filter((key) => !known.includes(key));
  if (unknown.length) {
    throw new RefusalError(
      `${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not a ` +
        `part upgrade keeps. The parts are: ${known.join(', ')}.`,
    );
  }
  const forced = (key) => force || take.includes(key);
  const state = readManagedState({
    sourceDir: starterDir,
    destDir: projectRoot,
    keys: workflowKeys,
    manifest: manifest ? { files: hashesOf(recordedFiles) } : null,
  });
  const filePlan = planManagedFiles({ ...state, force: forced });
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
    previous: recordedFiles[entry.key],
    sourceHash: state.source[entry.key],
  }));

  // Blocks.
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
    const previous = recordedBlocks[key];
    const decision = planBlock({
      source,
      project: projectBlock(kind, text),
      recorded: previous && previous.hash,
      force: forced(key),
    });
    entries.push({
      kind: 'block',
      key,
      // A file the project does not have is written whole, not as a block.
      label: decision.mode === 'create' ? key : `the managed block in ${key}`,
      shipped,
      ...decision,
      previous,
      sourceHash: source,
    });
  }

  // Whether the release changed each part since the last run saw it, which
  // is when a kept or left-out part is worth saying out loud.
  for (const entry of entries) {
    entry.releaseChanged = record.releaseChanged(
      entry.previous,
      entry.sourceHash,
    );
  }

  return {
    ...locations,
    entries,
    hasManifest: Boolean(manifest),
    installedVersion: manifest ? manifest.version : null,
    manifestText: readIfThere(manifestFile),
  };
}

/**
 * The record of every part after a plan is carried out, by set.
 *
 * @param {ReturnType<typeof planUpgrade>} plan
 * @param {string} version - The running version.
 */
function nextRecord(plan, version) {
  const sets = { files: {}, blocks: {} };
  for (const entry of plan.entries) {
    const part = record.nextPart({
      previous: entry.previous,
      hash: entry.record,
      shipped: entry.sourceHash,
      version,
    });
    if (part)
      sets[entry.kind === 'file' ? 'files' : 'blocks'][entry.key] = part;
  }
  return sets;
}

/**
 * Carry out a plan: files, blocks, then the manifest, which is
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
      { entries: fileEntries, files: {} },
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

  const manifestText = record.serializeRecord({
    note: MANIFEST_NOTE,
    version,
    ...nextRecord(plan, version),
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
 * @returns {{ skipped: string }|{ stale: string }|{ parts: string[], skills: string[], unrecorded: string[] }}
 *   `stale` is the advice for an install older than the course asks for, which
 *   every part a newer release wrote would lag the wrong way.
 */
function upgradeLag(where = {}) {
  // First, because a newer release may also write its record in a newer shape.
  const stale = staleAdvice(where.projectRoot);
  if (stale) return { stale };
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
 * @param {{ dryRun?: boolean, force?: boolean, take?: string[], diff?: string }} [options]
 */
function upgradeCommand(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);
  const take = options.take || [];
  refuseStaleInstall('upgrade');
  if (options.diff !== undefined) {
    const plan = planUpgrade();
    if (plan.ownProject) {
      log.info(
        '[upgrade] This project is part of Coursewright itself: there is ' +
          'nothing to compare with what ships from here.',
      );
      return;
    }
    // Through `console.log`, like `search`'s results: the diff is the whole
    // point of the run, so `--quiet` must not swallow it.
    console.log(diffPart(plan, options.diff));
    return;
  }
  const plan = planUpgrade({ force, take });
  if (plan.ownProject) {
    log.info(
      '[upgrade] This project is part of Coursewright itself: the files an ' +
        'upgrade keeps current, and the skills, ship from here. Nothing to upgrade.',
    );
    return;
  }
  // Both planned before either writes, so a refusal in the second leaves the
  // project as it was. `--take` names managed parts, never skills.
  const skills = planSkills({ force });
  if (!dryRun) applyUpgrade(plan);
  reportUpgrade(plan, { dryRun, force });
  reportInstall(installSkills({ force, dryRun, plan: skills }), {
    dryRun,
    force,
  });
}

/**
 * The text of one part as the project holds it and as the release ships it:
 * a workflow whole, a block with its two marker lines. Empty where there is
 * none.
 */
function partTexts(plan, entry) {
  const { projectRoot, starterDir } = plan;
  const read = (dir, file) =>
    entryAt(dir, entry.key) === 'file' ? readIfThere(file) || '' : '';
  const yours = read(projectRoot, path.join(projectRoot, entry.key));
  const release =
    entry.kind === 'file'
      ? entry.sourceHash !== undefined
        ? fs.readFileSync(path.join(starterDir, entry.key), 'utf8')
        : ''
      : entry.shipped || '';
  if (entry.kind === 'file') return { yours, release };
  const span = (text) => {
    const found = findBlock(text);
    if (found.state !== 'block') return '';
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    return `${lines.slice(found.begin, found.end + 1).join('\n')}\n`;
  };
  return { yours: span(yours), release: span(release) };
}

/**
 * `upgrade --diff <part>`: how the project's part differs from the one this
 * release ships, as a unified diff from git, which every course has. Writes
 * nothing in the project: the two texts go to a temp folder of their own,
 * removed afterwards.
 *
 * @param {ReturnType<typeof planUpgrade>} plan
 * @param {string} key - A workflow's path, or `.gitignore` or `AGENTS.md`.
 * @returns {string}
 */
function diffPart(plan, key) {
  const entry = plan.entries.find((e) => e.key === key);
  if (!entry) {
    throw new RefusalError(
      `${key} is not a part upgrade keeps. The parts are: ` +
        `${plan.entries.map((e) => e.key).join(', ')}.`,
    );
  }
  const { yours, release } = partTexts(plan, entry);
  if (yours === release) {
    return `${key}: yours is the same as the one Coursewright ${pkg.version} ships.`;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-upgrade-diff-'));
  try {
    const name = path.basename(key);
    for (const [side, text] of [
      ['yours', yours],
      ['release', release],
    ]) {
      fs.mkdirSync(path.join(dir, side));
      fs.writeFileSync(path.join(dir, side, name), text);
    }
    const result = spawnSync(
      'git',
      [
        'diff',
        '--no-index',
        // The author's git configuration must not change what is printed: no
        // colour codes, no external diff tool, no textconv filter.
        '--no-color',
        '--no-ext-diff',
        '--no-textconv',
        '--',
        `yours/${name}`,
        `release/${name}`,
      ],
      { cwd: dir, encoding: 'utf8' },
    );
    // `git diff --no-index` exits 1 when the two differ, which they do here.
    if (result.error || result.status > 1) {
      throw new RefusalError(
        `Could not compare ${key}: git diff ${
          result.error ? `did not run (${result.error.message})` : 'failed'
        }. Compare it with ${shown(plan.projectRoot, path.join(plan.starterDir, key))} by hand.`,
      );
    }
    const what = entry.kind === 'file' ? key : `the managed block in ${key}`;
    const since =
      entry.previous && entry.previous.hash !== entry.sourceHash
        ? `; the last part an upgrade wrote there came from ${entry.previous.version}`
        : '';
    return (
      `${what}: yours (-) against Coursewright ${pkg.version}'s (+)${since}.\n` +
      result.stdout.replace(/\n$/, '')
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function reportUpgrade(plan, { dryRun, force = false }) {
  const did = (done, would) => (dryRun ? would : done);
  const labels = (test) =>
    plan.entries.filter(test).map((entry) => entry.label);
  const line = (what, list) => {
    if (list.length) log.info(`  ${what}: ${list.join(', ')}`);
  };
  const how = force ? '--force' : '--take';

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
    did(`discarded your edits (${how})`, `would discard your edits (${how})`),
    labels((e) => e.status.includes('edited') && e.op !== 'none'),
  );
  line(
    did(
      `restored what you removed (${how})`,
      `would restore what you removed (${how})`,
    ),
    labels((e) => e.status === 'removed-locally' && e.op === 'write'),
  );
  line(
    did(`appended (${how})`, `would append (${how})`),
    labels((e) => e.status === 'no-block' && e.op === 'write'),
  );
  const current = plan.entries.filter((e) => e.status === 'current');
  if (current.length) {
    const counts = [
      ['file', 'workflow'],
      ['block', 'block'],
    ]
      .map(([kind, noun]) => [
        current.filter((e) => e.kind === kind).length,
        noun,
      ])
      .filter(([n]) => n > 0)
      .map(([n, noun]) => `${n} ${noun}${n === 1 ? '' : 's'}`);
    log.info(`  already up to date: ${counts.join(', ')}`);
  }

  // A part the run leaves as the author has it. Said even under --quiet in
  // the run whose release changed it, which is the run doing less than it was
  // asked, as with a kept skill; in every other run it is the author's part
  // as before, and a line of the report. Never a failure.
  const kept = plan.entries.filter(
    (e) => e.status.includes('edited') && e.op === 'none',
  );
  const leftOut = plan.entries.filter(
    (e) => e.status === 'removed-locally' && e.op === 'none',
  );
  line(
    'kept as you edited it, not changed by a release since the last upgrade',
    kept.filter((e) => !e.releaseChanged).map((e) => e.label),
  );
  line(
    'left out as you removed it, not changed by a release since the last upgrade',
    leftOut.filter((e) => !e.releaseChanged).map((e) => e.label),
  );
  const keptLoud = kept.filter((e) => e.releaseChanged);
  const leftOutLoud = leftOut.filter((e) => e.releaseChanged);
  for (const entry of keptLoud) {
    const why =
      entry.status === 'removed-edited'
        ? `edited locally, and Coursewright ${pkg.version} no longer ships it`
        : `edited locally, and Coursewright ${pkg.version} changes it`;
    log.refusal(`[upgrade] Kept ${entry.label}: ${why}.`);
  }
  for (const entry of leftOutLoud) {
    log.refusal(
      `[upgrade] Left out ${entry.label}: removed locally, and Coursewright ` +
        `${pkg.version} changes it.`,
    );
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
    }
  }
  // Without a record, a part an older version of Coursewright wrote and
  // nobody touched reads as edited: there is nothing to tell the two apart by.
  if (keptLoud.length && !plan.hasManifest) {
    log.refusal(
      `[upgrade] This project had no ${MANIFEST_NAME} yet, the record of what ` +
        'an upgrade wrote, so a part that differs from the shipped one counts ' +
        'as edited, also when it is only an older version of it.',
    );
  }
  const loud = [...keptLoud, ...leftOutLoud];
  if (loud.length) {
    const starter = shown(plan.projectRoot, plan.starterDir);
    const renamed =
      loud.some((entry) => entry.key === '.gitignore') &&
      path.basename(shippedPath(plan.starterDir, '.gitignore')) !==
        '.gitignore';
    log.refusal(
      `[upgrade] See how yours differs with --diff <part>, such as ` +
        `--diff ${loud[0].key}, or compare with the shipped copy in ${starter}` +
        (renamed ? ', where npm renamed .gitignore to .npmignore' : '') +
        ". Run again with --take <part> to take the release's version of " +
        'one part, or with --force for every part; git keeps your version ' +
        'either way.',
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
  diffPart,
  planUpgrade,
  shippedPath,
  upgradeCommand,
  upgradeLag,
  upgradeLocations,
};
