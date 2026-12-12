const assert = require('node:assert/strict');
const { it } = require('node:test');

/**
 * Tests of a defect that is known and not fixed yet.
 *
 * Each asserts what the fix has to make true and is marked `todo`, so it runs
 * and fails without failing the suite. `node:test` says nothing when a `todo`
 * test starts to pass, though, and nothing when one fails before it reaches
 * the assertion that states its finding: a fix would leave its marker behind,
 * and a typo in a test's setup would pass for the defect for as long as the
 * marker stayed. So `knownDefects()` keeps count, and the test
 * `noneFixedOrBroken` adds at the end of a suite fails for either.
 *
 * What tells the two failures apart is the error. An `AssertionError` is the
 * finding; anything else is the test not getting there. A fact a test needs
 * before its finding can show therefore goes through `precondition`, which
 * throws a plain `Error`, and never through `assert`.
 */

const TODO = 'known defect, not fixed yet';

/**
 * @returns {{
 *   knownDefect: (name: string, fn: Function) => void,
 *   noneFixedOrBroken: (remedy: string) => void,
 * }} `knownDefect` declares one `todo` test; `noneFixedOrBroken` declares the
 *   closing check, and `remedy` says what to do with a test that passes now.
 *   Call it after the last `knownDefect` of the same `describe`, whose tests
 *   run in the order they are declared.
 */
function knownDefects() {
  const fixed = [];
  const broken = [];

  function knownDefect(name, fn) {
    it(name, { todo: TODO }, async (t) => {
      try {
        await fn(t);
      } catch (err) {
        if (!(err instanceof assert.AssertionError)) {
          broken.push(`${name}: ${err && err.message}`);
        }
        throw err;
      }
      fixed.push(name);
    });
  }

  function noneFixedOrBroken(remedy) {
    it('marks as a known defect only a test that still fails on its finding', () => {
      assert.deepEqual(
        broken,
        [],
        'these stop before the assertion that states their finding',
      );
      assert.deepEqual(fixed, [], `these pass now: ${remedy}`);
    });
  }

  return { knownDefect, noneFixedOrBroken };
}

/**
 * Hold a fact a known-defect test needs before its finding can show. Not an
 * assertion: when it fails, the test is broken, and the defect is not shown.
 */
function precondition(holds, message) {
  if (!holds) throw new Error(`precondition failed: ${message}`);
}

module.exports = { knownDefects, precondition };
