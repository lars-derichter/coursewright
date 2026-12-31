const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  closeOpenBlock,
  definitionTabs,
  endRunOnComments,
  maskCode,
  maskLiteral,
} = require('../../lib/export/mask');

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
  'a <pre>, which any closing tag of its kind ends':
    '<pre>\nhtml\n\nhtml\n</style>\ntext `code`\n\n<style>\nhtml</pre>\ntext `code`',
  'a comment': '<!-- html\n\nhtml -->\ntext <!-- html --> text',
  'a tag in a line': 'text <span title="html">text</span> <br> text',
  'a tag that spans two lines': 'text <a\n title="html"> text',
  'an address in angle brackets':
    'text <https://html.org/html> <html@html.org>',
  'no tag': 'text < text > text <3 text',
  'the target of a link': '[text](<html text.md>) text',
  'the title of a link':
    '[text](text.md "text <b> `text") text `code` [text](text.md (<!-- text)) text --> text',
  'a definition': '[text]: <text> "text"\n[text]: text\n\ntext',
  'a label without an address above a fence or a block of HTML, which is no definition':
    '[text]:\n```\ncode\n```\ntext `code`\n\n[text]:\n<div>\nhtml\n\ntext',
  'such a label in a quote, in a list and above the line of a heading':
    '> [text]:\n> ~~~\n> code\n> ~~~\n> text\n\n- [text]:\n  ```\n  code\n  ```\n  text `code`\n- text\n\n[text]:\n---\ntext `code`',
  'such a label above the one hyphen that makes a heading of it, and code under that':
    '[text]:\n-\n    [code]\n\n[text]:\n=\n    [code]\n\n- [text]:\n  -\n      code\n\n  text `code`',
  'such a label above a line that is text for being indented outside its quote':
    '> [text]:\n\t```text\n> text `code`\n\n> - text\n    [text]:\n    </div>\n    text `code`',
  'a footnote':
    'text\n\n[^1]: text\n\n    text\n\n        code\n\n    ```\n    code\n    ```\n\ntext\n\n    code',
  'a fence without an end in a list, which ends with the item':
    '> - text\n>\n>   ```\n>   code\n> text `code`\n\ntext\n\n1. ~~~\n   code\ntext `code`',
  'HTML in a footnote':
    'text\n\n[^1]: text\n      <div>\n      html `html`\n      </div>\n\n    text\n\ntext',
  'HTML on the line of a footnote, with a second one under it':
    'text\n[^1]: <div>\n    html\n\n    text `code`\n[^2]: text `code`\n    text\n\ntext',
  'a line outside the quote a footnote is in, and one left of its text':
    '> [^1]: text\n    <div>text `code`</div>\n\n[^2]: text\n      <div>\n      html\ntext `code`',
  'a list in a footnote':
    '[^1]: - text\n\n        text `code`\n\n      text\n\n          code\n\ntext',
  'a block of HTML outside the quote its first line is in':
    '- > <div>\n  > html\n</pre>\nhtml `html`\n\n- > </pre>\n</pre>\nhtml `html`',
  'a block of HTML on a line outside its item, after a heading and after text':
    '- text\n  ===\n</span>\nhtml `html`\n\n> - text\n     </table>\ntext `code`',
  'a line outside a list item that ends a fence, and a fence under it that is none':
    '- ~~~\n  code\ntext\n    ~~~text\n    text `code`',
  'a line outside a footnote that ends its HTML, and the lines under it':
    '[^1]: text\n    <![CDATA[\ntext\n    ~~~\n    text `code`',
  'a tag on a line outside a footnote, which is HTML for that one line':
    '- [^1]: text\n<span>\ntext `code`\n\n> [^1]: text\n> ===\n> <span>\n> text `code`',
  'a line of equals signs under text that runs on a footnote, which is text too':
    '[^1]: text\ntext\n===\n     text `code`\n\n> [^1]: text\n> text\n> =\n>\n>     text\n\n[^1]: text\n\ntext\n===\n\n    code',
  'a block of HTML in a quote under a footnote, with a definition in it':
    '> [^1]: [a]\n[a]:  \n><div>\n>[a]: <html> (html)',
  'an indented line in a quote under a list that runs on, which is text':
    '> - text\ntext\n>     text `code`',
  'such a line where the list ended with no paragraph open, which is code':
    '> - -\n    >\ntext\n>     code',
  'such a line where a footnote has ended the list':
    '> 1. [^1]: text\n[^1]: text\ntext\n>     code\n\n> - text\n[^1]: text\n    >\n=\n>     code',
  'such a line under a heading in the item, which the line before it opens':
    '> 1. text\ntext\n>     ##\n\tcode',
  'a list in a quote that ends in an empty item, under code in a quote':
    '>     code\n\n>- - \n  text',
  'an empty footnote, with lines under it that are not in it':
    'text\n\n[^1]:\n===\ntext `code`\n\n[^1]:\n<div>\nhtml `html`\n\n[^1]:\n- \n      code\n\n> [^1]:\n> - \n>       code',
  'an empty footnote with its text on the next line':
    '[^1]:\n    text `code`\n\n        code\n\n> 1. text\n[^1]:\n    - text `code`',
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

