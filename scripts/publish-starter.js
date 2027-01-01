const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { childEnv, npmInvocation } = require('../lib/project/npm');
const {
  DEMO_ONLY,
  DENIED,
  HOME,
  dependencyRange,
  deniedPaths,
  layOutCourse,
  listTree,
  setEngine,
} = require('../lib/project/starter');

/**
 * Builds the tree the template repository `lars-derichter/coursewright-starter`
 * holds for a release, from `starter/`, into a folder named on the command
 * line. It pushes nothing: the `starter` job in `.github/workflows/release.yml`
 * pushes what this writes. docs/contributing.md#publishing-the-starter has the
 * whole route.
 *
 * The tree is `starter/` as git tracks it, with three things a new course
 * should start with and the repository does not hold:
 *
 * - the `coursewright` dependency at `^<version>`, the release being built, so
 *   a fresh install gets that version or a later one of the same major line,
 *   and never one older than the files the course starts with;
 * - the skills and both records, `.agents/skills/.coursewright-skills.json`
 *   and `.coursewright-managed.json`, written by that version's own
 *   `skills install` and `upgrade` in the built tree, so the course starts
 *   current and a later `upgrade` can tell an untouched file from an edited
 *   one; and the `.claude/skills` link `skills install` makes;
 * - a `package-lock.json`, in release mode.
 *
 * One thing goes: the landing page of coursewright.md, which `DEMO_ONLY` in
 * `lib/project/starter.js` describes. That module writes the files, for this
 * script and for `npx coursewright new` alike, so a course made either way is
 * the same; `npm run test:pack` compares the two.
 *
 * Two modes, which differ in where the engine comes from and nothing else the
 * course would see:
 *
 * - **Release mode** (the default) installs `coursewright@<version>` from the
 *   npm registry, and refuses when the registry does not have it, when
 *   `starter/` has uncommitted changes, or when the version is not on the
 *   major line the starter's workflow callers call. The lockfile is checked to
 *   name nothing but registry tarballs.
 * - **Tarball mode** (`--tarball`) packs this checkout with `npm pack`,
 *   uncommitted changes included, and installs the engine from that file, so a
 *   tree can be built and inspected before the version is on the registry.
 *   The lockfile npm writes then names the tarball's path on this machine, so
 *   it is left out of the tree, and a major-line mismatch is a warning.
 *
 * Usage: `node scripts/publish-starter.js --out <dir> [--tarball]`. `<dir>`
 * must be new or empty, and outside this repository. Node built-ins only, in
 * the two modules it requires as well: the release job runs it uninstalled.
 */

const REPO = path.resolve(__dirname, '..');
const STARTER = path.join(REPO, 'starter');
/** The files a built starter has to hold besides `starter/`'s own. */
const REQUIRED = [
  'package.json',
  '.gitignore',
  '.coursewright-managed.json',
  '.agents/skills/.coursewright-skills.json',
];

/**
 * The major version a version or a caret range names, or null. The workflow
 * check reads the starter's range the same way to find the `@vN` its callers
 * must name.
 */
function majorOf(spec) {
  const match = /^\^?(\d+)\./.exec(spec || '');
  return match ? Number(match[1]) : null;
}

/**
 * What in a lockfile could not be installed on another machine: an entry
 * linked to a folder, or resolved from anything but an https URL (a
 * `file:` tarball, a path). Empty for a lockfile fit to publish.
 */
function lockfileProblems(lock) {
  const problems = [];
  for (const [key, entry] of Object.entries(lock.packages || {})) {
    if (key === '') continue;
    if (entry.link) problems.push(`${key} is a link to ${entry.resolved}`);
    else if (entry.resolved && !/^https:\/\//.test(entry.resolved)) {
      problems.push(`${key} resolves to ${entry.resolved}`);
    }
  }
  return problems;
}

// --- Running things ----------------------------------------------------------

