const fs = require('fs');
const path = require('path');

/**
 * What a release tag asks the release workflow to do: which npm dist-tag the
 * version is published under, whether its GitHub release is a prerelease or the
 * Latest one, whether the starter follows, and whether the moving major tag
 * (`v2`) should. Every decision of `.github/workflows/release.yml` and of
 * `release-extension.yml` that depends on the version is made here, so it is
 * tested here rather than written as shell in the workflow.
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
 * - Which version is the newest is read from the repository's tags, so a run
 *   whose list does not name its own tag is refused: an empty list would make
 *   every version the newest.
 * - A stable version with a newer one already tagged, 2.0.5 after 2.1.0, is
 *   published under a dist-tag of its own, `release-2.0.5`: npm publishes
 *   nothing without a dist-tag, and `latest` would send every new install back.
 *   Its GitHub release is not the Latest one and the starter is left alone. The
 *   whole version is in the name, so no later patch moves it. npm refuses a
 *   dist-tag that reads as a version range, which is why it opens with a word.
 * - A prerelease (`2.0.0-beta.1`) is published under its first identifier
 *   (`beta`), and is cut from `develop` or anywhere else. The identifier has
 *   to be letters, and not `latest`: npm refuses a dist-tag that reads as a
 *   version range, and `2.0.0-1` would offer it `1`. `vx` is letters and a
 *   range all the same, and refused here too.
 * - A prerelease with a newer version of any kind already tagged, 2.0.0-rc.1
 *   after 2.0.0-rc.2, is published under `release-2.0.0-rc.1` for the same
 *   reason as an older stable version: `rc` would go back to it.
 * - The starter follows a prerelease too, on a branch of its own, but not one
 *   that has been overtaken like that.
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
 * `dist_tag`, `latest`, `starter`, `latest_notice` and `latest_notice_on_npm`,
 * which are what the run says about `latest` at its end, the second when it
 * found the version on npm and published nothing, and `major_tag`, which is
 * empty when the major tag stays where it is. Refusals go to stderr with exit
 * status 1. The workflow also passes `--tag-commit` and `--run-commit`, the
 * commit the tag names and the one the run was started from; without the two,
 * as above, there is no run to check.
 *
 *     node scripts/release-plan.js --npm-version 11.6.0
 *
 * exits 1, saying why, when that npm cannot publish through trusted
 * publishing.
 *
 *     node scripts/release-plan.js --extension extension-v2.1.0 \
 *       --on-main true --tag-commit <sha> --run-commit <sha>
 *
 * is the plan of a tag of the VS Code extension, for `release-extension.yml`.
 * It is a mode here because the rules are the ones above: the tag names the
 * version in `vscode/package.json`, its run was started from it, and its
 * commit is on `main`. What is the extension's own is that a prerelease is
 * refused, because the Visual Studio Marketplace takes none. It prints
 * `version=`, and a refusal is an `::error` line, which GitHub shows on the
 * run.
 */

const ROOT = path.join(__dirname, '..');

/**
 * One identifier of a prerelease, by the semver specification: a number
 * without leading zeros, or anything of letters, digits and hyphens that is
 * not a number (`beta`, `01a`, `x-1`).
 */
const IDENTIFIER = '(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)';

/**
 * `MAJOR.MINOR.PATCH`, with an optional prerelease. The specification also
 * allows build metadata (`2.0.0+5`), which is refused: npm drops it, and
 * publishes 2.0.0.
 */
const VERSION = new RegExp(
  '^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)' +
    `(?:-(${IDENTIFIER}(?:\\.${IDENTIFIER})*))?$`,
);

/** The npm release that first publishes through an OIDC trusted publisher. */
const TRUSTED_PUBLISHING_NPM = '11.5.1';

/** The first major whose workflow callers run this repository's at `@vN`. */
const FIRST_MOVING_MAJOR = 2;

/** The first major that is an npm package: 1.x was a repository to copy. */
const FIRST_PUBLISHED_MAJOR = 2;

