const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { htmlToMarkdown } = require('../../lib/convert/html-to-markdown');
const { markdownToHtml } = require('../../lib/convert/markdown-to-html');

/**
 * A table with a list, a heading or a code block in a cell has no pipe table to
 * become, so a pull keeps it as HTML. It came through as the tables plugin
 * copies it, scripts and handlers included, past the rules every other piece of
 * kept HTML goes by (C-34 of the engine review).
 */

/** Down, up and down again: the second markdown has to be the first. */
function settles(html, options) {
  const markdown = htmlToMarkdown(html, options);
  assert.equal(htmlToMarkdown(markdownToHtml(markdown), options), markdown);
  return markdown;
}

const LIST = '<ul><li>a</li></ul>';
const table = (inside, attributes = '') =>
  `<table${attributes}><tbody><tr>${inside}</tr></tbody></table>`;

describe('a table a pull keeps as HTML', () => {
  it('holds nothing that runs', () => {
    const markdown = settles(
      table(
        `<td onclick="alert(1)" style="color: red">${LIST}` +
          '<script>alert(2)</script>' +
          '<a href="javascript:alert(3)" onmouseover="alert(4)">x</a>' +
          '<iframe srcdoc="<script>alert(5)</script>"></iframe>' +
          '<svg><script>alert(6)</script></svg></td><td>y</td>',
        ' onload="alert(7)" background="javascript:alert(8)"',
      ),
    );
    assert.doesNotMatch(markdown, /alert|script|onclick|srcdoc|svg/);
    assert.match(markdown, /<td style="color: red"><ul><li>a<\/li><\/ul>/);
    assert.match(markdown, /<a>x<\/a>/);
  });

  it('keeps what says how its cells hang together', () => {
    const markdown = settles(
      '<table border="1" style="width: 50%"><caption>Plan</caption>' +
        '<colgroup><col style="width: 20%"><col></colgroup>' +
        '<thead><tr><th id="w" scope="col">Week</th>' +
        '<th scope="col" align="right">What</th></tr></thead>' +
        `<tbody><tr><td rowspan="2" headers="w">1</td><td>${LIST}</td></tr>` +
        '<tr><td style="text-align: center">b</td></tr></tbody>' +
        '<tfoot><tr><td colspan="2" valign="top">End</td></tr></tfoot></table>',
    );
    assert.equal(
      markdown,
      [
        '<table style="width: 50%" border="1">',
        '<caption>Plan</caption>',
        '<colgroup><col style="width: 20%" /><col /></colgroup>',
        '<thead>',
        '<tr><th id="w" scope="col">Week</th><th scope="col" align="right">What</th></tr>',
        '</thead>',
        '<tbody>',
        `<tr><td rowspan="2" headers="w">1</td><td>${LIST}</td></tr>`,
        '<tr><td style="text-align: center">b</td></tr>',
        '</tbody>',
        '<tfoot>',
        '<tr><td colspan="2" valign="top">End</td></tr>',
        '</tfoot>',
        '</table>',
      ].join('\n'),
    );
  });

  it('is one piece of HTML, whatever is in its cells', () => {
    // A blank line ends a block of HTML in markdown, and the rest of the table
    // would be read as text.
    const markdown = settles(
      `<p>Before.</p>${table(
        '<td>\n\n<p>One</p>\n\n<p>Two</p>\n\n' +
          '<pre><code class="language-py">def f():\n    x = 1\n\n    return x\n</code></pre>\n' +
          `${LIST}</td>\n\n<td>y</td>`,
      )}<p>After *this*.</p>`,
    );
    const [before, kept, after, ...rest] = markdown.split('\n\n');
    assert.equal(before, 'Before.');
    assert.equal(after, 'After \\*this\\*.');
    assert.deepEqual(rest, []);
    assert.match(
      kept,
      /<pre><code class="language-py">def f\(\):&#10; {4}x = 1&#10;&#10; {4}return x&#10;<\/code><\/pre>/,
      'the lines of a code block stay lines',
    );
  });

  it('is kept for a code block alone', () => {
    // No pipe table holds one: its lines became `<br>` between two fences in a
    // cell, and every pull wrote the page differently.
    for (const block of [
      '<pre><code>a\n\nb</code></pre>',
      '<pre><code class="language-js">let a = 1;\nlet b = 2;</code></pre>',
      '<pre>plain\n  text</pre>',
    ]) {
      const markdown = settles(table(`<td>${block}</td><td>y</td>`));
      assert.match(markdown, /^<table>\n/, block);
      assert.match(markdown, /<td><pre>/, block);
      assert.doesNotMatch(markdown, /```|\n\n/, block);
    }
  });

  it('keeps the space at the edge of a word in bold', () => {
    assert.match(
      settles(table(`<td>Do<b> not</b> run${LIST}</td><td>y</td>`)),
      /<td>Do<b> not<\/b> run/,
    );
  });

  it('keeps its place in a list', () => {
    const markdown = settles(
      `<ul><li><p>One</p>${table(`<td>${LIST}</td><td>y</td>`)}</li><li><p>Two</p></li></ul>`,
    );
    assert.match(markdown, /^ {4}<table>\n {4}<tbody>\n {4}<tr>/m);
  });
});

describe('a table of one cell in a pull', () => {
  const ORIGIN = 'https://canvas.example.com';
  const options = {
    linkResolver: () => null,
    fileResolver: (address) =>
      /files\/7/.test(address) ? './_files/wide.png' : './_files/b.png',
    rootResolver: (address) => address.replace(ORIGIN, '') || '/',
  };

  // What Canvas stored on 1 January 2027: the cell came back as a paragraph.
  it('keeps the box, with the addresses in it as the page has them', () => {
    const markdown = settles(
      `<p>Before.</p>\n${table(
        `<td><a href="../">a</a> <a href="#top">d</a> <a href="?q=1">e</a> <a href="${ORIGIN}/plan.pdf">i</a></td>`,
      )}<p>After.</p>`,
      options,
    );
    assert.equal(
      markdown,
      [
        'Before.\n',
        '<table>',
        '<tbody>',
        '<tr><td><a href="../">a</a> <a href="#top">d</a> <a href="?q=1">e</a> <a href="/plan.pdf">i</a></td></tr>',
        '</tbody>',
        '</table>\n',
        'After.',
      ].join('\n'),
    );
  });

  it('keeps a picture in it, with its other version', () => {
    const at = (id) => `${ORIGIN}/courses/1/files/${id}/preview`;
    assert.match(
      htmlToMarkdown(
        table(
          `<td><picture><source srcset="${at(7)} 2x"><img src="${at(8)}" alt="b"></picture></td>`,
        ),
        options,
      ),
      /<td><picture><source srcset="\.\/_files\/wide\.png 2x" \/><img src="\.\/_files\/b\.png" alt="b" \/><\/picture><\/td>/,
    );
  });

  for (const [what, cell] of [
    ['paragraphs', '<p>One <b>two</b></p><p>Three</p>'],
    ['a line break', 'One<br />two'],
    ['nothing', ''],
    ['an image alone', '<img src="a.png" alt="a" />'],
  ]) {
    it(`keeps it with ${what} in it`, () => {
      assert.equal(
        settles(table(`<td>${cell}</td>`)),
        `<table>\n<tbody>\n<tr><td>${cell}</td></tr>\n</tbody>\n</table>`,
      );
    });
  }

  it('keeps its caption and its looks', () => {
    const markdown = settles(
      '<table border="1" style="width: 50%"><caption>Plan</caption><tbody><tr><th>a</th></tr></tbody></table>',
    );
    assert.match(markdown, /^<table style="width: 50%" border="1">\n<caption>/);
  });

  // A pipe table can have a head alone, and that is what was pushed.
  for (const written of [
    '| A |\n| --- |',
    '| **A** \\| `b` |\n| :---: |',
    '| A |\n| ---: |',
  ]) {
    it(`writes ${JSON.stringify(written)} as it was`, () => {
      assert.equal(htmlToMarkdown(markdownToHtml(written)), written);
    });
  }

  it('keeps its place in an alert and in a list', () => {
    const box = table('<td>a</td>');
    assert.match(
      settles(
        `<div class="markdown-alert markdown-alert-tip"><p class="markdown-alert-title">Tip</p>${box}</div>`,
      ),
      /^> \[!TIP\]\n>\n> <table>\n> <tbody>\n> <tr><td>a<\/td><\/tr>/,
    );
    assert.match(
      settles(`<ul><li><p>One</p>${box}</li></ul>`),
      /^ {4}<table>\n {4}<tbody>/m,
    );
  });
});

describe('a table a pull keeps as HTML, in a course on MDX', () => {
  it('compiles, renders and runs nothing', async () => {
    const { pathToFileURL } = require('url');
    const fromLoader = { paths: [require.resolve('@docusaurus/mdx-loader')] };
    const { compile, run } = await import(
      pathToFileURL(require.resolve('@mdx-js/mdx', fromLoader)).href
    );
    const runtime = require('react/jsx-runtime');
    const { renderToStaticMarkup } = require('react-dom/server');

    const markdown = settles(
      '<table style="width: 50%"><thead><tr><th scope="col">Week {n}</th><th>B</th></tr></thead>' +
        `<tbody><tr><td colspan="2" style="text-align: right">${LIST}</td></tr>` +
        '<tr><td align="left" style="text-align: right">c</td>' +
        '<td><pre><code>if (a) {\n\n  b();\n}</code></pre></td></tr></tbody></table>',
      { escapeBraces: true },
    );
    const code = await compile(markdown, { outputFormat: 'function-body' });
    const page = await run(String(code), {
      ...runtime,
      baseUrl: pathToFileURL(__filename).href,
    });
    const rendered = renderToStaticMarkup(runtime.jsx(page.default, {}));
    assert.match(rendered, /<th scope="col">Week \{n\}<\/th>/);
    // A style there would have to be an object; the alignment has an attribute.
    assert.match(rendered, /<td colspan="2" align="right"><ul>/i);
    assert.match(rendered, /<td align="left">c<\/td>/);
    // MDX drops the space a line of text begins with, so the indentation goes.
    assert.match(rendered, /<code>if \(a\) \{\n\nb\(\);\n\}<\/code>/);
    assert.doesNotMatch(
      rendered,
      /<p>/,
      'and markdown makes no paragraph of it',
    );
  });
});
