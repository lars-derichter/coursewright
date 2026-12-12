const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * `lib/project/upgrade-record-v1.js`, the reader of the record
 * 2.0.0-beta.1 wrote. Upgrade code: this file goes with the module, from
 * 2.2.0 on, and nothing else may depend on it.
 */

const ROOT = path.resolve(__dirname, '../..');
const readSchema1 = require('../../lib/project/upgrade-record-v1');
const { toPosixPath } = require('../../lib/paths/posix');
const { readRecord } = require('../../lib/project/upgrade-record');
const { planUpgrade, applyUpgrade } = require('../../cli/upgrade');

const made = [];
afterEach(() => {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
});

function tempDir() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-v1-')));
  made.push(dir);
  return dir;
}

/** Every JavaScript file of the engine, the composition root among them. */
function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(file);
    return entry.name.endsWith('.js') ? [file] : [];
  });
}

describe('the 2.0.0-beta.1 upgrade record', () => {
  it('is registered by one line in cli/upgrade.js and required nowhere else', () => {
    const mentions = ['cli', 'lib', 'src', 'scripts', 'vscode']
      .flatMap((dir) => sources(path.join(ROOT, dir)))
      .filter((file) => !file.includes(`${path.sep}node_modules${path.sep}`))
      .flatMap((file) =>
        fs
          .readFileSync(file, 'utf8')
          .split('\n')
          .filter((line) => line.includes('upgrade-record-v1'))
          .filter((line) => !/^\s*(\*|\/\/)/.test(line))
          .map(
            (line) =>
              `${toPosixPath(path.relative(ROOT, file))}: ${line.trim()}`,
          ),
      );
    assert.deepEqual(mentions, [
      "cli/upgrade.js: record.registerOlderSchema(1, require('../lib/project/upgrade-record-v1'));",
    ]);
  });

  it('reads files and blocks as parts of the file version, and drops scripts', () => {
    const file = path.join(tempDir(), '.coursewright-managed.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        note: 'x',
        schema: 1,
        version: '2.0.0-beta.1',
        files: { '.github/workflows/deploy.yml': 'w' },
        blocks: { '.gitignore': 'g' },
        scripts: { build: 's' },
      }),
    );
    const part = (hash) => ({ version: '2.0.0-beta.1', hash, shipped: hash });
    const expected = {
      version: '2.0.0-beta.1',
      files: { '.github/workflows/deploy.yml': part('w') },
      blocks: { '.gitignore': part('g') },
    };
    assert.deepEqual(readSchema1(file), expected);
    assert.deepEqual(readRecord(file), expected, 'through the registry');
  });

  it('carries a beta.1 project to schema 2 in one upgrade', () => {
    const project = tempDir();
    fs.writeFileSync(path.join(project, 'course.config.yml'), 'title: X\n');
    const where = {
      projectRoot: project,
      starterDir: path.join(ROOT, 'starter'),
    };
    applyUpgrade(planUpgrade(where), { version: '2.0.0-beta.1' });
    const file = path.join(project, '.coursewright-managed.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Rewritten in the shape beta.1 wrote, scripts and all.
    const v1 = {
      note: 'x',
      schema: 1,
      version: '2.0.0-beta.1',
      files: Object.fromEntries(
        Object.entries(data.files).map(([key, p]) => [key, p.hash]),
      ),
      blocks: Object.fromEntries(
        Object.entries(data.blocks).map(([key, p]) => [key, p.hash]),
      ),
      scripts: { build: 'some-hash' },
    };
    fs.writeFileSync(file, `${JSON.stringify(v1, null, 2)}\n`);
    const plan = planUpgrade(where);
    assert.ok(plan.entries.every((e) => e.op === 'none'));
    assert.ok(plan.entries.every((e) => !e.releaseChanged));
    applyUpgrade(plan, { version: '2.0.0' });
    const after = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(after.schema, 2);
    assert.equal(after.scripts, undefined);
    assert.equal(after.version, '2.0.0');
    for (const p of Object.values(after.files)) {
      assert.equal(p.version, '2.0.0-beta.1');
    }
  });
});
