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
  planExtension,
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

describe('the forms of a version the specification names', () => {
  it('takes every identifier it allows', () => {
    for (const [version, prerelease] of [
      ['2.0.0-beta.0', ['beta', '0']],
      ['2.0.0-beta.10', ['beta', '10']],
      // Not a number, so a leading zero is a character like any other.
      ['2.0.0-beta.01a', ['beta', '01a']],
      ['2.0.0-beta-1.x-y-z.--', ['beta-1', 'x-y-z', '--']],
      ['2.0.0--1', ['-1']],
      ['2.0.0-0a.-', ['0a', '-']],
      ['2.0.0-beta.99999999999999999999', ['beta', '99999999999999999999']],
    ]) {
      assert.deepEqual(parseVersion(version)?.prerelease, prerelease, version);
    }
    assert.equal(parseVersion('9007199254740991.0.0').major, 9007199254740991);
  });

  it('refuses what it forbids, and what npm would change or refuse', () => {
    for (const version of [
      // A number with a leading zero: npm publishes 2.0.0-beta.1 for it.
      '2.0.0-beta.01',
      '2.0.0-beta.00',
      '2.0.0-01',
      '2.0.0-beta.1.007',
      // An empty identifier.
      '2.0.0-',
      '2.0.0-.beta',
      '2.0.0-beta.',
      '2.0.0-beta..1',
      // A build part, which the specification allows and npm drops.
      '2.0.0+5',
      '2.0.0-beta.1+5',
      // Other characters, and white space npm trims.
      '2.0.0-beta_1',
      '2.0.0-béta.1',
      '2.0.0-beta.1\n',
      ' 2.0.0',
      // npm refuses these numbers; the specification sets no bound.
      '9007199254740992.0.0',
      '2.0.99999999999999999999',
    ]) {
      assert.equal(parseVersion(version), null, JSON.stringify(version));
      assert.throws(() => distTagFor(version), PlanError, version);
    }
  });

  it('orders numbers past the safe range, and words with hyphens', () => {
    const ascending = [
      '2.0.0-beta.9',
      '2.0.0-beta.10',
      '2.0.0-beta.9007199254740992',
      '2.0.0-beta.9007199254740993',
      '2.0.0-beta.99999999999999999999',
      '2.0.0-beta.-1',
      '2.0.0-beta.01a',
      '2.0.0-beta.a',
      '2.0.0-beta-1',
      '2.0.0-rc.1',
      '2.0.0',
    ];
    for (let i = 0; i < ascending.length - 1; i++) {
      assert.equal(order(ascending[i], ascending[i + 1]), -1, ascending[i]);
      assert.equal(order(ascending[i + 1], ascending[i]), 1, ascending[i]);
    }
  });
});

