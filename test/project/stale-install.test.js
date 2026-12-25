const { afterEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  compareVersions,
  minimumVersion,
  staleInstall,
} = require('../../lib/project/stale-install');

const made = [];
afterEach(() => {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
});

/** A project with these files, objects written as JSON. */
function project(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-stale-'));
  made.push(dir);
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      typeof content === 'string' ? content : JSON.stringify(content),
    );
  }
  return dir;
}

const asks = (range) => ({ dependencies: { coursewright: range } });
const locks = (version) => ({
  lockfileVersion: 3,
  packages: { 'node_modules/coursewright': { version } },
});

describe('compareVersions', () => {
  it('orders releases and prereleases as npm does', () => {
    const ordered = [
      '1.10.0',
      '2.0.0-alpha.1',
      '2.0.0-beta',
      '2.0.0-beta.2',
      '2.0.0-beta.10',
      '2.0.0-rc.1',
      '2.0.0',
      '2.0.1',
      '2.10.0',
      '10.0.0',
    ];
    for (let i = 1; i < ordered.length; i += 1) {
      const [older, newer] = [ordered[i - 1], ordered[i]];
      assert.ok(compareVersions(older, newer) < 0, `${older} < ${newer}`);
      assert.ok(compareVersions(newer, older) > 0, `${newer} > ${older}`);
      assert.equal(compareVersions(newer, newer), 0);
    }
  });

  it('has no answer for what is no version', () => {
    assert.equal(compareVersions('latest', '2.0.0'), 0);
    assert.equal(compareVersions('2.0.0', undefined), 0);
  });
});

describe('minimumVersion', () => {
  it('reads the lowest version a range takes', () => {
    for (const [range, version] of [
      ['^2.1.0', '2.1.0'],
      ['~2.1.3', '2.1.3'],
      ['2.1.0', '2.1.0'],
      ['=2.1.0', '2.1.0'],
      ['v2.1.0', '2.1.0'],
      ['>=2.1.0 <3.0.0', '2.1.0'],
      ['>= 2.1.0', '2.1.0'],
      ['2.1.0 - 2.4.0', '2.1.0'],
      ['^2.0.0-beta.3', '2.0.0-beta.3'],
      ['^3.0.0 || ^2.1.0', '2.1.0'],
      ['2.x', '2.0.0'],
      ['^2', '2.0.0'],
      ['~2.1', '2.1.0'],
    ]) {
      assert.equal(minimumVersion(range), version, range);
    }
  });

  it('gives null for a range that names no lowest version', () => {
    for (const range of [
      '*',
      '',
      'latest',
      'beta',
      '<3.0.0',
      'file:../coursewright-2.1.0.tgz',
      'github:lars-derichter/coursewright#v2.1.0',
      'https://example.org/coursewright-2.1.0.tgz',
      '^2.1.0 || latest',
      undefined,
    ]) {
      assert.equal(minimumVersion(range), null, String(range));
    }
  });
});

describe('staleInstall', () => {
  const stale = (files, running) =>
    staleInstall({ projectRoot: project(files), running });

  it('is null when what is installed is what the course asks for', () => {
    for (const files of [
      {},
      { 'package.json': asks('^2.0.0') },
      { 'package.json': asks('^2.0.0'), 'package-lock.json': locks('2.1.0') },
      { 'package.json': asks('^2.0.0'), 'package-lock.json': locks('2.0.5') },
      { '.coursewright-managed.json': { schema: 2, version: '2.0.9' } },
      { 'package.json': '{ not json', 'package-lock.json': '' },
      { 'package.json': asks('latest') },
      {
        'package-lock.json': { packages: { 'node_modules/coursewright': {} } },
      },
    ]) {
      assert.equal(stale(files, '2.1.0'), null, JSON.stringify(files));
    }
  });

  it('names the version package.json asks for', () => {
    const found = stale({ 'package.json': asks('^2.2.0') }, '2.1.0');
    assert.deepEqual(found, {
      wanted: '2.2.0',
      source: 'package.json',
      advice:
        'Coursewright 2.1.0 is installed, and this course asks for 2.2.0 ' +
        '(package.json). Run `npm install`.',
    });
  });

  it('reads the exact version from package-lock.json, dev dependency or not', () => {
    const files = {
      'package.json': { devDependencies: { coursewright: '^2.0.0' } },
      'package-lock.json': locks('2.2.1'),
    };
    const found = stale(files, '2.1.0');
    assert.equal(found.wanted, '2.2.1');
    assert.match(found.advice, /asks for 2\.2\.1 \(package-lock\.json\)/);
  });

  it('tells a record from a newer release than package.json asks for', () => {
    // Somebody committed what the upgrade wrote, and not the dependency.
    for (const record of [
      '.coursewright-managed.json',
      '.agents/skills/.coursewright-skills.json',
    ]) {
      const found = stale(
        {
          'package.json': asks('^2.1.0'),
          'package-lock.json': locks('2.1.0'),
          [record]: { schema: 2, version: '2.2.0' },
        },
        '2.1.0',
      );
      assert.equal(found.wanted, '2.2.0');
      assert.equal(found.source, record);
      assert.match(
        found.advice,
        /Coursewright 2\.1\.0 is installed, and 2\.2\.0 last updated the files it keeps in this course \(.*\)\. Run `npm install coursewright@2\.2\.0`\. To go back to 2\.1\.0 on purpose, first restore that file from before the update with git\./,
      );
    }
  });

  it('reads a prerelease as older than its release', () => {
    assert.ok(stale({ 'package.json': asks('^2.0.0') }, '2.0.0-beta.1'));
  });
});
