const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const cp = require('child_process');
const path = require('path');

const {
  PlanError,
  compareVersions,
  distTagFor,
  majorTagFor,
  npmCanPublishTrusted,
  outputLines,
  parseVersion,
  planRelease,
} = require('../../scripts/release-plan.js');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'release-plan.js');

/** Sign of a comparison, so the assertions read as before, same, after. */
const order = (a, b) =>
  Math.sign(compareVersions(parseVersion(a), parseVersion(b)));

describe('version precedence', () => {
  it('orders the semver specification example, in full', () => {
    const ascending = [
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0-rc.1',
      '1.0.0',
      '1.0.1',
      '1.1.0',
      '2.0.0-beta.1',
      '2.0.0',
      '10.0.0',
    ];
    for (let i = 0; i < ascending.length - 1; i++) {
      assert.equal(order(ascending[i], ascending[i + 1]), -1, ascending[i]);
      assert.equal(order(ascending[i + 1], ascending[i]), 1, ascending[i]);
    }
    assert.equal(order('2.0.0-beta.1', '2.0.0-beta.1'), 0);
  });

  it('parses only MAJOR.MINOR.PATCH with an optional prerelease', () => {
    for (const bad of ['2.0', 'v2.0.0', '2.0.0+build', '02.0.0', '', null]) {
      assert.equal(parseVersion(bad), null, String(bad));
    }
    assert.deepEqual(parseVersion('2.0.0-beta.1'), {
      major: 2,
      minor: 0,
      patch: 0,
      prerelease: ['beta', '1'],
    });
  });
});

describe('the npm dist-tag', () => {
  it('is latest for a stable version', () => {
    assert.equal(distTagFor('2.0.0'), 'latest');
    assert.equal(distTagFor('2.3.11'), 'latest');
  });

  it('is the first identifier of a prerelease', () => {
    assert.equal(distTagFor('2.0.0-beta.1'), 'beta');
    assert.equal(distTagFor('2.0.0-rc.3'), 'rc');
    assert.equal(distTagFor('3.0.0-alpha'), 'alpha');
  });

  it('refuses an identifier npm would refuse or that overwrites latest', () => {
    // `1` and `v1` read as version ranges, which npm refuses as a dist-tag;
    // `x` is one too.
    for (const version of [
      '2.0.0-1',
      '2.0.0-v1',
      '2.0.0-x',
      '2.0.0-Beta.1',
      '2.0.0-latest',
      '2.0.0-beta1',
    ]) {
      assert.throws(() => distTagFor(version), PlanError, version);
    }
  });
});

describe('the moving major tag', () => {
  const ONE_X = ['v1.9.3', 'v1.10.0', 'extension-v1.10.0'];

  it('takes the first prerelease of a new major', () => {
    assert.equal(majorTagFor('2.0.0-beta.1', ONE_X), 'v2');
  });

  it('follows later prereleases while the major has no stable release', () => {
    const tags = [...ONE_X, 'v2.0.0-beta.1', 'v2.0.0-beta.2'];
    assert.equal(majorTagFor('2.0.0-rc.1', tags), 'v2');
  });

  it('stays with a newer prerelease that is already tagged', () => {
    const tags = [...ONE_X, 'v2.0.0-beta.1', 'v2.0.0-beta.2'];
    assert.equal(majorTagFor('2.0.0-alpha.1', tags), null);
  });

  it('moves to the first stable release, past its prereleases', () => {
    const tags = [...ONE_X, 'v2.0.0-beta.1', 'v2.0.0-rc.1'];
    assert.equal(majorTagFor('2.0.0', tags), 'v2');
  });

  it('never moves to a prerelease once the major has a stable release', () => {
    const tags = [...ONE_X, 'v2.0.0', 'v2.0.1'];
    assert.equal(majorTagFor('2.1.0-beta.1', tags), null);
  });

  it('moves to every stable release that is the newest of its major', () => {
    const tags = [...ONE_X, 'v2.0.0', 'v2.1.0-beta.1'];
    assert.equal(majorTagFor('2.0.1', tags), 'v2');
    assert.equal(majorTagFor('2.1.0', [...tags, 'v2.0.1']), 'v2');
  });

  it('stays put for a patch to an older minor', () => {
    // v2 points at 2.2.0; moving it to 2.1.4 would roll every course back.
    const tags = [...ONE_X, 'v2.0.0', 'v2.1.3', 'v2.2.0'];
    assert.equal(majorTagFor('2.1.4', tags), null);
  });

  it("ignores the version's own tag and every other major's", () => {
    assert.equal(majorTagFor('2.0.0', ['v2.0.0', 'v3.0.0', 'v2']), 'v2');
    assert.equal(majorTagFor('3.0.0-rc.1', ['v2.5.0']), 'v3');
  });

  it('has nothing to move below major 2', () => {
    assert.equal(majorTagFor('1.10.1', ONE_X), null);
  });
});

