const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const { gitInit } = require('../helpers/git-init');
const { tempDir } = require('../helpers/temp-dir');
const {
  AGAIN,
  REGISTRY_MINUTES,
  REPOSITORY,
  REPUBLISH_MINUTES,
  StarterError,
  publishVerdict,
  readRefs,
  registryVerdict,
  starterBranch,
} = require('../../scripts/release-starter.js');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'release-starter.js');
const SHA = '29ab26242d7a920a141d2f8d45a4f11e0b699cac';

/** What `git ls-remote --symref` prints for these branches. */
function lsRemote(defaultBranch, branches) {
  return [
    `ref: refs/heads/${defaultBranch}\tHEAD`,
    `${SHA}\tHEAD`,
    ...branches.map((branch) => `${SHA}\trefs/heads/${branch}`),
    `${SHA}\trefs/tags/main`,
    '',
  ].join('\n');
}

describe('the branches of the starter repository', () => {
  it('are read from git ls-remote, the default one apart', () => {
    assert.deepEqual(readRefs(lsRemote('main', ['main', 'next'])), {
      branches: ['main', 'next'],
      defaultBranch: 'main',
    });
  });

  it('are none in an empty repository, whatever its HEAD names', () => {
    const none = { branches: [], defaultBranch: null };
    assert.deepEqual(readRefs(''), none);
    assert.deepEqual(readRefs('ref: refs/heads/main\tHEAD\n'), none);
  });
});

describe('where a release of the starter goes', () => {
  const refs = readRefs(lsRemote('main', ['main']));
  const branch = (overrides) =>
    starterBranch({
      tag: 'v2.0.0',
      prerelease: false,
      hasKey: true,
      refs,
      ...overrides,
    });
  const candidate = { tag: 'v2.0.0-rc.1', prerelease: true };

  it('is the default branch for a stable release, whatever its name', () => {
    assert.equal(branch(), 'main');
    const trunk = readRefs(lsRemote('trunk', ['main', 'next', 'trunk']));
    assert.equal(branch({ refs: trunk }), 'trunk');
  });

  it('is the first branch of an empty repository for a stable release', () => {
    assert.equal(branch({ refs: readRefs('') }), 'main');
  });

  it('is next for a prerelease, never the default branch', () => {
    assert.equal(branch(candidate), 'next');
    assert.equal(
      branch({
        ...candidate,
        refs: readRefs(lsRemote('main', ['main', 'next'])),
      }),
      'next',
    );
  });

  it('is nowhere for a prerelease that would become the default branch', () => {
    // The first branch pushed to an empty repository becomes its default, and
    // "Use this template" copies that one.
    for (const text of ['', lsRemote('next', ['next'])]) {
      assert.throws(
        () => branch({ ...candidate, refs: readRefs(text) }),
        (error) =>
          error instanceof StarterError &&
          /re-run this\s+job/.test(error.message) &&
          error.message.includes(candidate.tag),
        text,
      );
    }
  });

  it('is nowhere without the key, for a stable release and a prerelease', () => {
    for (const release of [{}, candidate]) {
      assert.throws(
        () => branch({ ...release, hasKey: false, refs: null }),
        (error) =>
          error instanceof StarterError &&
          /STARTER_DEPLOY_KEY is not set/.test(error.message) &&
          // Where it goes, which is true of a repository secret as well.
          /in the environment "starter"/.test(error.message) &&
          !/repository secret/.test(error.message) &&
          /The package is on npm/.test(error.message) &&
          /docs\/contributing\.md#publishing-the-starter/.test(error.message) &&
          /re-run this job .*finishes the release/.test(error.message),
      );
    }
  });

  it('is nowhere when the repository cannot be read', () => {
    assert.throws(
      () => branch({ refs: null }),
      (error) =>
        error instanceof StarterError && error.message.includes(REPOSITORY),
    );
  });

  it('is nowhere for a stable release with branches and no default one', () => {
    assert.throws(
      () => branch({ refs: { branches: ['next'], defaultBranch: null } }),
      StarterError,
    );
  });
});

