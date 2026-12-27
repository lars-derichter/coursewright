const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  dropAttributes,
  htmlAddresses,
  htmlOpeningTag,
  mapHtmlAddresses,
} = require('../../lib/convert/html-addresses');
const { extractFileReferences } = require('../../lib/convert/link-resolver');
const { relinkMarkdown, linkTargets } = require('../../lib/convert/relink');
const { markdownToHtml } = require('../../lib/convert/markdown-to-html');
const { htmlToMarkdown } = require('../../lib/convert/html-to-markdown');

const found = (html) =>
  htmlAddresses(html).map(({ element, address }) => `${element} ${address}`);

describe('mapHtmlAddresses', () => {
  it('reads the address of a link and of an image, however it is quoted', () => {
    assert.deepEqual(
      found(
        '<a href="a.md">x</a><A class=b HREF = \'b&amp;c.md\'>y</A>' +
          '<img alt="href=&quot;z&quot;" src=c.png><img\n  src="d.png"\n/>',
      ),
      ['a a.md', 'a b&c.md', 'img c.png', 'img d.png'],
    );
  });

  it('passes over what is no such tag', () => {
    assert.deepEqual(
      found(
        '<!-- <a href="a.md">x</a> --><script>"<a href=\'b.md\'>"</script>' +
          '<abbr href="c.md">x</abbr><a title=\'href="d.md"\'>y</a>' +
          '\\<a href="e.md">z</a><video src="f.mp4"></video><a href>',
      ),
      [],
    );
  });

  it('writes an answer so that it stays inside its quotes', () => {
    const html = '<a href="a.md" title="t">x</a> <img src=\'b.png\'>';
    assert.equal(
      mapHtmlAddresses(html, ({ element }) =>
        element === 'a' ? '"><script>alert(1)</script>&' : null,
      ),
      '<a href="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&amp;" title="t">x</a> <img src=\'b.png\'>',
      'and leaves a tag without one byte for byte',
    );
  });
});

describe('dropAttributes', () => {
  const without = (html, names) =>
    html.replace(htmlOpeningTag(), (tag) =>
      dropAttributes(tag, ({ name }) => names.includes(name)),
    );

  it('takes an attribute out of a tag with its value, however it is quoted', () => {
    for (const [html, names, out] of [
      [
        '<video controls poster="a.png" src=b.mp4>',
        ['poster'],
        '<video controls src=b.mp4>',
      ],
      [
        "<a\n  HREF = 'a.md'\n  PING=b>x</a>",
        ['ping'],
        "<a\n  HREF = 'a.md'>x</a>",
      ],
      ['<td background=a.png class="b"/>', ['background', 'class'], '<td/>'],
      ['<x-y data="a" data="b">', ['data'], '<x-y>'],
    ]) {
      assert.equal(without(html, names), out);
    }
  });

  it('asks about a value with its entities read, and not without a value', () => {
    const asked = [];
    const tag = '<div hidden style="a:url(&quot;b&amp;c&quot;)" title=\'d\'>';
    assert.equal(
      dropAttributes(tag, (found) => {
        asked.push(found);
        return false;
      }),
      tag,
    );
    assert.deepEqual(asked, [
      { element: 'div', name: 'style', value: 'a:url("b&c")' },
      { element: 'div', name: 'title', value: 'd' },
    ]);
  });

  it('leaves a comment, a closing tag and a tag behind a backslash alone', () => {
    for (const html of [
      '<!-- <a ping="b"> -->',
      '</a ping="b">',
      '\\<a ping="b">',
      'a < b ping="c">',
    ]) {
      assert.equal(without(html, ['ping']), html);
    }
  });
});

describe('the srcset of an image', () => {
  // The other versions of the image, of which a browser takes the one that
  // fits, before the `src` (the half of C-38 of the review that was left).
  const TAG =
    '<img srcset="_files/a.png 1x, _files/b.png 480w" alt="d" src="_files/a.png">';

  it('is read as a list of addresses, each up to its descriptor', () => {
    for (const [srcset, addresses] of [
      ['a.png 1x, b.png 2x', ['a.png', 'b.png']],
      ['a.png, b.png 2x', ['a.png', 'b.png']],
      [' a.png 480w,\n b,c.png 800w ', ['a.png', 'b,c.png']],
      [
        'data:image/png;base64,AA 1x,b.png',
        ['data:image/png;base64,AA', 'b.png'],
      ],
      [' , ', []],
    ]) {
      assert.deepEqual(
        found(`<img srcset="${srcset}">`),
        addresses.map((address) => `img ${address}`),
        srcset,
      );
    }
    assert.deepEqual(found('<source srcset="a.png 1x">'), []);
  });

  it('keeps its descriptors and stays one list, whatever the answers hold', () => {
    assert.equal(
      mapHtmlAddresses(TAG, ({ address }) =>
        address === '_files/b.png' ? 'my "b".png,' : null,
      ),
      TAG.replace('_files/b.png', 'my%20&quot;b&quot;.png%2C'),
    );
  });

  it('names files of the page, and follows a rename', () => {
    assert.deepEqual(extractFileReferences(TAG, '01-a/01-one.md'), [
      '01-a/_files/a.png',
      '01-a/_files/b.png',
    ]);
    const lookup = (p) => (p === '01-a/_files/b.png' ? '01-a/_files/c.png' : p);
    assert.deepEqual(
      relinkMarkdown(TAG, '01-a/01-one.md', '01-a/01-one.md', lookup),
      { text: TAG.replace('b.png', 'c.png'), changed: 1 },
    );
  });
});

