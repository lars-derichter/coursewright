const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MODULE = path.resolve(__dirname, '../../cli/project-root.js');
const REPO = path.resolve(__dirname, '../..');

/** PROJECT_ROOT as a fresh process started in `cwd` with `env` sees it. */
function rootFrom(cwd, env) {
  const run = spawnSync(
    process.execPath,
    [
      '-e',
      `process.stdout.write(require(${JSON.stringify(MODULE)}).PROJECT_ROOT)`,
    ],
    { cwd, env, encoding: 'utf8', timeout: 30000 },
  );
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

describe('PROJECT_ROOT', () => {
  const env = { ...process.env };
  delete env.CW_PROJECT_ROOT;

  it('is the folder above cli/, whatever the working directory', () => {
    assert.equal(rootFrom(REPO, env), REPO);
    assert.equal(rootFrom(path.join(REPO, 'course'), env), REPO);
  });

  it('ignores a nearer package.json, such as starter code in a lesson', () => {
    // The walk up from cwd used to stop here and serve this folder's course/.
    const nested = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-nested-pkg-'));
    try {
      fs.writeFileSync(path.join(nested, 'package.json'), '{}\n');
      fs.mkdirSync(path.join(nested, 'course'));
      assert.equal(rootFrom(nested, env), REPO);
    } finally {
      fs.rmSync(nested, { recursive: true, force: true });
    }
  });

  it('takes CW_PROJECT_ROOT when the test suite sets it', () => {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-root-env-'));
    try {
      assert.equal(
        rootFrom(REPO, { ...env, CW_PROJECT_ROOT: fixture }),
        fs.realpathSync.native(fixture),
      );
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true });
    }
  });
});
