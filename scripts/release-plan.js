const fs = require('fs');
const path = require('path');

/**
 * What a release tag asks the release workflow to do: which npm dist-tag the
 * version is published under, whether its GitHub release is a prerelease, and
 * whether the moving major tag (`v2`) should follow it. Every decision of
 * `.github/workflows/release.yml` that depends on the version is made here, so
 * it is tested here rather than written as shell in the workflow.
 *
 * The rules, which docs/contributing.md#releasing describes for the owner:
 *
 * - The tag is `v` and the version in `package.json` at that tag, nothing
 *   else: a tag on the wrong commit would publish one version under the name
 *   of another.
 * - The run that publishes a tag was started from it. A manual run takes the
 *   tag as an input and its workflow file from wherever it was started, so one
 *   started from a branch would publish the tag with another release's steps.
 * - A stable version (`2.1.0`) is published under `latest`, and its tag has
 *   to be on `main`: that is the branch a release is cut from, and a stable
 *   version published from `develop` would reach every `npm install`.
 * - A prerelease (`2.0.0-beta.1`) is published under its first identifier
 *   (`beta`), and is cut from `develop` or anywhere else. The identifier has
 *   to be letters, and not `latest`: npm refuses a dist-tag that reads as a
 *   version range, and `2.0.0-1` would offer it `1`.
 * - The major tag moves to a stable version of that major unless a newer
 *   stable version of it is already tagged (a patch to an older minor would
 *   otherwise pull every course back), and to a prerelease only while that
 *   major has no stable version at all, and no newer prerelease. Majors below
 *   2 have no moving tag: the workflow callers that run at it came in 2.0.
 *
 * Node built-ins only, like `changelog-section.js`: the release workflow runs
 * this before anything is installed.
 *
 * Usage, with the repository's tags on stdin:
 *
 *     git tag --list 'v*' | node scripts/release-plan.js v2.0.0 --on-main true
 *
 * It prints `key=value` lines for `$GITHUB_OUTPUT`: `version`, `prerelease`,
 * `dist_tag` and `major_tag`, which is empty when the major tag stays where
 * it is. Refusals go to stderr with exit status 1. The workflow also passes
 * `--tag-commit` and `--run-commit`, the commit the tag names and the one the
 * run was started from; without the two, as above, there is no run to check.
 *
 *     node scripts/release-plan.js --npm-version 11.6.0
 *
 * exits 1, saying why, when that npm cannot publish through trusted
 * publishing.
 */

const ROOT = path.join(__dirname, '..');

/** `MAJOR.MINOR.PATCH`, with an optional prerelease and no build metadata. */
const VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/** The npm release that first publishes through an OIDC trusted publisher. */
const TRUSTED_PUBLISHING_NPM = '11.5.1';

/** The first major whose workflow callers run this repository's at `@vN`. */
const FIRST_MOVING_MAJOR = 2;

class PlanError extends Error {}

/**
 * A version taken apart, or null when it is not one: `prerelease` is the
 * list of dot-separated identifiers, empty for a stable version.
 */
function parseVersion(text) {
  const match = VERSION.exec(typeof text === 'string' ? text : '');
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

/**
 * Which of two parsed versions comes first, by semver precedence: negative
 * when `a` is older, positive when it is newer, zero when they are equal. A
 * prerelease is older than its own stable version; identifiers compare one by
 * one, numbers numerically and below any word, words in ASCII order, and a
 * shorter list that agrees so far is the older.
 *
 * Written out rather than required from `semver`, which is in the tree only
 * as some other package's dependency, and the workflow installs nothing
 * before it runs this.
 */
function compareVersions(a, b) {
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  const [x, y] = [a.prerelease, b.prerelease];
  if (x.length === 0 || y.length === 0) return y.length - x.length;
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    const [xn, yn] = [/^\d+$/.test(x[i]), /^\d+$/.test(y[i])];
    if (xn && yn) return Number(x[i]) - Number(y[i]);
    if (xn !== yn) return xn ? -1 : 1;
    return x[i] < y[i] ? -1 : 1;
  }
  return x.length - y.length;
}

/**
 * The dist-tag a version is published under: `latest` for a stable version,
 * the first prerelease identifier otherwise.
 *
 * @throws {PlanError} for a prerelease identifier npm would refuse or that
 *   would overwrite `latest`.
 */
function distTagFor(version) {
  const parsed = parseVersion(version);
  if (!parsed) {
    throw new PlanError(
      `${JSON.stringify(version)} is not MAJOR.MINOR.PATCH with an optional ` +
        'prerelease, as in 2.1.0 or 2.0.0-beta.1',
    );
  }
  if (parsed.prerelease.length === 0) return 'latest';
  const [identifier] = parsed.prerelease;
  if (!/^[a-z]{2,}$/.test(identifier) || identifier === 'latest') {
    throw new PlanError(
      `${version} would be published under the dist-tag ` +
        `${JSON.stringify(identifier)}. A prerelease starts with a word of ` +
        'two or more lowercase letters, other than "latest", as in ' +
        '2.0.0-beta.1 or 2.0.0-rc.1.',
    );
  }
  return identifier;
}

/**
 * The moving major tag the version should take, `v2`, or null when it stays
 * where it is. `tags` is every tag of the repository; the ones that are not
 * version tags are ignored, and so is the version's own.
 */
