const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const remarkUnpublishedLinks = require('../../src/plugins/remark-unpublished-links');

/**
 * C-27: a page marked `published: false` is a draft, which a production build
 * leaves out, so a link to it from a published page would break the build.
 * The link becomes its text in production and stays a link in the preview.
 */

let courseDir;
let page;
let parse;
const savedEnv = process.env.NODE_ENV;

before(async () => {
  const { unified } = await import('unified');
  const { default: remarkParse } = await import('remark-parse');
  parse = (text) => unified().use(remarkParse).parse(text);
  courseDir = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cw-unpublished-')),
    'course',
  );
  fs.mkdirSync(path.join(courseDir, '01-a'), { recursive: true });
  fs.writeFileSync(
    path.join(courseDir, '01-a', '02-task.md'),
    '---\ntitle: Task\npublished: false\n---\n\nNext week.\n',
  );
  fs.writeFileSync(
    path.join(courseDir, '01-a', '03-open.md'),
    '---\ntitle: Open\npublished: true\n---\n\nNow.\n',
  );
  page = path.join(courseDir, '01-a', '01-page.md');
});

after(() => {
  fs.rmSync(path.dirname(courseDir), { recursive: true, force: true });
});

afterEach(() => {
  if (savedEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = savedEnv;
});

/** The tree after the plugin ran, in a given environment. */
function transform(markdown, env, options = {}) {
  process.env.NODE_ENV = env;
  const tree = parse(markdown);
  remarkUnpublishedLinks({ courseDir, ...options })(tree, {
    path: page,
    data: {},
  });
  return tree;
}

/** The first paragraph's children after the plugin ran. */
function run(markdown, env, options) {
  return transform(markdown, env, options).children[0].children;
}

describe('remark-unpublished-links', () => {
  it('turns a link to an unpublished page into its words in production', () => {
    const nodes = run('See [the **task**](02-task.md#top) soon.', 'production');
    assert.deepEqual(
      nodes.map((n) => n.type),
      ['text', 'text', 'strong', 'text'],
    );
    assert.equal(nodes[1].value, 'the ');
  });

  it('keeps the link in the preview, where the draft is shown', () => {
    const nodes = run('See [the task](02-task.md) soon.', 'development');
    assert.equal(nodes[1].type, 'link');
  });

  it('keeps a link to a published page, a file and a web address', () => {
    const nodes = run(
      '[open](03-open.md) [site](https://example.org/02-task.md) [gone](09-missing.md)',
      'production',
    );
    assert.deepEqual(
      nodes.filter((n) => n.type === 'link').map((n) => n.url),
      ['03-open.md', 'https://example.org/02-task.md', '09-missing.md'],
    );
  });

  it('unlinks a reference-style link and drops its definition', () => {
    // Docusaurus resolves a definition as it does a link, so the three forms
    // of a reference stopped the build on a broken link.
    const tree = transform(
      [
        'See [the **task**][task], [task][] and [task]. Also [open].',
        '',
        '> A quoted [one][task].',
        '',
        '[task]: 02-task.md#top',
        '[open]: 03-open.md',
        '',
      ].join('\n'),
      'production',
    );
    const types = (node) => node.children.map((child) => child.type);
    assert.deepEqual(types(tree.children[0]), [
      'text',
      'text',
      'strong',
      'text',
      'text',
      'text',
      'text',
      'text',
      'linkReference',
      'text',
    ]);
    assert.deepEqual(types(tree.children[1].children[0]), [
      'text',
      'text',
      'text',
    ]);
    assert.deepEqual(
      tree.children
        .filter((node) => node.type === 'definition')
        .map((n) => n.url),
      ['03-open.md'],
    );
  });

  it('keeps a reference-style link in the preview', () => {
    const tree = transform(
      'See [task].\n\n[task]: 02-task.md\n',
      'development',
    );
    assert.equal(tree.children[0].children[1].type, 'linkReference');
    assert.equal(tree.children[1].type, 'definition');
  });

  it('lists the unpublished pages of a course', () => {
    assert.deepEqual(remarkUnpublishedLinks.unpublishedPages(courseDir), [
      '01-a/02-task.md',
    ]);
    assert.deepEqual(
      remarkUnpublishedLinks.unpublishedPages(path.join(courseDir, 'none')),
      [],
    );
  });

  it('goes by the list it is handed rather than by the files', () => {
    const listed = { unpublished: ['01-a/03-open.md'] };
    const nodes = run(
      '[task](02-task.md) [open](03-open.md)',
      'production',
      listed,
    );
    assert.deepEqual(
      nodes.map((n) => n.type),
      ['link', 'text', 'text'],
    );
  });
});
