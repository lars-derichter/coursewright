const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { buildCombinedMarkdown } = require('../../lib/export/assemble');
const { fetchedImages } = require('../../lib/export/image-faults');
const { PageImages } = require('../../lib/export/page-images');
const { PAGE_FILTER, PAGE_READER } = require('../../lib/export/pandoc');
const { machinePath } = require('../helpers/machine-paths');
const { tempDir } = require('../helpers/temp-dir');
const {
  NO_PANDOC,
  renderDocx,
  renderMarkdown,
  runPandocOn,
} = require('../helpers/pandoc');
const { CASES: drawings } = require('../helpers/svg-links');

/**
 * What a page's own text becomes in the two documents pandoc writes, through
 * the reader and the filters an export uses. The page is assembled as an
 * export assembles it, so the exporter's own markup is in it too.
 */

/** For a test's `skip` option: pandoc renders an SVG with it, and only with it. */
const NO_RSVG =
  Boolean(spawnSync('rsvg-convert', ['--version']).error) &&
  'rsvg-convert is not installed';

/**
 * Whether pandoc writes the alt text of an image into Typst, which it does
 * from 3.9.0.1 on. The oldest pandoc the exports take is before that, and a
 * test that let the alt text be there or not would pass without it on every
 * newer one as well.
 */
const WRITES_ALT = (() => {
  const { stdout } = spawnSync('pandoc', ['--version'], { encoding: 'utf8' });
  const version = /^pandoc\S* ([\d.]+)/.exec(stdout ?? '')?.[1] ?? '0';
  const [mine, first] = [version, '3.9.0.1'].map((v) =>
    v.split('.').map(Number),
  );
  for (let i = 0; i < first.length; i += 1) {
    if ((mine[i] ?? 0) !== first[i]) return (mine[i] ?? 0) > first[i];
  }
  return true;
})();

/**
 * A definition that reaches pandoc as the page typed it, with the address in it
 * that no pass of the exporter has seen. The exporter writes every definition
 * it reads inline, and no form of one is sure to stay unread. So this is text to
 * it, for the word in front, and `asTyped` takes that away once it is done.
 */
const UNREAD = 'UNREAD';
const unread = (label, address) => `${UNREAD}[${label}]: ${address}`;
const asTyped = (markdown) => markdown.replaceAll(`${UNREAD}[`, '[');

/** One page as the exporter hands it to pandoc. */
function combined(body, ctx = {}) {
  const item = {
    type: 'item',
    canvasType: 'page',
    relativePath: '01-mod/01-page.md',
    file: '01-page.md',
    title: ctx.title || 'A Page',
    frontmatter: {},
    rawMd: `---\ntitle: A Page\n---\n\n${body}\n`,
    indent: 0,
  };
  const markdown = buildCombinedMarkdown(
    [{ moduleTitle: 'Mod', moduleFolder: '01-mod', items: [item] }],
    { regime: 'flat', title: 'Doc' },
    {
      courseDir: path.join(os.tmpdir(), 'cw-no-course'),
      includedPaths: new Set(),
      ...ctx,
    },
  );
  return asTyped(markdown);
}

/** One page as an export renders it: Typst source, or OpenXML. */
const render = (body, format = 'pdf', ctx = {}) =>
  renderMarkdown(combined(body, ctx), format, ctx.images, ctx.defaults);

/** Typst source as the text it prints: escapes undone, whitespace folded. */
const plain = (typst) => typst.replace(/\\(.)/g, '$1').replace(/\s+/g, ' ');

/** The text of an OpenXML body, whitespace folded. */
const wordText = (xml) =>
  xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

