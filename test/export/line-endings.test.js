const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { renderItem } = require('../../lib/export/assemble');
const { renderPlainItem } = require('../../lib/export/plain-markdown');

/**
 * One page per preprocessing step that works on lines, read from a file whose
 * bytes have CRLF line endings, with a byte order mark and without. Each has to
 * give what the same page gives with LF, and that has to be what `gives` says,
 * so that no case passes because the step did nothing in either form.
 *
 * `test/line-endings.test.js` holds the whole starter to the same.
 */
const COMBINED = [
  ['frontmatter', 'Text.', /^## Page \{#[^}]+\}\n\nText\.$/],
  ['a heading, shifted', '## Section\n\nText.', /^### Section$/m],
  ['a heading of a code span, shifted', '## `void`', /^### `void`$/m],
  [
    'a # line in a fence, left alone',
    '```bash\n# a comment\n```\n\n## After',
    /```bash\n# a comment\n```\n\n### After$/,
  ],
  [
    'an alert with text on its marker line',
    '> [!NOTE] Text here\n> and here.',
    /^::: \{\.alert \.note\}\nText here\nand here\.\n:::$/m,
  ],
  [
    'an alert with paragraphs',
    '> [!TIP]\n>\n> One.\n>\n> Two.\n\nAfter.',
    /^::: \{\.alert \.tip\}\nOne\.\n\nTwo\.\n:::\n\nAfter\.$/m,
  ],
  [
    'an image with its title on the next line',
    '![Alt](pic.png\n"Title")',
    /^!\[Alt\]\(<[^>]+pic\.png> "Title"\)$/m,
  ],
  [
    'a bracket that is no image because a blank line cuts it',
    '![open\n\n](../../../x.png)',
    /!\[open\n\n\]/,
  ],
  [
    'a link out of the export, with its note',
    'See [Other](02-other.md).\n\nLast.',
    /^See Other\[\^online:([^\]]+)\]\.\n\nLast\.\n\n\[\^online:\1\]: Online: \1$/m,
  ],
];

const PLAIN = [
  ['frontmatter', 'Text.', /^## Page\n\nText\.$/],
  ['a heading, shifted', '## Section\n\nText.', /^### Section$/m],
  [
    'a comment on lines of its own',
    'One.\n\n<!-- TODO\nmake an image -->\n\nTwo.',
    /One\.\n\nTwo\.$/,
  ],
  ['an image without a text', 'One.\n\n![](a.png)\n\nTwo.', /One\.\n\nTwo\.$/],
  ['an image with a text', 'One.\n\n![Alt](a.png)\n\nTwo.', /\n\n\*Alt\*\n\n/],
  ['a local link', '[Other](02-other.md)\nnext', /^Other\nnext$/m],
];

describe('an export of a page with CRLF line endings', () => {
  let courseDir;
  const relativePath = '01-mod/01-page.md';

  before(() => {
    courseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-crlf-'));
    fs.mkdirSync(path.join(courseDir, '01-mod'));
  });
  after(() => fs.rmSync(courseDir, { recursive: true, force: true }));

  /** The page as an item of a course export, from the bytes `form` gives. */
  function render(flavour, body, form) {
    const text = form(`---\ntitle: Page\n---\n\n${body}\n`);
    fs.writeFileSync(path.join(courseDir, relativePath), text);
    const item = {
      type: 'item',
      canvasType: 'page',
      relativePath,
      title: 'Page',
      frontmatter: {},
    };
    return flavour(item, 2, 1, {
      courseDir,
      includedPaths: new Set([relativePath]),
      anchorFor: (p) => p,
      linkMap: new Map([
        ['01-mod/02-other.md', { canvasType: 'page', canvasId: 'other' }],
      ]),
      courseId: 42,
    });
  }

  const lf = (text) => text;
  const forms = {
    CRLF: (text) => text.replace(/\n/g, '\r\n'),
    'CRLF and a byte order mark': (text) =>
      `\uFEFF${text.replace(/\n/g, '\r\n')}`,
  };

  for (const [name, flavour, cases] of [
    ['PDF and Word', renderItem, COMBINED],
    ['markdown', renderPlainItem, PLAIN],
  ]) {
    for (const [what, body, gives] of cases) {
      it(`${name}: ${what}`, () => {
        const expected = render(flavour, body, lf);
        assert.match(expected, gives);
        for (const [form, rewrite] of Object.entries(forms)) {
          assert.equal(render(flavour, body, rewrite), expected, form);
        }
      });
    }
  }
});
