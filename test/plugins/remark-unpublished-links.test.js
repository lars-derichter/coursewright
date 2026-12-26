const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createVisibility } = require('../../lib/project/visibility');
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
  fs.writeFileSync(
    path.join(courseDir, '01-a', '04-plan.md'),
    '---\ntitle: Plan\ndraft: "True"\n---\n\nLater.\n',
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

  it('unlinks an address from the root and one through @site/', () => {
    // The build stopped on the first two, and on the third behind a reference.
    // Inline it gave the third the markdown of the page for a download.
    const files = { unpublishedFiles: ['01-a/05-key.zip'] };
    const types = (address, env = 'production') => [
      run(`[x](${address})`, env, files)[0].type,
      transform(`[x][r]\n\n[r]: ${address}`, env, files).children[0].children[0]
        .type,
    ];
    for (const address of [
      '/01-a/02-task.md',
      '/course/01-a/02-task.md#top',
      '@site/course/01-a/02-task.md',
      '%40site/course/01-a/02-task.md',
      '@site/course/01-a/05-key.zip',
    ]) {
      assert.deepEqual(types(address), ['text', 'text'], address);
      assert.deepEqual(
        types(address, 'development'),
        ['link', 'linkReference'],
        address,
      );
    }
    for (const address of [
      '/01-a/03-open.md',
      '@site/course/01-a/03-open.md',
      '@site/static/02-task.md',
      '/02-task.md',
      '/01-a/05-key.zip',
      '//01-a/02-task.md',
    ]) {
      assert.deepEqual(types(address), ['link', 'linkReference'], address);
    }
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

  it('turns a link in the other Unicode form into its words too', () => {
    const listed = { unpublished: ['01-a/06-cafe\u0301.md'] };
    const types = (markdown, env = 'production') =>
      run(markdown, env, listed).map((node) => node.type);
    assert.deepEqual(types('[soon](06-caf\u00e9.md)'), ['text']);
    assert.deepEqual(types('[soon](06-cafe\u0301.md#part)'), ['text']);
    assert.deepEqual(types('[soon](06-caf%C3%A9.md)'), ['text']);
    assert.deepEqual(types('[soon](06-caf\u00e9.md)', 'development'), ['link']);
    assert.deepEqual(types('[other](06-cafe.md)'), ['link']);
  });

  it('turns a link to an unpublished file into its words', () => {
    const listed = { unpublishedFiles: ['01-a/05-key.zip', '02-b/01-key.pdf'] };
    const types = (markdown, env = 'production') =>
      run(markdown, env, listed).map((node) => node.type);
    assert.deepEqual(types('[key](05-key.zip)'), ['text']);
    assert.deepEqual(types('[key](./05-key.zip#top)'), ['text']);
    assert.deepEqual(types('[key](../02-b/01-key.pdf)'), ['text']);
    assert.deepEqual(types('[key](05-key.zip)', 'development'), ['link']);
    // Another file, the same name elsewhere, and what no list names.
    assert.deepEqual(types('[open](04-open.zip)'), ['link']);
    assert.deepEqual(types('[key](../02-b/05-key.zip)'), ['link']);
    assert.deepEqual(types('[key](https://example.com/05-key.zip)'), ['link']);
    assert.deepEqual(
      run('[key](05-key.zip)', 'production').map((node) => node.type),
      ['link'],
      'without a list no link to a file changes',
    );

    const tree = transform(
      '[the key][key]\n\n[key]: 05-key.zip\n',
      'production',
      listed,
    );
    assert.deepEqual(
      tree.children.map((node) => node.type),
      ['paragraph'],
    );
    assert.equal(tree.children[0].children[0].type, 'text');
  });

  it('turns an image that is an unpublished file into its alt text', () => {
    const listed = { unpublishedFiles: ['01-a/05-map.png'] };
    const nodes = (markdown, env = 'production') =>
      run(markdown, env, listed).map(({ type, value }) => value ?? type);
    assert.deepEqual(nodes('See ![the map](05-map.png "Map").'), [
      'See ',
      'the map',
      '.',
    ]);
    assert.deepEqual(nodes('See ![](05-map.png).'), ['See ', '.']);
    assert.deepEqual(nodes('[![the map](05-map.png)](05-map.png)'), [
      'the map',
    ]);
    assert.deepEqual(nodes('![open](04-open.png)'), ['image']);
    assert.deepEqual(nodes('![the map](05-map.png)', 'development'), ['image']);

    const tree = transform(
      '![the map][map] and ![map]\n\n[map]: 05-map.png\n',
      'production',
      listed,
    );
    assert.deepEqual(
      tree.children.map((node) => node.type),
      ['paragraph'],
    );
    assert.deepEqual(
      tree.children[0].children.map(({ value }) => value),
      ['the map', ' and ', 'map'],
    );
  });

  it('lists the unpublished files that are items of their own', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-unpublished-files-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const course = path.join(dir, 'course');
    const write = (name, text = '') => {
      fs.mkdirSync(path.dirname(path.join(course, name)), { recursive: true });
      fs.writeFileSync(path.join(course, name), text);
    };
    const say = (folder, customProps) =>
      write(`${folder}/_category_.json`, JSON.stringify({ customProps }));
    say('01-a', { unpublished_files: ['02-key.zip', '_files/shown.png'] });
    say('01-a/04-sub', { unpublished_files: ['01-key.pdf'] });
    say('02-b', { published: false });
    for (const name of [
      'loose.zip',
      '01-a/01-open.zip',
      '01-a/02-key.zip',
      '01-a/03-page.md',
      '01-a/_files/shown.png',
      '01-a/.DS_Store',
      '01-a/04-sub/01-key.pdf',
      '01-a/04-sub/02-open.pdf',
      '02-b/01-key.zip',
      '02-b/02-page.md',
      '02-b/_files/shown.png',
    ]) {
      write(name);
    }
    const visibility = createVisibility({ projectDir: dir, courseDir: course });
    assert.deepEqual(
      remarkUnpublishedLinks.unpublishedFiles(course, visibility),
      ['01-a/02-key.zip', '01-a/04-sub/01-key.pdf', '02-b/01-key.zip'],
    );
    assert.deepEqual(
      remarkUnpublishedLinks.unpublishedFiles(
        path.join(course, 'none'),
        visibility,
      ),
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

/**
 * A page that says `draft: true` is left out by Docusaurus itself, and a link
 * to it stops the build. Two forms do not, and gave the markdown of the draft
 * to every visitor: an inline link through `@site/` got the file for a
 * download, and an image of the page had its text in the page that shows it.
 */
describe('a draft page that the build would give away', () => {
  const types = (markdown, env, options) =>
    run(markdown, env, options).map((node) => node.type);

  for (const [how, options] of [
    ['read from the page', {}],
    ['from the list of the configuration', { drafts: ['01-a/04-plan.md'] }],
  ]) {
    it(`is unlinked behind @site/, ${how}`, () => {
      for (const address of [
        '@site/course/01-a/04-plan.md',
        '@site/course/01-a/04-plan.md#top',
        '%40site/course/01-a/04-plan.md',
      ]) {
        const nodes = run(`See [the plan](${address}).`, 'production', options);
        assert.deepEqual(
          nodes.map((node) => node.type),
          ['text', 'text', 'text'],
          address,
        );
        assert.equal(nodes[1].value, 'the plan');
        assert.deepEqual(
          types(`See [the plan](${address}).`, 'development', options),
          ['text', 'link', 'text'],
        );
      }
    });

    it(`leaves its alt text where it is shown as an image, ${how}`, () => {
      for (const markdown of [
        '![the plan](04-plan.md)',
        '![the plan](/01-a/04-plan.md)',
        '![the plan](@site/course/01-a/04-plan.md)',
        '![the plan][p]\n\n[p]: 04-plan.md',
      ]) {
        const [node] = run(markdown, 'production', options);
        assert.deepEqual([node.type, node.value], ['text', 'the plan']);
        assert.match(
          run(markdown, 'development', options)[0].type,
          /^image(Reference)?$/,
        );
      }
    });

    it(`keeps every link the build stops on, ${how}`, () => {
      // `validate` reports these, and the build must go on agreeing with it.
      for (const address of ['04-plan.md', '/01-a/04-plan.md']) {
        assert.deepEqual(types(`[x](${address})`, 'production', options), [
          'link',
        ]);
      }
      const tree = transform(
        '[x][p] ![y][p]\n\n[p]: @site/course/01-a/04-plan.md',
        'production',
        options,
      );
      assert.deepEqual(
        tree.children[0].children.map((node) => node.type),
        ['linkReference', 'text', 'text'],
      );
      assert.equal(tree.children[1].type, 'definition');
    });
  }

  it('is none of this for a page that is no draft', () => {
    for (const markdown of [
      '[x](@site/course/01-a/03-open.md)',
      '![x](03-open.md)',
    ]) {
      assert.match(run(markdown, 'production')[0].type, /^(link|image)$/);
    }
  });

  it('is listed for the configuration, as Docusaurus reads the key', () => {
    assert.deepEqual(remarkUnpublishedLinks.draftPages(courseDir), [
      '01-a/04-plan.md',
    ]);
  });
});
