const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const { PACKAGE_ROOT, PROJECT_ROOT, docPath } = require('./project-root');
const { environmentWithoutProjectEnv } = require('./project-env');
const log = require('./logger');
const { loadTheme } = require('../lib/config/theme');
const { findUnreadable } = require('../lib/convert/course-scanner');
const { unreadableRefusal } = require('../lib/convert/frontmatter');
const { RefusalError } = require('../lib/errors');
const { visible } = require('../lib/visible-text');

/**
 * `npx coursewright preview`, `build`, `serve` and `clear`: the Docusaurus binary,
 * run on the course project.
 *
 * Why a wrapper at all: `npm start` used to call `docusaurus start`, which
 * works only while `@docusaurus/core` is a direct dependency of the project,
 * because npm links a binary into `node_modules/.bin` for direct dependencies
 * alone. Once Coursewright is the project's one dependency, Docusaurus is a
 * transitive one and `docusaurus` is not on the path. The package can always
 * find its own copy, so it runs it.
 *
 * The site dir is the project: `course/` is read from it, and `build/` and
 * `.docusaurus/` land in it, where the deploy workflow and `.gitignore` expect
 * them. A project with a `docusaurus.config.js` of its own uses it (the 1.x
 * layout has one, a course may write one); otherwise the packaged config,
 * `lib/site/docusaurus.config.js`, builds the site for the working directory,
 * which is why the child starts in the project.
 *
 * Every argument after the subcommand goes to Docusaurus untouched (the VS
 * Code extension runs `coursewright preview --port <n>`), but for the one flag
 * `build` has of its own, `--allow-leaks`, which never goes there
 * (`takeAllowLeaks`), and so does the shell's environment
 * (the workflows set `CW_SITE_URL` and `CW_BASE_URL`). What the
 * CLI loaded from the project's `.env` stays behind: Docusaurus never saw the
 * Canvas credentials while `npm start` ran it directly, and
 * `cli/project-env.js` says why it still must not.
 */

/** The packaged config, for a project without one. */
const PACKAGED_CONFIG = path.join(
  PACKAGE_ROOT,
  'lib',
  'site',
  'docusaurus.config.js',
);

/**
 * The names Docusaurus looks for in the site dir when no `--config` is given,
 * every one of which is a config of the project's own. Its `findConfig` holds
 * the same list (`@docusaurus/core/lib/server/config.js`).
 */
const PROJECT_CONFIG_NAMES = ['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs'].map(
  (extension) => `docusaurus.config${extension}`,
);

/** The Docusaurus CLI script, resolved from the package, never the project. */
function docusaurusBin() {
  const pkg = require.resolve('@docusaurus/core/package.json', {
    paths: [PACKAGE_ROOT],
  });
  return path.join(path.dirname(pkg), 'bin', 'docusaurus.mjs');
}

/**
 * The Docusaurus subcommands that take no `--config`: `docusaurus clear`
 * deletes the generated folders by name and loads no configuration, and
 * refuses an option it does not know.
 */
const TAKES_NO_CONFIG = new Set(['clear']);

/**
 * The argv for the Docusaurus CLI.
 *
 * @param {'start'|'build'|'serve'|'clear'} subcommand
 * @param {string[]} extra - What the author passed after ours.
 * @param {string} [projectDir]
 * @returns {string[]}
 */
function docusaurusArgs(subcommand, extra = [], projectDir = PROJECT_ROOT) {
  const args = [docusaurusBin(), subcommand, projectDir];
  if (usesPackagedConfig(subcommand, extra, projectDir)) {
    args.push('--config', PACKAGED_CONFIG);
  }
  return [...args, ...extra];
}

/**
 * Whether Docusaurus gets the packaged config: the project has none of its
 * own, the author gave none, and the subcommand takes one.
 */
function usesPackagedConfig(subcommand, extra = [], projectDir = PROJECT_ROOT) {
  const ownConfig = PROJECT_CONFIG_NAMES.some((name) =>
    fs.existsSync(path.join(projectDir, name)),
  );
  const configGiven = extra.some(
    (arg) => arg === '--config' || arg.startsWith('--config='),
  );
  return !ownConfig && !configGiven && !TAKES_NO_CONFIG.has(subcommand);
}

/**
 * Refuse a `theme:` that resolves to nothing before Docusaurus starts. The
 * packaged config refuses it as well, but from inside Docusaurus, which
 * prints the reason below "could not load module" and a stack trace; thrown
 * here, it is the one line the CLI prints for any refusal. A config of the
 * project's own is left to say what it needs.
 */
function refuseMissingTheme(subcommand, extra) {
  if (usesPackagedConfig(subcommand, extra)) loadTheme();
}

/**
 * Refuse frontmatter that cannot be read before Docusaurus starts, for the same
 * reason: it stops on the first such file, under a message of its own and two
 * stack traces. The packaged config's `parseFrontMatter` hook gives this
 * message for a file that breaks while the preview runs.
 */
