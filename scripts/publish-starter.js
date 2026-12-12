const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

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
 * One thing goes: the landing page of coursewright.md, which `DEMO_ONLY`
 * below describes.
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
 * must be new or empty, and outside this repository. Node built-ins only.
 */

const REPO = path.resolve(__dirname, '..');
const STARTER = path.join(REPO, 'starter');
const WINDOWS = process.platform === 'win32';

/** No path in a published starter may have one of these as a segment. */
const DENIED = [
  'node_modules',
  '.env',
  '.canvas-sync.json',
  '.canvas-sync.lock',
  'build',
  '.docusaurus',
  'exports',
];

/**
 * What only coursewright.md needs. `starter/course/index.md` is that site's
 * landing page: it sells the tooling and carries its author's Buy Me a Coffee
 * link, with the cup logo beside it. A course starts from the course-home
 * template in the course's language instead, which `npx coursewright setup` reads as
 * untouched and offers to replace, like the landing page.
 */
const DEMO_ONLY = ['course/_files/buymeacoffee.svg'];
const HOME = 'course/index.md';

/** The files a built starter has to hold besides `starter/`'s own. */
const REQUIRED = [
  'package.json',
  '.gitignore',
  '.coursewright-managed.json',
  '.agents/skills/.coursewright-skills.json',
];

/** `MAJOR.MINOR.PATCH`, with an optional prerelease. */
const VERSION = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;

/** The range the starter's `package.json` names the engine at. */
function dependencyRange(version) {
  if (!VERSION.test(version)) {
    throw new Error(`${JSON.stringify(version)} is not MAJOR.MINOR.PATCH`);
  }
  return `^${version}`;
}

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

/** The paths in `files` (posix, relative) that the deny list refuses. */
function deniedPaths(files) {
  return files.filter((file) =>
    file.split('/').some((segment) => DENIED.includes(segment)),
  );
}

/**
 * Every file under `dir`, as posix paths relative to it, a link listed as a
 * file and never followed. `.git/` is not part of the tree.
 */
function listTree(dir, prefix = '') {
  const files = [];
  for (const entry of fs.readdirSync(path.join(dir, prefix), {
    withFileTypes: true,
  })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (relative === '.git') continue;
    if (entry.isDirectory()) files.push(...listTree(dir, relative));
    else files.push(relative);
  }
  return files.sort();
}

// --- Running things ----------------------------------------------------------

/**
 * This process's environment without what would point a child somewhere
 * else: the `npm_*` variables of an `npm run` around this script, which
 * would aim a nested `npm install` at this repository, and
 * `CW_PROJECT_ROOT`, which would override the project the CLI finds.
 */
function childEnv() {
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/^npm_/i.test(name) && !/^npm_config_(cache|registry)$/i.test(name)) {
      continue;
    }
    if (['INIT_CWD', 'CW_PROJECT_ROOT'].includes(name)) continue;
    env[name] = value;
  }
  return env;
}

/** An argument for cmd.exe, quoted when it has to be. */
function quoted(arg) {
  return /^[\w@%+=:,./\\-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`;
}

/**
 * Run a command to completion. npm is a `.cmd` file on Windows, which Node
 * will not spawn directly, so there it goes through the shell as one quoted
 * command line, as test/pack/run.js does.
 */
function run(command, args, cwd) {
  const viaShell = WINDOWS && command === 'npm';
  const result = cp.spawnSync(
    viaShell ? ['npm.cmd', ...args].map(quoted).join(' ') : command,
    viaShell ? [] : args,
    {
      cwd,
      env: childEnv(),
      shell: viaShell,
      encoding: 'utf8',
      input: '',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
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

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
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
  let copied = 0;
  for (const file of starterFiles(tarball)) {
    const to = path.join(out, path.relative('starter', file));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(REPO, file), to);
    copied += 1;
  }
  say(`copied ${copied} files from starter/`);

  // Not the demo site's landing page.
  for (const file of DEMO_ONLY) {
    fs.rmSync(path.join(out, file), { force: true });
  }
  const language = /^language:\s*(\S+)/m.exec(
    fs.readFileSync(path.join(out, 'course.config.yml'), 'utf8'),
  );
  const home = path.join(
    REPO,
    'templates',
    `course-index-${language ? language[1] : 'en'}.md`,
  );
  fs.copyFileSync(home, path.join(out, HOME));
  // A folder the removal emptied, which git would not record either.
  const assets = path.join(out, 'course', '_files');
  if (fs.existsSync(assets) && fs.readdirSync(assets).length === 0) {
    fs.rmdirSync(assets);
  }
  say(`replaced ${HOME} with ${path.relative(REPO, home)}`);

  // The engine.
  const manifestFile = path.join(out, 'package.json');
  const manifest = readJson(manifestFile);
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
      manifest.dependencies.coursewright = `file:${file}`;
    } else {
      manifest.dependencies.coursewright = range;
    }
    writeJson(manifestFile, manifest);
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
  const final = readJson(manifestFile);
  final.dependencies.coursewright = range;
  writeJson(manifestFile, final);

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

  const files = listTree(out);
  const denied = deniedPaths(files);
  if (denied.length > 0) {
    throw new BuildError(`the tree holds denied paths: ${denied.join(', ')}`);
  }
  const missing = REQUIRED.filter((file) => !files.includes(file));
  if (missing.length > 0) {
    throw new BuildError(`the tree lacks ${missing.join(', ')}`);
  }
  say(
    `wrote ${files.length} files: coursewright ${range}, ` +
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
