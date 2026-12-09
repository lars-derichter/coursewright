const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MODULE = path.resolve(__dirname, '../../cli/project-root.js');
const REPO = path.resolve(__dirname, '../..');

/** What a fresh process started in `cwd` with `env` sees in `module`. */
function resolvedFrom(cwd, env, module = MODULE) {
  const run = spawnSync(
    process.execPath,
    [
      '-e',
      `const r = require(${JSON.stringify(module)});
       process.stdout.write(JSON.stringify({
         root: r.PROJECT_ROOT,
         packageRoot: r.PACKAGE_ROOT,
         found: r.PROJECT_FOUND,
         source: r.PROJECT_ROOT_SOURCE,
       }))`,
    ],
    { cwd, env, encoding: 'utf8', timeout: 30000 },
  );
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

function rootFrom(cwd, env) {
  return resolvedFrom(cwd, env).root;
}

/**
 * A copy of `cli/project-root.js` in a package folder that is not a project,
 * the way the module sits once Coursewright is installed as a dependency.
 */
function installedCopy(dir) {
  fs.mkdirSync(path.join(dir, 'cli'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  fs.copyFileSync(MODULE, path.join(dir, 'cli', 'project-root.js'));
  fs.copyFileSync(
    path.join(REPO, 'lib', 'errors.js'),
    path.join(dir, 'lib', 'errors.js'),
  );
  return path.join(dir, 'cli', 'project-root.js');
}

describe('PROJECT_ROOT', () => {
  const env = { ...process.env };
  delete env.CW_PROJECT_ROOT;

  let scratch;
  before(() => {
    scratch = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'cw-project-root-')),
    );
  });
  after(() => fs.rmSync(scratch, { recursive: true, force: true }));

  it('is starter/ from inside it, whatever the working directory', () => {
    const starter = path.join(REPO, 'starter');
    assert.equal(rootFrom(starter, env), starter);
    assert.equal(rootFrom(path.join(starter, 'course'), env), starter);
  });

  it('is none at the root of this checkout, which is the package only', () => {
    const seen = resolvedFrom(REPO, env);
    assert.equal(seen.found, false);
    assert.equal(seen.source, null);
  });

  it('is none from outside any project', () => {
    const elsewhere = fs.mkdtempSync(path.join(scratch, 'elsewhere-'));
    assert.deepEqual(resolvedFrom(elsewhere, env), {
      root: elsewhere,
      packageRoot: REPO,
      found: false,
      source: null,
    });
  });

  it('ignores a nearer package.json, such as starter code in a lesson', () => {
    // The walk up from cwd used to stop here and serve this folder's course/.
    const nested = fs.mkdtempSync(path.join(scratch, 'nested-pkg-'));
    fs.writeFileSync(path.join(nested, 'package.json'), '{}\n');
    fs.mkdirSync(path.join(nested, 'course'));
    assert.equal(resolvedFrom(nested, env).found, false);
  });

  it('is the nearest folder above the working directory with course.config.yml', () => {
    const project = fs.mkdtempSync(path.join(scratch, 'project-'));
    fs.writeFileSync(path.join(project, 'course.config.yml'), 'title: X\n');
    const deep = path.join(project, 'course', '01-intro', '_files', 'starter');
    fs.mkdirSync(deep, { recursive: true });
    // Starter code with a package.json of its own changes nothing.
    fs.writeFileSync(path.join(deep, 'package.json'), '{}\n');

    for (const cwd of [project, deep]) {
      const seen = resolvedFrom(cwd, env);
      assert.equal(seen.root, project);
      assert.equal(seen.source, 'cwd');
      assert.equal(seen.packageRoot, REPO);
    }
  });

  it('takes CW_PROJECT_ROOT when the test suite sets it, marker or not', () => {
    const fixture = fs.mkdtempSync(path.join(scratch, 'env-'));
    const seen = resolvedFrom(REPO, { ...env, CW_PROJECT_ROOT: fixture });
    assert.equal(seen.root, fs.realpathSync(fixture));
    assert.equal(seen.source, 'env');
  });

  describe('installed as a dependency', () => {
    let module;
    let packageRoot;
    before(() => {
      packageRoot = path.join(scratch, 'node_modules', 'coursewright');
      module = installedCopy(packageRoot);
    });

    it('finds the project from the working directory, not from its own files', () => {
      const project = fs.mkdtempSync(path.join(scratch, 'thin-'));
      fs.writeFileSync(path.join(project, 'course.config.yml'), '');
      const seen = resolvedFrom(project, env, module);
      assert.equal(seen.root, project);
      assert.equal(seen.packageRoot, packageRoot);
    });

    it('loads without a project, and says it found none', () => {
      // `--help`, `--version` and `paths` have to work anywhere, so loading
      // the module never throws; the CLI refuses in a preAction hook instead.
      const elsewhere = fs.mkdtempSync(path.join(scratch, 'none-'));
      const seen = resolvedFrom(elsewhere, env, module);
      assert.equal(seen.found, false);
      assert.equal(seen.source, null);
      assert.equal(seen.root, elsewhere);
    });

    it('is a 1.x project of its own with a course/ folder and no config file', () => {
      // course.config.yml is optional in 1.x: a missing one means all defaults.
      // A course that deleted it still has to be found from any folder.
      const legacyRoot = path.join(scratch, 'legacy', 'coursewright');
      const legacy = installedCopy(legacyRoot);
      fs.mkdirSync(path.join(legacyRoot, 'course'));
      const elsewhere = fs.mkdtempSync(path.join(scratch, 'legacy-cwd-'));
      assert.deepEqual(resolvedFrom(elsewhere, env, legacy), {
        root: legacyRoot,
        packageRoot: legacyRoot,
        found: true,
        source: 'package',
      });
    });

    it('refuses through assertProjectFound with a message naming the marker', () => {
      const elsewhere = fs.mkdtempSync(path.join(scratch, 'refuse-'));
      const run = spawnSync(
        process.execPath,
        ['-e', `require(${JSON.stringify(module)}).assertProjectFound()`],
        { cwd: elsewhere, env, encoding: 'utf8', timeout: 30000 },
      );
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /RefusalError: No Coursewright project here/);
      assert.match(run.stderr, /course\.config\.yml/);
    });
  });
});