describe('the wait for npm', () => {
  const bound = REGISTRY_MINUTES * 60;
  const ask = (found, waited) =>
    registryVerdict({ version: '2.0.0-rc.1', found, waited });

  it('ends when npm serves the version', () => {
    assert.equal(ask('2.0.0-rc.1\n', 0), 'go');
    assert.equal(ask('2.0.0-rc.1', bound + 1), 'go');
  });

  it('goes on for nothing and for another version, up to the bound', () => {
    // 2.0.0-beta.1 took 159 seconds.
    assert.ok(bound > 2 * 159);
    for (const found of ['', '2.0.0-beta.1']) {
      assert.equal(ask(found, 0), 'wait');
      assert.equal(ask(found, bound - 1), 'wait');
      assert.throws(
        () => ask(found, bound),
        (error) =>
          error instanceof StarterError &&
          /coursewright@2\.0\.0-rc\.1/.test(error.message),
      );
    }
  });
});

describe('whether the publish job still has to publish', () => {
  const bound = REPUBLISH_MINUTES * 60;
  const ask = (found, waited, event = 'push', attempt = '1') =>
    publishVerdict({ version: '2.0.0-rc.1', found, waited, event, attempt });

  it('is no for a version npm serves, whatever the run', () => {
    assert.equal(ask('2.0.0-rc.1\n', 0), 'published');
    assert.equal(ask('2.0.0-rc.1', 0, 'push', '2'), 'published');
    assert.equal(ask('2.0.0-rc.1', bound, 'workflow_dispatch'), 'published');
  });

  it('is yes at once in the first attempt of the run a tag started', () => {
    for (const found of ['', '2.0.0-beta.1']) {
      assert.equal(ask(found, 0), 'publish');
    }
  });

  it('waits in a later attempt, which may come minutes after a publish', () => {
    // npm took 2.0.0-beta.1 and served it 159 seconds later: a second
    // attempt inside that time found nothing and published again, which npm
    // refuses.
    assert.ok(bound > 159);
    assert.ok(bound < REGISTRY_MINUTES * 60);
    for (const [event, attempt] of [
      ['push', '2'],
      ['push', '10'],
      ['workflow_dispatch', '1'],
      // Nothing said which attempt this is: not the first, then.
      ['push', ''],
      ['', '1'],
    ]) {
      assert.equal(ask('', 0, event, attempt), 'wait', `${event} ${attempt}`);
      assert.equal(ask('', bound - 1, event, attempt), 'wait');
      assert.equal(ask('', bound, event, attempt), 'publish');
      assert.equal(ask('2.0.0-rc.1', 40, event, attempt), 'published');
    }
  });
});

