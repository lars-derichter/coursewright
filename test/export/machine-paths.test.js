const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');

const { machinePath, pdfParts } = require('../helpers/machine-paths');

/**
 * The search the export tests hold a document to (test/helpers/machine-paths.js)
 * has to find a folder where one is, or a document that names one passes.
 */

describe('machinePath', () => {
  const folder = 'C:\\Users\\Zoe\\My Course';
  const found = (text, encoding = 'utf8') =>
    machinePath(Buffer.from(text, encoding), [folder]);

  for (const [name, text] of Object.entries({
    'with backslashes': 'C:\\Users\\Zoe\\My Course\\course\\a.png',
    'with slashes': 'C:/Users/Zoe/My Course/course/a.png',
    'with backslashes doubled': 'C:\\\\Users\\\\Zoe\\\\My Course\\\\course',
    'in another case': 'c:/users/zoe/my course/course/a.png',
    'with percent escapes': 'file:///C:/Users/Zoe/My%20Course/course/a.png',
    'with every sign escaped': 'C%3A%5CUsers%5CZoe%5CMy%20Course',
    'with an entity of XML': 'descr="C:/Users/Zoe/My&#32;Course/course"',
    'broken over lines': 'see C:/Users/\nZoe/My\n  Course/course/a.png',
  })) {
    it(`finds a folder ${name}`, () => {
      assert.match(found(text) ?? '', /zoe/i);
    });
  }

  it('finds a folder in UTF-16, either byte order', () => {
    const text = 'C:/Users/Zoe/My Course/course/a.png';
    assert.notEqual(found(text, 'utf16le'), null);
    const swapped = Buffer.from(text, 'utf16le').swap16();
    assert.notEqual(machinePath(swapped, [folder]), null);
  });

  it('finds the start of the name of a folder', () => {
    const data = Buffer.from('/var/tmp/coursewright-export-Ab12/page.typ');
    assert.notEqual(machinePath(data, ['coursewright-export-']), null);
  });

  it('finds none in a path from the project', () => {
    assert.equal(found('descr="course/01-my course/_files/a.png"'), null);
    assert.equal(found('Zoe, in My Course, on C:'), null);
  });
});

describe('pdfParts', () => {
  const pdf = (stream, eol = '\n') =>
    Buffer.concat([
      Buffer.from(`%PDF-1.7${eol}1 0 obj${eol}<</Filter/FlateDecode>>${eol}`),
      Buffer.from(`stream${eol}`),
      stream,
      Buffer.from(`${eol}endstream${eol}endobj${eol}`),
    ]);
  const title = '/Title (/Users/zoe/course/a.png)';

  it('gives the file and each compressed stream inflated', () => {
    for (const eol of ['\n', '\r\n']) {
      const whole = pdf(zlib.deflateSync(Buffer.from(title)), eol);
      const parts = pdfParts(whole);
      assert.equal(parts.size, 2);
      assert.equal(machinePath(whole, ['/Users/zoe']), null);
      assert.ok(
        [...parts.values()].some((data) => machinePath(data, ['/Users/zoe'])),
      );
    }
  });

  it('leaves a stream that is not compressed to the file', () => {
    const parts = pdfParts(pdf(Buffer.from(title)));
    assert.deepEqual([...parts.keys()], ['the file']);
    assert.notEqual(machinePath(parts.get('the file'), ['/Users/zoe']), null);
  });
});
