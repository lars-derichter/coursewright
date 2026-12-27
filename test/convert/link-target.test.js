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

  it('finds every link and image, from the first bracket to the next that closes', () => {
    assert.deepEqual(
      found('![a](a(1).png) and [b](<b c.pdf>) and [c [d](e&amp;f.md)'),
      ['!a(1).png', 'b c.pdf', 'e&f.md'],
    );
    // The text ends at the first `]`, so a link around an image is the image.
    assert.deepEqual(found('[![a](a.png)](b.md)'), ['a.png']);
    assert.deepEqual(found('!![a](a.png)[b]()[c](c.md)'), ['!a.png', 'c.md']);
    assert.deepEqual(found('[a] (b.md) ](c.md) [d](e.md'), []);
    // The `!` of an image is its own, not the end of the address before it.
    assert.deepEqual(found('[a](a.md)![b](b.png) [c](c.md)!'), [
      'a.md',
      '!b.png',
      'c.md',
    ]);
  });

  it('takes a time that grows with the length of a page and no faster', () => {
    // A pattern went from every `[` to the next `]`, so a page 16 times as
    // long took 16 times the time for each of its characters.
    for (const page of [
      (n) => '['.repeat(n),
      (n) => '[a]('.repeat(n / 4),
      (n) => '[a](b) '.repeat(n / 7),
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
