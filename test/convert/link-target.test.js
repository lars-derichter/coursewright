const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  destinationAt,
  inlineAddresses,
} = require('../../lib/convert/link-target');
const { growth } = require('../helpers/growth');

/** The address behind the first `(` of a text. */
const at = (text) => destinationAt(text, text.indexOf('('))?.dest;

describe('destinationAt', () => {
  it('reads an address as the website does', () => {
    for (const [text, dest] of [
      // What a browser calls a second download.
      ['![c](_files/a(1).png)', '_files/a(1).png'],
      ['![c](<_files/a(1).png>)', '_files/a(1).png'],
      ['![c](_files/a\\(1\\).png)', '_files/a(1).png'],
      ['![c](_files/a(1)(2)((3)).png "T")', '_files/a(1)(2)((3)).png'],
      // An entity is the character it stands for.
      ['![c](_files/a&amp;b.png)', '_files/a&b.png'],
      ['[l](_files/a&#40;1&#41;.pdf)', '_files/a(1).pdf'],
      ['[l](_files/a\\&amp;b.pdf)', '_files/a&amp;b.pdf'],
      ['[l](<my page.md> "Title")', 'my page.md'],
      ['[l](my\\_page.md (T))', 'my_page.md'],
      ['[l]( page.md#part )', 'page.md#part'],
    ]) {
      assert.equal(at(text), dest, text);
    }
  });

  it('reads what is no link to the website as it was read before', () => {
    for (const [text, dest] of [
      // A space ends the address, and what follows is no title.
      ['[l](my page.md)', 'my'],
      ['[l](a(1.png)', 'a(1.png'],
      ['[l](<a>b)', 'a'],
      ['[l](a\nb)', 'a'],
    ]) {
      assert.equal(at(text), dest, text);
    }
    assert.equal(at('[l]()'), undefined);
    assert.equal(at('[l](a.png'), undefined);
    assert.equal(destinationAt('[l]a(b)', 2), null);
  });
});

describe('inlineAddresses', () => {
  const found = (text) =>
    [...inlineAddresses(text)].map(
      ({ image, dest }) => `${image ? '!' : ''}${dest}`,
    );

  it('finds every link and image', () => {
    assert.deepEqual(
      found('![a](a(1).png) and [b](<b c.pdf>) and [c [d](e&amp;f.md)'),
      ['!a(1).png', 'b c.pdf', 'e&f.md'],
    );
    assert.deepEqual(found('!![a](a.png)[b]()[c](c.md)'), ['!a.png', 'c.md']);
    assert.deepEqual(found('[a] (b.md) ](c.md) [d](e.md'), []);
    // The `!` of an image is its own, not the end of the address before it.
    assert.deepEqual(found('[a](a.md)![b](b.png) [c](c.md)!'), [
      'a.md',
      '!b.png',
      'c.md',
    ]);
  });

  it('reads brackets in the text of one as the website does', () => {
    assert.deepEqual(found('[see [1] here](_files/a.pdf)'), ['_files/a.pdf']);
    assert.deepEqual(found('![a [b] c](a.png) [[a]](a.md)'), [
      '!a.png',
      'a.md',
    ]);
    // An image in a link has an address of its own, and the link keeps its one.
    assert.deepEqual(found('[![a](a.png)](b.md)'), ['!a.png', 'b.md']);
    // A link in a link does not: the brackets around it are text.
    assert.deepEqual(found('[a [b](b.md) c](c.md) [d](d.md)'), [
      'b.md',
      'd.md',
    ]);
    assert.deepEqual(found('[a [b [c](c.md)](b.md)](a.md)'), ['c.md']);
    // Nor does one bracket begin two.
    assert.deepEqual(found('[a](a.md)](b.md)'), ['a.md']);
    // A link in the alt text of an image is named too, where the website has
    // the image alone, with the words of the link in its alt text
    // (docs/limitations.md). Before, the link was read as the image.
    assert.deepEqual(found('![see [this](b.md)](a.png)'), ['b.md', '!a.png']);
  });

  it('takes a bracket or a `!` behind a backslash for a letter', () => {
    assert.deepEqual(found('\\![x](y.md)'), ['y.md']);
    assert.deepEqual(found('\\\\![x](y.png)'), ['!y.png']);
    assert.deepEqual(found('\\[x](y.md) [a \\] b](a.md)'), ['a.md']);
    assert.deepEqual(found('[a\\](a.md)'), []);
  });

  it('takes a time that grows with the length of a page and no faster', () => {
    // A pattern went from every `[` to the next `]`, so a page 16 times as
    // long took 16 times the time for each of its characters.
    for (const page of [
      (n) => '['.repeat(n),
      (n) => '[a]('.repeat(n / 4),
      (n) => '[a](b) '.repeat(n / 7),
      (n) => `${'['.repeat(n / 2)}${']'.repeat(n / 2)}(a)`,
      (n) => `${'['.repeat(n / 4)}${'](a'.repeat(n / 4)})`,
      (n) => '['.repeat(n / 2) + '[a](b)'.repeat(n / 12),
    ]) {
      const ratio = growth((text) => {
        for (const address of inlineAddresses(text)) assert.ok(address);
      }, page);
      assert.ok(
        ratio < 5,
        `${ratio.toFixed(1)} times the time for each character of ${page}`,
      );
    }
  });
});
