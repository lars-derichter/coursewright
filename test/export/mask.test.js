const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { maskCode, maskLiteral } = require('../../lib/export/mask');

/**
 * Pages in three words: `code` stands where the website shows code, `html`
 * where it reads HTML and no markdown, `text` where it reads markdown. Each is
 * what the website's own parser says of the page.
 */
const PAGES = {
  'a fence': '```js\ncode\n```\ntext',
  'a fence of tildes, with a fence in it': '~~~\n```\ncode\n~~~\ntext',
  'an indented block': 'text\n\n    code\n\n    code\n\ntext',
  'an indented line of a paragraph': 'text\n    text',
  'a fence in a quote': '> text\n>\n> ```\n> code\n> ```\n>\n> text\n\ntext',
  'an indented block in a quote': '>     code\n\ntext',
  'a quote in a quote': '> > ```\n> > code\n> > ```\n> text',
  'a quote in a quote, and a line with no marker under it':
    '> > text\n> > <div>html</div>\ntext `code`\n\n> >\n> > `code`\ntext',
  'a fence on the line of a marker':
    '- ```\n  code\n  ```\n- text\n\ntext\n\n1. ~~~\n   code\n   ~~~\n\ntext',
  'a fence in a list': '- text\n\n  ```\n  code\n  ```\n\n  text\n\ntext',
  'code in a list': '- text\n\n      code\n\n  text\n- [ ] text `code` text',
  'a list in a list':
    '1. text\n   - text\n\n     ```\n     code\n     ```\n   - text',
  'a tab': '-\ttext\n\n\t\tcode\n\n\ttext',
  'a fence that has no end': 'text\n\n```\ncode\n\ncode',
  'a code span': 'text `code` text ``code ` code`` text ` text',
  'a code span over two lines': 'text `code\ncode` text',
  'a backtick that is escaped': 'text \\`text` text',
  'a heading': '## text `code`\n\ntext `code`\n===\n\ntext',
  'a table': '| text | `code` |\n| --- | --- |\n| `text | text` |\n\ntext',
  'a block of HTML': '<div>\nhtml `html`\nhtml\n</div>\n\ntext',
  'a block of HTML up to its blank line': '<div>\nhtml\n\ntext\n\n</div>\nhtml',
  'a block of HTML in a quote': '> <div>\n> html\n> </div>\n>\n> text',
  'a block of HTML in a list': '- <div>\n  html\n  </div>\n\n  text',
  'a block of HTML that ends with its list item':
    '- <span title="html">\ntext `code`\n\n1. <div>\n   html\n  text `code`\n   text',
  'a block of HTML that ends with one of two list items':
    '- - <div>\n    html\n  text `code`\ntext\n\n> - <div>\n> text\n> - <b>\ntext `code`',
  'a <pre>, which lasts until its end': '<pre>\nhtml\n\nhtml\n</pre>\ntext',
  'a comment': '<!-- html\n\nhtml -->\ntext <!-- html --> text',
  'a tag in a line': 'text <span title="html">text</span> <br> text',
  'a tag that spans two lines': 'text <a\n title="html"> text',
  'an address in angle brackets':
    'text <https://html.org/html> <html@html.org>',
  'no tag': 'text < text > text <3 text',
  'the target of a link': '[text](<html text.md>) text',
  'a definition': '[text]: <text> "text"\n[text]: text\n\ntext',
  'a footnote':
    'text\n\n[^1]: text\n\n    text\n\n        code\n\n    ```\n    code\n    ```\n\ntext\n\n    code',
  'an alert the exporter has made a div of':
    '::: {.alert .note}\n<div>html</div>\n:::\ntext\n::: {.alert .note}\n    code\n:::\ntext',
};

describe('what of a page an export takes for no markdown', () => {
  for (const [name, page] of Object.entries(PAGES)) {
    it(name, () => {
      const words = (masked) =>
        [...page.matchAll(/code|html|text/g)].map(({ 0: word, index }) => {
          const now = masked.slice(index, index + word.length);
          assert.ok(now === word || !/\w/.test(now), now);
          return now === word ? word : '-';
        });
      const all = page.match(/code|html|text/g);
      const code = maskCode(page);
      const literal = maskLiteral(page);
      // In the target of a link nothing is looked for.
      if (name === 'the target of a link') return assert.equal(literal, page);
      assert.deepEqual(
        words(code),
        all.map((word) => (word === 'code' ? '-' : word)),
      );
      assert.deepEqual(
        words(literal),
        all.map((word) => (word === 'text' ? word : '-')),
      );
      // Line for line, and no line of text gone blank.
      for (const masked of [code, literal]) {
        assert.equal(masked.length, page.length);
        assert.deepEqual(
          [...masked.matchAll(/\n/g)].map(({ index }) => index),
          [...page.matchAll(/\n/g)].map(({ index }) => index),
        );
      }
    });
  }
});
