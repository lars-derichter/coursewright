const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const {
  linksIn,
  schemeLinksAmong,
  siteLinksAmong,
} = require('../../lib/convert/site-links');
const { cliProject, page } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const inline = (address, image) => ({ address, image, form: 'inline' });

describe('linksIn, on the address of a definition', () => {
  // Each read off the website's own parser, which reads the address of a
  // definition as that of an inline link.
  for (const [written, address] of [
    ['a&amp;b.md', 'a&b.md'],
    ['<a&amp;b c.md>', 'a&b c.md'],
    ['a&#38;b.md', 'a&b.md'],
    ['a&#x26;b.md#top', 'a&b.md#top'],
    ['a&b.md', 'a&b.md'],
    ['a\\&amp;b.md', 'a&amp;b.md'],
    ['a\\_b.md', 'a_b.md'],
    ['a&quot;b.md', 'a"b.md'],
    ['a&nbsp;b.md', 'a\u00a0b.md'],
    ['a&copy;b.md', 'a©b.md'],
    ['a&AMP;b.md', 'a&b.md'],
    ['caf&eacute;.md', 'café.md'],
    ['a&amp;eacute;b.md', 'a&eacute;b.md'],
    ['a\\&eacute;b.md', 'a&eacute;b.md'],
    ['a&foo;b.md', 'a&foo;b.md'],
    ['a&eacuteb.md', 'a&eacuteb.md'],
    ['a&#0;b.md', 'a\ufffdb.md'],
    ['a&#xD800;b.md', 'a\ufffdb.md'],
    ['a&#9999999;b.md', 'a\ufffdb.md'],
    ['a&#150;b.md', 'a\ufffdb.md'],
    ['a&#x1F600;.md', 'a😀.md'],
    ['a&Tab;b.md', 'a\tb.md'],
    ['a&NewLine;b.md', 'a\nb.md'],
  ]) {
    it(`reads ${written} as ${JSON.stringify(address)}`, () => {
      assert.deepEqual(linksIn(`[a](${written})`), [inline(address, false)]);
      const defined = { address, form: 'reference' };
      assert.deepEqual(linksIn(`[a][b] ![c][b]\n\n> [B]: ${written} "T"`), [
        { ...defined, image: false },
        { ...defined, image: true },
      ]);
    });
  }
});

describe('linksIn, on an image that is a link', () => {
  it('gives the link and the image, each as what it is', () => {
    assert.deepEqual(linksIn('[![logo](/img/logo.png)](/plan.pdf)'), [
      inline('/plan.pdf', false),
      inline('/img/logo.png', true),
    ]);
  });

  it('gives every image of a link with several, and the text around', () => {
    assert.deepEqual(
      linksIn('[see ![a](a.png "A") and ![b](<b c.png>)](../02-next/01-a.md)'),
      [
        inline('../02-next/01-a.md', false),
        inline('a.png', true),
        inline('b c.png', true),
      ],
    );
  });

  it('reads a link and an image side by side as before', () => {
    assert.deepEqual(linksIn('[a](a.md) ![b](b.png) [c](c.md)'), [
      inline('a.md', false),
      inline('b.png', true),
      inline('c.md', false),
    ]);
    assert.deepEqual(linksIn('[a [b](b.md)'), [inline('b.md', false)]);
    assert.deepEqual(linksIn('![a](a.png)](b.md)'), [inline('a.png', true)]);
  });

  it('reads brackets in the text, and a link behind an escaped `!`', () => {
    assert.deepEqual(linksIn('[see [1] here](/a.pdf) \\![b](/b.pdf)'), [
      inline('/a.pdf', false),
      inline('/b.pdf', false),
    ]);
  });

  it('leaves one in code alone', () => {
    assert.deepEqual(linksIn('`[![l](/img/l.png)](/plan.pdf)`'), []);
  });

  it('names both to whoever asks for addresses of the website', () => {
    const links = linksIn('[![logo](/img/logo.png)](pathname:///demo.html)');
    assert.deepEqual(siteLinksAmong(links), [inline('/img/logo.png', true)]);
    assert.deepEqual(schemeLinksAmong(links), [
      { address: 'pathname:///demo.html', image: false, onSite: true },
    ]);
  });
});

describe('an image that is a link, with both addresses from the root', () => {
  const PAGE = '01-a/01-one.md';
  const BODY = '[![logo](/img/logo.png)](/plan.pdf)';

  it('has both named by validate', (t) => {
    const { run } = cliProject(t, {
      [`course/${PAGE}`]: page('One', BODY),
      'static/img/logo.png': 'png',
      'static/plan.pdf': 'pdf',
    });
    const { status, output } = run('validate');
    assert.equal(status, 0, output);
    assert.match(
      output,
      /works on the website only \(\/plan\.pdf, \/img\/logo\.png\)/,
    );
  });

  it('fails validate on the link when no file is behind it', (t) => {
    const { run } = cliProject(t, {
      [`course/${PAGE}`]: page('One', BODY),
      'static/img/logo.png': 'png',
    });
    const { status, output } = run('validate');
    assert.equal(status, 1, output);
    assert.match(output, /\/plan\.pdf/);
  });

  it('has both named by a push', async (t) => {
    const course = filesCourse(t, { [PAGE]: page('One', BODY) });
    const output = await course.run('push');
    assert.match(output, /\/plan\.pdf/, output);
    assert.match(output, /\/img\/logo\.png/, output);
  });
});
