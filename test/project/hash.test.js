const { describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  createAssetHash,
  hashAssetBlob,
  hashAssetFile,
  hashBinaryBytes,
  hashText,
} = require('../../lib/project/hash');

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

describe('createAssetHash', () => {
  const asset = (...chunks) => {
    const hash = createAssetHash();
    for (const chunk of chunks) hash.update(Buffer.from(chunk));
    return hash.digest();
  };

  it('folds CRLF in a text, and leaves the hash of an LF file the plain one', () => {
    const lf = hashBinaryBytes(Buffer.from('één\ntwo\n'));
    assert.equal(asset('één\ntwo\n'), lf);
    assert.equal(asset('één\r\ntwo\r\n'), lf);
  });

  it('counts a lone CR and a BOM', () => {
    for (const text of ['one\rtwo\n', '\ufeffone\ntwo\n', 'one\ntwo\r']) {
      assert.equal(asset(text), hashBinaryBytes(Buffer.from(text)));
    }
  });

  it('hashes the bytes as they are once there is a NUL among them, however late', () => {
    const late = `${'a\r\n'.repeat(4000)}\0\r\n`;
    assert.equal(asset(late), hashBinaryBytes(Buffer.from(late)));
    assert.equal(asset('a\r\n', 'b\0'), asset('a\r\nb\0'));
  });

  it('reads a CRLF split over two chunks as one', () => {
    assert.equal(asset('a\r', '\nb', '\r', '\n'), asset('a\nb\n'));
    assert.equal(asset('a\r', 'b\r', '\r\n'), asset('a\rb\r\r\n'));
  });

  it('is the same over a Blob', async () => {
    assert.equal(await hashAssetBlob(new Blob(['a\r\n', 'b'])), asset('a\nb'));
  });
});

describe('hashAssetFile', () => {
  function fileOf(t, bytes) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-hash-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'data.csv');
    fs.writeFileSync(file, bytes);
    return file;
  }

  it('reads the file a piece at a time, and a CRLF over two pieces as one', (t) => {
    // Whole, a text is one string while it is folded, and Node.js has none
    // longer than 512 MiB. The CR here is the last byte of the first piece.
    const row = 'a,b\n';
    const lf = `${row.repeat((1 << 20) / row.length - 1)}a,b`;
    assert.equal(Buffer.byteLength(lf), (1 << 20) - 1);
    const file = fileOf(t, `${lf}\r\nlast\r\n`);
    const whole = mock.method(fs, 'readFileSync');
    t.after(() => whole.mock.restore());

    assert.equal(
      hashAssetFile(file),
      hashBinaryBytes(Buffer.from(`${lf}\nlast\n`)),
    );
    assert.equal(whole.mock.callCount(), 0);
  });

  it('hashes the bytes as they are for a NUL in a later piece, and an empty file', (t) => {
    const late = Buffer.concat([
      Buffer.from('a\r\n'.repeat((1 << 20) / 2)),
      Buffer.from([0]),
    ]);
    assert.equal(hashAssetFile(fileOf(t, late)), hashBinaryBytes(late));
    assert.equal(
      hashAssetFile(fileOf(t, '')),
      hashBinaryBytes(Buffer.alloc(0)),
    );
  });
});
