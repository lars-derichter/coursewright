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

  it('takes a folder called course.config.yml for no marker', () => {
    // The marker is a file. A folder of that name used to make a project
    // whose configuration every command then failed to read, with EISDIR.
    const outer = fs.mkdtempSync(path.join(scratch, 'outer-'));
    fs.writeFileSync(path.join(outer, 'course.config.yml'), '');
    const inner = path.join(outer, 'inner');
    fs.mkdirSync(path.join(inner, 'course.config.yml'), { recursive: true });
    // Skipped, so the walk goes on to the real one above it.
    assert.equal(rootFrom(inner, env), outer);

    const alone = fs.mkdtempSync(path.join(scratch, 'folder-marker-'));
    fs.mkdirSync(path.join(alone, 'course.config.yml'));
    assert.equal(resolvedFrom(alone, env).found, false);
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

    it('never serves its own folder, even one that holds a course', () => {
      // The 1.x layout made the package folder the project from anywhere.
      // Nothing ships a course in the package now, and a folder that did
      // would be the wrong project for every run outside it.
      const ownRoot = path.join(scratch, 'own', 'coursewright');
      const own = installedCopy(ownRoot);
      fs.mkdirSync(path.join(ownRoot, 'course'));
      fs.writeFileSync(path.join(ownRoot, 'course.config.yml'), '');
      const elsewhere = fs.mkdtempSync(path.join(scratch, 'own-cwd-'));
      assert.deepEqual(resolvedFrom(elsewhere, env, own), {
        root: elsewhere,
        packageRoot: ownRoot,
        found: false,
        source: null,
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
    // The CLI is run the way an installed one is, from a package folder of
    // its own beside the folder it is run in: links to the code, with Node
    // told to keep the linked path as `__dirname`.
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
      for (const dir of ['cli', 'lib', 'node_modules', 'schemas']) {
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

  /** The command names under `Commands:` in a help text, `help` left out. */
  function commandsIn(help) {
    const names = [];
    let listed = false;
    for (const line of help.split('\n')) {
      if (/^Commands:/.test(line)) listed = true;
      else if (listed && /^ {2}[a-z]/.test(line)) names.push(line.trim());
    }
    return names
      .map((line) => line.split(/[\s|]/)[0])
      .filter((name) => name !== 'help');
  }

  it('refuses every command but paths, and writes nothing', (t) => {
    if (!linked) return t.skip('cannot create links here');
    // `search` gets the argument commander asks for before it runs the hook
    // that refuses; nothing reads it. No command gets as far as a prompt, a
    // file or Canvas, which is the point: the folder stays empty.
    const required = { search: ['keyword'] };
    // `migrate` runs without a project, since what it migrates is not one
    // yet, and refuses an empty folder for a reason of its own.
    const ownRefusal = {
      migrate: /not a course made from the Coursewright 1\.x template/,
      // And `new` makes one, in a folder it has to be given.
      new: /missing required argument 'folder'/,
    };
    const pending = commandsIn(run('--help').stdout).map((name) => [name]);
    const refused = [];
    const allowed = [];
    while (pending.length > 0) {
      const command = pending.shift();
      const name = command.join(' ');
      const result = run(...command, ...(required[name] || []));
      // A group such as `skills` prints its own commands instead of running.
      const nested = commandsIn(result.stdout + result.stderr);
      if (nested.length > 0) {
        pending.push(...nested.map((sub) => [...command, sub]));
      } else if (result.status === 0) {
        allowed.push(name);
      } else {
        assert.equal(result.status, 1, `${name}: ${result.stderr}`);
        assert.match(
          result.stderr,
          ownRefusal[name] || /No Coursewright project here/,
          name,
        );
        refused.push(name);
      }
    }
    assert.deepEqual(allowed, ['paths']);
    assert.ok(refused.length > 30, `only ${refused.length} commands refused`);
    assert.ok(refused.includes('skills install'), refused.join(', '));
    assert.ok(refused.includes('migrate'), refused.join(', '));
    assert.deepEqual(fs.readdirSync(elsewhere), []);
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

describe('docPath', () => {
  const { docPath } = require(MODULE);

  it('names the copy in node_modules in a course that installs the package', (t) => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-path-'));
    t.after(() => fs.rmSync(project, { recursive: true, force: true }));
    fs.writeFileSync(path.join(project, 'course.config.yml'), 'title: X\n');
    const installed = installedCopy(
      path.join(project, 'node_modules', 'coursewright'),
    );
    const run = spawnSync(
      process.execPath,
      [
        '-e',
        `const { docPath } = require(${JSON.stringify(installed)});
         process.stdout.write(JSON.stringify([
           docPath('backups.md'),
           docPath('troubleshooting.md#skills-not-found-on-windows'),
         ]))`,
      ],
      { cwd: project, encoding: 'utf8', timeout: 30000 },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), [
      'node_modules/coursewright/docs/backups.md',
      'node_modules/coursewright/docs/troubleshooting.md#skills-not-found-on-windows',
    ]);
  });

  it('reaches the page from the starter in this repository', () => {
    assert.equal(
      docPath('backups.md', path.join(REPO, 'starter')),
      '../docs/backups.md',
    );
    assert.ok(fs.existsSync(path.join(REPO, 'docs', 'backups.md')));
  });
});