describe('what reads the links of a page, for one written as HTML', () => {
  it('finds the file it needs', () => {
    assert.deepEqual(
      extractFileReferences(
        '<a href="_files/a.pdf">a</a> <img src="../_files/b.png">\n\n' +
          '`<img src="_files/c.png">`\n\n```html\n<img src="_files/d.png">\n```\n\n' +
          '<a href="02-two.md">t</a> <a href="/img/e.png">e</a> <a href="#f.g">f</a> ' +
          '<a href="tel:1.2">g</a> <a href="../other-page">h</a>',
        '01-a/01-one.md',
      ),
      ['01-a/_files/a.pdf', '_files/b.png'],
    );
  });

  it('follows a rename, and counts it as a link', () => {
    const md =
      '<summary>See <a class="x" href="./02-two.md#a">two</a></summary>\n\n`<a href="02-two.md">`';
    const lookup = (p) => (p === '01-a/02-two.md' ? '01-a/03-two.md' : p);
    assert.deepEqual(
      relinkMarkdown(md, '01-a/01-one.md', '01-a/01-one.md', lookup),
      { text: md.replace('./02-two', './03-two'), changed: 1 },
    );
    assert.deepEqual(linkTargets(md, null, '01-a/01-one.md'), [
      '01-a/02-two.md',
    ]);
  });
});

describe('a push of HTML with links in it', () => {
  const resolvers = {
    linkResolver: (href) =>
      href === '02-two.md' ? '/courses/1/pages/two?a=1&b="2"' : null,
    fileResolver: (href) =>
      href === '_files/a.png' ? '/courses/1/files/7/preview' : null,
  };

  it('resolves them, in a block and in a line', () => {
    assert.equal(
      markdownToHtml(
        '<div>\n<a href="02-two.md">two</a> <img src="_files/a.png">\n</div>\n\n' +
          'In <a href="02-two.md">a line</a>, `<a href="02-two.md">`.',
        resolvers,
      ),
      '<div>\n<a href="/courses/1/pages/two?a=1&amp;b=&quot;2&quot;">two</a> <img src="/courses/1/files/7/preview">\n</div>' +
        '<p>In <a href="/courses/1/pages/two?a=1&amp;b=&quot;2&quot;">a line</a>, <code>&lt;a href=&quot;02-two.md&quot;&gt;</code>.</p>\n',
    );
  });

  it('leaves the ones that name nothing as they are written', () => {
    const html = "<div><a href='x.md?a&b'>x</a> <img src=y.png></div>";
    assert.equal(markdownToHtml(html, resolvers), html);
  });
});

describe('a pull of HTML with links in it', () => {
  const HOSTILE = '02-two.md" onclick="alert(1)';
  const kept = (inside, options) =>
    htmlToMarkdown(`<details><summary>${inside}</summary></details>`, options);

  it('resolves the addresses the copy may hold, and no other', () => {
    assert.match(
      kept(
        '<a href="javascript:/courses/1/pages/two">a</a>' +
          '<a href="/courses/1/pages/two">b</a>' +
          '<a href="https://example.org/">c</a>' +
          '<img src="/courses/1/files/7/preview">',
        { linkResolver: () => 'two.md', fileResolver: () => 'a.png' },
      ),
      /<a>a<\/a><a href="two\.md">b<\/a><a href="https:\/\/example\.org\/">c<\/a><img src="a\.png" \/>/,
    );
  });

  it('holds what the resolver answers to the rules of the copy', () => {
    assert.match(
      kept('<a href="/courses/1/pages/two">b</a>', {
        linkResolver: () => HOSTILE,
      }),
      /<a href="02-two\.md&quot; onclick=&quot;alert\(1\)">b<\/a>/,
    );
    assert.match(
      kept('<a href="/courses/1/pages/two">b</a>', {
        linkResolver: () => 'javascript:alert(1)',
      }),
      /<a>b<\/a>/,
    );
  });
});