function refuseUnreadable() {
  const courseDir = path.join(PROJECT_ROOT, 'course');
  if (!fs.existsSync(courseDir)) return;
  const unreadable = findUnreadable(courseDir);
  if (unreadable.length > 0) throw unreadableRefusal(unreadable);
}

/** The signals passed on to Docusaurus rather than ending this process. */
const FORWARDED_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/**
 * Run Docusaurus and resolve with its exit status, which becomes this
 * process's.
 *
 * Ctrl+C in a terminal reaches both processes anyway, but a signal sent to
 * this one alone (npm passing on a SIGTERM, a closed terminal that signals
 * only its direct child) would otherwise end it and leave the dev server
 * running on its port. So each is passed on, and this process waits for
 * Docusaurus to exit before it does. That is arranged before Docusaurus is
 * started: a signal that came in between ended this process and left the other
 * running. One that comes now waits until there is a child to have it.
 */
function runDocusaurus(subcommand, extra) {
  return new Promise((resolve, reject) => {
    let child;
    const forward = (signal) => child.kill(signal);
    for (const signal of FORWARDED_SIGNALS) process.on(signal, forward);
    const stopForwarding = () => {
      for (const signal of FORWARDED_SIGNALS) process.off(signal, forward);
    };
    try {
      child = spawn(process.execPath, docusaurusArgs(subcommand, extra), {
        cwd: PROJECT_ROOT,
        env: environmentWithoutProjectEnv(),
        stdio: 'inherit',
      });
    } catch (err) {
      stopForwarding();
      throw err;
    }
    child.on('error', (err) => {
      stopForwarding();
      reject(err);
    });
    child.on('exit', (code, signal) => {
      stopForwarding();
      process.exitCode = code === null ? (signal ? 1 : 0) : code;
      resolve(process.exitCode);
    });
  });
}

/** commander hands an action its arguments first and the command last. */
function passThrough(command) {
  return command.args;
}

/** The one flag `build` has of its own. Docusaurus refuses it as unknown. */
const ALLOW_LEAKS = '--allow-leaks';
const isAllowLeaks = (arg) =>
  arg === ALLOW_LEAKS || arg.startsWith(`${ALLOW_LEAKS}=`);

/**
 * `--allow-leaks` out of what goes to Docusaurus, wherever it stands.
 * commander takes the flag only in front of a `--`, and what stands behind
 * one is among the arguments still: `npx coursewright build -- --allow-leaks`
 * ended in Docusaurus's "unknown option", and so did `--allow-leaks=false`,
 * which commander does not take for a flag without a value. A value is
 * refused here, since a flag that reads as switched off must not be taken for
 * the flag, nor for nothing.
 *
 * @param {string[]} extra - What the author passed after the subcommand.
 * @returns {{given: boolean, rest: string[]}}
 */
function takeAllowLeaks(extra) {
  const valued = extra.find((arg) => arg !== ALLOW_LEAKS && isAllowLeaks(arg));
  if (valued !== undefined) {
    throw new RefusalError(
      `[build] Error: ${ALLOW_LEAKS} takes no value, and this run has ` +
        `${visible(valued)}. Give the flag by itself to make the stop a ` +
        'warning, or leave it out to keep the stop.',
    );
  }
  return {
    given: extra.includes(ALLOW_LEAKS),
    rest: extra.filter((arg) => arg !== ALLOW_LEAKS),
  };
}

/**
 * The other three commands search nothing, so the flag has nothing to allow
 * there, and Docusaurus would stop on it as an option it does not know.
 */
function refuseAllowLeaks(name, extra) {
  if (!extra.some(isAllowLeaks)) return;
  throw new RefusalError(
    `[${name}] Error: ${ALLOW_LEAKS} is a flag of npx coursewright build, ` +
      'the one command that searches the website it built. Leave it out here.',
  );
}

async function previewCommand(...actionArgs) {
  const extra = passThrough(actionArgs[actionArgs.length - 1]);
  refuseAllowLeaks('preview', extra);
  refuseMissingTheme('start', extra);
  refuseUnreadable();
  await runDocusaurus('start', extra);
}

async function buildCommand(...actionArgs) {
  const command = actionArgs[actionArgs.length - 1];
  const { given, rest: extra } = takeAllowLeaks(passThrough(command));
  const allowLeaks = given || command.opts().allowLeaks === true;
  refuseMissingTheme('build', extra);
  refuseUnreadable();
  const status = await runDocusaurus('build', extra);
  const isHelp = extra.some((arg) => arg === '--help' || arg === '-h');
  if (status === 0 && !isHelp) refuseGivenAway(extra, { allowLeaks });
}

