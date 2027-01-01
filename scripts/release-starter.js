const fs = require('fs');

/**
 * What the `starter` job of `.github/workflows/release.yml` does, decided here
 * so that it is tested here: which branch of the starter repository a release
 * goes to, and how long the job waits for npm to serve the package the starter
 * installs. The workflow fetches the facts and hands them over;
 * docs/contributing.md#publishing-the-starter describes the whole.
 *
 * - A stable release goes to the default branch, which is what "Use this
 *   template" copies.
 * - A prerelease goes to the branch `next` and never to the default one, so a
 *   candidate walks the whole path and no course starts from it. That needs a
 *   default branch to leave alone: in a repository without any, the first
 *   branch pushed becomes the default, so an empty one is refused.
 * - Without the deploy key the job fails, for both. Every document sends a
 *   newcomer to the starter, and a release that ended green without it would
 *   say that it is there.
 *
 * npm takes a version at once and serves it later: "Your package is being
 * processed and may take a few minutes to become available". 2.0.0-beta.1 was
 * there 2 minutes and 39 seconds after `npm publish` was done. So the job asks
 * again, up to `REGISTRY_MINUTES`.
 *
 * The `publish` job asks the same question before it publishes, and the answer
 * is decided here as well: a run's first attempt publishes what npm does not
 * serve, and a later one waits first, up to `REPUBLISH_MINUTES`, because an
 * earlier attempt may have published minutes ago.
 *
 * Node built-ins only: the job runs this before anything is installed.
 *
 *     git ls-remote --symref <url> |
 *       node scripts/release-starter.js target --tag v2.0.0 --prerelease false \
 *         --has-key true --asked true
 *
 * prints `branch=<name>` for `$GITHUB_OUTPUT`, or an `::error` line, which
 * GitHub shows on the run, with exit status 1. `--asked false` says that git
 * could not read the repository.
 *
 *     node scripts/release-starter.js registry --version 2.0.0 \
 *       --found "$(npm view coursewright@2.0.0 version)" --waited 40
 *
 * exits 0 when the version is there, 75 when it is worth asking again, and 1,
 * with an `::error` line, when the wait is over. `--waited` is in seconds.
 *
 *     node scripts/release-starter.js published --version 2.0.0 \
 *       --found "$(npm view coursewright@2.0.0 version)" --waited 0 \
 *       --event "$GITHUB_EVENT_NAME" --attempt "$GITHUB_RUN_ATTEMPT"
 *
 * prints `published=yes`, under a `::notice` line, or `published=no`, for
 * `$GITHUB_OUTPUT`, and exits 75 when it is worth asking again.
 */

/** The repository the job pushes to. */
const REPOSITORY = 'lars-derichter/coursewright-starter';

/** The branch a prerelease of the starter goes to. */
const NEXT = 'next';

/** The default branch of a repository that has none yet. */
const FIRST_BRANCH = 'main';

/** How long the job waits for npm to serve the version. */
const REGISTRY_MINUTES = 15;

/**
 * How long a later attempt of the `publish` job waits for a version an earlier
 * one may have sent. npm served 2.0.0-beta.1 after 2 minutes and 39 seconds.
 */
const REPUBLISH_MINUTES = 5;

/** The exit status for "not yet": EX_TEMPFAIL of sysexits.h. */
const AGAIN = 75;

const SETUP = 'docs/contributing.md#publishing-the-starter';

class StarterError extends Error {
  constructor(title, message) {
    super(message);
    this.title = title;
  }
}

/**
 * The branches a repository has and its default one, from what
 * `git ls-remote --symref` prints. An empty repository prints nothing.
 */
function readRefs(text) {
  const branches = [];
  let defaultBranch = null;
  for (const line of text.split('\n')) {
    const symref = /^ref: refs\/heads\/(\S+)\tHEAD$/.exec(line);
    if (symref) [, defaultBranch] = symref;
    const branch = /^[0-9a-f]{40,64}\trefs\/heads\/(\S+)$/.exec(line);
    if (branch) branches.push(branch[1]);
  }
  return {
    branches,
    defaultBranch: branches.includes(defaultBranch) ? defaultBranch : null,
  };
}

