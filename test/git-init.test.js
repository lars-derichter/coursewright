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

describe('git as the tests run it', () => {
  // Item 6 of the review of phase 6's fifth round: with `commit.gpgsign` on
  // for the user, every commit of a test was signed, and one failed under load
  // because gpg could not start.
  it('reads nothing from the configuration of the machine', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-git-settings-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const settings = path.join(dir, '.gitconfig');
    const signer = path.join(dir, 'no-such-gpg').split(path.sep).join('/');
    fs.writeFileSync(
      settings,
      `[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = ${signer}\n`,
    );
    const repository = path.join(dir, 'course');
    fs.mkdirSync(repository);
    fs.writeFileSync(path.join(repository, 'a.md'), 'a\n');

    const { status, stderr } = spawnSync(
      process.execPath,
      [
        '-e',
        'require(process.argv[1]).commitAll(process.argv[2])',
        path.join(TESTS, 'helpers', 'legacy-course.js'),
        repository,
      ],
      {
        env: { ...process.env, GIT_CONFIG_GLOBAL: settings },
        encoding: 'utf8',
      },
    );
    assert.equal(status, 0, stderr);
  });

  it('is set up in every file that makes a repository or runs git in one', () => {
    const runGit = fs
      .readdirSync(TESTS, { recursive: true })
      .map((name) => name.split(path.sep).join('/'))
      .filter((name) => name.endsWith('.js'))
      .filter((name) => {
        const source = fs.readFileSync(path.join(TESTS, name), 'utf8');
        return (
          /(?:spawn|exec\w*|run)(?:Sync)?\(\s*'git'/.test(source) &&
          !/helpers\/(?:git-init|legacy-course)'|'\.\/git-init'/.test(source)
        );
      });
    // These list the files of this repository, which git may refuse to read
    // without the `safe.directory` of the machine.
    assert.deepEqual(
      runGit.filter((name) => name !== 'helpers/git-init.js'),
      ['project/starter.test.js', 'repository/docs-labels.test.js'],
    );
  });
});
