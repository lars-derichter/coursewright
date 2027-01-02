const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const { builtinModules } = require('module');
const fs = require('fs');
const path = require('path');

const starter = require('../../lib/project/starter');
const { childEnv, npmInvocation } = require('../../lib/project/npm');
const { tempDir } = require('../helpers/temp-dir');

const ROOT = path.join(__dirname, '..', '..');
const STARTER = path.join(ROOT, 'starter');
const TEMPLATES = path.join(ROOT, 'templates');

/** What scripts/publish-starter.js lists, in tarball mode. */
const TRACKED = execFileSync(
  'git',
  [
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    'starter',
  ],
  { cwd: ROOT, encoding: 'utf8' },
)
  .split('\0')
  .filter((file) => file && fs.existsSync(path.join(ROOT, file)))
  .map((file) => file.slice('starter/'.length));

/**
 * The starter as npm installs it: what `files` in package.json packs, which
 * test/release-hygiene.test.js holds to git, under the name npm gives a
 * `.gitignore`.
 */
function installedStarter() {
  const dir = tempDir('cw-starter-');
  for (const file of TRACKED) {
    if ([starter.HOME, ...starter.DEMO_ONLY].includes(file)) continue;
    const to = path.join(
      dir,
      file === '.gitignore' ? '.npmignore' : path.join(...file.split('/')),
    );
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(STARTER, file), to);
  }
  return dir;
}

/** A course laid out from `starterDir`, as `{ path: bytes }`. */
function course(starterDir, files) {
  const out = tempDir('cw-course-');
  starter.layOutCourse({
    starterDir,
    files,
    templatesDir: TEMPLATES,
    out,
    version: '2.1.0',
  });
  return Object.fromEntries(
    starter
      .listTree(out)
      .map((file) => [file, fs.readFileSync(path.join(out, file), 'latin1')]),
  );
}

describe('a course from the starter', () => {
  it('is the same from an installed package as from the checkout', () => {
    // `new` reads the one and scripts/publish-starter.js the other. The skills
    // and the records come after this, and `npm run test:pack` compares the
    // two finished trees.
    const installed = installedStarter();
    const fromPackage = course(installed, starter.shippedFiles(installed));
    const fromCheckout = course(STARTER, TRACKED);
    assert.deepEqual(Object.keys(fromPackage), Object.keys(fromCheckout));
    for (const [file, bytes] of Object.entries(fromCheckout)) {
      assert.ok(fromPackage[file] === bytes, `${file} differs`);
    }
    assert.ok('.gitignore' in fromPackage);
  });

  it('opens on the course-home template and names the engine it came from', () => {
    const made = course(STARTER, TRACKED);
    assert.equal(
      made['course/index.md'],
      fs.readFileSync(path.join(TEMPLATES, 'course-index-en.md'), 'latin1'),
    );
    assert.ok(!('course/_files/buymeacoffee.svg' in made));
    const shipped = JSON.parse(
      fs.readFileSync(path.join(STARTER, 'package.json'), 'utf8'),
    );
    shipped.dependencies.coursewright = '^2.1.0';
    assert.deepEqual(JSON.parse(made['package.json']), shipped);
  });

  it('takes nothing along that a run of the starter left beside it', () => {
    // `new` run from a checkout, whose starter/ a live sync was run in.
    const dir = installedStarter();
    const expected = starter.shippedFiles(dir);
    for (const file of [
      '.env',
      '.env.tmp',
      '.canvas-sync.json',
      '.canvas-sync.json.tmp-1',
      '.canvas-sync.lock',
      '.DS_Store',
      'course/.DS_Store',
      'node_modules/x/index.js',
      'build/index.html',
      '.docusaurus/x.js',
      'exports/a.pdf',
    ]) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), 'x');
    }
    assert.deepEqual(starter.shippedFiles(dir), expected);
    assert.ok(expected.includes('.env.example'));
  });
});

describe('the list of a tree', () => {
  it('holds a folder with more files than one call takes arguments', (t) => {
    // An installed course has a `node_modules` of well over a hundred thousand
    // files, and a list built with `push(...files)` hands each of them to one
    // call: "Maximum call stack size exceeded". No such folder is made here;
    // the listing of one is answered in its place.
    const dir = tempDir('cw-tree-');
    const many = 300000;
    const entry = (name, isDirectory) => ({
      name,
      isDirectory: () => isDirectory,
    });
    t.mock.method(fs, 'readdirSync', (folder) =>
      folder === path.join(dir, '')
        ? [entry('node_modules', true), entry('package.json', false)]
        : Array.from({ length: many }, (_, index) => entry(`f${index}`, false)),
    );
    const files = starter.listTree(dir);
    assert.equal(files.length, many + 1);
    assert.equal(files.at(-1), 'package.json');
    assert.equal(files[0], 'node_modules/f0');
  });
});

describe('the modules the release script requires', () => {
  it('use Node built-ins only: the starter job installs nothing', () => {
    for (const name of ['starter.js', 'npm.js']) {
      const source = fs.readFileSync(
        path.join(ROOT, 'lib', 'project', name),
        'utf8',
      );
      for (const [, specifier] of source.matchAll(/require\('([^']+)'\)/g)) {
        assert.ok(builtinModules.includes(specifier), `${name}: ${specifier}`);
      }
    }
  });
});

describe('npm started by a program of ours', () => {
  it('goes through the shell on Windows, as one quoted line', () => {
    const args = ['install', 'C:\\my course\\one.tgz'];
    assert.deepEqual(npmInvocation(args, { windows: true }), {
      command: 'npm.cmd install "C:\\my course\\one.tgz"',
      args: [],
      shell: true,
    });
    assert.deepEqual(npmInvocation(args, { windows: false }), {
      command: 'npm',
      args,
      shell: false,
    });
  });

  it('is not told the folder or the flags of an npm around it', () => {
    assert.deepEqual(
      childEnv({
        HOME: '/home/a',
        CW_PROJECT_ROOT: '/elsewhere',
        INIT_CWD: '/elsewhere',
        npm_lifecycle_event: 'test',
        npm_config_local_prefix: '/elsewhere',
        npm_config_cache: '/cache',
        NPM_CONFIG_REGISTRY: 'https://registry.example.org/',
      }),
      {
        HOME: '/home/a',
        npm_config_cache: '/cache',
        NPM_CONFIG_REGISTRY: 'https://registry.example.org/',
      },
    );
  });
});
