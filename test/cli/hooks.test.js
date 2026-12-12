const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { takesLock } = require('../../cli/project-lock');
const { requiresMatchingCourse } = require('../../cli/canvas/sync-state-guard');
const { PRE_PUSH } = require('../../cli/hooks');

const CLI = path.resolve(__dirname, '../../cli/index.js');

const made = [];
afterEach(() => {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
});

function project() {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cw-hooks-')),
  );
  made.push(dir);
  fs.writeFileSync(path.join(dir, 'course.config.yml'), 'title: Hooks\n');
  fs.mkdirSync(path.join(dir, 'course'));
  return dir;
}

function course(dir, args) {
  // GIT_CEILING_DIRECTORIES keeps git from finding a repository above the
  // temp folder, such as a home folder kept in git.
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    env: {
      ...process.env,
      CW_PROJECT_ROOT: dir,
      GIT_CEILING_DIRECTORIES: path.dirname(dir),
    },
    encoding: 'utf8',
  });
}

describe('npx coursewright hooks install', () => {
  it("copies the package's pre-push hook into the git folder", () => {
    const dir = project();
    const init = spawnSync('git', ['init', '--quiet'], { cwd: dir });
    assert.equal(init.status, 0);
    const run = course(dir, ['hooks', 'install']);
    assert.equal(run.status, 0, run.stderr);
    const hook = path.join(dir, '.git', 'hooks', 'pre-push');
    assert.equal(
      fs.readFileSync(hook, 'utf8'),
      fs.readFileSync(PRE_PUSH, 'utf8'),
    );
    if (process.platform !== 'win32') {
      assert.ok(fs.statSync(hook).mode & 0o100, 'the hook is executable');
    }
    assert.match(run.stdout, /Installed the pre-push hook/);
    assert.match(fs.readFileSync(hook, 'utf8'), /npm run --silent check/);
  });

  it('says so, and succeeds, outside a git repository', () => {
    const dir = project();
    const run = course(dir, ['hooks', 'install']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Not a git repository/);
    assert.ok(!fs.existsSync(path.join(dir, '.git')));
  });

  it('takes no lock and skips the sync-state check', () => {
    assert.equal(takesLock('hooks install', {}), false);
    assert.equal(requiresMatchingCourse('hooks install'), false);
  });
});
