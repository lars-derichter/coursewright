const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const { tempDir } = require('../helpers/temp-dir');
const {
  AGAIN,
  BOUND_MINUTES,
  CHECKS,
  ChecksError,
  GRACE_MINUTES,
  checksVerdict,
  readRuns,
} = require('../../scripts/release-checks.js');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'release-checks.js');
const COMMIT = 'c4804cf777eac23be9117b7c220c11ad44bbbddb';
const TAG = 'v2.0.0-rc.1';
const [TESTS, COURSE] = CHECKS.map((check) => check.path);

let id = 1000;
/** A run as GitHub lists it: green, on the commit, unless it says otherwise. */
const run = (file, overrides = {}) => {
  id += 1;
  return {
    id,
    path: file,
    head_sha: COMMIT,
    event: 'push',
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    html_url: `https://github.com/o/r/actions/runs/${id}`,
    ...overrides,
  };
};
const going = (status = 'in_progress') => ({ status, conclusion: null });
const ended = (conclusion) => ({ conclusion });

const verdict = (runs, waited = 0) =>
  checksVerdict({ tag: TAG, commit: COMMIT, runs, waited });
/** The message of a refusal, which always says the way on. */
function refusal(runs, waited = 0) {
  try {
    verdict(runs, waited);
  } catch (error) {
    assert.ok(error instanceof ChecksError, error.stack);
    assert.match(
      error.message,
      /gh workflow run release\.yml --ref v2\.0\.0-rc\.1 -f tag=v2\.0\.0-rc\.1/,
    );
    return error.message;
  }
  return assert.fail('not refused');
}

