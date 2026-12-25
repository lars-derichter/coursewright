const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('./helpers/cli-project');
const { loadYaml } = require('../lib/load-yaml');
const { parseFrontmatter } = require('../lib/convert/frontmatter');

/** An author's YAML file that says nothing: no text, or only comments. */
const NOTHING = {
  'an empty file': '',
  'blank lines': '\n  \n',
  'comments alone': '# terms:\n#   - term: loop\n',
  'comments behind a byte order mark, with CRLF': '\uFEFF# terms:\r\n# x\r\n',
};

describe('loadYaml', () => {
  for (const [name, text] of Object.entries(NOTHING)) {
    it(`reads ${name} as nothing`, () => {
      assert.equal(loadYaml(text), null);
    });
  }

  it('reads the rest as js-yaml does, and throws where it does', () => {
    assert.deepEqual(loadYaml('# a\nterms: [x]\n'), { terms: ['x'] });
    assert.equal(loadYaml('---\n# a\n'), null);
    assert.throws(() => loadYaml('a: b: c\n'), /YAMLException|mapping/);
    assert.throws(() => loadYaml('a: 1\n---\nb: 2\n'), /single document/);
  });
});

describe('a glossary file that says nothing', () => {
  // Defect q of the review of phase 6.
  const FILE = 'sources/reference-materials/glossary.yml';
  for (const [name, text] of Object.entries(NOTHING)) {
    it(`has no terms, for all three commands: ${name}`, (t) => {
      const { run, refuses } = cliProject(t, {
        [FILE]: text,
        'course/01-a/09-glossary.md': page('Glossary'),
      });
      const said = /\[build-glossary\] glossary\.yml has no "terms" list\n/;
      refuses(['build-glossary'], said);
      refuses(['build-glossary', '--check'], said);
      const { output } = run('check');
      assert.match(output, said);
      assert.doesNotMatch(output, /expected a document/);
    });
  }
});

describe('a frontmatter block of comments alone', () => {
  it('holds no keys', () => {
    assert.deepEqual(parseFrontmatter('---\n# title: A\n---\nText\n').data, {});
  });
});
