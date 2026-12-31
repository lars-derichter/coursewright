const { before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { markdownToHtml } = require('../../lib/convert/markdown-to-html');
const { alertsToDivs } = require('../../lib/export/preprocess');
const remarkGfmAlerts = require('../../src/plugins/remark-gfm-alerts');

/**
 * Which markers start an alert, asked of the three readers of them: the
 * website's plugin, the Canvas converter and the export. Each answers with the
 * kind of the alert, or null for a quote.
 */

const STARTER = path.join(__dirname, '..', '..', 'starter');

let parser;
before(async () => {
  const { unified } = await import('unified');
  const { default: remarkParse } = await import('remark-parse');
  parser = unified().use(remarkParse);
});

const kindIn = (text) => /\balert[ -].*?\balert-(\w+)/.exec(text)?.[1] ?? null;

const READERS = {
  website(md) {
    const tree = parser.parse(md);
    remarkGfmAlerts({ projectDir: STARTER })(tree, { value: md });
    return kindIn(JSON.stringify(tree));
  },
  Canvas: (md) => kindIn(markdownToHtml(md)),
  export: (md) => /^::: \{\.alert \.(\w+)/.exec(alertsToDivs(md))?.[1] ?? null,
};

const QUOTES = [
  '> [!note]\n> Text.',
  '> [!Note]\n> Text.',
  '> [!note] Text.',
  '> [!attention]\n> Text.',
  '> [!check]\n> Text.',
  '> [!HINT]\n> Text.',
  '> [!HINT] Text.',
  // The name of a property that every object has.
  '> [!constructor]\n> Text.',
  // A backslash makes text of a bracket, and so of the marker.
  '> \\[!NOTE]\n> Text.',
  '> [!NOTE\\]\n> Text.',
  '> &#91;!NOTE]\n> Text.',
];

const ALERTS = {
  '> [!NOTE]\n> Text.': 'note',
  '> [!NOTE] Text.': 'note',
  '> [!NOTE] Text\n> and more.': 'note',
  '> [!NOTE]Text.': 'note',
  '> [!NOTE]\n>\n> Text.': 'note',
  '> [!NOTE]': 'note',
  '> [!ATTENTION]\n> Text.': 'caution',
  '> [!CHECK]\n> Text.': 'check',
};

for (const [name, kindOf] of Object.entries(READERS)) {
  describe(`the ${name} and the marker of an alert`, () => {
    for (const md of QUOTES) {
      it(`reads ${JSON.stringify(md)} as a quote`, () => {
        assert.equal(kindOf(md), null);
      });
    }
    for (const [md, kind] of Object.entries(ALERTS)) {
      it(`reads ${JSON.stringify(md)} as an alert`, () => {
        assert.equal(kindOf(md), kind);
      });
    }
  });
}

describe('an export of a quote that is no alert', () => {
  it('keeps the marker as text, with every line of the quote', () => {
    for (const md of QUOTES) assert.equal(alertsToDivs(md), md);
  });
});

/**
 * Forms no page has, in which the three differ and are left to: a link or a
 * definition made of the marker. docs/limitations.md says so.
 */
describe('a marker with a link or a definition made of it', () => {
  for (const [md, website, canvas, exported] of [
    ['> [!NOTE](page.md)\n> Text.', null, 'note', 'note'],
    ['> [!NOTE][a]\n> Text.\n\n[a]: page.md', null, 'note', 'note'],
    ['> [!NOTE]: word\n> Text.', null, null, 'note'],
    ['> [!NOTE]: two words\n> Text.', 'note', 'note', 'note'],
  ]) {
    it(`is read by each in its own way: ${JSON.stringify(md)}`, () => {
      assert.deepEqual(
        [READERS.website(md), READERS.Canvas(md), READERS.export(md)],
        [website, canvas, exported],
      );
    });
  }
});