/** Run a command to completion; npm as its platform starts it. */
function run(command, args, cwd) {
  const how =
    command === 'npm' ? npmInvocation(args) : { command, args, shell: false };
  const result = cp.spawnSync(how.command, how.args, {
    cwd,
    env: childEnv(),
    shell: how.shell,
    encoding: 'utf8',
    input: '',
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    output: `${result.stdout || ''}${result.stderr || ''}`,
  };
}

class BuildError extends Error {}

function must(result, what) {
  if (result.status !== 0) {
    const tail = result.output.trimEnd().split('\n').slice(-20).join('\n');
    throw new BuildError(`${what} exited ${result.status}\n${tail}`);
  }
  return result;
}

const say = (line) => process.stdout.write(`publish-starter: ${line}\n`);
const warn = (line) => process.stderr.write(`publish-starter: ${line}\n`);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// --- The build ---------------------------------------------------------------

function parseArgs(argv) {
  const args = { tarball: false, out: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--tarball') args.tarball = true;
    else if (argv[i] === '--out') args.out = argv[(i += 1)];
    else if (argv[i] === '--help' || argv[i] === '-h') args.help = true;
    else throw new BuildError(`unknown argument ${argv[i]}`);
  }
  if (!args.help && !args.out) throw new BuildError('--out <dir> is required');
  return args;
}

/** The starter's files as git lists them, from the working tree. */
function starterFiles(tarball) {
  // Release mode takes what is committed and nothing else; tarball mode the
  // working tree as `npm pack` sees it, untracked files included, as the
  // pack test does, so an edit can be inspected before it is committed.
  const args = ['ls-files', '-z', '--cached'];
  if (tarball) args.push('--others', '--exclude-standard');
  args.push('starter');
  return must(run('git', args, REPO), 'git ls-files')
    .stdout.split('\0')
    .filter(Boolean)
    .filter((file) => fs.existsSync(path.join(REPO, file)));
}

/**
 * Whether `target` is `parent` or lies below it, by the real path of each, so
 * a link into the folder counts. `target` need not exist: the part of it that
 * does is resolved, and the rest is taken as written.
 */
function isInside(parent, target) {
  const real = (dir) => {
    const rest = [];
    let at = path.resolve(dir);
    while (!fs.existsSync(at) && path.dirname(at) !== at) {
      rest.unshift(path.basename(at));
      at = path.dirname(at);
    }
    return path.join(fs.realpathSync(at), ...rest);
  };
  const relative = path.relative(real(parent), real(target));
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== '..' &&
      !path.isAbsolute(relative))
  );
}

