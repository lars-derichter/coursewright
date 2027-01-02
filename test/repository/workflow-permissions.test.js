const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const { BOUND_MINUTES } = require('../../scripts/release-checks.js');
const { REGISTRY_MINUTES } = require('../../scripts/release-starter.js');

const ROOT = path.join(__dirname, '..', '..');
const WORKFLOWS = path.join(ROOT, '.github', 'workflows');
/** The callers a course gets from the starter, which run this repository's. */
const STARTER_WORKFLOWS = path.join(ROOT, 'starter', '.github', 'workflows');

/** A workflow file, parsed: one of this repository's, or one in `dir`. */
function workflow(name, dir = WORKFLOWS) {
  return yaml.load(fs.readFileSync(path.join(dir, name), 'utf8'));
}

/** The workflow files in a folder. */
function workflowNames(dir) {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.yml'));
}

/**
 * The tag a release workflow checks out: the one typed for a manual run, the
 * pushed one otherwise. Under its full name, which a branch cannot have.
 */
const TAG_REF = 'refs/tags/${{ inputs.tag || github.ref_name }}';

/** Every `actions/checkout` step in a job. */
function checkouts(job) {
  return (job.steps || []).filter(
    (step) =>
      typeof step.uses === 'string' &&
      step.uses.startsWith('actions/checkout@'),
  );
}

/**
 * What the GitHub token may do in each workflow. A job without a block of its
 * own inherits the workflow's, and one with a block gets that block alone, so
 * both levels are pinned: a read-only baseline everywhere, and write access
 * only on the job that uses it.
 */