/**
 * The words that npm reads as a version range: `x`, which stands for any
 * number, and the `v`s a range may have in front of it. `npm publish` and `npm
 * dist-tag add` refuse a dist-tag for which `semver.validRange` has an answer
 * (`lib/commands/publish.js` and `dist-tag.js` of npm 11), and the GitHub
 * release would be out by then. The test asks semver about every word of two
 * and three letters.
 */
const RANGE_WORD = /^v*x$/;

class PlanError extends Error {}

/**
 * A version taken apart, or null when it is not one: `prerelease` is the
 * list of dot-separated identifiers, empty for a stable version.
 *
 * Strict, because npm is not. `npm version 2.0.0-beta.01` and a publish of
 * that version both make it 2.0.0-beta.1, so the tag would name a version that
 * never exists. npm also refuses a major, minor or patch number past
 * 9007199254740991, the last whole number JavaScript counts to, which the
 * specification does not; it is refused here too.
 */
function parseVersion(text) {
  const match = VERSION.exec(typeof text === 'string' ? text : '');
  if (!match) return null;
  const [major, minor, patch] = match.slice(1, 4).map(Number);
  if (![major, minor, patch].every(Number.isSafeInteger)) return null;
  return {
    major,
    minor,
    patch,
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

/**
 * Which of two parsed versions comes first, by semver precedence: negative
 * when `a` is older, positive when it is newer, zero when they are equal. A
 * prerelease is older than its own stable version; identifiers compare one by
 * one, numbers numerically and below any word, words in ASCII order, and a
 * shorter list that agrees so far is the older. A number in a prerelease has
 * no bound, so two of them compare as text: without leading zeros the longer
 * one is the larger.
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
    if (xn && yn && x[i].length !== y[i].length) {
      return x[i].length - y[i].length;
    }
    if (xn !== yn) return xn ? -1 : 1;
    return x[i] < y[i] ? -1 : 1;
  }
  return x.length - y.length;
}

/**
 * The version tags among `tags`, oldest first, each with its version as text
 * and taken apart. Other tags (`v2`, `extension-v1.10.0`) are left out.
 */
function versionsOf(tags) {
  return tags
    .map((tag) => ({
      version: tag.slice(1),
      parsed: /^v/.test(tag) ? parseVersion(tag.slice(1)) : null,
    }))
    .filter(({ parsed }) => parsed)
    .sort((a, b) => compareVersions(a.parsed, b.parsed));
}

/** The newest stable version among `tags`, as text, or null. */
function newestStable(tags) {
  const stable = versionsOf(tags).filter(
    ({ parsed }) => parsed.prerelease.length === 0,
  );
  return stable.length > 0 ? stable.at(-1).version : null;
}

/** Whether version `a` is older than `b`, both as text. */
function isOlder(a, b) {
  return compareVersions(parseVersion(a), parseVersion(b)) < 0;
}

/**
 * The newest version among `tags` that has overtaken this one, as text, or
 * null. For a stable version only a stable one counts, since a prerelease of
 * the next takes nothing from it; for a prerelease any newer version does.
 */
function overtakenBy(version, tags) {
  const newest =
    parseVersion(version).prerelease.length === 0
      ? newestStable(tags)
      : (versionsOf(tags).at(-1)?.version ?? null);
  return newest && isOlder(version, newest) ? newest : null;
}

/**
 * The dist-tag a version is published under: `latest` for a stable version and
 * the first prerelease identifier for a prerelease, or one of its own,
 * `release-<version>`, when a newer version among `tags` has overtaken it.
 *
 * @throws {PlanError} for a prerelease identifier npm would refuse or that
 *   would overwrite `latest`.
 */
function distTagFor(version, tags = []) {
  const parsed = parseVersion(version);
  if (!parsed) {
    throw new PlanError(
      `${JSON.stringify(version)} is not MAJOR.MINOR.PATCH with an optional ` +
        'prerelease, as in 2.1.0 or 2.0.0-beta.1',
    );
  }
  const ownTag = overtakenBy(version, tags) && `release-${version}`;
  if (parsed.prerelease.length === 0) return ownTag || 'latest';
  const [identifier] = parsed.prerelease;
  if (RANGE_WORD.test(identifier)) {
    throw new PlanError(
      `${version} would be published under the dist-tag ` +
        `${JSON.stringify(identifier)}, and npm reads ` +
        `${JSON.stringify(identifier)} as a version range, which it refuses ` +
        'as a dist-tag. Use alpha, beta or rc, as in 2.0.0-beta.1 or ' +
        '2.0.0-rc.1.',
    );
  }
  if (!/^[a-z]{2,}$/.test(identifier) || identifier === 'latest') {
    throw new PlanError(
      `${version} would be published under the dist-tag ` +
        `${JSON.stringify(identifier)}. A prerelease starts with a word of ` +
        'two or more lowercase letters, other than "latest", as in ' +
        '2.0.0-beta.1 or 2.0.0-rc.1.',
    );
  }
  return ownTag || identifier;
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

  const sameMajor = versionsOf(tags)
    .map((other) => other.parsed)
    .filter((other) => other.major === parsed.major)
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
 * What the run says about `latest` at its end: a title and a sentence, for a
 * `::notice`. The one case that leaves the owner something to do is a
 * prerelease while no stable version is on npm. `npm install coursewright` then
 * installs whatever prerelease `latest` is on, and the publish cannot move it:
 * `npm publish` sets one dist-tag, and setting a second one from the workflow
 * takes a permission its trusted publisher is not given.
 *
 * There are two of each, and the `publish` job says one: `onNpm` is for a run
 * that found the version on npm and published nothing, a re-run after a later
 * job failed or a manual run for an old tag. Such a version keeps the
 * dist-tags it has, so that notice names none it "goes out under", and says
 * how to see where they are.
 */
function latestNotice({
  version,
  prerelease,
  distTag,
  latest,
  tags,
  onNpm = false,
}) {
  const stable = newestStable(tags);
  const had =
    `npm already had ${version}, so nothing was published and its dist-tags ` +
    'are what they were. ';
  const installs = `npm install coursewright@${version} installs it.`;
  if (latest) {
    if (onNpm) {
      return {
        title: `Check that latest is on ${version}`,
        text:
          `${had}${version} is the newest stable version: npm view ` +
          'coursewright dist-tags shows whether latest is on it, and if it ' +
          `is not, run: npm dist-tag add coursewright@${version} latest. The ` +
          'Latest mark on GitHub and the default branch of the starter go to ' +
          'it as in any run.',
      };
    }
    return {
      title: `latest goes to ${version}`,
      text:
        `${version} is the newest stable version, so it takes latest on npm, ` +
        'the Latest mark on GitHub and the default branch of the starter.',
    };
  }
  if (!prerelease) {
    return {
      title: `latest stays on ${stable}`,
      text: onNpm
        ? `${had}${version} is older than ${stable}: its GitHub release is ` +
          `not marked Latest, and the starter is left alone. ${installs}`
        : `${version} is older than ${stable}: it goes out under the ` +
          `dist-tag ${distTag}, its GitHub release is not marked Latest, and ` +
          `the starter is left alone. ${installs}`,
    };
  }
  const newer = overtakenBy(version, tags);
  const overtaken =
    newer &&
    (onNpm
      ? `${had}${newer} is tagged, which is newer than ${version}, so the ` +
        `starter is left alone. ${installs}`
      : `${newer} is tagged, which is newer than ${version}. So ${version} ` +
        `takes the dist-tag ${distTag}, ` +
        `${parseVersion(version).prerelease[0]} stays where it is, and the ` +
        `starter is left alone. ${installs}`);
  const published = tags.filter(
    (tag) => (parseVersion(tag.slice(1)) || {}).major >= FIRST_PUBLISHED_MAJOR,
  );
  if (newestStable(published)) {
    return {
      title: `latest stays on ${stable}`,
      text:
        overtaken ||
        (onNpm
          ? `${had}${version} is a prerelease: npm view coursewright ` +
            `dist-tags shows whether ${distTag} is on it.`
          : `${version} is a prerelease, under the dist-tag ${distTag}.`),
    };
  }
  if (overtaken) return { title: 'Leave latest alone', text: overtaken };
  if (onNpm) {
    return {
      title: `Check that latest is on ${version}`,
      text:
        `${had}No stable version is on npm yet, so latest is on a ` +
        'prerelease: npm view coursewright dist-tags shows which. If it is ' +
        `not ${version}, run: npm dist-tag add coursewright@${version} ` +
        'latest. See docs/contributing.md#a-prerelease.',
    };
  }
  return {
    title: `Move latest to ${version}`,
    text:
      'No stable version is on npm yet, so latest stays on an older ' +
      'prerelease until you move it. Once npm serves the version, run: npm ' +
      `dist-tag add coursewright@${version} latest. See ` +
      'docs/contributing.md#a-prerelease.',
  };
}

/**
 * Holds a run to the tag it publishes: the commit it was started from is the
 * one the tag names. Both are empty when git does not know them, which is
 * refused as well.
 *
 * @param {object} input
 * @param {string} input.tag
 * @param {string} input.tagCommit
 * @param {string} input.runCommit
 * @param {string} [input.workflow] - The workflow file, for the way on.
 * @throws {PlanError} for a run started from anything else.
 */
function holdToTag({ tag, tagCommit, runCommit, workflow = 'release.yml' }) {
  if (tagCommit && tagCommit === runCommit) return;
  throw new PlanError(
    `this run was started from ${runCommit || 'an unknown commit'}, and ` +
      `${tag} is ${tagCommit || 'an unknown commit'}. A release runs the ` +
      'workflow of its own tag: choose the tag under "Use workflow from" ' +
      'as well as typing it, or run ' +
      `\`gh workflow run ${workflow} --ref ${tag} -f tag=${tag}\`.`,
  );
}

/**
 * The whole plan for a release tag.
 *
 * @param {object} input
 * @param {string} input.tag - The tag being released, `v2.0.0`.
 * @param {string} input.packageVersion - `version` in `package.json` at it.
 * @param {string[]} input.tags - Every tag in the repository, the released
 *   one included once it exists.
 * @param {boolean} input.onMain - Whether the tag's commit is on `main`.
 * @param {string} [input.tagCommit] - The commit the tag names.
 * @param {string} [input.runCommit] - The commit the run was started from,
 *   empty when git does not know it. Both are left out outside a workflow.
 * @returns {{version: string, prerelease: boolean, distTag: string,
 *   latest: boolean, starter: boolean, majorTag: string|null,
 *   notice: {title: string, text: string}}} `latest` is whether the version
 *   takes that dist-tag and the Latest mark, `starter` whether the starter
 *   repository is rebuilt from it.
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
  if (tagCommit !== undefined || runCommit !== undefined) {
    holdToTag({ tag, tagCommit, runCommit });
  }
  // In a run the list is the repository's own, so it names the tag. One that
  // does not was cut off or never read, and it would say that no version is
  // newer: the answer that gives `latest` away.
  if (tagCommit !== undefined && !tags.includes(tag)) {
    throw new PlanError(
      `the list of tags does not name ${tag} itself, so it is not the ` +
        'whole list of this repository and cannot say which version is the ' +
        'newest. Nothing was decided from it: re-run the job.',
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
  const distTag = distTagFor(version, tags);
  const prerelease = parseVersion(version).prerelease.length > 0;
  const latest = distTag === 'latest';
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
    latest,
    // `next` would go back for a prerelease that a later version has passed.
    starter: !overtakenBy(version, tags),
    majorTag: majorTagFor(version, tags),
    notice: latestNotice({ version, prerelease, distTag, latest, tags }),
    noticeOnNpm: latestNotice({
      version,
      prerelease,
      distTag,
      latest,
      tags,
      onNpm: true,
    }),
  };
}

/**
 * The plan for a tag of the VS Code extension.
 *
 * @param {object} input
 * @param {string} input.tag - The tag being released, `extension-v2.1.0`.
 * @param {string} input.extensionVersion - `version` in `vscode/package.json`
 *   at it.
 * @param {boolean} input.onMain - Whether the tag's commit is on `main`.
 * @param {string} input.tagCommit - The commit the tag names.
 * @param {string} input.runCommit - The commit the run was started from, empty
 *   when git does not know it.
 * @returns {{version: string}}
 * @throws {PlanError} for a release the workflow must not publish.
 */
function planExtension({
  tag,
  extensionVersion,
  onMain,
  tagCommit,
  runCommit,
}) {
  const [, version] = /^extension-v([^]*)$/.exec(tag || '') || [];
  const parsed = parseVersion(version);
  if (!parsed) {
    throw new PlanError(
      `${tag} is not an extension tag. Extension tags are ` +
        'extension-v<version>, as in extension-v1.10.0.',
    );
  }
  holdToTag({ tag, tagCommit, runCommit, workflow: 'release-extension.yml' });
  if (parsed.prerelease.length > 0) {
    throw new PlanError(
      `${tag} is a prerelease. The Visual Studio Marketplace refuses ` +
        'prerelease versions, so a prerelease of the extension is never ' +
        "published there: release.yml attaches it to the prerelease's GitHub " +
        'release instead.',
    );
  }
  if (version !== extensionVersion) {
    throw new PlanError(
      `${tag} names version ${version}, but vscode/package.json at that tag ` +
        `says ${extensionVersion}. Tag the commit that bumped the extension, ` +
        'or bump it and tag again.',
    );
  }
  if (!onMain) {
    throw new PlanError(
      `${tag} names a commit that is not on main. The extension is released ` +
        'from main, on the commit of a stable release. See ' +
        'docs/contributing.md#releasing-the-extension.',
    );
  }
  return { version };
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
    `latest=${plan.latest}`,
    `starter=${plan.starter}`,
    `latest_notice=title=${plan.notice.title}::${plan.notice.text}`,
    `latest_notice_on_npm=title=${plan.noticeOnNpm.title}::${plan.noticeOnNpm.text}`,
    `major_tag=${plan.majorTag || ''}`,
  ].join('\n');
}

module.exports = {
  PlanError,
  TRUSTED_PUBLISHING_NPM,
  compareVersions,
  distTagFor,
  holdToTag,
  majorTagFor,
  npmCanPublishTrusted,
  outputLines,
  parseVersion,
  planExtension,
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

  if (argv[0] === '--extension') {
    const refuse = (message) => {
      process.stderr.write(`::error::${message}\n`);
      process.exit(1);
    };
    const flags = {};
    for (let i = 2; i < argv.length; i += 2) flags[argv[i]] = argv[i + 1];
    const names = ['--on-main', '--tag-commit', '--run-commit'];
    if (
      argv[1] === undefined ||
      !['true', 'false'].includes(flags['--on-main']) ||
      names.some((name) => flags[name] === undefined) ||
      Object.keys(flags).some((flag) => !names.includes(flag))
    ) {
      refuse(
        'call this as `node scripts/release-plan.js --extension <tag> ' +
          '--on-main true|false --tag-commit <sha> --run-commit <sha>`.',
      );
    }
    try {
      const { version } = planExtension({
        tag: argv[1],
        extensionVersion: JSON.parse(
          fs.readFileSync(path.join(ROOT, 'vscode', 'package.json'), 'utf8'),
        ).version,
        onMain: flags['--on-main'] === 'true',
        tagCommit: flags['--tag-commit'],
        runCommit: flags['--run-commit'],
      });
      process.stdout.write(`version=${version}\n`);
    } catch (error) {
      if (error instanceof PlanError) refuse(error.message);
      throw error;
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
