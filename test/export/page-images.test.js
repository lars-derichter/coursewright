const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { PageImages, isOnShare } = require('../../lib/export/page-images');

describe('isOnShare', () => {
  it('knows a path on a network share, in either spelling', () => {
    for (const file of [
      '\\\\server\\share\\course\\01-a\\_files\\a.png',
      '//server/share/course/01-a/_files/a.png',
    ]) {
      assert.equal(isOnShare(file), true, file);
    }
  });

  it('takes no other path for one', () => {
    for (const file of [
      '/p/course/a.png',
      'C:\\p\\course\\a.png',
      'C:/p/course/a.png',
      '\\\\?\\C:\\p\\a.png',
      '//?/UNC/server/share/a.png',
    ]) {
      assert.equal(isOnShare(file), false, file);
    }
  });
});

describe('PageImages.withoutShares', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-shares-'));
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  /** A share as far as its path says. Node takes the two slashes for one. */
  const share = (name) => `/${path.join(root, name)}`;

  it('changes nothing in a list without one', () => {
    const images = new PageImages([['course/a.png', '/p/course/a.png']]);
    assert.equal(images.withoutShares(path.join(root, 'none')), images);
    assert.equal(fs.existsSync(path.join(root, 'none')), false);
  });

  it(
    'lists a copy of an image on a share, under the same name and mark',
    { skip: process.platform === 'win32' && 'a share is a real one there' },
    () => {
      fs.writeFileSync(path.join(root, 'a.png'), 'A');
      fs.writeFileSync(path.join(root, 'b'), 'B');
      const images = new PageImages([
        ['course/a.png', share('a.png')],
        ['course/b', share('b')],
        ['course/here.png', '/p/course/here.png'],
        ['course/gone.png', share('gone.png')],
      ]);
      const folder = path.join(root, 'copies');
      const local = images.withoutShares(folder);
      assert.equal(local.mark, images.mark);
      // Without the one that is not there, which pandoc would ask the server
      // for over http.
      assert.deepEqual(
        [...local.keys()],
        ['course/a.png', 'course/b', 'course/here.png'],
      );
      assert.equal(path.dirname(local.get('course/a.png')), folder);
      assert.equal(path.extname(local.get('course/a.png')), '.png');
      assert.equal(fs.readFileSync(local.get('course/a.png'), 'utf8'), 'A');
      assert.equal(path.extname(local.get('course/b')), '');
      assert.equal(fs.readFileSync(local.get('course/b'), 'utf8'), 'B');
      assert.equal(local.get('course/here.png'), '/p/course/here.png');
      // The author's own list keeps the author's own paths.
      assert.equal(images.get('course/a.png'), share('a.png'));
    },
  );
});

describe('PageImages.leftOutLines', () => {
  it('says one line for each image a page names and the export leaves out', () => {
    const images = new PageImages();
    images.leftOut.push(
      { page: '01-a/01-page.md', address: '/etc/hosts' },
      { page: '01-a/02-other.md', address: '../../plan\u001b[2J\u009b.png' },
    );
    const reason =
      'It is not a file of the course the page links by a relative path.';
    assert.deepEqual(
      images.leftOutLines(new Map([['01-a/01-page.md', 'A “Page”\u0007']])),
      [
        `Left out an image of the page "A “Page”": /etc/hosts. ${reason}`,
        // A page nobody gave a title for goes by its file.
        `Left out an image of the page "course/01-a/02-other.md": ../../plan[2J.png. ${reason}`,
      ],
    );
    assert.deepEqual(new PageImages().leftOutLines(new Map()), []);
  });

  it('keeps what was left out when the list is copied for a share', () => {
    const images = new PageImages([['course/a.png', '//server/share/a.png']]);
    images.leftOut.push({ page: 'p.md', address: '/x.png' });
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-left-out-'));
    try {
      assert.deepEqual(images.withoutShares(folder).leftOut, images.leftOut);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});
