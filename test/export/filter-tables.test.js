const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

// Runs the shipped filter through pandoc itself, as an export does, so it skips
// wherever pandoc is missing; see test/helpers/pandoc.js.
const { NO_PANDOC, renderMarkdown } = require('../helpers/pandoc');

describe('filter.lua tables', { skip: NO_PANDOC }, () => {
  // Wider than 72 characters, so pandoc reads relative widths off the dashes.
  const wide = [
    '| Kaart                                                   | Les | Wanneer                 |',
    '| ------------------------------------------------------- | --- | ----------------------- |',
    '| [String](../03-les1-de-slaapkamer/04-syntaxkaart-string.md) | 1   | Je werkt met tekst. |',
    '',
  ].join('\n');

  it('sizes columns to their content instead of the separator dashes', () => {
    const out = renderMarkdown(wide);
    assert.match(out, /columns: 3,/);
    assert.doesNotMatch(out, /columns: \(/);
  });

  it('left-aligns a column the markdown leaves unaligned', () => {
    assert.match(renderMarkdown(wide), /align: \(left,left,left,\)/);
  });

  it('keeps an alignment the markdown sets explicitly', () => {
    const md = '| a | b | c |\n|:-:|--:|---|\n| 1 | 2 | 3 |\n';
    assert.match(renderMarkdown(md), /align: \(center,right,left,\)/);
  });
});
