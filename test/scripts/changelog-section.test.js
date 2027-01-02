const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const cp = require('child_process');
const path = require('path');

const {
  sectionFor,
  releaseFor,
  prereleasePreface,
} = require('../../scripts/changelog-section.js');

const SCRIPT = path.join(
  __dirname,
  '..',
  '..',
  'scripts',
  'changelog-section.js',
);

const CHANGELOG = [
  '# Changelog',
  '',
  '## Unreleased',
  '',
  '- Something not yet released.',
  '',
  '## 1.3.0 (2026-09-08)',
  '',
  '- The newest released thing.',
  '',
  '- A second entry.',
  '',
  '## 1.2.1 (2026-09-08)',
  '',
  '- An older thing.',
  '',
  '## 1.2 (2026-09-07)',
  '',
  '- A version whose number is a prefix of the one above.',
  '',
  '## 1.0.0 (2026-08-30)',
  '',
  '- The first release.',
  '',
].join('\n');

describe('the changelog section a release is published from', () => {
  it('is the body of the matching heading, heading excluded', () => {
    assert.equal(
      sectionFor(CHANGELOG, '1.3.0'),
      '- The newest released thing.\n\n- A second entry.',
    );
  });

  it('stops at the next version heading', () => {
    assert.equal(sectionFor(CHANGELOG, '1.2.1'), '- An older thing.');
  });

  it('runs to the end of the file for the last section', () => {
    assert.equal(sectionFor(CHANGELOG, '1.0.0'), '- The first release.');
  });

  it('matches the whole version number, not a prefix of it', () => {
    // `1.2` and `1.2.1` are different releases, and a pattern anchored on the
    // digits alone would hand the notes of one to the other.
    assert.equal(
      sectionFor(CHANGELOG, '1.2'),
      '- A version whose number is a prefix of the one above.',
    );
  });

  it('finds a section by a name that is not a version number', () => {
    assert.equal(
      sectionFor(CHANGELOG, 'Unreleased'),
      '- Something not yet released.',
    );
  });

  it('is null when the version has no section', () => {
    // The release workflow fails on this rather than publishing empty notes.
    assert.equal(sectionFor(CHANGELOG, '9.9.9'), null);
  });

  it('is empty rather than null for a heading with nothing under it', () => {
    // A distinct outcome from a missing heading, so the failure can say which
    // of the two happened.
    assert.equal(
      sectionFor('## 1.4.0 (2026-09-10)\n\n## 1.3.0\n', '1.4.0'),
      '',
    );
  });

  it('takes a prerelease version', () => {
    assert.equal(
      sectionFor(
        '## 1.4.0-rc.1 (2026-09-10)\n\n- A candidate.\n',
        '1.4.0-rc.1',
      ),
      '- A candidate.',
    );
  });
});

describe('the changelog a release argument names', () => {
  it('reads an engine tag or version from CHANGELOG.md', () => {
    for (const argument of ['v1.3.0', '1.3.0']) {
      const release = releaseFor(argument);
      assert.equal(release.version, '1.3.0', argument);
      assert.equal(release.changelog, 'CHANGELOG.md', argument);
    }
  });

  it("reads an extension tag from the extension's changelog", () => {
    const release = releaseFor('extension-v1.10.0');
    assert.equal(release.version, '1.10.0');
    assert.equal(release.changelog, 'vscode/CHANGELOG.md');
    assert.match(release.procedure, /#releasing-the-extension$/);
  });

  it('reads an engine prerelease from the Unreleased section', () => {
    // A prerelease has no section of its own: the changelog keeps one for
    // the release it leads up to, which the stable release renames.
    const release = releaseFor('v2.0.0-beta.1');
    assert.equal(release.version, '2.0.0-beta.1');
    assert.equal(release.section, 'Unreleased');
    assert.equal(release.prerelease, true);
    assert.equal(release.changelog, 'CHANGELOG.md');
    assert.equal(releaseFor('v2.0.0').section, '2.0.0');
    assert.equal(releaseFor('v2.0.0').prerelease, false);
  });

  it('opens the notes of a prerelease with how to install it', () => {
    const preface = prereleasePreface('2.0.0-rc.2');
    assert.match(preface, /`rc` dist-tag/);
    assert.match(preface, /npm install coursewright@2\.0\.0-rc\.2/);
  });

  it('names no dist-tag that holds another version', () => {
    // release.yml hands over the one the plan gave. A candidate that a newer
    // one has overtaken is not what `rc` installs.
    assert.match(prereleasePreface('2.0.0-rc.1', 'rc'), /`rc` dist-tag/);
    const preface = prereleasePreface('2.0.0-rc.1', 'release-2.0.0-rc.1');
    assert.doesNotMatch(preface, /dist-tag/);
    assert.match(
      preface,
      /^A prerelease of Coursewright, published on npm: `npm install coursewright@2\.0\.0-rc\.1`\. These/,
    );
  });

  it('says where the prerelease of the extension is', () => {
    // release.yml's `extension` job attaches it under this name.
    const preface = prereleasePreface('2.0.0-rc.2');
    assert.match(
      preface,
      /extension for this prerelease, version 2\.0\.0-rc\.2/,
    );
    assert.match(preface, /attached below as `coursewright\.vsix`/);
  });
});

describe('the notes the release workflow publishes', () => {
  const run = (...args) =>
    cp.spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

  it('are the Unreleased section, prefaced, for a prerelease tag', () => {
    const changelog = require('fs').readFileSync(
      path.join(__dirname, '..', '..', 'CHANGELOG.md'),
      'utf8',
    );
    const unreleased = sectionFor(changelog, 'Unreleased');
    const result = run('v99.0.0-beta.1');
    // Right after a stable release the changelog has no Unreleased section
    // until the next change lands, and a prerelease then has no notes.
    if (!unreleased) {
      assert.equal(result.status, 1);
      return;
    }
    assert.equal(result.status, 0, result.stderr);
    const preface = `${prereleasePreface('99.0.0-beta.1')}\n\n`;
    assert.ok(result.stdout.startsWith(preface), result.stdout.slice(0, 400));
    assert.equal(result.stdout.slice(preface.length).trim(), unreleased);
    const given = (distTag) =>
      run('v99.0.0-beta.1', '--dist-tag', distTag).stdout.split('\n')[0];
    assert.equal(given('beta'), preface.split('\n')[0]);
    assert.doesNotMatch(given('release-99.0.0-beta.1'), /dist-tag/);
  });

  it('refuse a flag they do not know, and one without its value', () => {
    for (const args of [
      ['--dist-tag'],
      ['--dist-tag', ''],
      ['--other', 'beta'],
    ]) {
      const result = run('v99.0.0-beta.1', ...args);
      assert.equal(result.status, 1, args.join(' '));
      assert.match(result.stderr, /^changelog-section: call this /);
    }
  });

  it('refuse a stable tag with no section of its own', () => {
    const result = run('v99.0.0');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /no "## 99\.0\.0" section/);
  });
});
