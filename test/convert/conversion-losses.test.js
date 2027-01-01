const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { convertHtml } = require('../../lib/convert/html-to-markdown');
const { markdownToHtml } = require('../../lib/convert/markdown-to-html');
const { parseFrontmatter } = require('../../lib/convert/frontmatter');

/**
 * What a pull could not convert (S-02 of the engine review), which is what the
 * sync asks about before it writes the page. It has to stay quiet about
 * everything a push of this tool or a save in Canvas's editor puts in a page:
 * a question at every pull is one nobody reads.
 */

const ROOT = path.join(__dirname, '..', '..');
const losses = (html, options) => convertHtml(html, options).losses;

describe('what the conversion to markdown loses', () => {
  it('names each element markdown has no form for, and how many', () => {
    assert.deepEqual(
      losses(
        '<p>A <cite>book</cite> and <cite>another</cite>, <u>now</u>.</p>' +
          '<dl><dt>Term</dt><dd>Text</dd></dl><pre>as  typed</pre>',
      ),
      [
        { what: '<cite>', count: 2 },
        { what: '<dd>', count: 1 },
        { what: '<dl>', count: 1 },
        { what: '<dt>', count: 1 },
        { what: '<pre>', count: 1 },
        { what: '<u>', count: 1 },
      ],
    );
  });

  it('names a drawing or a formula once, and one without text too', () => {
    assert.deepEqual(
      losses(
        '<p>a <svg><g><path d="M0 0"></path></g></svg> b ' +
          '<math><mi>x</mi><mo>=</mo></math></p>',
      ),
      [
        { what: '<math>', count: 1 },
        { what: '<svg>', count: 1 },
      ],
    );
  });

  it('names a table that loses its shape', () => {
    const row = '<tr><td>a</td><td>b</td></tr>';
    assert.deepEqual(
      losses(`<table><tr><td colspan="2">a</td></tr>${row}${row}</table>`),
      [{ what: 'merged table cell', count: 1 }],
    );
    assert.deepEqual(
      losses(`<table><tr><td><table>${row}</table></td></tr></table>`),
      [{ what: '<table>', count: 1 }],
    );
    // Kept as HTML (`kept-table.test.js`), with all that is in it.
    assert.deepEqual(
      losses('<table><tr><td>a <cite>box</cite></td></tr></table>'),
      [],
    );
    assert.deepEqual(losses(`<table>${row}${row}</table>`), []);
  });

  it('counts nothing twice in an alert, and nothing in HTML it keeps', () => {
    assert.deepEqual(
      losses(
        '<div class="markdown-alert markdown-alert-note"><p class="markdown-alert-title"><u>Note</u></p><p><cite>A</cite></p></div>',
      ),
      [{ what: '<cite>', count: 1 }],
    );
    assert.deepEqual(
      losses(
        '<details><summary><cite>S</cite></summary><p>a</p></details>' +
          '<video controls=""><u>none</u></video>' +
          '<p>Press <kbd>Ctrl</kbd>, <mark>now</mark>, in <abbr title="t">HTML</abbr>.</p>' +
          '<table><tr><td><ul><li><cite>A</cite></li></ul></td><td>b</td></tr></table>',
      ),
      [],
    );
  });

  it('says nothing about looks, containers and what Canvas adds itself', () => {
    assert.deepEqual(
      losses(
        '<link rel="stylesheet" href="https://example.org/a.css">' +
          '<div class="dp-wrapper"><section><p style="color: red;">a <span style="background: blue;">b</span></p></section></div>' +
          '<p><a id="here"></a><font color="red">c</font></p>',
      ),
      [],
    );
  });
});

describe('what the conversion loses of a page this tool pushed', () => {
  it('is nothing, for every page of the starter', () => {
    const course = path.join(ROOT, 'starter', 'course');
    const pages = fs
      .readdirSync(course, { recursive: true })
      .filter((file) => file.endsWith('.md'));
    assert.ok(pages.length > 10);
    for (const file of pages) {
      const { content } = parseFrontmatter(
        fs.readFileSync(path.join(course, file), 'utf8'),
      );
      assert.deepEqual(losses(markdownToHtml(content)), [], file);
    }
  });

  it('is nothing after a save in the editor of Canvas', () => {
    const folder = path.join(ROOT, 'test', 'fixtures', 'rce-save');
    const files = fs.readdirSync(folder).filter((f) => f.endsWith('.html'));
    assert.equal(files.length, 8);
    for (const file of files) {
      const html = fs.readFileSync(path.join(folder, file), 'utf8');
      assert.deepEqual(losses(html), [], file);
    }
  });
});
