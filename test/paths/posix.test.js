const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { posixFromDisk, toPosixPath } = require('../../lib/paths/posix');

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

describe('posixFromDisk', () => {
  it('is the path a link names on each system', () => {
    const { posix, win32 } = path;
    const onWindows = win32.relative('C:\\c', 'C:\\c\\01-a\\02-b.md');
    assert.equal(posixFromDisk(onWindows, win32.sep), '01-a/02-b.md');
    const elsewhere = posix.relative('/c', '/c/01-a/02-a\\b.md');
    assert.equal(posixFromDisk(elsewhere, posix.sep), '01-a/02-a\\b.md');
  });
});
