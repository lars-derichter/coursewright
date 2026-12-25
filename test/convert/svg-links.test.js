const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { linkedPicture, machinePath } = require('../../lib/convert/svg-links');
const { CASES, svg } = require('../helpers/svg-links');

const FILE = '01-mod/_files/drawing.svg';

describe('what an SVG links to', () => {
  for (const { name, svg: drawing, machine, linked } of CASES) {
    it(name.replace(/\s+/g, ' '), () => {
      assert.equal(machinePath(drawing, FILE)?.address ?? null, machine);
      assert.equal(linkedPicture(drawing), linked);
    });
  }

  it('says whether the path starts at the root of a disk', () => {
    const fromRoot = (address, file = FILE) =>
      machinePath(svg(`<image href="${address}"/>`), file)?.fromRoot;
    assert.equal(fromRoot('/Users/photo.png'), true);
    assert.equal(fromRoot('../../../photo.png'), false);
    // The folder of the drawing decides how far up `course/` is.
    assert.equal(fromRoot('../photo.png', 'drawing.svg'), false);
    assert.equal(fromRoot('../photo.png', '_files/drawing.svg'), undefined);
  });
});
