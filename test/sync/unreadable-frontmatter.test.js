const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A page whose frontmatter cannot be read has an unknown type, title and
 * publish state, so no sync works with it (C-02 of the engine review).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title, body = 'Text.') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;
const BAD =
  /2 files[^]*course\/01-a\/02-two\.md:3: the frontmatter is not valid YAML[^]*title: "Test: a colon"[^]*course\/01-a\/03-new\.md: the frontmatter block opens with "---js"/;

async function brokenCourse(t) {
  const course = filesCourse(t, {
    '01-a/01-one.md': page('One'),
    '01-a/02-two.md': page('Two'),
    '02-b/01-other.md': page('Other'),
  });
  await course.run('push');
  course.write(
    '01-a/02-two.md',
    '---\npublished: true\ntitle: Test: a colon\n---\n\nText.\n',
  );
  course.write('01-a/03-new.md', '---js\nmodule.exports = {}\n---\n\nText.\n');
  course.write('01-a/01-one.md', page('One', 'Changed here.'));
  course.write('02-b/01-other.md', page('Other', 'Changed here.'));
  course.canvas.editPage('two', { body: '<p>Changed in Canvas</p>' });
  return course;
}

describe('a page whose frontmatter cannot be read', () => {
  for (const command of ['push', 'sync', 'pull', 'status']) {
    it(`stops a ${command} before a request, with every such file`, async (t) => {
      const course = await brokenCourse(t);
      const before = course.read('01-a/02-two.md');
      const state = course.state();
      await assert.rejects(course.run(command), (err) => {
        assert.equal(err.name, 'RefusalError');
        assert.match(err.message, BAD);
        assert.doesNotMatch(err.message, /module\.exports/);
        return true;
      });
      assert.deepEqual(course.canvas.calls, []);
      assert.equal(course.read('01-a/02-two.md'), before);
      assert.deepEqual(course.state(), state);
    });
  }

  it('stops a run narrowed to its module, and no other', async (t) => {
    const course = await brokenCourse(t);
    await assert.rejects(course.run('push', { module: ['01'] }), BAD);
    assert.deepEqual(course.canvas.writes(), []);

    const output = await course.run('push', { module: ['02'] });
    assert.equal(process.exitCode, 0);
    assert.match(output, /01-a\/02-two\.md:3: the frontmatter is not valid/);
    assert.match(course.canvas.page('other').body, /Changed here/);
    assert.equal(course.canvas.writes().length, 1);
  });

  it('takes nothing off Canvas in a prune of another module', async (t) => {
    const course = filesCourse(t, {
      '01-a/01-one.md': `---\ntitle: One\ncanvas_type: file\nfile_ref: _files/a.pdf\npublished: true\n---\n`,
      '01-a/_files/a.pdf': 'pdf',
      '02-b/01-other.md': page('Other'),
    });
    await course.run('push');
    const files = course.canvas.fileList();
    course.write(
      '01-a/01-one.md',
      course.read('01-a/01-one.md').replace('title: One', 'title: "One'),
    );
    await course.run('push', { module: ['02'], pruneCanvas: true });
    assert.deepEqual(course.canvas.fileList(), files);
  });
});
