const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const log = require('./logger');
const pkg = require('../package.json');
const { PACKAGE_ROOT, PROJECT_ROOT } = require('./project-root');
const { environmentWithoutProjectEnv } = require('./project-env');
const {
  loadCourseConfig,
  silenceConfigWarnings,
} = require('../lib/config/course-config');
const { loadTheme } = require('../lib/config/theme');
const { visible } = require('../lib/visible-text');
const { resolveStyle } = require('../lib/export/style-resolver');
const { DEFAULT_GLOSSARY_PATH } = require('./build-glossary');

/**
 * The checks a push should pass, as argv lists for `cli/index.js`, in the order
 * they run. The built-in three come first: `validate`; `build-glossary --check`
 * when the course keeps a glossary at the default path, and a skip naming the
 * missing file when it does not, because the glossary command exits non-zero
 * without one and would fail every course that has none; then `check-links`.
 * Whatever `checks.extra` in course.config.yml names follows, each entry split
 * on whitespace into a subcommand and its flags. No shell is involved, so an
 * entry is a course-local `npx coursewright` command and nothing more, and one the
 * CLI does not know fails the run the way a typo should.
 *
 * Reads the filesystem for the glossary and nothing else, so a test can hand
 * it a root and a config.
 *
 * @param {object} [options]
 * @param {string} [options.root] - Project root (default: PROJECT_ROOT).
 * @param {object} [options.config] - Resolved course config (default: the one
 *   under `root`).
 * @returns {Array<{ label: string, args?: string[], skipped?: string }>}
 */
function resolveChecks({
  root = PROJECT_ROOT,
  config = loadCourseConfig(root),
} = {}) {
  const checks = [{ label: 'validate', args: ['validate'] }];

  if (fs.existsSync(path.join(root, DEFAULT_GLOSSARY_PATH))) {
    checks.push({ label: 'glossary', args: ['build-glossary', '--check'] });
  } else {
    checks.push({ label: 'glossary', skipped: `no ${DEFAULT_GLOSSARY_PATH}` });
  }

  checks.push({ label: 'links', args: ['check-links'] });

  for (const entry of config.checks.extra) {
    const args = entry.split(/\s+/).filter(Boolean);
    checks.push({ label: args.join(' '), args });
  }

  return checks;
}

/** The checks running above this process, as JSON: `[{ root, entry }]`. */
const RUNNING_VARIABLE = 'CW_CHECK_RUNNING';

/**
 * The `check` runs this process is a descendant of. An environment variable,
 * because it is what reaches a `check` that a course's own command starts in a
 * child process, however many shells and npm scripts are in between.
 *
 * @returns {Array<{ root: string, entry: string }>}
 */
function runningChecks() {
  try {
    const running = JSON.parse(process.env[RUNNING_VARIABLE] || '[]');
    return Array.isArray(running) ? running : [];
  } catch {
    return [];
  }
}

/**
 * Run every pre-ship check and exit non-zero if any failed. Each runs as a
 * subprocess of cli/index.js, so a check that calls process.exit() ends itself
 * and not the run: every check runs, and the summary names the ones that
 * failed.
 *
 * A `check` that one of its own checks started stops here, by course: a command
 * that checks another course is no loop.
 */
async function checkCommand() {
  const cliEntry = path.join(PACKAGE_ROOT, 'cli', 'index.js');
  const root = fs.realpathSync.native(PROJECT_ROOT);
  const running = runningChecks();
  const same = running.find((run) => run?.root === root);
  if (same) {
    log.error(
      '[check] This check was started by the one already running for this ' +
        `course, through "${same.entry}" under "checks.extra" in ` +
        'course.config.yml, and the two would start each other without end. ' +
        'Remove that entry, or take the call of `check` out of what it runs.',
    );
    process.exit(1);
  }
  const failed = [];
  // `validate` fails on every wrong setting, so nothing else here names one.
  silenceConfigWarnings();

  for (const check of resolveChecks()) {
    if (check.skipped) {
      log.info(`\n[check] ${check.label}: skipped (${check.skipped})`);
      continue;
    }
    log.info(`\n[check] ${check.args.join(' ')}`);
    const result = spawnSync(process.execPath, [cliEntry, ...check.args], {
      cwd: PROJECT_ROOT,
      // The shell's environment, without what this process loaded from
      // `.env`. Each child loads the file itself, and only then can it tell
      // the two apart: a `build` under `checks.extra` that inherited the
      // Canvas credentials would take them for the shell's and hand them to
      // Docusaurus (`cli/project-env.js`).
      env: {
        ...environmentWithoutProjectEnv(),
        // This run already warned about any custom command file it skipped.
        CW_COMMAND_WARNINGS_GIVEN: '1',
        [RUNNING_VARIABLE]: JSON.stringify([
          ...running,
          { root, entry: check.label },
        ]),
      },
      stdio: 'inherit',
    });
    if (result.status !== 0) failed.push(check.label);
  }

  failed.push(...checkThemeAndStyle());
  checkBuildScript();
  checkLineEndings();
  checkManagedFiles();

  if (failed.length) {
    log.error(`\n[check] FAILED: ${failed.join(', ')}`);
    process.exit(1);
  }

  log.info('\n[check] All checks passed.');
}

/**
 * Fail when `theme:` or `export.style:` in course.config.yml names nothing
 * that resolves, which would otherwise surface only in a build, an export or
 * a push. Runs in this process: both are reads of the project's files.
 *
 * @returns {string[]} The labels of the checks that failed.
 */
