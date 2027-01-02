const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { buildReport } = require('../../../cli/canvas/report');

/**
 * What a run says under the files it left locked with a file item on them, for
 * one file and for several: each file has an item of its own on it, so the
 * sentence that says what became of "the file item" speaks of as many.
 */

const nothing = {
  actions: [],
  orphans: { canvas: [], local: [] },
  pending: { renames: [], outside: [] },
};
const file = (n, more) => ({
  ref: `01-a/_files/${n}.docx`,
  fileId: 7000 + n,
  pages: [],
  closes: `01-a/0${n}-item.md`,
  ...more,
});
const said = (options) => buildReport(nothing, options).join('\n');

describe('the sentence under files that a run sent elsewhere and locked', () => {
  const two = [1, 2].map((n) => file(n, { forContents: true }));

  it('speaks of one file item under one file', () => {
    const out = said({ leftLocked: two.slice(0, 1) });
    assert.match(out, /Somebody had locked this file in Canvas\./);
    assert.match(
      out,
      /So the file item is unpublished on Canvas, whatever it says here\./,
    );
  });

  it('speaks of the file items under two', () => {
    const out = said({ leftLocked: two });
    assert.match(out, /Somebody had locked these files in Canvas\./);
    assert.match(
      out,
      /So the file items are unpublished on Canvas, whatever they say here\. If students should have them, publish them/,
    );
  });

  it('and of what would be, in a preview', () => {
    const out = said({ wouldLeaveLocked: two });
    assert.match(
      out,
      /So the file items would be unpublished on Canvas, and a `sync` writes that here\./,
    );
  });

  it('and after a sync that wrote it here', () => {
    const marked = two.map((each) => ({ ...each, marked: true }));
    assert.match(
      said({ leftLocked: marked }),
      /So the file items are unpublished on Canvas, and here as well\./,
    );
  });
});

describe('the sentence under files that were locked before the run', () => {
  const two = [1, 2].map((n) => file(n));

  it('speaks of one file item under one file', () => {
    const out = said({ leftLocked: two.slice(0, 1) });
    assert.match(
      out,
      /So the file item is unpublished on Canvas, whatever it says here\./,
    );
    assert.match(
      said({ wouldLeaveLocked: two.slice(0, 1) }),
      /So the file item would be unpublished on Canvas, and a `sync`/,
    );
  });

  it('speaks of the file items under two', () => {
    assert.match(
      said({ leftLocked: two }),
      /They were locked before this run[^]*So the file items are unpublished on Canvas, whatever they say here\./,
    );
    assert.match(
      said({ leftLocked: two.map((each) => ({ ...each, marked: true })) }),
      /So the file items are unpublished on Canvas, and here as well\./,
    );
  });

  it('and of what would be, in a preview', () => {
    assert.match(
      said({ wouldLeaveLocked: two }),
      /The run would leave them locked[^]*So the file items would be unpublished on Canvas, and a `sync` writes that here\./,
    );
  });
});

describe('the sentence under files that an unpublished file item closed', () => {
  for (const [what, more] of [
    ['that is on them still', { closers: ['01-a/09-closer.md'] }],
    ['that the run took off', { closerOff: 'came' }],
  ]) {
    const two = [1, 2].map((n) => file(n, more));

    it(`speaks of one file item under one file ${what}`, () => {
      assert.match(
        said({ leftLocked: two.slice(0, 1) }),
        /So the file item is unpublished on Canvas, whatever it says here\./,
      );
    });

    it(`speaks of the file items under two ${what}`, () => {
      assert.match(
        said({ leftLocked: two }),
        /So the file items are unpublished on Canvas, whatever they say here\. If students should have them, let a `sync` write `published: false` here and publish the file items again/,
      );
      assert.match(
        said({ leftLocked: two.map((each) => ({ ...each, marked: true })) }),
        /So the file items are unpublished on Canvas, and say `published: false` here now\. If students should have them, publish the file items again/,
      );
      assert.match(
        said({ wouldLeaveLocked: two }),
        /So the file items would be unpublished on Canvas, whatever they say here\./,
      );
    });
  }
});
