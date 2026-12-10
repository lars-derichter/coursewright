const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { toPosixPath } = require('../../lib/paths/posix');

describe('toPosixPath', () => {
  it('stores a Windows path the way every other platform reads it', () => {
    assert.equal(
      toPosixPath('01-intro\\01-welcome.md'),
      '01-intro/01-welcome.md',
    );
    assert.equal(
      toPosixPath('01-intro/01-welcome.md'),
      '01-intro/01-welcome.md',
    );
  });
});
