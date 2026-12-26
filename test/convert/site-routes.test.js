const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const getSlug = require('@docusaurus/plugin-content-docs/lib/slug.js').default;
const {
  DefaultNumberPrefixParser: parser,
} = require('@docusaurus/plugin-content-docs/lib/numberPrefix.js');

const {
  validateDocFrontMatter,
} = require('@docusaurus/plugin-content-docs/lib/frontMatter.js');

const {
  isDraft,
  routeOf,
  siteRoutes,
} = require('../../lib/convert/site-routes');
const { cliProject, page } = require('../helpers/cli-project');

/** `routeOf` is a copy of a rule of Docusaurus, which decides. */
describe('the address of a page', () => {
  const FILES = [
    'index.md',
    'about.md',
    '01-intro/02-setup.md',
    '01-intro/index.md',
    '01-intro/README.mdx',
    '01-intro/01-intro.md',
    'intro/intro.md',
    'Intro/INTRO.md',
    '01-intro/03-sub/index.md',
    '01-intro/3. sub part/04 - a page.md',
    '2021-11-news/2021-11-one.md',
    'v1.2/1.2-notes.md',
    '01_a/02.b.md',
    '01-/02--.md',
    'caf\u00e9/01-\u00e9t\u00e9.md',
  ];
  const DATA = [
    {},
    { id: 'other' },
    { slug: '/top/here' },
    { slug: 'elsewhere' },
    { slug: './' },
    { slug: '../up' },
    { slug: 'x', id: 'y' },
  ];
  for (const file of FILES) {
    it(`is the one Docusaurus gives it: ${file}`, () => {
      const { dir, name } = path.posix.parse(file);
      for (const data of DATA) {
        const theirs = getSlug({
          baseID: data.id ?? parser(name).filename,
          frontMatterSlug: data.slug,
          source: `@site/course/${file}`,
          sourceDirName: dir || '.',
        });
        assert.equal(routeOf(file, data), theirs, JSON.stringify(data));
      }
    });
  }
});

describe('a draft', () => {
  for (const draft of [true, false, 'true', 'True', 'false', undefined]) {
    it(`is what Docusaurus takes for one: ${JSON.stringify(draft)}`, () => {
      const theirs = validateDocFrontMatter({ draft }).draft ?? false;
      assert.equal(isDraft({ draft }), theirs);
    });
  }
});

describe('the pages of the website', () => {
  it('leave out a draft, an unpublished page and one too deep', (t) => {
    const { dir } = cliProject(t, {
      'course/index.md': page('Home'),
      'course/01-a/01-one.md': page('One'),
      'course/plain/index.md': page('Plain'),
      'course/draft/index.md': '---\ntitle: D\ndraft: true\n---\n',
      'course/hidden/index.md': '---\ntitle: H\npublished: false\n---\n',
      'course/a/b/c/index.md': page('Deep'),
      'course/broken/index.md': '---\ntitle: "a\n---\n',
      'course/list/_category_.json': JSON.stringify({
        link: { type: 'generated-index', slug: '/list' },
      }),
      'course/list/01-x.md': page('X'),
    });
    const { leadsToPage } = siteRoutes(path.join(dir, 'course'), dir);
    const from = (address) => leadsToPage('01-a/01-one.md', address);
    for (const address of ['../', '..', '../plain/', '../plain', '../list/']) {
      assert.equal(from(address), true, address);
    }
    for (const address of [
      './',
      '../01-a/',
      '../Plain/',
      '../draft',
      '../hidden/',
    ]) {
      assert.equal(from(address), false, address);
    }
    assert.equal(from('../a/b/c/'), false);
    assert.equal(leadsToPage('plain/index.md', './'), true);
  });

  it('says whether there is a page at the root', (t) => {
    const atRoot = (files) => {
      const { dir } = cliProject(t, { 'course/index.md': null, ...files });
      return siteRoutes(path.join(dir, 'course'), dir).atRoot;
    };
    assert.equal(atRoot({ 'course/01-a/01-one.md': page('One') }), false);
    assert.equal(atRoot({ 'course/index.md': page('Home') }), true);
    assert.equal(
      atRoot({ 'course/a.md': '---\nslug: /\n---\n', 'course/b.md': '' }),
      true,
    );
    const own = { 'course/01-a/01-one.md': page('One') };
    assert.equal(atRoot({ ...own, 'src/pages/index.js': '' }), true);
    assert.equal(atRoot({ ...own, 'src/pages/sub/index.js': '' }), false);
  });
});