function build({ out, tarball }) {
  const version = readJson(path.join(REPO, 'package.json')).version;
  const range = dependencyRange(version);
  const starterRange = readJson(path.join(STARTER, 'package.json')).dependencies
    .coursewright;
  const line = majorOf(starterRange);
  say(
    `Coursewright ${version}, ${tarball ? 'tarball' : 'release'} mode, into ${out}`,
  );

  if (majorOf(version) !== line) {
    const message =
      `Coursewright ${version} is not on the ${line}.x line that ` +
      `starter/package.json (${starterRange}) and the starter's workflow ` +
      `callers (@v${line}) follow.`;
    if (!tarball) throw new BuildError(message);
    warn(`${message} Building anyway: tarball mode publishes nothing.`);
  }

  if (isInside(REPO, out)) {
    // A tree built here would be untracked files in this checkout, and under
    // starter/ tarball mode would pack it into the very tarball it installs.
    throw new BuildError(
      `${out} is inside this repository: name a folder outside it`,
    );
  }
  if (fs.existsSync(out)) {
    if (!fs.statSync(out).isDirectory()) {
      throw new BuildError(`${out} is not a folder`);
    }
    if (fs.readdirSync(out).length > 0) {
      throw new BuildError(`${out} is not empty: name a new or empty folder`);
    }
  }

  if (!tarball) {
    const dirty = must(
      run('git', ['status', '--porcelain', '--', 'starter'], REPO),
      'git status',
    ).stdout.trim();
    if (dirty) {
      throw new BuildError(
        `starter/ has uncommitted changes, and release mode publishes only ` +
          `what is committed:\n${dirty}`,
      );
    }
    const viewed = run(
      'npm',
      ['view', `coursewright@${version}`, 'version'],
      REPO,
    );
    if (viewed.status !== 0 || viewed.stdout.trim() !== version) {
      throw new BuildError(
        `coursewright@${version} is not on the npm registry. The starter ` +
          `installs the published package, so publish it first; to build ` +
          `and inspect a tree before that, pass --tarball.`,
      );
    }
  }

  // The starter, as git has it.
  const files = starterFiles(tarball).map((file) =>
    file.slice('starter/'.length),
  );
  const { home } = layOutCourse({
    starterDir: STARTER,
    files,
    templatesDir: path.join(REPO, 'templates'),
    out,
    version,
  });
  say(`copied ${files.length} files from starter/`);
  say(`replaced ${HOME} with ${path.relative(REPO, home)}`);

  // The engine.
  let work = null;
  try {
    if (tarball) {
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-starter-'));
      const packed = must(
        run(
          'npm',
          ['pack', '--ignore-scripts', '--json', '--pack-destination', work],
          REPO,
        ),
        'npm pack',
      );
      const file = path.join(work, JSON.parse(packed.stdout)[0].filename);
      setEngine(out, `file:${file}`);
    }
    // No install scripts: nothing here runs the site, and the lockfile is the
    // same either way.
    must(
      run(
        'npm',
        ['install', '--no-audit', '--no-fund', '--ignore-scripts'],
        out,
      ),
      'npm install',
    );
  } finally {
    if (work) fs.rmSync(work, { recursive: true, force: true });
  }

  const engine = path.join(out, 'node_modules', 'coursewright');
  const installed = readJson(path.join(engine, 'package.json'));
  if (installed.version !== version) {
    throw new BuildError(
      `npm installed coursewright ${installed.version}, not ${version}: ` +
        `the starter of a release is built with that release.`,
    );
  }

  // The skills and the two records, by the installed version's own commands.
  const cli = path.join(engine, installed.bin.course);
  must(
    run(process.execPath, [cli, 'skills', 'install'], out),
    'skills install',
  );
  const upgraded = must(
    run(process.execPath, [cli, 'upgrade'], out),
    'upgrade',
  );
  if (/^\[upgrade\] (Kept|Left)/m.test(upgraded.stderr)) {
    // The files copied from starter/ are the ones the package ships, so
    // anything kept or left means the two differ.
    throw new BuildError(
      `upgrade found the starter's files differ from the package's:\n` +
        upgraded.stderr.trimEnd(),
    );
  }

  // The range a course starts with, whatever npm wrote.
  setEngine(out, range);

  const lockFile = path.join(out, 'package-lock.json');
  if (tarball) {
    fs.rmSync(lockFile, { force: true });
    say('left out package-lock.json: it names the tarball on this machine');
  } else {
    const lock = readJson(lockFile);
    const problems = lockfileProblems(lock);
    if (problems.length > 0) {
      throw new BuildError(
        `package-lock.json names what another machine cannot install:\n  ${problems.join('\n  ')}`,
      );
    }
    const root = lock.packages && lock.packages[''];
    if (!root || root.dependencies.coursewright !== range) {
      throw new BuildError(
        `package-lock.json does not record coursewright at ${range}`,
      );
    }
  }

  fs.rmSync(path.join(out, 'node_modules'), { recursive: true, force: true });

  const written = listTree(out);
  const denied = deniedPaths(written);
  if (denied.length > 0) {
    throw new BuildError(`the tree holds denied paths: ${denied.join(', ')}`);
  }
  const missing = REQUIRED.filter((file) => !written.includes(file));
  if (missing.length > 0) {
    throw new BuildError(`the tree lacks ${missing.join(', ')}`);
  }
  say(
    `wrote ${written.length} files: coursewright ${range}, ` +
      `${tarball ? 'no lockfile' : 'package-lock.json'}, ` +
      `${fs.existsSync(path.join(out, '.claude', 'skills')) ? 'the .claude/skills link' : 'no .claude/skills link'}`,
  );
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
    if (args.help) {
      process.stdout.write(
        'Usage: node scripts/publish-starter.js --out <dir> [--tarball]\n',
      );
      return;
    }
    build({ out: path.resolve(args.out), tarball: args.tarball });
  } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    warn(err.message);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = {
  DEMO_ONLY,
  DENIED,
  REQUIRED,
  dependencyRange,
  deniedPaths,
  isInside,
  listTree,
  lockfileProblems,
  majorOf,
};
