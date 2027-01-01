/**
 * How a program of ours starts npm, for `npx coursewright new` and
 * `scripts/publish-starter.js`.
 */

const WINDOWS = process.platform === 'win32';

/**
 * What of npm's own settings a nested npm is given: where packages come from
 * and how to reach it. An `npm run` or `npx` around this process sets many
 * more, which would aim a nested `npm install` at another folder or hand it
 * the flags of the outer command.
 */
const KEPT =
  /^npm_config_(cache|registry|userconfig|globalconfig|proxy|https_proxy|noproxy|ca|cafile|strict_ssl|offline|prefer_offline)$/i;

/**
 * This process's environment without what would point a child somewhere else:
 * the `npm_*` variables of an npm around it, but for the above, and
 * `CW_PROJECT_ROOT`, which would override the project the CLI finds.
 */
function childEnv(from = process.env) {
  return Object.fromEntries(
    Object.entries(from).filter(
      ([name]) =>
        !(/^npm_/i.test(name) && !KEPT.test(name)) &&
        !['INIT_CWD', 'CW_PROJECT_ROOT'].includes(name),
    ),
  );
}

/** An argument for cmd.exe, quoted when it has to be. */
function quoted(arg) {
  return /^[\w@%+=:,./\\-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`;
}

/**
 * npm as `spawn` takes it. It is a `.cmd` file on Windows, which Node will not
 * start directly, so there it goes through the shell as one quoted command
 * line.
 *
 * @param {string[]} args
 * @returns {{ command: string, args: string[], shell: boolean }}
 */
function npmInvocation(args, { windows = WINDOWS } = {}) {
  return windows
    ? {
        command: ['npm.cmd', ...args].map(quoted).join(' '),
        args: [],
        shell: true,
      }
    : { command: 'npm', args, shell: false };
}

/**
 * What in the path of a folder keeps npm on Windows from starting a command of
 * a package installed there, or null. npm starts one through a launcher it
 * writes into `node_modules\\.bin`, which reads the folder it is in without
 * quotes: after an `&` what follows runs as a command of its own, a `^` is
 * dropped, and a `;` ends a folder on the PATH. The extension refuses such a
 * project for the same reason (`unstartableFolderMessage` in
 * `vscode/helpers.js`, where the measurements are), and
 * `test/cli/new.test.js` holds the two to one answer.
 *
 * @param {string} folder - An absolute path.
 * @param {string} [platform] - A `process.platform` value.
 * @returns {string|null} The character.
 */
function cannotStartIn(folder, platform = process.platform) {
  if (platform !== 'win32') return null;
  return /[&^;]/.exec(folder)?.[0] ?? null;
}

module.exports = { cannotStartIn, childEnv, npmInvocation };
