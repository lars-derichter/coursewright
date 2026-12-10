const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { hashBinaryBytes, hashText } = require('../../lib/project/hash');

describe('hashText', () => {
  it('is stable and distinguishes different content', () => {
    assert.equal(hashText('hello\n'), hashText('hello\n'));
    assert.notEqual(hashText('hello\n'), hashText('goodbye\n'));
    assert.match(hashText('hello\n'), /^[0-9a-f]{64}$/);
  });

  it('reads CRLF and a lone CR as the same line ending as LF', () => {
    const lf = hashText('one\ntwo\nthree\n');
    assert.equal(hashText('one\r\ntwo\r\nthree\r\n'), lf);
    assert.equal(hashText('one\rtwo\rthree\r'), lf);
    assert.equal(hashText('one\r\ntwo\nthree\r'), lf);
  });

  it('ignores a leading BOM, and only a leading one', () => {
    assert.equal(hashText('﻿hello\n'), hashText('hello\n'));
    assert.notEqual(hashText('hello﻿\n'), hashText('hello\n'));
  });

  it('treats a nullish input as the empty string', () => {
    assert.equal(hashText(undefined), hashText(''));
    assert.equal(hashText(null), hashText(''));
  });

  it('keeps trailing whitespace and the final newline', () => {
    // Adding or removing either is a real edit to the file, and a hash that hid
    // it would leave local reading as unchanged while Canvas never sees it.
    assert.notEqual(hashText('hello'), hashText('hello\n'));
    assert.notEqual(hashText('hello\n'), hashText('hello\n\n'));
    assert.notEqual(hashText('hello  \n'), hashText('hello\n'));
  });
});

describe('hashBinaryBytes', () => {
  it('does not normalise bytes: CRLF, LF and a BOM all count', () => {
    // A 0x0d inside a PNG is data, and rewriting it would produce a hash no
    // uploaded file ever matches.
    const lf = hashBinaryBytes(Buffer.from('one\ntwo\n'));
    assert.notEqual(hashBinaryBytes(Buffer.from('one\r\ntwo\r\n')), lf);
    assert.notEqual(hashBinaryBytes(Buffer.from('\ufeffone\ntwo\n')), lf);
    assert.equal(hashText('one\ntwo\n'), lf);
  });
});
