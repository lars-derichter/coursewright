const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const {
  RULES,
  describePassage,
  passagesFor,
  readTexts,
  wordingFiles,
} = require('../../scripts/release-wording.js');

const ROOT = path.join(__dirname, '..', '..');
const VERSION = require(path.join(ROOT, 'package.json')).version;

/** The line and rule of every passage in one text, under a file's name. */
function found(version, text, file = 'docs/example.md') {
  return passagesFor(version, { [file]: text }).passages.map(
    ({ line, rule }) => [line, rule],
  );
}

const COMMAND = 'a command that installs another prerelease';
const CURRENT = 'a passage about the prerelease as what is current';
const NUMBER = 'a prerelease number given as the current one';
const MARKETPLACE = 'the extension on no marketplace';
const UNTIL = 'what holds until the stable release';
const MAIN = '`main` and the site as they were at 1.10.0';

describe('the wording of this repository', () => {
  it('is true of the version in package.json', () => {
    // The release commit changes the wording: each line below is one passage
    // to change in it. docs/contributing.md#a-stable-release has the step, and
    // `node scripts/release-wording.js <version>` shows the same list before
    // the version is set.
    const { passages } = passagesFor(VERSION, readTexts());
    assert.ok(
      passages.length === 0,
      `${passages.length} passages are not true of ${VERSION}:\n` +
        passages.map((passage) => `  ${describePassage(passage)}`).join('\n'),
    );
  });

  it('is read from every kind of file that says something', () => {
    const files = wordingFiles();
    for (const file of [
      'README.md',
      'AGENTS.md',
      'CHANGELOG.md',
      'docs/vscode.md',
      '.agents/skills/project-update/SKILL.md',
      '.github/workflows/site.yml',
      'starter/course/01-getting-started/03-setting-up/03-course-manager.md',
      'vscode/helpers.js',
      'vscode/package.json',
    ]) {
      assert.ok(files.includes(file), file);
    }
    assert.deepEqual(
      files.filter((file) => file.startsWith('test/')),
      [],
    );
  });
});

