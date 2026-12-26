const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const { PACKAGE_ROOT, PROJECT_ROOT } = require('./project-root');
const { environmentWithoutProjectEnv } = require('./project-env');
const { loadTheme } = require('../lib/config/theme');
const { findUnreadable } = require('../lib/convert/course-scanner');
const { unreadableRefusal } = require('../lib/convert/frontmatter');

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
 * Code extension runs `coursewright preview --port <n>`), and so does the shell's
 * environment (the workflows set `CW_SITE_URL` and `CW_BASE_URL`). What the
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

async function previewCommand(...actionArgs) {
  const extra = passThrough(actionArgs[actionArgs.length - 1]);
  refuseMissingTheme('start', extra);
  refuseUnreadable();
  await runDocusaurus('start', extra);
}

async function buildCommand(...actionArgs) {
  const extra = passThrough(actionArgs[actionArgs.length - 1]);
  refuseMissingTheme('build', extra);
  refuseUnreadable();
  await runDocusaurus('build', extra);
}

/**
 * `serve` and `clear` exist for the reason the other two do: a project that
 * depends on the engine has no `docusaurus` on its path, so `npm run serve`
 * and `npm run clear` can no longer call it by name.
 */
async function serveCommand(...actionArgs) {
  await runDocusaurus('serve', passThrough(actionArgs[actionArgs.length - 1]));
}

async function clearCommand(...actionArgs) {
  await runDocusaurus('clear', passThrough(actionArgs[actionArgs.length - 1]));
}

module.exports = {
  PACKAGED_CONFIG,
  buildCommand,
  clearCommand,
  docusaurusArgs,
  docusaurusBin,
  previewCommand,
  serveCommand,
};