describe('the CLI outside a project', () => {
  const env = { ...process.env };
  delete env.CW_PROJECT_ROOT;

  let scratch;
  let cli;
  let elsewhere;
  let linked = true;
  before(() => {
    // This checkout is a project from any folder (the 1.x fallback), so the
    // CLI is run through a package folder that is not one: links to the code,
    // with Node told to keep the linked path as `__dirname`.
    scratch = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'cw-no-project-')),
    );
    const pkg = path.join(scratch, 'pkg');
    elsewhere = path.join(scratch, 'elsewhere');
    fs.mkdirSync(pkg);
    fs.mkdirSync(elsewhere);
    fs.copyFileSync(
      path.join(REPO, 'package.json'),
      path.join(pkg, 'package.json'),
    );
    try {
      for (const dir of ['cli', 'lib', 'node_modules']) {
        fs.symlinkSync(path.join(REPO, dir), path.join(pkg, dir), 'junction');
      }
    } catch {
      linked = false;
    }
    cli = path.join(pkg, 'cli', 'index.js');
  });
  after(() => fs.rmSync(scratch, { recursive: true, force: true }));

  function run(...args) {
    return spawnSync(
      process.execPath,
      ['--preserve-symlinks', '--preserve-symlinks-main', cli, ...args],
      { cwd: elsewhere, env, encoding: 'utf8', timeout: 30000 },
    );
  }

  it('prints --help and --version', (t) => {
    if (!linked) return t.skip('cannot create links here');
    for (const flag of ['--help', '--version']) {
      const result = run(flag);
      assert.equal(result.status, 0, result.stderr);
    }
  });

  it('refuses a command that needs a project, naming the marker', (t) => {
    if (!linked) return t.skip('cannot create links here');
    const result = run('validate');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No Coursewright project here/);
    assert.match(result.stderr, /course\.config\.yml/);
    assert.doesNotMatch(result.stderr, /at .*\.js:\d+/, 'no stack trace');
  });
});