describe('the rules for the wording of a release', () => {
  it('refuse a command that names another dist-tag than the version has', () => {
    const text = 'Run:\n\n```bash\nnpx coursewright@beta migrate\n```\n';
    assert.deepEqual(found('2.0.0-beta.1', text), []);
    assert.deepEqual(found('2.0.0-rc.1', text), [[4, COMMAND]]);
    assert.deepEqual(found('2.0.0', text), [[4, COMMAND]]);
    assert.deepEqual(found('2.0.0-beta.3', 'npx coursewright@rc migrate'), [
      [1, COMMAND],
    ]);
    for (const version of ['2.0.0-beta.1', '2.0.0-rc.1', '2.0.0']) {
      assert.deepEqual(
        found(version, 'npm install coursewright@latest coursewright@2'),
        [],
      );
    }
  });

  it('say what the command has to be', () => {
    const says = (version) =>
      passagesFor(version, { 'a.md': 'npx coursewright@beta migrate' })
        .passages[0].says;
    assert.equal(says('2.0.0-rc.1'), 'coursewright@rc');
    assert.match(says('2.0.0'), /^coursewright@2\b/);
  });

  it('refuse a passage on a prerelease that is over', () => {
    for (const text of [
      'Coursewright 2 is in beta.',
      '## The VS Code Extension During the Beta',
      'holds 1.10.0: during the 2.0\nbeta it does',
      "Every beta's\nrelease carries the extension for that\nbeta.",
    ]) {
      assert.deepEqual(found('2.0.0-beta.1', text), [], text);
      for (const version of ['2.0.0-rc.1', '2.0.0']) {
        assert.ok(found(version, text).length > 0, `${version}: ${text}`);
        assert.equal(found(version, text)[0][1], CURRENT);
      }
    }
    const candidate = 'Coursewright 2 is out as the release candidate.';
    assert.deepEqual(found('2.0.0-rc.1', candidate), []);
    assert.deepEqual(found('2.0.0', candidate), [[1, CURRENT]]);
  });

  it('refuse a prerelease number shown as the one the reader has', () => {
    const text = 'The Extensions view shows it as version 2.0.0-beta.1.';
    assert.deepEqual(found('2.0.0-beta.1', text), []);
    for (const version of ['2.0.0-beta.2', '2.0.0-beta.10', '2.0.0-rc.1']) {
      assert.deepEqual(found(version, text), [[1, NUMBER]], version);
    }
    assert.deepEqual(found('2.0.0', text), [[1, NUMBER]]);
    // Any beta of 2.0.0, which is right for as long as there are betas.
    const any = 'depends on the package at\n`^2.0.0-beta.N`';
    assert.deepEqual(found('2.0.0-beta.2', any), []);
    assert.deepEqual(found('2.0.0-rc.1', any), [[1, NUMBER]]);
    // A command, or a line of npm's output, that pins the number.
    const pinned =
      "npm warn EBADENGINE   package: 'coursewright@2.0.0-beta.1',";
    assert.deepEqual(found('2.0.0-beta.1', pinned), []);
    for (const version of ['2.0.0-beta.2', '2.0.0-rc.1', '2.0.0']) {
      assert.deepEqual(found(version, pinned), [[1, NUMBER]], version);
    }
    assert.deepEqual(found('2.1.0', 'npm install coursewright@2.1.0'), []);
    assert.deepEqual(found('2.1.0', 'npm install coursewright@2.0.5'), []);
    // History keeps its number.
    assert.deepEqual(found('2.0.0', 'Up to 2.0.0-beta.1 it was in both.'), []);
  });

  it('refuse, in a stable release, that no marketplace has the extension', () => {
    for (const text of [
      'It\nis on neither the Visual Studio Marketplace nor Open VSX.',
      'nowhere else: it is on no marketplace, so',
      '  # site, which is where an author gets it: it is on no\n  # marketplace.',
      'one file you download, not from the Extensions\nmarketplace, so',
      "const a = 'an extension that is on no ' +\n  'marketplace';",
    ]) {
      assert.deepEqual(found('2.0.0-rc.1', text), [], text);
      const [[, rule]] = found('2.0.0', text);
      assert.equal(rule, MARKETPLACE, text);
    }
    assert.deepEqual(
      found(
        '2.0.0',
        'A prerelease of it is not on the\nMarketplace, which refuses it.',
      ),
      [],
    );
  });

  it('refuse, in a stable release, what holds until there is one', () => {
    for (const text of [
      'or the newest prerelease until 2.0.0 is out',
      'When\n> 2.0.0 is out, the commands are',
      'From 2.0.0 on, `npx coursewright@2 migrate`.',
    ]) {
      assert.deepEqual(found('2.0.0-rc.1', text), [], text);
      assert.deepEqual(found('2.0.0', text), [[1, UNTIL]], text);
    }
    // A number that only starts like it, and a later release of the line.
    assert.deepEqual(found('2.0.0', 'built in until 2.0.0-beta.1'), []);
    for (const text of [
      'the `main` branch of the repository\nholds 1.10.0',
      'the download is the 1.10.0 extension',
    ]) {
      assert.deepEqual(found('2.0.0-rc.1', text), [], text);
      assert.equal(found('2.0.0', text)[0][1], MAIN, text);
    }
  });

  it('read the newest section of a changelog, and leave the released ones', () => {
    const changelog =
      '# Changelog\n\n## Unreleased\n\n- It is on no marketplace.\n\n' +
      '## 1.10.0 (2026-12-09)\n\n- It is on no marketplace.\n';
    for (const file of ['CHANGELOG.md', 'vscode/CHANGELOG.md']) {
      assert.deepEqual(found('2.0.0', changelog, file), [[5, MARKETPLACE]]);
    }
    assert.equal(found('2.0.0', changelog).length, 2);
  });

  it('ask nothing of a version before 2.0', () => {
    assert.deepEqual(found('1.10.1', 'npx coursewright@beta migrate'), []);
  });

  it('give a reason each, and no exception that matches nothing', () => {
    const texts = readTexts();
    const used = new Set();
    // Every prerelease word is over at a stable version, and every rule asks
    // something of one, so a stable version reaches each exception.
    for (const exception of passagesFor('2.0.0', texts).used) {
      used.add(exception);
    }
    for (const rule of RULES) {
      assert.ok(rule.why.length > 20, rule.name);
      for (const exception of rule.except) {
        assert.ok(exception.why, `${rule.name}: ${exception.file}`);
        assert.ok(
          used.has(exception),
          `${exception.file} no longer says "${exception.text}": take the ` +
            `exception out of "${rule.name}" in scripts/release-wording.js`,
        );
      }
    }
  });
});
