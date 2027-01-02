const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const log = require('./logger');
const pkg = require('../package.json');
const {
  PACKAGE_ROOT,
  PROJECT_FOUND,
  PROJECT_MARKER,
  PROJECT_ROOT,
  STARTER_DIR,
  findMarkerAbove,
} = require('./project-root');
const { EOF, ask, createRL } = require('./module-utils');
const { installSkills } = require('./skills');
const { applyUpgrade, planUpgrade } = require('./upgrade');
const { RefusalError } = require('../lib/errors');
const { realPathOf } = require('../lib/paths/contain');
const {
  cannotStartIn,
  childEnv,
  npmInvocation,
} = require('../lib/project/npm');
const { cdLine } = require('../lib/project/cd-line');
const { layOutCourse, shippedFiles } = require('../lib/project/starter');
const { messageOf, visible } = require('../lib/visible-text');

/**
 * `npx coursewright new <folder>`: make a new course from the starter this
 * package ships, in a folder that is new or empty.
 *
 * The files are written by `lib/project/starter.js`, which the script that
 * builds the template repository calls as well, so a course made either way is
 * the same. The skills and both records are written by this engine's own
 * `skills install` and `upgrade`, called as functions, so the course starts
 * current. Then `git init`, unless the folder is in a repository already,
 * `npm install`, and on a terminal the offer to run `setup`.
 *
 * It runs where no project is, like `migrate`: `cli/index.js` reads neither
 * `.env` nor custom commands for it. Every refusal comes before the first
 * write. A step that fails after that leaves what was made and says what is
 * missing and how to finish it; the folder is not empty any more, so a second
 * run refuses it.
 */

/**
 * For `npm run test:pack` and for trying `new` from a checkout: the engine to
 * install, as npm takes one (the path of a tarball), when this version is not
 * on the registry. It is installed with `--no-save`, so `package.json` names
 * the released range all the same and no lockfile is written.
 */
const ENGINE_VARIABLE = 'CW_NEW_ENGINE';

/** How many names a refusal lists of a folder that is not empty. */
const NAMED = 5;

/**
 * npm ends a first install with a count of vulnerabilities, and mostly with the
 * advice to run `npm audit fix --force`, which may replace the engine itself.
 * See docs/troubleshooting.md#npm-install-reports-vulnerabilities.
 */
const BANNER =
  'The count of vulnerabilities npm gives above is expected: they are in the ' +
  'tools that build the website on this computer, not in the pages your ' +
  'students read. Never run `npm audit fix --force`: it can break the course.';

/** The branch the course's workflows run on. */
const BRANCH = 'main';

/**
 * What git is called with, here and by an author who has to do it by hand: a
 * repository, and then its first branch by name, since no commit is on the
 * other one yet. Every git knows both; `git init --initial-branch` needs 2.28.
 */
const GIT_STEPS = [
  ['init', '--quiet'],
  ['symbolic-ref', 'HEAD', `refs/heads/${BRANCH}`],
];

/** Those as the author types them: `--quiet` is for what this command reads. */
const gitByHand = () =>
  GIT_STEPS.map(
    (step) => `\n  git ${step.filter((arg) => arg !== '--quiet').join(' ')}`,
  ).join('');

/**
 * What a folder may hold and still be empty to whoever made it: a file the
 * system dropped there unasked, which the course's `.gitignore` leaves out,
 * and the repository of a `git init` or a clone. The course has a file by
 * neither name, so nothing of theirs is written over.
 */
