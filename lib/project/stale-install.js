const fs = require('fs');
const path = require('path');

const { parseJson } = require('../text-form');

/**
 * Whether the installed Coursewright is older than the one the course asks
 * for: a colleague updated the course and pushed, and `npm install` has not run
 * here since the pull. `check` would then find the files the newer release
 * wrote "not current" and send the author to an upgrade that puts the older
 * ones back.
 *
 * Read from the project alone, and never from the network: whether a newer
 * release exists is another question, and Dependabot's.
 *
 * The version syntax below is the part of npm's a course writes: the package
 * has no semver dependency, and what cannot be read is no answer rather than a
 * wrong one.
 */

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9a-z.-]+))?(?:\+[0-9a-z.-]+)?$/i;

function parse(version) {
  const match = VERSION.exec(String(version).trim());
  if (!match) return null;
  return {
    numbers: match.slice(1, 4).map(Number),
    pre: match[4] ? match[4].split('.') : null,
  };
}

/** Two identifiers of a prerelease: numbers by value and below words. */
function compareIdentifiers(a, b) {
  const [x, y] = [a, b].map((id) => (/^\d+$/.test(id) ? Number(id) : id));
  if (typeof x !== typeof y) return typeof x === 'number' ? -1 : 1;
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * Order two versions as npm does: negative when `a` is the older one, and 0
 * when they are equal or one of them is no version.
 */
function compareVersions(a, b) {
  const [x, y] = [parse(a), parse(b)];
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (x.numbers[i] !== y.numbers[i]) return x.numbers[i] - y.numbers[i];
  }
  // A prerelease comes before its release.
  if (!x.pre || !y.pre) return (x.pre ? 0 : 1) - (y.pre ? 0 : 1);
  for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i += 1) {
    const order = compareIdentifiers(x.pre[i], y.pre[i]);
    if (order !== 0) return order;
  }
  return x.pre.length - y.pre.length;
}

/**
 * The lowest version a range takes, or null for one that names none: a tag, a
 * path, an address, `*` or an upper bound alone.
 */
function minimumVersion(range) {
  const lowest = String(range ?? '')
    .split('||')
    .map((part) => {
      const match =
        /^(?:\^|~|>=|=)?\s*v?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?(-[0-9a-z.-]+)?(?=\s|$)/i.exec(
          part.trim(),
        );
      if (!match) return null;
      const [, major, minor, patch, pre = ''] = match;
      const number = (text) => (/^\d+$/.test(text || '') ? text : '0');
      return `${major}.${number(minor)}.${number(patch)}${pre}`;
    });
  if (lowest.includes(null)) return null;
  return lowest.sort(compareVersions)[0];
}

/** A JSON file of the project, or null for one that is not there or broken:
 *  whoever needs the file says what is wrong with it. */
function readJson(projectRoot, file) {
  try {
    return parseJson(fs.readFileSync(path.join(projectRoot, file), 'utf8'));
  } catch {
    return null;
  }
}

/** What the course says it runs on, and what `npm install` therefore brings. */
const ASKED = [
  [
    'package-lock.json',
    (lock) => lock.packages?.['node_modules/coursewright']?.version,
  ],
  [
    'package.json',
    (manifest) =>
      minimumVersion(
        manifest.dependencies?.coursewright ??
          manifest.devDependencies?.coursewright,
      ),
  ],
];

/** The records of what a release wrote here, each with the version it was. */
const RECORDS = [
  '.coursewright-managed.json',
  '.agents/skills/.coursewright-skills.json',
];

/**
 * @param {object} input
 * @param {string} input.projectRoot
 * @param {string} input.running - The version of the installed package.
 * @returns {{ wanted: string, source: string, advice: string }|null} The newer
 *   version, the file that names it and one or two sentences for the author;
 *   null when the install is as new as the course says.
 */
function staleInstall({ projectRoot, running }) {
  const newerIn = (sources) =>
    sources
      .map(([source, versionIn]) => {
        const data = readJson(projectRoot, source);
        return { source, wanted: data && versionIn(data) };
      })
      .filter(({ wanted }) => wanted && compareVersions(running, wanted) < 0)
      .sort((a, b) => compareVersions(b.wanted, a.wanted))[0];

  const asked = newerIn(ASKED);
  if (asked) {
    return {
      ...asked,
      advice:
        `Coursewright ${running} is installed, and this course asks for ` +
        `${asked.wanted} (${asked.source}). Run \`npm install\`.`,
    };
  }
  // The dependency agrees with the install and the record does not: the
  // upgrade was committed without package.json and its lock file, or somebody
  // is going back a version.
  const recorded = newerIn(RECORDS.map((file) => [file, (r) => r.version]));
  if (!recorded) return null;
  const { source, wanted } = recorded;
  return {
    ...recorded,
    advice:
      `Coursewright ${running} is installed, and ${wanted} last updated the ` +
      `files it keeps in this course (${source}). Run \`npm install ` +
      `coursewright@${wanted}\`. To go back to ${running} on purpose, first ` +
      'restore that file from before the update with git.',
  };
}

module.exports = { compareVersions, minimumVersion, staleInstall };