function majorTagFor(version, tags) {
  const parsed = parseVersion(version);
  if (!parsed) throw new PlanError(`${JSON.stringify(version)} is no version`);
  if (parsed.major < FIRST_MOVING_MAJOR) return null;

  const sameMajor = tags
    .map((tag) => (/^v/.test(tag) ? parseVersion(tag.slice(1)) : null))
    .filter((other) => other && other.major === parsed.major)
    .filter((other) => compareVersions(other, parsed) !== 0);
  const stable = sameMajor.filter((other) => other.prerelease.length === 0);

  if (parsed.prerelease.length > 0) {
    if (stable.length > 0) return null;
    if (sameMajor.some((other) => compareVersions(other, parsed) > 0)) {
      return null;
    }
  } else if (stable.some((other) => compareVersions(other, parsed) > 0)) {
    return null;
  }
  return `v${parsed.major}`;
}

/**
 * The whole plan for a release tag.
 *
 * @param {object} input
 * @param {string} input.tag - The tag being released, `v2.0.0`.
 * @param {string} input.packageVersion - `version` in `package.json` at it.
 * @param {string[]} input.tags - Every tag in the repository.
 * @param {boolean} input.onMain - Whether the tag's commit is on `main`.
 * @param {string} [input.tagCommit] - The commit the tag names.
 * @param {string} [input.runCommit] - The commit the run was started from,
 *   empty when git does not know it. Both are left out outside a workflow.
 * @returns {{version: string, prerelease: boolean, distTag: string,
 *   majorTag: string|null}}
 * @throws {PlanError} for a release the workflow must not publish.
 */
function planRelease({
  tag,
  packageVersion,
  tags,
  onMain,
  tagCommit,
  runCommit,
}) {
  if (!/^v\d/.test(tag || '')) {
    throw new PlanError(
      `${JSON.stringify(tag)} is not a release tag. Release tags are ` +
        'v<version>, as in v2.1.0 or v2.0.0-beta.1.',
    );
  }
  // Before the version: a run started from elsewhere says so, whatever else
  // is wrong with it.
  if (
    (tagCommit !== undefined || runCommit !== undefined) &&
    (!tagCommit || tagCommit !== runCommit)
  ) {
    throw new PlanError(
      `this run was started from ${runCommit || 'an unknown commit'}, and ` +
        `${tag} is ${tagCommit || 'an unknown commit'}. A release runs the ` +
        'workflow of its own tag: choose the tag under "Use workflow from" ' +
        'as well as typing it, or run ' +
        `\`gh workflow run release.yml --ref ${tag} -f tag=${tag}\`.`,
    );
  }
  const version = tag.slice(1);
  if (version !== packageVersion) {
    throw new PlanError(
      `${tag} names version ${version}, but package.json at that tag says ` +
        `${packageVersion}. Tag the release commit, the one that set the ` +
        'version, or delete the tag before anything else happens to it.',
    );
  }
  const distTag = distTagFor(version);
  const prerelease = distTag !== 'latest';
  if (!prerelease && !onMain) {
    throw new PlanError(
      `${tag} is a stable release, and its commit is not on main. A stable ` +
        'release is cut from main after merging develop into it; only a ' +
        'prerelease is cut from develop. See docs/contributing.md#releasing.',
    );
  }
  return {
    version,
    prerelease,
    distTag,
    majorTag: majorTagFor(version, tags),
  };
}

/** Whether this npm can publish through an OIDC trusted publisher. */
function npmCanPublishTrusted(npmVersion) {
  const found = parseVersion(String(npmVersion || '').trim());
  if (!found) return false;
  return compareVersions(found, parseVersion(TRUSTED_PUBLISHING_NPM)) >= 0;
}

/** The plan as `key=value` lines, the form `$GITHUB_OUTPUT` takes. */
function outputLines(plan) {
  return [
    `version=${plan.version}`,
    `prerelease=${plan.prerelease}`,
    `dist_tag=${plan.distTag}`,
    `major_tag=${plan.majorTag || ''}`,
  ].join('\n');
}

module.exports = {
  PlanError,
  TRUSTED_PUBLISHING_NPM,
  compareVersions,
  distTagFor,
  majorTagFor,
  npmCanPublishTrusted,
  outputLines,
  parseVersion,
  planRelease,
};

function fail(message) {
  process.stderr.write(`release-plan: ${message}\n`);
  process.exit(1);
}

function main(argv) {
  if (argv[0] === '--npm-version') {
    if (!npmCanPublishTrusted(argv[1])) {
      fail(
        `npm ${argv[1] || '(none)'} cannot publish through a trusted ` +
          `publisher, which takes npm ${TRUSTED_PUBLISHING_NPM} or later. ` +
          'Raise the Node.js version the release workflow sets up.',
      );
    }
    return;
  }

  const [tag, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i += 2) flags[rest[i]] = rest[i + 1];
  const known = ['--on-main', '--tag-commit', '--run-commit'];
  if (
    !tag ||
    !['true', 'false'].includes(flags['--on-main']) ||
    Object.entries(flags).some(
      ([flag, value]) => !known.includes(flag) || value === undefined,
    )
  ) {
    fail(
      'call this as `git tag --list | node scripts/release-plan.js <tag> ' +
        '--on-main true|false`, or with `--npm-version <version>`.',
    );
  }
  const packageVersion = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'),
  ).version;
  const tags = fs
    .readFileSync(0, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  try {
    const plan = planRelease({
      tag,
      packageVersion,
      tags,
      onMain: flags['--on-main'] === 'true',
      tagCommit: flags['--tag-commit'],
      runCommit: flags['--run-commit'],
    });
    process.stdout.write(`${outputLines(plan)}\n`);
  } catch (error) {
    if (error instanceof PlanError) fail(error.message);
    throw error;
  }
}

if (require.main === module) main(process.argv.slice(2));
