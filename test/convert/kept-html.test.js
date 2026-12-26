const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { htmlToMarkdown } = require('../../lib/convert/html-to-markdown');
const { markdownToHtml } = require('../../lib/convert/markdown-to-html');

/**
 * HTML that Canvas keeps and markdown has no form for (S-02 of the engine
 * review). Turndown keeps the text of a tag it has no rule for and drops the
 * tag, so a pull took an embedded video out of the page without a word and the
 * next push took it out of Canvas.
 */

/** What Canvas's editor writes for a video from an outside site. */
const IFRAME =
  '<iframe style="width: 560px; height: 314px;" title="Demo" src="https://example.org/embed/1?a=1&amp;b=2" loading="lazy" allowfullscreen=""></iframe>';
const VIDEO =
  '<video controls="" width="320"><source src="https://example.org/a.mp4" type="video/mp4"> No <em>video</em>.</video>';

/** Down, up and down again: the second markdown has to be the first. */
function settles(html, options) {
  const markdown = htmlToMarkdown(html, options);
  assert.equal(htmlToMarkdown(markdownToHtml(markdown), options), markdown);
  return markdown;
}

/**
 * The three embeds of a page as Canvas stored them and as its editor saved them
 * without a change (recorded on 25 December 2026, `rce-save-2`, `stored-page`
 * and `after-page`). The height of the video is the editor's own.
 */
const STORED =
  '<video controls="" width="320"><source src="https://example.com/a.mp4" type="video/mp4"></video>\n' +
  '<audio controls="" src="https://example.com/a.mp3"></audio>\n' +
  '<iframe src="https://www.youtube.com/embed/aqz-KE-bpKQ" width="560" height="315" allowfullscreen="" loading="lazy"></iframe>';
const RESAVED =
  '<p><video width="320" height="150" controls="controls"><source src="https://example.com/a.mp4" type="video/mp4"></video> ' +
  '<audio src="https://example.com/a.mp3" controls="controls"></audio> ' +
  '<iframe src="https://www.youtube.com/embed/aqz-KE-bpKQ" width="560" height="315" loading="lazy" allowfullscreen="allowfullscreen"></iframe></p>';

describe('a kept tag', () => {
  it('is written alike before and after a save in the editor of Canvas', () => {
    for (const mdx of [false, true]) {
      const before = settles(STORED, { escapeBraces: mdx });
      const after = settles(RESAVED, { escapeBraces: mdx });
      assert.notEqual(after, before);
      assert.equal(after.replace(' height="150"', ''), before);
    }
  });

  it('has one spelling for an attribute that is there or not', () => {
    for (const value of ['', '=""', '="controls"', '="true"']) {
      assert.equal(
        settles(
          `<audio controls${value} src="https://example.org/a.mp3"></audio>`,
        ),
        '<audio src="https://example.org/a.mp3" controls>\n</audio>',
      );
      assert.equal(
        settles(
          `<iframe src="https://example.org/" allowfullscreen${value}></iframe>`,
        ),
        '<iframe src="https://example.org/" allowfullscreen=""></iframe>',
      );
    }
  });

  it('keeps every attribute, and the value of one that has more than one', () => {
    assert.equal(
      settles(
        '<iframe loading="eager" data-x="1" hidden="until-found" name="n" ' +
          'src="https://example.org/" id="i"></iframe>',
      ),
      '<iframe id="i" name="n" src="https://example.org/" loading="eager" ' +
        'data-x="1" hidden="until-found"></iframe>',
    );
  });
});