/**
 * The branch this release of the starter goes to.
 *
 * @param {object} input
 * @param {string} input.tag - The release tag, for the messages.
 * @param {boolean} input.prerelease
 * @param {boolean} input.hasKey - Whether the deploy key is set.
 * @param {{branches: string[], defaultBranch: string|null}|null} input.refs -
 *   What the repository holds, or null when it could not be asked.
 * @returns {string}
 * @throws {StarterError} when the job must push nothing.
 */
function starterBranch({ tag, prerelease, hasKey, refs }) {
  if (!hasKey) {
    throw new StarterError(
      'Starter not published',
      `The secret STARTER_DEPLOY_KEY is not set, so ${REPOSITORY} was not ` +
        `updated for ${tag}. The package is on npm. Set the repository and ` +
        `its key up as ${SETUP} says, with the key in the environment ` +
        '"starter", then re-run this job ("Re-run failed jobs"): that ' +
        'finishes the release.',
    );
  }
  if (!refs) {
    throw new StarterError(
      'Starter repository not found',
      `${REPOSITORY} could not be read, so it was not updated for ${tag}: it ` +
        'does not exist, it is not public, or GitHub did not answer. The ' +
        `package is on npm. ${SETUP} says how the repository is set up; ` +
        're-run this job once it is there.',
    );
  }
  const { branches, defaultBranch } = refs;
  if (!prerelease) {
    if (defaultBranch) return defaultBranch;
    if (branches.length === 0) return FIRST_BRANCH;
    throw new StarterError(
      'Starter without a default branch',
      `${REPOSITORY} has branches (${branches.join(', ')}) and none of them ` +
        'is its default, which is where a stable release goes. Choose one ' +
        'under Settings, then re-run this job.',
    );
  }
  if (branches.length === 0) {
    throw new StarterError(
      'Starter repository is empty',
      `${REPOSITORY} has no branch yet, and the first one pushed becomes the ` +
        `default, which "Use this template" copies: a prerelease such as ` +
        `${tag} must not. Make a first commit there, as ${SETUP} says, then ` +
        're-run this job.',
    );
  }
  if (!defaultBranch || defaultBranch === NEXT) {
    throw new StarterError(
      `Starter repository starts at ${NEXT}`,
      `${REPOSITORY} has ${defaultBranch ? `"${NEXT}"` : 'nothing'} as its ` +
        `default branch, and a prerelease such as ${tag} goes to "${NEXT}", ` +
        'which no course should start from. Make another branch the default ' +
        'under Settings, then re-run this job.',
    );
  }
  return NEXT;
}

/**
 * Whether npm serves the version: 'go', or 'wait' to ask again.
 *
 * @param {object} input
 * @param {string} input.version - The version this release published.
 * @param {string} input.found - What `npm view` printed, empty for none.
 * @param {number} input.waited - Seconds since the job first asked.
 * @throws {StarterError} when the wait is over.
 */
function registryVerdict({ version, found, waited }) {
  if (found.trim() === version) return 'go';
  if (waited < REGISTRY_MINUTES * 60) return 'wait';
  throw new StarterError(
    'Package not on npm',
    `npm does not serve coursewright@${version} after ${REGISTRY_MINUTES} ` +
      'minutes, and the starter installs it from there. When ' +
      `"npm view coursewright@${version} version" prints it, re-run this ` +
      'job; when it never does, publish the package first.',
  );
}

