const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { Linter } = require('eslint');

const { tempDir } = require('../helpers/temp-dir');

const ROOT = path.join(__dirname, '..', '..');
const CLI = path.join(ROOT, 'cli', 'index.js');
const CHECK = path.join(ROOT, 'cli', 'node-version.js');
const PRELOAD = path.join(
  __dirname,
  '..',
  'helpers',
  'node-version-preload.js',
);
const NEEDED = require('../../package.json').engines.node;

/** A folder of the test's own, so a command that did start writes there. */
const HERE = fs.realpathSync(tempDir('cw-node-'));

/** The CLI, run by this Node.js while it says it is `version`. */
function runAs(version, ...args) {
  const result = spawnSync(
    process.execPath,
    ['--require', PRELOAD, CLI, ...args],
    {
      cwd: HERE,
      env: { ...process.env, CW_TEST_NODE_VERSION: version },
      encoding: 'utf8',
      timeout: 60000,
    },
  );
  return { status: result.status, out: result.stdout, err: result.stderr };
}

describe('a Node.js older than the one Coursewright needs', () => {
  it('is what `engines` in package.json names, in the one form the check reads', () => {
    assert.match(NEEDED, /^>=\d+\.\d+\.\d+$/);
  });

  it('is told which one is needed, and no command starts', () => {
    const [major] = NEEDED.slice(2).split('.');
    for (const version of ['18.20.8', '22.24.0', `${major - 1}.99.99`]) {
      for (const args of [['--version'], ['paths'], ['new', 'a-course']]) {
        const { status, out, err } = runAs(version, ...args);
        assert.equal(status, 1, `${version} ${args.join(' ')}`);
        assert.equal(out, '');
        assert.equal(
          err,
          `Coursewright needs Node.js ${major} or later, and this is Node.js ${version}.\n` +
            'Install the LTS version from https://nodejs.org/, open a new terminal and\n' +
            'run the command again. `node --version` says which one answers there.\n',
        );
      }
    }
    assert.deepEqual(fs.readdirSync(HERE), []);
  });

  it('is not the one that is needed, nor a later one', () => {
    const [major] = NEEDED.slice(2).split('.').map(Number);
    for (const version of [
      NEEDED.slice(2),
      `${major}.0.1`,
      `${major + 2}.1.0`,
    ]) {
      const { status, out, err } = runAs(version, '--version');
      assert.equal(status, 0, version + err);
      assert.equal(out.trim(), require('../../package.json').version);
    }
  });

  it('compares numbers, part by part', () => {
    const { tooOld } = require(CHECK);
    assert.equal(tooOld('9.11.2', '>=24.0.0'), true);
    assert.equal(tooOld('100.0.0', '>=24.0.0'), false);
    assert.equal(tooOld('24.1.9', '>=24.2.0'), true);
    assert.equal(tooOld('24.10.0', '>=24.2.0'), false);
    assert.equal(tooOld('24.2.0', '>=24.2.1'), true);
    assert.equal(tooOld('24.2.1', '>=24.2.1'), false);
    // A prerelease or a nightly of the version needed is that version.
    assert.equal(tooOld('24.0.0-nightly2025', '>=24.0.0'), false);
    // A range it cannot read stops nobody.
    assert.equal(tooOld('18.0.0', '^24.0.0 || >=26'), false);
  });

  /**
   * Node.js parses a whole file before it runs its first line, so the check
   * speaks only when the file that holds it, and the entry that requires it
   * first, are written in what the oldest Node.js anybody still has can read.
   * ECMAScript 2017 is what Node.js 8 reads: no optional chaining, no optional
   * `catch` binding, no object spread.
   */
  it('is read by the entry and the check, which keep to ECMAScript 2017', () => {
    const linter = new Linter();
    for (const file of [CLI, CHECK]) {
      const code = fs.readFileSync(file, 'utf8').replace(/^#!.*/, '');
      const errors = linter
        .verify(code, {
          languageOptions: { ecmaVersion: 2017, sourceType: 'commonjs' },
        })
        .filter((message) => message.fatal)
        .map((message) => `${message.line}: ${message.message}`);
      assert.deepEqual(errors, [], path.relative(ROOT, file));
    }
  });

  it('is checked before the entry requires anything else', () => {
    const source = fs.readFileSync(CLI, 'utf8');
    const first = source.indexOf('require(');
    assert.equal(source.indexOf("require('./node-version')"), first);
  });
});