describe('workflow token permissions', () => {
  const files = [
    ...workflowNames(WORKFLOWS).map((name) => [name, WORKFLOWS]),
    ...workflowNames(STARTER_WORKFLOWS).map((name) => [
      `starter/${name}`,
      STARTER_WORKFLOWS,
    ]),
  ];

  for (const [name, dir] of files) {
    const parsed = () => workflow(path.basename(name), dir);

    it(`${name} defaults to a read-only token`, () => {
      assert.deepEqual(parsed().permissions, { contents: 'read' });
    });

    it(`${name} leaves no token in .git/config`, () => {
      for (const [jobName, job] of Object.entries(parsed().jobs)) {
        for (const step of checkouts(job)) {
          assert.equal(
            step.with && step.with['persist-credentials'],
            false,
            `${name}: ${jobName} checks out with persisted credentials`,
          );
        }
      }
    });

    it(`${name} hands its scripts values through env, never pasted in`, () => {
      // A `${{ … }}` inside `run:` is substituted before the shell reads the
      // script: a tag name typed into workflow_dispatch becomes code, and a
      // secret becomes part of a command line. `env:` on the step is the way
      // in, and every script here takes it.
      for (const [jobName, job] of Object.entries(parsed().jobs)) {
        for (const step of job.steps || []) {
          if (typeof step.run !== 'string') continue;
          assert.doesNotMatch(
            step.run,
            /\${{/,
            `${name}: ${jobName}: ${step.name || step.id || step.run}`,
          );
        }
      }
    });
  }

  it('grants Pages deployment rights to the deploy job alone', () => {
    const { jobs } = workflow('deploy.yml');
    assert.deepEqual(jobs.deploy.permissions, {
      contents: 'read',
      pages: 'write',
      'id-token': 'write',
    });
    // configure-pages reads the Pages site; without `pages: read` the check
    // would take a permission error for "Pages is off" and skip every deploy.
    for (const jobName of ['check', 'build']) {
      assert.deepEqual(jobs[jobName].permissions, {
        contents: 'read',
        pages: 'read',
      });
    }
  });
});

/**
 * A tag filter, as GitHub matches it: a glob against the whole tag name, in
 * which `*` stands for any run of characters other than `/`, `[0-9]` for one
 * character of a class, and `+` for one or more of what precedes it. Enough of
 * the syntax for the patterns these workflows use; one it does not cover fails
 * here rather than being guessed at.
 */
function tagMatches(pattern, tag) {
  assert.match(
    pattern,
    /^(?:[A-Za-z0-9._-]|\*|\+|\[[A-Za-z0-9-]+\])*$/,
    `tag filter ${pattern} uses glob syntax this check does not model`,
  );
  const source = pattern.replace(/\[[^\]]+\]|\*|\+|[^[*+]/g, (part) => {
    if (part === '*') return '[^/]*';
    if (part === '+' || part.startsWith('[')) return part;
    return part.replace(/[.^${}()|\\-]/g, '\\$&');
  });
  return new RegExp(`^${source}$`).test(tag);
}

/** Every workflow's `on.push.tags`, by file name. */
function tagTriggers() {
  return Object.fromEntries(
    workflowNames(WORKFLOWS).map((name) => {
      const on = workflow(name).on || {};
      return [name, (on.push && on.push.tags) || []];
    }),
  );
}

/** The step of a job whose `uses:` names an action, by its name before `@`. */
function stepUsing(steps, action) {
  return steps.findIndex(
    (step) =>
      typeof step.uses === 'string' && step.uses.startsWith(`${action}@`),
  );
}

describe('the extension download on the site', () => {
  it('is packaged by site.yml in the tooling repository alone', () => {
    // deploy.yml is the workflow every course calls to publish its site, so
    // the extension is packaged in site.yml, which no course has, by a job
    // gated to this repository, and handed over as an artifact.
    const { jobs } = workflow('site.yml');
    assert.equal(
      jobs.extension.if,
      "endsWith(github.repository, '/coursewright')",
    );
    const { steps } = jobs.extension;
    const packaging = steps.filter(
      (step) => typeof step.run === 'string' && step.run.includes('vsix'),
    );
    assert.equal(packaging.length, 1, 'one step packages the extension');
    assert.match(packaging[0].run, /site-extras\/download\/coursewright\.vsix/);
    const upload = steps[stepUsing(steps, 'actions/upload-artifact')];
    assert.ok(upload, 'the package is uploaded as an artifact');
    assert.ok(steps.indexOf(packaging[0]) < steps.indexOf(upload));
    assert.equal(upload.with.path, 'site-extras');
    assert.deepEqual(jobs.publish.needs, 'extension');
    assert.equal(jobs.publish.uses, './.github/workflows/deploy.yml');
    assert.equal(jobs.publish.with['site-extras'], upload.with.name);
  });

  it('reaches the site through an input deploy.yml leaves empty for a course', () => {
    const deploy = workflow('deploy.yml');
    const input = deploy.on.workflow_call.inputs['site-extras'];
    assert.equal(input.default, '');
    assert.equal(input.required, false);
    const { steps } = deploy.jobs.build;
    const download = stepUsing(steps, 'actions/download-artifact');
    assert.ok(download >= 0, 'the build job copies the extras in');
    assert.equal(steps[download].if, "inputs.site-extras != ''");
    assert.equal(steps[download].with.path, 'build');
    assert.ok(
      download < stepUsing(steps, 'actions/upload-pages-artifact'),
      'the extras have to be in build/ before the site is uploaded',
    );
    // Nothing of the extension in the file every course runs.
    assert.doesNotMatch(
      fs.readFileSync(path.join(WORKFLOWS, 'deploy.yml'), 'utf8'),
      /vsix|vscode/,
    );
  });
});

/**
 * A publish killed halfway leaves the Pages site down, and two that overlap
 * can land in the wrong order. The old `deploy.yml` held the group `pages`
 * for its whole run; now that it is called, the callers hold it, and the
 * called workflow keeps a backstop of its own for a caller that does not.
 */
describe('one deployment at a time', () => {
  const PAGES = { group: 'pages', 'cancel-in-progress': false };

  it('holds every deploy run in one group, and cancels none that is running', () => {
    assert.deepEqual(workflow('site.yml').concurrency, PAGES);
    assert.deepEqual(
      workflow('deploy.yml', STARTER_WORKFLOWS).concurrency,
      PAGES,
    );
  });

  it('serialises the publish itself, under a name no caller holds', () => {
    // A job that asks for the group its own run holds waits on itself, which
    // GitHub cancels as a deadlock: the called workflow shares its caller's
    // run, so its group must differ from the callers'.
    const called = workflow('deploy.yml');
    assert.equal(called.concurrency, undefined);
    const { concurrency } = called.jobs.deploy;
    assert.equal(concurrency['cancel-in-progress'], false);
    assert.notEqual(concurrency.group, PAGES.group);
    for (const [name, job] of Object.entries(called.jobs)) {
      if (name !== 'deploy') assert.equal(job.concurrency, undefined, name);
    }
  });
});

describe('the two release workflows', () => {
  it('grants contents: write to the jobs that write a release alone', () => {
    // The extension's job also asks for an OIDC token, which the Marketplace
    // takes in place of a secret: see "the Marketplace publish" below.
    assert.deepEqual(Object.keys(workflow('release.yml').jobs), [
      'plan',
      'release',
      'publish',
      'starter',
      'extension',
    ]);
    assert.deepEqual(Object.keys(workflow('release-extension.yml').jobs), [
      'plan',
      'release',
    ]);
    assert.deepEqual(workflow('release.yml').jobs.release.permissions, {
      contents: 'write',
    });
    assert.deepEqual(
      workflow('release-extension.yml').jobs.release.permissions,
      {
        contents: 'write',
        'id-token': 'write',
      },
    );
    const { jobs } = workflow('release.yml');
    assert.deepEqual(jobs.starter.permissions, { contents: 'read' });
    // It asks GitHub for the runs of the checks: "publishes nothing before the
    // checks of the commit are green" below.
    assert.deepEqual(jobs.plan.permissions, {
      actions: 'read',
      contents: 'read',
    });
    assert.deepEqual(jobs.publish.permissions, {
      contents: 'read',
      'id-token': 'write',
    });
    // It uploads the prerelease's extension to the release the release job
    // created.
    assert.deepEqual(jobs.extension.permissions, { contents: 'write' });
  });

  it('run only in the tooling repository, never in a course', () => {
    // Every 1.x course repository inherits these files; see release.yml.
    for (const name of ['release.yml', 'release-extension.yml']) {
      assert.equal(
        workflow(name).jobs.release.if,
        "endsWith(github.repository, '/coursewright')",
        name,
      );
    }
    for (const name of ['release.yml', 'release-extension.yml']) {
      assert.equal(
        workflow(name).jobs.plan.if,
        "endsWith(github.repository, '/coursewright')",
        name,
      );
    }
  });

  it('hold one release of a tag at a time, and cancel none', () => {
    // A tag push and a manual run for the same tag would publish twice.
    assert.deepEqual(workflow('release.yml').concurrency, {
      group: 'release-${{ inputs.tag || github.ref_name }}',
      'cancel-in-progress': false,
    });
  });

  it('cannot both fire on one tag', () => {
    // `v*` matches any tag starting with the letter v, so an extension tag
    // spelled `vscode-v…` would have started the engine release as well. The
    // extension's tags start with `extension-v` for that reason; this holds
    // every tag-triggered workflow to it.
    const triggers = tagTriggers();
    assert.deepEqual(triggers['release-extension.yml'], ['extension-v*']);
    for (const [name, patterns] of Object.entries(triggers)) {
      const fired = (tag) => patterns.some((p) => tagMatches(p, tag));
      if (name === 'release-extension.yml') {
        assert.equal(fired('extension-v1.10.0'), true, name);
        assert.equal(fired('v1.10.0'), false, name);
      } else {
        assert.equal(fired('extension-v1.10.0'), false, name);
      }
    }
    assert.equal(tagMatches('v*', 'vscode-v1.10.0'), true, 'the trap itself');
  });

  it('fire on a release tag and never on the moving major tag', () => {
    // A course's workflows call this repository's at `@v2`, a tag the release
    // procedure moves to the newest 2.x release. Moving it must start nothing,
    // and `v*` matched it: the engine release would have run on every move.
    const triggers = tagTriggers();
    for (const name of ['release.yml', 'test.yml']) {
      const fired = (tag) => triggers[name].some((p) => tagMatches(p, tag));
      for (const tag of ['v1.10.0', 'v2.0.0', 'v2.0.0-rc.1', 'v10.2.33']) {
        assert.equal(fired(tag), true, `${name} on ${tag}`);
      }
    }
    for (const [name, patterns] of Object.entries(triggers)) {
      for (const tag of ['v2', 'v3', 'v2.1']) {
        assert.equal(
          patterns.some((p) => tagMatches(p, tag)),
          false,
          `${name} fires on ${tag}`,
        );
      }
    }
    assert.equal(tagMatches('v*', 'v2'), true, 'the trap itself');
  });
});

/**
 * The job that pushes the starter template repository for a release. It holds
 * a deploy key with write access to another repository, so where it runs and
 * where the key reaches are pinned here; docs/contributing.md describes it.
 */
describe('the starter publish', () => {
  const job = () => workflow('release.yml').jobs.starter;
  const KEY = /\${{\s*secrets\.STARTER_DEPLOY_KEY\s*}}/;
  const envValues = (step) => Object.values(step.env || {}).map(String);

  it('runs in the tooling repository alone, for a prerelease as well', () => {
    // A release candidate walks this whole path before the stable release
    // does; which branch each goes to is scripts/release-starter.js's.
    assert.match(job().if, /^endsWith\(github\.repository, '\/coursewright'\)/);
    assert.doesNotMatch(job().if, /prerelease/);
  });

  it('is skipped for a version a newer one has overtaken, and no other', () => {
    // Anything but the plan's own no runs the job: a green release without its
    // starter is what it exists to prevent.
    assert.match(job().if, / && needs\.plan\.outputs\.starter != 'false'$/);
  });

  it('runs after the release and the npm publish', () => {
    // The starter installs the package from npm.
    assert.deepEqual([].concat(job().needs), ['plan', 'release', 'publish']);
  });

  it('asks the script where to go, and fails where it refuses', () => {
    const { steps } = job();
    const target = steps.find((step) => step.id === 'target');
    // Whether the secret is set, never its value.
    assert.equal(target.env.HAS_KEY, "${{ secrets.STARTER_DEPLOY_KEY != '' }}");
    assert.equal(target.env.PRERELEASE, '${{ needs.plan.outputs.prerelease }}');
    assert.match(
      target.run,
      /node scripts\/release-starter\.js target --tag "\$TAG" --prerelease "\$PRERELEASE" --has-key "\$HAS_KEY" --asked "\$ASKED"/,
    );
    assert.match(target.run, /exit 1/);
    // Every step runs, or an earlier one has failed the job: a step that could
    // be skipped over a missing key would end it green. The last one speaks
    // after a failure alone.
    const conditions = {
      'Push the starter': "steps.commit.outputs.push == 'true'",
      'Say what to check when the push fails':
        "failure() && steps.push.outcome == 'failure'",
    };
    for (const step of steps) {
      assert.equal(step.if, conditions[step.name], step.name || step.uses);
      assert.equal(step['continue-on-error'], undefined);
    }
    for (const name of ['commit', 'push']) {
      const step = steps.find((s) =>
        (s.name || '').toLowerCase().startsWith(name),
      );
      assert.equal(step.env.BRANCH, '${{ steps.target.outputs.branch }}');
    }
  });

  it('waits for the package on npm before it builds', () => {
    const { steps } = job();
    const at = (pattern) =>
      steps.findIndex(
        (step) => typeof step.run === 'string' && pattern.test(step.run),
      );
    const wait = at(/npm view "coursewright@\$VERSION" version/);
    const build = at(/scripts\/publish-starter\.js/);
    assert.ok(wait >= 0, 'a step asks the registry for the version');
    assert.match(
      steps[wait].run,
      /release-starter\.js registry --version "\$VERSION" --found "\$FOUND" --waited "\$SECONDS"/,
    );
    assert.ok(build > wait, 'the build comes after the registry check');
    // Room for the whole wait, and for the build after it.
    assert.ok(job()['timeout-minutes'] >= REGISTRY_MINUTES + 10);
    // Release mode: no --tarball, whose lockfile names a local path.
    assert.doesNotMatch(steps[build].run, /--tarball/);
  });

  it('hands the key to the one step that pushes, and pushes without force', () => {
    const { steps } = job();
    const holding = steps.filter((step) =>
      envValues(step).some((value) => KEY.test(value)),
    );
    assert.equal(holding.length, 1, 'one step holds the key');
    assert.match(holding[0].run, /git push /);
    const pushing = steps.filter(
      (step) => typeof step.run === 'string' && /git push/.test(step.run),
    );
    assert.deepEqual(pushing, holding);
    for (const line of holding[0].run
      .split('\n')
      .filter((text) => /git push/.test(text))) {
      assert.doesNotMatch(line, /--force|\s-f\b|\s\+|"\+/, line);
    }
    // Nothing else in the job reads the secret: not `with:`, not job `env:`.
    assert.doesNotMatch(
      JSON.stringify({
        ...job(),
        steps: steps.filter((s) => s !== holding[0]),
      }),
      KEY,
    );
  });

  it('names what to check, in order, when the push fails', () => {
    // git's own error says neither that the key may not write nor where that
    // is set.
    const { steps } = job();
    const push = steps.findIndex((step) => step.id === 'push');
    assert.match(steps[push].run, /git push /);
    const says = steps[push + 1];
    assert.equal(says.env, undefined, 'it needs no key');
    const error = /^echo "::error title=[^:,%"]+::([^"%]+)"$/.exec(
      says.run.trim(),
    );
    assert.ok(error, says.run);
    const causes = [
      /Allow write access \(step 2\)/,
      /moved since this job cloned it/,
      /no first commit \(step 1\)/,
    ].map((cause) => error[1].search(cause));
    assert.ok(causes[0] > 0, error[1]);
    assert.deepEqual(
      causes,
      [...causes].sort((x, y) => x - y),
    );
    // The steps it names are the ones of the section it names.
    assert.match(error[1], /docs\/contributing\.md#publishing-the-starter/);
    const section = fs
      .readFileSync(path.join(ROOT, 'docs', 'contributing.md'), 'utf8')
      .split(/^### /m)
      .find((text) => text.startsWith('Publishing the Starter'))
      .replace(/\s+/g, ' ');
    assert.match(section, / 1\. Create [^.]*\*\*with a first commit\*\*/);
    assert.match(
      section,
      / 2\. Make a key pair .*?\*\*Allow write access\*\*\. 3\. /,
    );
  });

  it('commits as a bot, not as a person, naming the version', () => {
    const commit = job().steps.find((step) => step.id === 'commit');
    for (const name of ['GIT_AUTHOR_NAME', 'GIT_COMMITTER_NAME']) {
      assert.equal(commit.env[name], 'github-actions[bot]', name);
    }
    for (const email of ['GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_EMAIL']) {
      assert.match(commit.env[email], /@users\.noreply\.github\.com$/);
    }
    assert.match(commit.run, /git commit .*-m "Coursewright \$VERSION"/);
  });
});

/**
 * The jobs that decide and publish a release to npm. The publish job can
 * write a package every course installs, so what it may do, where it runs and
 * what it runs are pinned here; docs/contributing.md#releasing describes it.
 */
describe('the credentials of a release', () => {
  const release = workflow('release.yml').jobs;
  const extension = workflow('release-extension.yml').jobs;

  it('are minted in an environment wherever a job can ask for one', () => {
    // A run of an edited copy of the workflow is the same workflow to a
    // registry; the environment's rule on tags is what keeps it out.
    const gated = [];
    for (const name of workflowNames(WORKFLOWS)) {
      for (const [jobName, job] of Object.entries(workflow(name).jobs)) {
        const scopes = job.permissions || {};
        // A job that calls another workflow cannot name one; the called job
        // does.
        if (scopes['id-token'] !== 'write' || job.uses) continue;
        const { environment } = job;
        gated.push([
          name,
          jobName,
          typeof environment === 'object' ? environment.name : environment,
        ]);
      }
    }
    assert.deepEqual(gated.sort(), [
      ['deploy.yml', 'deploy', 'github-pages'],
      ['release-extension.yml', 'release', 'extension'],
      ['release.yml', 'publish', 'npm'],
    ]);
  });

  it('are stored in an environment wherever a job reads a secret', () => {
    // A repository secret is there for a run of any workflow on any branch;
    // one of an environment only for a job that names it, and the
    // environment's rule on tags says which runs those are.
    const reading = [];
    for (const name of workflowNames(WORKFLOWS)) {
      for (const [jobName, job] of Object.entries(workflow(name).jobs)) {
        const names = new Set(
          [...JSON.stringify(job).matchAll(/\bsecrets\.(\w+)/g)]
            .map(([, secret]) => secret)
            .filter((secret) => secret !== 'GITHUB_TOKEN'),
        );
        assert.notEqual(job.secrets, 'inherit', `${name}: ${jobName}`);
        if (names.size === 0) continue;
        reading.push([name, jobName, [...names].join(' '), job.environment]);
      }
    }
    assert.deepEqual(reading.sort(), [
      ['release-extension.yml', 'release', 'OVSX_PAT', 'extension'],
      ['release.yml', 'starter', 'STARTER_DEPLOY_KEY', 'starter'],
    ]);
  });

  it('are used on the tree of the tag, under its full name', () => {
    for (const step of [
      ...checkouts(extension.release),
      ...Object.values(release).flatMap(checkouts),
    ]) {
      assert.equal(step.with.ref, TAG_REF);
    }
  });
});

/**
 * An action runs with its job's token, and the tag it is called by can be
 * moved by whoever holds its repository, so every one is named by commit. The
 * text is read, not the parsed file: the version is a comment.
 */
describe('the actions of every workflow', () => {
  const PINNED =
    /^([\w.-]+\/[\w./-]+)@([0-9a-f]{40}) # (v(?:0|[1-9]\d*)(?:\.\d+){2})$/;
  /** Every `uses:` of this repository's workflows, as it is written. */
  const uses = workflowNames(WORKFLOWS).flatMap((name) =>
    fs
      .readFileSync(path.join(WORKFLOWS, name), 'utf8')
      .split(/\r?\n/)
      .map((line) => /^\s*(?:- )?uses:\s*(.+?)\s*$/.exec(line))
      .filter(Boolean)
      .map(([, value]) => ({ name, value })),
  );

  it('are named by a full commit, with the version beside it', () => {
    assert.ok(uses.length > 20, 'the workflows are read');
    assert.deepEqual(
      uses
        .filter(({ value }) => !value.startsWith('./'))
        .filter(({ value }) => !PINNED.test(value))
        .map(({ name, value }) => `${name}: ${value}`),
      [],
    );
    // What the form refuses.
    for (const bad of [
      'actions/checkout@v4',
      'actions/checkout@v4.4.0',
      'actions/checkout@11d5960',
      `actions/checkout@${'a'.repeat(40)}`,
      `actions/checkout@${'a'.repeat(40)} # v4`,
    ]) {
      assert.doesNotMatch(bad, PINNED);
    }
  });

  it('are one version of each, so an update moves them together', () => {
    const versions = {};
    for (const { value } of uses) {
      const match = PINNED.exec(value);
      if (!match) continue;
      (versions[match[1]] ||= new Set()).add(`${match[2]} ${match[3]}`);
    }
    for (const [action, found] of Object.entries(versions)) {
      assert.equal(found.size, 1, `${action}: ${[...found].join(', ')}`);
    }
  });

  it('and the packages are kept current by Dependabot, on develop', () => {
    const { version, updates } = yaml.load(
      fs.readFileSync(path.join(ROOT, '.github', 'dependabot.yml'), 'utf8'),
    );
    assert.equal(version, 2);
    assert.deepEqual(
      updates.map((update) => update['package-ecosystem']).sort(),
      ['github-actions', 'npm'],
    );
    for (const update of updates) {
      assert.equal(update.directory, '/');
      // `main` holds released states only, and is the default branch.
      assert.equal(update['target-branch'], 'develop');
      assert.equal(update.schedule.interval, 'monthly');
      assert.ok(update['open-pull-requests-limit'] <= 3);
    }
  });
});

describe('the Marketplace publish', () => {
  const { plan, release: job } = workflow('release-extension.yml').jobs;
  const runs = job.steps.filter((step) => typeof step.run === 'string');

  it('waits for the checks of the commit, in a job that can publish nothing', () => {
    // The same two questions as the engine's release, with the same scripts.
    assert.deepEqual(job.needs, 'plan');
    assert.deepEqual(plan.permissions, { actions: 'read', contents: 'read' });
    assert.equal(plan.environment, undefined);
    assert.doesNotMatch(JSON.stringify(plan), /secrets\./);
    assert.ok(plan['timeout-minutes'] >= BOUND_MINUTES + 5);
    const checkout = plan.steps[stepUsing(plan.steps, 'actions/checkout')];
    assert.equal(checkout.with.ref, TAG_REF);
    assert.equal(checkout.with['fetch-depth'], 0, 'main, to ask about it');
    const [held, checks] = plan.steps.filter((step) => step.run);
    assert.match(
      held.run,
      /TAG_COMMIT="\$\(git rev-parse --verify "refs\/tags\/\$TAG\^\{commit\}"\)"/,
    );
    assert.match(
      held.run,
      /RUN_COMMIT="\$\(git rev-parse --verify --quiet "\$GITHUB_SHA\^\{commit\}" \|\| true\)"/,
    );
    // What the version decides is the script's, as in the engine's release.
    assert.equal(held.id, 'plan');
    assert.match(
      held.run,
      /release-plan\.js --extension "\$TAG" --on-main "\$ON_MAIN" --tag-commit "\$TAG_COMMIT" --run-commit "\$RUN_COMMIT" > /,
    );
    const onMain = (step) =>
      step.run
        .split('\n')
        .slice(0, 4)
        .map((line) => line.trim());
    const engineJobs = workflow('release.yml').jobs;
    assert.deepEqual(
      onMain(held),
      onMain(engineJobs.plan.steps.find((step) => step.id === 'plan')),
    );
    assert.deepEqual(plan.outputs, {
      version: '${{ steps.plan.outputs.version }}',
    });
    // The loop is the engine's, to the letter, but for the file it names.
    const engine = workflow('release.yml').jobs.plan.steps.find((step) =>
      /release-checks\.js/.test(step.run || ''),
    );
    assert.equal(
      checks.run,
      engine.run.replace(
        '--waited "$SECONDS"',
        '--waited "$SECONDS" --workflow release-extension.yml',
      ),
    );
    assert.notEqual(checks.run, engine.run);
    assert.equal(checks.if, undefined);
    assert.equal(checks['continue-on-error'], undefined);
  });

  it('publishes through trusted publishing, with no Marketplace secret', () => {
    // Azure DevOps set 27 January 2027 as the last day of the global token a
    // Marketplace publish used to need; the policy on the publisher names this
    // file.
    const text = JSON.stringify(job);
    assert.doesNotMatch(text, /VSCE_PAT/);
    const publish = runs.filter((step) => /vsce publish/.test(step.run));
    assert.equal(publish.length, 1);
    assert.match(publish[0].run, /--oidc\b/);
    assert.equal(publish[0].env, undefined);
  });

  it('runs no install script in the job that can mint that credential', () => {
    // Any step of a job with id-token: write can ask for the OIDC token.
    const installs = runs.filter((step) =>
      /\bnpm (ci|install)\b/.test(step.run),
    );
    assert.deepEqual(
      installs.map((step) => step.run),
      ['npm ci --ignore-scripts'],
    );
  });

  it('takes the version from the plan, and decides nothing from the tag', () => {
    // scripts/release-plan.js refuses a prerelease, another version than
    // vscode/package.json has and a commit that is not on main, in the job
    // this one needs.
    const create = runs.find((step) => /gh release create/.test(step.run));
    assert.equal(create.env.VERSION, '${{ needs.plan.outputs.version }}');
    for (const step of runs) {
      assert.doesNotMatch(step.run, /case "|TAG#|package\.json/, step.name);
    }
  });
});

/**
 * A prerelease's extension is never published, so release.yml attaches it to
 * the prerelease's GitHub release instead.
 */
describe('the extension of a prerelease', () => {
  const job = workflow('release.yml').jobs.extension;
  const runs = job.steps.filter((step) => typeof step.run === 'string');

  it('runs for a prerelease only, after its release exists', () => {
    assert.match(job.if, /needs\.plan\.outputs\.prerelease == 'true'/);
    assert.match(job.if, /endsWith\(github\.repository, '\/coursewright'\)/);
    assert.deepEqual(job.needs, ['plan', 'release']);
  });

  it('packages the extension and attaches it, replacing an earlier upload', () => {
    assert.ok(runs.some((step) => step.run === 'npm run vscode:package'));
    const upload = runs.filter((step) => /gh release upload/.test(step.run));
    assert.equal(upload.length, 1);
    assert.match(upload[0].run, /vscode\/coursewright\.vsix --clobber/);
  });

  it('runs no install script in a job that can write to the release', () => {
    const installs = runs.filter((step) =>
      /\bnpm (ci|install)\b/.test(step.run),
    );
    assert.deepEqual(
      installs.map((step) => step.run),
      ['npm ci --ignore-scripts'],
    );
  });

  it('checks the extension carries the release version', () => {
    assert.ok(
      runs.some((step) =>
        /require\('\.\/vscode\/package\.json'\)\.version/.test(step.run),
      ),
    );
  });
});

describe('the npm publish', () => {
  const { jobs } = workflow('release.yml');
  const runs = (job) =>
    job.steps.filter((step) => typeof step.run === 'string');

  it('takes every decision from the tested plan script', () => {
    const plan = jobs.plan.steps.find((step) => step.id === 'plan');
    assert.match(plan.run, /node scripts\/release-plan\.js "\$TAG" --on-main/);
    assert.match(plan.run, />> "\$GITHUB_OUTPUT"/);
    const checkout = checkouts(jobs.plan)[0];
    assert.equal(checkout.with['fetch-depth'], 0, 'history and tags');
    // Whether the tag is on main is the one fact the script is handed, and a
    // stable release published from develop is what it guards against: false
    // unless git says the tag's commit is an ancestor of origin/main.
    const lines = plan.run.split('\n').map((line) => line.trim());
    const guard = lines.indexOf(
      'if git merge-base --is-ancestor "refs/tags/$TAG" refs/remotes/origin/main; then',
    );
    assert.ok(guard > 0, 'no ancestry check against origin/main');
    assert.deepEqual(lines.slice(guard - 1, guard + 3), [
      'ON_MAIN=false',
      lines[guard],
      'ON_MAIN=true',
      'fi',
    ]);
    assert.equal(lines.filter((line) => /ON_MAIN=/.test(line)).length, 2);
    assert.match(plan.run, /--on-main "\$ON_MAIN" /);
    assert.deepEqual(Object.keys(jobs.plan.outputs).sort(), [
      'dist_tag',
      'latest',
      'latest_notice',
      'latest_notice_on_npm',
      'major_tag',
      'prerelease',
      'starter',
      'version',
    ]);
    // The workflow computes no dist-tag of its own.
    assert.deepEqual(
      jobs.publish.env.DIST_TAG,
      '${{ needs.plan.outputs.dist_tag }}',
    );
    // The notes name it, so they get it from the plan as well.
    const notes = jobs.release.steps.find((step) => step.id === 'notes');
    assert.equal(notes.env.DIST_TAG, '${{ needs.plan.outputs.dist_tag }}');
    assert.match(
      notes.run,
      /changelog-section\.js "\$TAG" --dist-tag "\$DIST_TAG" > /,
    );
  });

  it('checks out the tag in every job, never the branch a manual run names', () => {
    // The plan job vets the tag. A job that checked out anything else would
    // release, publish or build a tree nobody vetted: on a manual run the
    // default is the head of the branch the run was started from.
    for (const [name, job] of Object.entries(jobs)) {
      const steps = checkouts(job);
      assert.ok(steps.length > 0, `${name} checks nothing out`);
      for (const step of steps) {
        // The full name: a branch called like the tag wins over a bare one.
        // `github.ref_name` is the tag's own name on a push.
        assert.equal(step.with.ref, TAG_REF, name);
      }
    }
  });

  it('publishes nothing before the checks of the commit are green', () => {
    // Every other job needs the plan job, so a refusal there stops them all.
    const at = jobs.plan.steps.findIndex((step) =>
      /node scripts\/release-checks\.js/.test(step.run || ''),
    );
    const step = jobs.plan.steps[at];
    assert.ok(at > jobs.plan.steps.findIndex((s) => s.id === 'plan'));
    assert.equal(step.if, undefined);
    assert.equal(step['continue-on-error'], undefined);
    assert.match(
      step.run,
      /COMMIT="\$\(git rev-parse --verify "refs\/tags\/\$TAG\^\{commit\}"\)"/,
    );
    assert.match(
      step.run,
      /--tag "\$TAG" --commit "\$COMMIT" --waited "\$SECONDS" < "\$RUNS"/,
    );
    // Room for the longest wait.
    assert.ok(jobs.plan['timeout-minutes'] >= BOUND_MINUTES + 5);
    for (const [name, job] of Object.entries(jobs)) {
      if (name !== 'plan') assert.ok([job.needs].flat().includes('plan'), name);
    }
  });

  it('publishes from the environment npm names, and says so on a refusal', () => {
    // npm compares the name to the letter with its trusted publisher's, and
    // docs/contributing.md says what to type there.
    assert.equal(jobs.publish.environment, 'npm');
    const publish = jobs.publish.steps.findIndex((step) => step.id === 'npm');
    assert.match(jobs.publish.steps[publish].run, /^npm publish /);
    const after = jobs.publish.steps[publish + 1];
    assert.equal(after.if, "failure() && steps.npm.outcome == 'failure'");
    assert.match(after.run, /^echo "::error .*the environment npm/);
  });

  it('hands the plan the commit of the tag and the one the run is from', () => {
    const plan = jobs.plan.steps.find((step) => step.id === 'plan');
    assert.match(
      plan.run,
      /TAG_COMMIT="\$\(git rev-parse --verify "refs\/tags\/\$TAG\^\{commit\}"\)"/,
    );
    assert.match(
      plan.run,
      /RUN_COMMIT="\$\(git rev-parse --verify --quiet "\$GITHUB_SHA\^\{commit\}" \|\| true\)"/,
    );
    assert.match(
      plan.run,
      /--tag-commit "\$TAG_COMMIT" --run-commit "\$RUN_COMMIT"/,
    );
  });

  it('runs in this repository alone, after the release job and its audit', () => {
    assert.equal(
      jobs.publish.if,
      "github.repository == 'lars-derichter/coursewright'",
    );
    assert.deepEqual(jobs.publish.needs, ['plan', 'release']);
    assert.deepEqual(jobs.release.needs, 'plan');
  });

  it('publishes through a trusted publisher, with provenance and no secret', () => {
    const text = JSON.stringify(jobs.publish);
    assert.doesNotMatch(text, /secrets\./);
    assert.doesNotMatch(text, /NODE_AUTH_TOKEN|NPM_TOKEN/);
    const setup =
      jobs.publish.steps[stepUsing(jobs.publish.steps, 'actions/setup-node')];
    assert.equal(setup.with['registry-url'], 'https://registry.npmjs.org');
    assert.equal(setup.with.cache, undefined, 'no cache in a publishing job');
    const publish = runs(jobs.publish).filter((step) =>
      /npm publish/.test(step.run),
    );
    assert.equal(publish.length, 1);
    assert.equal(publish[0].run, 'npm publish --provenance --tag "$DIST_TAG"');
    // npm refuses the provenance statement of a package whose `repository.url`
    // is not the repository the run happened in, and says so only at the
    // publish.
    const [, repository] = /'([^']+)'/.exec(jobs.publish.if);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'),
    );
    assert.equal(manifest.repository.url, `https://github.com/${repository}`);
  });

  it('checks npm can do that before anything else', () => {
    const [first] = runs(jobs.publish);
    assert.match(
      first.run,
      /release-plan\.js --npm-version "\$\(npm --version\)"/,
    );
  });

  it('skips a version the registry already has, with a notice', () => {
    const steps = runs(jobs.publish);
    const check = steps.find((step) => step.id === 'registry');
    assert.match(check.run, /npm view "coursewright@\$VERSION" version/);
    // scripts/release-starter.js says whether it is there, and writes the
    // notice: a later attempt of the run waits for what an earlier one sent.
    assert.match(
      check.run,
      /release-starter\.js published --version "\$VERSION" --found "\$FOUND" --waited "\$SECONDS" --event "\$GITHUB_EVENT_NAME" --attempt "\$GITHUB_RUN_ATTEMPT"/,
    );
    assert.match(check.run, /grep '\^published=' [^\n]+ >> "\$GITHUB_OUTPUT"/);
    const install = steps.find((step) => /npm ci/.test(step.run));
    assert.equal(install.run, 'npm ci --ignore-scripts');
    for (const step of [
      install,
      steps.find((s) => /npm publish/.test(s.run)),
    ]) {
      assert.equal(step.if, "steps.registry.outputs.published == 'no'");
    }
    assert.ok(steps.indexOf(check) < steps.indexOf(install));
  });

  it('moves no tag: it says whether to, and the owner does', () => {
    // The workflow token cannot move a tag onto a commit that changes a
    // workflow file; see release.yml. The notice names the command, so only
    // the lines that are not an `echo` are commands.
    for (const [name, job] of Object.entries(jobs)) {
      for (const step of runs(job)) {
        for (const line of step.run.split('\n')) {
          if (/^\s*echo /.test(line)) continue;
          assert.doesNotMatch(
            line,
            /git tag (?!--list)|git push[^\n]*(refs\/tags|--tags|--follow-tags)|git\/refs/,
            `${name}: ${line}`,
          );
        }
      }
    }
    const last = runs(jobs.publish).at(-1);
    assert.match(last.run, /\$MAJOR_TAG/);
    assert.match(last.run, /::notice /);
    // The command it names is pasted into a shell, and zsh with extended
    // globbing reads an unquoted `^` as a pattern that matches nothing.
    assert.match(last.run, /git tag -f \$MAJOR_TAG '\$TAG\^\{\}'/);
  });

  it('marks a prerelease as one on GitHub', () => {
    const step = runs(jobs.release).find((s) =>
      /gh release create/.test(s.run),
    );
    assert.equal(step.env.PRERELEASE, '${{ needs.plan.outputs.prerelease }}');
    assert.match(step.run, /gh release create [^\n]*"\$KIND" "\$LATEST"/);
    assert.match(step.run, /gh release edit [^\n]*"\$KIND" "\$LATEST"/);
    // A prerelease unless the plan says otherwise, so a slip here marks a
    // stable release as a prerelease and never a beta as Latest.
    const lines = step.run.split('\n').map((line) => line.trim());
    const kind = lines.filter((line) => /KIND=/.test(line));
    assert.deepEqual(kind, [
      'KIND=--prerelease',
      '[ "$PRERELEASE" = true ] || KIND=--prerelease=false',
    ]);
  });

  it('marks a release as Latest on the word of the plan alone', () => {
    const step = runs(jobs.release).find((s) =>
      /gh release create/.test(s.run),
    );
    assert.equal(step.env.IS_LATEST, '${{ needs.plan.outputs.latest }}');
    const lines = step.run.split('\n').map((line) => line.trim());
    assert.deepEqual(
      lines.filter((line) => /LATEST=/.test(line)),
      ['LATEST=--latest=false', '[ "$IS_LATEST" != true ] || LATEST=--latest'],
    );
  });

  it('ends by saying where latest is, in the words of the plan', () => {
    const says = runs(jobs.publish).find((step) =>
      /LATEST_NOTICE/.test(step.run),
    );
    // One of two, by whether this run published: for a version npm already
    // had, "it goes out under the dist-tag" would be said of nothing.
    assert.deepEqual(
      says.run
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
      [
        'if [ "$PUBLISHED" = yes ]; then',
        'echo "::notice $LATEST_NOTICE_ON_NPM"',
        'else',
        'echo "::notice $LATEST_NOTICE"',
        'fi',
      ],
    );
    assert.equal(says.if, undefined, 'on a re-run as well');
    assert.deepEqual(says.env, {
      PUBLISHED: '${{ steps.registry.outputs.published }}',
    });
    assert.equal(
      jobs.publish.env.LATEST_NOTICE,
      '${{ needs.plan.outputs.latest_notice }}',
    );
    assert.equal(
      jobs.publish.env.LATEST_NOTICE_ON_NPM,
      '${{ needs.plan.outputs.latest_notice_on_npm }}',
    );
    assert.equal(
      jobs.plan.outputs.latest_notice_on_npm,
      '${{ steps.plan.outputs.latest_notice_on_npm }}',
    );
    // The workflow holds no permission to move a dist-tag, and does not try.
    for (const job of Object.values(jobs)) {
      for (const step of runs(job)) {
        assert.doesNotMatch(step.run, /npm dist-tag (add|rm)/);
      }
    }
  });
});

/** How much a permission level allows, so a grant can be compared with a need. */
const LEVEL = { none: 0, read: 1, write: 2 };

/**
 * What a called workflow asks of its caller's token: for each scope, the most
 * any of its jobs asks for, a job without a block of its own taking the
 * workflow's.
 */
function permissionsNeeded(called) {
  const needed = {};
  for (const job of Object.values(called.jobs)) {
    for (const [scope, level] of Object.entries(
      job.permissions || called.permissions || {},
    )) {
      if (LEVEL[level] > (LEVEL[needed[scope]] || 0)) needed[scope] = level;
    }
  }
  return needed;
}

/** `owner/repo/.github/workflows/file@ref`, taken apart, or null. */
function remoteWorkflow(uses) {
  const match =
    /^lars-derichter\/coursewright\/\.github\/workflows\/([^@/]+)@(.+)$/.exec(
      uses,
    );
  return match ? { file: match[1], ref: match[2] } : null;
}

/** Every job of a workflow that calls another one, with its target file. */
function callingJobs(parsed) {
  return Object.entries(parsed.jobs)
    .filter(([, job]) => typeof job.uses === 'string')
    .map(([jobName, job]) => {
      const remote = remoteWorkflow(job.uses);
      const local = /^\.\/\.github\/workflows\/([^/]+)$/.exec(job.uses);
      return {
        jobName,
        job,
        file: remote ? remote.file : local && local[1],
        ref: remote ? remote.ref : null,
      };
    });
}

/**
 * The starter's workflows are thin callers of this repository's reusable ones,
 * which a course runs at the ref they name. Nothing runs them here, and a
 * caller that names a file, an input or a ref that is not there fails in every
 * course at once, the first time it pushes.
 */
describe('the workflows a course calls', () => {
  const starterPackage = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'starter', 'package.json'), 'utf8'),
  );
  // The ref follows the major line the starter installs: `^2.0.0` calls `@v2`.
  const major = /^\^(\d+)\./.exec(starterPackage.dependencies.coursewright);
  const promisedRef = major && `v${major[1]}`;
  const callers = [
    ...workflowNames(STARTER_WORKFLOWS).map((name) => [
      `starter/${name}`,
      workflow(name, STARTER_WORKFLOWS),
    ]),
    ['site.yml', workflow('site.yml')],
  ];

  it('pins the starter to the major line it installs, as the docs say', () => {
    assert.ok(promisedRef, 'starter/package.json depends on coursewright ^N');
    const hosting = fs.readFileSync(
      path.join(ROOT, 'docs', 'hosting.md'),
      'utf8',
    );
    assert.match(hosting, new RegExp(`@${promisedRef}\\b`));
    for (const name of workflowNames(STARTER_WORKFLOWS)) {
      const calls = callingJobs(workflow(name, STARTER_WORKFLOWS));
      assert.ok(calls.length > 0, `${name} calls no workflow`);
      for (const { jobName, job, ref } of calls) {
        assert.ok(remoteWorkflow(job.uses), `${name}: ${jobName}: ${job.uses}`);
        assert.equal(ref, promisedRef, `${name}: ${jobName}`);
      }
    }
  });

  it('publishes from main alone, and checks every push', () => {
    // A deploy from any other branch would publish work in progress, and
    // coursewright.md shows released states only.
    const publishes = { push: { branches: ['main'] }, workflow_dispatch: null };
    assert.deepEqual(workflow('deploy.yml', STARTER_WORKFLOWS).on, publishes);
    assert.deepEqual(workflow('site.yml').on, publishes);
    assert.deepEqual(workflow('course-checks.yml', STARTER_WORKFLOWS).on, {
      push: null,
      workflow_dispatch: null,
    });
  });

  it('gives the starter a caller for each workflow a course runs', () => {
    const called = workflowNames(STARTER_WORKFLOWS).flatMap((name) =>
      callingJobs(workflow(name, STARTER_WORKFLOWS)).map((call) => call.file),
    );
    assert.deepEqual(called.sort(), ['course-checks.yml', 'deploy.yml']);
  });

  it('keeps every starter caller a caller and nothing more', () => {
    // A step in a course's own copy would be a step `npx coursewright upgrade`
    // has to carry from release to release; the steps belong in the called
    // workflow, which moves with the engine by itself.
    const allowed = ['uses', 'with', 'permissions', 'needs', 'if'];
    for (const name of workflowNames(STARTER_WORKFLOWS)) {
      for (const [jobName, job] of Object.entries(
        workflow(name, STARTER_WORKFLOWS).jobs,
      )) {
        const extra = Object.keys(job).filter((key) => !allowed.includes(key));
        assert.deepEqual(extra, [], `starter/${name}: ${jobName}`);
      }
    }
  });

  for (const [name, parsed] of callers) {
    for (const { jobName, job, file } of callingJobs(parsed)) {
      describe(`${name}: ${jobName}`, () => {
        const target = () => workflow(file);

        it('calls a reusable workflow that exists', () => {
          assert.ok(file, job.uses);
          assert.ok(fs.existsSync(path.join(WORKFLOWS, file)), file);
          assert.ok(target().on.workflow_call, `${file} has no workflow_call`);
        });

        it('passes only inputs it declares, every required one included', () => {
          const inputs = target().on.workflow_call.inputs || {};
          const given = Object.keys(job.with || {});
          assert.deepEqual(
            given.filter((key) => !(key in inputs)),
            [],
            `inputs ${file} does not declare`,
          );
          for (const [key, input] of Object.entries(inputs)) {
            if (input.required && input.default === undefined) {
              assert.ok(given.includes(key), `${file} requires ${key}`);
            }
          }
        });

        it('needs no secret passed in', () => {
          assert.equal(target().on.workflow_call.secrets, undefined, file);
          assert.equal(job.secrets, undefined);
        });

        it('grants the token everything the called jobs ask for', () => {
          // A called workflow can narrow its caller's token, never widen it,
          // and a shortfall fails the run before any job starts.
          const granted = job.permissions || parsed.permissions;
          for (const [scope, level] of Object.entries(
            permissionsNeeded(target()),
          )) {
            assert.ok(
              LEVEL[granted[scope]] >= LEVEL[level],
              `${file} needs ${scope}: ${level}, the caller grants ` +
                `${granted[scope] || 'none'}`,
            );
          }
        });
      });
    }
  }

  it('lets every input of a reusable workflow be left out', () => {
    // A caller as short as the starter's passes nothing, so each input needs
    // a default that serves a course as it comes.
    for (const name of workflowNames(WORKFLOWS)) {
      const on = workflow(name).on || {};
      if (!on.workflow_call) continue;
      for (const [key, input] of Object.entries(
        on.workflow_call.inputs || {},
      )) {
        assert.equal(input.required, false, `${name}: ${key}`);
        assert.notEqual(input.default, undefined, `${name}: ${key}`);
      }
    }
  });
});