function checkThemeAndStyle() {
  const failed = [];
  for (const [label, resolve] of [
    ['theme', () => loadTheme()],
    ['export style', () => resolveStyle()],
  ]) {
    log.info(`\n[check] ${label}`);
    try {
      resolve();
    } catch (err) {
      log.error(`[check] ${label}: ${err.message}`);
      failed.push(label);
    }
  }
  return failed;
}

/** `--allow-leaks` as a word of a command line of its own. */
const ALLOWS_LEAKS = /(?:^|[\s"'])--allow-leaks(?![\w=-])/;

/**
 * Warn while a script of the course's `package.json` carries `--allow-leaks`,
 * under which a build that gives away a hidden page is published
 * (`cli/site.js`). The shared workflows run the `build` script, so the flag in
 * it holds for every deploy, long after the find it was added for. Every
 * script is read and each one with the flag is named: `build` may be
 * `npm run build:site`, npm runs a `prebuild` with it, and which script runs
 * which is not to be read off the file. A warning and never a failure: the
 * author put it there. Nothing at all without the flag, or for a file npm
 * could not read either.
 *
 * @param {string} [root] - Project root (default: PROJECT_ROOT).
 */
function checkBuildScript(root = PROJECT_ROOT) {
  let scripts;
  try {
    const text = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
    scripts = JSON.parse(text.replace(/^\uFEFF/, ''))?.scripts;
  } catch {
    return;
  }
  if (scripts === null || typeof scripts !== 'object') return;
  const names = Object.keys(scripts).filter(
    (name) =>
      typeof scripts[name] === 'string' && ALLOWS_LEAKS.test(scripts[name]),
  );
  if (names.length === 0) return;
  log.info('\n[check] build script');
  for (const name of names) {
    const script = `the ${JSON.stringify(visible(name))} script in package.json`;
    log.warn(
      name === 'build'
        ? `[check] build script: ${script} has --allow-leaks, so a deploy ` +
            'publishes the website even when it gives away an unpublished ' +
            'page. Read what `npm run build` lists, and take the flag out ' +
            'once the build passes without it.'
        : `[check] build script: ${script} has --allow-leaks, so a build it ` +
            'runs goes through even when the website gives away an ' +
            'unpublished page, and a deploy that runs it publishes that. ' +
            'Read what the build lists, and take the flag out once it ' +
            'passes without it.',
    );
  }
}

/** The rule `starter/.gitattributes` gives a course. */
const LF_RULE = '* text=auto eol=lf';

/**
 * Warn when git is free to check this course out with CRLF line endings, which
 * is what Git for Windows does by default. The sync does not mind (every hash
 * folds them), but Prettier and a colleague's diff do. Git is asked what holds
 * for a page rather than `.gitattributes` read, so a rule of the author's own
 * that comes to the same counts. A warning and never a failure, and nothing at
 * all where git has no answer.
 *
 * @param {string} [root] - Project root (default: PROJECT_ROOT).
 */
function checkLineEndings(root = PROJECT_ROOT) {
  log.info('\n[check] line endings');
  const result = spawnSync(
    'git',
    ['check-attr', 'text', 'eol', '--', 'course/01-module/01-page.md'],
    { cwd: root, encoding: 'utf8' },
  );
  if (result.error || result.status !== 0) {
    log.info('[check] line endings: skipped (no git repository)');
    return;
  }
  if (/: eol: lf$|: text: unset$/m.test(result.stdout)) return;
  log.warn(
    '[check] line endings: no rule in .gitattributes keeps them the same on ' +
      `every platform. Add the line \`${LF_RULE}\` to it, or a checkout on ` +
      'Windows can rewrite every text file of the course.',
  );
}

/**
 * Warn when the files `npx coursewright upgrade` keeps current, or the skills, lag
 * the installed engine. A warning and never a failure: the day a course moves
 * to a new version, its CI and its pre-push hook would otherwise stop every
 * push until somebody ran the upgrade, which is a nudge too hard for a file
 * the course works fine without.
 *
 * @param {object} [where] - For tests: `projectRoot`, `starterDir`,
 *   `sourceDir`.
 */
function checkManagedFiles(where) {
  log.info('\n[check] managed files');
  let lag;
  try {
    lag = require('./upgrade').upgradeLag(where);
  } catch (err) {
    log.warn(`[check] managed files: could not be read: ${err.message}`);
    return lag;
  }
  if (lag.skipped) {
    log.info(`[check] managed files: skipped (${lag.skipped})`);
    return lag;
  }
  if (lag.stale) {
    log.warn(`[check] managed files: ${lag.stale}`);
    return lag;
  }
  const lines = [];
  if (lag.parts.length) lines.push(`  behind: ${lag.parts.join(', ')}`);
  if (lag.skills.length)
    lines.push(`  skills behind: ${lag.skills.join(', ')}`);
  if (lag.unrecorded.length) {
    lines.push(`  no record yet: ${lag.unrecorded.join(', ')}`);
  }
  if (lines.length === 0) {
    log.info(
      `[check] managed files: the files and skills Coursewright ${pkg.version} keeps here are current.`,
    );
    return lag;
  }
  log.warn(
    `[check] managed files: not current with Coursewright ${pkg.version}. ` +
      'Run npx coursewright upgrade (--dry-run shows what it would change).',
  );
  for (const line of lines) log.warn(line);
  return lag;
}

module.exports = checkCommand;
module.exports.checkBuildScript = checkBuildScript;
module.exports.checkLineEndings = checkLineEndings;
module.exports.checkManagedFiles = checkManagedFiles;
module.exports.resolveChecks = resolveChecks;