describe('HTML a pull keeps', () => {
  it('keeps an iframe, as a block of its own', () => {
    assert.equal(
      settles(`<p>Watch this:</p><p>${IFRAME}</p><p>And *this*.</p>`),
      `Watch this:\n\n${IFRAME}\n\nAnd \\*this\\*.`,
    );
    assert.equal(
      settles(`<p>${IFRAME} then <em>text</em></p>`),
      `${IFRAME}\n\nthen _text_`,
      'text behind it in one line would be read as HTML, not as markdown',
    );
    assert.ok(markdownToHtml(IFRAME).includes(IFRAME));
  });

  it('keeps a video and an audio player with what is in them', () => {
    assert.equal(
      settles(`<p>${VIDEO}</p>`),
      '<video width="320" controls>\n' +
        '<source src="https://example.org/a.mp4" type="video/mp4" /> No <em>video</em>.\n' +
        '</video>',
    );
    assert.equal(
      settles(
        '<p><audio controls="" src="https://example.org/a.mp3"></audio></p>',
      ),
      '<audio src="https://example.org/a.mp3" controls>\n</audio>',
    );
  });

  it('keeps a details block, and the markdown inside it', () => {
    const markdown = [
      '<details open>',
      '<summary>A <strong>hint</strong> &amp; more</summary>',
      '',
      'Use **this**:',
      '',
      '-   one',
      '-   two',
      '',
      '```js',
      'const a = 1;',
      '```',
      '',
      '</details>',
      '',
      'After.',
    ].join('\n');
    assert.equal(settles(markdownToHtml(markdown)), markdown);
  });

  it('resolves the images and links in a details block', () => {
    const markdown = htmlToMarkdown(
      '<details><summary>S</summary><p><img src="/courses/1/files/9/preview" alt="d"> <a href="/courses/1/pages/two">two</a></p></details>',
      { fileResolver: () => '_files/d.png', linkResolver: () => '02-two.md' },
    );
    assert.match(markdown, /!\[d\]\(_files\/d\.png\) \[two\]\(02-two\.md\)/);
  });

  it('keeps one details block inside another, in a list and in an alert', () => {
    const inner = '<details><summary>In</summary><p>deep</p></details>';
    settles(
      `<details><summary>Out</summary><p>a</p>${inner}<p>b</p></details>`,
    );
    assert.match(
      settles(`<ul><li><p>one</p>${inner}</li><li><p>two</p></li></ul>`),
      /^- {3}one\n {4}\n {4}<details>\n {4}<summary>In<\/summary>\n {4}\n {4}deep\n {4}\n {4}<\/details>/,
    );
    const alert = markdownToHtml(
      `> [!NOTE]\n>\n> <details>\n> <summary>In</summary>\n>\n> deep\n>\n> </details>`,
    );
    assert.match(settles(alert), /> <summary>In<\/summary>\n>\s*\n> deep/);
  });

  it('keeps sub and sup, with the markdown inside them', () => {
    assert.equal(
      settles('<p>H<sub>2</sub>O and x<sup><em>n</em></sup>.</p>'),
      'H<sub>2</sub>O and x<sup>_n_</sup>.',
    );
    assert.equal(
      settles('<p>See<sup id="ref"><a href="#note">1</a></sup></p>'),
      'See<sup id="ref">[1](#note)</sup>',
    );
    assert.equal(
      settles('<p><code>x<sub>2</sub></code></p>'),
      '`x2`',
      'a code span shows a tag as text',
    );
    assert.equal(htmlToMarkdown('<p>a<sub></sub>b</p>'), 'ab');
  });

  it('keeps kbd, mark and abbr the same way', () => {
    assert.equal(
      settles(
        '<p>Press <kbd>Ctrl</kbd>+<kbd><em>C</em></kbd>, <mark>now</mark>, in ' +
          '<abbr title="HyperText Markup Language">HTML</abbr>.</p>',
      ),
      'Press <kbd>Ctrl</kbd>+<kbd>_C_</kbd>, <mark>now</mark>, in ' +
        '<abbr title="HyperText Markup Language">HTML</abbr>.',
    );
    assert.equal(
      settles('<pre><code>a <kbd>b</kbd></code></pre>'),
      '```\na b\n```',
    );
    assert.equal(htmlToMarkdown('<p>a<kbd></kbd>b</p>'), 'ab');
  });

  it('keeps all of them in the cell of a table', () => {
    const html =
      '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr>' +
      `<td>H<sub>2</sub>O ${IFRAME}</td>` +
      `<td><details><summary>S</summary><p>a <strong>b</strong></p></details>${VIDEO}</td>` +
      '</tr></tbody></table>';
    const markdown = settles(html);
    assert.equal(markdown.split('\n').length, 3, markdown);
    for (const tag of ['<sub>2</sub>', '<iframe ', '<video ', '<details>']) {
      assert.ok(markdown.includes(tag), tag);
    }
    assert.match(markdown, /<summary>S<\/summary>.*a \*\*b\*\*.*<\/details>/);
  });

  it('leaves no blank line in what it writes, which would end the block', () => {
    const markdown = htmlToMarkdown(
      '<video title="one\n\ntwo">\n\n<source src="a.mp4">\n\n&lt;b&gt;\n\n</video>',
    );
    assert.equal(
      markdown,
      '<video title="one two">\n<source src="a.mp4" /> &lt;b&gt;\n</video>',
    );
  });
});

