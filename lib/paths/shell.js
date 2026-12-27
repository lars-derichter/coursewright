/**
 * A name as an author can paste it into a terminal behind a command that a
 * message tells them to run: as it is where every shell reads it as one word,
 * in quotes otherwise. A folder name with a space made two of it.
 *
 * A POSIX shell reads a `$` between double quotes, so it has single ones, each
 * in the name itself taken out of them.
 *
 * @param {string} name
 * @param {string} [platform]
 * @returns {string}
 */
function quotedForShell(name, platform = process.platform) {
  // A tilde first is the home folder, a hyphen an option, which no quote
  // changes.
  if (/^[\p{L}\p{M}\p{N}_./][\p{L}\p{M}\p{N}_./@:+=-]*$/u.test(name))
    return name;
  if (platform === 'win32') return quotedForWindows(name);
  return `'${name.replace(/'/g, "'\\''")}'`;
}

/**
 * The same for cmd and PowerShell, of which a message cannot know the one it is
 * pasted into. They share double quotes, and no file name there holds one.
 *
 * - A `$` or a backtick means something to PowerShell between those, and not to
 *   cmd, which has no other quotes. No spelling serves both, so such a name is
 *   for PowerShell, the shell a Windows terminal and VS Code open. PowerShell
 *   reads a curly quote as a straight one.
 * - cmd puts in the value of `%NAME%` between any quotes. A quote right behind
 *   the first `%` makes it a name no variable has. The word starts outside the
 *   quotes then, or PowerShell would end it at the first that closes. A name
 *   that starts with a sign cannot, and is for PowerShell again.
 */
function quotedForWindows(name) {
  const variable = /%[^%]+%/.test(name);
  if (/[$`\u201C-\u201E]/.test(name) || (variable && !/^[\w.%]/.test(name))) {
    return `'${name.replace(/['\u2018-\u201B]/g, '$&$&')}'`;
  }
  if (!variable) return `"${name}"`;
  const rest = name.slice(1).replace(/%([\p{L}\p{N}_])(?=[^%]*%)/gu, '%"$1"');
  return `${name[0]}"${rest}"`;
}

/**
 * The same for the path of a file or a folder, where a command takes a path: one
 * that starts with a hyphen is an option to every command, in quotes too, and is
 * the same path behind `./`. Not for the name of a module behind `-m`, which is
 * no path and is taken as it is.
 *
 * @param {string} file
 * @param {string} [platform]
 * @returns {string}
 */
const pathForShell = (file, platform) =>
  quotedForShell(file.startsWith('-') ? `./${file}` : file, platform);

module.exports = { pathForShell, quotedForShell };
