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

describe('filesShownOn, on an address with a named character reference', () => {
  const at = '_files/caf&eacute;.png';
  for (const body of [
    `![plan](${at})`,
    `[plan](${at})`,
    `![plan][p]\n\n[p]: ${at}`,
    `<img src="${at}">`,
    `<a href='${at}'>plan</a>`,
    `<video src="${at}"></video>`,
  ]) {
    it(`reads the file in ${body.replace(/\n+/g, ' ')}`, () => {
      assert.deepEqual(filesShownOn(`${body}\n`, '01-a/01-one.md'), [
        '01-a/_files/café.png',
      ]);
    });
  }
});