/**
 * The website serves the HTML of a page as it stands, and a page on Canvas is
 * not the author's own text. Canvas takes out what runs when it saves a page;
 * the copy a pull makes does not lean on that.
 */
describe('HTML a pull keeps, from a body nobody vouches for', () => {
  it('copies no handler, no srcdoc and no address that is not of the web', () => {
    assert.equal(
      htmlToMarkdown(
        '<iframe src="javascript:alert(1)" onload="alert(2)" title="t" ' +
          'srcdoc="&lt;script&gt;alert(3)&lt;/script&gt;"></iframe>',
      ),
      '<iframe title="t"></iframe>',
    );
    assert.equal(
      htmlToMarkdown(
        '<video controls="" src="data:text/html,x" poster=" JaVa\tScRiPt:x" ' +
          'onerror="x()"><source src="vbscript:x" onerror="y()">' +
          '<a href="javascript:z" title="t">get it</a></video>',
      ),
      '<video controls>\n<source /><a title="t">get it</a>\n</video>',
    );
    assert.equal(
      htmlToMarkdown('<p>H<sub onmouseover="x()" id="two">2</sub>O</p>'),
      'H<sub id="two">2</sub>O',
    );
    assert.equal(
      htmlToMarkdown(
        '<details ontoggle="x()"><summary onclick="x()">S</summary><p>a</p></details>',
      ),
      '<details>\n<summary>S</summary>\n\na\n\n</details>',
    );
  });

  it('copies an address of the web and one that stays on Canvas', () => {
    for (const src of [
      'https://example.org/embed/1',
      'HTTP://example.org/a.mp4',
      '/media_objects_iframe/m-1?type=video',
      '/courses/1/files/9/download',
      'a.mp4',
    ]) {
      assert.equal(
        htmlToMarkdown(`<iframe src="${src}"></iframe>`),
        `<iframe src="${src}"></iframe>`,
      );
    }
  });

  it('copies no ping, which reports a click, and leaves a style', () => {
    const link = (attributes) =>
      `<a${attributes} href="https://example.org/">x</a>`;
    for (const ping of ['https://example.org/p', '/p https://e.org/q', '']) {
      for (const mdx of [false, true]) {
        const markdown = htmlToMarkdown(
          `<details><summary>${link(` ping="${ping}" PING="x" title="t"`)}</summary><p>a</p></details>`,
          { escapeBraces: mdx },
        );
        assert.ok(markdown.includes(link(' title="t"')), markdown);
      }
    }
    const styled = '<summary style="color: red">S</summary>';
    assert.ok(
      htmlToMarkdown(`<details>${styled}<p>a</p></details>`).includes(styled),
    );
    // One in a page here is the author's own, and goes up as it is written.
    const own = `<div>${link(' ping="https://example.org/p"')}</div>`;
    assert.equal(markdownToHtml(own), own);
  });

  it('copies a srcset when every address in it is one of those', () => {
    const image = (srcset) =>
      htmlToMarkdown(
        `<details><summary><img alt="d" srcset="${srcset}"></summary><p>a</p></details>`,
      );
    for (const srcset of [
      'https://example.org/a.png 1x, https://example.org/b.png 480w',
      'https://example.org/a.png, /courses/1/files/9/preview 2x',
    ]) {
      assert.ok(image(srcset).includes(`srcset="${srcset}"`), srcset);
    }
    for (const srcset of [
      'a.png 1x, javascript:alert(1) 2x',
      'data:text/html,x 1x',
      'a.png, vbscript:x',
    ]) {
      assert.doesNotMatch(image(srcset), /srcset/, srcset);
    }
  });

  it('copies a mail or phone link, and a recording held in its own address', () => {
    // Canvas keeps these, and none of them runs anything.
    const summary =
      '<summary>Mail <a href="mailto:a@example.org">us</a> or ' +
      '<a href="tel:+3215000000">call</a></summary>';
    assert.equal(
      htmlToMarkdown(`<details>${summary}<p>a</p></details>`),
      `<details>\n${summary}\n\na\n\n</details>`,
    );
    const audio = '<audio src="data:audio/mpeg;base64,AAAA" controls></audio>';
    assert.equal(
      htmlToMarkdown(audio.replace('controls', 'controls=""')),
      audio.replace('></audio>', '>\n</audio>'),
    );
    assert.equal(
      htmlToMarkdown(
        '<video poster="data:image/png;base64,AAAA">' +
          '<source src="data:video/mp4;base64,AAAA" type="video/mp4">' +
          '<track src="data:text/vtt,WEBVTT" kind="captions"></video>',
      ),
      '<video poster="data:image/png;base64,AAAA">\n' +
        '<source src="data:video/mp4;base64,AAAA" type="video/mp4" />' +
        '<track src="data:text/vtt,WEBVTT" kind="captions" />\n</video>',
    );
  });

  it('copies neither of them where it would be a page or an image', () => {
    assert.equal(
      htmlToMarkdown('<iframe src="data:text/html,x" title="t"></iframe>'),
      '<iframe title="t"></iframe>',
    );
    assert.equal(
      htmlToMarkdown('<iframe src="mailto:a@example.org"></iframe>'),
      '<iframe></iframe>',
    );
    assert.equal(
      htmlToMarkdown(
        '<video src="data:text/html,x"><a href="data:text/html,x">get</a>' +
          '<img src="data:image/png;base64,AAAA" alt="still"></video>',
      ),
      '<video>\n<a>get</a><img alt="still" />\n</video>',
    );
  });

  it('copies no script, style or foreign markup out of what it keeps', () => {
    assert.equal(
      htmlToMarkdown(
        '<details><summary>A<script>alert(1)</script><style>p{}</style>' +
          '<svg onload="x()"><script>alert(2)</script></svg>' +
          '<img src="x.png" onerror="alert(3)"> <b>hint</b></summary><p>a</p></details>',
      ),
      '<details>\n<summary>A<img src="x.png" /> <b>hint</b></summary>\n\na\n\n</details>',
    );
    assert.equal(
      htmlToMarkdown(
        '<audio><object data="x.swf">o</object><embed src="x.swf">' +
          '<link rel="stylesheet" href="https://example.org/x.css">No audio.</audio>',
      ),
      '<audio>\nNo audio.\n</audio>',
    );
  });

  it('writes no name that MDX would read as more than a name', () => {
    // HTML takes nearly anything for the name of an attribute or an element.
    const options = { escapeBraces: true };
    assert.equal(
      htmlToMarkdown('<iframe {...x} a.b="1" title="t"></iframe>', options),
      '<iframe title="t"></iframe>',
    );
    assert.equal(
      htmlToMarkdown('<p>a<sup {...x}>2</sup></p>', options),
      'a<sup>2</sup>',
    );
    assert.equal(
      htmlToMarkdown(
        '<details><summary><x{...y}>S <em>t</em></x{...y}></summary><p>a</p></details>',
        options,
      ),
      '<details>\n<summary>S <em>t</em></summary>\n\na\n\n</details>',
    );
  });
});