/** The folder a build writes, which Docusaurus resolves against the project. */
function outputFolder(extra) {
  let name = 'build';
  extra.forEach((arg, at) => {
    if (arg === '--out-dir') name = extra[at + 1] ?? name;
    else if (arg.startsWith('--out-dir='))
      name = arg.slice(arg.indexOf('=') + 1);
  });
  return path.resolve(PROJECT_ROOT, name);
}

/** How many finds the refusal lists, and how many names the warning does. */
const LISTED = 10;

const WHAT_TO_DO = `What to do: ${docPath(
  'troubleshooting.md#gives-away-what-should-not-be-on-it',
)}`;

/** One line for each find, no more than `limit` of them. */
function findLines(leaks, limit = Infinity) {
  const lines = leaks.slice(0, limit).map(({ file, kind, item, whole }) => {
    const what =
      kind === 'folder' ? 'folder of this machine' : `unpublished ${kind}`;
    const verb = whole ? 'holds the contents of' : 'names';
    return `  ${visible(file)} ${verb} the ${what} ${visible(item)}`;
  });
  if (leaks.length > limit) lines.push(`  and ${leaks.length - limit} more`);
  return lines.join('\n');
}

/**
 * What a build with `--allow-leaks` says of its finds, one text for each kind.
 * What is there whole comes first, by itself and never cut off: a path in a
 * script file is what the author has looked at and let pass, and a page or a
 * file that every visitor can open must not go under in a list of those.
 *
 * @param {object[]} leaks - As `searchOutput` gives them.
 * @returns {string[]}
 */
function leaksLetThrough(leaks) {
  const whole = leaks.filter((find) => find.whole);
  const named = leaks.filter((find) => !find.whole);
  const texts = [];
  if (whole.length > 0) {
    texts.push(
      '[build] Warning: every visitor can read what the course hides here, ' +
        `and --allow-leaks lets it through:\n${findLines(whole)}`,
    );
  }
  if (named.length > 0) {
    texts.push(
      '[build] Warning: the website names what should not be on it, and ' +
        `--allow-leaks lets it through:\n${findLines(named, LISTED)}`,
    );
  }
  if (texts.length > 0) texts.push(`${texts.pop()}\n${WHAT_TO_DO}`);
  return texts;
}

/**
 * Refuse a finished build that names what the course hides, or a folder of this
 * machine. Here and not in a plugin of the packaged config, so a project with a
 * config of its own is searched as well. The output stays, for the author to
 * look into; the exit status is what keeps a workflow from publishing it.
 *
 * With `--allow-leaks` the same finds are said and the build ends as it did.
 * They are said whatever `--quiet` says: the flag takes the stop away, not the
 * reason for it. The flag belongs in the `build` script of `package.json`,
 * where a diff shows it, and `npx coursewright check` warns while it is there.
 */
function refuseGivenAway(extra, { allowLeaks = false } = {}) {
  // Here and not above: it loads part of Docusaurus, which would make every
  // command of the CLI start twice as slowly.
  const { searchOutput } = require('../lib/site/output-search');
  const outDir = outputFolder(extra);
  const { leaks, navbar } = searchOutput({
    projectDir: PROJECT_ROOT,
    outDir,
    folders: [PROJECT_ROOT, PACKAGE_ROOT, os.homedir()],
  });
  for (const { item } of navbar) {
    log.warn(
      `[build] A navbar item leads to the unpublished page ${visible(item)}. ` +
        "The page is not on the website, but its name is in the website's " +
        'JavaScript. Take the item out of the navbar to keep the name off.',
    );
  }
  if (leaks.length === 0) return;
  if (allowLeaks) {
    for (const text of leaksLetThrough(leaks)) log.refusal(text);
    return;
  }
  throw new RefusalError(
    '[build] Error: the website was built, but it gives away what should not ' +
      `be on it. Do not publish ${visible(outDir)}:\n` +
      `${findLines(leaks, LISTED)}\n${WHAT_TO_DO}\n` +
      'Read every line above first. If all of it may be seen, add ' +
      '--allow-leaks to the "build" script in package.json, which makes this ' +
      'stop a warning.',
  );
}

/**
 * `serve` and `clear` exist for the reason the other two do: a project that
 * depends on the engine has no `docusaurus` on its path, so `npm run serve`
 * and `npm run clear` can no longer call it by name.
 */
async function serveCommand(...actionArgs) {
  const extra = passThrough(actionArgs[actionArgs.length - 1]);
  refuseAllowLeaks('serve', extra);
  await runDocusaurus('serve', extra);
}

async function clearCommand(...actionArgs) {
  const extra = passThrough(actionArgs[actionArgs.length - 1]);
  refuseAllowLeaks('clear', extra);
  await runDocusaurus('clear', extra);
}

module.exports = {
  PACKAGED_CONFIG,
  buildCommand,
  clearCommand,
  docusaurusArgs,
  docusaurusBin,
  leaksLetThrough,
  previewCommand,
  serveCommand,
  takeAllowLeaks,
};