describe('the checks of a commit that is released', () => {
  it('are two workflows of this repository that a branch or a tag starts', () => {
    for (const { path: file, name } of CHECKS) {
      const parsed = yaml.load(fs.readFileSync(path.join(ROOT, file), 'utf8'));
      assert.equal(parsed.name, name);
      assert.ok('push' in parsed.on, file);
    }
  });

  it('let it go when each ended in success', () => {
    assert.equal(verdict([run(TESTS), run(COURSE)]).go, true);
  });

  it('refuse it for every other way a run can end, naming the run', () => {
    // The conclusions in GitHub's list for a check run, `success` apart, with
    // the one it gives a workflow file it could not start.
    for (const conclusion of [
      'failure',
      'cancelled',
      'timed_out',
      'action_required',
      'neutral',
      'skipped',
      'stale',
      'startup_failure',
      null,
    ]) {
      const bad = run(TESTS, ended(conclusion));
      const message = refusal([bad, run(COURSE)]);
      assert.ok(message.includes(bad.html_url), message);
      assert.match(message, /^The checks of c4804cf7/);
      assert.ok(message.includes(`ended in ${conclusion || 'nothing'}`));
    }
  });

  it('are waited for in every state before the end', () => {
    for (const status of [
      'queued',
      'in_progress',
      'waiting',
      'pending',
      'requested',
    ]) {
      const runs = [run(TESTS, going(status)), run(COURSE)];
      assert.equal(verdict(runs).go, false, status);
      assert.equal(verdict(runs, BOUND_MINUTES * 60 - 1).go, false, status);
      const message = refusal(runs, BOUND_MINUTES * 60);
      assert.match(message, /Still running after 60 minutes/);
      assert.ok(message.includes(runs[0].html_url));
    }
  });

  it('are waited for longer than they take from a push to their last job', () => {
    // A tag pushed together with its commit has no green run to go by, and
    // `Checks` takes 35 to 40 minutes on this repository: under that, the
    // release of a good commit is refused.
    assert.equal(BOUND_MINUTES, 60);
    const runs = [run(TESTS, going()), run(COURSE)];
    assert.equal(verdict(runs, 45 * 60).go, false);
  });

  it('refuse at once for a red one while the other runs', () => {
    refusal([run(TESTS, going()), run(COURSE, ended('failure'))]);
  });

  it('count the newest attempt of a run that was re-run', () => {
    const red = run(TESTS, ended('failure'));
    const green = { ...red, conclusion: 'success', run_attempt: 2 };
    // GitHub lists a run once, as its newest attempt; were it to list both,
    // the order would not matter.
    assert.equal(verdict([green, run(COURSE)]).go, true);
    assert.equal(verdict([red, green, run(COURSE)]).go, true);
    assert.equal(verdict([green, red, run(COURSE)]).go, true);
    const again = { ...red, ...going(), run_attempt: 2 };
    assert.equal(verdict([again, run(COURSE)]).go, false);
    const redAgain = { ...green, ...ended('failure'), run_attempt: 3 };
    refusal([green, redAgain, run(COURSE)]);
  });

  it('are done with one green run, while the tag starts another', () => {
    const runs = [run(TESTS), run(TESTS, going()), run(COURSE)];
    assert.equal(verdict(runs).go, true);
    assert.equal(verdict([...runs].reverse()).go, true);
  });

  it('are not green when one of two runs of a workflow is red', () => {
    const runs = [run(TESTS), run(TESTS, ended('failure')), run(COURSE)];
    refusal(runs);
    refusal([...runs].reverse());
  });

  it('do not look inside a green run, where a job may be skipped', () => {
    const jobs = [{ conclusion: 'success' }, { conclusion: 'skipped' }];
    assert.equal(verdict([run(TESTS, { jobs }), run(COURSE)]).go, true);
  });

  it('are the runs of this commit, whoever started them', () => {
    const byHand = { event: 'workflow_dispatch' };
    assert.equal(verdict([run(TESTS), run(COURSE, byHand)]).go, true);
    const elsewhere = [
      run(TESTS, { head_sha: 'f'.repeat(40) }),
      // Tests the merge with the base branch, not the commit.
      run(TESTS, { event: 'pull_request' }),
      run('.github/workflows/release.yml'),
      run('.github/workflows/site.yml', ended('failure')),
    ];
    assert.equal(verdict([...elsewhere, run(COURSE)]).go, false);
    assert.equal(verdict([...elsewhere, run(TESTS), run(COURSE)]).go, true);
  });

  it('get a moment to be listed, and then never ran', () => {
    for (const [runs, missing] of [
      [[], /Checks \(.*test\.yml\) and Course checks \(.*\) never ran/],
      [[run(COURSE)], /^Checks \(\.github\/workflows\/test\.yml\) never ran/],
      [[run(TESTS, going())], /^Course checks \(.*\) never ran/],
    ]) {
      assert.equal(verdict(runs).go, false);
      assert.equal(verdict(runs, GRACE_MINUTES * 60 - 1).go, false);
      assert.match(refusal(runs, GRACE_MINUTES * 60), missing);
    }
  });

  it('are read from every page of the list', () => {
    // `gh api --paginate --slurp` gives the pages as one array. The list is
    // newest first, so the page a single request stops at leaves out the
    // oldest runs: the red one of the branch, here.
    const red = run(TESTS, ended('failure'));
    const newer = Array.from({ length: 100 }, () => run(COURSE));
    const pages = [
      { total_count: 102, workflow_runs: [run(TESTS), ...newer.slice(1)] },
      { total_count: 102, workflow_runs: [newer[0], red] },
    ];
    const runs = readRuns(JSON.stringify(pages));
    assert.equal(runs.length, 102);
    assert.ok(refusal(runs).includes(red.html_url));
    assert.equal(verdict(readRuns(JSON.stringify(pages[0]))).go, true);
  });

  it('are asked for again when GitHub gives no answer, up to the bound', () => {
    for (const text of ['', 'not json', '{"message":"Server Error"}', 'null']) {
      assert.equal(readRuns(text), null, text);
    }
    assert.deepEqual(readRuns('{"total_count":0,"workflow_runs":[]}'), []);
    // A page that is no page makes the whole answer none: half a list could
    // hide the one red run.
    assert.equal(readRuns('[{"workflow_runs":[]},{"message":"x"}]'), null);
    assert.equal(readRuns('[]'), null);
    assert.equal(verdict(null, BOUND_MINUTES * 60 - 1).go, false);
    assert.match(refusal(null, BOUND_MINUTES * 60), /GitHub did not say/);
  });
});

