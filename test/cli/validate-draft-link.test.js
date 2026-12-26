const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * `draft: true` is Docusaurus's key: the website leaves the page out when it
 * is built, the preview shows it, and the build stops on a link to it. Which links it stops on was read off builds with
 * Docusaurus 3.10 of a course with a page for each form.
 */

const draft = (more = '') => `---\ntitle: D\ndraft: true\n${more}---\n\nHi\n`;

const FILES = {
  'course/index.md': page('Home'),
  'course/01-a/_category_.json': '{"customProps":{"published":true}}',
  'course/01-a/01-one.md': page('One'),
  'course/01-a/02-draft.md': draft('published: true\n'),
  'course/01-a/03-tabs.mdx': draft(),
};

/** The errors and warnings of a course whose page `at` has `body`. */
function found(t, body, { at = '01-a/01-one.md', files = {} } = {}) {
  const project = cliProject(t, {
    ...FILES,
    [`course/${at}`]: page('Links', body),
    ...files,
  });
  const { status, output } = project.run('validate');
  const lines = output.split('\n').map((line) => line.trim());
  const errors = lines.filter((line) => line.startsWith('✗'));
  assert.equal(status, errors.length > 0 ? 1 : 0, output);
  return errors;
}

const message = (address, target, from = '01-a/01-one.md') =>
  `✗ ${from}: link to "${address}": ${target} says \`draft: true\`, so the ` +
  'website leaves it out when it is built, and that build stops on a link ' +
  'to it. The preview shows a draft, so there the link works. Take that ' +
  'line out of the page, or take the link away. With `published: false` in ' +
  'its place the page is unpublished, and the build keeps the words of the ' +
  'link.';

describe('validate: a link to a draft page', () => {
  for (const [what, body, address, target = '01-a/02-draft.md'] of [
    ['in markdown', '[x](02-draft.md)', '02-draft.md'],
    ['to a place in it', '[x](02-draft.md#b)', '02-draft.md#b'],
    ['behind a reference', '[x][r]\n\n[r]: 02-draft.md', '02-draft.md'],
    ['in a tag', '<a href="02-draft.md">x</a>', '02-draft.md'],
    ['to an .mdx page', '[x](03-tabs.mdx)', '03-tabs.mdx', '01-a/03-tabs.mdx'],
    ['from the root', '[x](/01-a/02-draft.md)', '/01-a/02-draft.md'],
    [
      'from the root of the project',
      '[x](/course/01-a/02-draft.md)',
      '/course/01-a/02-draft.md',
    ],
    [
      'through @site/, behind a reference',
      '[x][r]\n\n[r]: @site/course/01-a/02-draft.md',
      '@site/course/01-a/02-draft.md',
    ],
  ]) {
    it(`is an error that names the page and the key: ${what}`, (t) => {
      assert.deepEqual(found(t, body), [message(address, target)]);
    });
  }

  it('is an error on the home page and in an .mdx page', (t) => {
    assert.deepEqual(found(t, '[x](01-a/02-draft.md)', { at: 'index.md' }), [
      message('01-a/02-draft.md', '01-a/02-draft.md', 'index.md'),
    ]);
    assert.deepEqual(found(t, '[x](02-draft.md)', { at: '01-a/05-x.mdx' }), [
      message('02-draft.md', '01-a/02-draft.md', '01-a/05-x.mdx'),
    ]);
  });

  it('is an error when the key has the word in quotes', (t) => {
    const files = { 'course/01-a/04-q.md': '---\ndraft: "True"\n---\n\nHi\n' };
    assert.deepEqual(found(t, '[x](04-q.md)', { files }), [
      message('04-q.md', '01-a/04-q.md'),
    ]);
  });

  it('is an error on a page that syncs with Canvas as well', (t) => {
    const files = { '.canvas-sync.json': '{"schema_version":4,"modules":{}}' };
    assert.equal(found(t, '[x](02-draft.md)', { files }).length, 1);
  });

  for (const [what, body, files] of [
    ['nobody links it', 'Hi'],
    [
      'the tag opens a page of its own',
      '<a href="02-draft.md" target="_blank">x</a>',
    ],
    [
      'the tag is in an .mdx page',
      'Hi',
      {
        'course/01-a/04-x.mdx': page('X', '<a href="02-draft.md">x</a>'),
      },
    ],
    ['only a definition names it', 'Hi\n\n[r]: 02-draft.md'],
    [
      'the draft is unpublished as well',
      '[x](04-off.md)',
      { 'course/01-a/04-off.md': draft('published: false\n') },
    ],
    [
      'the key is false',
      '[x](04-no.md)',
      { 'course/01-a/04-no.md': '---\ntitle: N\ndraft: false\n---\n\nHi\n' },
    ],
    [
      'the page with the link is a draft itself',
      'Hi',
      {
        'course/01-a/04-more.md':
          '---\ntitle: M\ndraft: true\n---\n\n[x](02-draft.md)\n',
      },
    ],
    [
      'the page with the link is unpublished',
      'Hi',
      {
        'course/01-a/04-off.md':
          '---\ntitle: M\npublished: false\n---\n\n[x](02-draft.md)\n',
      },
    ],
  ]) {
    it(`says nothing where the build does not stop: ${what}`, (t) => {
      assert.deepEqual(found(t, body, { files }), []);
    });
  }
});