describe('the npm dist-tag', () => {
  it('is latest for a stable version', () => {
    assert.equal(distTagFor('2.0.0'), 'latest');
    assert.equal(distTagFor('2.3.11'), 'latest');
  });

  it('is one of its own for a stable version that has been overtaken', () => {
    for (const [version, tags, distTag] of [
      ['2.0.5', ['v2.1.0', 'v2.0.4'], 'release-2.0.5'],
      ['2.3.0', ['v2.3.0', 'v3.0.0'], 'release-2.3.0'],
      ['1.10.1', ['v1.10.0', 'v2.0.0'], 'release-1.10.1'],
      // Overtaken by nothing stable: its own tag, older ones, prereleases and
      // tags that are no version.
      ['2.1.0', ['v2.1.0', 'v2.0.5', 'v2.2.0-rc.1'], 'latest'],
      ['2.1.0', ['v2', 'v9', 'extension-v3.0.0', 'v2.10'], 'latest'],
      ['2.10.0', ['v2.9.0'], 'latest'],
      ['2.0.0', [], 'latest'],
    ]) {
      assert.equal(distTagFor(version, tags), distTag, version);
    }
  });

  it('is one of its own for a prerelease a newer version has overtaken', () => {
    for (const [version, tags, distTag] of [
      // By a later candidate, by another word, by its own stable version, by a
      // later one, and by a prerelease of a later version.
      ['2.0.0-rc.1', ['v2.0.0-rc.1', 'v2.0.0-rc.2'], 'release-2.0.0-rc.1'],
      ['2.0.0-beta.2', ['v2.0.0-rc.1'], 'release-2.0.0-beta.2'],
      ['2.0.0-rc.3', ['v2.0.0'], 'release-2.0.0-rc.3'],
      ['2.0.5-rc.1', ['v2.0.4', 'v2.1.0'], 'release-2.0.5-rc.1'],
      ['2.1.0-rc.1', ['v2.0.0', 'v3.0.0-beta.1'], 'release-2.1.0-rc.1'],
      // Overtaken by nothing: its own tag, older ones and tags that are no
      // version.
      ['2.0.0-rc.2', ['v2.0.0-rc.1', 'v2.0.0-rc.2'], 'rc'],
      ['2.0.0-rc.1', ['v1.10.0', 'v2.0.0-beta.9'], 'rc'],
      ['2.1.0-rc.1', ['v2.0.0', 'v2.1.0-beta.1'], 'rc'],
      ['2.0.0-rc.1', ['v2', 'v9', 'extension-v3.0.0'], 'rc'],
    ]) {
      assert.equal(distTagFor(version, tags), distTag, version);
    }
    // Its word has to be one npm takes all the same.
    assert.throws(() => distTagFor('2.0.0-1', ['v2.0.0']), PlanError);
  });

  it('never reads as a version or a range, which npm refuses', () => {
    // npm asks semver, which takes `v2-old` and refuses `v2.0` and `x`. A name
    // that opens with two letters and is no number is never a range.
    for (const tag of [
      distTagFor('2.0.5', ['v2.1.0']),
      distTagFor('10.20.30', ['v11.0.0']),
      distTagFor('2.0.0-rc.1', ['v2.0.0-rc.2']),
    ]) {
      assert.match(tag, /^release-\d+\.\d+\.\d+(?:-rc\.1)?$/);
    }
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

  it('refuses a word npm reads as a range, and says what to use', () => {
    // `npm publish` (lib/commands/publish.js) refuses a tag for which
    // semver.validRange gives an answer, and the publish comes after the
    // GitHub release. Docusaurus depends on the same semver.
    const semver = require(
      require.resolve('semver', {
        paths: [path.dirname(require.resolve('@docusaurus/core/package.json'))],
      }),
    );
    const letters = [...'abcdefghijklmnopqrstuvwxyz'];
    const two = letters.flatMap((a) => letters.map((b) => a + b));
    const words = [
      ...two,
      ...two.flatMap((word) => letters.map((c) => word + c)),
      ...['vvvx', 'vvvvx', 'vxv', 'xxvx', 'vvxx', 'next', 'canary', 'dev'],
    ];
    const ranges = [];
    for (const word of words) {
      if (semver.validRange(word)) {
        ranges.push(word);
        assert.throws(
          () => distTagFor(`2.0.0-${word}.1`),
          (error) =>
            error instanceof PlanError &&
            error.message.includes(`npm reads "${word}" as a version range`) &&
            /Use alpha, beta or rc, as in 2\.0\.0-beta\.1 or 2\.0\.0-rc\.1\.$/.test(
              error.message,
            ),
          word,
        );
      } else {
        assert.equal(distTagFor(`2.0.0-${word}.1`), word);
      }
    }
    assert.deepEqual(ranges, ['vx', 'vvx', 'vvvx', 'vvvvx']);
    // The dist-tags an overtaken version gets are none.
    for (const own of ['release-2.0.5', 'release-2.0.0-rc.1']) {
      assert.equal(semver.validRange(own), null, own);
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
      latest: true,
      starter: true,
      majorTag: 'v2',
      notice: {
        title: 'latest goes to 2.0.0',
        text:
          '2.0.0 is the newest stable version, so it takes latest on npm, ' +
          'the Latest mark on GitHub and the default branch of the starter.',
      },
      noticeOnNpm: {
        title: 'Check that latest is on 2.0.0',
        text:
          'npm already had 2.0.0, so nothing was published and its ' +
          'dist-tags are what they were. 2.0.0 is the newest stable ' +
          'version: npm view coursewright dist-tags shows whether latest ' +
          'is on it, and if it is not, run: npm dist-tag add ' +
          'coursewright@2.0.0 latest. The Latest mark on GitHub and the ' +
          'default branch of the starter go to it as in any run.',
      },
    });
  });

  it('says of a version npm already had that nothing was published', () => {
    // A re-run after a later job failed, a manual run for an old tag, a
    // version that went out by hand: the publish job finds the version on npm
    // and publishes nothing, so no sentence may say under which dist-tag it
    // goes out. What the other jobs do stays said.
    const had = (version) =>
      `npm already had ${version}, so nothing was published and its ` +
      'dist-tags are what they were. ';
    const of = (version, tags, onMain = false) =>
      plan({ tag: `v${version}`, packageVersion: version, tags, onMain });
    for (const [found, title, rest] of [
      [
        of('2.0.5', ['v2.0.4', 'v2.0.5', 'v2.1.0'], true),
        'latest stays on 2.1.0',
        '2.0.5 is older than 2.1.0: its GitHub release is not marked ' +
          'Latest, and the starter is left alone. npm install ' +
          'coursewright@2.0.5 installs it.',
      ],
      [
        of('2.0.0-rc.1', ['v2.0.0-rc.1', 'v2.0.0-rc.2']),
        'Leave latest alone',
        '2.0.0-rc.2 is tagged, which is newer than 2.0.0-rc.1, so the ' +
          'starter is left alone. npm install coursewright@2.0.0-rc.1 ' +
          'installs it.',
      ],
      [
        of('2.1.0-rc.1', ['v2.0.0', 'v2.1.0-rc.2']),
        'latest stays on 2.0.0',
        '2.1.0-rc.2 is tagged, which is newer than 2.1.0-rc.1, so the ' +
          'starter is left alone. npm install coursewright@2.1.0-rc.1 ' +
          'installs it.',
      ],
      [
        of('2.1.0-rc.1', ['v2.0.0', 'v2.1.0-rc.1']),
        'latest stays on 2.0.0',
        '2.1.0-rc.1 is a prerelease: npm view coursewright dist-tags shows ' +
          'whether rc is on it.',
      ],
      [
        of('2.0.0-rc.1', ['v1.10.0', 'v2.0.0-beta.1', 'v2.0.0-rc.1']),
        'Check that latest is on 2.0.0-rc.1',
        'No stable version is on npm yet, so latest is on a prerelease: ' +
          'npm view coursewright dist-tags shows which. If it is not ' +
          '2.0.0-rc.1, run: npm dist-tag add coursewright@2.0.0-rc.1 ' +
          'latest. See docs/contributing.md#a-prerelease.',
      ],
    ]) {
      assert.equal(found.noticeOnNpm.title, title);
      assert.equal(found.noticeOnNpm.text, had(found.version) + rest);
      assert.doesNotMatch(
        found.noticeOnNpm.text,
        /goes out under|takes the dist-tag|takes latest/,
      );
      // The run that does publish says what it publishes, and hedges nothing.
      assert.doesNotMatch(found.notice.text, /npm already had|If npm had/);
    }
  });

  it('leaves latest, the Latest mark and the starter to a newer one', () => {
    const late = plan({
      tag: 'v2.0.5',
      packageVersion: '2.0.5',
      tags: ['v2.0.4', 'v2.0.5', 'v2.1.0', 'v2.2.0-rc.1'],
    });
    assert.equal(late.distTag, 'release-2.0.5');
    assert.equal(late.latest, false);
    assert.equal(late.starter, false);
    assert.equal(late.prerelease, false);
    assert.equal(late.majorTag, null);
    assert.equal(late.notice.title, 'latest stays on 2.1.0');
    assert.match(late.notice.text, /under the dist-tag release-2\.0\.5,/);
    // Still cut from main, and still refused when it is not.
    assert.throws(
      () =>
        plan({
          tag: 'v2.0.5',
          packageVersion: '2.0.5',
          tags: ['v2.1.0'],
          onMain: false,
        }),
      PlanError,
    );
  });

  it('asks for latest to be moved while npm has no stable version', () => {
    const candidate = (tags, version = '2.0.0-rc.1') =>
      plan({
        tag: `v${version}`,
        packageVersion: version,
        tags,
        onMain: false,
      });
    // 1.x was never on npm, so its tags are no stable version there.
    const first = candidate(['v1.10.0', 'v2.0.0-beta.1', 'v2', 'v2.0.0-rc.1']);
    assert.equal(first.latest, false);
    assert.equal(first.starter, true);
    assert.equal(first.notice.title, 'Move latest to 2.0.0-rc.1');
    assert.match(
      first.notice.text,
      /run: npm dist-tag add coursewright@2\.0\.0-rc\.1 latest\. /,
    );
    const behind = candidate(['v2.0.0-rc.1', 'v2.0.0-rc.2']);
    assert.equal(behind.starter, false);
    assert.equal(behind.latest, false);
    assert.equal(behind.prerelease, true);
    assert.equal(behind.distTag, 'release-2.0.0-rc.1');
    assert.equal(behind.majorTag, null);
    assert.equal(behind.notice.title, 'Leave latest alone');
    assert.equal(
      behind.notice.text,
      '2.0.0-rc.2 is tagged, which is newer than 2.0.0-rc.1. So 2.0.0-rc.1 ' +
        'takes the dist-tag release-2.0.0-rc.1, rc stays where it is, and ' +
        'the starter is left alone. npm install coursewright@2.0.0-rc.1 ' +
        'installs it.',
    );
    const after = candidate(['v2.0.0', 'v2.1.0-rc.1'], '2.1.0-rc.1');
    assert.equal(after.starter, true);
    assert.equal(after.notice.title, 'latest stays on 2.0.0');
    assert.doesNotMatch(after.notice.text, /npm dist-tag/);
    assert.match(after.notice.text, /under the dist-tag rc\.$/);
    const patch = candidate(['v2.0.4', 'v2.1.0'], '2.0.5-rc.1');
    assert.equal(patch.starter, false);
    assert.equal(patch.notice.title, 'latest stays on 2.1.0');
    assert.match(
      patch.notice.text,
      /takes the dist-tag release-2\.0\.5-rc\.1,/,
    );
    // Overtaken by a prerelease while `latest` is on a stable version.
    const older = candidate(['v2.0.0', 'v2.1.0-rc.2'], '2.1.0-rc.1');
    assert.equal(older.notice.title, 'latest stays on 2.0.0');
    assert.match(older.notice.text, /^2\.1\.0-rc\.2 is tagged/);
  });

  it('publishes a prerelease under its identifier, from any branch', () => {
    const { notice, noticeOnNpm, ...beta } = plan({
      tag: 'v2.0.0-beta.1',
      packageVersion: '2.0.0-beta.1',
      onMain: false,
    });
    assert.deepEqual(beta, {
      version: '2.0.0-beta.1',
      prerelease: true,
      distTag: 'beta',
      latest: false,
      starter: true,
      majorTag: 'v2',
    });
    assert.equal(notice.title, 'Move latest to 2.0.0-beta.1');
    assert.equal(noticeOnNpm.title, 'Check that latest is on 2.0.0-beta.1');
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
        tags: ['v2.1.0'],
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

  it('refuses, in a run, a list of tags that does not name the tag', () => {
    // An empty or a cut-off list says that nothing is newer, which is how an
    // old version would take `latest`, the Latest mark and the starter.
    const a = 'a'.repeat(40);
    const inRun = (tags) =>
      planRelease({
        tag: 'v2.0.5',
        packageVersion: '2.0.5',
        tags,
        onMain: true,
        tagCommit: a,
        runCommit: a,
      });
    for (const tags of [[], ['v2.0.0'], ['v2.1.0', 'v2', 'extension-v2.0.5']]) {
      assert.throws(
        () => inRun(tags),
        (error) =>
          error instanceof PlanError &&
          /the list of tags does not name v2\.0\.5/.test(error.message),
        tags.join(' '),
      );
    }
    assert.equal(inRun(['v2.0.0', 'v2.0.5']).latest, true);
    assert.equal(inRun(['v2.0.5', 'v2.1.0']).latest, false);
    // By hand, before the tag exists, the list cannot name it.
    assert.equal(plan({ tag: 'v2.0.5', packageVersion: '2.0.5' }).latest, true);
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
        latest: true,
        starter: true,
        majorTag: null,
        notice: { title: 'A title', text: 'And a sentence.' },
        noticeOnNpm: { title: 'Another', text: 'And one more.' },
      }),
      [
        'version=2.1.4',
        'prerelease=false',
        'dist_tag=latest',
        'latest=true',
        'starter=true',
        'latest_notice=title=A title::And a sentence.',
        'latest_notice_on_npm=title=Another::And one more.',
        'major_tag=',
      ].join('\n'),
    );
    // One line each, and nothing that ends a notice's title early.
    for (const tags of [[], ['v2.1.0'], ['v2.0.0-rc.1']]) {
      const lines = outputLines(plan({ tags })).split('\n');
      assert.equal(lines.length, 8);
      assert.match(lines[5], /^latest_notice=title=[^:,%]+::[^%]+$/);
      assert.match(lines[6], /^latest_notice_on_npm=title=[^:,%]+::[^%]+$/);
    }
  });
});

