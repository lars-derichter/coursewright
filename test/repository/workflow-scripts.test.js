const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');

/**
 * The two shared workflows a course calls run the course's own `npm run
 * build` and `npm run check`, never the CLI directly, because a course hangs
 * steps of its own on them (`prebuild`). The starter ships those scripts once
 * and they are the author's from then on, so a course can lack one. Each
 * workflow names the missing script in a step of its own before it gets
 * there, and that step runs here on a `package.json` with and without them.
 */

const ROOT = path.join(__dirname, '..', '..');
const WORKFLOWS = path.join(ROOT, '.github', 'workflows');
const STEP = 'Check that package.json has the scripts this workflow runs';

const made = [];
afterEach(() => {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
});

/** Every step of every job in a workflow, with the job's steps that run. */
function steps(name) {
  const data = yaml.load(fs.readFileSync(path.join(WORKFLOWS, name), 'utf8'));
  return Object.values(data.jobs).flatMap((job) => job.steps || []);
}

/** The `run:` lines that call an npm script, by script name. */
function npmScripts(name) {
  return steps(name)
    .map((step) => /^npm run (\S+)$/.exec(String(step.run || '').trim()))
    .filter(Boolean)
    .map((match) => match[1]);
}

/** Run the check step, as GitHub would with `shell: node {0}`, in a course. */
function runCheck(name, packageJson) {
  const step = steps(name).find((s) => s.name === STEP);
  assert.ok(step, `${name} has no step "${STEP}"`);
  assert.equal(step.shell, 'node {0}');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-workflow-'));
  made.push(dir);
  fs.writeFileSync(path.join(dir, 'package.json'), packageJson);
  const script = path.join(dir, 'step.js');
  fs.writeFileSync(script, step.run);
  return spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
}

for (const name of ['course-checks.yml', 'deploy.yml']) {
  describe(`${name}: the course scripts it runs`, () => {
    const scripts = npmScripts(name);

    it('runs at least one npm script, each after the check', () => {
      assert.ok(scripts.length > 0);
      const all = steps(name);
      const checkAt = all.findIndex((s) => s.name === STEP);
      for (const script of scripts) {
        const at = all.findIndex((s) => s.run === `npm run ${script}`);
        assert.ok(checkAt < at, `npm run ${script} runs before the check`);
      }
    });

    it('passes a package.json that has them', () => {
      const all = Object.fromEntries(scripts.map((s) => [s, `course ${s}`]));
      const run = runCheck(name, JSON.stringify({ scripts: all }));
      assert.equal(run.status, 0, run.stdout + run.stderr);
    });

    it('fails a package.json without one, and names each missing script', () => {
      const run = runCheck(name, '﻿{ "scripts": { "start": "x" } }');
      assert.equal(run.status, 1, run.stdout + run.stderr);
      for (const script of scripts) {
        assert.match(
          run.stdout,
          new RegExp(
            `::error file=package\\.json::package\\.json has no "${script}" script`,
          ),
        );
        assert.match(run.stdout, new RegExp(`"${script}": "coursewright `));
      }
    });

    it('checks exactly the scripts it runs', () => {
      // One script short of what the workflow runs, each in turn.
      for (const left of scripts) {
        const some = Object.fromEntries(
          scripts.filter((s) => s !== left).map((s) => [s, 'x']),
        );
        const run = runCheck(name, JSON.stringify({ scripts: some }));
        assert.equal(run.status, 1, `${left} missing went unnoticed`);
        assert.match(run.stdout, new RegExp(`has no "${left}" script`));
      }
    });
  });
}

describe('deploy.yml: the checks gate the publication', () => {
  it('runs npm run check before npm run build', () => {
    // C-26: validate's errors (a page linking out of course/ among them) used
    // to sit red in the checks workflow beside a green deploy.
    const runs = steps('deploy.yml').map((step) =>
      String(step.run || '').trim(),
    );
    const check = runs.indexOf('npm run check');
    assert.ok(check >= 0, 'deploy.yml never runs npm run check');
    assert.ok(check < runs.indexOf('npm run build'));
  });
});

describe('the starter ships what the workflows run', () => {
  it('has the five scripts, build and check among them', () => {
    const starter = require(path.join(ROOT, 'starter', 'package.json'));
    assert.deepEqual(Object.keys(starter.scripts), [
      'start',
      'build',
      'serve',
      'check',
      'format',
    ]);
    for (const name of ['course-checks.yml', 'deploy.yml']) {
      for (const script of npmScripts(name)) {
        assert.equal(
          starter.scripts[script],
          `coursewright ${script}`,
          `${name} runs npm run ${script}`,
        );
      }
    }
  });
});