describe('the tabs of a definition', () => {
  it('are spaces after the first colon behind a bracket and at the end of a line', () => {
    for (const [text, out] of [
      ['[a]:\t/a\t"T"\t \t', '[a]: /a "T"   '],
      ['\t[a]\t: b\tc', '\t[a]\t: b\tc'],
      ['a\tb\t\nc\t[a]:\n\t', 'a\tb \nc\t[a]:\n '],
      ['a\tb\t\r\n\t[a]:\tb\u2028\tc\t', 'a\tb \r\n\t[a]: b\u2028\tc '],
      ['', ''],
    ]) {
      assert.equal(definitionTabs(text), out);
    }
  });

  it('take a time that grows with the length of a line and no faster', () => {
    // A line eight times as long may take eight times as long, and took over
    // sixty times as long with a pattern that went back over a run of blanks
    // for every tab in it. The best of many runs, so that a pause of the
    // machine counts in neither.
    const [short, long] = [4000, 32000];
    const best = (line) => {
      let least = Infinity;
      const until = process.hrtime.bigint() + 1_000_000_000n;
      for (let run = 0; run < 200; run += 1) {
        const start = process.hrtime.bigint();
        definitionTabs(line);
        const end = process.hrtime.bigint();
        least = Math.min(least, Number(end - start));
        if (run > 2 && end > until) break;
      }
      return least;
    };
    for (const line of [
      (n) => `[a]: ${'\t'.repeat(n)}x`,
      (n) => `a${' \t'.repeat(n / 2)}x`,
      (n) => `[a]: ${'\tx'.repeat(n / 2)}`,
      (n) => `[a]: x${'\t'.repeat(n)}`,
      (n) => ']:'.repeat(n / 2) + '\tx',
    ]) {
      // Once before either is measured, for the compiler.
      best(line(long));
      const ratio = best(line(long)) / best(line(short));
      assert.ok(ratio < 24, `${ratio.toFixed(1)} times as long for ${line}`);
    }
  });
});

describe('HTML a page leaves open', () => {
  it('is closed at the end of the page, when no blank line ends it', () => {
    for (const [page, end] of [
      ['<pre>\nnpm start\n', '</pre>'],
      ['text\n\n<Pre class="a">\n\n# no heading\n', '</Pre>'],
      ['<script>\nlet a;', '</script>'],
      ['  <style media="print">\nb { }', '</style>'],
      ['<textarea>\n```\ntext\n', '</textarea>'],
      ['<!-- a note\n\nand more', '-->'],
      ['<!-- one --> <!-- two\n\n<!-- three', '-->'],
      ['<?php\n\necho', '?>'],
      ['<![CDATA[\n\na', ']]>'],
      ['<!DOCTYPE html\n\na', '>'],
    ]) {
      const closed = `${page.trimEnd()}\n${end}`;
      assert.equal(closeOpenBlock(page), closed, JSON.stringify(page));
      assert.equal(closeOpenBlock(closed), closed, JSON.stringify(closed));
    }
  });

  it('leaves a page be that leaves none open', () => {
    for (const page of [
      '<pre>\ncode\n</pre>',
      '<pre>code</pre>\n',
      // Any of the four closing tags ends any of the four.
      '<pre>\ncode\n</script>\n',
      '<pre>\ncode\n</pre>\n\ntext',
      '<!-- a note -->',
      '<!-- one --> <!-- two',
      // A blank line ends these, or the item, the quote or the note does.
      '<div>\ntext',
      '<prefix>\ntext',
      '- <pre>\n  code',
      '> <!-- a note',
      '[^1]: <pre>\n    code',
      // No tag there: in code, in a line of text, four columns in.
      '```\n<pre>\n```',
      'text <pre> text',
      'text\n\n    <pre>',
    ]) {
      assert.equal(closeOpenBlock(page), page, JSON.stringify(page));
    }
  });
});

