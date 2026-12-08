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