describe('the plan of an extension tag', () => {
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
  const plan = (overrides) =>
    planExtension({
      tag: 'extension-v2.1.0',
      extensionVersion: '2.1.0',
      onMain: true,
      tagCommit: a,
      runCommit: a,
      ...overrides,
    });
  const refuses = (overrides, message) =>
    assert.throws(
      () => plan(overrides),
      (error) => error instanceof PlanError && message.test(error.message),
      JSON.stringify(overrides),
    );

  it('is the version the tag names', () => {
    assert.deepEqual(plan(), { version: '2.1.0' });
    assert.deepEqual(
      plan({ tag: 'extension-v1.10.0', extensionVersion: '1.10.0' }),
      { version: '1.10.0' },
    );
  });

  it('refuses a stable tag whose commit is not on main', () => {
    refuses({ onMain: false }, /^extension-v2\.1\.0 .* not on main\. /);
  });

  it('refuses what is not an extension tag', () => {
    for (const tag of [
      'v2.1.0',
      '2.1.0',
      'vscode-v2.1.0',
      'extension-2.1.0',
      'extension-v2.1',
      'extension-v2.1.0+5',
      'extension-v2.1.0-beta.01',
      'extension-v',
      'extension-v2.1.0\n',
      '',
      undefined,
    ]) {
      refuses(
        { tag },
        /is not an extension tag\. Extension tags are extension-v<version>, as in extension-v1\.10\.0\.$/,
      );
    }
  });

  it('refuses a prerelease, which the Marketplace would', () => {
    for (const version of ['2.1.0-rc.1', '2.1.0-0', '3.0.0-vx']) {
      refuses(
        { tag: `extension-v${version}`, extensionVersion: version },
        /is a prerelease\. The Visual Studio Marketplace refuses prerelease versions/,
      );
    }
  });

  it('refuses a version vscode/package.json does not have', () => {
    refuses(
      { extensionVersion: '2.0.9' },
      /names version 2\.1\.0, but vscode\/package\.json at that tag says 2\.0\.9\. /,
    );
  });

  it('refuses a run that was not started from the tag', () => {
    for (const [tagCommit, runCommit] of [
      [a, b],
      [a, ''],
      ['', ''],
      [undefined, undefined],
    ]) {
      refuses(
        { tagCommit, runCommit },
        /gh workflow run release-extension\.yml --ref extension-v2\.1\.0 -f tag=extension-v2\.1\.0/,
      );
    }
    // Said first: the way on is another run, whatever else is wrong.
    refuses({ runCommit: b, onMain: false }, /was started from/);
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

  it('prints the plan of an extension tag, and refuses as an error line', () => {
    const extension = require('../../vscode/package.json').version;
    const a = 'a'.repeat(40);
    const planned = (tag, { onMain = 'true', runCommit = a } = {}) =>
      run(
        ['--extension', tag, '--on-main', onMain]
          .concat(['--tag-commit', a])
          .concat(['--run-commit', runCommit]),
      );
    // The version this tree carries is a prerelease until the release commit,
    // and the workflow publishes no such extension.
    const own = planned(`extension-v${extension}`);
    if (extension.includes('-')) {
      assert.equal(own.status, 1);
      assert.match(own.stderr, /^::error::extension-v\S+ is a prerelease\. /);
    } else {
      assert.equal(own.status, 0, own.stderr);
      assert.equal(own.stdout, `version=${extension}\n`);
    }
    const other = planned('extension-v0.0.1');
    assert.equal(other.status, 1);
    assert.equal(other.stdout, '');
    assert.match(
      other.stderr,
      /^::error::extension-v0\.0\.1 names version 0\.0\.1, but vscode\/package\.json /,
    );
    const branch = planned('extension-v0.0.1', { runCommit: 'b'.repeat(40) });
    assert.match(branch.stderr, /gh workflow run release-extension\.yml /);
  });

  it('takes every fact of an extension tag, or gives no answer', () => {
    // A flag left out holds nothing.
    const a = 'a'.repeat(40);
    const facts = ['--on-main', 'true', '--tag-commit', a, '--run-commit', a];
    for (const args of [
      ['--extension'],
      ['--extension', 'extension-v2.1.0'],
      ['--extension', 'extension-v2.1.0', ...facts.slice(2)],
      ['--extension', 'extension-v2.1.0', ...facts.slice(0, 4)],
      ['--extension', 'extension-v2.1.0', ...facts.slice(0, 5)],
      [
        '--extension',
        'extension-v2.1.0',
        '--on-main',
        'yes',
        ...facts.slice(2),
      ],
      ['--extension', 'extension-v2.1.0', ...facts, '--other', 'x'],
    ]) {
      const result = run(args);
      assert.equal(result.status, 1, args.join(' '));
      assert.match(result.stderr, /call this as /, args.join(' '));
    }
  });

  it('checks the npm version on its own', () => {
    assert.equal(run(['--npm-version', '11.6.0']).status, 0);
    const old = run(['--npm-version', '10.9.2']);
    assert.equal(old.status, 1);
    assert.match(old.stderr, /11\.5\.1 or later/);
  });
});
