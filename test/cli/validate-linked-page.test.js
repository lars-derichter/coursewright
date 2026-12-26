const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * A page a symbolic link brings into `course/`. Read off builds with
 * Docusaurus 3.10: the build stops on one from outside, with "Can't render
 * static file" and an address, and has a page for one from inside.
 */

const FILES = {
  'course/index.md': page('Home'),
  'course/01-a/01-one.md': page('One'),
  'other.md': page('Other'),
  'hidden.md': '---\ntitle: Hidden\npublished: false\n---\n\nx\n',
  'draft.md': '---\ntitle: Draft\ndraft: true\n---\n\nx\n',
  'pages/01-z.md': page('Z'),
  'files/a.pdf': 'pdf',
  'files/_note.md': page('Note'),
};

/** The errors about `links`, or null where this user can make no link. */
function errorsFor(t, links) {
  const project = cliProject(t, FILES);
  for (const [at, target] of Object.entries(links)) {
    try {
      fs.symlinkSync(
        path.join(project.dir, target),
        path.join(project.dir, 'course', at),
        path.extname(target) ? 'file' : 'dir',
      );
    } catch (error) {
      if (error.code !== 'EPERM') throw error;
      t.skip('symlinks need Developer Mode on Windows');
      return null;
    }
  }
  const { status, output } = project.run('validate');
  const errors = output.split('\n').filter((line) => line.includes('✗'));
  assert.equal(status, errors.length > 0 ? 1 : 0, output);
  return errors.map((line) => line.trim());
}

describe('validate: a symbolic link to a page', () => {
  for (const at of ['about.md', '01-a/02-other.md', '01-a/02-other.mdx']) {
    it(`is an error when the page is outside course/: ${at}`, (t) => {
      const errors = errorsFor(t, { [at]: 'other.md' });
      if (!errors) return;
      assert.equal(errors.length, 1, errors.join('\n'));
      assert.ok(
        errors[0].startsWith(
          `✗ ${at}: a symbolic link to a page outside course/`,
        ),
        errors[0],
      );
    });
  }

  it('is one error for a folder, with a page of it', (t) => {
    const errors = errorsFor(t, { '02-ext': 'pages' });
    if (!errors) return;
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /^✗ 02-ext: .* folder .*\(02-ext\/01-z\.md\)/);
  });

  for (const [what, links] of [
    ['the page is in the course', { 'about.md': 'course/01-a/01-one.md' }],
    ['the page is unpublished', { '01-a/02-hidden.md': 'hidden.md' }],
    ['the page is a draft', { '01-a/02-draft.md': 'draft.md' }],
    ['it leads nowhere', { '01-a/02-gone.md': 'gone.md' }],
    ['its name is internal', { '01-a/_other.md': 'other.md' }],
    ['it leads to other files', { '01-a/files': 'files' }],
  ]) {
    it(`says nothing where the build does not stop: ${what}`, (t) => {
      const errors = errorsFor(t, links);
      if (errors) assert.deepEqual(errors, []);
    });
  }
});
