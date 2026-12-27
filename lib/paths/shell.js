/**
 * A path as an author can paste it into a terminal behind a command that a
 * message tells them to run: as it is where every shell reads it as one word,
 * in quotes otherwise. A folder name with a space made two of it.
 *
 * Windows has double quotes, the one kind that cmd and PowerShell share, and no
 * file name there holds one. A POSIX shell reads a `$` between those, so it has
 * single ones, each in the name itself taken out of them.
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
  if (platform === 'win32') return `"${name}"`;
  return `'${name.replace(/'/g, "'\\''")}'`;
}

module.exports = { quotedForShell };
