const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { IGNORED, readDefaults } = require('../../lib/export/defaults-file');

describe('readDefaults', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-defaults-'));
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  const read = (yaml) => {
    const file = path.join(root, 'defaults.yml');
    fs.writeFileSync(file, yaml);
    return readDefaults(file);
  };

  const lines = (yaml) => read(yaml).ignored.map(({ line }) => line);

  it('finds the reader under each of its two names', () => {
    assert.deepEqual(lines('from: markdown\n'), ['from: markdown']);
    assert.deepEqual(lines('reader: markdown+smart\n'), [
      'reader: markdown+smart',
    ]);
  });

  it('has nothing to ignore in a file without one, or with the one pages are in', () => {
    for (const yaml of ['', 'toc-depth: 2\n', 'from: gfm\n', '- a list\n']) {
      assert.deepEqual(read(yaml).ignored, [], yaml);
      assert.equal(read(yaml).rest, null, yaml);
    }
  });

  it('gives its variables, and none when it has none', () => {
    assert.deepEqual(read('variables:\n  margin: 2cm\n').variables, {
      margin: '2cm',
    });
    assert.deepEqual(read('variables: margin\n').variables, {});
    assert.deepEqual(read('toc-depth: 2\n').variables, {});
  });

  it('finds each line that would break an export or that it answers itself', () => {
    assert.deepEqual(
      lines(
        'to: html\nwriter: docx\noutput-file: out/x.pdf\ntemplate: my.typ\n' +
          'reference-doc: my.docx\npdf-engine: xelatex\nignore-args: true\n' +
          'dump-args: true\nstrip-comments: true\n' +
          'metadata:\n  page-images: [a, b]\nvariables:\n  body: gone\n',
      ),
      [
        'to: html',
        'writer: docx',
        'output-file: out/x.pdf',
        'template: my.typ',
        'reference-doc: my.docx',
        'pdf-engine: xelatex',
        'ignore-args: true',
        'dump-args: true',
        'strip-comments: true',
        'metadata: page-images: ["a","b"]',
        'variables: body: gone',
      ],
    );
  });

  it('finds a second file to read, and the text of the document as metadata', () => {
    // A file before the page took the exporter's own metadata from the top of
    // the document: no title page, no contents and no titles on the alerts.
    // And metadata reaches a template as a variable does.
    const { ignored, rest } = read(
      'input-files: ["${.}/first.md"]\ninput-file: more.md\n' +
        'metadata:\n  body: gone\n  author: Me\n',
    );
    assert.deepEqual(
      ignored.map(({ line }) => line),
      [
        'input-files: ["${.}/first.md"]',
        'input-file: more.md',
        'metadata: body: gone',
      ],
    );
    assert.match(ignored[0].reason, /hands pandoc the page/);
    assert.match(ignored[2].reason, /goes to a template by that name/);
    assert.deepEqual(JSON.parse(rest), { metadata: { author: 'Me' } });
  });

  it('finds a data folder set by its own name, where pandoc hangs, and no other', () => {
    for (const value of ['${USERDATA}', '${USERDATA}/styles']) {
      const { ignored, rest } = read(`data-dir: "${value}"\ntoc-depth: 2\n`);
      assert.deepEqual(
        ignored.map(({ line }) => line),
        [`data-dir: ${value}`],
      );
      assert.match(ignored[0].reason, /never comes back/);
      assert.deepEqual(JSON.parse(rest), { 'toc-depth': 2 });
    }
    // A folder of the author's own is theirs to name.
    for (const yaml of [
      'data-dir: "${.}/pandoc"\n',
      'data-dir: /opt/pandoc\n',
    ]) {
      assert.deepEqual(read(yaml).ignored, [], yaml);
      assert.equal(read(yaml).rest, null, yaml);
    }
  });

  it('gives pandoc the rest of the file, read as pandoc reads it', () => {
    const { rest, variables } = read(
      'template: my.typ\ntoc-depth: 2\nfilters: ["${.}/a.lua", b.lua]\n' +
        'metadata:\n  page-images: x\n  date: 2026-01-01\n  note: ${.} yes\n' +
        '  draft: yes\nvariables:\n  body: gone\n  margin: 2cm\n',
    );
    assert.deepEqual(JSON.parse(rest), {
      'toc-depth': 2,
      // The folder of the file, which the copy is not in.
      filters: [`${root.split(path.sep).join('/')}/a.lua`, 'b.lua'],
      // Text to pandoc, all of it.
      metadata: { date: '2026-01-01', note: '${.} yes', draft: 'yes' },
      variables: { margin: '2cm' },
    });
    assert.deepEqual(variables, { margin: '2cm' });
  });

  it('leaves a file that is no YAML, or not there, to pandoc', () => {
    const nothing = { ignored: [], rest: null, variables: {} };
    assert.deepEqual(read('from: [markdown\n'), nothing);
    assert.deepEqual(readDefaults(path.join(root, 'none.yml')), nothing);
  });

  it('finds nothing to say about the shipped one', () => {
    assert.deepEqual(
      readDefaults(path.join(__dirname, '../../export-styles/defaults.yml')),
      { ignored: [], rest: null, variables: {} },
    );
  });

  it('has each key in the list of the docs, and no other', () => {
    const docs = fs.readFileSync(
      path.join(__dirname, '../../docs/customisation.md'),
      'utf8',
    );
    const [, section] = docs.split('### What a `defaults.yml` Cannot Set');
    const rows = section.split(/^###? /m)[0].match(/^\| `.*$/gm);
    const listed = rows.flatMap((row) =>
      [...row.split(' | ')[0].matchAll(/`([^`]+)`/g)].map(([, key]) => key),
    );
    assert.deepEqual(
      listed.sort(),
      IGNORED.map(([keys]) => `${keys.join(': ')}:`).sort(),
    );
  });
});
