const fs = require('fs');

/**
 * Whether the commit of a release has green checks, for the `plan` job of
 * `.github/workflows/release.yml`. The job asks GitHub for the workflow runs
 * of the tagged commit and hands the answer over; the decision is made here,
 * so that it is tested here.
 *
 * The checks of a commit are the two workflows in `CHECKS`. Their runs count
 * whatever started them: the push of the branch, the tag's own push, or a
 * person. A pull request's run does not, because it tests the merge with the
 * base branch and not the commit.
 *
 * - A run is read by its newest attempt and by its own conclusion, so a re-run
 *   that turned a red run green is green, and a skipped job in a green run
 *   does not matter.
 * - Any run that ended in something other than success refuses the release, a
 *   cancelled and a skipped one included: neither says that the commit is
 *   good. Re-running it is what clears it.
 * - A workflow with a green run is done. Another run of it on the same commit
 *   may still be going: the push of the tag starts one of its own, the same
 *   tests on the same commit that the release procedure has already seen pass
 *   on `develop`.
 * - A workflow with no verdict yet is waited for, up to `BOUND_MINUTES`.
 * - A workflow with no run at all gets `GRACE_MINUTES`, since the tag's own
 *   push starts the checks in the same second as the release and GitHub may
 *   not list them yet. After that they never ran.
 *
 * Node built-ins only: the job runs this before anything is installed.
 *
 *     gh api --paginate --slurp \
 *       "repos/<owner>/<repo>/actions/runs?head_sha=<sha>&per_page=100" |
 *       node scripts/release-checks.js --tag v2.1.0 --commit <sha> --waited 0
 *
 * exits 0 when the release may go on, 75 when it is worth asking again, and 1
 * when it is refused, with an `::error` line that GitHub shows on the run.
 * `--waited` is in seconds. Nothing on stdin is an answer GitHub did not give,
 * which is asked for again. The extension's release workflow asks the same of
 * its tag, and adds `--workflow release-extension.yml`, the file a refusal
 * tells the owner to run again.
 */

/** The workflows that are the checks of a commit, by file. */
const CHECKS = [
  { path: '.github/workflows/test.yml', name: 'Checks' },
  { path: '.github/workflows/course-checks.yml', name: 'Course checks' },
];

/**
 * How long a release waits for checks that are still running. `Checks` takes
 * 35 to 40 minutes from the push to its last job, so a tag pushed together
 * with its commit needs more than that, with room for a queue.
 */
const BOUND_MINUTES = 60;

/** How long it waits for checks GitHub lists no run of. */
const GRACE_MINUTES = 3;

/** The exit status for "not yet": EX_TEMPFAIL of sysexits.h. */
const AGAIN = 75;

/** The events whose run tests something other than the commit itself. */
const OTHER_TREES = ['pull_request', 'pull_request_target'];

class ChecksError extends Error {}

/** The newest attempt of each run that is a check of the commit. */
function runsOf(check, runs, commit) {
  const newest = new Map();
  for (const run of runs) {
    // GitHub adds `@<ref>` to the path of some runs.
    const file = String(run.path || '').split('@')[0];
    if (file !== check.path || run.head_sha !== commit) continue;
    if (OTHER_TREES.includes(run.event)) continue;
    const seen = newest.get(run.id);
    if (!seen || (run.run_attempt || 1) > (seen.run_attempt || 1)) {
      newest.set(run.id, run);
    }
  }
  return [...newest.values()];
}

/** A run as a message names it. */
function describeRun(check, run) {
  return `${check.name} (${run.html_url || `run ${run.id}`})`;
}

/**
 * Whether the release may go on.
 *
 * @param {object} input
 * @param {string} input.tag - The tag being released.
 * @param {string} input.commit - The full hash of the commit it names.
 * @param {object[]|null} input.runs - The workflow runs GitHub lists for the
 *   commit, or null when it gave no answer.
 * @param {number} input.waited - Seconds since the first time it was asked.
 * @param {string} [input.workflow] - The release workflow that asks, by file.
 * @returns {{go: boolean, says: string[]}} `go` is false when it is worth
 *   asking again; `says` has a line for each workflow.
 * @throws {ChecksError} for a commit that must not be released as it is.
 */
