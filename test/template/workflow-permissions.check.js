const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const WORKFLOWS = path.join(__dirname, '..', '..', '.github', 'workflows');

/** A workflow file, parsed. */
function workflow(name) {
  return yaml.load(fs.readFileSync(path.join(WORKFLOWS, name), 'utf8'));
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
  const names = fs.readdirSync(WORKFLOWS).filter((f) => f.endsWith('.yml'));

  for (const name of names) {
    it(`${name} defaults to a read-only token`, () => {
      assert.deepEqual(workflow(name).permissions, { contents: 'read' });
    });

    it(`${name} leaves no token in .git/config`, () => {
      for (const [jobName, job] of Object.entries(workflow(name).jobs)) {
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
      for (const [jobName, job] of Object.entries(workflow(name).jobs)) {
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
 * which `*` stands for any run of characters other than `/`. Enough of the
 * syntax for the patterns these workflows use; one it does not cover fails
 * here rather than being guessed at.
 */
function tagMatches(pattern, tag) {
  assert.match(
    pattern,
    /^[A-Za-z0-9._-]*\*?$/,
    `tag filter ${pattern} uses glob syntax this check does not model`,
  );
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\-]/g, '\\$&')
    .replace(/\*/g, '[^/]*');
  return new RegExp(`^${escaped}$`).test(tag);
}

/** Every workflow's `on.push.tags`, by file name. */
function tagTriggers() {
  const names = fs.readdirSync(WORKFLOWS).filter((f) => f.endsWith('.yml'));
  return Object.fromEntries(
    names.map((name) => {
      const on = workflow(name).on || {};
      return [name, (on.push && on.push.tags) || []];
    }),
  );
}

describe('the extension download on the site', () => {
  it('is packaged by deploy.yml in the tooling repository alone', () => {
    // deploy.yml is deliberately not gated: every course publishes its own
    // site with it. So the step that puts coursewright.vsix in the site is
    // gated itself, or every course's site would carry the extension.
    const { steps } = workflow('deploy.yml').jobs.build;
    const packaging = steps.filter(
      (step) => typeof step.run === 'string' && step.run.includes('vsix'),
    );
    assert.equal(packaging.length, 1, 'one step packages the extension');
    assert.equal(
      packaging[0].if,
      "endsWith(github.repository, '/coursewright')",
    );
    assert.match(packaging[0].run, /build\/download\/coursewright\.vsix/);
    const upload = steps.findIndex(
      (step) =>
        typeof step.uses === 'string' &&
        step.uses.startsWith('actions/upload-pages-artifact@'),
    );
    assert.ok(
      steps.indexOf(packaging[0]) < upload,
      'the package has to be in build/ before the site is uploaded',
    );
  });
});

describe('the two release workflows', () => {
  it('grants contents: write to their release job alone', () => {
    for (const name of ['release.yml', 'release-extension.yml']) {
      const { jobs } = workflow(name);
      assert.deepEqual(Object.keys(jobs), ['release'], name);
      assert.deepEqual(jobs.release.permissions, { contents: 'write' }, name);
    }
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
});