const DROPPED = /^(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i;
const REPOSITORY = '.git';

/** The folder as the author may type it from where they are. */
function folderFromHere(target) {
  const relative = path.relative(process.cwd(), target);
  return relative.startsWith('..') || path.isAbsolute(relative)
    ? target
    : relative;
}

// --- Before the first write ----------------------------------------------------

/**
 * Refuse a course inside another one, by where the run is or where it goes. A
 * target that is a project itself is no empty folder, which `refuseTaken` says.
 */
function refuseInsideProject(target) {
  const project = PROJECT_FOUND
    ? PROJECT_ROOT
    : findMarkerAbove(path.dirname(realPathOf(target)));
  if (!project) return;
  throw new RefusalError(
    `[new] Error: ${visible(project)} is a course project (it holds ` +
      `${PROJECT_MARKER}), and a course is not made inside another one. ` +
      'Nothing was made. Go to a folder outside it, the one you keep your ' +
      `courses in, and run the command there.${PROJECT_FOUND ? ownNew() : ''}`,
  );
}

/**
 * A word for the course this run is in, when it has commands of its own: one
 * of them may have had this name, which was free up to 2.0.0-beta.1. No custom
 * command is loaded for `new` (`cli/index.js`), so its file is not asked, and
 * every other run already warns that the file was skipped.
 */
function ownNew() {
  let config = '';
  try {
    config = fs.readFileSync(path.join(PROJECT_ROOT, PROJECT_MARKER), 'utf8');
  } catch {
    // Unreadable: the refusal stands without the hint.
  }
  if (!/^commands\s*:/m.test(config)) return '';
  return (
    " If `new` was a command of this course's own, it needs another name " +
    `now: give it one in its file, which \`commands:\` in ${PROJECT_MARKER} ` +
    'lists.'
  );
}

/** What stands in the way of a course in `target`, or null. */
function taken(target) {
  const stat = fs.statSync(target, { throwIfNoEntry: false });
  if (!stat) {
    try {
      fs.readlinkSync(target);
    } catch {
      return null;
    }
    return 'is a link that leads nowhere.';
  }
  if (!stat.isDirectory()) return 'is a file, not a folder.';
  const names = fs
    .readdirSync(target)
    .filter((name) => !DROPPED.test(name) && name !== REPOSITORY)
    .sort();
  if (names.length === 0) return null;
  const more = names.length - NAMED;
  return (
    `is not empty. It holds ${names.slice(0, NAMED).map(visible).join(', ')}` +
    `${more > 0 ? ` and ${more} more` : ''}.`
  );
}

/**
 * Refuse a folder on Windows that no command could be started in once the
 * course is there: see `cannotStartIn`.
 */
function refuseUnstartable(target) {
  const character = cannotStartIn(target);
  if (!character) return;
  throw new RefusalError(
    `[new] Error: ${visible(target)} has ${character} in its path, and on ` +
      'Windows npm cannot start a command from such a folder, so no command ' +
      'would run in the course. Nothing was made. Name a folder without &, ' +
      '^ or ; anywhere in its path.',
  );
}

/** Refuse a target that is anything but new or an empty folder. */
function refuseTaken(target) {
  let problem;
  try {
    problem = taken(target);
  } catch (err) {
    problem = `cannot be read: ${messageOf(err)}.`;
  }
  if (!problem) return;
  throw new RefusalError(
    `[new] Error: ${visible(target)} ${problem} Nothing was made. Name a ` +
      'folder that is new or empty.',
  );
}

// --- The steps -----------------------------------------------------------------

/** The course's own files, the skills and the two records. */
function writeCourse(target) {
  try {
    fs.mkdirSync(target, { recursive: true });
    layOutCourse({
      starterDir: STARTER_DIR,
      files: shippedFiles(STARTER_DIR),
      templatesDir: path.join(PACKAGE_ROOT, 'templates'),
      out: target,
      version: pkg.version,
    });
    applyUpgrade(planUpgrade({ projectRoot: target }));
    return installSkills({ projectRoot: target });
  } catch (err) {
    // A defect of this tool keeps its stack.
    if (!err.syscall && !(err instanceof RefusalError)) throw err;
    const begun =
      fs.existsSync(target) && fs.readdirSync(target).length > 0
        ? 'The course there is not complete: delete the folder, then run ' +
          'the same command again.'
        : 'Nothing was made.';
    throw new RefusalError(
      `[new] Error: could not write the course in ${visible(target)}: ` +
        `${messageOf(err)}. ${begun}`,
    );
  }
}

/** The nearest folder from `start` upwards that is a git repository, or null. */
function repositoryAbove(start) {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/**
 * Put the course under git, without a commit: that is the author's, under
 * their own name.
 *
 * @returns {{ made: boolean, line: string }} `line` says what happened.
 */
function startHistory(target) {
  const real = realPathOf(target);
  const above = repositoryAbove(real);
  if (above === real) {
    return {
      made: true,
      line:
        'The folder was a git repository already, and stays as it is.' +
        otherBranch(target),
    };
  }
  if (above) {
    return {
      made: true,
      line:
        `The course is inside the git repository ${visible(above)}, so it ` +
        'got none of its own.',
    };
  }
  let result;
  for (const step of GIT_STEPS) {
    result = spawnSync('git', step, { cwd: target, encoding: 'utf8' });
    if (result.error || result.status !== 0) break;
  }
  if (!result.error && result.status === 0) {
    return { made: true, line: 'Made a git repository, without a commit yet.' };
  }
  const why =
    result.error?.code === 'ENOENT'
      ? 'git is not installed on this computer'
      : `git init failed (${visible((result.error?.message || result.stderr).trim().split('\n')[0])})`;
  return {
    made: false,
    line:
      `No git repository was made: ${why}. The course works without one. ` +
      'To keep its history, install git (https://git-scm.com/downloads), ' +
      `then run these in the course folder:${gitByHand()}`,
  };
}

/**
 * A word about the branch of a repository that was there, when it is not the
 * one the course's workflows run on, and nothing when it is or git is silent.
 */
function otherBranch(target) {
  const asked = spawnSync('git', ['symbolic-ref', '--short', 'HEAD'], {
    cwd: target,
    encoding: 'utf8',
  });
  const branch = asked.error || asked.status !== 0 ? '' : asked.stdout.trim();
  if (!branch || branch === BRANCH) return '';
  return (
    ` Its branch is ${visible(branch)}, and the course's website is ` +
    `published from ${BRANCH}: git branch -m ${BRANCH} renames it.`
  );
}

/**
 * Run a program in the course folder with this terminal. Ctrl-C goes to the
 * program as well, which stops; this process outlives it, to say what is left.
 *
 * @returns {Promise<string|null>} Why it did not finish, or null.
 */
function runThere({ command, args, shell = false }, target, { quiet } = {}) {
  return new Promise((resolve) => {
    const ignore = () => {};
    process.on('SIGINT', ignore);
    const done = (problem) => {
      process.removeListener('SIGINT', ignore);
      resolve(problem);
    };
    const child = spawn(command, args, {
      cwd: target,
      env: childEnv(),
      shell,
      stdio: ['inherit', quiet ? 'ignore' : 'inherit', 'inherit'],
    });
    child.on('error', (err) =>
      done(err.code === 'ENOENT' ? `${command} was not found` : messageOf(err)),
    );
    child.on('close', (code, signal) =>
      done(code === 0 ? null : signal ? 'it was stopped' : `exit code ${code}`),
    );
  });
}

async function installEngine(target) {
  const engine = process.env[ENGINE_VARIABLE];
  log.info('[new] Running npm install, which takes a minute or two.');
  const args = ['install', ...(engine ? ['--no-save', engine] : [])];
  return runThere(npmInvocation(args), target, { quiet: log.isQuiet() });
}

/** Offer `setup`, which asks its own questions, run by the installed engine. */
async function offerSetup(target) {
  const rl = createRL();
  let answer;
  try {
    answer = await ask(
      rl,
      '\nSet up the course now: its name, its language and its look? [Y/n]',
    );
  } finally {
    rl.close();
  }
  if (answer === EOF || !/^(y|yes)?$/i.test(answer)) return 'later';
  const engine = path.join(target, 'node_modules', 'coursewright');
  const { bin } = JSON.parse(
    fs.readFileSync(path.join(engine, 'package.json'), 'utf8'),
  );
  const problem = await runThere(
    {
      command: process.execPath,
      args: [path.join(engine, bin.coursewright), 'setup'],
    },
    target,
  );
  return problem ? 'failed' : 'done';
}

// --- The command ---------------------------------------------------------------

/**
 * @param {string} folder - Where the course goes, from the working directory.
 * @param {{ install?: boolean }} [options] - `install: false` for
 *   `--no-install`.
 */
async function newCommand(folder, options = {}) {
  const target = path.resolve(folder);
  refuseInsideProject(target);
  refuseUnstartable(target);
  refuseTaken(target);

  const here = target === process.cwd();
  const shown = here ? 'this folder' : visible(folderFromHere(target));

  const { link } = writeCourse(target);
  log.info(
    `[new] Made a course in ${shown} from the starter of Coursewright ` +
      `${pkg.version}, with its skills.`,
  );
  log.verbose(`.claude/skills: ${link}`);

  const history = startHistory(target);
  if (history.made) log.info(`[new] ${history.line}`);
  // The run did less than it was asked, so this is said under --quiet too.
  else log.refusal(`[new] ${history.line}`);

  const install = options.install !== false;
  if (install) {
    const problem = await installEngine(target);
    if (problem) {
      throw new RefusalError(
        [
          `[new] Error: npm install did not finish: ${problem}. What npm says ` +
            'about it is above.',
          `Made: the course in ${shown}, with its skills` +
            `${history.made ? '' : ', but no git repository'}.`,
          'Not done: the install, and until then no command runs in the course.',
          'To finish it, run this in the course folder: npm install',
        ].join('\n  '),
      );
    }
    log.info(`[new] ${BANNER}`);
  }

  const setup =
    install && process.stdin.isTTY ? await offerSetup(target) : 'later';
  if (setup === 'failed') {
    log.error(
      '[new] The setup did not finish. The course is made all the same.',
    );
    process.exitCode = 1;
  }

  log.info(`\n[new] The course is in ${shown}. Next:`);
  const line = here ? null : cdLine(folderFromHere(target));
  const steps = [
    ...(here
      ? []
      : [
          line
            ? `${line}: go to the course folder`
            : `Go to the course folder first: ${visible(target)}`,
        ]),
    ...(install ? [] : ['npm install: install Coursewright in the course']),
    ...(setup === 'done'
      ? []
      : ['npx coursewright setup: give it its name, language and look']),
    'npm start: preview the website',
    ...(history.made
      ? [
          'git add . and git commit -m "Start the course": keep this first ' +
            'version',
        ]
      : []),
  ];
  for (const step of steps) log.info(`  ${step}`);
}

module.exports = { ENGINE_VARIABLE, newCommand };
