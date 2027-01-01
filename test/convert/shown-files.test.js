const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { filesShownOn } = require('../../lib/convert/shown-files');

describe('filesShownOn, on the address of a definition', () => {
  // Read as `r&amp;d.png` it was a file nobody showed, and a prune deleted it.
  for (const written of ['_files/r&amp;d.png', '<_files/r&#38;d.png>']) {
    it(`reads ${written} as the file it names`, () => {
      assert.deepEqual(
        filesShownOn(`![plan][p]\n\n[p]: ${written}\n`, '01-a/01-one.md'),
        ['01-a/_files/r&d.png'],
      );
    });
  }
});