describe('the script as the workflow runs it', () => {
  const run = (args, input = '') =>
    cp.spawnSync(process.execPath, [SCRIPT, ...args], {
      input,
      encoding: 'utf8',
    });
  const target = (prerelease, hasKey, asked, input) =>
    run(
      ['target', '--tag', 'v2.0.0', '--prerelease', prerelease].concat([
        '--has-key',
        hasKey,
        '--asked',
        asked,
      ]),
      input,
    );

  it('prints the branch as the line $GITHUB_OUTPUT takes', () => {
    const refs = lsRemote('main', ['main']);
    assert.equal(target('false', 'true', 'true', refs).stdout, 'branch=main\n');
    assert.equal(target('true', 'true', 'true', refs).stdout, 'branch=next\n');
    // A plan that said nothing is no licence for the default branch.
    assert.equal(target('', 'true', 'true', refs).stdout, 'branch=next\n');
  });

  it('refuses with an annotation, on stdout, and status 1', () => {
    const result = target('true', 'false', 'false');
    assert.equal(result.status, 1);
    assert.match(
      result.stdout,
      /^::error title=Starter not published::[^\n]+STARTER_DEPLOY_KEY[^\n]+\n$/,
    );
  });

  it('says go, again or no with its exit status', () => {
    const registry = (found, waited) =>
      run(
        ['registry', '--version', '2.0.0'].concat([
          '--found',
          found,
          '--waited',
          waited,
        ]),
      );
    assert.equal(registry('2.0.0', '0').status, 0);
    assert.equal(registry('', '20').status, AGAIN);
    const over = registry('', String(REGISTRY_MINUTES * 60));
    assert.equal(over.status, 1);
    assert.match(over.stdout, /^::error title=Package not on npm::/);
  });

  it('answers the publish job with a line for $GITHUB_OUTPUT, or again', () => {
    const published = (found, waited, attempt) =>
      run(
        ['published', '--version', '2.0.0', '--found', found].concat([
          '--waited',
          waited,
          '--event',
          'push',
          '--attempt',
          attempt,
        ]),
      );
    const there = published('2.0.0', '0', '1');
    assert.equal(there.status, 0);
    assert.match(
      there.stdout,
      /^::notice title=Already on npm::coursewright@2\.0\.0 [^\n]+\npublished=yes\n$/,
    );
    assert.deepEqual(
      [published('', '0', '1').status, published('', '0', '1').stdout],
      [0, 'published=no\n'],
    );
    const again = published('', '20', '2');
    assert.equal(again.status, AGAIN);
    assert.doesNotMatch(again.stdout, /^published=/m);
    assert.match(again.stdout, /attempt 2/);
    const over = published('', String(REPUBLISH_MINUTES * 60), '2');
    assert.deepEqual([over.status, over.stdout], [0, 'published=no\n']);
  });
});

/**
 * The job's own shell, run with bash as GitHub runs it, against repositories
 * on disk in place of the one on GitHub. Linux is where the job runs; macOS
 * has the same tools, and Windows none of them by these names.
 */
