const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * A page a symbolic link brings into `course/`. Read off builds with
 * Docusaurus 3.10: the build stops on one from outside, with "Can't render
 * static file" and an address, and has a page for one from inside. For one
 * from inside that is no page of the website itself it stops the same way: the
 * build reads the file the link leads to, and knows that file as no page.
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
  'course/01-a/_part.md': page('Part'),
  'course/01-a/05-sub/01-deep/01-far.md': page('Far'),
  'course/_parts/01-p.md': page('P'),
};

/**
 * The errors about `links`, or null where this user can make no link. With
 * `all` the warnings come along.
 */
function errorsFor(t, links, { files = {}, all = false } = {}) {
  const project = cliProject(t, { ...FILES, ...files });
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
  const lines = all
    ? output.split('\n').filter((line) => /[✗⚠]/.test(line))
    : errors;
  return lines.map((line) => line.trim());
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

  for (const [what, target, named] of [
    ['has an internal name', 'course/01-a/_part.md', '01-a/_part.md'],
    ['is nested too deep', 'course/01-a/05-sub/01-deep/01-far.md', '01-far.md'],
    ['is no markdown file', 'course/01-a/_files/notes.txt', 'notes.txt'],
  ]) {
    it(`is an error when the file in the course ${what}`, (t) => {
      const errors = errorsFor(
        t,
        { '01-a/02-link.md': target },
        { files: { 'course/01-a/_files/notes.txt': 'notes' } },
      );
      if (!errors) return;
      assert.equal(errors.length, 1, errors.join('\n'));
      assert.ok(
        errors[0].startsWith('✗ 01-a/02-link.md: a symbolic link to '),
        errors[0],
      );
      assert.ok(errors[0].includes(named), errors[0]);
      assert.match(errors[0], /the website build stops on/);
    });
  }

  it('is one error for a folder in the course the website leaves out', (t) => {
    const errors = errorsFor(t, { '02-ext': 'course/_parts' });
    if (!errors) return;
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /^✗ 02-ext: .* folder .*\(02-ext\/01-p\.md\)/);
  });

  it('is a page of the website alone to a link, when it is one in the course', (t) => {
    const lines = errorsFor(
      t,
      {
        '01-a/02-link.md': 'course/01-a/01-one.md',
        '01-a/04-off.md': 'course/01-a/06-hidden.md',
        '02-b': 'course/01-a',
      },
      {
        all: true,
        files: {
          'course/01-a/03-three.md': page(
            'Three',
            '[l](02-link.md) [f](../02-b/01-one.md) [off](04-off.md)',
          ),
          'course/01-a/06-hidden.md': FILES['hidden.md'],
          'course/index.md': page('Home', '[l](/a/link) [f](/b/one)'),
        },
      },
    );
    if (!lines) return;
    assert.equal(lines.length, 1, lines.join('\n'));
    assert.ok(
      lines[0].startsWith(
        '⚠ 01-a/03-three.md: links to a page behind a symbolic link, which ' +
          'is on the website only (02-link.md, ../02-b/01-one.md, 04-off.md).',
      ),
      lines[0],
    );
  });

  it('cannot be linked to when it is a draft, which the build leaves out', (t) => {
    const errors = errorsFor(
      t,
      { '01-a/02-link.md': 'course/01-a/06-draft.md' },
      {
        files: {
          'course/01-a/03-three.md': page('Three', '[l](02-link.md)'),
          'course/01-a/06-draft.md': FILES['draft.md'],
        },
      },
    );
    if (!errors) return;
    assert.deepEqual(errors, [
      '✗ 01-a/03-three.md: broken link to "02-link.md" (resolved: 01-a/02-link.md)',
    ]);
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