describe('the script as the plan job runs it', () => {
  const script = (input, waited = '0') =>
    cp.spawnSync(
      process.execPath,
      [SCRIPT, '--tag', TAG, '--commit', COMMIT, '--waited', waited],
      { input, encoding: 'utf8' },
    );
  const answer = (...runs) => JSON.stringify({ workflow_runs: runs });

  it('says go, again or no with its exit status', () => {
    const go = script(answer(run(TESTS), run(COURSE)));
    assert.equal(go.status, 0, go.stderr);
    assert.match(go.stdout, /^After 0s: Checks \(.*\) is green\. Course/);
    assert.equal(
      script(answer(run(TESTS, going()), run(COURSE))).status,
      AGAIN,
    );
    assert.equal(script('').status, AGAIN);
    const no = script(answer(run(TESTS, ended('failure')), run(COURSE)));
    assert.equal(no.status, 1);
    assert.match(
      no.stdout,
      /^::error title=The commit has no green checks::[^\n]+\n$/,
    );
  });

  it('names the workflow to run again, the release one unless told', () => {
    const red = answer(run(TESTS, ended('failure')), run(COURSE));
    assert.match(
      script(red).stdout,
      /gh workflow run release\.yml --ref v2\.0\.0-rc\.1 -f tag=v2\.0\.0-rc\.1/,
    );
    const extension = cp.spawnSync(
      process.execPath,
      [SCRIPT, '--tag', 'extension-v2.1.0', '--commit', COMMIT]
        .concat(['--waited', '0'])
        .concat(['--workflow', 'release-extension.yml']),
      { input: red, encoding: 'utf8' },
    );
    assert.equal(extension.status, 1);
    assert.match(
      extension.stdout,
      /gh workflow run release-extension\.yml --ref extension-v2\.1\.0 -f tag=extension-v2\.1\.0/,
    );
    const odd = cp.spawnSync(
      process.execPath,
      [SCRIPT, '--tag', TAG, '--commit', COMMIT, '--waited', '0'].concat([
        '--workflow',
        'a b; rm',
      ]),
      { input: red, encoding: 'utf8' },
    );
    assert.equal(odd.status, 1);
    assert.match(odd.stderr, /--workflow/);
  });

  it('takes nothing but the three facts', () => {
    const bare = cp.spawnSync(process.execPath, [SCRIPT, '--tag', TAG], {
      input: '',
      encoding: 'utf8',
    });
    assert.equal(bare.status, 1);
    assert.match(bare.stderr, /--commit <full hash>/);
  });

  it(
    'is asked until it knows, by the step in release.yml',
    { skip: process.platform === 'win32' },
    () => {
      const { plan } = yaml.load(
        fs.readFileSync(
          path.join(ROOT, '.github', 'workflows', 'release.yml'),
          'utf8',
        ),
      ).jobs;
      const step = plan.steps.find((s) => /release-checks\.js/.test(s.run));
      const root = tempDir('cw-release-checks-');
      const bin = path.join(root, 'bin');
      fs.mkdirSync(bin);
      const fake = (name, body) =>
        fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, {
          mode: 0o755,
        });
      fake('sleep', 'exit 0');
      fake('git', `echo ${COMMIT}`);
      // The first time GitHub fails, then a check runs, then it has ended.
      const answers = [
        answer(run(TESTS, going()), run(COURSE)),
        answer(run(TESTS), run(COURSE)),
      ];
      answers.forEach((text, i) =>
        fs.writeFileSync(path.join(root, `${i + 2}.json`), text),
      );
      const calls = path.join(root, 'calls');
      fs.writeFileSync(calls, '');
      fake(
        'gh',
        `echo "$*" >> "${calls}"\nN=$(wc -l < "${calls}" | tr -d ' ')\n` +
          `cat "${root}/$N.json"`,
      );
      fs.writeFileSync(path.join(root, 'step.sh'), step.run);
      const ran = cp.spawnSync('bash', ['-e', path.join(root, 'step.sh')], {
        cwd: ROOT,
        encoding: 'utf8',
        env: {
          PATH: [bin, process.env.PATH].join(path.delimiter),
          RUNNER_TEMP: root,
          GITHUB_REPOSITORY: 'lars-derichter/coursewright',
          TAG,
        },
      });
      assert.equal(ran.status, 0, ran.stdout + ran.stderr);
      assert.deepEqual(
        fs.readFileSync(calls, 'utf8').trim().split('\n'),
        Array(3).fill(
          'api --paginate --slurp ' +
            'repos/lars-derichter/coursewright/actions/runs' +
            `?head_sha=${COMMIT}&per_page=100`,
        ),
      );
    },
  );
});
