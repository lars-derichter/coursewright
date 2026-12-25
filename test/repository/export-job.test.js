const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const { MIN_PANDOC } = require('../../lib/export/preflight');

/**
 * What the `export` job of the test workflow promises: the exports run on the
 * oldest pandoc they accept, and every test that skips without pandoc runs.
 */

const ROOT = path.join(__dirname, '..', '..');
const JOB = yaml.load(
  fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'test.yml'), 'utf8'),
).jobs.export;

describe('the export job in CI', () => {
  it('has a leg on the last release of the oldest pandoc an export accepts', () => {
    const floor = `${MIN_PANDOC.major}.${MIN_PANDOC.minor}`;
    const versions = JOB.strategy.matrix.include.map(({ pandoc }) => pandoc);
    assert.ok(
      versions.some((v) => v === floor || v.startsWith(`${floor}.`)),
      `none of ${versions.join(', ')} is a ${floor}`,
    );
  });

  it('installs on each leg the pandoc of that leg, by its checksum', () => {
    for (const leg of JOB.strategy.matrix.include) {
      assert.match(leg['pandoc-sha256'], /^[0-9a-f]{64}$/, leg.pandoc);
    }
    const installs = JOB.steps.filter((step) => step.env?.PANDOC_VERSION);
    assert.equal(installs.length, 2);
    for (const { env } of installs) {
      assert.equal(env.PANDOC_VERSION, '${{ matrix.pandoc }}');
      assert.equal(env.PANDOC_SHA256, '${{ matrix.pandoc-sha256 }}');
    }
  });

  it('runs every test file that skips without pandoc', () => {
    const run = JOB.steps.map((step) => step.run ?? '').join('\n');
    const files = fs
      .readdirSync(path.join(ROOT, 'test'), { recursive: true })
      .filter((file) => file.endsWith('.test.js'))
      .filter((file) =>
        /require\('(?:\.\.?\/)+helpers\/pandoc'\)/.test(
          fs.readFileSync(path.join(ROOT, 'test', file), 'utf8'),
        ),
      )
      .map((file) => `test/${file.split(path.sep).join('/')}`);
    assert.ok(files.length > 0);
    for (const file of files) assert.ok(run.includes(file), file);
  });
});
