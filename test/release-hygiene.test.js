const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { sectionFor } = require('../scripts/changelog-section.js');
const {
  engineCompatibility,
  parseEngineRange,
} = require('../vscode/helpers.js');

const ROOT = path.join(__dirname, '..');

/**
 * Every file that records the engine's version, and the value each holds.
 *
 * The root manifest is what `npx course --version` prints and what an upstream
 * update carries into a course project. The lockfile repeats it twice, and
 * `npm version` keeps those in step while a hand edit does not. Nothing ties
 * the three together at build time, so a release can bump one and leave a
 * user reading two different numbers.
 *
 * The Claude Code plugin is the fourth. Its entry in
 * `.claude-plugin/marketplace.json` carries a `version`, and Claude Code keeps
 * every user on the version it installed until that string changes, so a
 * release that forgets it ships new skills to nobody who installed the plugin.
 * `npm version` does not know the file, which is why it is checked here.
 *
 * The extension's manifest is not among them. It has a version line of its
 * own, released on its own tag, and declares instead which engine versions it
 * works with; the second describe block below holds the two lines together.
 */
function recordedVersions() {
  const lock = readJson('package-lock.json');
  const plugin = readJson('.claude-plugin/marketplace.json').plugins.find(
    (entry) => entry.name === 'coursewright',
  );
  return {
    'package.json': readJson('package.json').version,
    'package-lock.json (version)': lock.version,
    'package-lock.json (packages[""])': lock.packages[''].version,
    '.claude-plugin/marketplace.json (plugin coursewright)':
      plugin && plugin.version,
  };
}

function readJson(relative) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'));
}

describe('a release', () => {
  it('carries one version number into every manifest', () => {
    // docs/contributing.md#releasing has the `npm version` call that keeps
    // these equal. The failure lists every file with its value, so the one
    // that missed the bump is visible without opening them.
    const versions = recordedVersions();
    const distinct = new Set(Object.values(versions));
    assert.equal(
      distinct.size,
      1,
      `the manifests disagree about the version:\n${Object.entries(versions)
        .map(([file, version]) => `  ${file}: ${version}`)
        .join('\n')}`,
    );
  });

  it('records the version in the form a release tag is cut from', () => {
    // `v${version}` is the tag name, and `git describe --match 'v*'` in a
    // course project resolves against it, so a stray `v` prefix or a missing
    // patch number would make the tag and the manifest name different things.
    const { 'package.json': version } = recordedVersions();
    assert.match(
      version,
      /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/,
      `package.json version ${JSON.stringify(version)} is not MAJOR.MINOR.PATCH`,
    );
  });

  it('has a changelog section under the version it records', () => {
    // Step 1 of the release procedure renames `## Unreleased` to the version
    // being released, and `.github/workflows/release.yml` publishes that
    // section as the release notes. Miss the rename and the workflow fails
    // after the tag is already public, which is the expensive moment to find
    // out; this fails in `npm test`, before step 3 lets the release proceed.
    const { 'package.json': version } = recordedVersions();
    const changelog = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
    assert.notEqual(
      sectionFor(changelog, version),
      null,
      `CHANGELOG.md has no "## ${version}" section, and package.json says ` +
        `${version} is the version. See docs/contributing.md#releasing.`,
    );
  });
});

describe('the extension against the engine', () => {
  const extension = readJson('vscode/package.json');
  const range = extension.coursewright && extension.coursewright.engine;

  it('declares its engine range in the one form it can read', () => {
    // `coursewright.engine` in vscode/package.json, read at activation by
    // `engineVersionWarning`. A range the parser refuses would skip the check
    // for every author, so the refusal belongs here, before a release.
    assert.doesNotThrow(
      () => parseEngineRange(range),
      `vscode/package.json declares coursewright.engine ${JSON.stringify(range)}`,
    );
  });

  it('accepts the engine version this repository is at', () => {
    // The two version lines are free to differ, but the extension built from
    // this tree has to work with the engine built from it: a release that
    // raised the engine past the extension's upper bound, or an extension
    // that raised its minimum past the engine, would warn every author.
    const { 'package.json': engine } = recordedVersions();
    assert.equal(
      engineCompatibility(engine, range),
      'ok',
      `the engine is ${engine} and vscode/package.json supports ` +
        `${range}. Widen the range in vscode/package.json in the commit that ` +
        'bumps the engine, once the extension has been checked against it, ' +
        'and release the extension: ' +
        'docs/contributing.md#the-extensions-version.',
    );
  });

  it('has a changelog section under its own version', () => {
    // vscode/CHANGELOG.md is what the Marketplace shows, and what
    // release-extension.yml publishes the section of as the release notes.
    const changelog = fs.readFileSync(
      path.join(ROOT, 'vscode', 'CHANGELOG.md'),
      'utf8',
    );
    assert.notEqual(
      sectionFor(changelog, extension.version),
      null,
      `vscode/CHANGELOG.md has no "## ${extension.version}" section, and ` +
        `vscode/package.json says ${extension.version} is the version. See ` +
        'docs/contributing.md#releasing-the-extension.',
    );
  });

  it('records its own version in the form a release tag is cut from', () => {
    assert.match(
      extension.version,
      /^\d+\.\d+\.\d+$/,
      `vscode/package.json version ${JSON.stringify(extension.version)} is ` +
        'not MAJOR.MINOR.PATCH',
    );
  });
});