function checksVerdict({
  tag,
  commit,
  runs,
  waited,
  workflow = 'release.yml',
}) {
  const again =
    'Nothing was published. Release the same tag again with ' +
    `\`gh workflow run ${workflow} --ref ${tag} -f tag=${tag}\` once every ` +
    'check of the commit is green.';
  const over = waited >= BOUND_MINUTES * 60;

  if (!runs) {
    if (over) {
      throw new ChecksError(
        `GitHub did not say which checks ran on ${commit}, the commit of ` +
          `${tag}, in ${BOUND_MINUTES} minutes of asking. ${again}`,
      );
    }
    return { go: false, says: ['GitHub gave no answer.'] };
  }

  const states = CHECKS.map((check) => {
    const found = runsOf(check, runs, commit);
    const done = found.filter((run) => run.status === 'completed');
    return {
      check,
      bad: done.filter((run) => run.conclusion !== 'success'),
      green: done.find((run) => run.conclusion === 'success'),
      going: found.filter((run) => run.status !== 'completed'),
    };
  });

  const bad = states.flatMap(({ check, bad }) =>
    bad.map(
      (run) =>
        `${describeRun(check, run)} ended in ${run.conclusion || 'nothing'}`,
    ),
  );
  if (bad.length > 0) {
    throw new ChecksError(
      `The checks of ${commit}, the commit of ${tag}, are not green: ` +
        `${bad.join('; ')}. Re-run it if the commit is not to blame. ${again} ` +
        'If the commit is to blame, replace the tag: see ' +
        'docs/contributing.md#when-a-release-goes-wrong.',
    );
  }

  const open = states.filter(({ green }) => !green);
  const missing = open.filter(({ going }) => going.length === 0);
  if (missing.length > 0 && waited >= GRACE_MINUTES * 60) {
    const names = missing.map(({ check }) => `${check.name} (${check.path})`);
    throw new ChecksError(
      `${names.join(' and ')} never ran on ${commit}, the commit of ${tag}. ` +
        'A push of the branch or of the tag starts it, unless the workflow ' +
        `is disabled under Actions. ${again}`,
    );
  }
  if (open.length > 0 && over) {
    const names = open.flatMap(({ check, going }) =>
      going.map((run) => describeRun(check, run)),
    );
    throw new ChecksError(
      `Still running after ${BOUND_MINUTES} minutes on ${commit}, the ` +
        `commit of ${tag}: ${names.join('; ')}. ${again}`,
    );
  }

  return {
    go: open.length === 0,
    says: states.map(({ check, green, going }) => {
      if (green) return `${describeRun(check, green)} is green.`;
      if (going.length === 0) return `${check.name} has not started.`;
      return `${describeRun(check, going[0])} is ${going[0].status}.`;
    }),
  };
}

/**
 * The runs in what GitHub answered, or null when that is no answer: one page
 * of the list, or every page in an array, as `gh api --paginate --slurp`
 * prints them. A page that is not one makes the whole answer none.
 */
function readRuns(text) {
  let answer;
  try {
    answer = JSON.parse(text);
  } catch {
    return null;
  }
  const pages = Array.isArray(answer) ? answer : [answer];
  if (pages.length === 0) return null;
  const runs = [];
  for (const page of pages) {
    if (!page || !Array.isArray(page.workflow_runs)) return null;
    runs.push(...page.workflow_runs);
  }
  return runs;
}

module.exports = {
  AGAIN,
  BOUND_MINUTES,
  CHECKS,
  ChecksError,
  GRACE_MINUTES,
  checksVerdict,
  readRuns,
};

function main(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) flags[argv[i]] = argv[i + 1];
  const waited = Number(flags['--waited']);
  if (
    !flags['--tag'] ||
    !/^[0-9a-f]{40,64}$/.test(flags['--commit'] || '') ||
    !flags['--waited'] ||
    !Number.isFinite(waited) ||
    ('--workflow' in flags &&
      !/^[\w.-]+\.ya?ml$/.test(flags['--workflow'] || ''))
  ) {
    throw new Error(
      'call this with --tag <tag> --commit <full hash> --waited <seconds>, ' +
        'and --workflow <file> for another workflow than release.yml',
    );
  }
  const { go, says } = checksVerdict({
    tag: flags['--tag'],
    commit: flags['--commit'],
    runs: readRuns(fs.readFileSync(0, 'utf8')),
    waited,
    workflow: flags['--workflow'],
  });
  process.stdout.write(`After ${waited}s: ${says.join(' ')}\n`);
  if (!go) process.exitCode = AGAIN;
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof ChecksError)) throw error;
    process.stdout.write(
      `::error title=The commit has no green checks::${error.message}\n`,
    );
    process.exitCode = 1;
  }
}
