const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createConfig } = require('../../lib/site/create-config');

/**
 * A relative link or image written as HTML, which Docusaurus leaves as it is:
 * the link stopped the build and the image was not in it (C-35 of the engine
 * review). Each page here goes through the plugins of the site and the MDX
 * loader's own, as in a build, and what is looked at is the program it becomes.
 */

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const savedEnv = process.env.NODE_ENV;

let projectDir;

before(() => {
  projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-html-addresses-'));
  const write = (relative, contents) => {
    const file = path.join(projectDir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  };
  write('course.config.yml', 'title: T\n');
  write('course/01-a/02-two.md', '---\ntitle: Two\n---\n');
  write('course/01-a/03-hidden.md', '---\ntitle: H\npublished: false\n---\n');
  write('course/01-a/_files/pixel.png', PIXEL);
  write(
    'course/01-a/_category_.json',
    '{"customProps":{"unpublished_files":["04-map.png"]}}',
  );
  write('course/01-a/04-map.png', PIXEL);
  write('course/01-a/_files/demo.html', '<p>demo</p>');
  write('evaluations/key.pdf', 'key');
  process.env.NODE_ENV = 'production';
});

after(() => {
  fs.rmSync(projectDir, { recursive: true, force: true });
  if (savedEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = savedEnv;
});

/** A page of `01-a/` as the JSX the site compiles it to. */
async function compile(content, format = 'md') {
  const {
    createProcessorUncached,
  } = require('@docusaurus/mdx-loader/lib/processor');
  const {
    DEFAULT_CONFIG,
  } = require('@docusaurus/core/lib/server/configValidation');
  const config = createConfig(projectDir);
  const { docs } = config.presets[0][1];
  const { process: run } = await createProcessorUncached({
    format,
    options: {
      ...docs,
      jsx: true,
      siteDir: projectDir,
      staticDirs: config.staticDirectories,
      markdownConfig: { ...DEFAULT_CONFIG.markdown, ...config.markdown },
      resolveMarkdownLink: ({ linkPathname }) =>
        linkPathname.endsWith('02-two.md') ? '/a/two' : null,
    },
  });
  const { content: program } = await run({
    content,
    filePath: path.join(projectDir, 'course', '01-a', '01-one.md'),
    frontMatter: {},
    compilerName: 'server',
  });
  // The page itself: what comes before is the loader's.
  return program.slice(program.indexOf('function _createMdxContent'));
}

describe('a link or an image written as HTML, on the site', () => {
  it('is resolved like one in markdown, in a block and in a line', async () => {
    const page = await compile(
      '<table>\n<tr><td><a class="x" href="./02-two.md#b">two</a></td></tr>\n</table>\n\n' +
        'In <a href="02-two.md">a line</a>.\n',
    );
    assert.match(page, /className="x" href="\/a\/two#b"/);
    assert.match(page, /href="\/a\/two">\{"a line"\}/);
    assert.doesNotMatch(page, /02-two|cwHtmlAddress|cw-html-address/);
  });

  it('takes its file along, and keeps the attributes of its tag', async () => {
    const page = await compile(
      '<p>\n<img class="a b" alt="" data-x="1" style="width: 40px; background: url(data:a;b)" src="_files/pixel.png">\n' +
        '<img src="./_files/pixel.png">\n<a title="T" href="_files/demo.html">demo</a>\n</p>',
    );
    const [first, second] = page.match(/<_components\.img[^]*?\/>/g);
    assert.match(first, /className="a b"/);
    assert.match(first, /data-x="1"/);
    assert.match(
      first,
      /style=\{\{\s*"width": "40px",\s*"background": "url\(data:a;b\)"\s*\}\}/,
    );
    assert.match(first, /require\(.*\.\/_files\/pixel\.png.*\)\.default/);
    assert.doesNotMatch(first, / width=/, 'its style has a width');
    assert.match(second, /width="1" height="1"/);
    // Docusaurus writes the path of a linked file with the separators of the
    // system it builds on, escaped, so on Windows `./_files\\demo.html`.
    assert.match(
      page,
      /title="T"[^>]*require\(.*\.\/_files(?:\/|\\+)demo\.html/,
    );
  });

  it('is resolved in a srcset too, with the descriptors kept', async () => {
    const tag =
      '<img alt="d" src="_files/pixel.png" ' +
      'srcset="_files/pixel.png 1x, https://example.org/b.png 2x, ./_files/pixel.png 3x" />';
    for (const format of ['md', 'mdx']) {
      const page = await compile(`<div>\n${tag}\n</div>`, format);
      const [image] = page.match(/<(?:_components\.)?img[^]*?\/>/g);
      const [srcset] = image.match(/srcSet=\{[^]*?" 3x"\}/);
      assert.equal(srcset.match(/require\(/g).length, 2, srcset);
      assert.match(srcset, /" 1x, https:\/\/example\.org\/b\.png 2x, "/);
      assert.equal(image.match(/require\(/g).length, 3, image);
      assert.doesNotMatch(page, /cwHtmlAddress/);
    }
    // The name of an unpublished file stays out of the page.
    const page = await compile(
      '<div><img alt="d" src="_files/pixel.png" srcset="04-map.png 2x"></div>',
    );
    assert.match(page, /img alt="d" src=\{require/);
    assert.doesNotMatch(page, /04-map|srcSet|cwHtmlAddress/);
  });

  it('is left out as an image that is an unpublished file, for its alt text', async () => {
    const page = await compile(
      '<div>A <img src="04-map.png" alt="map"> and <img src="./04-map.png">.</div>',
    );
    assert.doesNotMatch(page, /04-map|_components\.img|cwHtmlAddress/);
    assert.match(page, /"map"/);
  });

  it('is what the other plugins make of a link', async () => {
    const page = await compile(
      '<div>Do <a href="03-hidden.md"><b>the task</b></a>.</div>',
    );
    assert.match(page, /<_components\.b>\{"the task"\}<\/_components\.b>/);
    assert.doesNotMatch(page, /03-hidden|<_components\.a/);
    await assert.rejects(
      compile('<div><a href="../../evaluations/key.pdf">key</a></div>'),
      /01-one\.md:1: \.\.\/\.\.\/evaluations\/key\.pdf/,
    );
  });

  it('is left alone when it names no page and no file', async () => {
    const page = await compile(
      '<div><a href="../b/three">route</a> <a href="#x">here</a> ' +
        '<a href="https://example.org/a.md">web</a> <img src="_files/gone.png">' +
        '<!-- <a href="02-two.md"> --></div>\n\n`<a href="02-two.md">`',
    );
    for (const address of [
      'href="../b/three"',
      'href="#x"',
      'href="https://example.org/a.md"',
      'src="_files/gone.png"',
    ]) {
      assert.ok(page.includes(address), address);
    }
    assert.doesNotMatch(page, /\/a\/two/);
  });

  it('is resolved in a page read as MDX as well', async () => {
    const page = await compile(
      '<div>\n<a href="02-two.md">two</a> <img src="_files/pixel.png" width="5" />\n</div>\n\n<a href="03-hidden.md">hidden</a>',
      'mdx',
    );
    assert.match(page, /href="\/a\/two"/);
    assert.match(page, /width="5"[^>]*require\(.*pixel\.png/);
    assert.doesNotMatch(page, /height=|03-hidden|cwHtmlAddress/);
  });
});
