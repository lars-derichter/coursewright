const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { stripVTControlCharacters } = require('util');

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
      markdownConfig: {
        ...DEFAULT_CONFIG.markdown,
        ...config.markdown,
        hooks: { ...DEFAULT_CONFIG.markdown.hooks, ...config.markdown.hooks },
      },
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

  it('is resolved in a <source> of a <picture> and in the poster of a <video>', async () => {
    const tags = (srcset, end = '') =>
      `<picture>\n<source ${srcset}="_files/pixel.png 1x, https://example.org/b.png 2x" media="print"${end}>` +
      `\n<img src="https://example.org/a.png" alt="A"${end}>\n</picture>\n` +
      `<video controls poster="./_files/pixel.png" src="https://example.org/a.mp4">\n<p>No video.</p>\n</video>`;
    for (const [page, format] of [
      [tags('srcset'), 'md'],
      [tags('srcSet', ' /'), 'mdx'],
    ]) {
      const out = await compile(`<div>\n${page}\n</div>`, format);
      const [source] = out.match(/<(?:_components\.)?source[^]*?\/>/g);
      assert.match(source, /srcSet=\{[^]*?require\([^]*?pixel\.png/);
      assert.match(source, /" 1x, https:\/\/example\.org\/b\.png 2x"/);
      assert.match(source, /media="print"/);
      const [video] = out.match(/<(?:_components\.)?video[^]*?>\s*</g);
      assert.match(video, /controls/);
      assert.match(video, /poster=\{require\([^]*?pixel\.png/);
      assert.match(video, /src="https:\/\/example\.org\/a\.mp4"/);
      assert.match(out, /No video\.[^]*?video>/);
      assert.doesNotMatch(out, /cwHtmlAddress/);
    }
    // An unpublished file is in neither, and nothing else goes with it.
    const hidden = await compile(
      '<picture><source srcset="04-map.png" media="print"><img src="_files/pixel.png"></picture>\n\n' +
        '<video poster="04-map.png" controls></video>',
    );
    assert.doesNotMatch(hidden, /04-map|poster|srcSet/);
    assert.match(hidden, /media="print"/);
    assert.match(hidden, /video[^>]*controls/);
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
        '<a href="https://example.org/a.md">web</a> <img src="../b/badge">' +
        '<!-- <a href="02-two.md"> --></div>\n\n`<a href="02-two.md">`',
    );
    for (const address of [
      'href="../b/three"',
      'href="#x"',
      'href="https://example.org/a.md"',
      'src="../b/badge"',
    ]) {
      assert.ok(page.includes(address), address);
    }
    assert.doesNotMatch(page, /\/a\/two/);
  });

  it('stops the build as an image whose file is missing, at its line', async () => {
    const broken = (address, line) => (error) => {
      const said = stripVTControlCharacters(error.message);
      assert.ok(
        said.includes(
          `Markdown image with URL \`${address}\` in source file `,
        ) && said.includes(`01-one.md" (${line})`),
        said,
      );
      return true;
    };
    const markdown = '# A\n\n  ![](_files/gone.png)\n';
    await assert.rejects(
      compile(markdown),
      broken('_files/gone.png', '3:3'),
      'as markdown',
    );
    for (const [content, address, line] of [
      ['# A\n\nAn <img src="_files/gone.png">.', '_files/gone.png', '3:4'],
      ['<div>\n  <img\n  src="./gone.png">\n</div>', './gone.png', '2:3'],
      [
        '- a\n\n  <p>\n  <!-- <img src="gone.png"> -->\n  <img src="gone.png">\n  </p>',
        'gone.png',
        '5:3',
      ],
      [
        '<img src="_files/pixel.png" srcset="_files/pixel.png 1x, _files/pixel@2x.png 2x">',
        '_files/pixel@2x.png',
        '1:1',
      ],
      [
        '<picture>\n<source srcset="_files/pixel.png, gone.png 2x">\n</picture>',
        'gone.png',
        '2:1',
      ],
      ['A <video poster="gone.png"></video>', 'gone.png', '1:3'],
    ]) {
      await assert.rejects(compile(content), broken(address, line), content);
    }
    await assert.rejects(
      compile('<p>\n<img src="gone.png" />\n</p>', 'mdx'),
      broken('gone.png', '2:1'),
    );
    await assert.rejects(
      compile('<p>\n<video poster="gone.png" />\n</p>', 'mdx'),
      broken('gone.png', '2:1'),
    );
  });

  it('stops the build on an address that does not decode, by its name', async () => {
    const said = (line, address) =>
      `  course/01-a/01-one.md:${line}: malformed link "${address}" (a % escape that does not decode; write the sign % itself as %25)`;
    for (const [content, ...lines] of [
      ['# A\n\n![a](_files/100%.png)', said(3, '_files/100%.png')],
      ['# A\n\n![a](_files/%ff.png)', said(3, '_files/%ff.png')],
      [
        '<p>\n<img src="_files/100%.png">\n</p>\n\n[a](1%.pdf#page=2)',
        said(5, '1%.pdf#page=2'),
        said(2, '_files/100%.png'),
      ],
      ['![a](/img/1%.png)', said(1, '/img/1%.png')],
      ['<video poster="1%.png"></video>', said(1, '1%.png')],
    ]) {
      await assert.rejects(compile(content), {
        message: `A page has an address that cannot be read:\n${lines.join('\n')}`,
      });
    }
    // The build looks for no file here: it passed these before as well.
    for (const content of [
      '![a](https://example.org/1%.png)',
      '![a](_files/pixel.png?a=1%)',
      '[a](1%.md) [b](1%) [c](#1%)',
      '`![a](1%.png)`',
    ]) {
      await compile(content);
    }
  });

  it('passes as an image the build cannot look for', async () => {
    const sources = [
      'https://example.org/gone.png',
      '//example.org/gone.png',
      'data:image/png;base64,AAAA',
      '/img/gone.png',
      '../b/badge',
    ];
    const page = await compile(
      sources
        .map(
          (src) =>
            `<img src="${src}" srcset="${src} 2x"><video poster="${src}"></video>`,
        )
        .join('\n'),
    );
    for (const src of sources) assert.ok(page.includes(`src="${src}"`), src);
    // `validate` reads what is between backticks as an example, in HTML too.
    const example = await compile('<div>\n`<img src="gone.png">`\n</div>');
    assert.match(example, /src="gone\.png"/);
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
