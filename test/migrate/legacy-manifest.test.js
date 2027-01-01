const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const os = require('os');

const {
  CLASSES,
  GIVEN,
  MANAGED,
  MANIFEST_FILE,
  classify,
  isSafeKey,
  legacyManifest,
} = require('../../lib/migrate/legacy');
const { RefusalError } = require('../../lib/errors');
const { buildManifest, hasTag, TAG } = require('../../scripts/legacy-manifest');

const REPO = path.resolve(__dirname, '../..');
const manifest = legacyManifest();
const keys = [...Object.keys(manifest.files), ...Object.keys(manifest.links)];

describe('the record of what 1.10.0 shipped', () => {
  it('is the tag, regenerated, whenever the tag is in this clone', (t) => {
    if (!hasTag(TAG)) {
      // CI fetches the tag (.github/workflows/test.yml), so there a missing
      // tag is a broken workflow, never a reason to skip.
      assert.ok(
        !process.env.CI,
        `${TAG} is not in this clone, and CI is set: fetch the tag first`,
      );
      t.skip(`${TAG} is not in this clone`);
      return;
    }
    assert.deepEqual(
      JSON.parse(JSON.stringify(buildManifest())),
      manifest,
      'run node scripts/legacy-manifest.js',
    );
  });

  it('ships with the package, and is read only when migrate asks', () => {
    assert.equal(
      path.relative(REPO, MANIFEST_FILE).split(path.sep).join('/'),
      'lib/migrate/legacy-1.10.0.json',
    );
    const pkg = JSON.parse(
      fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'),
    );
    assert.ok(pkg.files.includes('lib/'));
    // No command but migrate may depend on it: the module that knows it
    // loads with every run of the CLI.
    const source = fs.readFileSync(
      path.join(REPO, 'lib', 'migrate', 'legacy.js'),
      'utf8',
    );
    assert.doesNotMatch(source, /require\(['"]\.\/legacy-/);
  });

  it('refuses a missing or damaged record with a sentence, not a stack', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-legacy-'));
    try {
      const file = path.join(dir, 'legacy.json');
      const refuses = (pattern) =>
        assert.throws(
          () => legacyManifest(file),
          (err) => err instanceof RefusalError && pattern.test(err.message),
        );
      refuses(/cannot be read.*reinstall/s);
      fs.writeFileSync(file, '{ "version": "1.10.0", "files": {');
      refuses(/cannot be read.*reinstall/s);
      fs.writeFileSync(file, '{ "version": "1.10.0", "files": {} }');
      refuses(/not in the shape migrate reads.*reinstall/s);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('holds safe paths and sha256 hashes', () => {
    assert.equal(manifest.version, '1.10.0');
    assert.ok(keys.length > 400, `${keys.length} paths`);
    for (const key of keys) assert.ok(isSafeKey(key), key);
    for (const hash of Object.values(manifest.files)) {
      assert.match(hash, /^[0-9a-f]{64}$/);
    }
    for (const hashes of Object.values(manifest.history)) {
      for (const hash of hashes) assert.match(hash, /^[0-9a-f]{64}$/);
    }
    assert.equal(manifest.packageJson.name, 'coursewright');
    assert.match(manifest.gitignore, /node_modules\//);
  });

  it('has a class for every path, and the 1.x signals are tooling', () => {
    for (const key of keys) {
      const kind = classify(key);
      assert.ok(CLASSES.includes(kind), key);
      assert.notEqual(kind, 'unknown', `${key} has no class`);
    }
    assert.equal(classify('cli/index.js'), 'tooling');
    assert.equal(classify('update-from-upstream.sh'), 'tooling');
    assert.equal(classify('course/01-x/01-y.md'), 'content');
    assert.equal(classify('.agents/skills/commit/SKILL.md'), 'skill');
  });

  it('knows as given and managed exactly the files the starter ships', () => {
    // What the package ships of starter/, from the `files` whitelist, is the
    // managed files, the given ones, and the author's own, which only
    // `npx coursewright new` lays out: a migration keeps those of the course.
    const pkg = JSON.parse(
      fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'),
    );
    const shipped = pkg.files
      .filter((entry) => entry.startsWith('starter/'))
      .flatMap((entry) => {
        const rel = entry.slice('starter/'.length);
        if (!rel.endsWith('/')) return [rel];
        const walk = (dir) =>
          fs
            .readdirSync(path.join(REPO, 'starter', dir), {
              withFileTypes: true,
            })
            .flatMap((d) =>
              d.isDirectory() ? walk(`${dir}${d.name}/`) : [`${dir}${d.name}`],
            );
        return walk(rel);
      })
      .filter((rel) => classify(rel) !== 'content')
      .sort();
    assert.deepEqual(shipped, [...GIVEN, ...MANAGED].sort());
  });
});