/**
 * Whether the `publish` job still has to publish: 'published' when npm serves
 * the version, 'publish' when it does not, 'wait' to ask again.
 *
 * npm refuses a version it has, for good, and it has a version some minutes
 * before it serves it. So "npm does not serve it" means "nobody published it"
 * only in the first attempt of the run the tag's push started. A re-run, or a
 * manual run for the tag, may come right after an attempt that published and
 * then failed or was cancelled: it asks until the version shows or the bound
 * is reached, and publishes then, which is the case in which the earlier
 * attempt never got that far.
 *
 * @param {object} input
 * @param {string} input.version
 * @param {string} input.found - What `npm view` printed, empty for none.
 * @param {number} input.waited - Seconds since the job first asked.
 * @param {string} input.event - `GITHUB_EVENT_NAME`: `push` for a tag.
 * @param {string} input.attempt - `GITHUB_RUN_ATTEMPT`: `1` for the first.
 */
function publishVerdict({ version, found, waited, event, attempt }) {
  if (found.trim() === version) return 'published';
  if (event === 'push' && attempt === '1') return 'publish';
  return waited < REPUBLISH_MINUTES * 60 ? 'wait' : 'publish';
}

module.exports = {
  AGAIN,
  NEXT,
  REGISTRY_MINUTES,
  REPOSITORY,
  REPUBLISH_MINUTES,
  StarterError,
  publishVerdict,
  readRefs,
  registryVerdict,
  starterBranch,
};

/** `--name value` pairs, every one of `names` required. */
function readFlags(argv, names) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) {
    flags[argv[i].replace(/^--/, '')] = argv[i + 1];
  }
  for (const name of names) {
    if (flags[name] === undefined) throw new Error(`--${name} is required`);
  }
  return flags;
}

function main([command, ...argv]) {
  if (command === 'target') {
    const flags = readFlags(argv, ['tag', 'prerelease', 'has-key', 'asked']);
    const branch = starterBranch({
      tag: flags.tag,
      // A prerelease unless the plan says otherwise: a slip sends a stable
      // release to `next`, and never a prerelease to the default branch.
      prerelease: flags.prerelease !== 'false',
      hasKey: flags['has-key'] === 'true',
      refs:
        flags.asked === 'true' ? readRefs(fs.readFileSync(0, 'utf8')) : null,
    });
    process.stdout.write(`branch=${branch}\n`);
  } else if (command === 'registry') {
    const flags = readFlags(argv, ['version', 'found', 'waited']);
    const waited = Number(flags.waited);
    if (!Number.isFinite(waited)) throw new Error('--waited takes seconds');
    const { version, found } = flags;
    if (registryVerdict({ version, found, waited }) === 'wait') {
      process.stdout.write(
        `npm does not serve coursewright@${version} yet (${waited}s).\n`,
      );
      process.exitCode = AGAIN;
    }
  } else if (command === 'published') {
    const names = ['version', 'found', 'waited', 'event', 'attempt'];
    const { version, found, event, attempt, ...flags } = readFlags(argv, names);
    const waited = Number(flags.waited);
    if (!Number.isFinite(waited)) throw new Error('--waited takes seconds');
    const verdict = publishVerdict({ version, found, waited, event, attempt });
    if (verdict === 'wait') {
      process.stdout.write(
        `npm does not serve coursewright@${version} (${waited}s). This is ` +
          `${event === 'push' ? `attempt ${attempt}` : 'a manual run'}, so ` +
          'an earlier one may have published it: asking again, for up to ' +
          `${REPUBLISH_MINUTES} minutes, before publishing.\n`,
      );
      process.exitCode = AGAIN;
    } else if (verdict === 'published') {
      process.stdout.write(
        `::notice title=Already on npm::coursewright@${version} is already ` +
          'on the npm registry; nothing was published.\npublished=yes\n',
      );
    } else {
      process.stdout.write('published=no\n');
    }
  } else {
    throw new Error('call this with `target`, `registry` or `published`');
  }
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof StarterError)) throw error;
    process.stdout.write(`::error title=${error.title}::${error.message}\n`);
    process.exitCode = 1;
  }
}