describe(
  'the steps of the starter job',
  { skip: process.platform === 'win32' },
  () => {
    const { jobs } = yaml.load(
      fs.readFileSync(path.join(ROOT, '.github/workflows/release.yml'), 'utf8'),
    );
    const { starter, publish } = jobs;

    /** A starter repository with these branches, each holding one file. */
    function fixture(branches) {
      const root = tempDir('cw-starter-job-');
      const remote = path.join(root, `${REPOSITORY}.git`);
      fs.mkdirSync(remote, { recursive: true });
      gitInit(remote);
      for (const [branch, subject] of Object.entries(branches)) {
        git(['checkout', '--quiet', '--orphan', branch], remote);
        fs.writeFileSync(path.join(remote, 'old.md'), `${branch}\n`);
        git(['add', '--all'], remote);
        git(['commit', '--quiet', '-m', subject], remote);
      }
      // What HEAD names is the default branch, which GitHub's is `main`.
      git(['symbolic-ref', 'HEAD', 'refs/heads/main'], remote);
      const temp = path.join(root, 'runner-temp');
      fs.mkdirSync(path.join(temp, 'starter', '.github'), { recursive: true });
      fs.writeFileSync(path.join(temp, 'starter', 'package.json'), '{}\n');
      fs.writeFileSync(
        path.join(temp, 'starter', '.github', 'x.yml'),
        'a: 1\n',
      );
      return { root, remote, temp };
    }

    /** An environment in which https://github.com/ is the fixture's folder. */
    function environment(root, more = {}) {
      return {
        PATH: process.env.PATH,
        HOME: root,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.org',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.org',
        GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
        // The address, and no maintenance in the clone a step makes.
        GIT_CONFIG_COUNT: '3',
        GIT_CONFIG_KEY_0: `url.file://${root}/.insteadOf`,
        GIT_CONFIG_VALUE_0: 'https://github.com/',
        GIT_CONFIG_KEY_1: 'gc.auto',
        GIT_CONFIG_VALUE_1: '0',
        GIT_CONFIG_KEY_2: 'maintenance.auto',
        GIT_CONFIG_VALUE_2: 'false',
        ...more,
      };
    }

    function git(args, cwd) {
      const env = environment(path.dirname(cwd));
      delete env.GIT_CONFIG_COUNT;
      return cp.execFileSync('git', args, { cwd, env, encoding: 'utf8' });
    }

    /** Run a step of the job, and read the outputs it wrote. */
    function runStep(id, { root, temp }, env, job = starter) {
      const step = job.steps.find((s) => s.id === id || s.name === id);
      const script = path.join(root, 'step.sh');
      fs.writeFileSync(script, step.run);
      const output = path.join(root, `output-${id}`);
      fs.writeFileSync(output, '');
      const result = cp.spawnSync('bash', ['-e', script], {
        cwd: ROOT,
        encoding: 'utf8',
        env: environment(root, {
          RUNNER_TEMP: temp,
          GITHUB_OUTPUT: output,
          GITHUB_REPOSITORY: 'lars-derichter/coursewright',
          GITHUB_SHA: SHA,
          STARTER_REPOSITORY: REPOSITORY,
          TAG: 'v2.0.0-rc.1',
          VERSION: '2.0.0-rc.1',
          ...env,
        }),
      });
      return { ...result, outputs: fs.readFileSync(output, 'utf8') };
    }

    it('find the branch for each kind of release', () => {
      const made = fixture({ main: 'First commit' });
      const target = (env) => runStep('target', made, env);
      assert.equal(
        target({ HAS_KEY: 'true', PRERELEASE: 'true' }).outputs,
        'branch=next\n',
      );
      assert.equal(
        target({ HAS_KEY: 'true', PRERELEASE: 'false' }).outputs,
        'branch=main\n',
      );
      const keyless = target({ HAS_KEY: 'false', PRERELEASE: 'true' });
      assert.equal(keyless.status, 1);
      assert.match(keyless.stdout, /^::error .*STARTER_DEPLOY_KEY/m);
      assert.equal(keyless.outputs, '');
    });

    it('name the repository when it is not there', () => {
      const made = fixture({});
      fs.rmSync(made.remote, { recursive: true });
      const result = runStep('target', made, {
        HAS_KEY: 'true',
        PRERELEASE: 'false',
      });
      assert.equal(result.status, 1);
      assert.match(
        result.stdout,
        /^::error title=Starter repository not found::/m,
      );
    });

    const commit = (made, branch, env = {}) => {
      const result = runStep('commit', made, { BRANCH: branch, ...env });
      assert.equal(result.status, 0, result.stderr);
      const clone = path.join(made.temp, 'target');
      return {
        ...result,
        head: git(['symbolic-ref', '--short', 'HEAD'], clone).trim(),
        files: git(['ls-tree', '-r', '--name-only', 'HEAD'], clone).trim(),
        log: git(['log', '--format=%s'], clone).trim().split('\n'),
      };
    };

    it('start the branch next beside a default branch they leave alone', () => {
      const made = fixture({ main: 'First commit' });
      const result = commit(made, 'next');
      assert.equal(result.outputs, 'push=true\n');
      assert.equal(result.head, 'next');
      assert.equal(result.files, '.github/x.yml\npackage.json');
      assert.deepEqual(result.log, ['Coursewright 2.0.0-rc.1']);
    });

    it('replace what the branch held, on top of its history', () => {
      const made = fixture({
        main: 'First commit',
        next: 'Coursewright 2.0.0-beta.2',
      });
      const result = commit(made, 'next');
      assert.equal(result.files, '.github/x.yml\npackage.json');
      assert.deepEqual(result.log, [
        'Coursewright 2.0.0-rc.1',
        'Coursewright 2.0.0-beta.2',
      ]);
      const stable = fixture({
        main: 'First commit',
        next: 'Coursewright 2.0.0-rc.1',
      });
      const released = commit(stable, 'main', {
        TAG: 'v2.0.0',
        VERSION: '2.0.0',
      });
      assert.equal(released.head, 'main');
      assert.deepEqual(released.log, ['Coursewright 2.0.0', 'First commit']);
    });

    it('start an empty repository at the branch they are given', () => {
      const result = commit(fixture({}), 'main');
      assert.equal(result.outputs, 'push=true\n');
      assert.equal(result.head, 'main');
    });

    it('push nothing for a version the branch already holds', () => {
      const made = fixture({
        main: 'First commit',
        next: 'Coursewright 2.0.0-rc.1',
      });
      const result = commit(made, 'next');
      assert.equal(result.outputs, 'push=false\n');
      assert.match(
        result.stdout,
        /^::notice title=Starter already published::/m,
      );
    });

    it('stop waiting as soon as npm has the version, and fail on a no', () => {
      // An `npm` and a `sleep` of the test's own, first on the PATH.
      const { root, temp } = fixture({});
      const bin = path.join(root, 'bin');
      fs.mkdirSync(bin);
      const fake = (name, body) =>
        fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, {
          mode: 0o755,
        });
      const count = path.join(root, 'count');
      fs.writeFileSync(count, '');
      fake(
        'npm',
        `echo x >> "${count}"\n[ "$(wc -l < "${count}")" -lt 3 ] || echo 2.0.0-rc.1`,
      );
      fake('sleep', 'exit 0');
      const PATH = [bin, process.env.PATH].join(path.delimiter);
      const wait = (env) =>
        runStep(
          'Wait for the package on npm',
          { root, temp },
          { PATH, ...env },
        );
      const served = wait({});
      assert.equal(served.status, 0, served.stdout + served.stderr);
      assert.equal(fs.readFileSync(count, 'utf8'), 'x\nx\nx\n');
      // bash takes the seconds it starts at from the environment.
      fake('npm', 'exit 1');
      const over = wait({ SECONDS: String(REGISTRY_MINUTES * 60) });
      assert.equal(over.status, 1);
      assert.match(over.stdout, /^::error title=Package not on npm::/m);
    });

    it('publish once: a later attempt waits for what an earlier one sent', () => {
      const { root, temp } = fixture({});
      const bin = path.join(root, 'bin');
      fs.mkdirSync(bin);
      const fake = (name, body) =>
        fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, {
          mode: 0o755,
        });
      const count = path.join(root, 'count');
      const servedAtThird = `echo x >> "${count}"\n[ "$(wc -l < "${count}")" -lt 3 ] || echo 2.0.0-rc.1`;
      fake('sleep', 'exit 0');
      const PATH = [bin, process.env.PATH].join(path.delimiter);
      const check = (env) => {
        fs.writeFileSync(count, '');
        return runStep(
          'registry',
          { root, temp },
          { PATH, GITHUB_EVENT_NAME: 'push', GITHUB_RUN_ATTEMPT: '1', ...env },
          publish,
        );
      };
      // The first attempt asks once and publishes.
      fake('npm', servedAtThird);
      const first = check({});
      assert.equal(first.status, 0, first.stdout + first.stderr);
      assert.equal(first.outputs, 'published=no\n');
      assert.equal(fs.readFileSync(count, 'utf8'), 'x\n');
      // A second one asks until npm serves the version, and publishes nothing.
      for (const env of [
        { GITHUB_RUN_ATTEMPT: '2' },
        { GITHUB_EVENT_NAME: 'workflow_dispatch' },
      ]) {
        const later = check(env);
        assert.equal(later.status, 0, later.stdout + later.stderr);
        assert.equal(later.outputs, 'published=yes\n');
        assert.match(later.stdout, /^::notice title=Already on npm::/m);
        assert.equal(fs.readFileSync(count, 'utf8'), 'x\nx\nx\n');
      }
      // One that npm never answers publishes when the wait is over.
      fake('npm', 'exit 1');
      const never = check({
        GITHUB_RUN_ATTEMPT: '2',
        SECONDS: String(REPUBLISH_MINUTES * 60),
      });
      assert.equal(never.status, 0, never.stdout + never.stderr);
      assert.equal(never.outputs, 'published=no\n');
    });
  },
);