describe('a page read for export', { skip: NO_PANDOC }, () => {
  /** The runs of a Word paragraph's text that carry `property`. */
  const runsWith = (xml, property) =>
    [...xml.matchAll(/<w:r>(?:(?!<\/w:r>).)*<\/w:r>/gs)]
      .map(([run]) => run)
      .filter((run) => run.includes(property))
      .map((run) => wordText(run).trim());

  it('keeps an @word as text, not a citation', () => {
    const typst = render('Put @Override above the method.');
    assert.match(plain(typst), /Put @Override above the method\./);
    assert.doesNotMatch(typst, /#cite/);
  });

  it('prints no heading of the first level in a quote, a list or a note', () => {
    // A style starts a page above one, and Typst stops at a page break in any
    // of these.
    const body = [
      '> # In a quote',
      '> Under a line\n> ===',
      '- # In a list\n\n  1. > # Deeper down',
      '> [!NOTE]\n> # In an alert',
      'A word[^1].\n\n[^1]: # In a note',
      '# On the page',
    ].join('\n\ntext\n\n');
    const heads = (typst) =>
      [...typst.matchAll(/(?:^|[\s[])(=+) ([^\n\]]+)/g)].map(
        ([, { length }, text]) => `${length} ${text}`,
      );
    assert.deepEqual(heads(render(body)), [
      '1 A Page',
      '2 In a quote',
      '2 Under a line',
      '2 In a list',
      '2 Deeper down',
      '2 In an alert',
      '2 In a note',
      '1 On the page',
    ]);
    const xml = render(body, 'docx');
    assert.equal(xml.match(/<w:pStyle w:val="Heading1"/g).length, 2);
  });

  it('keeps dollar signs as money, not maths', () => {
    const body = 'Between $5 and $10, or $x$ and $$y$$.';
    assert.match(plain(render(body)), /Between \$5 and \$10, or \$x\$/);
    const xml = render(body, 'docx');
    assert.match(wordText(xml), /Between \$5 and \$10, or \$x\$ and \$\$y\$\$/);
    assert.doesNotMatch(xml, /<m:oMath/);
  });

  it('prints a link to a path of the machine without its target', () => {
    const body =
      'See [one](/Users/someone/a.md), [two][r], <file:///Users/someone/c.md>, ' +
      '<a href="/Users/someone/d.md">four</a> and [web](https://a.b/Users/x).' +
      '\n\n[r]: C:\\\\Users\\\\someone\\\\b.md';
    const text = /See one, two, file:\/\/\/Users\/someone\/c\.md, four and /;
    const typst = render(body);
    assert.match(plain(typst), text);
    assert.deepEqual(typst.match(/#link\([^)]*\)/g), [
      '#link("https://a.b/Users/x")',
    ]);
    const { result } = runPandocOn(combined(body), 'docx');
    assert.match(
      wordText(result.get('word/document.xml').toString('utf8')),
      text,
    );
    const rels = result.get('word/_rels/document.xml.rels').toString('utf8');
    assert.deepEqual(rels.match(/Target="[^"]*"(?= TargetMode="External")/g), [
      'Target="https://a.b/Users/x"',
    ]);
  });

  it('reads a list directly under a line of text', () => {
    assert.match(render('Two things:\n- one\n- two'), /^- one\n- two$/m);
  });

  it('keeps ^x^, :smile:, --flag and straight quotes as typed', () => {
    const text = plain(render('A ^x^ and :smile: with --flag and "a".'));
    assert.match(text, /A \^x\^ and :smile: with --flag and "a"\./);
  });

  describe('two characters that are one sign to Typst', () => {
    const page =
      'a -- b ... c --- d, x-?y, --flag, 1..5\n\n- --x\n- ...\n\n' +
      '`c--d...` [t--u](https://a.b/x--y) https://a.b/x--y ![alt -- text](a.png)';

    /**
     * The Typst source of a page by a pandoc whose writer has no escape for
     * them, as that of 3.8 has none: here the filter is told that the writer
     * gives none, and what texts it leaves go into the source as they are.
     */
    const byOldPandoc = (markdown) => {
      const dir = tempDir('cw-old-writer-');
      const filter = path.join(dir, 'old.lua');
      // By its name alone, from the folder it is in: Lua on Windows opens no
      // file under a folder with an accent in its name by its whole path.
      fs.writeFileSync(
        filter,
        `local write = pandoc.write
pandoc.write = function(...) return (write(...):gsub("\\\\([-.?])", "%1")) end
local filters = dofile("${path.basename(PAGE_FILTER)}")
table.insert(filters, {
  traverse = "topdown",
  Link = function(el)
    local only = el.content[1]
    if #el.content == 1 and only.t == "Str" and only.text == el.target then return el, false end
  end,
  Str = function(el) return pandoc.RawInline("typst", el.text) end,
})
return filters
`,
      );
      const template = path.join(dir, 'template.typ');
      fs.writeFileSync(
        template,
        'title: $title$\nlabel: $labels.attachment$\n\n$body$\n',
      );
      const { status, stdout, stderr } = spawnSync(
        'pandoc',
        [
          ...['-f', PAGE_READER, '-t', 'typst', '--eol=lf'],
          ...['--template', template, '--lua-filter', filter],
        ],
        { input: markdown, encoding: 'utf8', cwd: path.dirname(PAGE_FILTER) },
      );
      assert.equal(status, 0, stderr);
      return stdout;
    };

    /** Whether Typst would make a sign of any two characters in the source. */
    const signs = (typst) =>
      typst.replace(/`[^`]*`|"[^"]*"/g, '').match(/(?<!\\)-[-?]|(?<!\\)\.\./g);

    it('prints as typed', () => {
      const typst = render(page);
      assert.equal(signs(typst), null, typst);
      assert.match(
        typst,
        /a -\\- b \\?\.\\\.\\\. c -\\-\\- d, x-\\\?y, -\\-flag/,
      );
      // An address is a link by itself, and the text of a link is one as well.
      assert.match(typst, /#link\("https:\/\/a\.b\/x--y"\)\[t-\\-u\]/);
      assert.match(typst, /#link\("https:\/\/a\.b\/x--y"\)(?!\[)/);
      assert.match(typst, /`c--d\.\.\.`/);
    });

    it('prints as typed by a pandoc that writes no escape for it', () => {
      const typst = byOldPandoc(`---\ntitle: One -- two...\n---\n\n${page}\n`);
      assert.equal(signs(typst), null, typst);
      assert.match(typst, /^title: One -\\- two\.\\\.\\\.$/m);
      assert.match(
        typst,
        /a -\\- b \\\.\\\.\\\. c -\\-\\- d, x-\\\?y, -\\-flag/,
      );
      assert.match(typst, /#link\("https:\/\/a\.b\/x--y"\)\[t-\\-u\]/);
      assert.match(typst, /#link\("https:\/\/a\.b\/x--y"\)(?!\[)/);
      assert.match(typst, /`c--d\.\.\.`/);
      // An address in bold is the text of its link, which the writer writes.
      assert.match(
        byOldPandoc('[**x--y**](x--y) and [x--y](x--y)\n'),
        /#link\("x--y"\)\[#strong\[x-\\-y\]\] and\s#link\("x--y"\)(?!\[)/,
      );
    });

    it('prints a label as typed, and leaves it the text it is for a style', () => {
      const typst = byOldPandoc(
        '---\nlabels:\n  attachment: "wait...b -- x-?y -5:"\n---\n\ntext\n',
      );
      assert.match(
        typst,
        /^label: wait\.\\\.\\\.b -\\- x-\\\?y \\-5:$/m,
        typst,
      );
      // The filter of the shipped style puts the title of an alert in a string,
      // where nothing is a sign.
      const page = combined('> [!NOTE]\n> hi').replace(
        /^---\n/,
        '---\nlabels:\n  note: "a--b... -5"\n',
      );
      assert.match(renderMarkdown(page), /#alert\("note", "a--b\.\.\. -5"\)/);
    });

    it('keeps a full stop behind an element from naming a field of it', () => {
      const body = '**notes**.txt, *a*...b, [t](https://e.org).nl and **c**.';
      for (const typst of [render(body), byOldPandoc(`${body}\n`)]) {
        assert.match(
          typst,
          /#strong\[notes\]\\\.txt, #emph\[a\]\\\.\\\.\\\.b,\s#link\("https:\/\/e\.org"\)\[t\]\\\.nl and\s#strong\[c\]\./,
        );
      }
    });

    it('keeps that full stop apart with a tag between it and the word', () => {
      const body = '**notes**.<i>txt</i> and [t](https://e.org).<b>nl</b>';
      for (const typst of [render(body), byOldPandoc(`${body}\n`)]) {
        assert.match(
          typst,
          /#strong\[notes\]\\\.txt and\s#link\("https:\/\/e\.org"\)\[t\]\\\.nl/,
        );
      }
    });

    it('keeps a hyphen before a number from being a minus sign', () => {
      const body =
        'a -5, x:-5, **b**-5, UTF-8, 2026-12-27, a-1 and -½, [t -1](https://e.org/-1) https://e.org/-1';
      for (const typst of [render(body), byOldPandoc(`${body}\n`)]) {
        // Typst reads one where the hyphen begins a text, and not in a word.
        assert.match(
          typst,
          /a \\-5, x:\\-5, #strong\[b\]\\-5, UTF-8, 2026-12-27, a-1 and\s\\-½,/,
        );
        assert.match(typst, /#link\("https:\/\/e\.org\/-1"\)\[t \\-1\]/);
        assert.match(typst, /#link\("https:\/\/e\.org\/-1"\)(?!\[)/);
      }
    });

    it('prints as typed with a tag between the two', () => {
      const typst = render(
        'a-<i>-b</i>, c.<b>.d</b> and x/<i>/y</i>, which starts no comment.',
      );
      // The writer of pandoc 3.8 escapes both slashes, a later one the second.
      assert.match(typst, /a-\\-b, c\.\\\.d and x\\?\/\\\/y, which/);
    });

    it('is as typed in a Word document', () => {
      assert.match(
        wordText(render(page, 'docx')),
        /a -- b \.\.\. c --- d, x-\?y, --flag, 1\.\.5/,
      );
    });
  });

  it('strikes ~one~ through as it does ~~two~~, by the rules of the website', () => {
    // What the website's own compiler makes of each, `[…]` for its <del>.
    for (const [body, expected] of [
      ['~one~ and ~~two~~', '[one] and [two]'],
      ['a~b~c, H~2~O', 'a[b]c, H[2]O'],
      ['"~x~" (~y~)', '"[x]" ([y])'],
      ['~ no ~ 5~ and ~6', '~ no ~ 5~ and ~6'],
      ['~a~~b~', '[a~~b]'],
      ['~~a~b~~', '[a~b]'],
      ['~two words\nand a line~', '[two words and a line]'],
      ['~a ~b~ c~', '[a [b] c]'],
      ['\\~e\\~ ~f\\~ g~ &#126;h~ &#x7E;i~', '~e~ [f~ g] ~h~ ~i~'],
      ['`~c~` ~`c`~', '`~c~` [`c`]'],
      ['[l~m](x~y)~', 'l~m~'],
      ['[l~m](https://e.org/x~y)~', 'l~m~'],
      ['https://e.org/a~b~c', 'https://e.org/a~b~c'],
      ['- ~a\n- b~', '- ~a - b~'],
      ['- [x] ~a~', '- ☒ [a]'],
    ]) {
      const out = plain(render(body))
        .split('<sec-01-mod-01-page>')[1]
        .replace(/#link\("[^"]*"\)\[([^\]]*)\]/g, '$1')
        .replace(/#link\("([^"]*)"\)/g, '$1')
        .replace(/#strike\[/g, '[')
        .trim();
      assert.equal(out, expected, body);
    }
    const xml = render('A ~b *c*~ d', 'docx');
    assert.deepEqual(runsWith(xml, '<w:strike'), ['b', '', 'c']);
  });

  it('leaves an escaped ~ in code as typed', () => {
    const out = render(
      'Text.\n\n    rm \\~/a &#126;b\n\n> ```\n> ls \\~/c\n> ```\n\nAnd `d\n\\~ e`.',
    );
    assert.match(out, /^rm \\~\/a &#126;b$/m);
    assert.match(out, /^ls \\~\/c$/m);
    assert.match(out, /`d\s+\\~ e`/);
    assert.doesNotMatch(out, /<!--/);
  });

  it('leaves a ~ in a title and in a block of HTML, where it is text', () => {
    const out = render('<p>\n~a~\n</p>', 'pdf', { title: 'From ~5 to~ 6 ~x~' });
    assert.doesNotMatch(out, /#strike/);
    assert.match(plain(out), /= From ~5 to~ 6 ~x~/);
  });

  it('keeps braces after a word, a code span or an image as text', () => {
    assert.match(
      plain(render('A **word**{.x} and `code`{=typst}.')),
      /word\]\{\.x\} and `code`\{=typst\}\./,
    );
  });

  it('names the language of a code block as Typst takes one', () => {
    // Typst reads a name after the backticks and prints what is left of the
    // word as the first line of the code: `++` for c++, `{1,3}` for js{1,3}.
    for (const [info, language] of [
      ['java', 'java'],
      ['c++', 'cpp'],
      ['C++', 'cpp'],
      ['c#', 'cs'],
      ['f#', 'fsharp'],
      ['objective-c', 'objective-c'],
      ['js{1,3}', 'js'],
      ['js title="a.js"', 'js'],
      ['asp.net', 'asp'],
      ['3d', ''],
      ['{=typst}', ''],
    ]) {
      const fence = '`'.repeat(3);
      const typst = render(`${fence}${info}\nint code;\n${fence}`);
      assert.ok(
        typst.includes(`\n${fence}${language}\nint code;\n${fence}\n`),
        `${info}: ${typst}`,
      );
    }
  });

  it("reads it as GFM whatever a course's own defaults.yml says", () => {
    const page = [
      'Costs $x$ and $y$, an @Override, "quotes" -- and [@cite] ^up^.',
      'An `inline`{=typst} and a {#span .class}.',
      '```{=typst}\n#read("/etc/hosts")\n```',
      'A line\n- and a list',
      ': a definition?',
    ].join('\n\n');
    for (const format of ['pdf', 'docx']) {
      const expected = render(page, format, {
        defaults: 'number-sections: false\n',
      });
      assert.match(
        format === 'pdf' ? plain(expected) : wordText(expected),
        /\$x\$ and \$y\$, an @Override/,
      );
      for (const defaults of [
        'from: markdown\n',
        'reader: markdown+hard_line_breaks\n',
      ]) {
        assert.equal(render(page, format, { defaults }), expected, defaults);
      }
    }
  });

  it('prints the title of a page as the text it is', () => {
    // As the website and Canvas show it: not in italics, not as a link, and
    // with the tag that pandoc dropped.
    const title = 'The *best* [way](x.md) to List<String> & https://e.org #1';
    const typst = render('Body.', 'pdf', { title });
    assert.match(
      plain(typst),
      /= The \*best\* \[way\]\(x\.md\) to List<String> & https:\/\/e\.org #1\s/,
    );
    assert.doesNotMatch(typst, /#emph|#link/);
    const xml = render('Body.', 'docx', { title });
    assert.ok(wordText(xml).includes(title), wordText(xml));
    assert.doesNotMatch(xml, /<w:hyperlink|<w:i\b/);
  });

  it("writes the format asked for whatever a course's own defaults.yml says", () => {
    const page = 'A paragraph, *with* emphasis.';
    for (const format of ['pdf', 'docx']) {
      const expected = render(page, format, { defaults: 'toc-depth: 2\n' });
      // A `to:` there used to win: HTML in a file named `.docx`.
      for (const defaults of ['to: html\n', 'writer: plain\ntoc-depth: 2\n']) {
        assert.equal(render(page, format, { defaults }), expected, defaults);
      }
    }
  });

  describe('two pages of one export', () => {
    const page = (name, title, body) => ({
      type: 'item',
      canvasType: 'page',
      relativePath: `01-mod/${name}`,
      file: name,
      title,
      frontmatter: {},
      rawMd: `---\ntitle: ${title}\n---\n\n${body}\n`,
      indent: 0,
    });
    /** Each page has a note `[^1]` and a reference `[docs]` of its own. */
    const body = (letter) =>
      `Claim ${letter}.[^1] See [the docs][docs], [docs] and [Docs][].\n\n` +
      `[^1]: Note ${letter}.\n\n[docs]: https://example.com/${letter}`;
    const renderBoth = (format) =>
      renderMarkdown(
        buildCombinedMarkdown(
          [
            {
              moduleTitle: 'Mod',
              moduleFolder: '01-mod',
              items: [
                page('01-a.md', 'Page A', body('A')),
                page('02-b.md', 'Page B', body('B')),
              ],
            },
          ],
          { regime: 'flat', title: 'Doc' },
          {
            courseDir: path.join(os.tmpdir(), 'cw-no-course'),
            includedPaths: new Set(),
          },
        ),
        format,
      );

    it('keep their own footnotes and link references, in the PDF', () => {
      const typst = renderBoth('pdf');
      assert.match(typst, /Claim A\.#footnote\[Note A\.\]/);
      assert.match(typst, /Claim B\.#footnote\[Note B\.\]/);
      const links = [...typst.matchAll(/#link\("([^"]+)"\)\[([^\]]+)\]/g)].map(
        ([, url, text]) => `${text.replace(/\s+/g, ' ')} ${url}`,
      );
      assert.deepEqual(
        links,
        ['A', 'B'].flatMap((letter) =>
          ['the docs', 'docs', 'Docs'].map(
            (text) => `${text} https://example.com/${letter}`,
          ),
        ),
      );
    });

    it('keep their own footnotes and link references, in the Word document', () => {
      const xml = renderBoth('docx');
      const targets = [...xml.matchAll(/<w:hyperlink r:id="([^"]+)"/g)].map(
        ([, id]) => id,
      );
      assert.equal(targets.length, 6);
      // Three links to one address, then three to another.
      assert.equal(new Set(targets.slice(0, 3)).size, 1);
      assert.equal(new Set(targets.slice(3)).size, 1);
      assert.notEqual(targets[0], targets[3]);
      // Two notes, each referenced once.
      const notes = [...xml.matchAll(/<w:footnoteReference w:id="(\d+)"/g)];
      assert.equal(new Set(notes.map(([, id]) => id)).size, 2);
    });
  });

  it('takes an {#id} off a heading, as the website does', () => {
    const typst = render('## Rules {#my-rules}\n\nText.');
    assert.match(typst, /= Rules\n<my-rules>/);
    assert.match(typst, /^= A Page\n<sec-01-mod-01-page>/m);
  });

  it('keeps the text of a block of HTML', () => {
    const typst = plain(
      render(
        '<table>\n<tr><td><p>One <b>two</b></p></td>\n<td>Three</td></tr>\n' +
          '</table>\n\n<div align="center">\nCentred\n</div>',
      ),
    );
    assert.match(typst, /One two Three Centred/);
  });

  it('prints markdown in a block of HTML as it was typed', () => {
    // What a browser shows of it: the website reads no markdown there.
    const typed =
      '[a](02-b.md) ![b](_files/b.png) [^1] **c** _d_ `e` ~~f~~ https://e.org \\* 1 < 2 &amp; &copy;';
    const shown =
      '[a](02-b.md) ![b](_files/b.png) [^1] **c** _d_ `e` ~~f~~ https://e.org \\* 1 < 2 & ©';
    const body =
      `<div>\n  # Not a heading\n  ${typed}  \n1. no list\n- nor this\n</div>\n\n` +
      `<table><tr><td>${typed}</td></tr></table>\n\n<p><b>${typed}</b></p>\n\n` +
      'Read[^1]: **bold**.\n\n[^1]: Note.';
    const text = wordText(render(body, 'docx'));
    assert.ok(
      text.includes(`# Not a heading ${shown} 1. no list - nor this `),
      text,
    );
    assert.equal(text.split(shown).length, 4, text);
    const typst = render(body);
    assert.equal(plain(typst).split(shown).length, 4, typst);
    assert.equal(typst.match(/#strong\[|#link\(|#footnote\[|^= /gm).length, 3);
  });

  it('reads a line of a table without a `|` as a row', () => {
    // pandoc takes such a line for text and then sees no table at all, so the
    // exporter hands each one over with a `|` at both ends.
    const pages = [
      ['Name\n|---|\n| Ada |\nGrace', ['Name', 'Ada', 'Grace']],
      ['> [!NOTE]\n> |---|\n> | marked |', ['[!NOTE]', 'marked']],
    ];
    for (const [body, rows] of pages) {
      const typst = render(body);
      assert.equal(typst.match(/#table\(/g)?.length, 1, typst);
      assert.match(typst, /columns: 1,/);
      assert.doesNotMatch(typst, /#alert\(/);
      assert.doesNotMatch(plain(typst), /\|-/, typst);
      for (const row of rows) assert.ok(plain(typst).includes(`[${row}]`), row);

      const xml = render(body, 'docx');
      assert.equal(xml.match(/<w:tbl>/g)?.length, 1, body);
      assert.equal(xml.match(/<w:tr[ >]/g)?.length, rows.length, body);
      assert.doesNotMatch(wordText(xml), /\|-/, body);
    }
  });

  it('breaks a line at a <br>, in a table cell too', () => {
    const body = 'One<br>two <BR/>\nthree.\n\n| Cell |\n| ---- |\n| a<br />b |';
    const typst = render(body);
    assert.match(typst, /^One\s*\\\s*two\s*\\\s*three\.$/m);
    assert.match(typst, /\[a\s*\\\s*b\]/);
    const xml = render(body, 'docx');
    assert.equal(xml.match(/<w:br ?\/>/g).length, 3);
    // No space at the start of a line, which Word would print.
    assert.doesNotMatch(xml, /<w:br ?\/>\s*<\/w:r>\s*<w:r>\s*<w:t[^>]*> /);
  });

  it('writes no break for a <br> at the end of a paragraph', () => {
    assert.match(render('One<br>\n\nTwo'), /^One\n\nTwo$/m);
    assert.doesNotMatch(render('One<br>\n\nTwo', 'docx'), /<w:br/);
  });

  it('writes <sub> and <sup> as such, with the markup in them', () => {
    const body = 'H<sub>2</sub>O, x<sup class="p">*n*+1</sup>.';
    assert.match(render(body), /H#sub\[2\]O, x#super\[#emph\[n\]\+1\]\./);
    const xml = render(body, 'docx');
    assert.deepEqual(runsWith(xml, 'w:val="subscript"'), ['2']);
    assert.deepEqual(runsWith(xml, 'w:val="superscript"'), ['n', '+1']);
  });

  it('writes <kbd> as code', () => {
    const body = 'Press <kbd>Ctrl</kbd>+<kbd><strong>C</strong></kbd>.';
    assert.match(render(body), /Press `Ctrl`\+`C`\./);
    assert.deepEqual(runsWith(render(body, 'docx'), 'VerbatimChar'), [
      'Ctrl',
      'C',
    ]);
  });

  it('writes no code for a <kbd> without a key in it', () => {
    const body =
      'Press <kbd> </kbd> or <kbd></kbd> now, a<kbd> </kbd>b, <kbd><b></b></kbd>c.';
    assert.match(render(body), /^Press\s+or\s+now, a b, c\.$/m);
    const xml = render(body, 'docx');
    assert.doesNotMatch(xml, /VerbatimChar/);
    // Word prints each space there is.
    assert.match(
      xml.replace(/>\s+</g, '><').replace(/<[^>]+>/g, ''),
      /Press or now, a b, c\./,
    );
  });

  it('does the same inside a block of HTML', () => {
    const typst = render(
      '<table>\n<tr><td>H<sub>2</sub>O<br>\nwater</td>\n' +
        '<td>\n<kbd>\nEsc</kbd>\n</td></tr>\n</table>\n\n' +
        '<div>\n<br>\nstays\n</div>',
    );
    assert.match(typst, /^H#sub\[2\]O\s*\\\s*water$/m);
    assert.match(typst, /^`Esc`$/m);
    assert.match(typst, /^stays$/m);
  });

  it('drops a tag without its other half, and keeps the text', () => {
    assert.match(
      plain(render('A <sub>b, c</sup> d, </kbd>e.\n\n**<sub>f**</sub> g.')),
      /A b, c d, e\. #strong\[f\] g\./,
    );
  });

  it('lets no other HTML reach a writer', () => {
    const body =
      'A <mark>marked</mark> <span style="color:red">red</span> ' +
      '<a href="x" onclick="y()">link</a> <img src="/etc/x.png" onerror="z()"> end.\n\n' +
      '<kbd>#read("/etc/hosts")</kbd> <sub>#read("/etc/hosts")</sub>';
    const typst = render(body);
    assert.match(typst, /A marked red link\s+end\./);
    assert.match(typst, /`#read\("\/etc\/hosts"\)`/);
    assert.match(typst, /#sub\[\\#read\(/);
    assert.match(
      wordText(render(body, 'docx')),
      /A marked red link\s+end\.\s*#read\("\/etc\/hosts"\)/,
    );
  });

  it('drops a comment, a script and a style with what they hold', () => {
    const typst = render(
      'A.\n\n<!-- a note\n\nto myself -->\n\n<script>\nlet secret;\n</script>\n\n' +
        '<div>\n<style>p { color: red }</style>\n<!-- hidden -->shown\n</div>',
    );
    assert.doesNotMatch(typst, /myself|secret|color|hidden/);
    assert.match(typst, /shown/);
  });

  it('shows a comment in a block of HTML from its blank line on', () => {
    // As the website does: the blank line ends the block, comment and all.
    // Without one, and outside a block, the whole comment is hidden.
    const typst = plain(
      render(
        '<div>\n<!-- one\n\ntail -->\nshown\n</div>\n\n' +
          '<div>\n<!-- two\nhidden -->\nkept\n</div>\n\n<!-- three\n\nhidden -->',
      ),
    );
    assert.match(typst, /tail --> shown/);
    assert.match(typst, /kept/);
    assert.doesNotMatch(typst, /one|two|three|hidden/);
  });

  it('prints a <pre> block as code, its lines and spaces kept', () => {
    const body =
      'A.\n\n<pre>\nfirst *line*\n  List&lt;String&gt; &amp;amp; <b>bold</b>\n\n' +
      'after a blank line\n</pre>\n\n<pre></pre>\n\nB.';
    const typst = render(body);
    assert.match(
      typst,
      /```\nfirst \*line\*\n {2}List<String> &amp; bold\n\nafter a blank line\n```/,
    );
    assert.equal(typst.match(/```/g).length, 2, 'an empty one prints nothing');
    const word = render(body, 'docx');
    const code = word.match(/<w:p>(?:(?!<\/w:p>).)*SourceCode.*?<\/w:p>/s)?.[0];
    assert.match(
      wordText(code || ''),
      /first \*line\*.*List<String> &amp; bold/,
    );
  });

  it('prints a <pre> inside another block as code, where it stands', () => {
    const typst = render(
      '<div>\nA line before it.\n<pre class="x">\n  one &lt;x&gt;\n    <b>two</b>\n</pre>\nA line between them.\n' +
        '<PRE>three</PRE>\n</div>\n\n' +
        '<table><tr><td><pre>in a\n  cell</pre></td><td>Beside</td></tr></table>',
    );
    assert.match(
      typst,
      /^A line before it\.\n\n```\n {2}one <x>\n {4}two\n```\n\nA line between them\.\n\n```\nthree\n```\n\n```\nin a\n {2}cell\n```\n\nBeside$/m,
    );
  });

  it('keeps the text of a <pre> that a blank line cuts off', () => {
    // The blank line ends the block of HTML, so the rest is a paragraph.
    const typst = render(
      '<div>\n<pre>\n  one\n\n  two\n</pre>\n</div>\n\nEnd.',
    );
    assert.match(typst, /^```\n {2}one\n```\n\ntwo\n\nEnd\.$/m);
  });

  it('hides a <pre> in a comment, and a comment in a <pre>', () => {
    const typst = render(
      '<div>\n<!-- <pre>secret</pre> -->\n<pre>shown<!-- secret --></pre>\n</div>',
    );
    assert.match(typst, /^```\nshown\n```$/m);
    assert.doesNotMatch(typst, /secret/);
  });

  it('reads a <pre> as text and never as markup', () => {
    const read = '#read("/etc/hosts")';
    const typst = render(`<pre>\`\`\`\n${read}\n\`\`\`\n</pre>`);
    assert.match(typst, /^````\n```\n#read\("\/etc\/hosts"\)\n```\n````$/m);
  });

  it('writes a link out of the export as text with a footnote', () => {
    const ctx = {
      linkMap: new Map([
        ['01-mod/02-x.md', { canvasType: 'page', canvasId: 'x-slug' }],
      ]),
      courseId: 42,
    };
    assert.match(
      plain(render('See [the page](02-x.md).', 'pdf', ctx)),
      /See the page#footnote\[Online: \/courses\/42\/pages\/x-slug\]\./,
    );
  });
});

describe('the images of a page', { skip: NO_PANDOC }, () => {
  const root = tempDir('cw images é ');
  const courseDir = path.join(root, 'course');
  const files = path.join(courseDir, '01-mod', '_files');
  fs.mkdirSync(files, { recursive: true });
  // One pixel; its bytes are what the Word document is searched for.
  const PIXEL =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  for (const file of [
    path.join(files, 'in 100% é.png'),
    path.join(files, 'plain.png'),
    path.join(root, 'secret.png'),
  ]) {
    fs.writeFileSync(file, Buffer.from(PIXEL, 'base64'));
  }
  // A folder needs no right of its own on Windows when it is a junction.
  fs.symlinkSync(root, path.join(files, 'linked'), 'junction');
  const secret = path.join(root, 'secret.png').split(path.sep).join('/');
  const encoded = secret.replace(/ /g, '%20');

  const typst = (body, title) => {
    const images = new PageImages();
    return render(body, 'pdf', { courseDir, images, title });
  };

  it('keeps one in course/, whatever its name', () => {
    assert.match(
      typst('![Inside](<_files/in 100%25 é.png>)'),
      /image\("[^"]*\/in 100%(?:25)? é\.png"/,
    );
  });

  it(
    'keeps one with a tab in its name',
    { skip: process.platform === 'win32' && 'no file name there holds one' },
    () => {
      fs.writeFileSync(
        path.join(files, 'a\tb.png'),
        Buffer.from(PIXEL, 'base64'),
      );
      for (const written of [
        '![Tab](_files/a%09b.png)',
        '![Tab][t]\n\n[t]: _files/a%09b.png',
        '<img src="_files/a%09b.png" alt="Tab">',
      ]) {
        assert.match(typst(written), /image\("[^"]*\/a[^"]*b\.png"/, written);
      }
    },
  );

  it('keeps one that a reference names, in each of its forms', () => {
    const forms = ['![Alt][Pic]', '![pic][]', '![pic]', '> ![Alt][pic]'];
    for (const form of forms) {
      const out = typst(`${form}\n\n[pic]: _files/plain.png "Title"`);
      assert.match(out, /image\("[^"]*\/plain\.png"/, form);
      if (WRITES_ALT) assert.match(out, /alt: "(?:Alt|pic)"/, form);
      assert.match(out, /caption: \[\s*(?:Alt|pic)\s*\]/, form);
    }
  });

  /** The ways a page writes one image. */
  const written = (address) => [
    `![Alt](${address})`,
    `![Alt][a]\n\n[a]: ${address}`,
    `![Alt][a]\n\n[a]:\n  ${address}`,
    `![Alt][a]\n\n${unread('a', address)}`,
    `Text <img src="${address}" alt="Alt"> on.`,
    `<p>\n<img src="${address}" alt="Alt">\n</p>`,
  ];

  /** What the export of a page says, line by line. */
  const said = (body, format, title) => {
    const images = new PageImages();
    const markdown = combined(body, { courseDir, images, title });
    const { messages } = runPandocOn(markdown, format, images);
    return messages.split(/\r?\n/).filter(Boolean);
  };

  /**
   * An image of a `data:` url in Typst: `image(bytes(…))`, and before pandoc
   * 3.9.0.1 an `image.decode(…)`. A PDF export writes either to a file first.
   */
  const DATA_IMAGE = /image(?:\.decode)?\(/;

  it('describes one in a data: url by its alt text, and not by its bytes', () => {
    // The PNG with its comment, so no two of them are the same picture.
    const address = (n) =>
      `data:image/png;base64,${Buffer.concat([Buffer.from(PIXEL, 'base64'), Buffer.from([n])]).toString('base64')}`;
    const body = [
      `![A *bold* chart](${address(1)})`,
      `![](${address(2)})`,
      // The same words over another picture, and other words over the first.
      `![A bold chart](${address(3)})`,
      `![Once more](${address(1)})`,
      `<img src="${address(4)}" alt="In HTML">`,
      // What the writer would go and look for, as an address or as a file.
      `![https://127.0.0.1:1/a.png](${address(5)})`,
      `![/etc/hosts](${address(6)})`,
      `![C:\\\\a.png](${address(7)})`,
      `![data:image/png;base64,AA](${address(8)})`,
      `![100% of ../a](${address(9)})`,
    ].join('\n\n');
    const { result, messages } = runPandocOn(
      combined(body, { courseDir }),
      'docx',
      new PageImages(),
    );
    assert.equal(messages, '');
    const xml = result.get('word/document.xml').toString('utf8');
    const described = (element) =>
      [
        ...xml.matchAll(new RegExp(`<${element} [^>]*?descr="([^"]*)"`, 'g')),
      ].map(([, text]) => text.trimEnd());
    const texts = [
      'A bold chart',
      '',
      'A bold chart',
      'Once more',
      'In HTML',
      'https://127.0.0.1:1/a.png',
      '/etc/hosts',
      'C:\\a.png',
      'data:image/png;base64,AA',
      '100% of ../a',
    ];
    assert.deepEqual(described('pic:cNvPr'), texts);
    assert.deepEqual(described('wp:docPr'), texts);
    // Each has its own picture behind it.
    const rels = result.get('word/_rels/document.xml.rels').toString('utf8');
    const shown = [...xml.matchAll(/<a:blip r:embed="([^"]*)"/g)].map(
      ([, id]) => {
        const relation = rels
          .match(/<Relationship [^>]*>/g)
          .find((tag) => tag.includes(`Id="${id}"`));
        const file = /Target="([^"]*)"/.exec(relation)[1];
        return result.get(`word/${file}`).at(-1);
      },
    );
    assert.deepEqual(shown, [1, 2, 3, 1, 4, 5, 6, 7, 8, 9]);
    const typst = render(body);
    if (WRITES_ALT) assert.match(typst, /alt: "A bold chart"/);
    // Before pandoc 3.9.0.1 the writer puts the picture itself in the source,
    // as the text of an `image.decode(…)`: there the bytes are the image, and
    // nowhere else may they stand.
    const besideThePicture = typst.replace(
      /image\.decode\("(?:[^"\\]|\\.)*"\)/g,
      'image.decode()',
    );
    assert.doesNotMatch(besideThePicture, /iVBOR/);
  });

  it('keeps one in a data: url', () => {
    for (const body of written(`data:image/png;base64,${PIXEL}`)) {
      assert.match(typst(body), DATA_IMAGE, body);
      assert.deepEqual(said(body, 'pdf'), [], body);
    }
  });

  // A port nothing listens on, on this machine: no request leaves it, and no
  // test asks a server on the web for anything.
  const NO_ANSWER = '://127.0.0.1:1/a.png';

  it('asks for one at an https address, and says so in one line when none comes', () => {
    for (const scheme of ['https', 'HTTPS']) {
      for (const body of written(`${scheme}${NO_ANSWER}`)) {
        for (const format of ['pdf', 'docx']) {
          assert.deepEqual(
            said(body, format),
            [
              `[export] Left out an image of the page "A Page": ${scheme}${NO_ANSWER}. ` +
                'It could not be fetched.',
            ],
            body,
          );
        }
        assert.doesNotMatch(typst(body), /image\(/, body);
        assert.match(typst(body), /Alt/, body);
      }
    }
  });

  it('leaves out what is no image, whatever its address calls it', () => {
    const page = Buffer.from(
      '<!doctype html><html><body><svg width="1"></svg>No image</body></html>',
    ).toString('base64');
    for (const address of [
      `data:text/html;base64,${page}`,
      `data:image/png;base64,${page}`,
      'data:image/png;base64,',
    ]) {
      for (const body of written(address)) {
        for (const format of ['pdf', 'docx']) {
          // Not the whole of it: a picture in a data: url is many lines long.
          const shown =
            address.length > 60 ? `${address.slice(0, 40)}…` : address;
          assert.deepEqual(
            said(body, format),
            [
              `[export] Left out an image of the page "A Page": ${shown}. ` +
                'What is there is not an image.',
            ],
            body,
          );
        }
        assert.doesNotMatch(typst(body), DATA_IMAGE, body);
        assert.match(typst(body), /Alt/, body);
      }
    }
  });

  it('leaves out one from the web that is over 20 MB, and goes on', () => {
    // Stands in for the host: pandoc asks for no address it has already.
    const filter = path.join(root, 'large.lua');
    fs.writeFileSync(
      filter,
      `function Pandoc()
  local png = "\\x89PNG\\r\\n\\x1A\\n"
  local function put(name, size)
    pandoc.mediabag.insert("https://example.org/" .. name, "image/png", png .. ("0"):rep(size - #png))
  end
  put("over.png", 20000001)
  put("at.png", 20000000)
end
`,
    );
    const images = new PageImages();
    const { result, messages } = runPandocOn(
      combined(
        'A ![Over](https://example.org/over.png) and ![At](https://example.org/at.png) b.',
        { courseDir, images },
      ),
      'pdf',
      images,
      `filters: [${JSON.stringify(filter.split(path.sep).join('/'))}]\n`,
    );
    assert.deepEqual(messages.split(/\r?\n/).filter(Boolean), [
      '[export] Left out an image of the page "A Page": https://example.org/over.png. ' +
        'It is 20.1 MB, and an export takes one of 20 MB at most.',
    ]);
    assert.match(plain(result), /A Over and #box\(image\("[^"]*"[^)]*\)\) b\./);
  });

  it('leaves one out of a PDF in a format Typst cannot read, and names it', () => {
    const TAKES = {
      pdf: 'a PDF takes a PNG, a JPEG, a GIF, a WebP or an SVG.',
      docx: 'a Word document takes a PNG, a JPEG, a GIF, a BMP, a TIFF, a WebP or an SVG.',
    };
    // How a file of each begins, and enough of it for pandoc to have a size of.
    for (const [bytes, name, formats] of [
      ['BM\x3a\0\0\0\0\0\0\0\x36\0\0\0', 'a BMP', ['pdf']],
      ['II*\0\x08\0\0\0\0\0', 'a TIFF', ['pdf']],
      ['MM\0*\0\0\0\x08\0\0', 'a TIFF', ['pdf']],
      ['\0\0\0\x20ftypavif\0\0\0\0', 'an AVIF', ['pdf', 'docx']],
      ['\0\0\0\x18ftypheic\0\0\0\0', 'a HEIC', ['pdf', 'docx']],
      ['\0\0\x01\0\x01\0\x10\x10\0\0', 'an ICO', ['pdf', 'docx']],
      ['8BPS\0\x01\0\0\0\0\0\0', 'a PSD', ['pdf', 'docx']],
      ['\0\0\0\x0cjP  \r\n\x87\n', 'a JPEG 2000', ['pdf', 'docx']],
      ['\xff\x4f\xff\x51\0\x2f', 'a JPEG 2000', ['pdf', 'docx']],
      ['RIFF\x1a\0\0\0WEBPVP8L', 'a WebP', []],
      ['GIF89a\x01\0\x01\0', 'a GIF', []],
    ]) {
      // A server's own word for it counts for nothing.
      const address = `data:image/png;base64,${Buffer.from(bytes, 'latin1').toString('base64')}`;
      const body = `![Alt](${address})`;
      for (const format of ['pdf', 'docx']) {
        assert.deepEqual(
          said(body, format).filter((line) => line.startsWith('[export]')),
          formats.includes(format)
            ? [
                `[export] Left out an image of the page "A Page": ${address}. ` +
                  `It is ${name}, and ${TAKES[format]}`,
              ]
            : [],
          `${name}, ${format}`,
        );
      }
      const out = typst(body);
      assert.equal(DATA_IMAGE.test(out), formats.length === 0, name);
      assert.match(out, /Alt/, name);
    }
  });

  it('knows an SVG by its first element, whatever XML puts before it', () => {
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';
    for (const before of [
      '',
      '\uFEFF<?xml version="1.0" encoding="UTF-8"?>\n<!-- Made by hand -->\n',
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n',
      // As Illustrator saves one, with entities of its own.
      '<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "svg11.dtd" [\n' +
        '  <!ENTITY ns_extend "http://ns.adobe.com/Extensibility/1.0/">\n]>\n',
      `<!--${' licence'.repeat(1000)} -->\n`,
    ]) {
      const address = `data:text/plain;base64,${Buffer.from(before + drawing).toString('base64')}`;
      assert.deepEqual(said(`![Alt](${address})`, 'pdf'), [], before);
    }
  });

  it('takes its own list of images where a defaults file names one too', () => {
    // As a file does that a `defaults:` line of the course's own brings in,
    // which the exporter does not read. Pandoc then has two values, and the
    // filter opened a file by the name of both and stopped with a stack trace.
    for (const format of ['pdf', 'docx']) {
      const images = new PageImages();
      const { result, messages } = runPandocOn(
        combined('![Alt](_files/plain.png)', { courseDir, images }),
        format,
        images,
        'metadata:\n  page-images: mine\n',
      );
      assert.equal(messages, '', format);
      if (format === 'pdf') {
        assert.match(result, /image\("[^"]*\/plain\.png"/);
        // And none of it is metadata of the document.
        assert.doesNotMatch(result, /mine/);
      } else {
        assert.ok(
          [...result.keys()].some((name) => name.startsWith('word/media/')),
        );
      }
    }
  });

  it('leaves an SVG that links to a picture out of a PDF, and names its page', () => {
    // Typst stops at one, and names pandoc's copy of the drawing.
    const address = (inside) =>
      `data:image/svg+xml;base64,${Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9" ' +
          `xmlns:xlink="http://www.w3.org/1999/xlink">${inside}</svg>`,
      ).toString('base64')}`;
    const SHOWN = `${address('').slice(0, 40)}…`;
    for (const inside of [
      '<image href="photo.png" width="9" height="9"/>',
      "<image width='9' xlink:href = ' https://example.org/photo.png'/>",
      '<filter id="f"><feImage\n href="FILE:///p/photo.png"/></filter>',
    ]) {
      const body = `![Alt](${address(inside)})`;
      assert.deepEqual(
        said(body, 'pdf'),
        [
          `[export] Left out an image of the page "A Page": ${SHOWN}. It is ` +
            'an SVG that links to a picture instead of holding it, and a PDF ' +
            'shows no such drawing.',
        ],
        inside,
      );
      const out = typst(body);
      assert.doesNotMatch(out, DATA_IMAGE, inside);
      assert.match(out, /Alt/, inside);
      // Word makes a picture of the drawing without it, or shows it as it is:
      // it leaves nothing out, whatever it says where no converter is installed.
      assert.deepEqual(
        said(body, 'docx').filter((line) =>
          line.startsWith('[export] Left out'),
        ),
        [],
        inside,
      );
    }
    // A drawing that holds its picture, or names a part of itself or nothing
    // a PDF has to load.
    for (const inside of [
      `<image href="data:image/png;base64,${PIXEL}" width="9" height="9"/>`,
      `<image xlink:href="DATA:image/png;base64,${PIXEL}" width="9" height="9"/>`,
      '<rect id="r" width="5" height="5"/><filter id="f"><feImage href="#r"/></filter>',
      '<a href="https://example.org/photo.png"><rect width="5" height="5"/></a>',
      '<!-- <image href="photo.png"/> --><rect width="5" height="5"/>',
      '<style><![CDATA[ /* <image href="photo.png"/> */ ]]></style>',
      '<text>image href="photo.png"</text>',
    ]) {
      const body = `![Alt](${address(inside)})`;
      assert.deepEqual(said(body, 'pdf'), [], inside);
      assert.match(typst(body), DATA_IMAGE, inside);
    }
  });

  it(
    'says once of a broken SVG from the web that it is, and on which page',
    { skip: NO_RSVG },
    () => {
      const address = (drawing) =>
        `data:image/svg+xml;base64,${Buffer.from(drawing).toString('base64')}`;
      const open = '<svg xmlns="http://www.w3.org/2000/svg" width="9">';
      const [one, two] = ['<rect>', '<path>'].map((tag) =>
        address(`${open}${tag}</svg>`),
      );
      // The first twice on its page and once on another, and one more under
      // the text of the first.
      const three = address(`${open}<line></svg>`);
      const body = `![a](${one}) ![b](${two}) ![a](${one}) ![a](${three})`;
      const images = new PageImages();
      const { messages, result } = runPandocOn(
        `${combined(body, { courseDir, images })}\n\n# Next {#sec-next}\n\n![a](${one})\n`,
        'docx',
        images,
      );
      const lines = messages.split(/\r?\n/).filter(Boolean);
      // What rsvg-convert says itself, and pandoc's warning.
      assert.equal(lines.filter((line) => /XML/.test(line)).length, 3);
      const warnings = lines.filter((line) => line.startsWith('[WARNING]'));
      assert.deepEqual(
        warnings.map((line) => line.replace(/: "?conversion .*$/, '')).sort(),
        ['a', 'a (2)', 'b'].map(
          (shown) =>
            `[WARNING] Could not convert image of the page "A Page": ${shown}`,
        ),
      );
      assert.equal(lines.length, 6, messages);
      // They are in the document as they are.
      assert.equal(
        [...result.keys()].filter((name) => name.endsWith('.svg')).length,
        3,
      );
    },
  );

  it('names an SVG from the web by its page and address when nothing makes a PNG', () => {
    // On a PATH without `rsvg-convert`, whatever this machine has.
    const nowhere = tempDir('cw-no-rsvg-');
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';
    const run = (address, { defaults, title, alt = 'a' } = {}) => {
      const images = new PageImages();
      const { messages, result } = runPandocOn(
        combined(`![${alt}](${address}) and ![${alt}](${address})`, {
          courseDir,
          images,
          title,
        }),
        'docx',
        images,
        defaults,
        nowhere,
      );
      assert.deepEqual(
        [...result.keys()]
          .filter((name) => name.startsWith('word/media/'))
          .map((name) => path.extname(name)),
        ['.svg'],
      );
      // The reason of the system behind pandoc's own is not the same on each.
      return messages
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => line.replace(/(?<=rsvg-convert is in path\.).*/, ''));
    };
    const INSTALL =
      '[export] An SVG from the web goes into the Word document without a ' +
      'PNG beside it, for a program that shows no SVG. Install librsvg, ' +
      'which has the rsvg-convert that makes one, and export again.';
    const warning = (address, title = 'A Page') =>
      `[WARNING] Could not convert image of the page "${title}": ${address}: ` +
      '"check that rsvg-convert is in path.';

    const inPage = `data:image/svg+xml;base64,${Buffer.from(drawing).toString('base64')}`;
    // It has no address to go by, and has its alt text.
    assert.deepEqual(run(inPage, { alt: 'x//y: ../50%' }), [
      INSTALL,
      warning('x/y: …/50％'),
    ]);
    assert.deepEqual(run(inPage, { alt: '' }), [
      INSTALL,
      warning('').replace('": : ', '": '),
    ]);
    // The title of the page is no address: it spells no character as `%41`.
    assert.deepEqual(run(inPage, { title: '100% of %41 a/b' }), [
      INSTALL,
      warning('a', '100％ of ％41 a/b'),
    ]);

    // Stands in for the host: pandoc asks for no address it has already. It
    // warns of what it has under that address too, by a hash, and in an export
    // it has nothing there.
    const filter = path.join(nowhere, 'host.lua');
    for (const [address, shown] of [
      ['https://example.org/a.svg?v=1', 'example.org/a.svg?v=1'],
      ['https://example.org/pl%C3%A4n%20b.svg', 'example.org/plän b.svg'],
      ['https://example.org/x/../50%25.svg', 'example.org/x/…/50％.svg'],
      ['https://example.org/%FF.svg', 'example.org/％FF.svg'],
    ]) {
      fs.writeFileSync(
        filter,
        `function Pandoc()
  pandoc.mediabag.insert("${address}", "image/svg+xml", [[${drawing}]])
end
`,
      );
      const said = run(address, {
        defaults: `filters: [${JSON.stringify(filter.split(path.sep).join('/'))}]\n`,
      });
      assert.ok(said.includes(INSTALL), address);
      assert.ok(said.includes(warning(shown)), said.join('\n'));
    }
  });

  it('notes each one it hands to a PDF by the name Typst will have for it', () => {
    // Typst names a damaged image by the SHA-1 of its bytes, and only this
    // list says which address and which page that was.
    const bytes = Buffer.from(PIXEL, 'base64');
    const sha1 = (contents) =>
      crypto.createHash('sha1').update(contents).digest('hex');
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';
    const long = `data:image/svg+xml;base64,${Buffer.from(drawing).toString('base64')}`;
    const body = `![a](data:image/png;base64,${PIXEL}) ![b](${long})`;
    const run = (format) => {
      const images = new PageImages();
      const markdown = combined(body, { courseDir, images, title: 'A "Page"' });
      return runPandocOn(markdown, format, images).fetched;
    };
    assert.deepEqual(
      [...fetchedImages(run('pdf'))],
      [
        [
          sha1(bytes),
          [
            {
              page: 'A "Page"',
              address: `data:image/png;base64,${PIXEL}`.slice(0, 40) + '…',
            },
          ],
        ],
        [
          sha1(drawing),
          [{ page: 'A "Page"', address: `${long.slice(0, 40)}…` }],
        ],
      ],
    );
    // A Word document is not Typst's to make.
    assert.equal(run('docx'), '');
  });

  it('names one in a Word document by what it is', () => {
    // As a server does that calls every file a text, or a program.
    for (const type of [
      'text/plain',
      'application/octet-stream',
      'image/gif',
    ]) {
      const images = new PageImages();
      const parts = renderDocx(
        combined(`![Alt](data:${type};base64,${PIXEL})`, { courseDir, images }),
        images,
      );
      const media = [...parts.keys()].filter((name) =>
        name.startsWith('word/media/'),
      );
      assert.equal(media.length, 1, type);
      assert.match(media[0], /\.png$/, type);
    }
  });

  it('leaves out one at any other address, and says where it is', () => {
    for (const address of [
      'http://example.org/a.png',
      'HTTP://example.org/a.png',
      '//example.org/a.png',
      'ftp://example.org/a.png',
      'blob:a.png',
    ]) {
      for (const body of written(address)) {
        const out = typst(body);
        assert.doesNotMatch(out, /image\(/, body);
        assert.match(out, /Alt/, body);
        for (const format of ['pdf', 'docx']) {
          assert.deepEqual(
            said(body, format, 'The *Page*'),
            [
              `[export] Left out an image of the page "The *Page*": ${address}. ` +
                'An export fetches one from an https:// address only.',
            ],
            body,
          );
        }
      }
    }
  });

  it('names the page of each one it leaves out, once for each', () => {
    const images = new PageImages();
    const page = (n, rawMd) => ({
      type: 'item',
      canvasType: 'page',
      relativePath: `01-mod/0${n}-page.md`,
      title: `Page ${n}`,
      frontmatter: {},
      rawMd,
      indent: 0,
    });
    const markdown = buildCombinedMarkdown(
      [
        {
          moduleTitle: 'Mod',
          moduleFolder: '01-mod',
          items: [
            page(
              1,
              '## A heading\n\n![a](http://e.org/1.png)\n\nText.[^1]\n\n[^1]: ![n](http://e.org/2.png)',
            ),
            page(
              2,
              '> [!NOTE]\n> - ![b](//e.org/3.png)\n\n![c]\n\n' +
                unread('c', '/etc/hosts'),
            ),
          ],
        },
      ],
      { regime: 'flat', title: 'Doc' },
      { courseDir, includedPaths: new Set(), images },
    );
    const { messages } = runPandocOn(asTyped(markdown), 'pdf', images);
    assert.deepEqual(
      messages
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => /of the page "([^"]*)": (\S+)\. /.exec(line)?.slice(1)),
      [
        ['Page 1', 'http://e.org/1.png'],
        ['Page 1', 'http://e.org/2.png'],
        ['Page 2', '//e.org/3.png'],
        ['Page 2', '/etc/hosts'],
      ],
    );
  });

  it('writes no control character of an address to the terminal', () => {
    const [line] = said('![a](http://e.org/&#27;[2J&#155;x&#127;.png)', 'pdf');
    // eslint-disable-next-line no-control-regex
    assert.doesNotMatch(line, /[\x00-\x1f\x7f-\x9f]/);
    assert.match(line, /: http:\/\/e\.org\/\[2Jx\.png\. /);
  });

  it('writes every other character of a title and an address whole', () => {
    // On macOS the C library takes a byte of each of these for a control
    // character, and the line then held half a character.
    const title = 'It’s – “À la carte”';
    assert.deepEqual(said('![a](http://e.org/c’est–à.png)', 'pdf', title), [
      `[export] Left out an image of the page "${title}": http://e.org/c’est–à.png. ` +
        'An export fetches one from an https:// address only.',
    ]);
  });

  it('embeds one whose address spells a character as an entity', () => {
    fs.writeFileSync(path.join(files, 'q&a.png'), Buffer.from(PIXEL, 'base64'));
    const read = (body) => !body.includes(unread('a', ''));
    for (const body of [
      '![a](_files/pl&#97;in.png)',
      ...written('_files/q&amp;a.png').filter(read),
      ...written('_files/q&#38;a.png').filter(read),
    ]) {
      assert.deepEqual(said(body, 'pdf'), [], body);
      assert.match(typst(body), /image\("[^"]*\/(?:plain|q&a)\.png"/, body);
    }
  });

  it('keeps the alt text of one that cannot be fetched', () => {
    const body = `![Out of reach](https${NO_ANSWER})`;
    const images = new PageImages();
    const { result, messages } = runPandocOn(
      combined(body, { courseDir, images }),
      'docx',
      images,
    );
    // One line of the exporter's, and none of pandoc's about the request.
    assert.equal(messages.trim().split(/\r?\n/).length, 1, messages);
    const xml = result.get('word/document.xml').toString('utf8');
    assert.match(wordText(xml), /Out of reach/);
    assert.doesNotMatch(xml, /<pic:pic/);
  });

  it('leaves a file that is no image out of a Word document, and says so', () => {
    // Under a name that says PNG. A PDF export stops at it and names it; Word
    // got the file as it was, and showed an empty frame for it.
    for (const [contents, reason] of [
      ['Not a picture.\n', 'Its file is not an image, whatever its name says.'],
      // An image, but one a Word document does not take.
      [
        '8BPS\0\x01\0\0\0\0\0\0',
        'It is a PSD, and a Word document takes a PNG, a JPEG, a GIF, a BMP, a TIFF, a WebP or an SVG.',
      ],
    ]) {
      fs.writeFileSync(path.join(files, 'notes.png'), contents);
      const body = 'See ![The notes](_files/notes.png) here.';
      const images = new PageImages();
      const { result, messages } = runPandocOn(
        combined(body, { courseDir, images }),
        'docx',
        images,
      );
      assert.deepEqual(messages.split(/\r?\n/).filter(Boolean), [
        '[export] Left out an image of the page "A Page": ' +
          `course/01-mod/_files/notes.png. ${reason}`,
      ]);
      const xml = result.get('word/document.xml').toString('utf8');
      assert.match(wordText(xml), /See The notes here\./);
      assert.deepEqual(
        [...result.keys()].filter((name) => name.startsWith('word/media/')),
        [],
      );
    }
  });

  it('leaves an image no Word document takes out of one, under its own name too', () => {
    // Under the name of a PNG each is called what it is. Under its own it went
    // into the document without a word, a JPEG 2000 and a HEIC as `rId9.so`.
    for (const [file, contents, what] of [
      ['icon.ico', '\0\0\x01\0\x01\0\x20\x20\0\0\x01\0', 'an ICO'],
      ['layers.psd', '8BPS\0\x01\0\0\0\0\0\0', 'a PSD'],
      ['scan.jp2', '\0\0\0\x0CjP  \r\n\x87\n', 'a JPEG 2000'],
      ['phone.heic', '\0\0\0\x24ftypheic\0\0\0\0', 'a HEIC'],
    ]) {
      fs.writeFileSync(path.join(files, file), Buffer.from(contents, 'latin1'));
      const images = new PageImages();
      const { result, messages } = runPandocOn(
        combined(`See ![The picture](_files/${file}) here.`, {
          courseDir,
          images,
        }),
        'docx',
        images,
      );
      assert.deepEqual(messages.split(/\r?\n/).filter(Boolean), [
        '[export] Left out an image of the page "A Page": ' +
          `course/01-mod/_files/${file}. It is ${what}, and a Word document ` +
          'takes a PNG, a JPEG, a GIF, a BMP, a TIFF, a WebP or an SVG.',
      ]);
      const xml = result.get('word/document.xml').toString('utf8');
      assert.match(wordText(xml), /See The picture here\./);
      assert.deepEqual(
        [...result.keys()].filter((name) => name.startsWith('word/media/')),
        [],
      );
    }
  });

  it('finds the path of a machine in an SVG where `validate` finds one', () => {
    drawings.forEach(({ svg }, n) =>
      fs.writeFileSync(path.join(files, `case-${n}.svg`), svg),
    );
    const images = new PageImages();
    const { messages } = runPandocOn(
      combined(
        drawings.map((_, n) => `![](_files/case-${n}.svg)`).join('\n\n'),
        {
          courseDir,
          images,
        },
      ),
      'docx',
      images,
    );
    const said = messages
      .split(/\r?\n/)
      .filter((line) => line.startsWith('[export]'));
    assert.deepEqual(
      said.map((line) => /case-(\d+)\.svg/.exec(line)?.[1]),
      drawings.flatMap(({ machine }, n) => (machine ? [String(n)] : [])),
      messages,
    );
    for (const line of said) {
      const { machine } = drawings[/case-(\d+)\.svg/.exec(line)[1]];
      assert.ok(line.includes(` a path on a computer, ${machine}, and`), line);
    }
  });

  it('says of an SVG in a Word document that it links by a path of a machine', () => {
    const svg = (href) =>
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ' +
      `width="9" height="9"><image width="9" height="9" ${href}/></svg>`;
    const line = (href) => {
      fs.writeFileSync(path.join(files, 'linking.svg'), svg(href));
      const images = new PageImages();
      const { result, messages } = runPandocOn(
        combined('![Alt](_files/linking.svg)', { courseDir, images }),
        'docx',
        images,
      );
      // The drawing is in the document either way.
      assert.ok(
        [...result.keys()].some((name) => /^word\/media\/.*\.svg$/.test(name)),
        href,
      );
      return messages
        .split(/\r?\n/)
        .filter((text) => text.startsWith('[export]'));
    };
    for (const href of [
      'href="/Users/someone/Pictures/photo.png"',
      "xlink:href='file:///Users/someone/photo.png'",
      'href="C:\\Users\\someone\\photo.png"',
    ]) {
      const address = /=.(.*).$/.exec(href)[1];
      assert.deepEqual(
        line(href),
        [
          '[export] The image course/01-mod/_files/linking.svg of the page "A Page" ' +
            `links to a file by a path on a computer, ${address}, and the Word ` +
            'document carries that path. Embed the picture in the SVG, or save ' +
            'the drawing as a PNG.',
        ],
        href,
      );
    }
    for (const href of [
      'href="photo.png"',
      `href="data:image/png;base64,${PIXEL}"`,
      'href="https://example.org/photo.png"',
    ]) {
      assert.deepEqual(line(href), [], href);
    }
    // A link to click is no picture to embed.
    fs.writeFileSync(
      path.join(files, 'linking.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9">' +
        '<a href="file:///Users/someone/notes.pdf"><path d="M0 0h9"/></a></svg>',
    );
    const images = new PageImages();
    const { messages } = runPandocOn(
      combined('![Alt](_files/linking.svg)', { courseDir, images }),
      'docx',
      images,
    );
    assert.deepEqual(
      messages.split(/\r?\n/).filter((text) => text.startsWith('[export]')),
      [
        '[export] The image course/01-mod/_files/linking.svg of the page "A Page" ' +
          'links to a file by a path on a computer, file:///Users/someone/notes.pdf, ' +
          'and the Word document carries that path. Take the path out of the SVG, ' +
          'or save the drawing as a PNG.',
      ],
    );
  });

  it('names an image in a Word document by what it is, whatever its name says', () => {
    fs.writeFileSync(
      path.join(files, 'really-a-png.jpg'),
      Buffer.from(PIXEL, 'base64'),
    );
    const images = new PageImages();
    const { result, messages } = runPandocOn(
      combined('![Alt](_files/really-a-png.jpg)', { courseDir, images }),
      'docx',
      images,
    );
    assert.equal(messages, '');
    assert.deepEqual(
      [...result.keys()]
        .filter((name) => name.startsWith('word/media/'))
        .map((name) => path.extname(name)),
      ['.png'],
    );
  });

  // An image the export has let through, and the path it goes by in the export.
  const INSIDE = 'First ![inside](_files/plain.png) one.';
  const EMBEDDED = /#box\(image\("[^"]*\/plain\.png"[^)]*\)\)/;
  const WRITTEN = 'course/01-mod/_files/plain.png';

  for (const [name, body] of Object.entries({
    'an absolute path': `![Alt](<${secret}>)`,
    'an absolute path in a sentence': `See ![Alt](${encoded}) here.`,
    'a path with ..': '![Alt](../../secret.png)',
    'an encoded path with ..': '![Alt](%2e%2e/%2e%2e/secret.png)',
    'a file: address': `![Alt](file://${encoded})`,
    'a file: address without slashes': `![Alt](<file:${secret}>)`,
    'a reference with an absolute path': `![Alt][s]\n\n[s]: <${secret}>`,
    'a reference with ..': '![Alt][s]\n\n[s]: ../../secret.png',
    'a reference with an encoded path with ..':
      '![Alt][s]\n\n[s]: %2e%2e/%2e%2e/secret.png',
    'a reference with the address on the next line': `![Alt][s]\n\n[s]:\n  <${secret}>`,
    'a reference with .. on the next line, in a quote':
      '> ![Alt][s]\n>\n> [s]:\n> ../../secret.png',
    'a reference defined in a list': '- ![Alt][s]\n\n  [s]: ../../secret.png',
    'a reference through a symlink':
      '![Alt][s]\n\n[s]: _files/linked/secret.png',
    'a path through a symlink': '![Alt](_files/linked/secret.png)',
    'a reference with a file: address': `![Alt]\n\n[alt]: file://${encoded}`,
    'a block of HTML': `<div>\n![Alt](<${secret}>)\n</div>`,
    'one a line break in another path adds': `![x](<_files/x%0A${secret}>)\n\n![Alt][s]\n\n[s]: <${secret}>`,
    'one a line break in a reference adds': `![x][p] ![Alt][s]\n\n[p]: <_files/x%0A${secret}>\n[s]: <${secret}>`,
    // Definitions the exporter does not read, so pandoc has the path as it is.
    'the path the exporter writes for another': `${INSIDE}\n\n![Alt][s]\n\n${unread('s', WRITTEN)}`,
    'that path with an escape': `${INSIDE}\n\n![Alt][s]\n\n${unread('s', WRITTEN.replace('plain', '%70lain'))}`,
    // The list has two lines for an image, so the break would make the part
    // before it a name for the part after it.
    'one a line break in another path names': `![x](<_files/x%0A${secret}>)\n\n![Alt][s]\n\n${unread('s', 'course/01-mod/_files/x')}`,
    'an <img> with an absolute path': `Text <img src="${secret}" alt="Alt"> on.`,
    'an <img> with a path with ..': `Text <img alt='Alt' src='../../secret.png'> on.`,
    'an <img> with an encoded path with ..': `Text <img alt=Alt src=%2e%2e/%2e%2e/secret.png> on.`,
    'an <img> with a file: address': `Text <img src="file://${encoded}" alt="Alt"/> on.`,
    'an <img> through a symlink': `Text <img src="_files/linked/secret.png" alt="Alt"> on.`,
    'an <img> with a line break in its path': `Text <img src="_files/x%0A${secret}" alt="Alt"> on.\n\n![][s]\n\n${unread('s', `<${secret}>`)}`,
    'an <img> with an entity for a line break': `Text <img src="_files/x&#10;${secret}" alt="Alt"> on.`,
    'an <img> in a block of HTML': `<p align="center">\n  <img src="${secret}" alt="Alt">\n</p>`,
    'an <img> that is a block': `<img src="../../secret.png" alt="Alt">`,
    'an <img> with the path the exporter writes for another': `${INSIDE}\n\nText <img src="/${WRITTEN}" alt="Alt"> on.`,
    'an <img> in a code span over two lines': `\`\`\n<img src="${secret}" alt="Alt">\n\`\``,
    'an image in the alt text of another': `![Alt ![x](<${secret}>)](<${secret}>)`,
  })) {
    it(`leaves out ${name}, and keeps its alt text`, () => {
      const all = typst(body);
      if (body.startsWith(INSIDE)) assert.match(all, EMBEDDED);
      const out = all.replace(EMBEDDED, '');
      assert.doesNotMatch(out, /image\(/);
      assert.doesNotMatch(out, /#link\(/);
      assert.match(out, /Alt/);
    });
  }

  describe('written as <img>', () => {
    const PLAIN = 'image\\("[^"]*/course/01-mod/_files/plain\\.png"';
    /** The alt text in Typst, where pandoc writes one. */
    const alt = (text) => (WRITES_ALT ? `, alt: "${text}"` : '');

    it('keeps one in a line of text, with its size and title', () => {
      const out = typst(
        'Text <img src="_files/plain.png" alt="A &quot;b&quot; [c]" width="30"> and ' +
          "<IMG\n title='T' height=50% src=./_files/plain.png /> on.\n\n[c]: /c",
      );
      assert.match(
        out,
        new RegExp(
          `Text\\s+#box\\(${PLAIN}, width: 0\\.3125in${alt('A \\\\"b\\\\" \\[c\\]')}\\)`,
        ),
      );
      assert.match(out, new RegExp(`${PLAIN}, height: 50(?:\\.0)?%\\)`));
    });

    it('keeps one that is a block or stands in one, as a figure', () => {
      for (const body of [
        '<img src="_files/plain.png" alt="A *b* > c">',
        '<p align="center">\n  <img alt="A *b* > c" src="_files/plain.png">\n</p>',
      ]) {
        const out = typst(body);
        assert.match(
          out,
          new RegExp(`#figure\\(${PLAIN}${alt('A \\*b\\* > c')}\\)`),
        );
        assert.match(plain(out), /caption: \[ A \*b\* > c \]/);
      }
    });

    it('keeps the size of one in a block, and only a size', () => {
      const out = typst(
        '<div><img src="_files/plain.png" width="50%" height="1pt); #x("></div>',
      );
      assert.match(out, new RegExp(`${PLAIN}, width: 50(?:\\.0)?%\\)`));
      assert.doesNotMatch(out, /#x|1pt/);
    });

    it('keeps one in the cell of a table and in a kept table', () => {
      const image = '<img src="_files/plain.png" alt="">';
      assert.match(typst(`| A |\n| - |\n| ${image} |`), new RegExp(PLAIN));
      assert.match(
        typst(`<table>\n<tr><td>${image}</td><td>B</td></tr>\n</table>`),
        new RegExp(`${PLAIN}[\\s\\S]*\\nB\\n`),
      );
    });

    it('is no image in code, in a comment or behind a backslash', () => {
      const tag = '<img src="_files/plain.png" alt="Alt">';
      const out = typst(
        `\`${tag}\`\n\n\`\`\`html\n${tag}\n\`\`\`\n\n<!-- ${tag} -->\n\n\\${tag}`,
      );
      assert.doesNotMatch(out, /image\(/);
      assert.equal(
        out.split('<img src="_files/plain.png" alt="Alt">').length,
        3,
      );
    });
  });

  it('looks under the folder of the page for the path the exporter writes', () => {
    for (const body of [
      `![Alt](${WRITTEN})`,
      `![Alt][s]\n\n[s]: ${WRITTEN}`,
      `![Alt][s]\n\n[s]: ${WRITTEN.replace('plain', '%70lain')}`,
      `> ![Alt][s]\n>\n> [s]: ${WRITTEN}`,
    ]) {
      const out = typst(`${INSIDE}\n\n${body}`).replace(EMBEDDED, '');
      assert.match(
        out,
        /image\("[^"]*\/course\/01-mod\/course\/01-mod\/_files/,
      );
    }
  });

  it('has none in the title of a page, which is text', () => {
    // As typed, which is what the website shows for it.
    const out = typst('Text.', `Title ![Alt](<${secret}>)`);
    assert.doesNotMatch(out, /image\(/);
    assert.ok(plain(out).includes(`= Title ![Alt](<${secret}>)`), out);
  });

  describe('in a Word document', () => {
    const LOGO = fs.readFileSync(
      path.join(__dirname, '../../export-styles/generic/logo.png'),
    );
    const SVG =
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';
    const deeper = path.join(courseDir, '02-mod', '01-sub', '_files');
    fs.mkdirSync(deeper, { recursive: true });
    fs.writeFileSync(
      path.join(files, 'same.png'),
      Buffer.from(PIXEL, 'base64'),
    );
    fs.writeFileSync(path.join(files, 'drawing.svg'), SVG);
    fs.writeFileSync(path.join(deeper, 'same.png'), LOGO);

    const item = (relativePath, rest) => ({
      type: 'item',
      canvasType: 'page',
      relativePath,
      file: path.posix.basename(relativePath),
      title: 'A Page',
      frontmatter: {},
      indent: 0,
      ...rest,
    });

    /** Every part of the document, and the names its images have in it. */
    function renderWord(items) {
      const images = new PageImages();
      const markdown = buildCombinedMarkdown(
        [{ moduleTitle: 'Mod', moduleFolder: '01-mod', items }],
        { regime: 'flat', title: 'Doc' },
        { courseDir, includedPaths: new Set(), images },
      );
      const parts = renderDocx(markdown, images);
      const xml = parts.get('word/document.xml').toString('utf8');
      return {
        parts,
        xml,
        names: [...xml.matchAll(/<pic:cNvPr descr="([^"]*)"/g)].map(
          ([, name]) => name,
        ),
      };
    }

    const everyKind = [
      item('01-mod/01-page.md', {
        rawMd: [
          '![Alone](_files/same.png "A title")',
          'In a line ![Inline](<_files/in 100%25 é.png>) and again ![Inline](<_files/in 100%25 é.png>).',
          '| Cell |\n| ---- |\n| ![In a table](./_files/same.png) |',
          '> [!NOTE]\n> ![In an alert](_files/drawing.svg)',
          '[![In a link](_files/same.png)](https://example.org)',
          '![Not there](_files/missing.png)',
          'As a tag <img src="_files/same.png" width="20"> in a line.',
          `![Outside](<${secret}>) and ![by reference][s]\n\n[s]: <${secret}>`,
        ].join('\n\n'),
      }),
      item('02-mod/01-sub/01-page.md', { rawMd: '![Deeper](_files/same.png)' }),
      item('02-mod/01-sub/02-image.md', {
        canvasType: 'file',
        frontmatter: { file_ref: '_files/same.png' },
      }),
    ];

    it('carries its path in the project and no folder of the machine', () => {
      const { parts, xml, names } = renderWord(everyKind);
      assert.deepEqual(names, [
        'course/01-mod/_files/same.png',
        'course/01-mod/_files/in 100% é.png',
        'course/01-mod/_files/in 100% é.png',
        'course/01-mod/_files/same.png',
        'course/01-mod/_files/drawing.svg',
        'course/01-mod/_files/same.png',
        'course/01-mod/_files/same.png',
        'course/02-mod/01-sub/_files/same.png',
        'course/02-mod/01-sub/_files/same.png',
      ]);
      // The alt text is another attribute, and the image's own.
      assert.match(xml, /<wp:docPr descr="Alone" title="A title"/);
      for (const [name, data] of parts) {
        const found = machinePath(data, [root, os.homedir(), 'cw-pandoc-']);
        assert.equal(found, null, name);
      }
    });

    it('has the type of its contents for an image without an extension', () => {
      // Pandoc takes the type from the extension. Without one it had
      // `application/octet-stream` and the name `rId9.so`.
      const kinds = [
        ['png', 'image/png', Buffer.from(PIXEL, 'base64')],
        ['jpg', 'image/jpeg', Buffer.from('ffd8ffe000104a46494600', 'hex')],
        ['gif', 'image/gif', Buffer.from(`GIF89a${'\0'.repeat(8)}`)],
        ['bmp', 'image/bmp', Buffer.from(`BM${'\0'.repeat(60)}`)],
        ['tiff', 'image/tiff', Buffer.from('49492a0008000000', 'hex')],
        ['webp', 'image/webp', Buffer.from('RIFF\0\0\0\0WEBPVP8 ')],
        ['svg', 'image/svg+xml', Buffer.from(`<?xml version="1.0"?>\n${SVG}`)],
      ];
      for (const [extension, type, contents] of kinds) {
        const file = path.join(files, `photo-of-${extension}`);
        fs.writeFileSync(file, contents);
        const { parts, names } = renderWord([
          item('01-mod/01-page.md', {
            rawMd: `![No extension](_files/photo-of-${extension})`,
          }),
        ]);
        assert.deepEqual(names, [`course/01-mod/_files/photo-of-${extension}`]);
        const [name] = [...parts].find(([, data]) => data.equals(contents));
        assert.match(name, /^word\/media\//);
        assert.equal(path.extname(name), `.${extension}`);
        const types = parts.get('[Content_Types].xml').toString('utf8');
        assert.ok(
          types.includes(`PartName="/${name}" ContentType="${type}"`) ||
            types.includes(`Extension="${extension}" ContentType="${type}"`),
          `${name}: ${types}`,
        );
      }
    });

    it('keeps a file of no kind it knows', () => {
      fs.writeFileSync(path.join(files, 'riddle'), 'What am I?');
      const { parts } = renderWord([
        item('01-mod/01-page.md', { rawMd: '![Riddle](_files/riddle)' }),
      ]);
      const types = parts.get('[Content_Types].xml').toString('utf8');
      assert.doesNotMatch(types, /ContentType=""/);
    });

    /**
     * Each picture of the document: its name and the files it embeds, which for
     * an SVG are the PNG of it, for a Word that reads none, and the SVG itself.
     */
    function pictures({ parts, xml }) {
      const rels = parts.get('word/_rels/document.xml.rels').toString('utf8');
      const file = (id) => {
        const rel = rels
          .match(/<Relationship [^>]*>/g)
          .find((tag) => tag.includes(`Id="${id}"`));
        return parts.get(`word/${/Target="([^"]+)"/.exec(rel)[1]}`);
      };
      return [
        ...xml.matchAll(/<pic:cNvPr descr="([^"]*)"[\s\S]*?<\/pic:pic>/g),
      ].map(([picture, name]) => ({
        name,
        files: [...picture.matchAll(/r:embed="([^"]+)"/g)].map(([, id]) =>
          file(id),
        ),
      }));
    }

    it('is the file it names, with one of the same name elsewhere', () => {
      const embedded = pictures(renderWord(everyKind));
      assert.equal(embedded.length, 9);
      for (const { name, files: own } of embedded) {
        const file = path.join(root, ...name.split('/'));
        assert.deepEqual(own.at(-1), fs.readFileSync(file), name);
      }
    });

    it(
      'is the file of the author beside an SVG whose name it begins with',
      { skip: NO_RSVG },
      () => {
        // The name pandoc gives its own rendering of drawing.svg.
        const png = path.join(files, 'drawing.svg.png');
        fs.writeFileSync(png, LOGO);
        for (const rawMd of [
          '![SVG](_files/drawing.svg)\n\n![PNG](_files/drawing.svg.png)',
          '![PNG](_files/drawing.svg.png)\n\n![SVG](_files/drawing.svg)',
        ]) {
          const embedded = pictures(
            renderWord([item('01-mod/01-page.md', { rawMd })]),
          );
          const svg = embedded.find(({ files: own }) => own.length === 2);
          const other = embedded.find(({ files: own }) => own.length === 1);
          assert.ok(other?.files[0].equals(LOGO), 'the PNG of the author');
          assert.equal(other.name, 'course/01-mod/_files/drawing.svg.png');
          assert.equal(svg?.files[1].toString('utf8'), SVG);
          const [rendering] = svg.files;
          assert.equal(rendering.toString('latin1', 1, 4), 'PNG');
          assert.ok(!rendering.equals(LOGO));
          assert.match(svg.name, /^course\/01-mod\/_files\/drawing\.svg/);
        }
      },
    );

    it('is what its own address holds, beside an SVG whose address it begins with', () => {
      // Stands in for the host: pandoc asks for no address it has already.
      const host = 'https://example.org/a.svg';
      const answers = {
        '': 'drawing.svg',
        '.png': 'same.png',
        '?1': 'logo.png',
      };
      fs.writeFileSync(path.join(files, 'logo.png'), LOGO);
      const posix = (file) => JSON.stringify(file.split(path.sep).join('/'));
      const filter = path.join(root, 'host.lua');
      // The bytes are written into the filter. Lua opens a file by the name in
      // the code page of the machine, so on Windows it finds none under a
      // folder with an accent, which is where these are.
      const literal = (file) =>
        [...fs.readFileSync(file)]
          .map((byte) => `\\${String(byte).padStart(3, '0')}`)
          .join('');
      const inserts = Object.entries(answers).map(([end, name]) => {
        const type = name.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
        const bytes = literal(path.join(files, name));
        return `\n  pandoc.mediabag.insert("${host}${end}", "${type}", "${bytes}")`;
      });
      fs.writeFileSync(filter, `function Pandoc()${inserts.join('')}\nend\n`);
      for (const order of [
        ['', '.png', '?1'],
        ['?1', '.png', ''],
      ]) {
        const images = new PageImages();
        const body = order.map((end) => `![A${end}](${host}${end})`);
        const parts = renderDocx(
          combined(body.join('\n\n'), { courseDir, images }),
          images,
          `filters: [${posix(filter)}]\n`,
        );
        const xml = parts.get('word/document.xml').toString('utf8');
        const embedded = pictures({ parts, xml });
        assert.equal(embedded.length, 3);
        order.forEach((end, i) => {
          // The PNG at the second address stood in for the SVG at the first.
          const own = fs.readFileSync(path.join(files, answers[end]));
          assert.deepEqual(embedded[i].files.at(-1), own, `${order}: ${end}`);
          // Beside the SVG, the PNG made of it where there is a program to
          // make one, and never the picture at another address.
          for (const beside of embedded[i].files.slice(0, -1)) {
            assert.equal(end, '', `${order}: ${end}`);
            assert.equal(beside.toString('latin1', 1, 4), 'PNG');
            assert.ok(!beside.equals(LOGO), `${order}: the logo`);
            assert.ok(
              !beside.equals(fs.readFileSync(path.join(files, 'same.png'))),
              `${order}: the PNG at the second address`,
            );
          }
        });
      }
    });

    it(
      'has a PNG beside a drawing from the web, as beside one of the course',
      { skip: NO_RSVG },
      () => {
        // Pandoc keeps its own rendering of such a drawing where its Word
        // writer does not look, so a Word that shows no SVG had nothing to show.
        const drawing = (width) =>
          `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="8"/>`;
        const address = (width) =>
          `data:image/svg+xml;base64,${Buffer.from(drawing(width)).toString('base64')}`;
        const images = new PageImages();
        const body = [8, 16, 8].map((width) => `![Alt](${address(width)})`);
        const parts = renderDocx(
          combined(body.join('\n\n'), { courseDir, images }),
          images,
        );
        const xml = parts.get('word/document.xml').toString('utf8');
        const embedded = pictures({ parts, xml });
        assert.equal(embedded.length, 3);
        const widthOf = (png) => png.readUInt32BE(16);
        [8, 16, 8].forEach((width, i) => {
          const [png, svg, ...more] = embedded[i].files;
          assert.deepEqual(more, []);
          assert.equal(svg?.toString('utf8'), drawing(width));
          assert.equal(png.toString('latin1', 1, 4), 'PNG');
          // Its own, and not that of the other drawing.
          assert.equal(widthOf(png), width);
        });
      },
    );

    it(
      'keeps a drawing from the web whose address is that of another with .png behind it',
      { skip: NO_RSVG },
      () => {
        // Pandoc keeps the PNG it makes of a drawing under the name of the
        // drawing with `.png` behind it, and a drawing can be at such a name.
        const drawing = (width) =>
          `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="8"/>`;
        const host = 'https://example.org/a.svg';
        const widths = { '': 8, '.png': 16 };
        // Stands in for the host: pandoc asks for no address it has already.
        const filter = path.join(root, 'two-drawings.lua');
        const inserts = Object.entries(widths).map(
          ([end, width]) =>
            `  pandoc.mediabag.insert("${host}${end}", "image/svg+xml", [[${drawing(width)}]])`,
        );
        fs.writeFileSync(
          filter,
          `function Pandoc()\n${inserts.join('\n')}\nend\n`,
        );
        for (const order of [
          ['', '.png'],
          ['.png', ''],
        ]) {
          const images = new PageImages();
          const body = order.map((end) => `![A](${host}${end})`);
          const parts = renderDocx(
            combined(body.join('\n\n'), { courseDir, images }),
            images,
            `filters: [${JSON.stringify(filter.split(path.sep).join('/'))}]\n`,
          );
          const xml = parts.get('word/document.xml').toString('utf8');
          const embedded = pictures({ parts, xml });
          assert.equal(embedded.length, 2);
          order.forEach((end, i) => {
            const [png, svg, ...more] = embedded[i].files;
            assert.deepEqual(more, [], `${order}: ${end}`);
            assert.equal(svg?.toString('utf8'), drawing(widths[end]));
            assert.equal(png.toString('latin1', 1, 4), 'PNG');
            assert.equal(png.readUInt32BE(16), widths[end], `${order}: ${end}`);
          });
        }
      },
    );
  });
});

describe(
  'a page cannot hand code or a file to the writers',
  { skip: NO_PANDOC },
  () => {
    // A file outside the project, whose text must never show.
    const dir = tempDir('cw-outside-');
    const secret = path.join(dir, 'secret.txt').split(path.sep).join('/');
    fs.writeFileSync(secret, 'LEAKED');

    const read = `read("${secret}")`;
    const entity = read.replace(/"/g, '&quot;');
    const attempts = {
      'a raw Typst block': `\`\`\`{=typst}\n#${read}\n\`\`\``,
      'a raw Typst span': `\`#${read}\`{=typst}`,
      'a raw OpenXML block': '```{=openxml}\n<w:p><w:r/></w:p>\n```',
      'a Typst property on a div': `::: {.alert .note typst:fill="${entity}"}\nBody\n:::`,
      'a Typst text property on a div': `::: {typst:text:fill="${entity}"}\nBody\n:::`,
      'a Typst property on HTML': `<div typst:fill='${read}'>\n\nBody\n\n</div>`,
      'Typst code in the text': `#${read} and #include "${secret}"`,
      'Typst code in a link': `[a](<x"\\)#${read}>)`,
      'Typst code in the attributes of a link card': `::: {.link-card title="a&quot;)#${entity}" url="b"}\n:::`,
      'raw TeX': `\\input{${secret}}\n\n\\include{${secret}}`,
      'a metadata block in the page': `Text.\n\n---\nheader-includes: '#${read}'\ntemplate: ${secret}\n---\n\nMore.`,
    };

    for (const [name, body] of Object.entries(attempts)) {
      it(`${name}, in the PDF`, () => {
        const typst = render(body);
        assert.doesNotMatch(typst, /LEAKED/);
        // Whatever is left of the call sits in a string, in raw text or
        // behind an escape, where Typst does not run it.
        const code = typst
          .replace(/^(`{3,})[\s\S]*?^\1$/gm, '')
          .replace(/`[^`]*`/g, '')
          .replace(/"(?:\\.|[^"\\])*"/g, '""')
          .replace(/\\./g, '');
        assert.doesNotMatch(code, /#?\b(?:read|include)\b\s*\(?""/);
        assert.doesNotMatch(code, /#(?:read|include)/);
        assert.doesNotMatch(code, /fill:/);
      });

      it(`${name}, in the Word document`, () => {
        const xml = render(body, 'docx');
        assert.doesNotMatch(xml, /LEAKED/);
        assert.doesNotMatch(xml, /<w:p><w:r\/><\/w:p>/);
      });
    }
  },
);

describe("the exporter's mark on an image path", { skip: NO_PANDOC }, () => {
  const root = tempDir('cw-mark-');
  const courseDir = path.join(root, 'course');
  const files = path.join(courseDir, '01-mod', '_files');
  fs.mkdirSync(files, { recursive: true });
  fs.writeFileSync(
    path.join(files, 'plain.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  );

  // Code, whose addresses are not touched: also a fence right under a note,
  // and one under a label without an address, which the exporter once took
  // for text and wrote a path into.
  const body = [
    'Shown: ![shown](_files/plain.png)',
    '',
    '    ![indented](_files/plain.png)',
    '',
    '- An item',
    '',
    '      ![in a list](_files/plain.png)',
    '',
    '> ```',
    '> ![in a quote](_files/plain.png)',
    '> ```',
    '',
    // A link, which the exporter took for the image it is without the `\`.
    'A link \\![to a file](_files/plain.png) too.[^1]',
    '',
    '[^1]: A note.',
    '    ~~~',
    '    ![in a note](_files/plain.png)',
    '    ~~~',
    '',
    '[^2]: Another.',
    '[later]:',
    '~~~',
    '![under a label](_files/plain.png)',
    '~~~',
  ].join('\n');

  /** The page as the exporter hands it to pandoc, its images in `images`. */
  const assembled = (images) =>
    buildCombinedMarkdown(
      [
        {
          moduleTitle: 'Mod',
          moduleFolder: '01-mod',
          items: [
            {
              type: 'item',
              canvasType: 'page',
              relativePath: '01-mod/01-page.md',
              file: '01-page.md',
              title: 'A Page',
              frontmatter: {},
              rawMd: `---\ntitle: A Page\n---\n\n${body}\n`,
              indent: 0,
            },
          ],
        },
      ],
      { regime: 'flat', title: 'Doc' },
      { courseDir, includedPaths: new Set(), images },
    );

  it('is in no part of a document, whatever keeps the path from being an image', () => {
    for (const format of ['pdf', 'docx']) {
      const images = new PageImages();
      // With a marked path in code, as the exporter writes one wherever it
      // takes for text what pandoc reads as code. Written here: each place
      // where the two were known to differ has been mended since.
      const inCode = `![marked](<${images.mark}course/01-mod/_files/plain.png>)`;
      const markdown = `${assembled(images)}\n\n~~~\n${inCode}\n~~~\n`;
      assert.ok(markdown.includes(images.mark), 'the page has the mark');
      const parts =
        format === 'pdf'
          ? [renderMarkdown(markdown, 'pdf', images)]
          : [...renderDocx(markdown, images).values()].map((part) =>
              part.toString('latin1'),
            );
      for (const part of parts) {
        assert.ok(!part.includes(images.mark.slice(0, -1)), format);
      }
      const text = format === 'pdf' ? parts[0] : wordText(parts.join(''));
      for (const name of [
        'indented',
        'in a list',
        'in a quote',
        'in a note',
        'under a label',
      ]) {
        assert.ok(
          text.includes(`![${name}](_files/plain.png)`),
          `${format}: ${name}`,
        );
      }
      assert.ok(
        text.includes('![marked](<course/01-mod/_files/plain.png>)'),
        `${format}: ${text}`,
      );
    }
  });
});
