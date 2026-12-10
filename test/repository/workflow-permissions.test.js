const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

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
  it('grants contents: write to their release job alone', () => {
    assert.deepEqual(Object.keys(workflow('release.yml').jobs), [
      'release',
      'starter',
    ]);
    assert.deepEqual(Object.keys(workflow('release-extension.yml').jobs), [
      'release',
    ]);
    for (const name of ['release.yml', 'release-extension.yml']) {
      const { jobs } = workflow(name);
      assert.deepEqual(jobs.release.permissions, { contents: 'write' }, name);
    }
    assert.deepEqual(workflow('release.yml').jobs.starter.permissions, {
      contents: 'read',
    });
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
    // procedure moves to every 2.x release. Moving it must start nothing, and
    // `v*` matched it: the engine release would have run on every move.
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

  it('runs in the tooling repository alone, and never for a prerelease', () => {
    const condition = job().if.replace(/\s+/g, ' ');
    assert.match(condition, /endsWith\(github\.repository, '\/coursewright'\)/);
    assert.match(
      condition,
      /!contains\(inputs\.tag \|\| github\.ref_name, '-'\)/,
    );
  });

  it('runs after the release job', () => {
    const needs = [].concat(job().needs);
    assert.ok(needs.includes('release'), `needs: ${needs.join(', ')}`);
  });

  it('is inert, with a notice, until the deploy key is set', () => {
    const [first, ...rest] = job().steps;
    assert.equal(first.id, 'setup');
    // Whether the secret is set, never its value.
    assert.deepEqual(envValues(first), [
      "${{ secrets.STARTER_DEPLOY_KEY != '' }}",
    ]);
    assert.match(first.run, /::notice /);
    assert.match(first.run, /STARTER_DEPLOY_KEY/);
    for (const step of rest) {
      assert.match(
        step.if || '',
        /steps\.(setup\.outputs\.ready|commit\.outputs\.push) == 'true'/,
        step.name || step.uses || step.id,
      );
    }
  });

  it('checks the package is on npm before it builds', () => {
    const { steps } = job();
    const check = steps.findIndex(
      (step) => typeof step.run === 'string' && /npm view/.test(step.run),
    );
    const build = steps.findIndex(
      (step) =>
        typeof step.run === 'string' &&
        /scripts\/publish-starter\.js/.test(step.run),
    );
    assert.ok(check >= 0, 'a step asks the registry for the version');
    assert.match(steps[check].run, /::error /);
    assert.match(steps[check].run, /exit 1/);
    assert.ok(build > check, 'the build comes after the registry check');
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
    // A step in a course's own copy would be a step `npx course upgrade`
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
