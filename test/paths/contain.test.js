const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  assetStatus,
  isInside,
  isInsideLexically,
  outsideMessage,
  realPathOf,
} = require('../../lib/paths/contain');

/**
 * A project in a temp directory: `course/` with a module, a shared `_files/`,
 * and a `sources/` beside it that nothing published may reach. The symlinks
 * are the point: each one passes a lexical check and leads out of the tree.
 */
describe('lib/paths/contain', () => {
  let root;
  let courseDir;

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'contain-'));
    courseDir = path.join(root, 'course');
    fs.mkdirSync(path.join(courseDir, '01-intro', '_files'), {
      recursive: true,
    });
    fs.mkdirSync(path.join(courseDir, '_files'), { recursive: true });
    fs.mkdirSync(path.join(root, 'sources'), { recursive: true });
    fs.writeFileSync(path.join(courseDir, '01-intro', '_files', 'a.png'), 'a');
    fs.writeFileSync(path.join(courseDir, '_files', 'shared.pdf'), 's');
    fs.writeFileSync(path.join(root, 'sources', 'answers.pdf'), 'secret');
    // A file symlink inside the course pointing out of it, and a folder
    // symlink that takes everything below it out.
    fs.symlinkSync(
      path.join(root, 'sources', 'answers.pdf'),
      path.join(courseDir, '01-intro', '_files', 'link.pdf'),
    );
    fs.symlinkSync(
      path.join(root, 'sources'),
      path.join(courseDir, '01-intro', 'escape'),
    );
    // A symlink that stays inside is fine.
    fs.symlinkSync(
      path.join(courseDir, '_files', 'shared.pdf'),
      path.join(courseDir, '01-intro', '_files', 'alias.pdf'),
    );
  });

  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe('isInsideLexically', () => {
    it('accepts a path below the root', () => {
      assert.equal(isInsideLexically('/p/course', '/p/course/01/a.md'), true);
    });

    it('refuses the root itself, a parent escape and a sibling prefix', () => {
      assert.equal(isInsideLexically('/p/course', '/p/course'), false);
      assert.equal(isInsideLexically('/p/course', '/p/sources/x.pdf'), false);
      assert.equal(isInsideLexically('/p/course', '/p/course-old/x'), false);
      assert.equal(isInsideLexically('/p/course', '/p'), false);
    });

    it('accepts a name that merely starts with two dots', () => {
      assert.equal(isInsideLexically('/p/course', '/p/course/..x/a'), true);
    });
  });

  describe('assetStatus', () => {
    it('accepts a module asset and a shared one', () => {
      const a = path.join(courseDir, '01-intro', '_files', 'a.png');
      const s = path.join(courseDir, '_files', 'shared.pdf');
      assert.equal(assetStatus(courseDir, a), 'ok');
      assert.equal(assetStatus(courseDir, s), 'ok');
    });

    it('refuses a reference that walks out of the course', () => {
      const target = path.resolve(courseDir, '01-intro', '../../sources/x.pdf');
      assert.equal(assetStatus(courseDir, target), 'outside');
    });

    it('says outside before missing for an escaping reference', () => {
      const target = path.join(root, 'nothing-here.pdf');
      assert.equal(assetStatus(courseDir, target), 'outside');
    });

    it('refuses a file symlink that points out of the course', () => {
      const link = path.join(courseDir, '01-intro', '_files', 'link.pdf');
      assert.equal(assetStatus(courseDir, link), 'outside');
    });

    it('refuses a file below a folder symlink that leads out', () => {
      const via = path.join(courseDir, '01-intro', 'escape', 'answers.pdf');
      assert.equal(assetStatus(courseDir, via), 'outside');
    });

    it('accepts a symlink whose target is itself in the course', () => {
      const alias = path.join(courseDir, '01-intro', '_files', 'alias.pdf');
      assert.equal(assetStatus(courseDir, alias), 'ok');
    });

    it('reports a missing file and a folder', () => {
      const gone = path.join(courseDir, '01-intro', '_files', 'gone.png');
      assert.equal(assetStatus(courseDir, gone), 'missing');
      const folder = path.join(courseDir, '01-intro', '_files');
      assert.equal(assetStatus(courseDir, folder), 'not-a-file');
    });

    it('agrees when the root is reached through a symlink', () => {
      const aliasRoot = path.join(root, 'course-link');
      fs.symlinkSync(courseDir, aliasRoot);
      const a = path.join(aliasRoot, '01-intro', '_files', 'a.png');
      assert.equal(assetStatus(aliasRoot, a), 'ok');
    });
  });

  describe('isInside, the write question', () => {
    it('accepts a destination that does not exist yet', () => {
      const dest = path.join(courseDir, '01-intro', '_files', 'new', 'b.pdf');
      assert.equal(isInside(courseDir, dest), true);
    });

    it('refuses a destination below a folder symlink that leads out', () => {
      const dest = path.join(courseDir, '01-intro', 'escape', 'new.pdf');
      assert.equal(isInside(courseDir, dest), false);
    });

    it('refuses a destination that is itself a symlink out', () => {
      const dest = path.join(courseDir, '01-intro', '_files', 'link.pdf');
      assert.equal(isInside(courseDir, dest), false);
    });

    it('refuses a dangling symlink whose target would be created outside', () => {
      // `realpath` fails on a link to nothing, and a write through one
      // creates the file it names.
      const dest = path.join(courseDir, '01-intro', '_files', 'dangling.pdf');
      fs.symlinkSync(path.join(root, 'sources', 'not-yet.pdf'), dest);
      assert.equal(isInside(courseDir, dest), false);
      const below = path.join(courseDir, '01-intro', 'dangling-dir');
      fs.symlinkSync(path.join(root, 'nowhere'), below);
      assert.equal(isInside(courseDir, path.join(below, 'b.pdf')), false);
    });

    it('accepts a dangling symlink that stays inside, and survives a loop', () => {
      const dest = path.join(courseDir, '01-intro', '_files', 'later.pdf');
      fs.symlinkSync(path.join(courseDir, '_files', 'later.pdf'), dest);
      assert.equal(isInside(courseDir, dest), true);
      const a = path.join(courseDir, '01-intro', '_files', 'loop-a');
      const b = path.join(courseDir, '01-intro', '_files', 'loop-b');
      fs.symlinkSync(a, b);
      fs.symlinkSync(b, a);
      assert.equal(typeof isInside(courseDir, a), 'boolean');
    });
  });

  describe('realPathOf', () => {
    it('resolves the deepest existing ancestor of a missing path', () => {
      const missing = path.join(courseDir, '01-intro', 'escape', 'a', 'b');
      assert.equal(
        realPathOf(missing),
        path.join(fs.realpathSync.native(root), 'sources', 'a', 'b'),
      );
    });
  });

  it('names the reference and the way out in its message', () => {
    const text = outsideMessage('../../sources/answers.pdf');
    assert.match(text, /\.\.\/\.\.\/sources\/answers\.pdf/);
    assert.match(text, /course\/_files\//);
  });
});
