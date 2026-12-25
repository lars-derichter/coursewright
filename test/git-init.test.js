const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { commitAll } = require('./helpers/legacy-course');

const TESTS = __dirname;

describe("the repositories the tests make, and git's own maintenance", () => {
  // Defect d of the review of phase 6: a lock file git's maintenance left in
  // `.git/` failed a test that compares that folder now and then.
  it('is off in the config of the repository, and nowhere else', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-git-init-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    // A home of its own, which would show a setting written for the user.
    const home = path.join(dir, 'home');
    fs.mkdirSync(home);
    const saved = {
      HOME: process.env.HOME,
      GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
    };
    t.after(() => {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
    process.env.HOME = home;
    process.env.GIT_CONFIG_GLOBAL = path.join(home, '.gitconfig');

    const repository = path.join(dir, 'course');
    fs.mkdirSync(repository);
    fs.writeFileSync(path.join(repository, 'a.md'), 'a\n');
    commitAll(repository);

    for (const [key, value] of [
      ['gc.auto', '0'],
      ['maintenance.auto', 'false'],
    ]) {
      const { stdout } = spawnSync('git', ['config', '--local', key], {
        cwd: repository,
        encoding: 'utf8',
      });
      assert.equal(stdout.trim(), value, key);
    }
    assert.deepEqual(fs.readdirSync(home), []);
  });

  it('is turned off by the one helper that runs `git init`', () => {
    const makers = fs
      .readdirSync(TESTS, { recursive: true })
      .filter((name) => name.endsWith('.js'))
      .filter((name) =>
        /\[\s*'init',\s*'(?:-q|--quiet)'|git\w*\(\[?'init'/i.test(
          fs.readFileSync(path.join(TESTS, name), 'utf8'),
        ),
      )
      .map((name) => name.split(path.sep).join('/'))
      .filter((name) => name !== 'git-init.test.js');
    assert.deepEqual(makers, ['helpers/git-init.js']);
  });
});
