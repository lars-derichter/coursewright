const path = require('path');

const { visible } = require('../visible-text');

/**
 * The `cd` line `npx coursewright new` gives for the folder it made, which the
 * author pastes into the shell they are in. A name can hold what a shell acts
 * on (`$(…)`, a backtick, a quote), so the line is written for that shell, or
 * there is none.
 *
 * Which shell it is:
 *
 * - `SHELL` names the login shell on a Mac and on Linux, and Git Bash sets it
 *   on Windows.
 * - On Windows nothing tells cmd from PowerShell. `ComSpec` names cmd in every
 *   process, `PSModulePath` is set for the whole machine, and `npx` runs
 *   through cmd whichever of the two it was typed in. So the line there is one
 *   that both read the same way, and for a name without such a line there is
 *   none. Nor is there one for a folder on another drive than the shell is
 *   on, or on a share: cmd keeps a folder for each drive, so `cd D:\web` typed
 *   on C: sets the one of D: and stays where it is, and it takes no share for
 *   a folder at all, while PowerShell goes to both. (`pushd` would be right
 *   in the two, and leaves the folder it came from on a stack the author did
 *   not ask for.)
 * - A shell whose rules are not written down here gets a line every shell
 *   reads the same way, or none.
 *
 * The extension has rules of its own (`shellQuote` in `vscode/helpers.js`), for
 * any value on a command line that npm starts. `cd` is the shell's own, so the
 * layers npm adds on Windows are not here.
 */

/** The shells that read single quotes as POSIX says. */
const POSIX = /^(?:sh|bash|zsh|dash|ash|ksh|ksh93|mksh|pdksh|busybox)$/;

/** How each shell writes a name that double quotes would not keep as it is. */
const SINGLE = [
  [POSIX, (name) => name.replace(/'/g, "'\\''")],
  // csh fills in its history before it reads a quote.
  [/^t?csh$/, (name) => name.replace(/'/g, "'\\''").replace(/!/g, '\\!')],
  [/^fish$/, (name) => name.replace(/[\\']/g, '\\$&')],
];

/**
 * What double quotes do not keep as it is in one shell or another. For the
 * shells above: an expansion, an escape, and the history of csh, bash and zsh.
 * In PowerShell a curly double quote ends the string as well, and `cd` takes
 * brackets for a pattern; cmd fills in `%NAME%`.
 */
const LIVE_IN_KNOWN = /["$`\\!]/;
const LIVE_ON_WINDOWS = /["$`[\]\u201C-\u201E]|%[^%]*%/;
const LIVE_SOMEWHERE = /["$`\\![\]\u201C-\u201E]|%[^%]*%/;

/** A name that needs no quotes. In PowerShell `,` makes a list and `@` splats. */
const BARE = /^[\p{L}\p{M}\p{N}@%+=:,./_-]+$/u;
const BARE_ON_WINDOWS = /^[\p{L}\p{M}\p{N}%+:./\\_-]+$/u;

/**
 * The drive or the share a Windows path starts with, and nothing for a path
 * from where the shell is. No case, as Windows has none there.
 */
const rootOf = (folder) =>
  path.win32
    .parse(folder)
    .root.replace(/[\\/]+$/, '')
    .toLowerCase();

/** `SHELL` as a bare name: `zsh`, `bash` for `C:\…\bash.exe`. */
const shellName = (shell) =>
  String(shell ?? '')
    .split(/[\\/]/)
    .pop()
    .toLowerCase()
    .replace(/\.exe$/, '');

/**
 * @param {string} folder - A path, absolute or from where the shell is.
 * @param {object} [from] - For tests.
 * @param {string} [from.platform] - A `process.platform` value.
 * @param {object} [from.env]
 * @param {string} [from.cwd] - Where the shell is.
 * @returns {string|null} The line, or null when no line is safe.
 */
function cdLine(
  folder,
  { platform = process.platform, env = process.env, cwd = process.cwd() } = {},
) {
  // A line break, a tab or a character that turns the text around: what is
  // printed is an escape, and the folder has another name.
  if (visible(folder) !== folder) return null;
  const shell = shellName(env.SHELL);
  const windows = platform === 'win32' && !POSIX.test(shell);
  if (windows && rootOf(folder) !== '' && rootOf(folder) !== rootOf(cwd)) {
    return null;
  }
  let name = folder;
  // No name on Windows holds a backslash, and a slash goes there as well.
  if (platform === 'win32' && !windows) name = name.replaceAll('\\', '/');
  // An option, the folder before this one, a home, a command of zsh, a job.
  if (/^[-+~=%]/.test(name)) name = (windows ? '.\\' : './') + name;

  if ((windows ? BARE_ON_WINDOWS : BARE).test(name)) {
    if (!windows || !LIVE_ON_WINDOWS.test(name)) return `cd ${name}`;
  }
  const single = SINGLE.find(([names]) => names.test(shell))?.[1];
  const live = windows
    ? LIVE_ON_WINDOWS
    : single
      ? LIVE_IN_KNOWN
      : LIVE_SOMEWHERE;
  if (!live.test(name)) return `cd "${name}"`;
  return single && !windows ? `cd '${single(name)}'` : null;
}

module.exports = { cdLine };