describe('a fence a page leaves open', () => {
  it('is closed at the end of the page, by a fence of its own kind', () => {
    for (const [page, closed] of [
      ['Run:\n\n```bash\nnpm start\n', 'Run:\n\n```bash\nnpm start\n```'],
      ['Run:\n\n```bash\nnpm start', 'Run:\n\n```bash\nnpm start\n```'],
      // As long as the one that opened it, and of the same character.
      ['~~~~\n```\ncode\n```\n~~~\n', '~~~~\n```\ncode\n```\n~~~\n~~~~'],
      ['`````js\ncode\n```', '`````js\ncode\n```\n`````'],
      ['   ```\n   code', '   ```\n   code\n```'],
      // A fence at the end of a page opens a block with nothing in it.
      ['```\ncode\n```\ntext\n```', '```\ncode\n```\ntext\n```\n```'],
      ['```', '```\n```'],
    ]) {
      assert.equal(closeOpenBlock(page), closed, JSON.stringify(page));
    }
  });

  it('leaves a page be that leaves none open', () => {
    for (const page of [
      '',
      'text',
      '```js\ncode\n```',
      '```js\ncode\n```\n\n',
      '```js\ncode\n  ````  \n',
      '~~~\ncode\n~~~\n\ntext',
      // The end of the item or of the quote closes these on every reader.
      '- item\n\n  ```\n  code',
      '> ```\n> code',
      // No fence: four columns in, in a paragraph, and in a span.
      'text\n\n    ```\n    code',
      'text ``` text',
    ]) {
      assert.equal(closeOpenBlock(page), page, JSON.stringify(page));
    }
  });

  it('adds none where the last fence of a page closes a block', () => {
    for (const page of [
      // Marked takes the fence under a label for its address, and the one
      // that closes the block for one that opens another.
      '[later]:\n~~~\ncode\n~~~',
      '[^2]: Another.\n[later]:\n```\ncode\n```\n',
      'text\n\n[later]:\n~~~\ncode\n~~~\n\n```js\nmore\n```\n',
      // In a footnote, which ends the block as a list item does.
      '[^1]: A note.\n\n    ~~~\n    code',
      // In an item three columns in or less, where the line alone says nothing.
      '1. item\n   ```\n   code',
      // Under a footnote with nothing in it, which a list and HTML end.
      '[^2]:\n- \n  ```js\n',
      '[^2]:\n</pre>\n~~~\n',
      'text\n\n[^2]:\n</pre>\n  ~~~\ncode\n',
    ]) {
      assert.equal(closeOpenBlock(page), page, JSON.stringify(page));
    }
    // Under such a label too, a fence nothing closes is closed.
    assert.equal(
      closeOpenBlock('[later]:\n~~~\ncode\n'),
      '[later]:\n~~~\ncode\n~~~',
    );
  });
});

// The website reads a comment with a plugin of Docusaurus's own, on by default
// (`markdown.mdx1Compat.comments`), and pandoc as any markdown.
describe('a comment that the website reads on below its quote or item', () => {
  it('ends where its quote or item does, and the rest of it is gone', () => {
    for (const [page, cut] of [
      ['> A\n> <!-- x\n\ny -->\n\nB', '> A\n> <!-- x\n\nB'],
      ['- A\n  <!-- x\n\ny\n-->\n- B', '- A\n  <!-- x\n- B'],
      ['> <!-- x\nlazy\n> y -->\n\nB', '> <!-- x\n\nB'],
      ['[^1]: A\n\n    <!-- x\n\ny -->\n\nB', '[^1]: A\n\n    <!-- x\n\nB'],
      // What stands behind the `-->` is text.
      ['> <!-- x\n\ny --> B\n\nC', '> <!-- x\n B\n\nC'],
    ]) {
      assert.equal(endRunOnComments(page), cut, JSON.stringify(page));
    }
  });

  it('is left alone where it ends with them on the website too', () => {
    for (const page of [
      // Closed in the quote, or at the margin of the page.
      '> <!-- x\n> y -->\n\nB',
      '<!-- x\n\ny -->\n\nB',
      // A line that starts a quote, an item or a footnote of its own ends it.
      '- A\n  <!-- x\n> y -->\n\nB',
      '> - A\n>   <!-- x\n> - y -->\n\nB',
      '1. A\n   <!-- x\n\n2. y -->\n\nB',
      '- A\n  <!-- x\n\n[^1]: y -->\n\nB[^1]',
      // Nothing closes it.
      '> <!-- x\n\ny\n\nB',
      // In a line of text it is none, and in a block of other HTML it is not
      // read on.
      '> A <!-- x\n\ny -->\n\nB',
      '> <div>\n> <!-- x\n\ny -->\n\nB',
    ]) {
      assert.equal(endRunOnComments(page), page, JSON.stringify(page));
    }
  });
});
