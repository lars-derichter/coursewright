/**
 * Whether this Node.js is older than the one `engines` in package.json asks
 * for, which `cli/index.js` asks before it requires anything else. npm only
 * warns about it and installs all the same, and the first `require` of a
 * package an older Node.js cannot load then ends every command in a stack
 * trace that names no version.
 *
 * Node.js parses a whole file before it runs its first line, so this file and
 * `cli/index.js` keep to the syntax of ECMAScript 2017, which Node.js 8 reads:
 * no optional chaining, no `??`, no optional `catch` binding, no object
 * spread. `test/cli/node-version.test.js` holds both to it.
 */

/** The three numbers of a version: `24.0.0-nightly…` is 24, 0 and 0. */
function parts(version) {
  return version
    .split('-')[0]
    .split('.')
    .map((part) => parseInt(part, 10) || 0);
}

/**
 * Whether `running` is below `range`. The range is read in the one form
 * package.json writes it, `>=a.b.c`; one written any other way stops nobody,
 * since a check that cannot read its rule must not keep a command from
 * running.
 *
 * @param {string} running - As `process.versions.node` has it.
 * @param {string} range - As `engines.node` has it.
 * @returns {boolean}
 */
function tooOld(running, range) {
  const match = /^>=(\d+\.\d+\.\d+)$/.exec(range);
  if (!match) return false;
  const needed = parts(match[1]);
  const has = parts(running);
  for (let i = 0; i < needed.length; i += 1) {
    if ((has[i] || 0) !== needed[i]) return (has[i] || 0) < needed[i];
  }
  return false;
}

/**
 * What to tell the author of a Node.js that is too old, or null when this one
 * will do.
 *
 * @param {string} [running]
 * @param {string} [range]
 * @returns {string|null}
 */
function olderNodeMessage(running, range) {
  const has = running || process.versions.node;
  const needs = range || require('../package.json').engines.node;
  if (!tooOld(has, needs)) return null;
  const needed = parts(needs.slice(2));
  const shown = needed[1] || needed[2] ? needed.join('.') : String(needed[0]);
  return (
    'Coursewright needs Node.js ' +
    shown +
    ' or later, and this is Node.js ' +
    has +
    '.\n' +
    'Install the LTS version from https://nodejs.org/, open a new terminal and\n' +
    'run the command again. `node --version` says which one answers there.'
  );
}

module.exports = { olderNodeMessage, tooOld };
