const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  extractFileReferences,
  resolveCanvasLink,
  resolveRelativeLink,
} = require('../../lib/convert/link-resolver');
const {
  buildRenameMap,
  relinkFileRef,
  relinkHref,
} = require('../../lib/convert/relink');
const {
  rewriteCrossLinks,
  rewriteImagePaths,
} = require('../../lib/export/preprocess');
const { buildFileResolver } = require('../../lib/sync/canvas-write');
const { createPullFileResolver } = require('../../lib/sync/local-write');

/**
 * An address is read as the file it names by everything that resolves one, the
 * way the site build does (C-38 of the engine review): `%20` is a space, and
 * what follows a `?` or a `#` is no part of the name.
 */

const PAGE = '01-a/01-one.md';
const FILES = {
  '_files/plan.pdf': '01-a/_files/plan.pdf',
  '_files/my%20plan.pdf': '01-a/_files/my plan.pdf',
  '_files/caf%C3%A9.pdf': '01-a/_files/café.pdf',
  '_files/plan.pdf?download=1': '01-a/_files/plan.pdf',
  '_files/plan.pdf?a=1#page=3': '01-a/_files/plan.pdf',
  '_files/plan.pdf#page=3': '01-a/_files/plan.pdf',
  '_files/C%23%20intro.pdf': '01-a/_files/C# intro.pdf',
  '../_files/a%3Fb.pdf': '_files/a?b.pdf',
  '_files/50%25.pdf': '01-a/_files/50%.pdf',
  // Not valid, so it is what it says.
  '_files/50%.pdf': '01-a/_files/50%.pdf',
};
const PAGES = {
  '02-two.md': '01-a/02-two.md',
  '02-my%20two.md': '01-a/02-my two.md',
  '02-two.md?x=1#part': '01-a/02-two.md',
  '../02-b/01-c.md#part': '02-b/01-c.md',
  '02-50%.md': '01-a/02-50%.md',
};

for (const [address, file] of Object.entries(FILES)) {
  describe(`${address} is ${file}`, () => {
    it('to what looks for the files of a page', () => {
      for (const text of [
        `[x](${address})`,
        `![x](${address} "Title")`,
        `<a href="${address}">x</a>`,
        `<img src='${address}'>`,
      ]) {
        assert.deepEqual(extractFileReferences(text, PAGE), [file], text);
      }
    });

    it('to a push, which keeps the place in the file, and back', () => {
      const state = { files: { [file]: { canvas_url: '/courses/4/files/7' } } };
      const place = address.includes('#') ? '#page=3' : '';
      const url = buildFileResolver(PAGE, state)(address);
      assert.equal(url, `/courses/4/files/7${place}`);

      const map = new Map([['/courses/4/files/7/preview', file]]);
      const back = createPullFileResolver(4, PAGE, map)(url);
      assert.deepEqual(extractFileReferences(`[x](${back})`, PAGE), [file]);
      assert.ok(back.endsWith(place));
    });

    it('to an export that shows it as an image', () => {
      const courseDir = path.join(os.tmpdir(), 'no-such-course');
      const images = new Map();
      rewriteImagePaths(`![x](${address})`, PAGE, courseDir, images);
      assert.deepEqual([...images.keys()], [`course/${file}`]);
    });
  });
}

for (const [address, file] of Object.entries(PAGES)) {
  describe(`${address} is ${file}`, () => {
    const place = address.includes('#') ? '#part' : '';

    it('to a push, and back', () => {
      const map = new Map([[file, { canvasType: 'page', canvasId: 'x' }]]);
      const { resolved } = resolveRelativeLink(address, PAGE, map, 4);
      assert.equal(resolved, `/courses/4/pages/x${place}`);
      const reverse = new Map([['/courses/4/pages/x', file]]);
      const back = resolveCanvasLink(resolved, PAGE, reverse);
      assert.deepEqual(
        resolveRelativeLink(back, PAGE, map, 4).resolved,
        resolved,
      );
    });

    it('to an export', () => {
      const ctx = { includedPaths: new Set([file]), anchorFor: () => 'sec' };
      for (const text of [`[x](${address})`, `[x](<${address}> "Title")`]) {
        assert.equal(rewriteCrossLinks(text, PAGE, ctx), '[x](#sec)', text);
      }
    });
  });
}

describe('a rename', () => {
  const { lookup } = buildRenameMap([
    [
      { from: '01-a/02-C# x.md', to: '01-a/03-C# y.md' },
      { from: '01-a/02-two.md', to: '01-a/03-50% off.md' },
      { from: '01-a/_files/50%.pdf', to: '01-a/_files/a#b.pdf' },
      { from: '01-a/_files/a%20b.pdf', to: '01-a/_files/new.pdf' },
    ],
  ]);
  const relink = (href) => relinkHref(href, '01-a', '01-a', lookup);

  it('is followed by an address with an escaped sign in it', () => {
    assert.equal(relink('02-C%23%20x.md#part'), '03-C%23%20y.md#part');
  });

  it('gives an address that names the new file', () => {
    assert.equal(relink('02-two.md?x=1'), '03-50%25 off.md?x=1');
  });

  it('reads a file_ref as the path it is', () => {
    for (const [ref, now] of [
      ['_files/50%.pdf', '_files/a#b.pdf'],
      ['_files/a%20b.pdf', '_files/new.pdf'],
    ]) {
      assert.equal(relinkFileRef({ file_ref: ref }, PAGE, PAGE, lookup), now);
    }
  });
});

describe('an address that is not valid', () => {
  it('stops nothing', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-address-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const text = '[x](50%.md) [y](%E0%A4%A.pdf) ![z](%zz.png)';
    assert.doesNotThrow(() => {
      extractFileReferences(text, PAGE);
      rewriteImagePaths(text, PAGE, dir);
      relinkHref('50%.md', '01-a', '02-b', (p) => p);
    });
  });
});