describe('the release plan', () => {
  const plan = (overrides) =>
    planRelease({
      tag: 'v2.0.0',
      packageVersion: '2.0.0',
      tags: ['v1.10.0'],
      onMain: true,
      ...overrides,
    });

  it('publishes a stable release under latest and moves the major tag', () => {
    assert.deepEqual(plan(), {
      version: '2.0.0',
      prerelease: false,
      distTag: 'latest',
      majorTag: 'v2',
    });
  });

  it('publishes a prerelease under its identifier, from any branch', () => {
    assert.deepEqual(
      plan({
        tag: 'v2.0.0-beta.1',
        packageVersion: '2.0.0-beta.1',
        onMain: false,
      }),
      {
        version: '2.0.0-beta.1',
        prerelease: true,
        distTag: 'beta',
        majorTag: 'v2',
      },
    );
  });

  it('refuses a tag that names another version than package.json', () => {
    assert.throws(
      () => plan({ tag: 'v2.0.1' }),
      (error) =>
        error instanceof PlanError &&
        /package\.json .* says 2\.0\.0/.test(error.message),
    );
  });

  it('refuses a stable release whose commit is not on main', () => {
    assert.throws(
      () => plan({ onMain: false }),
      (error) =>
        error instanceof PlanError && /not on main/.test(error.message),
    );
  });

  it('refuses a run that was not started from the tag', () => {
    const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
    const from = (tagCommit, runCommit) =>
      planRelease({
        tag: 'v2.1.0',
        packageVersion: '2.1.0',
        tags: [],
        onMain: true,
        tagCommit,
        runCommit,
      });
    assert.equal(from(a, a).version, '2.1.0');
    // Left out altogether, by hand: there is no run to check.
    assert.equal(from(undefined, undefined).version, '2.1.0');
    for (const [tagCommit, runCommit] of [
      [a, b],
      [a, ''],
      [a, undefined],
      ['', ''],
      [undefined, a],
    ]) {
      assert.throws(
        () => from(tagCommit, runCommit),
        (error) =>
          error instanceof PlanError &&
          /gh workflow run release\.yml --ref v2\.1\.0 -f tag=v2\.1\.0/.test(
            error.message,
          ),
        `${tagCommit} ${runCommit}`,
      );
    }
  });

  it('refuses what is not a release tag', () => {
    for (const tag of ['2.0.0', 'extension-v1.10.0', 'v2', '']) {
      assert.throws(() => plan({ tag }), PlanError, tag);
    }
  });

  it('writes the lines $GITHUB_OUTPUT takes, an empty value for no move', () => {
    assert.equal(
      outputLines({
        version: '2.1.4',
        prerelease: false,
        distTag: 'latest',
        majorTag: null,
      }),
      'version=2.1.4\nprerelease=false\ndist_tag=latest\nmajor_tag=',
    );
  });
});

describe('the npm that publishes', () => {
  it('has to be one that knows trusted publishing', () => {
    assert.equal(npmCanPublishTrusted('11.5.1'), true);
    assert.equal(npmCanPublishTrusted('11.20.0\n'), true);
    assert.equal(npmCanPublishTrusted('12.0.0'), true);
    assert.equal(npmCanPublishTrusted('11.5.0'), false);
    assert.equal(npmCanPublishTrusted('10.9.2'), false);
    assert.equal(npmCanPublishTrusted(''), false);
  });
});

describe('the script as the workflow runs it', () => {
  const run = (args, input = '') =>
    cp.spawnSync(process.execPath, [SCRIPT, ...args], {
      input,
      encoding: 'utf8',
    });
  const version = require('../../package.json').version;

  it('prints the plan for the version package.json holds', () => {
    const result = run([`v${version}`, '--on-main', 'true'], 'v0.1.0\n');
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      new RegExp(`^version=${version.replace(/\./g, '\\.')}$`, 'm'),
    );
    assert.match(result.stdout, /^dist_tag=\S+$/m);
    assert.match(result.stdout, /^major_tag=/m);
  });

  it('refuses another version, on stderr with status 1', () => {
    const result = run(['v0.0.1', '--on-main', 'true']);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(
      result.stderr,
      /^release-plan: v0\.0\.1 names version 0\.0\.1/,
    );
  });

  it('refuses a call without --on-main', () => {
    assert.equal(run([`v${version}`]).status, 1);
  });

  it('checks the npm version on its own', () => {
    assert.equal(run(['--npm-version', '11.6.0']).status, 0);
    const old = run(['--npm-version', '10.9.2']);
    assert.equal(old.status, 1);
    assert.match(old.stderr, /11\.5\.1 or later/);
  });
});
