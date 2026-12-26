const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * A website without a page at its root, `/`. Read off builds with Docusaurus
 * 3.10: where `validate` gives an error here, the build
 * stopped with "Docusaurus found broken links!" on the title in the navigation
 * bar, and where it says nothing the build passed.
 */

const TREE = {
  'course/01-a/_category_.json': '{"customProps":{"published":true}}',
  'course/01-a/01-one.md': page('One'),
};

const home = (...lines) =>
  ['---', 'title: Home', ...lines, '---', '', 'Hi', ''].join('\n');

const validate = (t, files, prepare = () => {}) => {
  const project = cliProject(t, {
    ...TREE,
    'course/index.md': null,
    ...files,
  });
  prepare(project.dir);
  const { status, output } = project.run('validate');
  const lines = (mark) =>
    output
      .split('\n')
      .filter((line) => line.includes(mark))
      .map((line) => line.trim());
  return { status, output, errors: lines('✗'), warnings: lines('⚠') };
};

describe('validate: a website without a page at its root', () => {
  for (const [what, files, says, remedy] of [
    [
      'there is no home page',
      {},
      '✗ index.md: there is no such page, so the website has no page at its root.',
      'Write a home page in course/index.md, or give the page that belongs there `slug: /`.',
    ],
    [
      'the home page is unpublished',
      { 'course/index.md': home('published: false') },
      '✗ index.md: this page says `published: false`, so the website',
      'Take that line out, or give',
    ],
    [
      'the home page is a draft',
      { 'course/index.md': home('draft: true') },
      '✗ index.md: this page says `draft: true`, so the website',
      'Take that line out, or give',
    ],
    [
      'the home page has another address',
      { 'course/index.md': home('slug: /welcome') },
      '✗ index.md: this page says `slug: /welcome`, so the website',
      'Take that line out, or give',
    ],
    [
      'the home page has two of those',
      { 'course/index.md': home('published: false', 'slug: /welcome') },
      '✗ index.md: this page says `published: false` and `slug: /welcome`, so',
      'Take those lines out, or give',
    ],
    [
      'a README.md in its place is a draft',
      { 'course/README.md': home('draft: true') },
      '✗ README.md: this page says `draft: true`, so the website',
      'Take that line out, or give',
    ],
  ]) {
    it(`is one error that says what to do: ${what}`, (t) => {
      const { status, errors, output } = validate(t, files);
      assert.equal(status, 1, output);
      assert.equal(errors.length, 1, output);
      assert.ok(errors[0].startsWith(says), errors[0]);
      assert.ok(errors[0].includes('website build stops on it'), errors[0]);
      assert.ok(errors[0].includes(remedy), errors[0]);
    });
  }

  it('prints a `slug` with a line break in it on one line', (t) => {
    const { errors, output } = validate(t, {
      'course/index.md': home('slug: "/a\\nb"'),
    });
    assert.equal(errors.length, 1, output);
    assert.ok(errors[0].includes('`slug: /a\\u000ab`'), errors[0]);
  });

  for (const [what, files] of [
    ['index.md', { 'course/index.md': home() }],
    ['index.mdx', { 'course/index.mdx': home() }],
    ['README.md', { 'course/README.md': home() }],
    [
      'a page that says `slug: /`',
      { 'course/01-a/02-two.md': home('slug: /') },
    ],
    [
      'a home page that says so itself',
      { 'course/index.md': home('slug: /', 'draft: false', 'published: true') },
    ],
    [
      'an index the website makes of a folder',
      {
        'course/01-a/_category_.json': JSON.stringify({
          link: { type: 'generated-index', slug: '/' },
          customProps: { published: true },
        }),
      },
    ],
    ['a page in src/pages', { 'src/pages/index.md': '# Home\n' }],
  ]) {
    it(`says nothing when the root has a page: ${what}`, (t) => {
      const { status, output } = validate(t, files);
      assert.equal(status, 0, output);
      assert.doesNotMatch(output, /at its root/);
    });
  }

  const ROOT = path.join(__dirname, '..', '..');
  for (const file of [
    'starter/course/index.md',
    'templates/course-index-en.md',
    'templates/course-index-nl.md',
  ]) {
    it(`says nothing of the home page a course starts with: ${file}`, (t) => {
      const { output } = validate(t, {
        'course/index.md': fs.readFileSync(path.join(ROOT, file), 'utf8'),
      });
      assert.doesNotMatch(output, /at its root/);
    });
  }

  for (const [named, file, contents] of [
    ['docusaurus.config.js', 'docusaurus.config.js', 'module.exports = {};\n'],
    ['src/pages', 'src/pages/about.md', '# About\n'],
  ]) {
    it(`is a warning in a project with pages it does not read: ${named}`, (t) => {
      const { status, warnings, output } = validate(t, { [file]: contents });
      const about = warnings.filter((line) => line.includes('at its root'));
      assert.equal(status, 0, output);
      assert.equal(about.length, 1, output);
      assert.ok(about[0].includes(`(${named})`), about[0]);
      assert.ok(about[0].includes('unless one of them is at the root'));
    });
  }

  it('leaves a home page that is a symbolic link to the error about the link', (t) => {
    let refused = false;
    const { errors, output } = validate(
      t,
      { 'elsewhere/home.md': home() },
      (dir) => {
        try {
          fs.symlinkSync(
            path.join('..', 'elsewhere', 'home.md'),
            path.join(dir, 'course', 'index.md'),
          );
        } catch (error) {
          if (error.code !== 'EPERM') throw error;
          refused = true;
        }
      },
    );
    if (refused) return t.skip('Windows refuses a symbolic link here');
    assert.equal(errors.length, 1, output);
    assert.doesNotMatch(errors[0], /at its root/);
  });
});
