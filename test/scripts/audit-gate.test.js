const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { advisoryId, advisories, judge } = require('../../scripts/audit-gate');
const allowlist = require('../../scripts/audit-allowlist.json');

const url = (id) => `https://github.com/advisories/${id}`;

/** The shape `npm audit --json` gives: advisories as objects in `via`. */
function report(entries) {
  const vulnerabilities = {};
  for (const [pkg, advs, dependsOn = []] of entries) {
    vulnerabilities[pkg] = {
      name: pkg,
      via: [
        ...advs.map(([id, severity]) => ({
          name: pkg,
          severity,
          title: `${id} title`,
          url: url(id),
        })),
        ...dependsOn,
      ],
    };
  }
  return { vulnerabilities };
}

const LIST = {
  advisories: [
    { id: 'GHSA-aaaa-aaaa-aaaa', package: 'old', until: '2027-03-08' },
    { id: 'GHSA-gone-gone-gone', package: 'fixed', until: '2027-03-08' },
  ],
};

describe('audit-gate', () => {
  it('reads the GHSA id off an advisory URL', () => {
    assert.equal(advisoryId(url('GHSA-5gmw-xhrv-c9v3')), 'GHSA-5gmw-xhrv-c9v3');
  });

  it('counts advisories, not the packages that depend on them', () => {
    const found = advisories(
      report([
        ['tinypool', [['GHSA-aaaa-aaaa-aaaa', 'critical']]],
        ['@docusaurus/core', [], ['tinypool']],
      ]),
    );
    assert.deepEqual(
      found.map((a) => [a.id, a.package]),
      [['GHSA-aaaa-aaaa-aaaa', 'tinypool']],
    );
  });

  it('blocks a high or critical advisory that is not on the list', () => {
    const { blocking } = judge(
      report([['new', [['GHSA-bbbb-bbbb-bbbb', 'high']]]]),
      LIST,
      '2026-12-09',
    );
    assert.deepEqual(
      blocking.map((a) => [a.id, a.reason]),
      [['GHSA-bbbb-bbbb-bbbb', 'new']],
    );
  });

  it('warns about a listed advisory until its date, inclusive', () => {
    const rep = report([['old', [['GHSA-aaaa-aaaa-aaaa', 'critical']]]]);
    for (const today of ['2026-12-09', '2027-03-08']) {
      const { blocking, warned } = judge(rep, LIST, today);
      assert.equal(blocking.length, 0, today);
      assert.deepEqual(
        warned.map((a) => a.id),
        ['GHSA-aaaa-aaaa-aaaa'],
      );
    }
  });

  it('blocks a listed advisory once its review date has passed', () => {
    const { blocking } = judge(
      report([['old', [['GHSA-aaaa-aaaa-aaaa', 'critical']]]]),
      LIST,
      '2027-03-09',
    );
    assert.deepEqual(
      blocking.map((a) => [a.id, a.reason, a.until]),
      [['GHSA-aaaa-aaaa-aaaa', 'expired', '2027-03-08']],
    );
  });

  it('leaves moderate and low advisories to the full audit', () => {
    const { blocking, warned } = judge(
      report([
        ['uuid', [['GHSA-cccc-cccc-cccc', 'moderate']]],
        ['x', [['GHSA-dddd-dddd-dddd', 'low']]],
      ]),
      LIST,
      '2026-12-09',
    );
    assert.equal(blocking.length + warned.length, 0);
  });

  it('names a listed advisory the audit no longer reports as stale', () => {
    const { stale } = judge(
      report([['old', [['GHSA-aaaa-aaaa-aaaa', 'critical']]]]),
      LIST,
      '2026-12-09',
    );
    assert.deepEqual(
      stale.map((e) => e.id),
      ['GHSA-gone-gone-gone'],
    );
  });

  it('keeps the shipped allowlist well formed', () => {
    const ids = new Set();
    for (const entry of allowlist.advisories) {
      assert.match(entry.id, /^GHSA(-[0-9a-z]{4}){3}$/);
      assert.ok(entry.package, `${entry.id} names no package`);
      assert.match(entry.until, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(!ids.has(entry.id), `${entry.id} is listed twice`);
      ids.add(entry.id);
    }
  });
});
