const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'publish-starter.js');
const {
  DENIED,
  dependencyRange,
  deniedPaths,
  isInside,
  listTree,
  lockfileProblems,
  majorOf,
} = require(SCRIPT);

/**
 * The parts of scripts/publish-starter.js that decide without the network.
 * The build itself installs from npm, so `npm run test:pack` runs it, in
 * tarball mode, and checks the tree it writes.
 */
describe('publish-starter', () => {
  it('names the engine at a caret range of the release', () => {
    assert.equal(dependencyRange('2.0.0'), '^2.0.0');
    assert.equal(dependencyRange('2.1.3-rc.1'), '^2.1.3-rc.1');
    assert.throws(() => dependencyRange('v2.0.0'), /MAJOR\.MINOR\.PATCH/);
    assert.throws(() => dependencyRange('2.0'), /MAJOR\.MINOR\.PATCH/);
  });

  it('reads the major line from a version or a caret range', () => {
    assert.equal(majorOf('2.0.0'), 2);
    assert.equal(majorOf('^2.1.0'), 2);
    assert.equal(majorOf('~2.1.0'), null);
    assert.equal(majorOf(undefined), null);
    // The range the build writes is read back as the line it was built for.
    assert.equal(majorOf(dependencyRange('3.4.5')), 3);
  });

  it('refuses a lockfile that names a tarball, a path or a link', () => {
    const lock = {
      packages: {
        '': { dependencies: { coursewright: '^2.0.0' } },
        'node_modules/react': {
          resolved: 'https://registry.npmjs.org/react/-/react-19.2.8.tgz',
        },
        'node_modules/coursewright': {
          resolved: 'file:../coursewright-2.0.0.tgz',
        },
        'node_modules/local': { resolved: '../local', link: true },
        'node_modules/bundled': { inBundle: true },
      },
    };
    assert.deepEqual(lockfileProblems(lock), [
      'node_modules/coursewright resolves to file:../coursewright-2.0.0.tgz',
      'node_modules/local is a link to ../local',
    ]);
    assert.deepEqual(
      lockfileProblems({
        packages: { 'node_modules/react': lock.packages['node_modules/react'] },
      }),
      [],
    );
  });

  it('denies a path by any of its segments, and nothing by a prefix', () => {
    assert.deepEqual(
      deniedPaths([
        'node_modules/x/index.js',
        'course/01/exports/page.md',
        '.env',
        '.env.example',
        'build/index.html',
        'buildings.md',
        '.docusaurus/x',
        '.canvas-sync.json',
        'course/index.md',
      ]),
      [
        'node_modules/x/index.js',
        'course/01/exports/page.md',
        '.env',
        'build/index.html',
        '.docusaurus/x',
        '.canvas-sync.json',
      ],
    );
    for (const name of [
      'node_modules',
      '.env',
      '.canvas-sync.json',
      'build',
      '.docusaurus',
      'exports',
    ]) {
      assert.ok(DENIED.includes(name), name);
    }
  });

  it('lists a tree without .git, and a link as a file it does not follow', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-starter-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(dir, '.git'));
    fs.writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref\n');
    fs.mkdirSync(path.join(dir, '.agents', 'skills', 'a'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.agents', 'skills', 'a', 'SKILL.md'), '');
    fs.writeFileSync(path.join(dir, 'package.json'), '{}\n');
    fs.mkdirSync(path.join(dir, '.claude'));
    let linked = true;
    try {
      fs.symlinkSync('../.agents/skills', path.join(dir, '.claude', 'skills'));
    } catch {
      linked = false; // Windows without Developer Mode.
    }
    assert.deepEqual(listTree(dir), [
      '.agents/skills/a/SKILL.md',
      ...(linked ? ['.claude/skills'] : []),
      'package.json',
    ]);
  });

  it('refuses to run without a folder to write to', () => {
    const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--out <dir> is required/);
  });

  it('tells a folder inside another from one beside it', (t) => {
    const dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'publish-starter-')),
    );
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(path.join(repo, 'starter'), { recursive: true });
    assert.equal(isInside(repo, repo), true);
    assert.equal(isInside(repo, path.join(repo, 'starter')), true);
    // A folder that does not exist yet, which is what --out usually names.
    assert.equal(isInside(repo, path.join(repo, 'starter', 'new', 'er')), true);
    assert.equal(isInside(repo, path.join(dir, 'out')), false);
    // A sibling whose name starts with the repository's is not inside it.
    assert.equal(isInside(repo, path.join(dir, 'repo-out')), false);
    assert.equal(isInside(repo, dir), false);
    try {
      fs.symlinkSync(path.join(repo, 'starter'), path.join(dir, 'link'));
    } catch {
      return; // Windows without Developer Mode.
    }
    assert.equal(isInside(repo, path.join(dir, 'link', 'new')), true);
  });

  it('refuses a folder inside the repository, and a file', (t) => {
    // Tarball mode, so a version off the starter's major line is a warning
    // and the run gets as far as the folder. starter/ is named because it is
    // not empty: were the check gone, the run would still stop there and
    // write nothing into this checkout.
    const within = spawnSync(
      process.execPath,
      [SCRIPT, '--tarball', '--out', path.join(ROOT, 'starter')],
      { encoding: 'utf8' },
    );
    assert.equal(within.status, 1);
    assert.match(within.stderr, /is inside this repository/);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-starter-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'a-file');
    fs.writeFileSync(file, '');
    const onFile = spawnSync(
      process.execPath,
      [SCRIPT, '--tarball', '--out', file],
      { encoding: 'utf8' },
    );
    assert.equal(onFile.status, 1);
    assert.match(onFile.stderr, /is not a folder/);
  });
});
