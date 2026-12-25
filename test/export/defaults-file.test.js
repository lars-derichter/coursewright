const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { readDefaults } = require('../../lib/export/defaults-file');

describe('readDefaults', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-defaults-'));
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  const read = (yaml) => {
    const file = path.join(root, 'defaults.yml');
    fs.writeFileSync(file, yaml);
    return readDefaults(file);
  };

  it('finds the reader under each of its two names', () => {
    assert.equal(read('from: markdown\n').reader, 'from: markdown');
    assert.equal(
      read('reader: markdown+smart\n').reader,
      'reader: markdown+smart',
    );
  });

  it('has none for a file that names none, or the one pages are in', () => {
    for (const yaml of ['', 'toc-depth: 2\n', 'from: gfm\n', '- a list\n']) {
      assert.equal(read(yaml).reader, null, yaml);
    }
  });

  it('gives its variables, and none when it has none', () => {
    assert.deepEqual(read('variables:\n  margin: 2cm\n').variables, {
      margin: '2cm',
    });
    assert.deepEqual(read('variables: margin\n').variables, {});
    assert.deepEqual(read('toc-depth: 2\n').variables, {});
  });

  it("finds what names a format or a file to write, which are the command's", () => {
    assert.deepEqual(read('toc-depth: 2\n').overruled, []);
    assert.deepEqual(
      read('to: html\nwriter: docx\noutput-file: out/x.pdf\n').overruled,
      ['to: html', 'writer: docx', 'output-file: out/x.pdf'],
    );
  });

  it('leaves a file that is no YAML, or not there, to pandoc', () => {
    const nothing = { reader: null, overruled: [], variables: {} };
    assert.deepEqual(read('from: [markdown\n'), nothing);
    assert.deepEqual(readDefaults(path.join(root, 'none.yml')), nothing);
  });

  it('finds nothing to say about the shipped one', () => {
    assert.deepEqual(
      readDefaults(path.join(__dirname, '../../export-styles/defaults.yml')),
      { reader: null, overruled: [], variables: {} },
    );
  });
});