describe('HTML a pull keeps, in a course that reads .md as MDX', () => {
  const HTML = [
    `<p>${IFRAME}</p>`,
    `<p>${VIDEO.replace('video</em>', '{alert(1)}</em>')}</p>`,
    '<details open=""><summary>A {hint}</summary><p>Text {here}</p></details>',
    '<p>H<sub style="color: red;">2</sub>O</p>',
  ].join('');

  it('compiles, renders and runs nothing', async () => {
    const { pathToFileURL } = require('url');
    const fromLoader = { paths: [require.resolve('@docusaurus/mdx-loader')] };
    const { compile, run } = await import(
      pathToFileURL(require.resolve('@mdx-js/mdx', fromLoader)).href
    );
    const runtime = require('react/jsx-runtime');
    const { renderToStaticMarkup } = require('react-dom/server');

    const markdown = settles(HTML, { escapeBraces: true });
    const code = await compile(markdown, { outputFormat: 'function-body' });
    const page = await run(String(code), {
      ...runtime,
      baseUrl: pathToFileURL(__filename).href,
    });
    const rendered = renderToStaticMarkup(runtime.jsx(page.default, {}));
    assert.match(rendered, /<iframe [^>]*width="560" height="314"/);
    assert.match(rendered, /<iframe [^>]*allowfullscreen=""/i);
    assert.match(rendered, /<video [^>]*controls=""/);
    assert.match(rendered, /<details open="">/);
    assert.match(rendered, /A \{hint\}[\s\S]*Text \{here\}/);
    assert.match(rendered, /\{alert\(1\)\}/);
    assert.match(rendered, /H<sub>2<\/sub>O/);
  });
});
